import { readFile } from "node:fs/promises";
import path from "node:path";

import { and, eq } from "drizzle-orm";
import sharp from "sharp";

import {
  createBillingUsageTracker,
  runWithBillingUsage,
  type BillingUsageTracker,
} from "@/server/billing-usage";
import type { BillingDynamicRules, BillingUsageSummary } from "@/server/billing-dynamic";
import type { MethodPricing } from "@/server/method-pricing";
import { createGeneration } from "@/server/creations";
import { getImageProject } from "@/server/image-projects";
import { analyzeImageWithVision, chatCompletion, optionalScene, parseJsonLoose } from "@/server/ai";
import { db } from "@/server/db";
import { imageProjectEdges, imageProjectNodes, imageProjects } from "@/server/db/schema";
import { mediaMime, saveUploadedMedia, uploadRoot } from "@/server/media-store";
import { absoluteMediaUrl, storageKeyFromUrl, storageRedirectUrl } from "@/server/storage";
import { CanvasTrace } from "@/server/runs/canvas-trace";
import { findUserById } from "@/server/user-store";
import {
  chargeWorkflowNode,
  estimateWorkflowPoints,
  loadBillingDynamicRules,
  loadBillingPoints,
  loadBillingPricing,
  workflowNodePoints,
  workflowNodeUsage,
} from "@/server/workflow-billing";
import {
  DEFAULT_IMAGE_ASPECT_RATIO,
  DEFAULT_VERTICAL_ASPECT_RATIO,
} from "@/lib/aspect-ratios";
import {
  mergeWorkflowValues,
  workflowValueOf,
  type WorkflowValue,
} from "@/lib/workflow";

const MAX_NODE_EXECUTIONS = 200;
const MAX_VISION_IMAGES = 4;
const MAX_REFERENCE_IMAGES = 4;

type NodeRow = typeof imageProjectNodes.$inferSelect;
type EdgeRow = typeof imageProjectEdges.$inferSelect;

type RunContext = {
  loopId?: number;
  index: number;
  itemText?: string;
  itemImage?: string;
};

type RunOptions = { nodeIds?: number[] };

export type WorkflowRunResult = {
  runId: number | null;
  nodes: Awaited<ReturnType<typeof getImageProject>>["nodes"];
  executed: number;
  skipped: number;
  failed: number;
  message: string;
};

function num(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function template(text: string, ctx: RunContext): string {
  return text
    .replace(/\{\{\s*index\s*\}\}/gi, String(ctx.index + 1))
    .replace(/\{\{\s*item\s*\}\}/gi, ctx.itemText ?? "");
}

function analysisToText(data: Record<string, unknown> | null, raw: string): string {
  if (!data) return raw.trim().slice(0, 4_000);
  const lines = Object.entries(data)
    .map(([key, value]) => {
      const text =
        typeof value === "string"
          ? value
          : Array.isArray(value)
            ? value.map((item) => String(item)).join("、")
            : value && typeof value === "object"
              ? JSON.stringify(value)
              : String(value ?? "");
      return text ? `${key}：${text}` : "";
    })
    .filter(Boolean);
  return (lines.length ? lines.join("\n") : raw.trim()).slice(0, 4_000);
}

function missingImageMessage(nodeName: string, upstream: WorkflowValue): string {
  if (upstream.text?.trim()) return `${nodeName}需要图片输入，但上游只提供了文本，请连接图片类节点`;
  if (upstream.videos?.length) return `${nodeName}只支持图片输入，当前上游是视频`;
  return `${nodeName}缺少图片输入，请连接图片或上传图片节点`;
}

async function fetchMediaBuffer(url: string): Promise<{ buffer: Buffer; mime: string }> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`图片下载失败（HTTP ${response.status}）`);
  const mime = response.headers.get("content-type")?.split(";")[0] || "image/png";
  return { buffer: Buffer.from(await response.arrayBuffer()), mime };
}

async function loadMediaBuffer(url: string): Promise<{ buffer: Buffer; mime: string }> {
  if (url.startsWith("/api/media/")) {
    const key = storageKeyFromUrl(url);
    if (!key) throw new Error("媒体路径不合法");
    const root = path.resolve(uploadRoot());
    const target = path.resolve(root, key);
    if (target.startsWith(root + path.sep)) {
      try {
        return { buffer: await readFile(target), mime: mediaMime(target) };
      } catch {
        // S3 对象本地没有文件，走签名地址下载
      }
    }
    const signed = await storageRedirectUrl(key);
    if (!signed) throw new Error("媒体路径不合法");
    return fetchMediaBuffer(signed);
  }
  if (url.startsWith("http://") || url.startsWith("https://")) {
    return fetchMediaBuffer(url);
  }
  throw new Error("暂不支持该图片来源");
}

async function storeProcessed(
  projectId: number,
  buffer: Buffer,
  mime: string,
  name: string,
): Promise<string> {
  return saveUploadedMedia(new File([new Uint8Array(buffer)], name, { type: mime }), `projects-${projectId}`);
}

