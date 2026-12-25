import { WORKFLOW_NODE_TYPES, type WorkflowNodeType } from "@/lib/workflow";
import { recipeById } from "@/lib/workflow-recipes";

export type AgentAction =
  | { type: "apply_recipe"; recipe: string }
  | {
      type: "add_node";
      ref?: string;
      node_type: WorkflowNodeType;
      title?: string;
      content?: string;
      meta?: Record<string, unknown>;
    }
  | {
      type: "connect";
      source: string | number;
      target: string | number;
      source_handle?: string;
    }
  | { type: "set_prompt"; node_id: number; content: string }
  | { type: "set_meta"; node_id: number; meta: Record<string, unknown> }
  | {
      type: "patch_node";
      node_id: number;
      patch: { title?: string; content?: string };
    };

export type AgentResponse = {
  reply: string;
  actions: AgentAction[];
  suggestions: string[];
  /** 未配置模型时是否使用了本地标准流程 */
  fallback: boolean;
};

export type AgentChatMessage = {
  role: "user" | "assistant";
  content: string;
};

function asText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asNodeId(value: unknown): number {
  const id = Math.round(Number(value));
  return Number.isFinite(id) && id > 0 ? id : 0;
}

function asHandle(value: unknown): string {
  return value === "true" || value === "false" ? value : "";
}

/**
 * 把模型返回的内容收敛成前端可执行的动作。
 * `existingNodeIds` 用来阻止模型随意改动不存在的节点。
 */
export function sanitizeAgentActions(
  raw: unknown,
  existingNodeIds: Set<number>,
): AgentAction[] {
  if (!Array.isArray(raw)) return [];
  const actions: AgentAction[] = [];
  const refs = new Set<string>();
  for (const [index, item] of raw.entries()) {
    if (actions.length >= 20) break;
    const action = asRecord(item);
    const type = asText(action.type, 24);
    if (type === "apply_recipe") {
      const recipe = asText(action.recipe, 40);
      if (recipeById(recipe)) actions.push({ type: "apply_recipe", recipe });
      continue;
    }
    if (type === "add_node") {
      const nodeType = asText(action.node_type, 40);
      if (!WORKFLOW_NODE_TYPES.includes(nodeType as WorkflowNodeType)) continue;
      const meta = asRecord(action.meta);
      let metaJson = "";
      try {
        metaJson = JSON.stringify(meta);
      } catch {
        metaJson = "";
      }
      if (metaJson.length > 3000) continue;
      let ref = asText(action.ref, 24).replace(/[^\w-]/g, "");
      if (!ref) ref = `n${index + 1}`;
      if (refs.has(ref)) ref = `${ref}-${index + 1}`;
      refs.add(ref);
      actions.push({
        type: "add_node",
        ref,
        node_type: nodeType as WorkflowNodeType,
        title: asText(action.title, 64) || undefined,
        content: asText(action.content, 2000) || undefined,
        meta: metaJson ? meta : undefined,
      });
      continue;
    }
    if (type === "connect") {
      const source =
        typeof action.source === "number" ? asNodeId(action.source) : asText(action.source, 24);
      const target =
        typeof action.target === "number" ? asNodeId(action.target) : asText(action.target, 24);
      if (!source || !target || source === target) continue;
      actions.push({
        type: "connect",
        source,
        target,
        source_handle: asHandle(action.source_handle),
      });
      continue;
    }
    if (type === "set_prompt") {
      const nodeId = asNodeId(action.node_id);
      const content = asText(action.content, 3000);
      if (nodeId && existingNodeIds.has(nodeId) && content) {
        actions.push({ type: "set_prompt", node_id: nodeId, content });
      }
      continue;
    }
    if (type === "set_meta") {
      const nodeId = asNodeId(action.node_id);
      const meta = asRecord(action.meta);
      let size = 0;
      try {
        size = JSON.stringify(meta).length;
      } catch {
        size = 0;
      }
      if (nodeId && existingNodeIds.has(nodeId) && size > 0 && size <= 3000) {
        actions.push({ type: "set_meta", node_id: nodeId, meta });
      }
      continue;
    }
    if (type === "patch_node") {
      const nodeId = asNodeId(action.node_id);
      if (!nodeId || !existingNodeIds.has(nodeId)) continue;
      const patch = asRecord(action.patch);
      const title = asText(patch.title, 64);
      const content = asText(patch.content, 3000);
      if (title || content) {
        actions.push({
          type: "patch_node",
          node_id: nodeId,
          patch: {
            ...(title ? { title } : {}),
            ...(content ? { content } : {}),
          },
        });
      }
    }
  }
  return actions;
}

/** 从模型输出中尽量提取 JSON；失败时把原文当作回复。 */
export function parseAgentOutput(
  raw: string,
  existingNodeIds: Set<number>,
): { reply: string; actions: AgentAction[]; suggestions: string[] } {
  const text = raw.trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : text).trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const parsed = asRecord(JSON.parse(candidate.slice(start, end + 1)));
      const reply = asText(parsed.reply, 4000);
      const actions = sanitizeAgentActions(parsed.actions, existingNodeIds);
      const suggestions = Array.isArray(parsed.suggestions)
        ? parsed.suggestions
            .map((item) => asText(item, 80))
            .filter(Boolean)
            .slice(0, 4)
        : [];
      if (reply || actions.length) return { reply, actions, suggestions };
    } catch {
      // 落到纯文本回复
    }
  }
  return { reply: text.slice(0, 4000), actions: [], suggestions: [] };
}
