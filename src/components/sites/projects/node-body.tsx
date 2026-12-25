"use client";

import { useEffect, useRef, useState } from "react";

import {
  DEFAULT_IMAGE_ASPECT_RATIO,
  DEFAULT_VERTICAL_ASPECT_RATIO,
  IMAGE_ASPECT_RATIOS,
  VIDEO_ASPECT_RATIOS,
} from "@/lib/aspect-ratios";
import {
  assetUrl,
  errorMessage,
  generationProviders,
  uploadProjectFile,
  type GenerationProvider,
  type ImageProjectEdge,
  type ImageProjectNode,
} from "@/lib/api";
import { getToken } from "@/lib/api/client";
import { mergeWorkflowValues, workflowValueOf, type WorkflowValue } from "@/lib/workflow";

const inputCls =
  "h-7 w-full rounded-[5px] border border-hairline bg-surface-muted px-2 text-[11px] text-ink outline-none focus:border-brand";
const textareaCls =
  "w-full resize-none rounded-[6px] border border-hairline bg-surface-muted px-2 py-1.5 text-[11px] leading-[17px] text-ink outline-none focus:border-brand";

export type NodePatch = Partial<
  Pick<ImageProjectNode, "title" | "content" | "media_url" | "meta" | "x" | "y" | "width" | "height">
>;

export function nodeValue(node: ImageProjectNode): WorkflowValue {
  const stored = workflowValueOf(node.meta);
  const assets = Array.isArray(node.meta.assets)
    ? (node.meta.assets as Array<{ url?: string }>).map((asset) => asset.url ?? "")
    : [];
  const urls = [node.media_url, ...assets].filter(Boolean);

  switch (node.type) {
    case "prompt":
    case "text":
    case "analysis":
      return { text: node.content || stored.text, json: stored.json };
    case "image":
    case "generation":
      return {
        images: urls.filter((url) => !/\.(mp4|webm|mov)(\?|$)/i.test(url)),
        videos: urls.filter((url) => /\.(mp4|webm|mov)(\?|$)/i.test(url)),
        json: stored.json,
      };
    case "upload_image":
    case "upload_images":
      return { images: Array.from(new Set(urls)) };
    case "upload_video":
      return { videos: Array.from(new Set(urls)) };
    default:
      return stored;
  }
}

export function upstreamValue(
  nodeId: number,
  nodes: ImageProjectNode[],
  edges: ImageProjectEdge[],
): WorkflowValue {
  const map = new Map(nodes.map((node) => [node.id, node]));
  const values: WorkflowValue[] = [];
  edges
    .filter((edge) => edge.target_node_id === nodeId)
    .forEach((edge) => {
      const source = map.get(edge.source_node_id);
      if (source) values.push(nodeValue(source));
    });
  return mergeWorkflowValues(values);
}

export function runStateOf(node: ImageProjectNode): { key: string; label: string; tone: string } {
  const raw = String(node.meta.run_state || node.meta.state || "").toLowerCase();
  if (raw === "queued") {
    return { key: "running", label: "排队中", tone: "bg-[#f79009]" };
  }
  if (raw === "running" || raw === "processing" || raw === "pending") {
    return { key: "running", label: "运行中", tone: "bg-[#f79009]" };
  }
  if (raw === "failed" || raw === "error") {
    return { key: "failed", label: "失败", tone: "bg-[#f04438]" };
  }
  if (raw === "done" || raw === "succeeded" || raw === "success") {
    return { key: "done", label: "完成", tone: "bg-[#12b76a]" };
  }
  if (raw === "skipped") {
    return { key: "skipped", label: "已跳过", tone: "bg-[#667085]" };
  }
  return { key: "idle", label: "未运行", tone: "bg-[#98a2b3]" };
}

export function outputText(node: ImageProjectNode): string {
  const value = workflowValueOf(node.meta);
  return value.text || "";
}

export function outputImages(node: ImageProjectNode): string[] {
  const value = workflowValueOf(node.meta);
  if (value.images?.length) return value.images;
  if (node.type === "upload_image" || node.type === "upload_images" || node.type === "image") {
    return [node.media_url].filter(Boolean);
  }
  return [];
}

export function outputVideos(node: ImageProjectNode): string[] {
  const value = workflowValueOf(node.meta);
  if (value.videos?.length) return value.videos;
  if (node.type === "upload_video" && node.media_url) return [node.media_url];
  return [];
}

function downloadHref(url: string, fallbackName: string): string {
  let name = fallbackName;
  try {
    const pathname = new URL(url, "https://local.invalid").pathname;
    const last = decodeURIComponent(pathname.split("/").pop() || "");
    if (last && last.includes(".")) name = last;
  } catch {
    // 保持默认文件名
  }
  return `/api/front/media/download?url=${encodeURIComponent(url)}&name=${encodeURIComponent(name)}`;
}

function DownloadLink({
  url,
  name,
  className,
  children,
}: {
  url: string;
  name: string;
  className?: string;
  children: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);

  async function handle(event: React.MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const token = getToken();
      const response = await fetch(downloadHref(url, name), {
        headers: token ? { "X-User-Token": token } : {},
        cache: "no-store",
      });
      if (!response.ok) {
        let message = "下载失败";
        try {
          const data = (await response.json()) as { message?: string };
          if (data?.message) message = data.message;
        } catch {
          // 上游返回的不是 JSON
        }
        throw new Error(message);
      }
      const blob = await response.blob();
      const disposition = response.headers.get("content-disposition") || "";
      const matched = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
      const fileName = matched ? decodeURIComponent(matched[1]) : name;
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = fileName;
      anchor.click();
      URL.revokeObjectURL(objectUrl);
    } catch (cause) {
      window.alert(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <a href="#" onClick={(event) => void handle(event)} className={className} aria-busy={busy}>
      {busy ? "下载中…" : children}
    </a>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block text-[10px] text-ink-dim">
      <span className="mb-0.5 block">{label}</span>
      {children}
    </label>
  );
}

function StatusLine({ node }: { node: ImageProjectNode }) {
  const state = runStateOf(node);
  const message = typeof node.meta.message === "string" ? node.meta.message : "";
  const error = typeof node.meta.error === "string" ? node.meta.error : "";
  if (state.key === "idle" && !message && !error) return null;
  return (
    <p
      className={`mt-1.5 truncate text-[10px] ${
        state.key === "failed" ? "text-danger" : state.key === "running" ? "text-[#b54708]" : "text-ink-dim"
      }`}
      title={error || message}
    >
      {state.key === "failed" ? error || message || "运行失败" : message || state.label}
    </p>
  );
}

function useSave(onPatch: () => void | Promise<void>) {
  const [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true);
    try {
      await onPatch();
    } finally {
      setSaving(false);
    }
  }
  return { saving, save };
}

