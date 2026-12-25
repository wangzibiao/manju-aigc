"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/api";
import {
  fetchItemSwap,
  itemSwapAction,
  planItemSwap as planItemSwapApi,
  type ProductAsset,
} from "@/lib/api/products";
import {
  ITEM_SWAP_MAX_CANDIDATES,
  ITEM_SWAP_MODES,
  ITEM_SWAP_STEP_LABELS,
  type ItemSwapMode,
  type ItemSwapRun,
} from "@/lib/product-item-swap";
import { cn } from "@/lib/utils";

const inputClass =
  "h-9 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink outline-none placeholder:text-ink-dim focus:border-brand";

const STEP_TONE: Record<string, string> = {
  pending: "bg-surface-sunken text-ink-muted",
  running: "bg-warning-soft text-warning",
  succeeded: "bg-success-soft text-success",
  skipped: "bg-surface-sunken text-ink-dim",
  failed: "bg-danger-soft text-danger",
};

const CANDIDATE_TONE: Record<string, string> = {
  running: "bg-warning-soft text-warning",
  succeeded: "bg-success-soft text-success",
  failed: "bg-danger-soft text-danger",
};

type Props = {
  productId: number;
  assets: ProductAsset[];
  onChanged: () => void;
};

export function ItemSwapPanel({ productId, assets, onChanged }: Props) {
  const { toast } = useToast();
  const images = useMemo(
    () => assets.filter((asset) => asset.role !== "video" && asset.url),
    [assets],
  );
  const [run, setRun] = useState<ItemSwapRun | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<{
    mode: ItemSwapMode;
    item_url: string;
    scene_url: string;
    count: number;
    note: string;
  }>({ mode: "item", item_url: "", scene_url: "", count: 2, note: "" });

  const onChangeRef = useRef(onChanged);
  useEffect(() => {
    onChangeRef.current = onChanged;
  }, [onChanged]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setRun(null);
    fetchItemSwap(productId)
      .then((data) => {
        if (cancelled) return;
        setRun(data.run);
        if (data.run) {
          setForm((current) => ({
            ...current,
            mode: data.run!.mode,
            item_url: data.run!.item_url,
            scene_url: data.run!.scene_url,
          }));
        }
      })
      .catch(() => {
        if (!cancelled) setRun(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [productId]);

  useEffect(() => {
    if (!images.length) return;
    setForm((current) => ({
      ...current,
      item_url: current.item_url || images[0]?.url || "",
      scene_url: current.scene_url || images[1]?.url || images[0]?.url || "",
    }));
  }, [images]);

  const generating = Boolean(run?.candidates.some((item) => item.state === "running"));
  const runId = run?.run_id ?? 0;

  useEffect(() => {
    if (!generating || !runId) return;
    const timer = window.setInterval(() => {
      fetchItemSwap(productId, runId)
        .then((data) => {
          if (!data.run) return;
          setRun(data.run);
          if (!data.run.candidates.some((item) => item.state === "running")) {
            onChangeRef.current();
          }
        })
        .catch(() => undefined);
    }, 6_000);
    return () => window.clearInterval(timer);
  }, [generating, runId, productId]);

  const modeHint = ITEM_SWAP_MODES.find((item) => item.value === form.mode)?.hint ?? "";

  async function handlePlan() {
    if (!form.item_url || !form.scene_url) {
      toast({ tone: "warning", title: "请先选择商品图与场景图" });
      return;
    }
    setBusy("plan");
    try {
      const data = await planItemSwapApi(productId, {
        mode: form.mode,
        item_url: form.item_url,
        scene_url: form.scene_url,
        note: form.note,
      });
      setRun(data.run);
      setShowForm(false);
      toast({
        tone: "success",
        title: "替换方案已规划",
        description: `单张 ${data.points} 点 · ${data.run.region?.source === "vision" ? "已识别商品/场景区域" : "未启用视觉识别，按提示词重绘"}。`,
      });
      onChanged();
    } catch (cause) {
      toast({ tone: "error", title: "规划失败", description: errorMessage(cause) });
    } finally {
      setBusy("");
    }
  }

  async function handleGenerate() {
    if (!run) return;
    setBusy("generate");
    try {
      const data = await itemSwapAction(productId, {
        run_id: run.run_id,
        action: "generate",
        count: form.count,
      });
      setRun(data.run);
      toast({
        tone: "info",
        title: "已提交替换候选",
        description: `${form.count} 张候选生成中，完成后自动刷新并可挑选。`,
      });
      onChanged();
    } catch (cause) {
      toast({ tone: "error", title: "提交失败", description: errorMessage(cause) });
    } finally {
      setBusy("");
    }
  }

  async function handleRefresh() {
    if (!run) return;
    setBusy("refresh");
    try {
      const data = await itemSwapAction(productId, { run_id: run.run_id, action: "refresh" });
      setRun(data.run);
    } catch (cause) {
      toast({ tone: "error", title: "刷新失败", description: errorMessage(cause) });
    } finally {
      setBusy("");
    }
  }

  async function handleSelect(taskId: number) {
    if (!run) return;
    setBusy(`select:${taskId}`);
    try {
      const data = await itemSwapAction(productId, {
        run_id: run.run_id,
        action: "select",
        task_id: taskId,
      });
      setRun(data.run);
      toast({ tone: "success", title: "已选用该候选" });
      onChanged();
    } catch (cause) {
      toast({ tone: "error", title: "选用失败", description: errorMessage(cause) });
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="rounded-[10px] border border-hairline">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-3 py-2">
        <div>
          <p className="text-[13px] font-medium text-ink-strong">商品 / 场景替换（R5）</p>
          <p className="mt-0.5 text-[11px] text-ink-dim">
            识别规划 → 区域蒙版 → 替换 / 背景生成 → 光影融合对比，复用同款商品图。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {run ? (
            <span className="text-[11px] text-ink-dim">
              {ITEM_SWAP_MODES.find((item) => item.value === run.mode)?.label} · 单张{" "}
              {run.points_per_image} 点
            </span>
          ) : null}
          <Button
            type="button"
            variant={run ? "outline" : "brand"}
            size="sm"
            disabled={busy === "plan"}
            onClick={() => setShowForm((value) => !value)}
          >
            {run ? "重新规划" : "新建替换方案"}
          </Button>
        </div>
      </div>

      {showForm || (!run && !loading) ? (
        <div className="grid gap-2 border-b border-hairline bg-surface-muted/60 px-3 py-3 sm:grid-cols-2">
          <label className="block">
            <span className="text-[11px] text-ink-muted">模式</span>
            <select
              value={form.mode}
              onChange={(event) =>
                setForm((current) => ({ ...current, mode: event.target.value as ItemSwapMode }))
              }
              className={cn(inputClass, "mt-1")}
            >
              {ITEM_SWAP_MODES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-[11px] text-ink-muted">候选数量</span>
            <select
              value={form.count}
              onChange={(event) => setForm((current) => ({ ...current, count: Number(event.target.value) }))}
              className={cn(inputClass, "mt-1")}
            >
              {[1, 2, 3, ITEM_SWAP_MAX_CANDIDATES].map((count) => (
                <option key={count} value={count}>
                  {count} 张
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-[11px] text-ink-muted">商品 / 参考图</span>
            <select
              value={form.item_url}
              onChange={(event) => setForm((current) => ({ ...current, item_url: event.target.value }))}
              className={cn(inputClass, "mt-1")}
            >
              {images.length ? null : <option value="">暂无图片</option>}
              {images.map((asset, index) => (
                <option key={asset.id} value={asset.url}>
                  {index + 1}. {asset.role} · {asset.name || asset.url.slice(-24)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-[11px] text-ink-muted">场景 / 底图</span>
            <select
              value={form.scene_url}
              onChange={(event) => setForm((current) => ({ ...current, scene_url: event.target.value }))}
              className={cn(inputClass, "mt-1")}
            >
              {images.length ? null : <option value="">暂无图片</option>}
              {images.map((asset, index) => (
                <option key={asset.id} value={asset.url}>
                  {index + 1}. {asset.role} · {asset.name || asset.url.slice(-24)}
                </option>
              ))}
            </select>
          </label>
          <label className="block sm:col-span-2">
            <span className="text-[11px] text-ink-muted">补充要求（可选）</span>
            <textarea
              value={form.note}
              onChange={(event) => setForm((current) => ({ ...current, note: event.target.value }))}
              rows={2}
              className="mt-1 w-full rounded-[8px] border border-hairline bg-surface px-3 py-2 text-[13px] text-ink outline-none focus:border-brand"
              placeholder="例如：保留 logo 与包装文字，光线从左前方打入，阴影落地"
            />
          </label>
          <div className="flex items-center justify-between gap-2 sm:col-span-2">
            <p className="text-[11px] text-ink-dim">{modeHint} 当前模型不支持像素级蒙版输入，蒙版仅用于规划预览。</p>
            <Button
              type="button"
              variant="brand"
              size="sm"
              disabled={busy === "plan"}
              onClick={() => void handlePlan()}
            >
              {busy === "plan" ? "规划中…" : "生成方案"}
            </Button>
          </div>
        </div>
      ) : null}

      {loading ? (
        <p className="px-3 py-6 text-center text-[12px] text-ink-dim">加载替换方案…</p>
      ) : !run ? (
        <p className="px-3 py-6 text-center text-[12px] text-ink-dim">
          还没有替换方案。选择商品参考图与场景图后先生成方案。
        </p>
      ) : (
        <div className="space-y-3 px-3 py-3">
          <div className="flex flex-wrap gap-1.5">
            {run.steps.map((step) => (
              <span
                key={step.key}
                title={step.note}
                className={cn("rounded-full px-2 py-0.5 text-[10px]", STEP_TONE[step.status])}
              >
                {ITEM_SWAP_STEP_LABELS[step.key]}
                {step.status === "succeeded" ? " ✓" : step.status === "running" ? " …" : ""}
              </span>
            ))}
          </div>

          <div className="grid gap-2 sm:grid-cols-3">
            <div className="rounded-[8px] border border-hairline p-1.5">
              <p className="mb-1 text-[10px] text-ink-dim">商品 / 参考图</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={run.item_url} alt="商品参考" className="w-full rounded-[6px] object-cover" style={{ aspectRatio: "3 / 4" }} />
            </div>
            <div className="rounded-[8px] border border-hairline p-1.5">
              <p className="mb-1 text-[10px] text-ink-dim">场景 / 底图</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={run.scene_url} alt="场景底图" className="w-full rounded-[6px] object-cover" style={{ aspectRatio: "3 / 4" }} />
            </div>
            <div className="rounded-[8px] border border-hairline p-1.5">
              <p className="mb-1 text-[10px] text-ink-dim">
                区域蒙版{run.region?.note ? ` · ${run.region.note}` : ""}
              </p>
              {run.mask_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={run.mask_url} alt="区域蒙版预览" className="w-full rounded-[6px] object-cover" style={{ aspectRatio: "3 / 4" }} />
              ) : (
                <div className="grid w-full place-items-center rounded-[6px] bg-surface-muted text-[11px] text-ink-dim" style={{ aspectRatio: "3 / 4" }}>
                  {run.region?.source === "skipped" ? "未启用视觉识别" : "没有可用蒙版"}
                </div>
              )}
            </div>
          </div>

          <details className="text-[11px] text-ink-muted">
            <summary className="cursor-pointer select-none">查看提示词</summary>
            <p className="mt-1 whitespace-pre-wrap rounded-[6px] bg-surface-muted p-2 leading-5">{run.prompt}</p>
          </details>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="brand"
              size="sm"
              disabled={Boolean(busy) || generating}
              onClick={() => void handleGenerate()}
            >
              {generating ? "生成中…" : `生成 ${form.count} 张候选`}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={Boolean(busy)}
              onClick={() => void handleRefresh()}
            >
              {busy === "refresh" ? "刷新中…" : "刷新状态"}
            </Button>
            <span className="text-[11px] text-ink-dim">
              {run.candidates.length
                ? `已提交 ${run.candidates.length} 张 · 成功 ${run.candidates.filter((item) => item.state === "succeeded").length}`
                : "尚未生成候选"}
            </span>
          </div>

          {run.sheet_url ? (
            <div className="rounded-[8px] border border-hairline p-2">
              <div className="mb-1 flex items-center justify-between gap-2">
                <p className="text-[12px] font-medium text-ink-strong">候选拼版（检查边缘与光影）</p>
                <a
                  href={run.sheet_url}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-full border border-hairline px-2 py-0.5 text-[10px] text-brand-strong hover:bg-brand-soft"
                >
                  下载拼版
                </a>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={run.sheet_url} alt="候选拼版" className="w-full rounded-[6px]" />
            </div>
          ) : null}

          {run.candidates.length ? (
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {run.candidates.map((candidate) => {
                const selected = run.selected_task_id === candidate.task_id;
                return (
                  <div
                    key={candidate.task_id}
                    className={cn(
                      "overflow-hidden rounded-[8px] border bg-surface-muted",
                      selected ? "border-brand ring-1 ring-brand" : "border-hairline",
                    )}
                  >
                    <div className="relative" style={{ aspectRatio: "3 / 4" }}>
                      {candidate.url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={candidate.url} alt={`候选 ${candidate.task_id}`} className="h-full w-full object-cover" />
                      ) : (
                        <div className="grid h-full w-full place-items-center text-[11px] text-ink-dim">
                          {candidate.state === "running" ? "生成中…" : "无图"}
                        </div>
                      )}
                      <span
                        className={cn(
                          "absolute left-1.5 top-1.5 rounded-full px-1.5 py-0.5 text-[10px]",
                          CANDIDATE_TONE[candidate.state] ?? "bg-surface-sunken text-ink-muted",
                        )}
                      >
                        #{candidate.task_id}
                      </span>
                      {selected ? (
                        <span className="absolute right-1.5 top-1.5 rounded-full bg-brand px-1.5 py-0.5 text-[10px] text-white">
                          已选用
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-center justify-between gap-1.5 p-1.5">
                      <a
                        href={candidate.url || undefined}
                        target="_blank"
                        rel="noreferrer"
                        className={cn(
                          "text-[10px]",
                          candidate.url ? "text-brand-strong hover:underline" : "text-ink-dim pointer-events-none",
                        )}
                      >
                        查看原图
                      </a>
                      <Button
                        type="button"
                        variant={selected ? "outline" : "brand"}
                        size="sm"
                        disabled={Boolean(busy) || !candidate.url || candidate.state !== "succeeded"}
                        onClick={() => void handleSelect(candidate.task_id)}
                      >
                        {selected ? "已选" : busy === `select:${candidate.task_id}` ? "选用中…" : "选用"}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
