"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { assetUrl, errorMessage, type GenerationRecord } from "@/lib/api";
import { createWorkShare, type WorkShareResult } from "@/lib/api/shares";

function shareAssets(record: GenerationRecord) {
  return record.assets
    .map((item) => ({ url: assetUrl(item.url), type: item.mime?.startsWith("video") ? "video" : "image" }))
    .filter((item) => item.url);
}

function ShareDialogContent({ record, onClose }: { record: GenerationRecord; onClose: () => void }) {
  const { toast } = useToast();
  const [origin] = useState(() => (typeof window === "undefined" ? "" : window.location.origin));
  const [title, setTitle] = useState(() => record.prompt.slice(0, 40) || "我的 AI 作品");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<WorkShareResult | null>(null);

  const link = result && origin ? `${origin}${result.url}` : result?.url ?? "";

  async function submit() {
    const assets = shareAssets(record);
    if (!assets.length) {
      setError("作品暂无可分享的素材，请等待生成完成。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const share = await createWorkShare({
        generationId: record.id,
        title: title.trim() || "我的 AI 作品",
        description: description.trim(),
        prompt: record.prompt,
        type: record.type,
        coverUrl: assets[0].url,
        assets,
      });
      setResult(share);
    } catch (shareError) {
      setError(errorMessage(shareError));
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      toast({ tone: "success", title: "分享链接已复制" });
    } catch {
      toast({ tone: "error", title: "复制失败", description: "浏览器未授权剪贴板，请手动选择复制。" });
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#0f172a]/50 px-4 backdrop-blur-[3px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="分享作品"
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
        <h2 className="text-[18px] font-semibold text-ink-strong">分享作品</h2>
        <p className="mt-1 text-[12px] leading-5 text-ink-muted">
          生成免登录分享链接，好友可直接查看作品；链接随机生成，不会出现在公开列表中。
        </p>

        {result ? (
          <div className="mt-5 space-y-3">
            <div className="rounded-[10px] border border-success/30 bg-success-soft/50 px-3 py-2.5 text-[12px] text-success">
              分享链接已生成，可直接复制发送给好友。
            </div>
            <label className="block text-[12px] text-ink-muted">
              分享链接
              <input
                readOnly
                value={link}
                className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface-muted px-3 font-mono text-[12px] text-ink-strong outline-none"
              />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="brand" size="md" onClick={() => void copyLink()}>
                复制链接
              </Button>
              <a
                href={link}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-9 items-center rounded-lg border border-hairline px-4 text-[13px] text-ink-muted transition hover:border-brand/40 hover:text-brand-strong"
              >
                打开分享页
              </a>
              <Button type="button" variant="ghost" size="md" onClick={onClose}>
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
              作品描述
              <textarea
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                rows={3}
                maxLength={200}
                placeholder="选填，介绍创作思路或使用场景"
                className="mt-1 w-full rounded-[8px] border border-hairline bg-surface px-3 py-2 text-[13px] text-ink-strong outline-none focus:border-brand"
              />
            </label>
            {error ? <p className="text-[12px] text-danger">{error}</p> : null}
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <Button type="button" variant="outline" size="md" disabled={busy} onClick={onClose}>
                取消
              </Button>
              <Button type="button" variant="brand" size="md" disabled={busy} onClick={() => void submit()}>
                {busy ? "生成中…" : "生成分享链接"}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function ShareWorkDialog({
  open,
  record,
  onClose,
}: {
  open: boolean;
  record: GenerationRecord;
  onClose: () => void;
}) {
  if (!open) return null;
  return <ShareDialogContent record={record} onClose={onClose} />;
}
