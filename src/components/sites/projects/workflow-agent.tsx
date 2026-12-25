"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  Check,
  Loader2,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from "lucide-react";

import { workflowAgent, type ImageProjectEdge, type ImageProjectNode } from "@/lib/api";
import { workflowNodeLabel } from "@/lib/workflow";
import { cn } from "@/lib/utils";
import {
  WORKFLOW_RECIPES,
  recipeById,
  type WorkflowRecipe,
} from "@/lib/workflow-recipes";
import type { AgentAction } from "@/lib/workflow-agent";

type ChatItem = {
  id: string;
  role: "user" | "assistant";
  content: string;
  actions?: AgentAction[];
  suggestions?: string[];
  fallback?: boolean;
  applied?: boolean;
  error?: boolean;
};

type Props = {
  projectId: number;
  canEdit: boolean;
  recipes?: WorkflowRecipe[];
  nodes: ImageProjectNode[];
  edges: ImageProjectEdge[];
  selectedIds: number[];
  contextIds: number[];
  onRemoveContext: (nodeId: number) => void;
  onApply: (actions: AgentAction[]) => Promise<void>;
  onFocusNode: (nodeId: number) => void;
  onClose: () => void;
};

const GREETING: ChatItem = {
  id: "greeting",
  role: "assistant",
  content:
    "我是这个画布的 AI 助理。\n\n我负责多节点流程：电商图+详情页、人物/商品/场景替换、爆款视频复刻、图文带货。单张图反推或单次出图，直接用左侧对应节点即可。\n\n告诉我要做的成品，或点下面的流程技能。",
};

function storageKey(projectId: number) {
  return `manju-workflow-agent:${projectId}`;
}

function loadHistory(projectId: number): ChatItem[] {
  try {
    const raw = window.localStorage.getItem(storageKey(projectId));
    if (!raw) return [GREETING];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [GREETING];
    const items = parsed
      .map((item): ChatItem | null => {
        const record = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
        if (!record) return null;
        const role = record.role === "user" ? "user" : "assistant";
        const content = typeof record.content === "string" ? record.content.slice(0, 6000) : "";
        if (!content) return null;
        return {
          id: typeof record.id === "string" ? record.id : `${Date.now()}-${Math.random()}`,
          role,
          content,
          actions: Array.isArray(record.actions) ? (record.actions as AgentAction[]) : undefined,
          suggestions: Array.isArray(record.suggestions)
            ? record.suggestions.filter((entry): entry is string => typeof entry === "string")
            : undefined,
          fallback: Boolean(record.fallback),
          applied: Boolean(record.applied),
          error: Boolean(record.error),
        };
      })
      .filter((item): item is ChatItem => Boolean(item))
      .slice(-40);
    return items.length ? items : [GREETING];
  } catch {
    return [GREETING];
  }
}

function actionSummary(actions: AgentAction[]): string {
  const recipe = actions.find((action) => action.type === "apply_recipe");
  if (recipe && recipe.type === "apply_recipe") {
    const match = recipeById(recipe.recipe);
    return `套用流程：${match?.title ?? recipe.recipe}`;
  }
  const adds = actions.filter((action) => action.type === "add_node");
  const connects = actions.filter((action) => action.type === "connect");
  const updates = actions.filter(
    (action) =>
      action.type === "set_prompt" ||
      action.type === "set_meta" ||
      action.type === "patch_node",
  );
  const pieces: string[] = [];
  if (adds.length) {
    pieces.push(
      `新增 ${adds.length} 个节点（${adds
        .slice(0, 3)
        .map((action) => (action.type === "add_node" ? action.title || workflowNodeLabel(action.node_type) : ""))
        .filter(Boolean)
        .join("、")}${adds.length > 3 ? "…" : ""}）`,
    );
  }
  if (connects.length) pieces.push(`连接 ${connects.length} 条`);
  if (updates.length) pieces.push(`调整 ${updates.length} 个节点`);
  return pieces.join(" · ") || "无画布改动";
}

