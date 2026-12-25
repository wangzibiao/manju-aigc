"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/api";
import {
  fetchPersonSwap,
  personSwapAction,
  planPersonSwap as planPersonSwapApi,
  type ProductAsset,
} from "@/lib/api/products";
import {
  PERSON_SWAP_MAX_CANDIDATES,
  PERSON_SWAP_MODES,
  PERSON_SWAP_POSES,
  PERSON_SWAP_STEP_LABELS,
  type PersonSwapMode,
  type PersonSwapPose,
  type PersonSwapRun,
} from "@/lib/product-person-swap";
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

const POSE_LABEL = new Map(PERSON_SWAP_POSES.map((item) => [item.value, item.label]));

type Props = {
  productId: number;
  assets: ProductAsset[];
  onChanged: () => void;
};

export function PersonSwapPanel({ productId, assets, onChanged }: Props) {
  const { toast } = useToast();
  const images = useMemo(
    () => assets.filter((asset) => asset.role !== "video" && asset.url),
    [assets],
  );
  const [run, setRun] = useState<PersonSwapRun | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<{
    mode: PersonSwapMode;
    pose: PersonSwapPose;
    item_url: string;
    base_url: string;
    count: number;
    note: string;
  }>({ mode: "dress", pose: "keep", item_url: "", base_url: "", count: 2, note: "" });

  const onChangeRef = useRef(onChanged);
  useEffect(() => {
    onChangeRef.current = onChanged;
  }, [onChanged]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setRun(null);
    fetchPersonSwap(productId)
      .then((data) => {
        if (cancelled) return;
        setRun(data.run);
        if (data.run) {
          setForm((current) => ({
            ...current,
            mode: data.run!.mode,
            pose: data.run!.pose,
            item_url: data.run!.item_url,
            base_url: data.run!.base_url,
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
      base_url: current.base_url || images[1]?.url || images[0]?.url || "",
    }));
  }, [images]);

  const generating = Boolean(run?.candidates.some((item) => item.state === "running"));
  const runId = run?.run_id ?? 0;

  useEffect(() => {
    if (!generating || !runId) return;
    const timer = window.setInterval(() => {
      fetchPersonSwap(productId, runId)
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

  const modeHint = PERSON_SWAP_MODES.find((item) => item.value === form.mode)?.hint ?? "";

  async function handlePlan() {
    if (!form.item_url || !form.base_url) {
      toast({ tone: "warning", title: "请先选择商品图与底图" });
      return;
    }
    setBusy("plan");
    try {
      const data = await planPersonSwapApi(productId, {
        mode: form.mode,
        pose: form.pose,
        item_url: form.item_url,
        base_url: form.base_url,
        note: form.note,
      });
      setRun(data.run);
      setShowForm(false);
      toast({
        tone: "success",
        title: "换装方案已规划",
        description: `单张 ${data.points} 点 · ${data.run.region?.source === "vision" ? "已识别人物/服饰区域" : "未启用视觉识别，按提示词重绘"}。`,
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
      const data = await personSwapAction(productId, {
        run_id: run.run_id,
        action: "generate",
        count: form.count,
      });
      setRun(data.run);
      toast({
        tone: "info",
        title: "已提交换装候选",
        description: `${form.count} 个姿势任务生成中，完成后自动刷新并可挑选。`,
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
      const data = await personSwapAction(productId, { run_id: run.run_id, action: "refresh" });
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
      const data = await personSwapAction(productId, {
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
          <p className="text-[13px] font-medium text-ink-strong">人物换装（R4）</p>
          <p className="mt-0.5 text-[11px] text-ink-dim">
            分割规划 → 区域蒙版 → 重绘 / 换装 → 候选拼版 → 挑选，保留商品一致性。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {run ? (
            <span className="text-[11px] text-ink-dim">
              {PERSON_SWAP_MODES.find((item) => item.value === run.mode)?.label} · {POSE_LABEL.get(run.pose)} ·
              单张 {run.points_per_image} 点
            </span>
          ) : null}
          <Button
            type="button"
            variant={run ? "outline" : "brand"}
            size="sm"
            disabled={busy === "plan"}
            onClick={() => setShowForm((value) => !value)}
          >
            {run ? "重新规划" : "新建换装方案"}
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
                setForm((current) => ({ ...current, mode: event.target.value as PersonSwapMode }))
              }
              className={cn(inputClass, "mt-1")}
            >
              {PERSON_SWAP_MODES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-[11px] text-ink-muted">默认姿势</span>
            <select
              value={form.pose}
              onChange={(event) =>
                setForm((current) => ({ ...current, pose: event.target.value as PersonSwapPose }))
              }
              className={cn(inputClass, "mt-1")}
            >
              {PERSON_SWAP_POSES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-[11px] text-ink-muted">商品 / 服饰图</span>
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
            <span className="text-[11px] text-ink-muted">人物 / 底图</span>
            <select
              value={form.base_url}
              onChange={(event) => setForm((current) => ({ ...current, base_url: event.target.value }))}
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
            <span className="text-[11px] text-ink-muted">候选数量</span>
            <select
              value={form.count}
              onChange={(event) => setForm((current) => ({ ...current, count: Number(event.target.value) }))}
              className={cn(inputClass, "mt-1")}
            >
              {[1, 2, 3, PERSON_SWAP_MAX_CANDIDATES].map((count) => (
                <option key={count} value={count}>
                  {count} 张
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
              placeholder="例如：保留原背景与光线，服装褶皱自然，不要改脸"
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
        <p className="px-3 py-6 text-center text-[12px] text-ink-dim">加载换装方案…</p>
      ) : !run ? (
        <p className="px-3 py-6 text-center text-[12px] text-ink-dim">
          还没有换装方案。选择商品图与人物底图后先生成方案。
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
                {PERSON_SWAP_STEP_LABELS[step.key]}
                {step.status === "succeeded" ? " ✓" : step.status === "running" ? " …" : ""}
              </span>
            ))}
          </div>

          <div className="grid gap-2 sm:grid-cols-3">
            <div className="rounded-[8px] border border-hairline p-1.5">
              <p className="mb-1 text-[10px] text-ink-dim">商品 / 服饰图</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={run.item_url} alt="商品图" className="w-full rounded-[6px] object-cover" style={{ aspectRatio: "3 / 4" }} />
            </div>
            <div className="rounded-[8px] border border-hairline p-1.5">
              <p className="mb-1 text-[10px] text-ink-dim">人物 / 底图</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={run.base_url} alt="底图" className="w-full rounded-[6px] object-cover" style={{ aspectRatio: "3 / 4" }} />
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
              {generating ? "生成中…" : `生成 ${form.count} 个候选`}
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
                ? `已提交 ${run.candidates.length} 个 · 成功 ${run.candidates.filter((item) => item.state === "succeeded").length}`
                : "尚未生成候选"}
            </span>
          </div>

          {run.sheet_url ? (
            <div className="rounded-[8px] border border-hairline p-2">
              <div className="mb-1 flex items-center justify-between gap-2">
                <p className="text-[12px] font-medium text-ink-strong">候选拼版（对比挑选）</p>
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
                        {POSE_LABEL.get(candidate.pose)} · #{candidate.task_id}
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