const MAX_IMAGES = 9;

function UploadBody({
  node,
  onPatch,
}: {
  node: ImageProjectNode;
  onPatch: (patch: NodePatch) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const isVideo = node.type === "upload_video";
  const multiple = node.type === "upload_images";
  const stored = Array.isArray(node.meta.assets)
    ? (node.meta.assets as Array<{ url?: string; file_name?: string }>).filter((asset) => asset.url)
    : [];
  const list =
    node.media_url && !stored.some((asset) => asset.url === node.media_url)
      ? [{ url: node.media_url, file_name: "" }, ...stored]
      : stored;
  const urls = list.map((asset) => asset.url as string);

  function persist(next: Array<{ url?: string; file_name?: string }>) {
    onPatch({
      media_url: next[0]?.url ?? "",
      meta: {
        ...node.meta,
        assets: next,
        run_state: undefined,
        error: undefined,
        message: "",
        output: undefined,
      },
    });
  }

  async function handleFiles(files: File[]) {
    if (!files.length) return;
    const accept = isVideo ? "video/" : "image/";
    if (files.some((file) => !file.type.startsWith(accept))) {
      setError(isVideo ? "只支持视频文件" : "只支持图片文件");
      return;
    }
    const room = multiple ? Math.max(0, MAX_IMAGES - list.length) : 1;
    if (!room) {
      setError(`最多上传 ${MAX_IMAGES} 张图片，请先删除部分素材`);
      return;
    }
    setUploading(true);
    setError("");
    try {
      const next = multiple ? [...list] : [];
      for (const file of files.slice(0, room)) {
        const uploaded = await uploadProjectFile(node.project_id, file);
        next.push({ url: uploaded.url, file_name: uploaded.fileName });
      }
      persist(next);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setUploading(false);
    }
  }

  function move(index: number, offset: number) {
    const target = index + offset;
    if (target < 0 || target >= list.length) return;
    const next = [...list];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    persist(next);
  }

  function remove(url: string) {
    persist(list.filter((asset) => asset.url !== url));
  }

  const buttonLabel = uploading
    ? "上传中…"
    : isVideo
      ? list.length
        ? "替换视频"
        : "上传视频"
      : multiple
        ? `添加图片（${list.length}/${MAX_IMAGES}）`
        : list.length
          ? "替换图片"
          : "上传图片";

  return (
    <div className="space-y-2">
      <input
        ref={fileRef}
        type="file"
        accept={isVideo ? "video/*" : "image/*"}
        multiple={multiple}
        className="hidden"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          void handleFiles(files);
        }}
      />
      <button
        type="button"
        disabled={uploading}
        onClick={() => fileRef.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          void handleFiles(Array.from(event.dataTransfer.files));
        }}
        className={`h-7 w-full rounded-[6px] border border-dashed bg-surface text-[11px] disabled:opacity-60 ${
          dragging
            ? "border-brand text-brand"
            : "border-hairline text-ink-muted hover:border-brand hover:text-brand"
        }`}
      >
        {buttonLabel} · 可拖拽文件
      </button>
      {error ? <p className="text-[10px] text-danger">{error}</p> : null}
      {urls.length ? (
        <div className={isVideo ? "space-y-1" : "grid grid-cols-2 gap-1.5"}>
          {isVideo ? (
            <>
              <video
                src={assetUrl(urls[0])}
                controls
                className="h-[120px] w-full rounded-[5px] bg-black object-contain"
              />
              <button
                type="button"
                onClick={() => remove(urls[0])}
                className="h-6 w-full rounded-[6px] border border-hairline text-[10px] text-ink-muted hover:border-danger hover:text-danger"
              >
                移除视频
              </button>
            </>
          ) : (
            urls.map((url, index) => (
              <span
                key={url}
                className="group relative block overflow-hidden rounded-[5px] border border-hairline"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={assetUrl(url)} alt={`素材 ${index + 1}`} className="h-[72px] w-full object-cover" />
                <span className="absolute left-1 top-1 rounded-full bg-black/55 px-1 text-[9px] leading-4 text-white">
                  {index + 1}
                </span>
                <button
                  type="button"
                  onClick={() => remove(url)}
                  className="absolute right-1 top-1 grid h-4 w-4 place-items-center rounded-full bg-black/55 text-[10px] leading-none text-white opacity-0 transition group-hover:opacity-100"
                >
                  ×
                </button>
                {multiple && urls.length > 1 ? (
                  <span className="absolute inset-x-1 bottom-1 hidden items-center justify-between group-hover:flex">
                    <button
                      type="button"
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                      className="grid h-4 w-4 place-items-center rounded-full bg-black/55 text-[10px] leading-none text-white disabled:opacity-30"
                    >
                      ‹
                    </button>
                    <button
                      type="button"
                      disabled={index === urls.length - 1}
                      onClick={() => move(index, 1)}
                      className="grid h-4 w-4 place-items-center rounded-full bg-black/55 text-[10px] leading-none text-white disabled:opacity-30"
                    >
                      ›
                    </button>
                  </span>
                ) : null}
              </span>
            ))
          )}
        </div>
      ) : (
        <p className="text-[10px] text-ink-dim">还没有素材，上传后会自动作为下游节点的输入。</p>
      )}
      {multiple && urls.length ? (
        <p className="text-[10px] text-ink-dim">第 1 张是下游默认输入，可用 ‹ › 调整顺序。</p>
      ) : null}
      <StatusLine node={node} />
    </div>
  );
}