export function WorkflowAgent({
  projectId,
  canEdit,
  recipes = WORKFLOW_RECIPES,
  nodes,
  edges,
  selectedIds,
  contextIds,
  onRemoveContext,
  onApply,
  onFocusNode,
  onClose,
}: Props) {
  const [messages, setMessages] = useState<ChatItem[]>(() => [GREETING]);
  const [input, setInput] = useState("");
  const [mode, setMode] = useState<"chat" | "build">("build");
  const [loading, setLoading] = useState(false);
  const [applyingId, setApplyingId] = useState("");
  const [skillsOpen, setSkillsOpen] = useState(true);
  const listRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setMessages(loadHistory(projectId));
    setInput("");
    setLoading(false);
    setApplyingId("");
  }, [projectId]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        storageKey(projectId),
        JSON.stringify(messages.slice(-40)),
      );
    } catch {
      // 忽略存储配额问题
    }
  }, [messages, projectId]);

  useEffect(() => {
    const element = listRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages, loading]);

  const nodeMap = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  const contextNodes = contextIds
    .map((id) => nodeMap.get(id))
    .filter((node): node is ImageProjectNode => Boolean(node));
  const selectedCount = selectedIds.filter((id) => nodeMap.has(id)).length;
  const agentContextIds = useMemo(
    () => Array.from(new Set([...contextIds, ...selectedIds])).filter((id) => nodeMap.has(id)),
    [contextIds, selectedIds, nodeMap],
  );

  async function send(text: string, recipeHint?: string) {
    const content = text.trim();
    if (!content || loading) return;
    setInput("");
    const userItem: ChatItem = {
      id: `u-${Date.now()}`,
      role: "user",
      content,
    };
    const history = [...messages, userItem]
      .filter((item) => !item.error && item.content)
      .map((item) => ({ role: item.role, content: item.content }));
    setMessages((current) => [...current, userItem]);
    setLoading(true);
    try {
      const response = await workflowAgent(projectId, {
        messages: history,
        mode,
        recipeHint,
        contextNodeIds: agentContextIds,
      });
      const assistant: ChatItem = {
        id: `a-${Date.now()}`,
        role: "assistant",
        content: response.reply,
        actions: response.actions.length ? response.actions : undefined,
        suggestions: response.suggestions.length ? response.suggestions : undefined,
        fallback: response.fallback,
      };
      setMessages((current) => [...current, assistant]);
    } catch (cause) {
      setMessages((current) => [
        ...current,
        {
          id: `e-${Date.now()}`,
          role: "assistant",
          content: cause instanceof Error ? cause.message : "AI 助理调用失败，请稍后再试。",
          error: true,
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  function startRecipe(recipe: WorkflowRecipe) {
    if (loading) return;
    void send(recipe.prompt, recipe.id);
  }

  async function apply(message: ChatItem) {
    if (!message.actions?.length || !canEdit || applyingId) return;
    setApplyingId(message.id);
    try {
      await onApply(message.actions);
      setMessages((current) =>
        current.map((item) =>
          item.id === message.id ? { ...item, applied: true } : item,
        ),
      );
    } catch {
      // onApply 内部已提示错误
    } finally {
      setApplyingId("");
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-hairline px-3">
        <span className="grid h-6 w-6 place-items-center rounded-[6px] bg-[linear-gradient(135deg,#ff8a2b,#fb4512)] text-white">
          <Sparkles size={13} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12px] font-semibold text-ink-strong">AI 助理</p>
          <p className="truncate text-[10px] text-ink-dim">
            {mode === "build" ? "描述成品，自动搭多节点流程" : "先讨论方案，再决定是否落到画布"}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="grid h-7 w-7 place-items-center rounded-[6px] text-ink-dim hover:bg-surface-muted hover:text-ink"
          title="收起助理"
        >
          <X size={14} />
        </button>
      </div>

      <div className="flex shrink-0 items-center gap-1 border-b border-hairline px-3 py-2">
        <div className="flex rounded-[7px] bg-surface-muted p-0.5">
          {(["build", "chat"] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setMode(value)}
              className={cn(
                "h-6 rounded-[5px] px-2.5 text-[10px] transition",
                mode === value
                  ? "bg-surface font-medium text-ink-strong shadow-[0_1px_3px_rgba(15,23,42,0.12)]"
                  : "text-ink-dim hover:text-ink",
              )}
            >
              {value === "build" ? "搭流程" : "对话"}
            </button>
          ))}
        </div>
        <span className="min-w-0 flex-1 truncate text-[10px] text-ink-dim">
          {selectedCount ? `已选 ${selectedCount} 个节点会一起发送` : `${nodes.length} 节点 · ${edges.length} 连线`}
        </span>
        <button
          type="button"
          onClick={() => {
            setMessages([GREETING]);
            try {
              window.localStorage.removeItem(storageKey(projectId));
            } catch {
              // 忽略
            }
          }}
          className="grid h-6 w-6 place-items-center rounded-[5px] text-ink-dim hover:bg-surface-muted hover:text-danger"
          title="清空对话"
        >
          <Trash2 size={12} />
        </button>
      </div>

      <div ref={listRef} className="min-h-0 flex-1 space-y-3 overflow-auto px-3 py-3">
        {skillsOpen ? (
          <div className="rounded-[10px] border border-hairline bg-surface-muted/50 p-2">
            <div className="mb-1.5 flex items-center justify-between">
              <p className="flex items-center gap-1 text-[10px] font-medium text-ink-muted">
                <Wand2 size={11} />
                流程技能
              </p>
              <button
                type="button"
                onClick={() => setSkillsOpen(false)}
                className="text-[10px] text-ink-dim hover:text-ink"
              >
                收起
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1">
              {recipes.map((recipe) => (
                <button
                  key={recipe.id}
                  type="button"
                  disabled={loading}
                  onClick={() => startRecipe(recipe)}
                  title={recipe.summary}
                  className="rounded-[7px] border border-hairline bg-surface px-2 py-1.5 text-left transition hover:border-brand/50 hover:bg-brand-soft/40 disabled:opacity-60"
                >
                  <span className="block truncate text-[11px] font-medium text-ink-strong">
                    {recipe.title}
                  </span>
                  <span className="mt-0.5 block truncate text-[9px] text-ink-dim">
                    {recipe.summary}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setSkillsOpen(true)}
            className="flex w-full items-center justify-center gap-1 rounded-[8px] border border-dashed border-hairline py-1.5 text-[10px] text-ink-dim hover:border-brand/40 hover:text-brand"
          >
            <Wand2 size={11} /> 展开流程技能
          </button>
        )}

        {contextNodes.length ? (
          <div className="flex flex-wrap gap-1">
            {contextNodes.map((node) => (
              <span
                key={node.id}
                className="flex max-w-full items-center gap-1 rounded-full border border-brand/30 bg-brand-soft/60 px-2 py-0.5 text-[10px] text-brand"
              >
                <button
                  type="button"
                  onClick={() => onFocusNode(node.id)}
                  className="max-w-[160px] truncate hover:underline"
                  title={node.title}
                >
                  {workflowNodeLabel(node.type)} · {node.title}
                </button>
                <button
                  type="button"
                  onClick={() => onRemoveContext(node.id)}
                  className="text-brand/70 hover:text-brand"
                  title="移出上下文"
                >
                  <X size={10} />
                </button>
              </span>
            ))}
          </div>
        ) : null}

        {messages.map((message) => (
          <div key={message.id} className={cn("flex", message.role === "user" ? "justify-end" : "justify-start")}>
            <div className={cn("max-w-[92%] space-y-1.5", message.role === "user" && "items-end")}>
              <div
                className={cn(
                  "whitespace-pre-wrap rounded-[10px] px-2.5 py-2 text-[11px] leading-[18px]",
                  message.role === "user"
                    ? "rounded-br-[3px] bg-brand text-white"
                    : message.error
                      ? "border border-danger/25 bg-danger-soft/40 text-danger"
                      : "rounded-bl-[3px] border border-hairline bg-surface-muted text-ink",
                )}
              >
                {message.content}
              </div>

              {message.actions?.length ? (
                <div className="rounded-[9px] border border-brand/25 bg-brand-soft/40 p-2">
                  <p className="flex items-center gap-1 text-[10px] font-medium text-brand">
                    <Wand2 size={11} /> {actionSummary(message.actions)}
                  </p>
                  {message.actions.some((action) => action.type === "add_node" || action.type === "apply_recipe") ? (
                    <div className="mt-1 space-y-0.5">
                      {message.actions.map((action, index) => {
                        if (action.type === "apply_recipe") {
                          const match = recipeById(action.recipe);
                          return (
                            <p key={`${message.id}-r-${index}`} className="text-[10px] text-ink-muted">
                              · {match?.title ?? action.recipe}
                            </p>
                          );
                        }
                        if (action.type === "add_node") {
                          return (
                            <p key={`${message.id}-n-${index}`} className="text-[10px] text-ink-muted">
                              · 新增 {action.title || workflowNodeLabel(action.node_type)}
                            </p>
                          );
                        }
                        return null;
                      })}
                    </div>
                  ) : null}
                  {message.applied ? (
                    <p className="mt-1.5 flex items-center gap-1 text-[10px] text-[#067647]">
                      <Check size={11} /> 已应用到画布
                    </p>
                  ) : (
                    <button
                      type="button"
                      disabled={!canEdit || Boolean(applyingId)}
                      onClick={() => void apply(message)}
                      className="mt-1.5 flex h-7 w-full items-center justify-center gap-1 rounded-[6px] bg-brand text-[10px] font-medium text-white disabled:opacity-50"
                    >
                      {applyingId === message.id ? <Loader2 size={11} className="animate-spin" /> : null}
                      {canEdit ? "应用到画布" : "只读工作流，无法应用"}
                    </button>
                  )}
                </div>
              ) : null}

              {message.suggestions?.length ? (
                <div className="flex flex-wrap gap-1">
                  {message.suggestions.map((suggestion) => (
                    <button
                      key={`${message.id}-${suggestion}`}
                      type="button"
                      disabled={loading}
                      onClick={() => void send(suggestion)}
                      className="rounded-full border border-hairline px-2 py-0.5 text-[10px] text-ink-muted hover:border-brand/40 hover:text-brand disabled:opacity-60"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              ) : null}
              {message.fallback ? (
                <p className="text-[9px] text-ink-dim">本地标准流程 · 配置「workflow_agent」场景后可获得定制方案</p>
              ) : null}
            </div>
          </div>
        ))}

        {loading ? (
          <div className="flex items-center gap-1.5 text-[10px] text-ink-dim">
            <Loader2 size={12} className="animate-spin" /> 正在分析画布与需求…
          </div>
        ) : null}
      </div>

      <div className="shrink-0 border-t border-hairline p-2.5">
        <div className="rounded-[9px] border border-hairline bg-surface-muted focus-within:border-brand">
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void send(input);
              }
            }}
            rows={2}
            placeholder={mode === "build" ? "例如：帮我搭一套人物替换流程…" : "例如：这套流程还缺什么？"}
            className="block max-h-[120px] min-h-[54px] w-full resize-none bg-transparent px-2.5 py-2 text-[11px] leading-[17px] text-ink outline-none"
          />
          <div className="flex items-center justify-between px-2 pb-1.5">
            <span className="text-[9px] text-ink-dim">
              {agentContextIds.length ? `附带 ${agentContextIds.length} 个节点上下文` : "Enter 发送 · Shift+Enter 换行"}
            </span>
            <button
              type="button"
              disabled={!input.trim() || loading}
              onClick={() => void send(input)}
              className="grid h-6 w-6 place-items-center rounded-[6px] bg-brand text-white disabled:opacity-40"
              title="发送"
            >
              <ArrowUp size={13} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