/** 上游素材可能存放在本站（/api/media），模型服务只接受公网地址，需换成签名/绝对地址。 */
async function ensurePublicUrls(urls: string[], label: string): Promise<string[]> {
  const output: string[] = [];
  for (const url of urls) {
    if (/^https?:\/\//i.test(url)) {
      output.push(url);
      continue;
    }
    if (!url.startsWith("/api/media/")) continue;
    try {
      output.push(await absoluteMediaUrl(url));
    } catch (cause) {
      throw new Error(`${label}素材转存失败：${cause instanceof Error ? cause.message : "未知错误"}`);
    }
  }
  return output;
}

class WorkflowRunner {
  private nodes: Map<number, NodeRow>;
  private outgoing = new Map<number, EdgeRow[]>();
  private incoming = new Map<number, EdgeRow[]>();
  private values = new Map<string, WorkflowValue>();
  private visiting = new Set<number>();
  private executions = 0;
  private subgraphCache = new Map<number, Set<number>>();
  private skipped = new Map<string, string>();
  private failed = new Set<string>();
  private pending = new Set<string>();
  private billingPoints = new Map<string, number>();
  private billingRules = new Map<string, BillingDynamicRules>();
  private billingPricing = new Map<string, MethodPricing>();
  private stepStack: Array<{ id: number; key: string }> = [];
  private edgeRows: EdgeRow[];
  private trace: CanvasTrace;

  constructor(
    private userId: number,
    private projectId: number,
    nodes: NodeRow[],
    edges: EdgeRow[],
  ) {
    this.nodes = new Map(nodes.map((node) => [node.id, node]));
    this.edgeRows = edges;
    this.trace = new CanvasTrace(userId, projectId);
    edges.forEach((edge) => {
      const out = this.outgoing.get(edge.sourceNodeId) ?? [];
      out.push(edge);
      this.outgoing.set(edge.sourceNodeId, out);
      const inc = this.incoming.get(edge.targetNodeId) ?? [];
      inc.push(edge);
      this.incoming.set(edge.targetNodeId, inc);
    });
  }

  async run(targetIds?: number[]): Promise<WorkflowRunResult> {
    const targets =
      targetIds && targetIds.length
        ? targetIds.filter((id) => this.nodes.has(id))
        : Array.from(this.nodes.keys());
    if (!targets.length) throw new Error("工作流里还没有可运行的节点");

    const closure = this.collectAncestors(targets);
    const order = this.topologicalOrder(closure);

    const [billingPoints, billingRules, billingPricing] = await Promise.all([
      loadBillingPoints(),
      loadBillingDynamicRules(),
      loadBillingPricing(),
    ]);
    this.billingPoints = billingPoints;
    this.billingRules = billingRules;
    this.billingPricing = billingPricing;
    const estimate = estimateWorkflowPoints(
      Array.from(this.nodes.values()).map((node) => ({ id: node.id, type: node.type, meta: node.meta })),
      this.edgeRows.map((edge) => ({
        sourceNodeId: edge.sourceNodeId,
        targetNodeId: edge.targetNodeId,
      })),
      this.billingPoints,
      targets,
      this.billingPricing,
    );
    if (estimate > 0) {
      const me = await findUserById(this.userId);
      const balance = me?.points ?? 0;
      if (balance < estimate) {
        throw new Error(`本次运行预计消耗 ${estimate} 点，当前余额 ${balance} 点，请先充值点数`);
      }
    }

    await this.trace.start({ nodeIds: targets });

    const covered = new Set<number>();
    let executed = 0;
    let skipped = 0;
    let failed = 0;
    const errors: string[] = [];

    for (const id of order) {
      if (covered.has(id)) continue;
      const node = this.nodes.get(id);
      if (!node) continue;
      if (node.type === "loop") {
        const result = await this.runLoop(node);
        result.covered.forEach((value) => covered.add(value));
        executed += 1;
        skipped += result.skipped;
        failed += result.failed;
        errors.push(...result.errors);
        continue;
      }
      if (!this.isExecutable(node)) {
        const ctx: RunContext = { index: 0 };
        if (await this.shouldSkip(node.id, ctx)) {
          if (await this.hasPendingUpstream(node.id, ctx)) {
            this.pending.add(this.keyOf(node.id, ctx));
          } else {
            await this.markSkipped(node);
            skipped += 1;
          }
        }
        continue;
      }
      const ctx: RunContext = { index: 0 };
      if (await this.shouldSkip(node.id, ctx)) {
        if (await this.hasPendingUpstream(node.id, ctx)) {
          this.pending.add(this.keyOf(node.id, ctx));
        } else {
          await this.markSkipped(node);
          skipped += 1;
        }
        continue;
      }
      try {
        await this.execute(node, ctx, true);
        executed += 1;
      } catch (cause) {
        failed += 1;
        errors.push(cause instanceof Error ? cause.message : `${node.title || node.type} 运行失败`);
      }
      if (this.executions > MAX_NODE_EXECUTIONS) throw new Error("节点执行次数过多，请拆解循环");
    }

    await db.update(imageProjects).set({ updateTime: new Date() }).where(eq(imageProjects.id, this.projectId));

    const parts = [`已运行 ${executed} 个节点`];
    if (skipped) parts.push(`跳过 ${skipped} 个`);
    if (failed) parts.push(`失败 ${failed} 个`);
    const message = errors.length ? `${parts.join("，")}：${errors[0]}` : parts.join("，");

    await this.trace.finish({
      status: failed > 0 ? "failed" : this.pending.size ? "running" : "succeeded",
      output: { executed, skipped, failed, pending: this.pending.size },
      error: errors[0] ?? "",
    });

    // 运行态只存在于 Step，返回前统一从 Step 推导节点展示状态
    const detail = await getImageProject(this.userId, this.projectId);
    return {
      runId: this.trace.runId,
      nodes: detail.nodes,
      executed,
      skipped,
      failed,
      message: executed || skipped || failed ? message : "没有需要运行的节点",
    };
  }

