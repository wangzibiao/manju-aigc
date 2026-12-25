"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { assetUrl, errorMessage, type GenerationRecord } from "@/lib/api";
import { createSubmission, type SubmissionResult } from "@/lib/api/shares";

const CATEGORIES = ["漫剧带货", "电商图", "角色设定", "其他"];

function submissionAssets(record: GenerationRecord) {
  return record.assets
    .map((item) => ({ url: assetUrl(item.url), type: item.mime?.startsWith("video") ? "video" : "image" }))
    .filter((item) => item.url);
}

function SubmitDialogContent({ record, onClose }: { record: GenerationRecord; onClose: () => void }) {
  const [title, setTitle] = useState(() => record.prompt.slice(0, 40) || "我的 AI 作品");
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<SubmissionResult | null>(null);

  async function submit() {
    const assets = submissionAssets(record);
    if (!assets.length) {
      setError("作品暂无可投稿的素材，请等待生成完成。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const submission = await createSubmission({
        generationId: record.id,
        title: title.trim() || "我的 AI 作品",
        description: description.trim(),
        category,
        prompt: record.prompt,
        type: record.type,
        coverUrl: assets[0].url,
        assets,
      });
      setResult(submission);
    } catch (submitError) {
      setError(errorMessage(submitError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#0f172a]/50 px-4 backdrop-blur-[3px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="投稿案例"
        className="relative max-h-[92vh] w-full max-w-[520px] overflow-y-auto rounded-[18px] bg-surface p-6 shadow-[0_30px_90px_rgba(15,23,42,0.3)]"
      >
        <button
          type="button"
          aria-label="关闭"
          onClick={onClose}
          className="absolute right-4 top-4 grid h-8 w-8 place-items-center rounded-full text-ink-muted transition hover:bg-surface-muted"
        >
          ✕
        </button>
        <h2 className="text-[18px] font-semibold text-ink-strong">投稿案例</h2>
        <p className="mt-1 text-[12px] leading-5 text-ink-muted">
          投稿后进入人工审核，审核通过后有机会展示在案例中心，并带来更多曝光。
        </p>

        {result ? (
          <div className="mt-5 space-y-4">
            <div className="rounded-[10px] border border-success/30 bg-success-soft/50 px-3 py-3 text-[12px] leading-5 text-success">
              投稿已提交（编号 #{result.id}），当前状态：等待人工审核。审核结果可在后续通知中查看。
            </div>
            <div className="flex justify-end">
              <Button type="button" variant="brand" size="md" onClick={onClose}>
                完成
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-5 space-y-3">
            <label className="block text-[12px] text-ink-muted">
              作品标题
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={40}
                placeholder="给作品起个标题"
                className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
              />
            </label>
            <label className="block text-[12px] text-ink-muted">
              投稿分类
              <select
                value={category}
                onChange={(event) => setCategory(event.target.value)}
                className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
              >
                {CATEGORIES.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-[12px] text-ink-muted">
              作品描述
              <textarea
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                rows={3}
                maxLength={200}
                placeholder="选填，介绍创作思路、卖点或使用场景"
                className="mt-1 w-full rounded-[8px] border border-hairline bg-surface px-3 py-2 text-[13px] text-ink-strong outline-none focus:border-brand"
              />
            </label>
            {error ? <p className="text-[12px] text-danger">{error}</p> : null}
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <Button type="button" variant="outline" size="md" disabled={busy} onClick={onClose}>
                取消
              </Button>
              <Button type="button" variant="brand" size="md" disabled={busy} onClick={() => void submit()}>
                {busy ? "提交中…" : "提交投稿"}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function SubmitWorkDialog({
  open,
  record,
  onClose,
}: {
  open: boolean;
  record: GenerationRecord;
  onClose: () => void;
}) {
  if (!open) return null;
  return <SubmitDialogContent record={record} onClose={onClose} />;
}
