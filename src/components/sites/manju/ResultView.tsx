"use client";

import { useState } from "react";
import type { ReverseAnalysis } from "@/lib/api";

function analysisValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === "object" ? JSON.stringify(item, null, 2) : String(item)))
      .join("\n");
  }
  return JSON.stringify(value, null, 2);
}

const hiddenKeys = new Set(["raw", "raw_result", "media_ingest"]);

export function ResultView({
  prompt,
  negativePrompt,
  analysis,
  compact = false,
  promptLabel = "生成结果",
}: {
  prompt: string;
  negativePrompt?: string;
  analysis?: ReverseAnalysis;
  compact?: boolean;
  promptLabel?: string;
}) {
  const [copied, setCopied] = useState<string>("");

  async function copy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      window.setTimeout(() => setCopied(""), 1500);
    } catch {
      setCopied("");
    }
  }

  const entries = analysis
    ? Object.entries(analysis).filter(([key, value]) => !hiddenKeys.has(key) && analysisValue(value).trim() !== "")
    : [];

  return (
    <div className="space-y-3">
      {prompt ? (
        <div className="rounded-[10px] border border-[#e8edf4] bg-[#fbfcfe] p-4">
          <div className="flex items-center justify-between gap-3">
            <h4 className="text-[13px] font-semibold text-[#0f172a]">{promptLabel}</h4>
            <button
              type="button"
              onClick={() => void copy(prompt, "prompt")}
              className="rounded-[6px] border border-[#dfe5ef] bg-white px-2.5 py-1 text-[11px] text-[#475467]"
            >
              {copied === "prompt" ? "已复制" : "复制"}
            </button>
          </div>
          <pre className="mt-2 max-h-[320px] overflow-auto whitespace-pre-wrap break-words text-[12px] leading-6 text-[#475467]">
            {prompt}
          </pre>
        </div>
      ) : null}

      {negativePrompt ? (
        <div className="rounded-[10px] border border-[#e8edf4] bg-[#fbfcfe] p-4">
          <div className="flex items-center justify-between gap-3">
            <h4 className="text-[13px] font-semibold text-[#0f172a]">负向提示词</h4>
            <button
              type="button"
              onClick={() => void copy(negativePrompt, "negative")}
              className="rounded-[6px] border border-[#dfe5ef] bg-white px-2.5 py-1 text-[11px] text-[#475467]"
            >
              {copied === "negative" ? "已复制" : "复制"}
            </button>
          </div>
          <p className="mt-2 text-[12px] leading-6 text-[#667085]">{negativePrompt}</p>
        </div>
      ) : null}

      {entries.length ? (
        <div className={`rounded-[10px] border border-[#e8edf4] bg-white p-4 ${compact ? "" : "md:p-5"}`}>
          <h4 className="text-[13px] font-semibold text-[#0f172a]">结构化解析</h4>
          <dl className="mt-3 space-y-3">
            {entries.map(([key, value]) => (
              <div key={key}>
                <dt className="text-[11px] font-medium uppercase tracking-wide text-[#98a2b3]">{key}</dt>
                <dd className="mt-1 whitespace-pre-wrap break-words text-[12px] leading-6 text-[#475467]">
                  {analysisValue(value)}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}
    </div>
  );
}