  private collectAncestors(ids: number[]): Set<number> {
    const set = new Set<number>();
    const stack = [...ids];
    while (stack.length) {
      const id = stack.pop()!;
      if (set.has(id)) continue;
      set.add(id);
      (this.incoming.get(id) ?? []).forEach((edge) => stack.push(edge.sourceNodeId));
      if (this.nodes.get(id)?.type === "loop") {
        // 循环下游同样需要纳入执行范围
        this.downstream(id).forEach((value) => stack.push(value));
      }
    }
    return set;
  }

  private downstream(id: number): number[] {
    const result = new Set<number>();
    const stack = [...(this.outgoing.get(id) ?? []).map((edge) => edge.targetNodeId)];
    while (stack.length) {
      const current = stack.pop()!;
      if (result.has(current)) continue;
      result.add(current);
      (this.outgoing.get(current) ?? []).forEach((edge) => stack.push(edge.targetNodeId));
    }
    return Array.from(result);
  }

  private topologicalOrder(closure: Set<number>): number[] {
    const indegree = new Map<number, number>();
    closure.forEach((id) => {
      const count = (this.incoming.get(id) ?? []).filter((edge) => closure.has(edge.sourceNodeId)).length;
      indegree.set(id, count);
    });
    const queue = Array.from(closure).filter((id) => (indegree.get(id) ?? 0) === 0);
    const order: number[] = [];
    while (queue.length) {
      const id = queue.shift()!;
      order.push(id);
      (this.outgoing.get(id) ?? []).forEach((edge) => {
        if (!closure.has(edge.targetNodeId)) return;
        const next = (indegree.get(edge.targetNodeId) ?? 0) - 1;
        indegree.set(edge.targetNodeId, next);
        if (next === 0) queue.push(edge.targetNodeId);
      });
    }
    const leftover = Array.from(closure).filter((id) => !order.includes(id));
    if (leftover.length) {
      const names = leftover
        .map((id) => this.nodes.get(id)?.title || `#${id}`)
        .slice(0, 5)
        .join("、");
      throw new Error(`工作流存在循环依赖，无法执行：${names}`);
    }
    return order;
  }

  private isExecutable(node: NodeRow): boolean {
    const type = node.type;
    return !(
      type === "upload_image" ||
      type === "upload_images" ||
      type === "upload_video" ||
      type === "prompt" ||
      type === "text" ||
      type === "analysis" ||
      type === "image" ||
      type === "generation" ||
      type === "text_preview" ||
      type === "image_preview" ||
      type === "image_download" ||
      type === "images_preview" ||
      type === "images_download" ||
      type === "video_preview" ||
      type === "video_download"
    );
  }

  private keyOf(nodeId: number, ctx: RunContext): string {
    return `${nodeId}:${ctx.loopId ?? 0}:${ctx.index}`;
  }

  private async conditionMatched(nodeId: number, ctx: RunContext): Promise<boolean> {
    const value = await this.value(nodeId, ctx);
    return value.text === "true";
  }

  /** 条件节点的分支端口：只有命中 handle 的连线才会向下游传递数据。 */
  private async edgeActive(edge: EdgeRow, ctx: RunContext): Promise<boolean> {
    const sourceKey = this.keyOf(edge.sourceNodeId, ctx);
    if (this.pending.has(sourceKey) || this.skipped.has(sourceKey) || this.failed.has(sourceKey)) {
      return false;
    }
    const source = this.nodes.get(edge.sourceNodeId);
    if (!source || source.type !== "condition") return true;
    const handle = (edge.sourceHandle ?? "").trim();
    if (!handle) return true;
    const matched = await this.conditionMatched(source.id, ctx);
    return handle === "false" ? !matched : matched;
  }

  private async shouldSkip(nodeId: number, ctx: RunContext): Promise<boolean> {
    const edges = this.incoming.get(nodeId) ?? [];
    if (!edges.length) return false;
    for (const edge of edges) {
      if (await this.edgeActive(edge, ctx)) return false;
    }
    return true;
  }

