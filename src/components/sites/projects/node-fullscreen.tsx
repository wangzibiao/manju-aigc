"use client";

import { Download, ExternalLink, X } from "lucide-react";

import { assetUrl, errorMessage, getToken, type ImageProjectNode } from "@/lib/api";
import { workflowNodeLabel } from "@/lib/workflow";
import { nodeValue, runStateOf } from "@/components/sites/projects/node-body";

function safeName(url: string, fallback: string): string {
  try {
    const name = decodeURIComponent(new URL(url, "https://local.invalid").pathname.split("/").pop() || "");
    return name.includes(".") ? name : fallback;
  } catch {
    return fallback;
  }
}

export function NodeFullscreen({
  node,
  onClose,
}: {
  node: ImageProjectNode;
  onClose: () => void;
}) {
  const value = nodeValue(node);
  const images = value.images ?? [];
  const videos = value.videos ?? [];
  const text = value.text ?? "";
  const state = runStateOf(node);
  const error = typeof node.meta.error === "string" ? node.meta.error : "";

  async function download(url: string, name: string) {
    try {
      const token = getToken();
      const response = await fetch(
        `/api/front/media/download?url=${encodeURIComponent(url)}&name=${encodeURIComponent(name)}`,
        { headers: token ? { "X-User-Token": token } : {}, cache: "no-store" },
      );
      if (!response.ok) throw new Error("下载失败");
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = name;
      anchor.click();
      URL.revokeObjectURL(objectUrl);
    } catch (cause) {
      window.alert(errorMessage(cause));
    }
  }

  return (
    <div className="fixed inset-0 z-[90] flex flex-col bg-[#0b1220]/90 backdrop-blur-sm">
      <div className="flex h-14 shrink-0 items-center gap-3 border-b border-white/10 px-4 text-white">
        <span className="grid h-7 w-7 place-items-center rounded-[7px] bg-white/10 text-[11px] font-semibold">
          {workflowNodeLabel(node.type).slice(0, 1)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-semibold">{node.title || workflowNodeLabel(node.type)}</p>
          <p className="truncate text-[10px] text-white/50">
            #{node.id} · {workflowNodeLabel(node.type)} · {state.label}
            {error ? ` · ${error}` : ""}
          </p>
        </div>
        {images[0] ? (
          <button
            type="button"
            onClick={() => void download(images[0], safeName(images[0], "image.png"))}
            className="flex h-8 items-center gap-1 rounded-[7px] bg-white/10 px-2.5 text-[11px] text-white hover:bg-white/20"
          >
            <Download size={12} /> 下载
          </button>
        ) : null}
        <button
          type="button"
          onClick={onClose}
          className="grid h-8 w-8 place-items-center rounded-[7px] text-white/70 hover:bg-white/10 hover:text-white"
          title="关闭（Esc）"
        >
          <X size={17} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-4">
        <div className="mx-auto max-w-5xl space-y-4">
          {images.length ? (
            <div className={images.length > 1 ? "grid grid-cols-2 gap-3 md:grid-cols-3" : "grid gap-3"}>
              {images.map((url, index) => (
                <div key={`${url}-${index}`} className="group relative overflow-hidden rounded-[12px] bg-black/30">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={assetUrl(url)}
                    alt={`${node.title} ${index + 1}`}
                    className="max-h-[68vh] w-full object-contain"
                  />
                  <div className="absolute right-2 top-2 flex gap-1 opacity-0 transition group-hover:opacity-100">
                    <a
                      href={assetUrl(url)}
                      target="_blank"
                      rel="noreferrer"
                      className="grid h-7 w-7 place-items-center rounded-[6px] bg-black/60 text-white hover:bg-black/80"
                      title="打开原图"
                    >
                      <ExternalLink size={12} />
                    </a>
                    <button
                      type="button"
                      onClick={() => void download(url, safeName(url, `image-${index + 1}.png`))}
                      className="grid h-7 w-7 place-items-center rounded-[6px] bg-black/60 text-white hover:bg-black/80"
                      title="下载"
                    >
                      <Download size={12} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {videos.map((url, index) => (
            <div key={`${url}-${index}`} className="overflow-hidden rounded-[12px] bg-black">
              <video src={assetUrl(url)} controls className="mx-auto max-h-[70vh] w-full object-contain" />
            </div>
          ))}

          {text ? (
            <div className="rounded-[12px] border border-white/10 bg-white/[0.04] p-3">
              <p className="mb-1 text-[10px] uppercase tracking-wide text-white/40">
                {node.type === "prompt" || node.type === "upload_video" ? "提示词 / 内容" : "输出文本"}
              </p>
              <pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap text-[12px] leading-5 text-white/85">
                {text}
              </pre>
            </div>
          ) : null}

          {!images.length && !videos.length && !text ? (
            <div className="rounded-[12px] border border-dashed border-white/15 px-6 py-16 text-center text-[12px] text-white/45">
              这个节点还没有可预览的内容。
              <br />
              运行节点或连接上游素材后再试。
            </div>
          ) : null}

          {node.content && textual(node) && node.content !== text ? (
            <div className="rounded-[12px] border border-white/10 bg-white/[0.04] p-3">
              <p className="mb-1 text-[10px] uppercase tracking-wide text-white/40">节点提示词</p>
              <pre className="max-h-[40vh] overflow-auto whitespace-pre-wrap text-[11px] leading-5 text-white/65">
                {node.content}
              </pre>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function textual(node: ImageProjectNode): boolean {
  return [
    "prompt",
    "llm_text",
    "text_join",
    "image_understand",
    "image_generate",
    "video_generate",
    "condition",
    "field_extract",
    "text_preview",
    "text",
    "analysis",
  ].includes(node.type);
}
