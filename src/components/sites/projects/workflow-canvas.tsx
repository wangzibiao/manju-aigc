"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Copy,
  Frame,
  LayoutGrid,
  Map as MapIcon,
  Maximize2,
  Sparkles,
  Ungroup,
  Workflow,
} from "lucide-react";

import { useAuth, useSite } from "@/components/sites/manju/providers";
import {
  DEFAULT_IMAGE_ASPECT_RATIO,
  DEFAULT_VERTICAL_ASPECT_RATIO,
} from "@/lib/aspect-ratios";
import {
  NodeBody,
  runStateOf,
  upstreamValue,
  type NodePatch,
} from "@/components/sites/projects/node-body";
import { NodeFullscreen } from "@/components/sites/projects/node-fullscreen";
import { WorkflowAgent } from "@/components/sites/projects/workflow-agent";
import {
  createImageEdge,
  createImageNode,
  deleteImageEdge,
  deleteImageNode,
  deleteImageProject,
  duplicateImageProject,
  errorMessage,
  frontRecipes,
  imageProject,
  runDetail,
  runWorkflow,
  updateImageNode,
  updateImageProject,
  type ImageProjectDetail,
  type ImageProjectEdge,
  type ImageProjectNode,
  type RunStepView,
} from "@/lib/api";
import {
  WORKFLOW_GROUPS,
  WORKFLOW_NODE_SPECS,
  isWorkflowNodeType,
  workflowNodeLabel,
  type WorkflowNodeType,
} from "@/lib/workflow";
import type { AgentAction } from "@/lib/workflow-agent";
import {
  WORKFLOW_RECIPES,
  buildRecipePlan,
} from "@/lib/workflow-recipes";
import { cn } from "@/lib/utils";

const MIN_ZOOM = 0.3;
const MAX_ZOOM = 1.8;
const GRID_SIZE = 24;

type Viewport = { x: number; y: number; zoom: number };
type Point = { x: number; y: number };
type Rect = { x: number; y: number; width: number; height: number };
type GroupInfo = {
  id: string;
  name: string;
  color: string;
  x: number;
  y: number;
  width: number;
  height: number;
  nodes: ImageProjectNode[];
};
type ClipboardPayload = {
  nodes: Array<{
    id: number;
    type: string;
    title: string;
    content: string;
    media_url: string;
    x: number;
    y: number;
    width: number;
    height: number;
    meta: Record<string, unknown>;
  }>;
  edges: Array<{ source: number; target: number; source_handle: string }>;
};

const CLIPBOARD_KEY = "manju-workflow-clipboard";
const GROUP_COLORS = ["#155eef", "#7a5af8", "#0e9384", "#d92d20", "#b54708", "#475467"];
const RUNTIME_META_KEYS = [
  "output",
  "run_state",
  "state",
  "error",
  "message",
  "analysis",
  "provider_task_id",
  "progress",
];

const DEFAULT_META: Partial<Record<WorkflowNodeType, Record<string, unknown>>> = {
  condition: { operator: "not_empty", value: "" },
  field_extract: { mode: "json", path: "", pattern: "" },
  image_crop: { left: 0, top: 0, width: 800, height: 800 },
  format_convert: { format: "jpeg" },
  size_adjust: { width: 1024, height: 1024, fit: "cover" },
  loop: { count: 2 },
  text_join: { separator: "\n" },
  image_generate: { aspect_ratio: DEFAULT_IMAGE_ASPECT_RATIO, resolution: "2k", count: 1 },
  video_generate: { aspect_ratio: DEFAULT_VERTICAL_ASPECT_RATIO, duration: 5 },
};

const GROUP_ACCENT: Record<string, string> = Object.fromEntries(
  WORKFLOW_GROUPS.map((group) => [group.key, group.accent]),
);

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function boundsOf(nodes: ImageProjectNode[]): Rect {
  if (!nodes.length) return { x: 0, y: 0, width: 0, height: 0 };
  const x = Math.min(...nodes.map((node) => node.x));
  const y = Math.min(...nodes.map((node) => node.y));
  const maxX = Math.max(...nodes.map((node) => node.x + node.width));
  const maxY = Math.max(...nodes.map((node) => node.y + node.height));
  return { x, y, width: maxX - x, height: maxY - y };
}

function sanitizeCopyMeta(meta: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...meta };
  RUNTIME_META_KEYS.forEach((key) => {
    delete copy[key];
  });
  delete copy.group_id;
  delete copy.group_name;
  delete copy.group_color;
  return copy;
}

function withoutGroup(meta: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...meta };
  delete copy.group_id;
  delete copy.group_name;
  delete copy.group_color;
  return copy;
}

function overlaps(a: Rect, b: Rect) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function snapBounds(
  bounds: Rect,
  others: ImageProjectNode[],
  zoom: number,
): { dx: number; dy: number; vertical: number[]; horizontal: number[] } {
  const tolerance = 7 / Math.max(zoom, 0.1);
  const xEdges = [bounds.x, bounds.x + bounds.width / 2, bounds.x + bounds.width];
  const yEdges = [bounds.y, bounds.y + bounds.height / 2, bounds.y + bounds.height];
  let bestX: { delta: number; line: number } | null = null;
  let bestY: { delta: number; line: number } | null = null;
  others.forEach((node) => {
    const otherX = [node.x, node.x + node.width / 2, node.x + node.width];
    otherX.forEach((line) => {
      xEdges.forEach((edge) => {
        const delta = line - edge;
        if (Math.abs(delta) <= tolerance && (!bestX || Math.abs(delta) < Math.abs(bestX.delta))) {
          bestX = { delta, line };
        }
      });
    });
    const otherY = [node.y, node.y + node.height / 2, node.y + node.height];
    otherY.forEach((line) => {
      yEdges.forEach((edge) => {
        const delta = line - edge;
        if (Math.abs(delta) <= tolerance && (!bestY || Math.abs(delta) < Math.abs(bestY.delta))) {
          bestY = { delta, line };
        }
      });
    });
  });
  return {
    dx: bestX ? (bestX as { delta: number }).delta : 0,
    dy: bestY ? (bestY as { delta: number }).delta : 0,
    vertical: bestX ? [(bestX as { line: number }).line] : [],
    horizontal: bestY ? [(bestY as { line: number }).line] : [],
  };
}

function stripForCopy(node: ImageProjectNode): ClipboardPayload["nodes"][number] {
  return {
    id: node.id,
    type: node.type,
    title: node.title,
    content: node.content,
    media_url: node.media_url,
    x: node.x,
    y: node.y,
    width: node.width,
    height: node.height,
    meta: sanitizeCopyMeta(node.meta),
  };
}

const BRANCH_ANCHORS: Record<string, number> = { true: 0.38, false: 0.62 };

function edgeAnchor(node: ImageProjectNode, handle: string) {
  const fraction = BRANCH_ANCHORS[handle] ?? 0.5;
  return { x: node.x + node.width, y: node.y + node.height * fraction };
}

function edgePath(source: ImageProjectNode, target: ImageProjectNode, handle = "") {
  const from = edgeAnchor(source, handle);
  const sx = from.x;
  const sy = from.y;
  const tx = target.x;
  const ty = target.y + target.height / 2;
  const dx = Math.max(56, Math.abs(tx - sx) * 0.45);
  return `M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}`;
}

const WORKFLOW_COST_RULES: Record<string, { scene: string; fallback: number }> = {
  llm_text: { scene: "copy_generate", fallback: 10 },
  image_understand: { scene: "vision_analyze", fallback: 10 },
  image_generate: { scene: "image_generate", fallback: 8 },
  video_generate: { scene: "video_generate", fallback: 60 },
};

function estimateCanvasPoints(
  nodes: ImageProjectNode[],
  edges: ImageProjectEdge[],
  costOf: (scene: string, fallback?: number) => number,
): number {
  const outgoing = new Map<number, number[]>();
  edges.forEach((edge) => {
    outgoing.set(edge.source_node_id, [
      ...(outgoing.get(edge.source_node_id) ?? []),
      edge.target_node_id,
    ]);
  });
  const downstream = (id: number): number[] => {
    const seen = new Set<number>();
    const stack = [...(outgoing.get(id) ?? [])];
    while (stack.length) {
      const current = stack.pop()!;
      if (seen.has(current)) continue;
      seen.add(current);
      (outgoing.get(current) ?? []).forEach((next) => stack.push(next));
    }
    return Array.from(seen);
  };
  const multipliers = new Map<number, number>();
  nodes
    .filter((node) => node.type === "loop")
    .forEach((loop) => {
      const raw = Math.round(Number(loop.meta.count ?? 2));
      const count = Math.min(8, Math.max(1, Number.isFinite(raw) ? raw : 2));
      downstream(loop.id).forEach((id) => {
        multipliers.set(id, (multipliers.get(id) ?? 1) * count);
      });
    });
  return nodes.reduce((sum, node) => {
    const rule = WORKFLOW_COST_RULES[node.type];
    if (!rule) return sum;
    if (node.type === "video_generate" && !String(node.meta.provider || "").trim()) return sum;
    return sum + costOf(rule.scene, rule.fallback) * (multipliers.get(node.id) ?? 1);
  }, 0);
}

function freeSpot(
  x0: number,
  y0: number,
  width: number,
  height: number,
  nodes: ImageProjectNode[],
) {
  const pad = 24;
  const collides = (x: number, y: number) =>
    nodes.some(
      (node) =>
        x < node.x + node.width + pad &&
        x + width + pad > node.x &&
        y < node.y + node.height + pad &&
        y + height + pad > node.y,
    );
  if (!collides(x0, y0)) return { x: x0, y: y0 };
  const offsets: Array<[number, number]> = [];
  for (let step = 1; step <= 40; step += 1) {
    offsets.push(
      [step, step],
      [step, 0],
      [0, step],
      [-step, 0],
      [0, -step],
      [-step, step],
      [step, -step],
      [-step, -step],
    );
  }
  for (const [dx, dy] of offsets) {
    const x = Math.max(0, x0 + dx * 40);
    const y = Math.max(0, y0 + dy * 40);
    if (!collides(x, y)) return { x, y };
  }
  return { x: x0, y: y0 };
}

function stripForExport(meta: Record<string, unknown>) {
  const copy = { ...meta };
  delete copy.output;
  delete copy.run_state;
  delete copy.error;
  delete copy.message;
  delete copy.analysis;
  delete copy.provider_task_id;
  return copy;
}

const TERMINAL_RUN_STATUSES = new Set(["succeeded", "failed", "canceled"]);

function runStateOfStep(status: string): string {
  if (status === "succeeded") return "done";
  if (status === "failed") return "failed";
  if (status === "skipped") return "skipped";
  if (status === "running" || status === "waiting_async") return "running";
  return "queued";
}

function withRunStepStates(nodes: ImageProjectNode[], steps: RunStepView[]): ImageProjectNode[] {
  const latest = new Map<number, RunStepView>();
  for (const step of steps) {
    const nodeId = Number((step.inputSnapshot as Record<string, unknown>).node_id);
    if (!Number.isInteger(nodeId) || nodeId <= 0) continue;
    const prev = latest.get(nodeId);
    if (!prev || step.orderIndex >= prev.orderIndex) latest.set(nodeId, step);
  }
  if (!latest.size) return nodes;
  return nodes.map((node) => {
    const step = latest.get(node.id);
    if (!step) return node;
    const output = Object.keys(step.outputSnapshot).length ? step.outputSnapshot : null;
    return {
      ...node,
      meta: {
        ...node.meta,
        run_state: runStateOfStep(step.status),
        ...(output ? { output } : {}),
        ...(step.error
          ? { error: step.error }
          : step.status === "succeeded" || step.status === "skipped"
            ? { error: "" }
            : {}),
      },
    };
  });
}