  private async hasPendingUpstream(nodeId: number, ctx: RunContext): Promise<boolean> {
    return (this.incoming.get(nodeId) ?? []).some((edge) =>
      this.pending.has(this.keyOf(edge.sourceNodeId, ctx)),
    );
  }

  private async markSkipped(node: NodeRow, reason = "分支未命中，已跳过"): Promise<void> {
    this.skipped.set(this.keyOf(node.id, { index: 0 }), reason);
    if (this.isExecutable(node)) {
      const stepId = await this.trace.stepStart(
        node,
        this.keyOf(node.id, { index: 0 }),
        { loop_id: 0, index: 0 },
      );
      await this.trace.stepFinish(stepId, { status: "skipped", error: reason });
    }
  }

  private async upstreamValue(nodeId: number, ctx: RunContext): Promise<WorkflowValue> {
    const edges = [...(this.incoming.get(nodeId) ?? [])].sort((a, b) => a.id - b.id);
    const values: WorkflowValue[] = [];
    for (const edge of edges) {
      const inOwnIteration = ctx.loopId === edge.sourceNodeId;
      if (inOwnIteration) continue;
      if (!(await this.edgeActive(edge, ctx))) continue;
      const value = await this.value(edge.sourceNodeId, ctx);
      if (value) values.push(value);
    }
    const merged = mergeWorkflowValues(values);
    if (ctx.loopId && this.loopSubgraph(ctx.loopId).has(nodeId)) {
      const extra: WorkflowValue = {};
      if (ctx.itemText) extra.text = ctx.itemText;
      if (ctx.itemImage) extra.images = [ctx.itemImage];
      return mergeWorkflowValues([merged, extra]);
    }
    return merged;
  }

  private loopSubgraph(loopId: number): Set<number> {
    const cached = this.subgraphCache.get(loopId);
    if (cached) return cached;
    const set = new Set(this.downstream(loopId));
    this.subgraphCache.set(loopId, set);
    return set;
  }

  private async value(nodeId: number, ctx: RunContext): Promise<WorkflowValue> {
    const node = this.nodes.get(nodeId);
    if (!node) return {};
    const key = `${nodeId}:${ctx.loopId ?? 0}:${ctx.index}`;
    if (this.values.has(key)) return this.values.get(key)!;

    if (this.visiting.has(nodeId)) return {};
    this.visiting.add(nodeId);
    try {
      const result = await this.computeValue(node, ctx);
      this.values.set(key, result);
      return result;
    } finally {
      this.visiting.delete(nodeId);
    }
  }

