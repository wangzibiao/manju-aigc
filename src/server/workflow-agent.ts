import { chatCompletion, optionalScene, type ChatMessage } from "@/server/ai";
import { getImageProject } from "@/server/image-projects";
import {
  parseAgentOutput,
  type AgentChatMessage,
  type AgentResponse,
} from "@/lib/workflow-agent";
import { WORKFLOW_RECIPES, type WorkflowRecipe } from "@/lib/workflow-recipes";
import { WORKFLOW_NODE_TYPES, WORKFLOW_NODE_SPECS, workflowNodeLabel } from "@/lib/workflow";
import { listRecipes } from "@/server/recipes/store";

const MAX_HISTORY = 12;

function cleanHistory(raw: unknown): AgentChatMessage[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      const record = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
      const role = record.role === "assistant" ? "assistant" : "user";
      const content = typeof record.content === "string" ? record.content.trim().slice(0, 4000) : "";
      return content ? { role, content } : null;
    })
    .filter((item): item is AgentChatMessage => Boolean(item))
    .slice(-MAX_HISTORY);
}

function truncate(value: string, max: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function workflowSummary(
  nodes: Array<{
    id: number;
    type: string;
    title: string;
    content: string;
    meta: Record<string, unknown>;
  }>,
  edges: Array<{ source_node_id: number; target_node_id: number; source_handle: string }>,
): string {
  const nodeLines = nodes.slice(0, 80).map((node) => {
    const output =
      node.meta.output && typeof node.meta.output === "object"
        ? `｜已有输出：${truncate(JSON.stringify(node.meta.output), 120)}`
        : "";
    const content = node.content ? `｜内容：${truncate(node.content, 160)}` : "";
    return `#${node.id} ${node.type}「${node.title || workflowNodeLabel(node.type)}」${content}${output}`;
  });
  const incoming = new Map<number, string[]>();
  edges.forEach((edge) => {
    incoming.set(edge.target_node_id, [
      ...(incoming.get(edge.target_node_id) ?? []),
      `#${edge.source_node_id}${edge.source_handle ? `(${edge.source_handle})` : ""}`,
    ]);
  });
  const connectionLines = Array.from(incoming.entries()).map(
    ([target, sources]) => `${sources.join("、")} → #${target}`,
  );
  return [
    `画布共 ${nodes.length} 个节点、${edges.length} 条连线。`,
    nodeLines.length ? `节点：\n${nodeLines.join("\n")}` : "节点：空画布。",
    connectionLines.length ? `连线：\n${connectionLines.join("\n")}` : "连线：暂无。",
  ].join("\n\n");
}

function findRecipe(recipes: WorkflowRecipe[], id: string): WorkflowRecipe | null {
  const key = id.trim().toLowerCase();
  if (!key) return null;
  return recipes.find((recipe) => recipe.id === key) ?? null;
}

function matchRecipeIn(recipes: WorkflowRecipe[], text: string): WorkflowRecipe | null {
  const source = text.toLowerCase();
  let best: { recipe: WorkflowRecipe; score: number } | null = null;
  for (const recipe of recipes) {
    const score = recipe.keywords.reduce(
      (sum, keyword) => (source.includes(keyword.toLowerCase()) ? sum + keyword.length : sum),
      0,
    );
    if (score > 0 && (!best || score > best.score)) best = { recipe, score };
  }
  return best?.recipe ?? null;
}

function systemPrompt(input: {
  mode: string;
  summary: string;
  contextNodes: string[];
  recipes: WorkflowRecipe[];
}): string {
  const catalog = WORKFLOW_NODE_TYPES.map((type) => {
    const spec = WORKFLOW_NODE_SPECS[type];
    return `- ${type}：${spec.label}（${spec.description}）`;
  }).join("\n");
  const recipes = input.recipes
    .map((recipe) => `- ${recipe.id}：${recipe.title}｜${recipe.summary}`)
    .join("\n");
  return `你是「漫剧电商工作流」画布里的 AI 助理，服务电商从业者。

【职责边界】
- 你只解决“需要多个节点配合”的流程问题：电商图+详情页、人物替换、商品替换、场景替换、爆款视频复刻、图文带货。
- 图片反推、视频反推、单次出图/改图属于单节点工作，不要为它们搭流程；直接告诉用户使用对应节点或工具。
- 画布目前不能直接解析视频内容。涉及视频复刻时，提醒用户先用「爆款复刻」工具反推出脚本，再粘贴到提示词节点。
- 不要运行工作流、不要编造商品参数、不要承诺无法实现的效果。

【可用节点类型】
${catalog}

【内置流程技能】
${recipes}

【当前画布】
${input.summary}

${input.contextNodes.length ? `【用户特别指定的上下文】\n${input.contextNodes.join("\n")}` : ""}

【交互方式】
用户当前模式：${input.mode === "build" ? "搭建流程（优先给出可执行动作）" : "咨询对话（先解释，必要时给动作）"}。

【输出格式】
只输出一个 JSON 对象，不要 Markdown 代码块：
{"reply":"给用户的中文回复","actions":[],"suggestions":["最多4个后续建议"]}

action 只允许以下类型：
1. {"type":"apply_recipe","recipe":"ecom_listing"}
2. {"type":"add_node","ref":"n1","node_type":"upload_image","title":"商品图","content":"","meta":{}}
3. {"type":"connect","source":"n1","target":"n2","source_handle":""}
4. {"type":"set_prompt","node_id":12,"content":"新的提示词"}
5. {"type":"set_meta","node_id":12,"meta":{"aspect_ratio":"3:4","resolution":"2k","count":1}}
6. {"type":"patch_node","node_id":12,"patch":{"title":"新标题","content":"新内容"}}

规则：
- 优先用 apply_recipe 复用内置流程；只有内置流程不能满足时才用 add_node 手动搭。
- add_node 的 ref 用于后续 connect，必须唯一；connect 的 source/target 可以是 ref，也可以是画布已有节点编号（如 12）。
- 一次最多 10 个 add_node；不要设置 x/y，前端会自动排布。
- image_generate 建议设置 meta.aspect_ratio / resolution / count；video_generate 必须提醒用户选择模型，不要填写 provider。
- 如果用户只是咨询，actions 可以为空。`;
}

async function tryScene(
  scene: string,
  messages: ChatMessage[],
  userId: number,
): Promise<{ raw: string } | { error: string } | null> {
  try {
    const result = await optionalScene(
      scene,
      (config, report) =>
        chatCompletion(config, messages, { json: true, temperature: 0.5, onUsage: report }),
      { userId, capability: "text.generate" },
    );
    return result ? { raw: result } : null;
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : "AI 接口调用失败" };
  }
}