function PromptBody({ node, onPatch }: { node: ImageProjectNode; onPatch: (patch: NodePatch) => void }) {
  const [value, setValue] = useState(node.content);
  const { saving, save } = useSave(() => onPatch({ content: value }));
  return (
    <div className="space-y-1.5">
      <textarea
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => void save()}
        rows={6}
        placeholder="输入提示词，支持 {{index}} / {{item}} 循环变量"
        className={`${textareaCls} h-[112px]`}
      />
      <div className="flex items-center justify-between text-[10px] text-ink-dim">
        <span>{value.length} 字</span>
        <span>{saving ? "保存中…" : "失焦自动保存"}</span>
      </div>
      <StatusLine node={node} />
    </div>
  );
}

function TextBody({ node, onPatch }: { node: ImageProjectNode; onPatch: (patch: NodePatch) => void }) {
  const [value, setValue] = useState(node.content);
  const { save } = useSave(() => onPatch({ content: value }));
  return (
    <textarea
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => void save()}
      rows={6}
      placeholder="写点备注、文案或结构化文本…"
      className={`${textareaCls} h-[130px]`}
    />
  );
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 非 https 或被拒绝时退回 execCommand
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  if (!text) return null;
  return (
    <button
      type="button"
      onClick={async () => {
        const ok = await copyText(text);
        setState(ok ? "copied" : "failed");
        window.setTimeout(() => setState("idle"), 1500);
      }}
      className={`rounded-[5px] border px-1.5 py-0.5 text-[10px] ${
        state === "failed" ? "border-danger text-danger" : "border-hairline text-ink-muted hover:border-brand hover:text-brand"
      }`}
    >
      {state === "copied" ? "已复制" : state === "failed" ? "复制失败" : "复制"}
    </button>
  );
}

function LlmBody({ node, onPatch }: { node: ImageProjectNode; onPatch: (patch: NodePatch) => void }) {
  const [prompt, setPrompt] = useState(node.content);
  const [system, setSystem] = useState(String(node.meta.system_prompt || ""));
  const [temperature, setTemperature] = useState(Number(node.meta.temperature ?? 0.6));
  const text = outputText(node);
  const { save } = useSave(() =>
    onPatch({ content: prompt, meta: { ...node.meta, system_prompt: system, temperature } }),
  );
  return (
    <div className="space-y-1.5">
      <Field label="系统提示">
        <input
          value={system}
          onChange={(event) => setSystem(event.target.value)}
          onBlur={() => void save()}
          placeholder="可选：角色与输出要求"
          className={inputCls}
        />
      </Field>
      <Field label="用户提示">
        <textarea
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          onBlur={() => void save()}
          rows={4}
          placeholder="例如：根据上游文案改写成小红书口吻"
          className={`${textareaCls} h-[78px]`}
        />
      </Field>
      <Field label="随机度">
        <select
          value={temperature}
          onChange={(event) => setTemperature(Number(event.target.value))}
          onBlur={() => void save()}
          className={inputCls}
        >
          <option value={0.2}>0.2 · 稳定</option>
          <option value={0.6}>0.6 · 平衡</option>
          <option value={0.9}>0.9 · 发散</option>
        </select>
      </Field>
      {text ? (
        <>
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-ink-dim">输出 {text.length} 字</span>
            <CopyButton text={text} />
          </div>
          <pre className="max-h-[110px] overflow-auto whitespace-pre-wrap rounded-[6px] bg-surface-muted p-2 text-[10px] leading-4 text-ink-muted">
            {text}
          </pre>
        </>
      ) : null}
      <StatusLine node={node} />
    </div>
  );
}