  private async computeValue(node: NodeRow, ctx: RunContext): Promise<WorkflowValue> {
    const meta = (node.meta as Record<string, unknown>) ?? {};
    const output = workflowValueOf(meta);

    switch (node.type) {
      case "upload_image":
      case "upload_images":
      case "upload_video": {
        const assets = Array.isArray(meta.assets) ? (meta.assets as Array<{ url?: string }>) : [];
        const urls = [node.mediaUrl, ...assets.map((asset) => asset.url ?? "")].filter(Boolean);
        const images = urls.filter((url) => !/\.(mp4|webm|mov)(\?|$)/i.test(url));
        const videos = urls.filter((url) => /\.(mp4|webm|mov)(\?|$)/i.test(url));
        return {
          images: images.length ? Array.from(new Set(images)) : undefined,
          videos: videos.length ? Array.from(new Set(videos)) : undefined,
        };
      }
      case "prompt":
      case "text":
      case "analysis":
        return { text: template(node.content, ctx) || undefined };
      case "image":
        return node.mediaUrl ? { images: [node.mediaUrl] } : output;
      case "generation":
        return output;
      default:
        break;
    }

    const upstream = await this.upstreamValue(node.id, ctx);

    switch (node.type) {
      case "llm_text": {
        const input = [template(node.content, ctx), upstream.text].filter(Boolean).join("\n\n");
        const system = str(meta.system_prompt) || "你是资深内容策划，直接输出可用的内容，不要输出 Markdown 代码块。";
        let text = "";
        let warning = "";
        if (!input.trim()) throw new Error("请填写提示词或连接上游文本");
        const tracker = createBillingUsageTracker();
        const result = await runWithBillingUsage(tracker, () =>
          optionalScene(
            "copy_generate",
            (config, report) =>
              chatCompletion(
                config,
                [
                  { role: "system", content: system },
                  { role: "user", content: input },
                ],
                { temperature: num(meta.temperature, 0.6), onUsage: report },
              ),
            this.sceneContext("text.generate"),
          ),
        );
        if (result) {
          text = result;
          await this.charge(node, tracker);
        } else {
          text = input;
          warning = "未配置文本模型，已原样输出提示词";
        }
        return { text: warning ? `${text}\n\n（${warning}）` : text };
      }
      case "text_join": {
        const separator = str(meta.separator, "\n");
        const parts: string[] = [];
        const edges = [...(this.incoming.get(node.id) ?? [])].sort((a, b) => a.id - b.id);
        for (const edge of edges) {
          if (ctx.loopId === edge.sourceNodeId) continue;
          if (!(await this.edgeActive(edge, ctx))) continue;
          const value = await this.value(edge.sourceNodeId, ctx);
          if (value?.text) parts.push(value.text);
        }
        if (ctx.loopId && this.loopSubgraph(ctx.loopId).has(node.id) && ctx.itemText) {
          parts.push(ctx.itemText);
        }
        const ownText = template(node.content, ctx);
        if (ownText.trim()) parts.push(ownText);
        return { text: parts.join(separator) };
      }
      case "field_extract": {
        const source = [upstream.text, node.content].filter(Boolean).join("\n");
        if (!source.trim()) throw new Error("没有可提取的文本");
        const mode = str(meta.mode, "json");
        if (mode === "regex") {
          const pattern = str(meta.pattern);
          if (!pattern) throw new Error("请填写正则表达式");
          let regex: RegExp;
          try {
            regex = new RegExp(pattern, "m");
          } catch {
            throw new Error("正则表达式不合法，请检查括号与转义");
          }
          const match = regex.exec(source);
          return { text: (match?.[1] ?? match?.[0] ?? "").trim() };
        }
        const parsed = parseJsonLoose(source);
        if (!parsed) throw new Error("上游内容不是合法 JSON");
        const fieldPath = str(meta.path);
        if (!fieldPath) {
          return { text: typeof parsed === "string" ? parsed : JSON.stringify(parsed, null, 2) };
        }
        let current: unknown = parsed;
        for (const segment of fieldPath.split(".")) {
          if (current && typeof current === "object") {
            current = (current as Record<string, unknown>)[segment];
          } else {
            current = undefined;
            break;
          }
        }
        const text =
          typeof current === "string"
            ? current
            : current === undefined || current === null
              ? ""
              : JSON.stringify(current);
        return { text };
      }
      case "condition": {
        const source = upstream.text ?? node.content;
        const operator = str(meta.operator, "not_empty");
        const expected = str(meta.value);
        const needsValue = !["not_empty", "empty"].includes(operator);
        if (needsValue && !expected.trim()) {
          throw new Error("当前判断规则需要填写比较值");
        }
        let matched = false;
        if (operator === "not_empty") matched = source.trim().length > 0;
        else if (operator === "empty") matched = source.trim().length === 0;
        else if (operator === "contains") matched = source.includes(expected);
        else if (operator === "not_contains") matched = !source.includes(expected);
        else if (operator === "equals") matched = source.trim() === expected.trim();
        else if (operator === "not_equals") matched = source.trim() !== expected.trim();
        else if (operator === "gt") matched = Number(source) > Number(expected);
        else if (operator === "lt") matched = Number(source) < Number(expected);
        else if (operator === "regex") {
          try {
            matched = new RegExp(expected).test(source);
          } catch {
            throw new Error("条件正则表达式不合法");
          }
        }
        return { text: matched ? "true" : "false", json: { matched } };
      }
      case "image_crop": {
        const image = upstream.images?.[0];
        if (!image) throw new Error(missingImageMessage("图片裁切", upstream));
        const { buffer } = await loadMediaBuffer(image);
        const metadata = await sharp(buffer).metadata();
        const sourceWidth = metadata.width ?? 0;
        const sourceHeight = metadata.height ?? 0;
        if (!sourceWidth || !sourceHeight) throw new Error("无法读取图片尺寸，请更换图片");
        const left = Math.max(0, Math.round(num(meta.left, 0)));
        const top = Math.max(0, Math.round(num(meta.top, 0)));
        if (left >= sourceWidth || top >= sourceHeight) {
          throw new Error(`裁切起点超出图片范围（图片 ${sourceWidth}×${sourceHeight}）`);
        }
        const width = Math.min(
          sourceWidth - left,
          Math.max(16, Math.round(num(meta.width, Math.round(sourceWidth / 2)))),
        );
        const height = Math.min(
          sourceHeight - top,
          Math.max(16, Math.round(num(meta.height, Math.round(sourceHeight / 2)))),
        );
        const outputBuffer = await sharp(buffer)
          .extract({ left, top, width, height })
          .png()
          .toBuffer();
        const url = await storeProcessed(this.projectId, outputBuffer, "image/png", "crop.png");
        return { images: [url] };
      }
      case "format_convert": {
        const image = upstream.images?.[0];
        if (!image) throw new Error(missingImageMessage("格式转换", upstream));
        const requested = str(meta.format, "jpeg").toLowerCase();
        const format = (requested === "jpg" ? "jpeg" : requested) as "jpeg" | "png" | "webp";
        if (!["jpeg", "png", "webp"].includes(format)) {
          throw new Error("只支持转换为 JPG / PNG / WebP");
        }
        const { buffer } = await loadMediaBuffer(image);
        const pipeline = sharp(buffer);
        // JPEG 不支持透明通道，统一铺白底，避免透明区域变黑
        const outputBuffer = await (format === "jpeg" ? pipeline.flatten({ background: "#ffffff" }) : pipeline)
          .toFormat(format)
          .toBuffer();
        const ext = format === "jpeg" ? "jpg" : format;
        const mime = `image/${format}`;
        const url = await storeProcessed(this.projectId, outputBuffer, mime, `converted.${ext}`);
        return { images: [url] };
      }
      case "size_adjust": {
        const image = upstream.images?.[0];
        if (!image) throw new Error(missingImageMessage("尺寸调整", upstream));
        const clamp = (value: unknown, fallback: number) => {
          const parsed = Math.round(num(value, fallback));
          if (!Number.isFinite(parsed)) throw new Error("目标尺寸必须是数字");
          return Math.max(16, Math.min(8192, parsed));
        };
        const width = clamp(meta.width, 1024);
        const height = clamp(meta.height, 1024);
        const requested = str(meta.fit, "cover");
        const fit = (["cover", "contain", "fill", "inside", "outside"].includes(requested)
          ? requested
          : "cover") as "cover" | "contain" | "fill" | "inside" | "outside";
        const { buffer } = await loadMediaBuffer(image);
        const outputBuffer = await sharp(buffer).resize(width, height, { fit }).toBuffer();
        const metadata = await sharp(outputBuffer).metadata();
        const mime = metadata.format === "jpeg" ? "image/jpeg" : `image/${metadata.format ?? "png"}`;
        const url = await storeProcessed(
          this.projectId,
          outputBuffer,
          mime,
          `resized.${metadata.format ?? "png"}`,
        );
        return { images: [url] };
      }
      case "image_understand": {
        const images = (upstream.images ?? []).slice(0, MAX_VISION_IMAGES);
        if (!images.length) throw new Error(missingImageMessage("图片理解", upstream));
        const prompt = template(node.content, ctx).trim();
        const publicImages = await ensurePublicUrls(images, "图片理解");
        if (!publicImages.length) throw new Error(missingImageMessage("图片理解", upstream));
        const tracker = createBillingUsageTracker();
        const result = await runWithBillingUsage(tracker, () =>
          optionalScene(
            "vision_analyze",
            async (config, report) => {
              if (prompt) {
                const raw = await chatCompletion(
                  config,
                  [
                    { role: "system", content: "你是视觉理解助手，直接输出分析结果。不要输出 Markdown 代码块。" },
                    {
                      role: "user",
                      content: [
                        {
                          type: "text",
                          text:
                            publicImages.length > 1
                              ? `共 ${publicImages.length} 张图片，请按顺序结合分析。\n${prompt}`
                              : prompt,
                        },
                        ...publicImages.map((url) => ({ type: "image_url", image_url: { url } })),
                      ],
                    },
                  ],
                  { temperature: 0.3, onUsage: report },
                );
                return { raw, data: null };
              }
              return analyzeImageWithVision(config, publicImages[0], report);
            },
            this.sceneContext("vision.analyze"),
          ),
        );
        if (!result) {
          return { text: prompt || "未配置视觉模型，无法解析图片" };
        }
        await this.charge(node, tracker);
        const heading =
          !prompt && publicImages.length > 1
            ? `已解析第 1 张图片（共连接 ${publicImages.length} 张，填写提示词可一起分析）\n`
            : "";
        return { text: heading + analysisToText(result.data, result.raw) };
      }
      case "image_generate": {
        const prompt = [template(node.content, ctx), upstream.text].filter(Boolean).join("\n").trim();
        if (!prompt) throw new Error("请填写提示词或连接上游文本");
        const references = await ensurePublicUrls(
          (upstream.images ?? []).slice(0, MAX_REFERENCE_IMAGES),
          "图片生成参考图",
        );
        const imagePricing = this.billingPricing.get("image_generate");
        const imageUsage = workflowNodeUsage(node.type, meta);
        const task = await createGeneration(this.userId, {
          type: "image",
          prompt,
          referenceUrls: references,
          options: {
            aspect_ratio: str(meta.aspect_ratio, DEFAULT_IMAGE_ASPECT_RATIO),
            resolution: str(meta.resolution, "2k"),
            count: Math.max(1, Math.min(4, Math.round(num(meta.count, 1)))),
            project_id: this.projectId,
            node_id: node.id,
          },
          billing: {
            points: workflowNodePoints(node.type, this.billingPoints, meta, this.billingPricing),
            scene: "image_generate",
            remark: `工作流「${node.title || node.type}」消耗`,
            dynamicRules: imagePricing?.dynamicRules ?? this.billingRules.get("image_generate"),
            pricing: imagePricing,
            usage: imageUsage,
          },
        });
        if (!task.provider_task_id) throw new Error("图片任务提交失败，请检查服务商配置");
        this.pending.add(this.keyOf(node.id, ctx));
        await this.patch(node, {
          provider_task_id: task.provider_task_id,
          ai_task_id: task.id,
        });
        return {};
      }
      case "video_generate": {
        const prompt = [template(node.content, ctx), upstream.text].filter(Boolean).join("\n").trim();
        if (!prompt) throw new Error("请填写提示词或连接上游文本");
        const provider = str(meta.provider, "").trim();
        const references = await ensurePublicUrls(
          (upstream.images ?? []).slice(0, MAX_REFERENCE_IMAGES),
          "视频生成参考图",
        );
        const videoPricing = this.billingPricing.get("video_generate");
        const videoUsage = workflowNodeUsage(node.type, meta);
        const task = await createGeneration(this.userId, {
          type: "video",
          prompt,
          provider,
          referenceUrls: references,
          options: {
            aspect_ratio: str(meta.aspect_ratio, DEFAULT_VERTICAL_ASPECT_RATIO),
            duration: Math.max(2, Math.min(30, Math.round(num(meta.duration, 5)))),
            resolution: str(meta.resolution, "720p"),
            project_id: this.projectId,
            node_id: node.id,
          },
          // 本地占位不消耗点数；选择服务商后按视频场景计费
          billing: provider
            ? {
                points: workflowNodePoints(node.type, this.billingPoints, meta, this.billingPricing),
                scene: "video_generate",
                remark: `工作流「${node.title || node.type}」消耗`,
                dynamicRules: videoPricing?.dynamicRules ?? this.billingRules.get("video_generate"),
                pricing: videoPricing,
                usage: videoUsage,
              }
            : undefined,
        });
        if (!task.provider_task_id) throw new Error("视频任务提交失败，请检查服务商配置");
        this.pending.add(this.keyOf(node.id, ctx));
        await this.patch(node, {
          provider_task_id: task.provider_task_id,
          ai_task_id: task.id,
        });
        return {};
      }
      default:
        return upstream;
    }
  }