function RunChip({ node }: { node: ImageProjectNode }) {
  const state = runStateOf(node);
  return (
    <span className="flex shrink-0 items-center gap-1 rounded-full bg-surface-muted px-1.5 py-0.5 text-[9px] text-ink-muted">
      <span className={cn("h-1.5 w-1.5 rounded-full", state.tone)} />
      {state.label}
    </span>
  );
}

function Palette({
  onAdd,
  compact,
}: {
  onAdd: (type: WorkflowNodeType) => void;
  compact?: boolean;
}) {
  const [keyword, setKeyword] = useState("");
  const key = keyword.trim().toLowerCase();

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b border-hairline p-2.5">
        <input
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          placeholder="搜索节点"
          className="h-8 w-full rounded-[7px] border border-hairline bg-surface-muted px-2.5 text-[12px] text-ink outline-none focus:border-brand"
        />
      </div>
      <div className={cn("min-h-0 flex-1 overflow-auto p-2", compact && "pb-16")}>
        {WORKFLOW_GROUPS.map((group) => {
          const types = group.types.filter((type) => {
            if (!key) return true;
            const spec = WORKFLOW_NODE_SPECS[type];
            return (
              spec.label.toLowerCase().includes(key) ||
              spec.description.toLowerCase().includes(key)
            );
          });
          if (!types.length) return null;
          return (
            <div key={group.key} className="mb-3">
              <p className="mb-1.5 flex items-center gap-1.5 px-1 text-[11px] font-medium text-ink-dim">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: group.accent }} />
                {group.label}
              </p>
              <div className="space-y-1">
                {types.map((type) => {
                  const spec = WORKFLOW_NODE_SPECS[type];
                  return (
                    <button
                      key={type}
                      type="button"
                      onClick={() => onAdd(type)}
                      title={spec.description}
                      className="group flex w-full items-center gap-2 rounded-[8px] border border-transparent bg-surface-muted/70 px-2 py-1.5 text-left transition hover:border-brand/40 hover:bg-surface"
                    >
                      <span
                        className="grid h-5 w-5 shrink-0 place-items-center rounded-[5px] text-[9px] font-semibold text-white"
                        style={{ background: group.accent }}
                      >
                        {spec.label.slice(0, 1)}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[12px] text-ink-strong">{spec.label}</span>
                        <span className="block truncate text-[10px] text-ink-dim">{spec.description}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function WorkflowCanvas({ projectId }: { projectId: number }) {
  const router = useRouter();
  const { user, ready, openLogin, refreshUser } = useAuth();
  const { costOf } = useSite();

  const canvasRef = useRef<HTMLDivElement>(null);
  const vpRef = useRef<Viewport>({ x: 60, y: 60, zoom: 1 });
  const tempIdRef = useRef(-1);
  // 乐观创建后又被删除的临时节点，创建请求返回时需要清理服务端记录
  const removedTempRef = useRef<Set<number>>(new Set());
  const viewportReadyRef = useRef(false);

  const [project, setProject] = useState<ImageProjectDetail | null>(null);
  const [recipeList, setRecipeList] = useState(WORKFLOW_RECIPES);
  const [nodes, setNodes] = useState<ImageProjectNode[]>([]);
  const [edges, setEdges] = useState<ImageProjectEdge[]>([]);
  const [viewport, setViewport] = useState<Viewport>({ x: 60, y: 60, zoom: 1 });
  const [title, setTitle] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [activeRunId, setActiveRunId] = useState<number | null>(null);
  const [selectedNodeIds, setSelectedNodeIds] = useState<number[]>([]);
  const [selectedEdgeId, setSelectedEdgeId] = useState(0);
  const [linkDrag, setLinkDrag] = useState<{
    sourceId: number;
    handle: string;
    from: Point;
    to: Point;
  } | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [marquee, setMarquee] = useState<{ start: Point; current: Point; base: number[] } | null>(null);
  const [guides, setGuides] = useState<{ vertical: number[]; horizontal: number[] }>({
    vertical: [],
    horizontal: [],
  });
  const [fullscreenId, setFullscreenId] = useState(0);
  const [contextMenu, setContextMenu] = useState<{
    clientX: number;
    clientY: number;
    world: Point;
    nodeId: number;
    edgeId: number;
  } | null>(null);
  const [agentOpen, setAgentOpen] = useState(false);
  const [recipeMenuOpen, setRecipeMenuOpen] = useState(false);
  const [contextIds, setContextIds] = useState<number[]>([]);
  const [minimapOpen, setMinimapOpen] = useState(true);
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });
  const clipboardRef = useRef<ClipboardPayload | null>(null);
  const groupCounterRef = useRef(1);

  vpRef.current = viewport;
  const canEdit = Boolean(project?.can_edit);

  const applyProjectDetail = useCallback((detail: ImageProjectDetail) => {
    setNodes(
      detail.steps.length ? withRunStepStates(detail.nodes, detail.steps) : detail.nodes,
    );
    setEdges(detail.edges);
    // 只有未收口的 Run 才需要继续轮询，历史终态 Run 不再触发轮询
    setActiveRunId(
      detail.run && (detail.run.status === "queued" || detail.run.status === "running")
        ? detail.run.id
        : null,
    );
  }, []);

  useEffect(() => {
    if (!ready || !user) return;
    let alive = true;
    setLoading(true);
    imageProject(projectId)
      .then((detail) => {
        if (!alive) return;
        setProject(detail);
        applyProjectDetail(detail);
        setTitle(detail.title);
        const vp = detail.viewport;
        const next =
          vp && Number.isFinite(vp.zoom) && vp.zoom > 0
            ? { x: vp.x, y: vp.y, zoom: clamp(vp.zoom, MIN_ZOOM, MAX_ZOOM) }
            : { x: 60, y: 60, zoom: 1 };
        setViewport(next);
        vpRef.current = next;
        viewportReadyRef.current = true;
      })
      .catch((cause) => alive && setLoadError(errorMessage(cause)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [ready, user, projectId, applyProjectDetail]);

  useEffect(() => {
    let alive = true;
    frontRecipes()
      .then((items) => {
        if (alive && items.length) setRecipeList(items);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const estimatedPoints = useMemo(
    () => estimateCanvasPoints(nodes, edges, costOf),
    [nodes, edges, costOf],
  );

  useEffect(() => {
    const element = canvasRef.current;
    if (!element) return;
    const measure = () =>
      setCanvasSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [loading]);

  const runIdFromNodes = useMemo(() => {
    for (const node of nodes) {
      const id = Number(node.meta.run_id);
      if (Number.isInteger(id) && id > 0) return id;
    }
    return null;
  }, [nodes]);

  const hasActiveRun = useMemo(
    () =>
      nodes.some((node) => {
        const state = String(node.meta.run_state || node.meta.state || "").toLowerCase();
        return state === "running" || state === "queued" || state === "processing" || state === "pending";
      }),
    [nodes],
  );

  useEffect(() => {
    if (!hasActiveRun && !activeRunId) return;
    const pollRunId = activeRunId ?? runIdFromNodes;
    let alive = true;
    let attempts = 0;
    const refreshProject = () =>
      imageProject(projectId)
        .then((detail) => {
          if (!alive) return;
          applyProjectDetail(detail);
        })
        .catch(() => undefined);
    const timer = window.setInterval(() => {
      attempts += 1;
      if (attempts > 240) {
        window.clearInterval(timer);
        return;
      }
      if (!pollRunId) {
        void refreshProject();
        return;
      }
      void runDetail(pollRunId)
        .then((detail) => {
          if (!alive) return;
          setNodes((current) => withRunStepStates(current, detail.steps));
          if (!TERMINAL_RUN_STATUSES.has(detail.run.status)) return;
          window.clearInterval(timer);
          void refreshProject();
        })
        .catch(() => {
          if (alive) void refreshProject();
        });
    }, 2500);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [activeRunId, hasActiveRun, projectId, runIdFromNodes, applyProjectDetail]);

  const scheduleViewportSave = useCallback(
    (next: Viewport) => {
      if (!viewportReadyRef.current) return;
      setSaving(true);
      void updateImageProject(projectId, { viewport: next })
        .catch(() => undefined)
        .finally(() => setSaving(false));
    },
    [projectId],
  );

  const zoomAt = useCallback((nextZoom: number, anchor: Point) => {
    setViewport((current) => {
      const zoom = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
      const worldX = (anchor.x - current.x) / current.zoom;
      const worldY = (anchor.y - current.y) / current.zoom;
      return { zoom, x: anchor.x - worldX * zoom, y: anchor.y - worldY * zoom };
    });
  }, []);

  useEffect(() => {
    const element = canvasRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      if (event.ctrlKey || event.metaKey) {
        const current = vpRef.current;
        const factor = Math.exp(-event.deltaY * 0.0018);
        zoomAt(current.zoom * factor, { x: event.clientX - rect.left, y: event.clientY - rect.top });
        return;
      }
      setViewport((current) => ({
        ...current,
        x: current.x - event.deltaX,
        y: current.y - event.deltaY,
      }));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  useEffect(() => {
    if (!viewportReadyRef.current) return;
    const timer = window.setTimeout(() => scheduleViewportSave(viewport), 800);
    return () => window.clearTimeout(timer);
  }, [viewport, scheduleViewportSave]);

  function flash(message: string) {
    setNotice(message);
    setError("");
    window.setTimeout(() => setNotice((current) => (current === message ? "" : current)), 3200);
  }

  function fail(cause: unknown) {
    setError(errorMessage(cause));
    setNotice("");
  }

  function toWorld(clientX: number, clientY: number): Point {
    const rect = canvasRef.current?.getBoundingClientRect();
    const vp = vpRef.current;
    if (!rect) return { x: 0, y: 0 };
    return { x: (clientX - rect.left - vp.x) / vp.zoom, y: (clientY - rect.top - vp.y) / vp.zoom };
  }

  function selectOnly(nodeId: number) {
    setSelectedNodeIds(nodeId ? [nodeId] : []);
    setSelectedEdgeId(0);
  }

  function toggleSelected(nodeId: number) {
    setSelectedNodeIds((current) =>
      current.includes(nodeId) ? current.filter((id) => id !== nodeId) : [...current, nodeId],
    );
    setSelectedEdgeId(0);
  }

  function selectAll() {
    setSelectedNodeIds(nodes.map((node) => node.id));
    setSelectedEdgeId(0);
  }

  function reloadProject() {
    return imageProject(projectId)
      .then((detail) => {
        applyProjectDetail(detail);
      })
      .catch(() => undefined);
  }

  function focusWorld(worldX: number, worldY: number) {
    const width = canvasSize.width || canvasRef.current?.clientWidth || 1200;
    const height = canvasSize.height || canvasRef.current?.clientHeight || 800;
    const zoom = vpRef.current.zoom;
    setViewport({ zoom, x: width / 2 - worldX * zoom, y: height / 2 - worldY * zoom });
  }

  function focusNode(nodeId: number) {
    const node = nodes.find((item) => item.id === nodeId);
    if (!node) return;
    selectOnly(nodeId);
    focusWorld(node.x + node.width / 2, node.y + node.height / 2);
  }

  function startMarquee(event: React.PointerEvent<HTMLDivElement>) {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const start = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const base = [...selectedNodeIds];
    setMarquee({ start, current: start, base });
    const handleMove = (move: PointerEvent) => {
      setMarquee((current) =>
        current
          ? {
              ...current,
              current: { x: move.clientX - rect.left, y: move.clientY - rect.top },
            }
          : current,
      );
    };
    const handleUp = (up: PointerEvent) => {
      window.removeEventListener("pointermove", handleMove);
      const end = { x: up.clientX - rect.left, y: up.clientY - rect.top };
      setMarquee(null);
      if (Math.abs(end.x - start.x) < 3 && Math.abs(end.y - start.y) < 3) return;
      const pointA = toWorld(rect.left + Math.min(start.x, end.x), rect.top + Math.min(start.y, end.y));
      const pointB = toWorld(rect.left + Math.max(start.x, end.x), rect.top + Math.max(start.y, end.y));
      const box: Rect = {
        x: pointA.x,
        y: pointA.y,
        width: pointB.x - pointA.x,
        height: pointB.y - pointA.y,
      };
      const hits = nodes
        .filter((node) =>
          overlaps(box, { x: node.x, y: node.y, width: node.width, height: node.height }),
        )
        .map((node) => node.id);
      setSelectedNodeIds(Array.from(new Set([...base, ...hits])));
      setSelectedEdgeId(0);
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp, { once: true });
  }

  function startPan(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest("[data-node-id], [data-group-label], button, input, textarea, select, a, [data-edge-id]")) {
      return;
    }
    setContextMenu(null);
    if (event.shiftKey) {
      startMarquee(event);
      return;
    }
    setSelectedNodeIds([]);
    setSelectedEdgeId(0);
    const start = { clientX: event.clientX, clientY: event.clientY };
    const origin = { ...vpRef.current };
    const handleMove = (move: PointerEvent) => {
      setViewport({
        ...origin,
        x: origin.x + (move.clientX - start.clientX),
        y: origin.y + (move.clientY - start.clientY),
      });
    };
    const handleUp = () => {
      window.removeEventListener("pointermove", handleMove);
      scheduleViewportSave(vpRef.current);
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp, { once: true });
  }

  function startDrag(event: React.PointerEvent<HTMLElement>, dragNodes: ImageProjectNode[]) {
    if (!canEdit || !dragNodes.length) return;
    event.preventDefault();
    const start = { clientX: event.clientX, clientY: event.clientY };
    const origin = dragNodes.map((node) => ({ id: node.id, x: node.x, y: node.y }));
    const ids = new Set(origin.map((item) => item.id));
    const baseBounds = boundsOf(dragNodes);
    const others = nodes.filter((node) => !ids.has(node.id));
    const offsetX = Math.min(...dragNodes.map((node) => node.x));
    const offsetY = Math.min(...dragNodes.map((node) => node.y));
    let latest = origin;
    const handleMove = (move: PointerEvent) => {
      const zoom = vpRef.current.zoom;
      let dx = Math.max(-offsetX, (move.clientX - start.clientX) / zoom);
      let dy = Math.max(-offsetY, (move.clientY - start.clientY) / zoom);
      if (others.length) {
        const snap = snapBounds(
          { ...baseBounds, x: baseBounds.x + dx, y: baseBounds.y + dy },
          others,
          zoom,
        );
        dx += snap.dx;
        dy += snap.dy;
        setGuides({ vertical: snap.vertical, horizontal: snap.horizontal });
      }
      latest = origin.map((item) => ({
        id: item.id,
        x: Math.max(0, Math.round(item.x + dx)),
        y: Math.max(0, Math.round(item.y + dy)),
      }));
      const positions = new Map(latest.map((item) => [item.id, item]));
      setNodes((current) =>
        current.map((node) => {
          const position = positions.get(node.id);
          return position ? { ...node, x: position.x, y: position.y } : node;
        }),
      );
    };
    const handleUp = () => {
      window.removeEventListener("pointermove", handleMove);
      setGuides({ vertical: [], horizontal: [] });
      const changed = latest.filter(
        (item, index) => item.x !== origin[index].x || item.y !== origin[index].y,
      );
      const persisted = changed.filter((item) => item.id > 0);
      if (!persisted.length) return;
      void Promise.all(
        persisted.map((item) =>
          updateImageNode(projectId, item.id, { x: item.x, y: item.y }).then(
            ({ node: saved }) => saved,
          ),
        ),
      )
        .then((saved) => {
          const map = new Map(saved.map((node) => [node.id, node]));
          setNodes((current) => current.map((node) => map.get(node.id) ?? node));
        })
        .catch((cause) => {
          fail(cause);
          void reloadProject();
        });
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp, { once: true });
  }

  function startNodeDrag(event: React.PointerEvent<HTMLDivElement>, node: ImageProjectNode) {
    if (event.button !== 0) return;
    event.stopPropagation();
    if (event.shiftKey || event.metaKey || event.ctrlKey) {
      toggleSelected(node.id);
      return;
    }
    const selection = selectedNodeIds.includes(node.id) ? selectedNodeIds : [node.id];
    if (!selectedNodeIds.includes(node.id)) selectOnly(node.id);
    const dragNodes = nodes.filter((item) => selection.includes(item.id));
    if (!dragNodes.some((item) => item.id === node.id)) dragNodes.push(node);
    startDrag(event, dragNodes);
  }

  function startGroupDrag(event: React.PointerEvent<HTMLElement>, group: GroupInfo) {
    if (event.button !== 0) return;
    event.stopPropagation();
    setSelectedNodeIds(group.nodes.map((node) => node.id));
    setSelectedEdgeId(0);
    startDrag(event, group.nodes);
  }

  function toggleContext(nodeId: number) {
    setContextIds((current) =>
      current.includes(nodeId) ? current.filter((id) => id !== nodeId) : [...current, nodeId],
    );
  }

  function groupSelection() {
    const members = nodes.filter((node) => selectedNodeIds.includes(node.id));
    if (members.length < 2) {
      flash("至少选择两个节点才能组合");
      return;
    }
    const groupId = `g${Date.now().toString(36)}`;
    const name = `分组 ${groupCounterRef.current++}`;
    const color = GROUP_COLORS[(members.length + groupCounterRef.current) % GROUP_COLORS.length];
    void Promise.all(
      members.map((node) =>
        patchNode(node.id, {
          meta: { ...node.meta, group_id: groupId, group_name: name, group_color: color },
        }),
      ),
    ).then(() => flash(`已组合 ${members.length} 个节点`));
  }

  function ungroupSelection() {
    const members = nodes.filter((node) => selectedNodeIds.includes(node.id));
    const groupIds = new Set(
      members.map((node) => String(node.meta.group_id || "")).filter(Boolean),
    );
    if (groupIds.size !== 1) {
      flash("请选择同一个分组内的节点");
      return;
    }
    const groupId = Array.from(groupIds)[0];
    const all = nodes.filter((node) => String(node.meta.group_id || "") === groupId);
    void Promise.all(
      all.map((node) => patchNode(node.id, { meta: withoutGroup(node.meta) })),
    ).then(() => flash("已解散分组"));
  }

  function ungroupGroup(group: GroupInfo) {
    if (!canEdit) return;
    void Promise.all(
      group.nodes.map((node) => patchNode(node.id, { meta: withoutGroup(node.meta) })),
    ).then(() => flash("已解散分组"));
  }

  async function removeNodes(nodeIds: number[]) {
    if (!canEdit) return;
    const idSet = new Set(nodeIds.filter((id) => id !== 0));
    if (!idSet.size) return;
    idSet.forEach((id) => {
      if (id < 0) removedTempRef.current.add(id);
    });
    const previousNodes = nodes;
    const previousEdges = edges;
    setNodes((current) => current.filter((node) => !idSet.has(node.id)));
    setEdges((current) =>
      current.filter(
        (edge) => !idSet.has(edge.source_node_id) && !idSet.has(edge.target_node_id),
      ),
    );
    setSelectedNodeIds((current) => current.filter((id) => !idSet.has(id)));
    setContextIds((current) => current.filter((id) => !idSet.has(id)));
    setSelectedEdgeId(0);
    const persisted = Array.from(idSet).filter((id) => id > 0);
    if (!persisted.length) return;
    try {
      await Promise.all(persisted.map((id) => deleteImageNode(projectId, id)));
    } catch (cause) {
      setNodes(previousNodes);
      setEdges(previousEdges);
      fail(cause);
      void reloadProject();
    }
  }

  function copySelection() {
    const selected = nodes.filter((node) => selectedNodeIds.includes(node.id));
    if (!selected.length) {
      flash("先选择要复制的节点");
      return;
    }
    const idSet = new Set(selected.map((node) => node.id));
    const payload: ClipboardPayload = {
      nodes: selected.map(stripForCopy),
      edges: edges
        .filter((edge) => idSet.has(edge.source_node_id) && idSet.has(edge.target_node_id))
        .map((edge) => ({
          source: edge.source_node_id,
          target: edge.target_node_id,
          source_handle: edge.source_handle || "",
        })),
    };
    clipboardRef.current = payload;
    try {
      window.localStorage.setItem(CLIPBOARD_KEY, JSON.stringify(payload));
    } catch {
      // 超过 localStorage 配额时仍保留内存剪贴板
    }
    flash(`已复制 ${selected.length} 个节点`);
  }

  function readClipboard(): ClipboardPayload | null {
    if (clipboardRef.current) return clipboardRef.current;
    try {
      const raw = window.localStorage.getItem(CLIPBOARD_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as ClipboardPayload;
      if (!Array.isArray(parsed?.nodes) || !Array.isArray(parsed?.edges)) return null;
      clipboardRef.current = parsed;
      return parsed;
    } catch {
      return null;
    }
  }

  async function duplicatePayload(payload: ClipboardPayload) {
    if (!canEdit) {
      flash("只读工作流，无法复制节点");
      return;
    }
    if (!payload.nodes.length) return;
    flash("正在复制节点…");
    try {
      const used = [...nodes];
      const created: ImageProjectNode[] = [];
      const idMap = new Map<number, number>();
      for (const item of payload.nodes) {
        const spot = freeSpot(
          item.x + 64,
          item.y + 64,
          item.width,
          item.height,
          used,
        );
        const createdNode = (
          await createImageNode(projectId, {
            type: item.type,
            title: item.title,
            content: item.content,
            x: spot.x,
            y: spot.y,
            width: item.width,
            height: item.height,
            meta: item.meta,
          })
        ).node;
        const saved = item.media_url
          ? (await updateImageNode(projectId, createdNode.id, { media_url: item.media_url })).node
          : createdNode;
        idMap.set(item.id, saved.id);
        used.push(saved);
        created.push(saved);
      }
      const newEdges: ImageProjectEdge[] = [];
      for (const edge of payload.edges) {
        const source = idMap.get(edge.source);
        const target = idMap.get(edge.target);
        if (!source || !target) continue;
        const { edge: createdEdge } = await createImageEdge(projectId, {
          source_node_id: source,
          target_node_id: target,
          source_handle: edge.source_handle || "",
        });
        newEdges.push(createdEdge);
      }
      setNodes((current) => [...current, ...created]);
      setEdges((current) => [...current, ...newEdges]);
      setSelectedNodeIds(created.map((node) => node.id));
      setSelectedEdgeId(0);
      flash(`已复制 ${created.length} 个节点`);
    } catch (cause) {
      fail(cause);
      void reloadProject();
    }
  }

  function pasteClipboard() {
    const payload = readClipboard();
    if (!payload) {
      flash("剪贴板为空，先复制节点");
      return;
    }
    void duplicatePayload(payload);
  }

  function duplicateSelection() {
    const selected = nodes.filter((node) => selectedNodeIds.includes(node.id));
    if (!selected.length) {
      flash("先选择要复制的节点");
      return;
    }
    const idSet = new Set(selected.map((node) => node.id));
    void duplicatePayload({
      nodes: selected.map(stripForCopy),
      edges: edges
        .filter((edge) => idSet.has(edge.source_node_id) && idSet.has(edge.target_node_id))
        .map((edge) => ({
          source: edge.source_node_id,
          target: edge.target_node_id,
          source_handle: edge.source_handle || "",
        })),
    });
  }

  function agentOrigin(): Point {
    if (!nodes.length) {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return { x: 120, y: 120 };
      const world = toWorld(rect.left + rect.width / 2 - 180, rect.top + 120);
      return { x: Math.max(0, Math.round(world.x)), y: Math.max(0, Math.round(world.y)) };
    }
    const bounds = boundsOf(nodes);
    return {
      x: Math.max(0, Math.round(bounds.x + bounds.width + 120)),
      y: Math.max(0, Math.round(bounds.y)),
    };
  }

  async function applyAgentActions(actions: AgentAction[]) {
    if (!canEdit) {
      flash("只读工作流，无法应用改动");
      throw new Error("只读工作流");
    }
    if (!actions.length) return;
    const used = [...nodes];
    const created: ImageProjectNode[] = [];
    const refs = new Map<string, number>();
    const connections: Array<{ source: string | number; target: string | number; handle: string }> = [];
    const updates: AgentAction[] = [];
    let origin = agentOrigin();
    let customIndex = 0;
    try {
      for (const action of actions) {
        if (action.type === "apply_recipe") {
          const plan = buildRecipePlan(action.recipe, origin);
          if (!plan) continue;
          const planRefs = new Map<string, number>();
          for (const item of plan.nodes) {
            const spot = freeSpot(item.x, item.y, item.width, item.height, used);
            const { node } = await createImageNode(projectId, {
              type: item.type,
              title: item.title,
              content: item.content ?? "",
              x: spot.x,
              y: spot.y,
              width: item.width,
              height: item.height,
              meta: item.meta ?? {},
            });
            planRefs.set(item.ref, node.id);
            refs.set(item.ref, node.id);
            used.push(node);
            created.push(node);
            setNodes((current) => [...current, node]);
          }
          plan.edges.forEach((edge) => {
            connections.push({
              source: edge.source,
              target: edge.target,
              handle: edge.source_handle || "",
            });
          });
          const maxX = Math.max(...plan.nodes.map((item) => item.x + item.width));
          origin = { x: Math.round(maxX + 160), y: origin.y };
          continue;
        }
        if (action.type === "add_node") {
          const spec = WORKFLOW_NODE_SPECS[action.node_type];
          const x = origin.x + (customIndex % 3) * 380;
          const y = origin.y + Math.floor(customIndex / 3) * 360;
          const spot = freeSpot(x, y, spec.width, spec.height, used);
          const { node } = await createImageNode(projectId, {
            type: action.node_type,
            title: action.title || spec.label,
            content: action.content ?? "",
            x: spot.x,
            y: spot.y,
            width: spec.width,
            height: spec.height,
            meta: action.meta ?? {},
          });
          refs.set(action.ref || `n${customIndex + 1}`, node.id);
          used.push(node);
          created.push(node);
          setNodes((current) => [...current, node]);
          customIndex += 1;
          continue;
        }
        if (action.type === "connect") {
          connections.push({
            source: action.source,
            target: action.target,
            handle: action.source_handle || "",
          });
          continue;
        }
        updates.push(action);
      }

      const resolve = (value: string | number): number => {
        if (typeof value === "number") return value;
        if (refs.has(value)) return refs.get(value) ?? 0;
        const numeric = Number(value);
        return Number.isInteger(numeric) && numeric > 0 ? numeric : 0;
      };

      const newEdges: ImageProjectEdge[] = [];
      for (const connection of connections) {
        const source = resolve(connection.source);
        const target = resolve(connection.target);
        if (!source || !target || source === target) continue;
        if (used.some((node) => node.id === source) === false) continue;
        if (used.some((node) => node.id === target) === false) continue;
        if (
          edges.some(
            (edge) =>
              edge.source_node_id === source &&
              edge.target_node_id === target &&
              (edge.source_handle || "") === connection.handle,
          ) ||
          newEdges.some(
            (edge) =>
              edge.source_node_id === source &&
              edge.target_node_id === target &&
              (edge.source_handle || "") === connection.handle,
          )
        ) {
          continue;
        }
        const { edge } = await createImageEdge(projectId, {
          source_node_id: source,
          target_node_id: target,
          source_handle: connection.handle,
        });
        newEdges.push(edge);
        setEdges((current) => [...current, edge]);
      }

      for (const action of updates) {
        if (action.type === "set_prompt") {
          const { node } = await updateImageNode(projectId, action.node_id, {
            content: action.content,
          });
          setNodes((current) => current.map((item) => (item.id === node.id ? node : item)));
        } else if (action.type === "set_meta") {
          const target = used.find((node) => node.id === action.node_id);
          if (!target) continue;
          const { node } = await updateImageNode(projectId, action.node_id, {
            meta: { ...target.meta, ...action.meta },
          });
          setNodes((current) => current.map((item) => (item.id === node.id ? node : item)));
        } else if (action.type === "patch_node") {
          const { node } = await updateImageNode(projectId, action.node_id, action.patch);
          setNodes((current) => current.map((item) => (item.id === node.id ? node : item)));
        }
      }

      if (created.length) {
        setSelectedNodeIds(created.map((node) => node.id));
        setSelectedEdgeId(0);
      }
      flash(
        `AI 已应用：新增 ${created.length} 个节点、${newEdges.length} 条连线${
          updates.length ? `、调整 ${updates.length} 处` : ""
        }`,
      );
    } catch (cause) {
      fail(cause);
      void reloadProject();
      throw cause;
    }
  }

  function autoLayout() {
    if (!canEdit || !nodes.length) return;
    if (nodes.length > 1 && !window.confirm("整理布局会移动所有节点，继续吗？")) return;
    const ids = new Set(nodes.map((node) => node.id));
    if (!edges.length) {
      const updates = nodes.map((node, index) => ({
        id: node.id,
        x: 80 + (index % 4) * 400,
        y: 80 + Math.floor(index / 4) * 360,
      }));
      void persistLayout(updates);
      return;
    }
    const indegree = new Map<number, number>();
    const outgoing = new Map<number, number[]>();
    nodes.forEach((node) => indegree.set(node.id, 0));
    edges.forEach((edge) => {
      if (!ids.has(edge.source_node_id) || !ids.has(edge.target_node_id)) return;
      if (edge.source_node_id === edge.target_node_id) return;
      indegree.set(edge.target_node_id, (indegree.get(edge.target_node_id) ?? 0) + 1);
      outgoing.set(edge.source_node_id, [
        ...(outgoing.get(edge.source_node_id) ?? []),
        edge.target_node_id,
      ]);
    });
    const layers = new Map<number, number>();
    const queue = nodes.filter((node) => (indegree.get(node.id) ?? 0) === 0).map((node) => node.id);
    queue.forEach((id) => layers.set(id, 0));
    const pending = new Map(indegree);
    let cursor = 0;
    while (cursor < queue.length) {
      const current = queue[cursor++];
      for (const next of outgoing.get(current) ?? []) {
        layers.set(next, Math.max(layers.get(next) ?? 0, (layers.get(current) ?? 0) + 1));
        pending.set(next, (pending.get(next) ?? 1) - 1);
        if ((pending.get(next) ?? 0) <= 0) queue.push(next);
      }
    }
    const maxLayer = Math.max(0, ...Array.from(layers.values()));
    nodes.forEach((node) => {
      if (!layers.has(node.id)) layers.set(node.id, maxLayer + 1);
    });
    const columns = new Map<number, ImageProjectNode[]>();
    nodes.forEach((node) => {
      const layer = layers.get(node.id) ?? 0;
      columns.set(layer, [...(columns.get(layer) ?? []), node]);
    });
    const updates: Array<{ id: number; x: number; y: number }> = [];
    Array.from(columns.entries())
      .sort(([a], [b]) => a - b)
      .forEach(([layer, members]) => {
        let y = 80;
        members
          .slice()
          .sort((a, b) => a.y - b.y || a.id - b.id)
          .forEach((node) => {
            updates.push({ id: node.id, x: 80 + layer * 400, y });
            y += node.height + 48;
          });
      });
    void persistLayout(updates);
  }

  async function persistLayout(updates: Array<{ id: number; x: number; y: number }>) {
    const positions = new Map(updates.map((item) => [item.id, item]));
    const nextNodes = nodes.map((node) => {
      const position = positions.get(node.id);
      return position ? { ...node, x: position.x, y: position.y } : node;
    });
    setNodes(nextNodes);
    try {
      await Promise.all(
        updates
          .filter((item) => item.id > 0)
          .map((item) => updateImageNode(projectId, item.id, { x: item.x, y: item.y })),
      );
      flash("布局已整理");
      window.setTimeout(() => fitViewTo(nextNodes), 80);
    } catch (cause) {
      fail(cause);
      void reloadProject();
    }
  }

  function openContextMenu(event: React.MouseEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, select")) return;
    event.preventDefault();
    const nodeElement = target.closest("[data-node-id]");
    const edgeElement = target.closest("[data-edge-id]");
    const nodeId = nodeElement ? Number(nodeElement.getAttribute("data-node-id")) : 0;
    const edgeId = edgeElement ? Number(edgeElement.getAttribute("data-edge-id")) : 0;
    if (nodeId && !selectedNodeIds.includes(nodeId)) selectOnly(nodeId);
    if (edgeId) {
      setSelectedEdgeId(edgeId);
      setSelectedNodeIds([]);
    }
    setContextMenu({
      clientX: event.clientX,
      clientY: event.clientY,
      world: toWorld(event.clientX, event.clientY),
      nodeId,
      edgeId,
    });
  }

  function startLink(
    event: React.PointerEvent<HTMLElement>,
    node: ImageProjectNode,
    handle = "",
  ) {
    if (!canEdit) return;
    event.preventDefault();
    event.stopPropagation();
    const from = edgeAnchor(node, handle);
    const to = toWorld(event.clientX, event.clientY);
    setLinkDrag({ sourceId: node.id, handle, from, to });
    const handleMove = (move: PointerEvent) => {
      setLinkDrag((current) => (current ? { ...current, to: toWorld(move.clientX, move.clientY) } : current));
    };
    const handleUp = (up: PointerEvent) => {
      window.removeEventListener("pointermove", handleMove);
      setLinkDrag(null);
      const element = document.elementFromPoint(up.clientX, up.clientY);
      const port = element instanceof Element ? element.closest("[data-port-input]") : null;
      const targetId = Number(port?.getAttribute("data-port-input"));
      if (!targetId || targetId === node.id) return;
      if (node.id < 0 || targetId < 0) {
        flash("节点还在创建中，请稍后再连线");
        return;
      }
      if (
        edges.some(
          (edge) =>
            edge.source_node_id === node.id &&
            edge.target_node_id === targetId &&
            (edge.source_handle || "") === handle,
        )
      ) {
        flash("这两个节点已经连接");
        return;
      }
      const tempId = tempIdRef.current--;
      const optimistic: ImageProjectEdge = {
        id: tempId,
        project_id: projectId,
        source_node_id: node.id,
        target_node_id: targetId,
        source_handle: handle,
        label: "",
        meta: {},
      };
      setEdges((current) => [...current, optimistic]);
      void createImageEdge(projectId, {
        source_node_id: node.id,
        target_node_id: targetId,
        source_handle: handle,
      })
        .then(({ edge }) =>
          setEdges((current) => current.map((item) => (item.id === tempId ? edge : item))),
        )
        .catch((cause) => {
          setEdges((current) => current.filter((item) => item.id !== tempId));
          fail(cause);
        });
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp, { once: true });
  }

  function addNode(type: WorkflowNodeType, at?: Point) {
    if (!canEdit) return;
    const spec = WORKFLOW_NODE_SPECS[type];
    const rect = canvasRef.current?.getBoundingClientRect();
    const vp = vpRef.current;
    const centerX = at?.x ?? (rect ? (rect.width / 2 - vp.x) / vp.zoom : 320);
    const centerY = at?.y ?? (rect ? (rect.height / 2 - vp.y) / vp.zoom : 220);
    const tempId = tempIdRef.current--;
    const spot = freeSpot(
      Math.max(0, Math.round(centerX - spec.width / 2)),
      Math.max(0, Math.round(centerY - spec.height / 2)),
      spec.width,
      spec.height,
      nodes,
    );
    const x = spot.x;
    const y = spot.y;
    const optimistic: ImageProjectNode = {
      id: tempId,
      project_id: projectId,
      type,
      title: spec.label,
      content: "",
      media_url: "",
      meta: { ...(DEFAULT_META[type] || {}) },
      x,
      y,
      width: spec.width,
      height: spec.height,
    };
    setNodes((current) => [...current, optimistic]);
    setSelectedNodeIds([tempId]);
    setSelectedEdgeId(0);
    setPaletteOpen(false);
    void createImageNode(projectId, {
      type,
      title: spec.label,
      x,
      y,
      width: spec.width,
      height: spec.height,
      meta: optimistic.meta,
    })
      .then(({ node }) => {
        if (removedTempRef.current.delete(tempId)) {
          // 创建还没返回节点就被删除了，回收服务端刚创建的节点
          void deleteImageNode(projectId, node.id).catch(() => undefined);
          return;
        }
        setNodes((current) => current.map((item) => (item.id === tempId ? node : item)));
        setSelectedNodeIds((current) =>
          current.map((id) => (id === tempId ? node.id : id)),
        );
      })
      .catch((cause) => {
        setNodes((current) => current.filter((item) => item.id !== tempId));
        fail(cause);
      });
  }

  async function patchNode(nodeId: number, patch: NodePatch) {
    setNodes((current) =>
      current.map((item) => (item.id === nodeId ? { ...item, ...patch } : item)),
    );
    if (nodeId < 0) return;
    try {
      const { node } = await updateImageNode(projectId, nodeId, patch);
      setNodes((current) => current.map((item) => (item.id === nodeId ? node : item)));
    } catch (cause) {
      fail(cause);
    }
  }

  async function removeNode(nodeId: number) {
    await removeNodes([nodeId]);
  }

  async function removeEdge(edgeId: number) {
    if (!canEdit) return;
    const previous = edges;
    setEdges((current) => current.filter((item) => item.id !== edgeId));
    setSelectedEdgeId(0);
    if (edgeId < 0) return;
    try {
      await deleteImageEdge(projectId, edgeId);
    } catch (cause) {
      setEdges(previous);
      fail(cause);
    }
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const editing = Boolean(
        target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.tagName === "SELECT" ||
            target.isContentEditable),
      );
      if (event.key === "Escape") {
        setContextMenu(null);
        setFullscreenId(0);
        if (!editing) setSelectedNodeIds([]);
        return;
      }
      if (editing) return;
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.code === "KeyA") {
        event.preventDefault();
        selectAll();
        return;
      }
      if (mod && event.code === "KeyC") {
        event.preventDefault();
        copySelection();
        return;
      }
      if (mod && event.code === "KeyV") {
        event.preventDefault();
        pasteClipboard();
        return;
      }
      if (mod && event.code === "KeyD") {
        event.preventDefault();
        duplicateSelection();
        return;
      }
      if (mod && event.code === "KeyG") {
        event.preventDefault();
        if (event.shiftKey) ungroupSelection();
        else groupSelection();
        return;
      }
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      if (!selectedNodeIds.length && !selectedEdgeId) return;
      event.preventDefault();
      if (selectedEdgeId) void removeEdge(selectedEdgeId);
      else void removeNodes(selectedNodeIds);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  async function handleRun(nodeIds?: number[]) {
    if (running) return;
    if (nodes.some((node) => node.id < 0)) {
      flash("节点还在创建中，请稍后再运行");
      return;
    }
    setRunning(true);
    setError("");
    const targets = nodeIds?.length
      ? new Set(nodeIds)
      : new Set(
          nodes
            .filter((node) => isWorkflowNodeType(node.type) && WORKFLOW_NODE_SPECS[node.type].executable)
            .map((node) => node.id),
        );
    setNodes((current) =>
      current.map((item) =>
        targets.has(item.id) ? { ...item, meta: { ...item.meta, run_state: "running" } } : item,
      ),
    );
    try {
      const result = await runWorkflow(projectId, nodeIds);
      setActiveRunId(result.runId ?? null);
      setNodes((current) => {
        const map = new Map(result.nodes.map((node) => [node.id, node]));
        return current.map((node) => map.get(node.id) ?? node);
      });
      flash(result.message || `已完成 ${result.executed} 个节点`);
    } catch (cause) {
      fail(cause);
      void imageProject(projectId)
        .then((detail) => {
          applyProjectDetail(detail);
        })
        .catch(() => undefined);
    } finally {
      setRunning(false);
      void refreshUser().catch(() => undefined);
    }
  }

  async function saveAll() {
    setSaving(true);
    setError("");
    try {
      await updateImageProject(projectId, { title: title.trim() || "未命名工作流", viewport });
      setProject((current) => (current ? { ...current, title } : current));
      flash("工作流已保存");
    } catch (cause) {
      fail(cause);
    } finally {
      setSaving(false);
    }
  }

  async function removeWorkflow() {
    if (!project) return;
    if (!window.confirm(`确定删除工作流「${project.title}」吗？删除后无法恢复。`)) return;
    try {
      await deleteImageProject(projectId);
      router.push("/projects");
    } catch (cause) {
      fail(cause);
    }
  }

  async function copyToMine() {
    try {
      const copy = await duplicateImageProject(projectId);
      router.push(`/projects/${copy.id}`);
    } catch (cause) {
      fail(cause);
    }
  }

  function exportJson() {
    const payload = {
      format: "manju-workflow",
      version: 1,
      title: title || project?.title || "工作流",
      description: project?.description || "",
      nodes: nodes.map((node, index) => ({
        key: String(index + 1),
        type: node.type,
        title: node.title,
        content: node.content,
        media_url: node.media_url,
        x: node.x,
        y: node.y,
        width: node.width,
        height: node.height,
        meta: stripForExport(node.meta),
      })),
      edges: edges.map((edge) => {
        const sourceIndex = nodes.findIndex((node) => node.id === edge.source_node_id);
        const targetIndex = nodes.findIndex((node) => node.id === edge.target_node_id);
        return {
          source: String(sourceIndex + 1),
          target: String(targetIndex + 1),
          ...(edge.source_handle ? { source_handle: edge.source_handle } : {}),
          label: edge.label,
        };
      }),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${(title || "workflow").replace(/[\\/:*?"<>|]/g, "_")}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function fitViewTo(list: ImageProjectNode[]) {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    if (!list.length) {
      setViewport({ x: 60, y: 60, zoom: 1 });
      return;
    }
    const bounds = boundsOf(list);
    const padding = 80;
    const zoom = clamp(
      Math.min(
        (rect.width - padding * 2) / Math.max(bounds.width, 1),
        (rect.height - padding * 2) / Math.max(bounds.height, 1),
      ),
      MIN_ZOOM,
      1.2,
    );
    setViewport({
      zoom,
      x: (rect.width - bounds.width * zoom) / 2 - bounds.x * zoom,
      y: (rect.height - bounds.height * zoom) / 2 - bounds.y * zoom,
    });
  }

  function fitView() {
    fitViewTo(nodes);
  }

  function fitSelection() {
    const selected = nodes.filter((node) => selectedNodeIds.includes(node.id));
    fitViewTo(selected.length ? selected : nodes);
  }

  const nodeMap = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  const edgeList = useMemo(
    () =>
      edges
        .map((edge) => {
          const source = nodeMap.get(edge.source_node_id);
          const target = nodeMap.get(edge.target_node_id);
          return source && target
            ? {
                edge,
                source,
                target,
                from: edgeAnchor(source, edge.source_handle || ""),
                path: edgePath(source, target, edge.source_handle || ""),
              }
            : null;
        })
        .filter((value): value is NonNullable<typeof value> => Boolean(value)),
    [edges, nodeMap],
  );

  const groups = useMemo<GroupInfo[]>(() => {
    const map = new Map<string, ImageProjectNode[]>();
    nodes.forEach((node) => {
      const groupId = typeof node.meta.group_id === "string" ? node.meta.group_id : "";
      if (!groupId) return;
      map.set(groupId, [...(map.get(groupId) ?? []), node]);
    });
    return Array.from(map.entries()).map(([id, members], index) => {
      const bounds = boundsOf(members);
      const rawColor = members[0]?.meta.group_color;
      return {
        id,
        name:
          (typeof members[0]?.meta.group_name === "string" && members[0].meta.group_name) ||
          `分组 ${index + 1}`,
        color:
          typeof rawColor === "string" && rawColor
            ? rawColor
            : GROUP_COLORS[index % GROUP_COLORS.length],
        x: bounds.x - 18,
        y: bounds.y - 38,
        width: bounds.width + 36,
        height: bounds.height + 56,
        nodes: members,
      };
    });
  }, [nodes]);

  const selectedGroupId = useMemo(() => {
    const ids = new Set(
      nodes
        .filter((node) => selectedNodeIds.includes(node.id))
        .map((node) => String(node.meta.group_id || ""))
        .filter(Boolean),
    );
    return ids.size === 1 ? Array.from(ids)[0] : "";
  }, [nodes, selectedNodeIds]);

  const minimap = useMemo(() => {
    if (!nodes.length || !canvasSize.width || !canvasSize.height) return null;
    const pad = 120;
    const bounds = boundsOf(nodes);
    const worldWidth = Math.max(bounds.width + pad * 2, 1);
    const worldHeight = Math.max(bounds.height + pad * 2, 1);
    const width = 176;
    const height = 118;
    const scale = Math.min(width / worldWidth, height / worldHeight);
    const minX = bounds.x - pad;
    const minY = bounds.y - pad;
    const offsetX = (width - bounds.width * scale) / 2;
    const offsetY = (height - bounds.height * scale) / 2;
    return {
      width,
      height,
      scale,
      minX,
      minY,
      offsetX,
      offsetY,
      nodes: nodes.map((node) => ({
        id: node.id,
        x: (node.x - bounds.x) * scale + offsetX,
        y: (node.y - bounds.y) * scale + offsetY,
        width: Math.max(2, node.width * scale),
        height: Math.max(2, node.height * scale),
        color: isWorkflowNodeType(node.type)
          ? GROUP_ACCENT[WORKFLOW_NODE_SPECS[node.type].group]
          : "#98a2b3",
      })),
      viewport: {
        x: (-viewport.x / viewport.zoom - bounds.x) * scale + offsetX,
        y: (-viewport.y / viewport.zoom - bounds.y) * scale + offsetY,
        width: (canvasSize.width / viewport.zoom) * scale,
        height: (canvasSize.height / viewport.zoom) * scale,
      },
    };
  }, [nodes, viewport, canvasSize]);

  const selectedNodes = nodes.filter((node) => selectedNodeIds.includes(node.id));
  const fullscreenNode = nodes.find((node) => node.id === fullscreenId) ?? null;
  const marqueeRect = marquee
    ? {
        left: Math.min(marquee.start.x, marquee.current.x),
        top: Math.min(marquee.start.y, marquee.current.y),
        width: Math.abs(marquee.current.x - marquee.start.x),
        height: Math.abs(marquee.current.y - marquee.start.y),
      }
    : null;

  if (!ready) {
    return <div className="grid h-screen place-items-center text-[13px] text-ink-dim">加载中…</div>;
  }

  if (!user) {
    return (
      <div className="grid h-screen place-items-center bg-surface-muted px-4">
        <div className="w-full max-w-[400px] rounded-[16px] border border-hairline bg-surface p-8 text-center shadow-[0_24px_70px_rgba(15,23,42,0.12)]">
          <h1 className="text-[20px] font-semibold text-ink-strong">登录后编辑自由画布</h1>
          <p className="mt-2 text-[13px] text-ink-muted">登录后可运行节点、保存画布与使用官方模板。</p>
          <button
            type="button"
            onClick={() => openLogin("login")}
            className="mt-6 h-10 w-full rounded-[8px] bg-[linear-gradient(100deg,#ff8a2b,#fb4512)] text-[14px] font-semibold text-white"
          >
            登录 / 注册
          </button>
          <button
            type="button"
            onClick={() => router.push("/projects")}
            className="mt-2 h-9 w-full rounded-[8px] border border-hairline text-[12px] text-ink-muted"
          >
            返回工作流列表
          </button>
        </div>
      </div>
    );
  }

  if (loading) {
    return <div className="grid h-screen place-items-center bg-surface-muted text-[13px] text-ink-dim">正在打开画布…</div>;
  }

  if (loadError || !project) {
    return (
      <div className="grid h-screen place-items-center bg-surface-muted px-4">
        <div className="w-full max-w-[420px] rounded-[16px] border border-hairline bg-surface p-8 text-center">
          <h1 className="text-[18px] font-semibold text-ink-strong">无法打开这张画布</h1>
          <p className="mt-2 text-[13px] text-danger">{loadError || "工作流不存在"}</p>
          <button
            type="button"
            onClick={() => router.push("/projects")}
            className="mt-5 h-9 rounded-[8px] bg-brand px-5 text-[12px] font-medium text-white"
          >
            返回工作流列表
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-surface-muted text-ink">
      <header className="z-20 flex h-14 shrink-0 items-center gap-3 border-b border-hairline bg-surface px-3">
        <button
          type="button"
          onClick={() => router.push("/projects")}
          className="flex h-8 shrink-0 items-center gap-1 rounded-[7px] px-2 text-[12px] text-ink-muted hover:bg-surface-muted"
        >
          <span className="text-[14px] leading-none">‹</span>
          自由画布
        </button>
        <input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          onBlur={() => {
            if (title.trim() && title !== project.title) {
              void updateImageProject(projectId, { title: title.trim() })
                .then(() => setProject((current) => (current ? { ...current, title } : current)))
                .catch(fail);
            }
          }}
          maxLength={128}
          readOnly={!canEdit}
          className="h-8 w-[220px] shrink-0 rounded-[7px] border border-transparent bg-transparent px-2 text-[14px] font-semibold text-ink-strong outline-none hover:border-hairline focus:border-brand"
        />
        {project.is_official ? (
          <span className="rounded-full bg-[#fff4e8] px-2 py-0.5 text-[10px] text-[#b54708]">官方模板</span>
        ) : null}
        {project.is_public ? (
          <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[10px] text-brand">全员可用</span>
        ) : null}
        {!canEdit ? (
          <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[10px] text-ink-muted">只读</span>
        ) : null}
        <span className="min-w-0 flex-1 truncate text-[11px] text-ink-dim">
          {saving ? "保存中…" : notice ? notice : `${nodes.length} 个节点 · ${edges.length} 条连线`}
        </span>
        <div className="flex shrink-0 items-center gap-2">
          {canEdit && estimatedPoints > 0 ? (
            <span
              className="hidden text-[11px] text-ink-dim sm:inline"
              title={`按节点计费预估（条件分支按全部执行计算），当前余额 ${user?.points ?? 0} 点`}
            >
              预计 {estimatedPoints} 点
            </span>
          ) : null}
          {canEdit && recipeList.length ? (
            <div className="relative">
              <button
                type="button"
                onClick={() => setRecipeMenuOpen((current) => !current)}
                className={cn(
                  "flex h-8 items-center gap-1.5 rounded-[7px] border px-2.5 text-[12px] transition",
                  recipeMenuOpen
                    ? "border-brand bg-brand-soft text-brand"
                    : "border-hairline text-ink-strong hover:border-brand hover:text-brand",
                )}
                title="套用流程配方，一键铺开多节点流程"
              >
                <Workflow size={13} />
                <span className="hidden sm:inline">流程配方</span>
              </button>
              {recipeMenuOpen ? (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setRecipeMenuOpen(false)}
                    aria-hidden="true"
                  />
                  <div className="absolute right-0 top-full z-40 mt-1 w-[270px] rounded-[10px] border border-hairline bg-surface p-1 shadow-[0_18px_50px_rgba(15,23,42,0.22)]">
                    <div className="px-2 py-1.5 text-[10px] font-medium text-ink-dim">
                      套用流程配方
                    </div>
                    {recipeList.map((recipe) => (
                      <button
                        key={recipe.id}
                        type="button"
                        onClick={() => {
                          setRecipeMenuOpen(false);
                          void applyAgentActions([{ type: "apply_recipe", recipe: recipe.id }]).catch(
                            () => undefined,
                          );
                        }}
                        className="flex w-full flex-col items-start rounded-[6px] px-2 py-1.5 text-left hover:bg-surface-muted"
                        title={recipe.summary}
                      >
                        <span className="text-[11px] font-medium text-ink-strong">{recipe.title}</span>
                        <span className="mt-0.5 line-clamp-2 text-[10px] leading-4 text-ink-dim">
                          {recipe.summary}
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              ) : null}
            </div>
          ) : null}
          <button
            type="button"
            onClick={() => setAgentOpen((current) => !current)}
            className={cn(
              "flex h-8 items-center gap-1.5 rounded-[7px] border px-2.5 text-[12px] transition",
              agentOpen
                ? "border-brand bg-brand-soft text-brand"
                : "border-hairline text-ink-strong hover:border-brand hover:text-brand",
            )}
            title="AI 助理：流程搭建与画布问答"
          >
            <Sparkles size={13} />
            <span className="hidden sm:inline">AI 助理</span>
          </button>
          {!canEdit ? (
            <button
              type="button"
              onClick={() => void copyToMine()}
              className="h-8 rounded-[7px] bg-brand px-3 text-[12px] font-medium text-white"
            >
              复制为我的工作流
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void saveAll()}
                disabled={saving}
                className="h-8 rounded-[7px] border border-hairline px-3 text-[12px] text-ink-strong hover:border-brand hover:text-brand disabled:opacity-60"
              >
                保存
              </button>
              <button
                type="button"
                onClick={() => void handleRun()}
                disabled={running}
                className="flex h-8 items-center gap-1.5 rounded-[7px] bg-brand px-3.5 text-[12px] font-semibold text-white disabled:opacity-60"
              >
                {running ? <span className="h-3 w-3 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : null}
                {running ? "运行中…" : "运行全部"}
              </button>
              <button
                type="button"
                onClick={exportJson}
                className="h-8 rounded-[7px] border border-hairline px-3 text-[12px] text-ink-strong hover:border-brand hover:text-brand"
              >
                导出
              </button>
              <button
                type="button"
                onClick={() => void removeWorkflow()}
                className="h-8 rounded-[7px] px-2.5 text-[12px] text-ink-dim hover:bg-danger-soft hover:text-danger"
              >
                删除
              </button>
            </>
          )}
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        <aside className="hidden w-[212px] shrink-0 border-r border-hairline bg-surface md:block">
          <div className="flex h-9 items-center justify-between border-b border-hairline px-3">
            <span className="text-[12px] font-medium text-ink-strong">节点库</span>
            <span className="text-[10px] text-ink-dim">点击添加</span>
          </div>
          {canEdit ? (
            <div className="h-[calc(100%-36px)]">
              <Palette onAdd={addNode} />
            </div>
          ) : (
            <p className="p-4 text-[11px] leading-5 text-ink-dim">只读模板不可添加节点，复制后可自由编辑。</p>
          )}
        </aside>

        <div className="relative min-w-0 flex-1">
          <div
            ref={canvasRef}
            onPointerDown={startPan}
            onContextMenu={openContextMenu}
            className="absolute inset-0 overflow-hidden"
            style={{ cursor: linkDrag ? "crosshair" : "default" }}
          >
            {selectedNodes.length ? (
              <div className="absolute left-3 top-3 z-20 flex items-center gap-1 rounded-[8px] border border-hairline bg-surface px-1.5 py-1 shadow-[0_8px_22px_rgba(15,23,42,0.12)]">
                <span className="px-1 text-[10px] font-medium text-ink-muted">
                  已选 {selectedNodes.length} 个
                </span>
                {canEdit && selectedNodes.length >= 2 ? (
                  <button
                    type="button"
                    onClick={groupSelection}
                    className="flex h-6 items-center gap-1 rounded-[5px] px-1.5 text-[10px] text-ink-muted hover:bg-surface-muted hover:text-brand"
                    title="组合（Ctrl/Cmd+G）"
                  >
                    <Frame size={11} /> 组合
                  </button>
                ) : null}
                {canEdit && selectedGroupId ? (
                  <button
                    type="button"
                    onClick={ungroupSelection}
                    className="flex h-6 items-center gap-1 rounded-[5px] px-1.5 text-[10px] text-ink-muted hover:bg-surface-muted hover:text-brand"
                    title="解散分组（Ctrl/Cmd+Shift+G）"
                  >
                    <Ungroup size={11} /> 解散
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={copySelection}
                  className="flex h-6 items-center gap-1 rounded-[5px] px-1.5 text-[10px] text-ink-muted hover:bg-surface-muted hover:text-ink"
                  title="复制（Ctrl/Cmd+C）"
                >
                  <Copy size={11} /> 复制
                </button>
                <button
                  type="button"
                  onClick={duplicateSelection}
                  disabled={!canEdit}
                  className="h-6 rounded-[5px] px-1.5 text-[10px] text-ink-muted hover:bg-surface-muted hover:text-ink disabled:opacity-40"
                  title="直接克隆（Ctrl/Cmd+D）"
                >
                  克隆
                </button>
                <button
                  type="button"
                  onClick={fitSelection}
                  className="h-6 rounded-[5px] px-1.5 text-[10px] text-ink-muted hover:bg-surface-muted hover:text-ink"
                  title="聚焦所选"
                >
                  聚焦
                </button>
                {selectedNodes.length === 1 ? (
                  <button
                    type="button"
                    onClick={() => setFullscreenId(selectedNodes[0].id)}
                    className="h-6 rounded-[5px] px-1.5 text-[10px] text-ink-muted hover:bg-surface-muted hover:text-ink"
                  >
                    全屏
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setSelectedNodeIds([])}
                  className="grid h-6 w-6 place-items-center rounded-[5px] text-[11px] text-ink-dim hover:bg-surface-muted"
                  title="取消选择（Esc）"
                >
                  ×
                </button>
              </div>
            ) : null}

            {marqueeRect ? (
              <div
                className="pointer-events-none absolute z-20 rounded-[2px] border border-brand bg-brand/10"
                style={marqueeRect}
              />
            ) : null}

            {guides.vertical.map((line) => (
              <div
                key={`v-${line}`}
                className="pointer-events-none absolute top-0 z-10 w-px bg-[#f04438]"
                style={{ left: line * viewport.zoom + viewport.x, height: "100%" }}
              />
            ))}
            {guides.horizontal.map((line) => (
              <div
                key={`h-${line}`}
                className="pointer-events-none absolute left-0 z-10 h-px bg-[#f04438]"
                style={{ top: line * viewport.zoom + viewport.y, width: "100%" }}
              />
            ))}

            <div
              className="pointer-events-none absolute inset-0"
              style={{
                backgroundImage:
                  "radial-gradient(circle at 1px 1px, color-mix(in srgb, var(--ink-dim) 40%, transparent) 1px, transparent 0)",
                backgroundSize: `${GRID_SIZE * viewport.zoom}px ${GRID_SIZE * viewport.zoom}px`,
                backgroundPosition: `${viewport.x}px ${viewport.y}px`,
              }}
            />

            <div
              className="absolute left-0 top-0"
              style={{
                transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
                transformOrigin: "0 0",
              }}
            >
              {groups.map((group) => (
                <div
                  key={group.id}
                  className="pointer-events-none absolute rounded-[14px] border-2 border-dashed"
                  style={{
                    left: group.x,
                    top: group.y,
                    width: group.width,
                    height: group.height,
                    borderColor: `color-mix(in srgb, ${group.color} 55%, transparent)`,
                    background: `color-mix(in srgb, ${group.color} 4%, transparent)`,
                  }}
                >
                  <div
                    data-group-label={group.id}
                    onPointerDown={(event) => startGroupDrag(event, group)}
                    className="pointer-events-auto absolute -top-[34px] left-2 flex h-7 cursor-grab items-center gap-1.5 rounded-[7px] border bg-surface px-2 text-[10px] shadow-[0_4px_12px_rgba(15,23,42,0.10)] active:cursor-grabbing"
                    style={{ borderColor: `color-mix(in srgb, ${group.color} 45%, transparent)`, color: group.color }}
                  >
                    <Frame size={11} />
                    <span className="max-w-[140px] truncate font-medium">{group.name}</span>
                    <span className="text-ink-dim">{group.nodes.length}</span>
                    {canEdit ? (
                      <button
                        type="button"
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.stopPropagation();
                          ungroupGroup(group);
                        }}
                        className="ml-0.5 text-[9px] text-ink-dim hover:text-danger"
                        title="解散分组"
                      >
                        解散
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}

              <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width="1" height="1">
                {edgeList.map(({ edge, from, path }) => {
                  const selected = edge.id === selectedEdgeId;
                  const branch = edge.source_handle === "true" || edge.source_handle === "false"
                    ? edge.source_handle
                    : "";
                  return (
                    <g key={edge.id}>
                      <path
                        d={path}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={14}
                        data-edge-id={edge.id}
                        className="pointer-events-auto cursor-pointer"
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={() => {
                          setSelectedEdgeId(edge.id);
                          setSelectedNodeIds([]);
                        }}
                      />
                      <path
                        d={path}
                        fill="none"
                        stroke={selected ? "var(--brand)" : "var(--ink-dim)"}
                        strokeWidth={selected ? 2.4 : 1.6}
                      />
                      {branch ? (
                        <g transform={`translate(${from.x + 6}, ${from.y - 8})`}>
                          <rect
                            x={0}
                            y={-7}
                            width={branch === "true" ? 42 : 50}
                            height={14}
                            rx={7}
                            fill={branch === "true" ? "#e7f8f0" : "#fdecea"}
                          />
                          <text
                            x={branch === "true" ? 21 : 25}
                            textAnchor="middle"
                            dominantBaseline="central"
                            fontSize={9}
                            fill={branch === "true" ? "#067647" : "#b42318"}
                          >
                            {branch === "true" ? "✅ 成立" : "❌ 不成立"}
                          </text>
                        </g>
                      ) : null}
                      {selected ? (
                        <g
                          transform={`translate(${(nodeMap.get(edge.source_node_id)!.x + nodeMap.get(edge.source_node_id)!.width + nodeMap.get(edge.target_node_id)!.x) / 2}, ${(nodeMap.get(edge.source_node_id)!.y + nodeMap.get(edge.source_node_id)!.height / 2 + nodeMap.get(edge.target_node_id)!.y + nodeMap.get(edge.target_node_id)!.height / 2) / 2})`}
                          className="pointer-events-auto cursor-pointer"
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={() => void removeEdge(edge.id)}
                        >
                          <circle r={9} fill="var(--surface)" stroke="var(--danger, #d92d20)" strokeWidth={1.2} />
                          <text
                            textAnchor="middle"
                            dominantBaseline="central"
                            fontSize={11}
                            fill="var(--danger, #d92d20)"
                          >
                            ×
                          </text>
                        </g>
                      ) : null}
                    </g>
                  );
                })}
                {linkDrag ? (
                  <path
                    d={`M ${linkDrag.from.x} ${linkDrag.from.y} C ${linkDrag.from.x + 60} ${linkDrag.from.y}, ${linkDrag.to.x - 60} ${linkDrag.to.y}, ${linkDrag.to.x} ${linkDrag.to.y}`}
                    fill="none"
                    stroke="var(--brand)"
                    strokeWidth={2}
                    strokeDasharray="5 4"
                  />
                ) : null}
              </svg>

              {nodes.map((node) => {
                const spec = isWorkflowNodeType(node.type) ? WORKFLOW_NODE_SPECS[node.type] : null;
                const accent = spec ? GROUP_ACCENT[spec.group] : "#667085";
                const selected = selectedNodeIds.includes(node.id);
                return (
                  <div
                    key={node.id}
                    data-node-id={node.id}
                    className={cn(
                      "absolute flex select-none flex-col overflow-visible rounded-[10px] border bg-surface shadow-[0_8px_22px_rgba(15,23,42,0.08)]",
                      selected ? "border-brand ring-2 ring-brand/25" : "border-hairline",
                    )}
                    style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      if (event.shiftKey || event.metaKey || event.ctrlKey) toggleSelected(node.id);
                      else selectOnly(node.id);
                    }}
                  >
                    <div
                      onPointerDown={(event) => startNodeDrag(event, node)}
                      onDoubleClick={(event) => {
                        event.stopPropagation();
                        setFullscreenId(node.id);
                      }}
                      className="flex h-8 shrink-0 cursor-grab items-center gap-1.5 rounded-t-[9px] border-b border-hairline px-2 active:cursor-grabbing"
                      style={{ background: `color-mix(in srgb, ${accent} 8%, var(--surface))` }}
                    >
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: accent }} />
                      <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-ink-strong">
                        {workflowNodeLabel(node.type)}
                      </span>
                      <RunChip node={node} />
                      <button
                        type="button"
                        title={contextIds.includes(node.id) ? "移出 AI 上下文" : "加入 AI 上下文"}
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.stopPropagation();
                          toggleContext(node.id);
                        }}
                        className={cn(
                          "grid h-5 w-5 place-items-center rounded-[4px] hover:bg-surface-muted",
                          contextIds.includes(node.id)
                            ? "text-brand"
                            : "text-ink-dim hover:text-brand",
                        )}
                      >
                        <Sparkles size={11} />
                      </button>
                      <button
                        type="button"
                        title="全屏查看"
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.stopPropagation();
                          setFullscreenId(node.id);
                        }}
                        className="grid h-5 w-5 place-items-center rounded-[4px] text-ink-dim hover:bg-surface-muted hover:text-ink"
                      >
                        <Maximize2 size={11} />
                      </button>
                      {canEdit && spec?.executable ? (
                        <button
                          type="button"
                          title="运行这个节点"
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={(event) => {
                            event.stopPropagation();
                            if (node.id > 0) void handleRun([node.id]);
                          }}
                          className="grid h-5 w-5 place-items-center rounded-[4px] text-[10px] text-ink-muted hover:bg-surface-muted hover:text-brand"
                        >
                          ▶
                        </button>
                      ) : null}
                      {canEdit ? (
                        <button
                          type="button"
                          title="删除节点"
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={(event) => {
                            event.stopPropagation();
                            void removeNode(node.id);
                          }}
                          className="grid h-5 w-5 place-items-center rounded-[4px] text-[12px] leading-none text-ink-dim hover:bg-danger-soft hover:text-danger"
                        >
                          ×
                        </button>
                      ) : null}
                    </div>
                    <div className="min-h-0 flex-1 overflow-auto px-2 pb-2 pt-1.5">
                      <NodeBody
                        node={node}
                        upstream={upstreamValue(node.id, nodes, edges)}
                        onPatch={(patch) => void patchNode(node.id, patch)}
                      />
                    </div>

                    {canEdit ? (
                      node.type === "condition" ? (
                        <>
                          {(
                            [
                              ["true", "✅ 成立分支", "38%", "#12b76a"],
                              ["false", "❌ 不成立分支", "62%", "#f04438"],
                            ] as const
                          ).map(([handle, label, top, color]) => (
                            <div
                              key={handle}
                              className="absolute -right-[7px] flex -translate-y-1/2 items-center"
                              style={{ top }}
                            >
                              <button
                                type="button"
                                data-port-output={node.id}
                                data-port-handle={handle}
                                title={`拖拽连线：${label}`}
                                onPointerDown={(event) => startLink(event, node, handle)}
                                onClick={(event) => event.stopPropagation()}
                                className="h-3.5 w-3.5 cursor-crosshair rounded-full border-2 border-surface shadow-[0_0_0_1px_var(--brand)]"
                                style={{ background: color }}
                              />
                            </div>
                          ))}
                        </>
                      ) : (
                        <button
                          type="button"
                          data-port-output={node.id}
                          title="拖拽连线到下游节点"
                          onPointerDown={(event) => startLink(event, node)}
                          onClick={(event) => event.stopPropagation()}
                          className="absolute -right-[7px] top-1/2 h-3.5 w-3.5 -translate-y-1/2 cursor-crosshair rounded-full border-2 border-surface bg-[var(--brand)] shadow-[0_0_0_1px_var(--brand)]"
                          style={{ background: accent }}
                        />
                      )
                    ) : null}
                    <button
                      type="button"
                      data-port-input={node.id}
                      tabIndex={-1}
                      aria-label="输入端口"
                      onPointerDown={(event) => event.stopPropagation()}
                      className="absolute -left-[7px] top-1/2 h-3.5 w-3.5 -translate-y-1/2 cursor-default rounded-full border-2 border-surface bg-surface-muted shadow-[0_0_0_1px_var(--hairline)] hover:bg-[var(--brand-soft)]"
                    />
                  </div>
                );
              })}
            </div>

            {nodes.length === 0 ? (
              <div className="pointer-events-none absolute inset-0 grid place-items-center">
                <div className="pointer-events-none rounded-[14px] border border-dashed border-hairline bg-surface/80 px-8 py-6 text-center">
                  <p className="text-[14px] font-medium text-ink-strong">画布是空的</p>
                  <p className="mt-1 text-[12px] text-ink-muted">
                    {canEdit ? "从左侧节点库点击任意节点，立即添加到画布中央。" : "这个模板还没有节点。"}
                  </p>
                </div>
              </div>
            ) : null}

            {error ? (
              <div className="absolute right-3 top-3 z-10 flex max-w-[360px] items-start gap-3 rounded-[10px] border border-danger/30 bg-surface px-3 py-2 shadow-[0_12px_30px_rgba(15,23,42,0.14)]">
                <p className="text-[11px] leading-4 text-danger">{error}</p>
                <button
                  type="button"
                  onClick={() => setError("")}
                  className="shrink-0 text-[12px] text-ink-dim hover:text-ink"
                >
                  ×
                </button>
              </div>
            ) : null}

            {minimapOpen && minimap ? (
              <div className="absolute bottom-3 left-3 z-10 hidden overflow-hidden rounded-[8px] border border-hairline bg-surface/95 shadow-[0_6px_18px_rgba(15,23,42,0.10)] md:block">
                <div className="flex h-5 items-center justify-between border-b border-hairline px-1.5">
                  <span className="text-[9px] text-ink-dim">小地图</span>
                  <button
                    type="button"
                    onClick={() => setMinimapOpen(false)}
                    className="text-[10px] leading-none text-ink-dim hover:text-ink"
                    title="收起小地图"
                  >
                    ×
                  </button>
                </div>
                <div
                  role="presentation"
                  className="relative cursor-pointer"
                  style={{ width: minimap.width, height: minimap.height }}
                  onClick={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect();
                    const worldX =
                      (event.clientX - rect.left - minimap.offsetX) / minimap.scale +
                      minimap.minX;
                    const worldY =
                      (event.clientY - rect.top - minimap.offsetY) / minimap.scale +
                      minimap.minY;
                    focusWorld(worldX, worldY);
                  }}
                >
                  {minimap.nodes.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        focusNode(item.id);
                      }}
                      className="absolute rounded-[1px] opacity-80 transition hover:opacity-100"
                      style={{
                        left: item.x,
                        top: item.y,
                        width: item.width,
                        height: item.height,
                        background: item.color,
                      }}
                      title="定位节点"
                    />
                  ))}
                  <div
                    className="pointer-events-none absolute rounded-[1px] border border-brand bg-brand/10"
                    style={{
                      left: minimap.viewport.x,
                      top: minimap.viewport.y,
                      width: Math.max(4, minimap.viewport.width),
                      height: Math.max(4, minimap.viewport.height),
                    }}
                  />
                </div>
              </div>
            ) : null}

            <div className="absolute bottom-3 right-3 z-10 flex items-center gap-1 rounded-[8px] border border-hairline bg-surface px-1.5 py-1 shadow-[0_6px_18px_rgba(15,23,42,0.08)]">
              <button
                type="button"
                onClick={() => {
                  const rect = canvasRef.current?.getBoundingClientRect();
                  if (!rect) return;
                  zoomAt(viewport.zoom / 1.2, { x: rect.width / 2, y: rect.height / 2 });
                }}
                className="grid h-6 w-6 place-items-center rounded-[5px] text-[13px] text-ink-muted hover:bg-surface-muted"
              >
                −
              </button>
              <span className="w-10 text-center text-[10px] text-ink-muted">{Math.round(viewport.zoom * 100)}%</span>
              <button
                type="button"
                onClick={() => {
                  const rect = canvasRef.current?.getBoundingClientRect();
                  if (!rect) return;
                  zoomAt(viewport.zoom * 1.2, { x: rect.width / 2, y: rect.height / 2 });
                }}
                className="grid h-6 w-6 place-items-center rounded-[5px] text-[13px] text-ink-muted hover:bg-surface-muted"
              >
                +
              </button>
              <button
                type="button"
                onClick={fitView}
                className="h-6 rounded-[5px] px-1.5 text-[10px] text-ink-muted hover:bg-surface-muted"
              >
                适配
              </button>
              <button
                type="button"
                onClick={() => setMinimapOpen((current) => !current)}
                className={cn(
                  "flex h-6 items-center gap-1 rounded-[5px] px-1.5 text-[10px]",
                  minimapOpen ? "text-brand" : "text-ink-muted hover:bg-surface-muted",
                )}
                title="小地图"
              >
                <MapIcon size={11} />
              </button>
              {canEdit ? (
                <button
                  type="button"
                  onClick={autoLayout}
                  className="flex h-6 items-center gap-1 rounded-[5px] px-1.5 text-[10px] text-ink-muted hover:bg-surface-muted hover:text-ink"
                  title="按连线自动整理布局"
                >
                  <LayoutGrid size={11} /> 整理
                </button>
              ) : null}
            </div>

            <p className="pointer-events-none absolute bottom-4 left-1/2 z-10 hidden -translate-x-1/2 rounded-full bg-surface/85 px-3 py-1 text-[10px] text-ink-dim sm:block">
              拖拽空白移动 · Shift+拖拽框选 · Ctrl+滚轮缩放 · 右键菜单 · Delete 删除
            </p>
          </div>

          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="absolute bottom-16 left-3 z-10 h-9 rounded-[8px] bg-brand px-3 text-[12px] font-medium text-white shadow-[0_10px_24px_rgba(21,94,239,0.28)] md:hidden"
          >
            + 节点
          </button>
        </div>

        {agentOpen ? (
          <aside className="fixed inset-y-0 right-0 z-50 flex w-[min(92vw,380px)] flex-col border-l border-hairline bg-surface shadow-[-12px_0_40px_rgba(15,23,42,0.18)] lg:static lg:z-auto lg:w-[350px] lg:shrink-0 lg:shadow-none">
            <WorkflowAgent
              projectId={projectId}
              canEdit={canEdit}
              recipes={recipeList}
              nodes={nodes}
              edges={edges}
              selectedIds={selectedNodeIds}
              contextIds={contextIds}
              onRemoveContext={(nodeId) =>
                setContextIds((current) => current.filter((id) => id !== nodeId))
              }
              onApply={applyAgentActions}
              onFocusNode={focusNode}
              onClose={() => setAgentOpen(false)}
            />
          </aside>
        ) : null}
      </div>

      {paletteOpen ? (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-ink-strong/40" onClick={() => setPaletteOpen(false)} aria-hidden="true" />
          <div className="absolute inset-x-0 bottom-0 max-h-[70vh] rounded-t-[16px] border-t border-hairline bg-surface">
            <div className="flex items-center justify-between border-b border-hairline px-4 py-3">
              <span className="text-[14px] font-semibold text-ink-strong">添加节点</span>
              <button
                type="button"
                onClick={() => setPaletteOpen(false)}
                className="grid h-7 w-7 place-items-center rounded-full border border-hairline text-[13px] text-ink-muted"
              >
                ×
              </button>
            </div>
            <div className="h-[calc(70vh-49px)]">
              <Palette compact onAdd={addNode} />
            </div>
          </div>
        </div>
      ) : null}

      {contextMenu ? (
        <div
          className="fixed inset-0 z-[75]"
          onPointerDown={() => setContextMenu(null)}
          onContextMenu={(event) => event.preventDefault()}
        >
          <div
            className="absolute max-h-[72vh] w-[236px] overflow-auto rounded-[10px] border border-hairline bg-surface p-1 shadow-[0_18px_50px_rgba(15,23,42,0.22)]"
            style={{
              left: `min(${contextMenu.clientX}px, calc(100vw - 248px))`,
              top: `min(${contextMenu.clientY}px, calc(100vh - 380px))`,
            }}
            onPointerDown={(event) => event.stopPropagation()}
          >
            {contextMenu.nodeId ? (
              (() => {
                const node = nodeMap.get(contextMenu.nodeId);
                if (!node) return null;
                const spec = isWorkflowNodeType(node.type) ? WORKFLOW_NODE_SPECS[node.type] : null;
                const groupId = String(node.meta.group_id || "");
                return (
                  <>
                    <div className="px-2 py-1.5">
                      <p className="truncate text-[11px] font-semibold text-ink-strong">
                        {node.title || workflowNodeLabel(node.type)}
                      </p>
                      <p className="text-[9px] text-ink-dim">
                        #{node.id} · {workflowNodeLabel(node.type)}
                      </p>
                    </div>
                    <div className="my-1 h-px bg-hairline" />
                    {canEdit && spec?.executable && node.id > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          setContextMenu(null);
                          void handleRun([node.id]);
                        }}
                        className="flex w-full items-center rounded-[6px] px-2 py-1.5 text-left text-[11px] text-ink hover:bg-surface-muted"
                      >
                        运行这个节点
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => {
                        setFullscreenId(node.id);
                        setContextMenu(null);
                      }}
                      className="flex w-full items-center rounded-[6px] px-2 py-1.5 text-left text-[11px] text-ink hover:bg-surface-muted"
                    >
                      全屏查看
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        toggleContext(node.id);
                        setContextMenu(null);
                      }}
                      className="flex w-full items-center rounded-[6px] px-2 py-1.5 text-left text-[11px] text-ink hover:bg-surface-muted"
                    >
                      {contextIds.includes(node.id) ? "移出 AI 上下文" : "加入 AI 上下文"}
                    </button>
                    {canEdit ? (
                      <>
                        <div className="my-1 h-px bg-hairline" />
                        <button
                          type="button"
                          onClick={() => {
                            copySelection();
                            setContextMenu(null);
                          }}
                          className="flex w-full items-center rounded-[6px] px-2 py-1.5 text-left text-[11px] text-ink hover:bg-surface-muted"
                        >
                          复制所选（{selectedNodes.length}）
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            duplicateSelection();
                            setContextMenu(null);
                          }}
                          className="flex w-full items-center rounded-[6px] px-2 py-1.5 text-left text-[11px] text-ink hover:bg-surface-muted"
                        >
                          直接克隆所选
                        </button>
                        {selectedNodes.length >= 2 ? (
                          <button
                            type="button"
                            onClick={() => {
                              groupSelection();
                              setContextMenu(null);
                            }}
                            className="flex w-full items-center rounded-[6px] px-2 py-1.5 text-left text-[11px] text-ink hover:bg-surface-muted"
                          >
                            组合所选
                          </button>
                        ) : null}
                        {groupId ? (
                          <button
                            type="button"
                            onClick={() => {
                              ungroupSelection();
                              setContextMenu(null);
                            }}
                            className="flex w-full items-center rounded-[6px] px-2 py-1.5 text-left text-[11px] text-ink hover:bg-surface-muted"
                          >
                            解散所在分组
                          </button>
                        ) : null}
                        <div className="my-1 h-px bg-hairline" />
                        <button
                          type="button"
                          onClick={() => {
                            void removeNodes(selectedNodeIds);
                            setContextMenu(null);
                          }}
                          className="flex w-full items-center rounded-[6px] px-2 py-1.5 text-left text-[11px] text-danger hover:bg-danger-soft"
                        >
                          删除所选
                        </button>
                      </>
                    ) : null}
                  </>
                );
              })()
            ) : contextMenu.edgeId ? (
              <>
                <div className="px-2 py-1.5 text-[11px] font-semibold text-ink-strong">连线</div>
                {canEdit ? (
                  <button
                    type="button"
                    onClick={() => {
                      void removeEdge(contextMenu.edgeId);
                      setContextMenu(null);
                    }}
                    className="flex w-full items-center rounded-[6px] px-2 py-1.5 text-left text-[11px] text-danger hover:bg-danger-soft"
                  >
                    删除连线
                  </button>
                ) : null}
              </>
            ) : (
              <>
                <div className="px-2 py-1.5 text-[10px] font-medium text-ink-dim">添加节点</div>
                <div className="grid grid-cols-2 gap-1 px-1">
                  {(
                    [
                      ["upload_image", "上传图片"],
                      ["prompt", "提示词"],
                      ["image_generate", "图片生成"],
                      ["video_generate", "视频生成"],
                      ["llm_text", "大模型文本"],
                      ["image_understand", "图片理解"],
                    ] as Array<[WorkflowNodeType, string]>
                  ).map(([type, label]) => (
                    <button
                      key={type}
                      type="button"
                      disabled={!canEdit}
                      onClick={() => {
                        addNode(type, contextMenu.world);
                        setContextMenu(null);
                      }}
                      className="rounded-[6px] bg-surface-muted px-2 py-1.5 text-left text-[10px] text-ink hover:bg-brand-soft hover:text-brand disabled:opacity-50"
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {canEdit ? (
                  <>
                    <div className="my-1.5 h-px bg-hairline" />
                    <div className="px-2 py-1 text-[10px] font-medium text-ink-dim">流程技能</div>
                    {recipeList.map((recipe) => (
                      <button
                        key={recipe.id}
                        type="button"
                        onClick={() => {
                          setContextMenu(null);
                          void applyAgentActions([
                            { type: "apply_recipe", recipe: recipe.id },
                          ]).catch(() => undefined);
                        }}
                        className="flex w-full items-center rounded-[6px] px-2 py-1.5 text-left text-[11px] text-ink hover:bg-surface-muted"
                        title={recipe.summary}
                      >
                        {recipe.title}
                      </button>
                    ))}
                  </>
                ) : null}
                <div className="my-1.5 h-px bg-hairline" />
                <button
                  type="button"
                  onClick={() => {
                    selectAll();
                    setContextMenu(null);
                  }}
                  className="flex w-full items-center rounded-[6px] px-2 py-1.5 text-left text-[11px] text-ink hover:bg-surface-muted"
                >
                  全选节点
                </button>
                <button
                  type="button"
                  onClick={() => {
                    fitView();
                    setContextMenu(null);
                  }}
                  className="flex w-full items-center rounded-[6px] px-2 py-1.5 text-left text-[11px] text-ink hover:bg-surface-muted"
                >
                  适配画布
                </button>
                {canEdit && clipboardRef.current ? (
                  <button
                    type="button"
                    onClick={() => {
                      pasteClipboard();
                      setContextMenu(null);
                    }}
                    className="flex w-full items-center rounded-[6px] px-2 py-1.5 text-left text-[11px] text-ink hover:bg-surface-muted"
                  >
                    粘贴节点
                  </button>
                ) : null}
                {canEdit ? (
                  <button
                    type="button"
                    onClick={() => {
                      autoLayout();
                      setContextMenu(null);
                    }}
                    className="flex w-full items-center rounded-[6px] px-2 py-1.5 text-left text-[11px] text-ink hover:bg-surface-muted"
                  >
                    自动整理布局
                  </button>
                ) : null}
              </>
            )}
          </div>
        </div>
      ) : null}

      {fullscreenNode ? (
        <NodeFullscreen node={fullscreenNode} onClose={() => setFullscreenId(0)} />
      ) : null}
    </div>
  );
}