function recipeSteps(recipe: WorkflowRecipe): string[] {
  const executable = recipe.nodes.filter((node) => {
    const spec = WORKFLOW_NODE_SPECS[node.type];
    return spec.executable;
  });
  return executable.map((node) => node.title);
}

function fallbackResponse(input: {
  nodes: Array<{ id: number; type: string; title: string; content: string }>;
  hint: string;
  lastUser: string;
  reason: string;
  recipes: WorkflowRecipe[];
}): AgentResponse {
  const recipe =
    (input.hint ? findRecipe(input.recipes, input.hint) : null) ??
    matchRecipeIn(input.recipes, input.lastUser) ??
    null;
  if (recipe) {
    const steps = recipeSteps(recipe);
    return {
      reply: [
        `建议用「${recipe.title}」这套流程：${recipe.summary}。`,
        `主要步骤：${steps.map((step, index) => `${index + 1}. ${step}`).join("；")}。`,
        recipe.note ? `注意：${recipe.note}` : "",
        input.reason ? `（${input.reason}，已使用本地标准流程。）` : "",
      ]
        .filter(Boolean)
        .join("\n"),
      actions: [{ type: "apply_recipe", recipe: recipe.id }],
      suggestions: input.recipes
        .filter((item) => item.id !== recipe.id)
        .slice(0, 3)
        .map((item) => item.prompt),
      fallback: true,
    };
  }
  if (input.hint) {
    const hinted = findRecipe(input.recipes, input.hint);
    if (hinted) {
      return {
        reply: `建议用「${hinted.title}」：${hinted.summary}。`,
        actions: [{ type: "apply_recipe", recipe: hinted.id }],
        suggestions: [],
        fallback: true,
      };
    }
  }
  return {
    reply: [
      "我可以帮你搭这些多节点流程：",
      "· 电商图 + 详情页：商品识别 → 文案策划 → 主图/详情页出图",
      "· 人物 / 商品 / 场景替换：原图 + 参考图 → 生成 → 预览下载",
      "· 爆款视频复刻：参考视频 + 复刻脚本 → 视频生成（需先用爆款复刻工具解析）",
      "· 图文带货：卖点识别 → 文案 + 配图",
      "",
      "直接说“帮我搭一个…流程”即可。单张图片反推、单次出图请用左侧对应节点或工具。",
      input.reason ? `（${input.reason}，当前为本地引导模式。）` : "",
    ]
      .filter(Boolean)
      .join("\n"),
    actions: [],
    suggestions: input.recipes.slice(0, 4).map((recipe) => recipe.prompt),
    fallback: true,
  };
}