  private async runLoop(node: NodeRow): Promise<{
    covered: number[];
    skipped: number;
    failed: number;
    errors: string[];
  }> {
    const meta = (node.meta as Record<string, unknown>) ?? {};
    const count = Math.max(1, Math.min(8, Math.round(num(meta.count, 2))));
    const downstream = this.downstream(node.id);
    const runnable = downstream.filter((id) => {
      const target = this.nodes.get(id);
      return target ? this.isExecutable(target) : false;
    });
    if (!runnable.length) {
      const message = "循环节点还没有连接可执行的下游节点";
      const stepId = await this.trace.stepStart(node, this.keyOf(node.id, { index: 0 }), {
        loop: true,
      });
      await this.trace.stepFinish(stepId, { status: "failed", error: message });
      return { covered: downstream, skipped: 0, failed: 1, errors: [message] };
    }
    const stepId = await this.trace.stepStart(node, this.keyOf(node.id, { index: 0 }), {
      loop: true,
      count,
    });
    const upstream = await this.upstreamValue(node.id, { index: 0 });
    const itemImages = upstream.images ?? [];
    const itemTexts = (upstream.text ?? "").split("\n").filter((line) => line.trim());
    const aggregated: WorkflowValue = { images: [], videos: [], text: "" };
    const texts: string[] = [];
    const order = this.topologicalOrder(new Set([node.id, ...downstream]));
    const touched = new Set<number>();
    const skippedIds = new Set<number>();
    const errors: string[] = [];
    let failed = 0;

    for (let index = 0; index < count; index += 1) {
      const ctx: RunContext = {
        loopId: node.id,
        index,
        itemImage: itemImages.length ? itemImages[index % itemImages.length] : undefined,
        itemText: itemTexts.length ? itemTexts[index % itemTexts.length] : undefined,
      };
      for (const id of order) {
        if (id === node.id) continue;
        const target = this.nodes.get(id);
        if (!target || !this.isExecutable(target)) continue;
        if (await this.shouldSkip(id, ctx)) {
          if (await this.hasPendingUpstream(id, ctx)) {
            this.pending.add(this.keyOf(id, ctx));
          } else {
            const reason = "分支未命中，已跳过";
            skippedIds.add(id);
            this.skipped.set(this.keyOf(id, ctx), reason);
            const stepId = await this.trace.stepStart(target, this.keyOf(id, ctx), {
              loop_id: ctx.loopId ?? 0,
              index: ctx.index,
            });
            await this.trace.stepFinish(stepId, { status: "skipped", error: reason });
          }
          continue;
        }
        try {
          const value = await this.execute(target, ctx, true);
          touched.add(id);
          if (target.type === "image_generate" || target.type === "image_crop" || target.type === "format_convert" || target.type === "size_adjust") {
            value.images?.forEach((url) => aggregated.images!.push(url));
          }
          if (target.type === "video_generate") {
            value.videos?.forEach((url) => aggregated.videos!.push(url));
          }
          if (target.type === "llm_text" || target.type === "text_join" || target.type === "field_extract") {
            if (value.text) texts.push(value.text);
          }
        } catch (cause) {
          failed += 1;
          this.failed.add(this.keyOf(id, ctx));
          errors.push(cause instanceof Error ? cause.message : `${target.title || target.type} 运行失败`);
        }
      }
    }

    for (const id of skippedIds) {
      if (touched.has(id)) continue;
      const target = this.nodes.get(id);
      if (target && !this.isExecutable(target)) {
        const stepId = await this.trace.stepStart(target, this.keyOf(id, { index: 0 }), {
          loop_id: node.id,
          index: 0,
        });
        await this.trace.stepFinish(stepId, { status: "skipped", error: "分支未命中，已跳过" });
      }
    }

    aggregated.text = texts.length ? texts.join("\n\n") : undefined;
    if (!aggregated.images!.length) delete aggregated.images;
    if (!aggregated.videos!.length) delete aggregated.videos;

    const skipped = Array.from(skippedIds).filter((id) => !touched.has(id)).length;
    await this.trace.stepFinish(stepId, {
      status: failed && !touched.size ? "failed" : "succeeded",
      output: aggregated,
      error: failed ? errors[0] ?? "" : "",
    });
    return { covered: downstream, skipped, failed, errors };
  }