function JoinBody({ node, upstream, onPatch }: { node: ImageProjectNode; upstream: WorkflowValue; onPatch: (patch: NodePatch) => void }) {
  const [separator, setSeparator] = useState(String(node.meta.separator ?? "\n"));
  const { save } = useSave(() => onPatch({ meta: { ...node.meta, separator } }));
  const presets: Array<[string, string]> = [
    ["换行", "\n"],
    ["空格", " "],
    ["逗号", "，"],
    ["无", ""],
  ];
  function applySeparator(value: string) {
    setSeparator(value);
    onPatch({ meta: { ...node.meta, separator: value } });
  }
  return (
    <div className="space-y-1.5">
      <Field label="分隔符">
        <input
          value={separator}
          onChange={(event) => setSeparator(event.target.value)}
          onBlur={() => void save()}
          placeholder="例如：换行、，或 /"
          className={inputCls}
        />
      </Field>
      <div className="flex gap-1">
        {presets.map(([label, value]) => (
          <button
            key={label}
            type="button"
            onClick={() => applySeparator(value)}
            className={`h-5 flex-1 rounded-[4px] border text-[10px] ${
              separator === value
                ? "border-brand text-brand"
                : "border-hairline text-ink-muted hover:border-brand hover:text-brand"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="text-[10px] text-ink-dim">
        所有上游文本与本节点内容按分隔符依次拼接
        {upstream.text ? `（上游 ${upstream.text.length} 字）` : "（上游为空）"}
      </p>
      {outputText(node) ? (
        <>
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-ink-dim">输出 {outputText(node).length} 字</span>
            <CopyButton text={outputText(node)} />
          </div>
          <pre className="max-h-[110px] overflow-auto whitespace-pre-wrap rounded-[6px] bg-surface-muted p-2 text-[10px] leading-4 text-ink-muted">
            {outputText(node)}
          </pre>
        </>
      ) : null}
      <StatusLine node={node} />
    </div>
  );
}

function extractPreview(source: string, mode: string, path: string, pattern: string): string {
  if (!source.trim()) return "";
  if (mode === "regex") {
    if (!pattern) return "";
    try {
      const match = new RegExp(pattern, "m").exec(source);
      return (match?.[1] ?? match?.[0] ?? "").trim();
    } catch {
      return "正则表达式不合法";
    }
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    const start = source.search(/[[{]/);
    const end = Math.max(source.lastIndexOf("}"), source.lastIndexOf("]"));
    if (start < 0 || end <= start) return "等待上游输出合法 JSON";
    try {
      parsed = JSON.parse(source.slice(start, end + 1));
    } catch {
      return "等待上游输出合法 JSON";
    }
  }
  const segments = path.split(".").map((segment) => segment.trim()).filter(Boolean);
  let current: unknown = parsed;
  for (const segment of segments) {
    if (current && typeof current === "object") {
      current = (current as Record<string, unknown>)[segment];
    } else {
      return "";
    }
  }
  if (typeof current === "string") return current;
  if (current === undefined || current === null) return "";
  return JSON.stringify(current, null, 2);
}

function ExtractBody({ node, upstream, onPatch }: { node: ImageProjectNode; upstream: WorkflowValue; onPatch: (patch: NodePatch) => void }) {
  const [mode, setMode] = useState(String(node.meta.mode || "json"));
  const [pathValue, setPathValue] = useState(String(node.meta.path || ""));
  const [pattern, setPattern] = useState(String(node.meta.pattern || ""));
  const { save } = useSave(() =>
    onPatch({ meta: { ...node.meta, mode, path: pathValue, pattern } }),
  );
  const preview = extractPreview(upstream.text ?? "", mode, pathValue, pattern);
  return (
    <div className="space-y-1.5">
      <Field label="提取方式">
        <select value={mode} onChange={(event) => setMode(event.target.value)} onBlur={() => void save()} className={inputCls}>
          <option value="json">JSON 字段</option>
          <option value="regex">正则表达式</option>
        </select>
      </Field>
      {mode === "json" ? (
        <Field label="字段路径（如 data.title / items.0.name）">
          <input value={pathValue} onChange={(event) => setPathValue(event.target.value)} onBlur={() => void save()} className={inputCls} placeholder="留空则输出整段 JSON" />
        </Field>
      ) : (
        <Field label="正则（取第 1 个分组）">
          <input value={pattern} onChange={(event) => setPattern(event.target.value)} onBlur={() => void save()} className={inputCls} placeholder='例如："title":"([^"]+)"' />
        </Field>
      )}
      <p className="text-[10px] text-ink-dim">上游文本 {upstream.text ? `${upstream.text.length} 字` : "（空，连接文本节点后可预览）"}</p>
      {preview ? (
        <pre className="max-h-[90px] overflow-auto whitespace-pre-wrap rounded-[6px] bg-surface-muted p-2 text-[10px] leading-4 text-ink-muted">
          {preview}
        </pre>
      ) : null}
      <StatusLine node={node} />
    </div>
  );
}

function ConditionBody({ node, upstream, onPatch }: { node: ImageProjectNode; upstream: WorkflowValue; onPatch: (patch: NodePatch) => void }) {
  const [operator, setOperator] = useState(String(node.meta.operator || "not_empty"));
  const [value, setValue] = useState(String(node.meta.value || ""));
  const { save } = useSave(() => onPatch({ meta: { ...node.meta, operator, value } }));
  const result = outputText(node);
  return (
    <div className="space-y-1.5">
      <Field label="判断规则">
        <select value={operator} onChange={(event) => setOperator(event.target.value)} onBlur={() => void save()} className={inputCls}>
          <option value="not_empty">文本非空</option>
          <option value="empty">文本为空</option>
          <option value="contains">包含</option>
          <option value="not_contains">不包含</option>
          <option value="equals">等于</option>
          <option value="not_equals">不等于</option>
          <option value="gt">大于（数字）</option>
          <option value="lt">小于（数字）</option>
          <option value="regex">正则匹配</option>
        </select>
      </Field>
      {operator === "not_empty" || operator === "empty" ? (
        <p className="text-[10px] text-ink-dim">当前规则只看上游文本是否为空，无需比较值。</p>
      ) : (
        <Field label={operator === "regex" ? "正则表达式" : operator === "gt" || operator === "lt" ? "比较数值" : "比较文本"}>
          <input
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onBlur={() => void save()}
            className={inputCls}
            placeholder={operator === "regex" ? "例如：^1[3-9]\\d{9}$" : "必填，留空将导致运行报错"}
          />
        </Field>
      )}
      <p className="text-[10px] text-ink-dim">上游：{upstream.text ? `${upstream.text.slice(0, 40)}…` : "（空）"}</p>
      {result ? (
        <p className={`text-[11px] font-medium ${result === "true" ? "text-[#12b76a]" : "text-[#f04438]"}`}>
          结果：{result === "true" ? "成立" : "不成立"}
        </p>
      ) : null}
      <p className="text-[10px] leading-4 text-ink-dim">
        右侧 ✅ 端口接「成立」流程，❌ 端口接「不成立」流程；未命中的分支会自动跳过。
      </p>
      <StatusLine node={node} />
    </div>
  );
}

function CropBody({ node, upstream, onPatch }: { node: ImageProjectNode; upstream: WorkflowValue; onPatch: (patch: NodePatch) => void }) {
  const [box, setBox] = useState({
    left: Number(node.meta.left ?? 0),
    top: Number(node.meta.top ?? 0),
    width: Number(node.meta.width ?? 800),
    height: Number(node.meta.height ?? 800),
  });
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const { save } = useSave(() => onPatch({ meta: { ...node.meta, ...box } }));
  const input = upstream.images?.[0];

  function applyBox(next: typeof box) {
    setBox(next);
    onPatch({ meta: { ...node.meta, ...next } });
  }

  function preset(kind: "full" | "center" | "top") {
    const w = dims?.w ?? 800;
    const h = dims?.h ?? 800;
    if (kind === "full") applyBox({ left: 0, top: 0, width: w, height: h });
    else if (kind === "center") applyBox({ left: Math.round(w / 4), top: Math.round(h / 4), width: Math.round(w / 2), height: Math.round(h / 2) });
    else applyBox({ left: 0, top: 0, width: w, height: Math.round(h / 2) });
  }

  return (
    <div className="space-y-1.5">
      {input ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={assetUrl(input)}
          alt="上游图片"
          className="h-[80px] w-full rounded-[5px] object-cover"
          onLoad={(event) => {
            const el = event.currentTarget;
            if (el.naturalWidth && el.naturalHeight) setDims({ w: el.naturalWidth, h: el.naturalHeight });
          }}
        />
      ) : null}
      {dims ? <p className="text-[10px] text-ink-dim">原图 {dims.w}×{dims.h}</p> : null}
      <div className="flex gap-1">
        {([
          ["full", "全图"],
          ["center", "居中 50%"],
          ["top", "上半"],
        ] as const).map(([kind, label]) => (
          <button
            key={kind}
            type="button"
            onClick={() => preset(kind)}
            className="h-6 flex-1 rounded-[5px] border border-hairline text-[10px] text-ink-muted hover:border-brand hover:text-brand"
          >
            {label}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {(["left", "top", "width", "height"] as const).map((key) => (
          <Field key={key} label={key === "left" ? "左" : key === "top" ? "上" : key === "width" ? "宽" : "高"}>
            <input
              type="number"
              min={0}
              max={8192}
              value={box[key]}
              onChange={(event) => setBox({ ...box, [key]: Number(event.target.value) })}
              onBlur={() => void save()}
              className={inputCls}
            />
          </Field>
        ))}
      </div>
      <StatusLine node={node} />
    </div>
  );
}

function FormatBody({ node, onPatch }: { node: ImageProjectNode; onPatch: (patch: NodePatch) => void }) {
  const [format, setFormat] = useState(String(node.meta.format || "jpeg"));
  const { save } = useSave(() => onPatch({ meta: { ...node.meta, format } }));
  return (
    <div className="space-y-1.5">
      <Field label="目标格式">
        <select value={format} onChange={(event) => setFormat(event.target.value)} onBlur={() => void save()} className={inputCls}>
          <option value="jpeg">JPG</option>
          <option value="png">PNG</option>
          <option value="webp">WebP</option>
        </select>
      </Field>
      <p className="text-[10px] text-ink-dim">
        {format === "jpeg" ? "JPG 不支持透明，透明区域会铺白底。" : "保留透明通道。"}
      </p>
      <StatusLine node={node} />
    </div>
  );
}

function ResizeBody({ node, upstream, onPatch }: { node: ImageProjectNode; upstream: WorkflowValue; onPatch: (patch: NodePatch) => void }) {
  const [width, setWidth] = useState(Number(node.meta.width ?? 1024));
  const [height, setHeight] = useState(Number(node.meta.height ?? 1024));
  const [fit, setFit] = useState(String(node.meta.fit || "cover"));
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const { save } = useSave(() =>
    onPatch({
      meta: {
        ...node.meta,
        width: Math.max(16, Math.min(8192, Math.round(width) || 1024)),
        height: Math.max(16, Math.min(8192, Math.round(height) || 1024)),
        fit,
      },
    }),
  );
  const input = upstream.images?.[0];

  function preset(w: number, h: number) {
    setWidth(w);
    setHeight(h);
    onPatch({ meta: { ...node.meta, width: w, height: h, fit } });
  }

  return (
    <div className="space-y-1.5">
      {input ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={assetUrl(input)}
          alt="上游图片"
          className="h-[64px] w-full rounded-[5px] object-cover"
          onLoad={(event) => {
            const el = event.currentTarget;
            if (el.naturalWidth && el.naturalHeight) setDims({ w: el.naturalWidth, h: el.naturalHeight });
          }}
        />
      ) : null}
      {dims ? <p className="text-[10px] text-ink-dim">原图 {dims.w}×{dims.h}</p> : null}
      <div className="flex gap-1">
        {([
          [1024, 1024, "1:1"],
          [768, 1024, "3:4"],
          [720, 1280, "9:16"],
          [1280, 720, "16:9"],
        ] as const).map(([w, h, label]) => (
          <button
            key={label}
            type="button"
            onClick={() => preset(w, h)}
            className="h-6 flex-1 rounded-[5px] border border-hairline text-[10px] text-ink-muted hover:border-brand hover:text-brand"
          >
            {label}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <Field label="宽（16-8192）">
          <input type="number" min={16} max={8192} value={width} onChange={(event) => setWidth(Number(event.target.value))} onBlur={() => void save()} className={inputCls} />
        </Field>
        <Field label="高（16-8192）">
          <input type="number" min={16} max={8192} value={height} onChange={(event) => setHeight(Number(event.target.value))} onBlur={() => void save()} className={inputCls} />
        </Field>
      </div>
      <Field label="缩放方式">
        <select value={fit} onChange={(event) => setFit(event.target.value)} onBlur={() => void save()} className={inputCls}>
          <option value="cover">裁切填充</option>
          <option value="contain">完整包含</option>
          <option value="fill">拉伸铺满</option>
        </select>
      </Field>
      <StatusLine node={node} />
    </div>
  );
}

function LoopBody({ node, upstream, onPatch }: { node: ImageProjectNode; upstream: WorkflowValue; onPatch: (patch: NodePatch) => void }) {
  const [count, setCount] = useState(Number(node.meta.count ?? 2));
  const { save } = useSave(() => onPatch({ meta: { ...node.meta, count } }));
  const lines = (upstream.text ?? "").split("\n").filter((line) => line.trim());
  return (
    <div className="space-y-1.5">
      <Field label="循环次数（1-8）">
        <input
          type="number"
          min={1}
          max={8}
          value={count}
          onChange={(event) => setCount(Number(event.target.value))}
          onBlur={() => void save()}
          className={inputCls}
        />
      </Field>
      <p className="text-[10px] leading-4 text-ink-dim">
        下游节点会重复运行 N 次，可在提示词里用 {"{{index}}"} 引用序号、{"{{item}}"} 引用上游文本行。
      </p>
      {upstream.images?.length ? (
        <p className="text-[10px] text-ink-dim">上游图片 {upstream.images.length} 张，将按轮次循环使用。</p>
      ) : null}
      <p className="text-[10px] text-ink-dim">
        上游文本 {lines.length ? `${lines.length} 行，按行轮换` : "（空，{{item}} 将为空）"}
      </p>
      <StatusLine node={node} />
    </div>
  );
}

function UnderstandBody({ node, upstream, onPatch }: { node: ImageProjectNode; upstream: WorkflowValue; onPatch: (patch: NodePatch) => void }) {
  const [prompt, setPrompt] = useState(node.content);
  const { save } = useSave(() => onPatch({ content: prompt }));
  const text = outputText(node);
  const all = upstream.images ?? [];
  const images = all.slice(0, 4);
  return (
    <div className="space-y-1.5">
      {images.length ? (
        <div className={`grid gap-1 ${images.length > 1 ? "grid-cols-3" : "grid-cols-1"}`}>
          {images.map((url, index) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={`${url}-${index}`}
              src={assetUrl(url)}
              alt={`上游图片 ${index + 1}`}
              className={`w-full rounded-[5px] object-cover ${images.length > 1 ? "h-[52px]" : "h-[72px]"}`}
            />
          ))}
        </div>
      ) : (
        <p className="text-[10px] text-ink-dim">连接图片输入后即可解析</p>
      )}
      {all.length > 4 ? (
        <p className="text-[10px] text-ink-dim">已连接 {all.length} 张，仅解析前 4 张。</p>
      ) : null}
      <textarea
        value={prompt}
        onChange={(event) => setPrompt(event.target.value)}
        onBlur={() => void save()}
        rows={2}
        placeholder="可选：指定要识别的重点，如“提取商品卖点”"
        className={`${textareaCls} h-[52px]`}
      />
      <p className="text-[10px] leading-4 text-ink-dim">
        填写提示词会按提示分析全部图片；留空则按主体、场景、光线等维度结构化解析第 1 张。
      </p>
      {text ? (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10px] text-ink-dim">
            <span>解析结果 · {text.length} 字</span>
            <CopyButton text={text} />
          </div>
          <pre className="max-h-[110px] overflow-auto whitespace-pre-wrap rounded-[6px] bg-surface-muted p-2 text-[10px] leading-4 text-ink-muted">
            {text}
          </pre>
        </div>
      ) : null}
      <StatusLine node={node} />
    </div>
  );
}

function promptSourceLabel(prompt: string, upstreamText: string): string {
  if (prompt.trim()) return upstreamText ? "本节点提示词 + 上游文本" : "本节点提示词";
  return upstreamText ? "使用上游文本" : "";
}

function ImageGenerateBody({ node, upstream, onPatch }: { node: ImageProjectNode; upstream: WorkflowValue; onPatch: (patch: NodePatch) => void }) {
  const [prompt, setPrompt] = useState(node.content);
  const [ratio, setRatio] = useState(String(node.meta.aspect_ratio || DEFAULT_IMAGE_ASPECT_RATIO));
  const [resolution, setResolution] = useState(String(node.meta.resolution || "2k"));
  const [count, setCount] = useState(Number(node.meta.count ?? 1));
  const { save } = useSave(() => onPatch({ content: prompt, meta: { ...node.meta, aspect_ratio: ratio, resolution, count } }));
  const images = outputImages(node);
  const upstreamText = upstream.text?.trim() || "";
  const all = upstream.images ?? [];
  const references = all.slice(0, 4);
  const sourceLabel = promptSourceLabel(prompt, upstreamText);
  return (
    <div className="space-y-1.5">
      <textarea
        value={prompt}
        onChange={(event) => setPrompt(event.target.value)}
        onBlur={() => void save()}
        rows={3}
        placeholder="图片提示词；留空则使用上游文本"
        className={`${textareaCls} h-[64px]`}
      />
      <div className="flex items-center justify-between text-[10px] text-ink-dim">
        <span>{prompt.length} 字</span>
        <span className={sourceLabel ? "" : "text-danger"}>
          {sourceLabel || "需填写提示词或连接上游文本"}
        </span>
      </div>
      <div className="grid grid-cols-3 gap-1">
        <select value={ratio} onChange={(event) => setRatio(event.target.value)} onBlur={() => void save()} className={inputCls}>
          {IMAGE_ASPECT_RATIOS.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
        <select value={resolution} onChange={(event) => setResolution(event.target.value)} onBlur={() => void save()} className={inputCls}>
          <option value="1k">1K</option>
          <option value="2k">2K</option>
          <option value="4k">4K</option>
        </select>
        <select value={count} onChange={(event) => setCount(Number(event.target.value))} onBlur={() => void save()} className={inputCls}>
          {[1, 2, 3, 4].map((value) => (
            <option key={value} value={value}>
              {value} 张
            </option>
          ))}
        </select>
      </div>
      {references.length ? (
        <div>
          <p className="text-[10px] text-ink-dim">
            参考图 {references.length} 张{all.length > 4 ? `（已连接 ${all.length} 张，仅用前 4 张）` : ""}
          </p>
          <div className="mt-0.5 grid grid-cols-4 gap-1">
            {references.map((url, index) => (
              <a key={`${url}-ref-${index}`} href={assetUrl(url)} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={assetUrl(url)} alt={`参考图 ${index + 1}`} className="h-[40px] w-full rounded-[4px] border border-hairline object-cover" />
              </a>
            ))}
          </div>
        </div>
      ) : null}
      {images.length ? (
        <div>
          <p className="text-[10px] text-ink-dim">生成结果 · {images.length} 张</p>
          <div className="mt-0.5 grid grid-cols-2 gap-1.5">
            {images.map((url, index) => (
              <div key={`${url}-${index}`} className="space-y-1">
                <a href={assetUrl(url)} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-[5px] border border-hairline">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={assetUrl(url)} alt={`生成 ${index + 1}`} className="h-[82px] w-full object-cover" />
                </a>
                <DownloadLink
                  url={url}
                  name={`image-${index + 1}.png`}
                  className="block h-6 rounded-[5px] bg-brand-soft text-center text-[10px] leading-6 text-brand"
                >
                  下载 {index + 1}
                </DownloadLink>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      <StatusLine node={node} />
    </div>
  );
}

function VideoGenerateBody({ node, upstream, onPatch }: { node: ImageProjectNode; upstream: WorkflowValue; onPatch: (patch: NodePatch) => void }) {
  const [prompt, setPrompt] = useState(node.content);
  const [ratio, setRatio] = useState(String(node.meta.aspect_ratio || DEFAULT_VERTICAL_ASPECT_RATIO));
  const [duration, setDuration] = useState(Number(node.meta.duration ?? 5));
  const [resolution, setResolution] = useState(String(node.meta.resolution || "720p"));
  const [provider, setProvider] = useState(String(node.meta.provider || ""));
  const [providers, setProviders] = useState<GenerationProvider[]>([]);
  const { save } = useSave(() =>
    onPatch({ content: prompt, meta: { ...node.meta, aspect_ratio: ratio, duration, resolution, provider } }),
  );
  useEffect(() => {
    let alive = true;
    generationProviders("video")
      .then((list) => {
        if (alive) setProviders(list);
      })
      .catch(() => null);
    return () => {
      alive = false;
    };
  }, []);

  const videos = outputVideos(node);
  const upstreamText = upstream.text?.trim() || "";
  const all = upstream.images ?? [];
  const references = all.slice(0, 4);
  const sourceLabel = promptSourceLabel(prompt, upstreamText);
  return (
    <div className="space-y-1.5">
      <textarea
        value={prompt}
        onChange={(event) => setPrompt(event.target.value)}
        onBlur={() => void save()}
        rows={3}
        placeholder="视频提示词；留空则使用上游文本"
        className={`${textareaCls} h-[64px]`}
      />
      <div className="flex items-center justify-between text-[10px] text-ink-dim">
        <span>{prompt.length} 字</span>
        <span className={sourceLabel ? "" : "text-danger"}>
          {sourceLabel || "需填写提示词或连接上游文本"}
        </span>
      </div>
      <select value={provider} onChange={(event) => setProvider(event.target.value)} onBlur={() => void save()} className={inputCls}>
        <option value="">本地占位（不调用服务商，不扣点）</option>
        {providers.map((item) => (
          <option key={item.id} value={item.provider}>
            {item.name}
          </option>
        ))}
      </select>
      <div className="grid grid-cols-3 gap-1">
        <select value={ratio} onChange={(event) => setRatio(event.target.value)} onBlur={() => void save()} className={inputCls}>
          {VIDEO_ASPECT_RATIOS.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
        <select value={duration} onChange={(event) => setDuration(Number(event.target.value))} onBlur={() => void save()} className={inputCls}>
          {[5, 10, 15, 20, 30].map((value) => (
            <option key={value} value={value}>
              {value} 秒
            </option>
          ))}
        </select>
        <select value={resolution} onChange={(event) => setResolution(event.target.value)} onBlur={() => void save()} className={inputCls}>
          <option value="480p">480P</option>
          <option value="720p">720P</option>
          <option value="1080p">1080P</option>
        </select>
      </div>
      {references.length ? (
        <div>
          <p className="text-[10px] text-ink-dim">
            参考图 {references.length} 张{all.length > 4 ? `（已连接 ${all.length} 张，仅用前 4 张）` : ""}
          </p>
          <div className="mt-0.5 grid grid-cols-4 gap-1">
            {references.map((url, index) => (
              <a key={`${url}-ref-${index}`} href={assetUrl(url)} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={assetUrl(url)} alt={`参考图 ${index + 1}`} className="h-[40px] w-full rounded-[4px] border border-hairline object-cover" />
              </a>
            ))}
          </div>
        </div>
      ) : null}
      {videos[0] ? (
        <div className="space-y-1">
          <video src={assetUrl(videos[0])} controls className="h-[110px] w-full rounded-[5px] bg-black object-contain" />
          <div className="flex gap-1">
            <a
              href={assetUrl(videos[0])}
              target="_blank"
              rel="noreferrer"
              className="h-6 flex-1 rounded-[5px] border border-hairline text-center text-[10px] leading-6 text-ink-muted hover:border-brand hover:text-brand"
            >
              打开原视频
            </a>
            <DownloadLink
              url={videos[0]}
              name="video.mp4"
              className="h-6 flex-1 rounded-[5px] bg-brand-soft text-center text-[10px] leading-6 text-brand"
            >
              下载视频
            </DownloadLink>
          </div>
        </div>
      ) : null}
      <StatusLine node={node} />
    </div>
  );
}

function TextDownload({ text }: { text: string }) {
  return (
    <button
      type="button"
      onClick={() => {
        const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
        const objectUrl = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = objectUrl;
        anchor.download = "text.txt";
        anchor.click();
        URL.revokeObjectURL(objectUrl);
      }}
      className="h-6 rounded-[5px] bg-brand-soft px-2 text-[10px] leading-6 text-brand"
    >
      下载 TXT
    </button>
  );
}

function OutputPreview({ node, upstream }: { node: ImageProjectNode; upstream: WorkflowValue }) {
  const text = upstream.text || outputText(node);
  const images = upstream.images?.length ? upstream.images : outputImages(node);
  const videos = upstream.videos?.length ? upstream.videos : outputVideos(node);

  if (node.type === "text_preview") {
    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[10px] text-ink-dim">
          <span>{text ? `${text.length} 字` : "等待上游文本"}</span>
          <div className="flex gap-1">
            <CopyButton text={text} />
            {text ? <TextDownload text={text} /> : null}
          </div>
        </div>
        <pre className="max-h-[160px] overflow-auto whitespace-pre-wrap rounded-[6px] bg-surface-muted p-2 text-[10px] leading-4 text-ink-muted">
          {text || "连接文本节点后显示结果"}
        </pre>
        <StatusLine node={node} />
      </div>
    );
  }

  if (node.type === "image_preview" || node.type === "image_download") {
    const url = images[0];
    return (
      <div className="space-y-1.5">
        {url ? (
          <a href={assetUrl(url)} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-[5px] border border-hairline">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={assetUrl(url)} alt="预览" className="h-[110px] w-full object-contain" />
          </a>
        ) : (
          <p className="text-[10px] text-ink-dim">连接图片节点后显示结果</p>
        )}
        {images.length > 1 ? (
          <p className="text-[10px] text-ink-dim">已连接 {images.length} 张，当前展示第 1 张。</p>
        ) : null}
        {node.type === "image_download" && url ? (
          <div className="flex gap-1">
            <a
              href={assetUrl(url)}
              target="_blank"
              rel="noreferrer"
              className="h-7 flex-1 rounded-[6px] border border-hairline text-center text-[11px] leading-7 text-ink-muted hover:border-brand hover:text-brand"
            >
              打开原图
            </a>
            <DownloadLink
              url={url}
              name="image.png"
              className="h-7 flex-1 rounded-[6px] bg-brand-soft text-center text-[11px] font-medium leading-7 text-brand"
            >
              下载图片
            </DownloadLink>
          </div>
        ) : null}
        <StatusLine node={node} />
      </div>
    );
  }

  if (node.type === "images_preview" || node.type === "images_download") {
    return (
      <div className="space-y-1.5">
        {images.length ? (
          <>
            <p className="text-[10px] text-ink-dim">共 {images.length} 张</p>
            <div className="grid grid-cols-2 gap-1.5">
              {images.map((url, index) => (
                <a key={`${url}-${index}`} href={assetUrl(url)} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-[5px] border border-hairline">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={assetUrl(url)} alt={`结果 ${index + 1}`} className="h-[72px] w-full object-cover" />
                </a>
              ))}
            </div>
          </>
        ) : (
          <p className="text-[10px] text-ink-dim">连接多图节点后显示结果</p>
        )}
        {node.type === "images_download" && images.length ? (
          <div className="flex flex-wrap gap-1">
            {images.map((url, index) => (
              <DownloadLink
                key={`${url}-dl-${index}`}
                url={url}
                name={`image-${index + 1}.png`}
                className="h-6 rounded-[5px] bg-brand-soft px-2 text-[10px] leading-6 text-brand"
              >
                下载 {index + 1}
              </DownloadLink>
            ))}
          </div>
        ) : null}
        <StatusLine node={node} />
      </div>
    );
  }

  if (node.type === "video_preview" || node.type === "video_download") {
    const url = videos[0];
    return (
      <div className="space-y-1.5">
        {url ? (
          <video src={assetUrl(url)} controls className="h-[120px] w-full rounded-[5px] bg-black object-contain" />
        ) : (
          <p className="text-[10px] text-ink-dim">连接视频节点后播放结果</p>
        )}
        {videos.length > 1 ? (
          <p className="text-[10px] text-ink-dim">已连接 {videos.length} 个视频，当前展示第 1 个。</p>
        ) : null}
        {url ? (
          <div className="flex gap-1">
            <a
              href={assetUrl(url)}
              target="_blank"
              rel="noreferrer"
              className="h-7 flex-1 rounded-[6px] border border-hairline text-center text-[11px] leading-7 text-ink-muted hover:border-brand hover:text-brand"
            >
              打开原视频
            </a>
            {node.type === "video_download" ? (
              <DownloadLink
                url={url}
                name="video.mp4"
                className="h-7 flex-1 rounded-[6px] bg-brand-soft text-center text-[11px] font-medium leading-7 text-brand"
              >
                下载视频
              </DownloadLink>
            ) : null}
          </div>
        ) : null}
        <StatusLine node={node} />
      </div>
    );
  }

  return null;
}

function LegacyBody({ node, onPatch }: { node: ImageProjectNode; onPatch: (patch: NodePatch) => void }) {
  if (node.type === "image" || node.type === "generation") {
    const images = outputImages(node);
    const videos = outputVideos(node);
    return (
      <div className="space-y-1.5">
        {node.type === "generation" ? <p className="text-[10px] text-ink-dim">{runStateOf(node).label}</p> : null}
        {images.map((url, index) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={`${url}-${index}`} src={assetUrl(url)} alt={`结果 ${index + 1}`} className="w-full rounded-[5px] object-contain" />
        ))}
        {videos.map((url) => (
          <video key={url} src={assetUrl(url)} controls className="w-full rounded-[5px] bg-black" />
        ))}
        {!images.length && !videos.length ? <p className="text-[10px] text-ink-dim">暂无素材</p> : null}
      </div>
    );
  }
  if (node.type === "analysis") {
    return (
      <pre className="max-h-[180px] overflow-auto whitespace-pre-wrap text-[10px] leading-4 text-ink-muted">
        {node.content || "暂无分析内容"}
      </pre>
    );
  }
  return <TextBody node={node} onPatch={onPatch} />;
}

export function NodeBody({
  node,
  upstream,
  onPatch,
}: {
  node: ImageProjectNode;
  upstream: WorkflowValue;
  onPatch: (patch: NodePatch) => void;
}) {
  switch (node.type) {
    case "upload_image":
    case "upload_images":
    case "upload_video":
      return <UploadBody node={node} onPatch={onPatch} />;
    case "prompt":
      return <PromptBody node={node} onPatch={onPatch} />;
    case "text":
    case "analysis":
      return <LegacyBody node={node} onPatch={onPatch} />;
    case "llm_text":
      return <LlmBody node={node} onPatch={onPatch} />;
    case "text_join":
      return <JoinBody node={node} upstream={upstream} onPatch={onPatch} />;
    case "field_extract":
      return <ExtractBody node={node} upstream={upstream} onPatch={onPatch} />;
    case "condition":
      return <ConditionBody node={node} upstream={upstream} onPatch={onPatch} />;
    case "image_crop":
      return <CropBody node={node} upstream={upstream} onPatch={onPatch} />;
    case "format_convert":
      return <FormatBody node={node} onPatch={onPatch} />;
    case "size_adjust":
      return <ResizeBody node={node} upstream={upstream} onPatch={onPatch} />;
    case "loop":
      return <LoopBody node={node} upstream={upstream} onPatch={onPatch} />;
    case "image_understand":
      return <UnderstandBody node={node} upstream={upstream} onPatch={onPatch} />;
    case "image_generate":
      return <ImageGenerateBody node={node} upstream={upstream} onPatch={onPatch} />;
    case "video_generate":
      return <VideoGenerateBody node={node} upstream={upstream} onPatch={onPatch} />;
    case "text_preview":
    case "image_preview":
    case "image_download":
    case "images_preview":
    case "images_download":
    case "video_preview":
    case "video_download":
      return <OutputPreview node={node} upstream={upstream} />;
    case "image":
    case "generation":
      return <LegacyBody node={node} onPatch={onPatch} />;
    default:
      return <pre className="whitespace-pre-wrap text-[10px] text-ink-muted">{node.content}</pre>;
  }
}