export async function chatWithWorkflowAgent(input: {
  userId: number;
  projectId: number;
  rawMessages: unknown;
  mode: string;
  recipeHint: string;
  contextNodeIds: number[];
}): Promise<AgentResponse> {
  const project = await getImageProject(input.userId, input.projectId);
  const storedRecipes = await listRecipes();
  const recipes = storedRecipes.length ? storedRecipes : WORKFLOW_RECIPES;
  const existingNodeIds = new Set(project.nodes.map((node) => node.id));
  const history = cleanHistory(input.rawMessages);
  const lastUser = [...history].reverse().find((message) => message.role === "user")?.content ?? "";
  const contextSet = new Set(input.contextNodeIds);
  const contextNodes = project.nodes
    .filter((node) => contextSet.has(node.id))
    .map(
      (node) =>
        `#${node.id} ${node.type}「${node.title}」${node.content ? `｜${truncate(node.content, 400)}` : ""}`,
    );

  const summary = workflowSummary(project.nodes, project.edges);
  const prompt = systemPrompt({ mode: input.mode, summary, contextNodes, recipes });
  const messages: ChatMessage[] = [
    { role: "system", content: prompt },
    ...history.map((message) => ({ role: message.role, content: message.content })),
  ];

  let raw = "";
  let reason = "";
  const primary = await tryScene("workflow_agent", messages, input.userId);
  if (primary && "raw" in primary) {
    raw = primary.raw;
  } else {
    if (primary && "error" in primary) reason = "AI 助理接口暂不可用";
    const fallbackScene = await tryScene("copy_generate", messages, input.userId);
    if (fallbackScene && "raw" in fallbackScene) {
      raw = fallbackScene.raw;
      reason = "";
    } else if (fallbackScene && "error" in fallbackScene && !reason) {
      reason = "AI 接口暂不可用";
    }
  }

  if (!raw) {
    return fallbackResponse({
      nodes: project.nodes,
      hint: input.recipeHint,
      lastUser,
      reason,
      recipes,
    });
  }

  const parsed = parseAgentOutput(raw, existingNodeIds);
  if (!parsed.reply && !parsed.actions.length) {
    return fallbackResponse({
      nodes: project.nodes,
      hint: input.recipeHint,
      lastUser,
      reason: "模型没有返回可执行内容",
      recipes,
    });
  }
  return {
    reply:
      parsed.reply ||
      `已根据你的需求生成 ${parsed.actions.length} 个操作，确认后可应用到画布。`,
    actions: parsed.actions,
    suggestions: parsed.suggestions,
    fallback: false,
  };
}