  private sceneContext(capability: "text.generate" | "vision.analyze") {
    const current = this.stepStack[this.stepStack.length - 1];
    return {
      userId: this.userId,
      capability,
      runId: this.trace.runId,
      stepKey: current?.key,
      stepId: current?.id,
    };
  }

  private async execute(node: NodeRow, ctx: RunContext, persist: boolean): Promise<WorkflowValue> {
    this.executions += 1;
    if (this.executions > MAX_NODE_EXECUTIONS) throw new Error("节点执行次数过多，请拆解循环");
    const stepKey = this.keyOf(node.id, ctx);
    const stepId = await this.trace.stepStart(node, stepKey, {
      loop_id: ctx.loopId ?? 0,
      index: ctx.index,
    });
    if (stepId) this.stepStack.push({ id: stepId, key: stepKey });
    try {
      const value = await this.value(node.id, ctx);
      if (persist) {
        if (this.pending.has(stepKey)) {
          await this.trace.stepFinish(stepId, {
            status: "waiting_async",
            aiTaskId: num((node.meta as Record<string, unknown> | null)?.ai_task_id, 0) || null,
            output: value,
          });
          return value;
        }
        if (value.images?.length || value.videos?.length) {
          await db
            .update(imageProjectNodes)
            .set({
              mediaUrl: value.images?.[0] ?? value.videos?.[0] ?? node.mediaUrl,
              updateTime: new Date(),
            })
            .where(and(eq(imageProjectNodes.id, node.id), eq(imageProjectNodes.projectId, this.projectId)));
        }
        if (value.text !== undefined && node.type === "analysis") {
          await db
            .update(imageProjectNodes)
            .set({ content: value.text, updateTime: new Date() })
            .where(and(eq(imageProjectNodes.id, node.id), eq(imageProjectNodes.projectId, this.projectId)));
        }
      }
      await this.trace.stepFinish(stepId, {
        status: "succeeded",
        output: value,
        prompt: node.content,
      });
      return value;
    } catch (cause) {
      const raw = cause instanceof Error ? cause.message : "节点运行失败";
      const label = node.title || node.type;
      const message = raw.startsWith("节点「") ? raw : `节点「${label}」运行失败：${raw}`;
      await this.trace.stepFinish(stepId, { status: "failed", error: message });
      throw new Error(message);
    } finally {
      if (stepId) this.stepStack.pop();
    }
  }

  private async charge(node: NodeRow, tracker?: BillingUsageTracker): Promise<void> {
    const usage: BillingUsageSummary | undefined = tracker?.hasCalls ? tracker.summary() : undefined;
    await chargeWorkflowNode({
      userId: this.userId,
      projectId: this.projectId,
      nodeId: node.id,
      nodeType: node.type,
      nodeTitle: node.title,
      points: this.billingPoints,
      rules: this.billingRules,
      pricings: this.billingPricing,
      meta: (node.meta as Record<string, unknown>) ?? {},
      usage,
    });
  }

  private async patch(node: NodeRow, patch: Record<string, unknown>) {
    const meta = { ...((node.meta as Record<string, unknown>) ?? {}), ...patch };
    await db
      .update(imageProjectNodes)
      .set({ meta, updateTime: new Date() })
      .where(and(eq(imageProjectNodes.id, node.id), eq(imageProjectNodes.projectId, this.projectId)));
    node.meta = meta;
  }
}

export async function runWorkflow(
  userId: number,
  projectId: number,
  options: RunOptions = {},
): Promise<WorkflowRunResult> {
  const projects = await db
    .select({ id: imageProjects.id })
    .from(imageProjects)
    .where(and(eq(imageProjects.id, projectId), eq(imageProjects.userId, userId)))
    .limit(1);
  if (!projects.length) throw new Error("工作流不存在");

  const [nodes, edges] = await Promise.all([
    db.select().from(imageProjectNodes).where(eq(imageProjectNodes.projectId, projectId)),
    db.select().from(imageProjectEdges).where(eq(imageProjectEdges.projectId, projectId)),
  ]);
  if (!nodes.length) throw new Error("工作流里还没有节点");

  const runner = new WorkflowRunner(userId, projectId, nodes, edges);
  return runner.run(options.nodeIds);
}
