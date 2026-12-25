"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/api";
import {
  detailScreenAction,
  fetchDetailPage,
  planDetailPage,
  renderDetailPage as renderDetailPageApi,
} from "@/lib/api/products";
import { ecommercePlatformGroups } from "@/lib/ecommerce-visual";
import {
  QA_CHECK_STATUS_LABELS,
  qaStatusLabel,
  type ProductionDeliverable,
} from "@/lib/image-qa";
import {
  DETAIL_DEFAULT_SCREENS,
  DETAIL_KIND_LABELS,
  DETAIL_MAX_SCREENS,
  DETAIL_MIN_SCREENS,
  DETAIL_WIDTHS,
  detailScreenStatusLabel,
  isDetailImageScreen,
  type DetailPage,
  type DetailScreen,
} from "@/lib/product-detail-pages";
import { cn } from "@/lib/utils";

const inputClass =
  "h-9 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink outline-none placeholder:text-ink-dim focus:border-brand";

const SCREEN_TONE: Record<string, string> = {
  pending: "bg-surface-sunken text-ink-muted",
  generating: "bg-warning-soft text-warning",
  succeeded: "bg-brand-soft text-brand-strong",
  failed: "bg-danger-soft text-danger",
  ready: "bg-success-soft text-success",
};

const QA_TONE: Record<string, string> = {
  passed: "bg-success-soft text-success",
  failed: "bg-danger-soft text-danger",
  waived: "bg-warning-soft text-warning",
  pending: "bg-surface-sunken text-ink-muted",
};

const QA_CHECK_TONE: Record<string, string> = {
  passed: "text-success",
  warn: "text-warning",
  failed: "text-danger",
  skipped: "text-ink-dim",
};

type Props = {
  productId: number;
  hasImages: boolean;
  onChanged: () => void;
};

export function DetailPagePanel({ productId, hasImages, onChanged }: Props) {
  const { toast } = useToast();
  const [page, setPage] = useState<DetailPage | null>(null);
  const [deliverable, setDeliverable] = useState<ProductionDeliverable | null>(null);
  const [loading, setLoading] = useState(true);
  const [planning, setPlanning] = useState(false);
  const [busy, setBusy] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    platform: "taobao",
    screen_count: DETAIL_DEFAULT_SCREENS,
    style_note: "",
    requirement: "",
  });
  const [editingKey, setEditingKey] = useState("");
  const [editForm, setEditForm] = useState({ headline: "", bullets: "", rows: "", note: "" });

  const previousStatus = useRef<Record<string, string>>({});
  const onChangeRef = useRef(onChanged);

  useEffect(() => {
    onChangeRef.current = onChanged;
  }, [onChanged]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setPage(null);
    setDeliverable(null);
    fetchDetailPage(productId)
      .then((data) => {
        if (cancelled) return;
        setPage(data.page);
        setDeliverable(data.deliverable);
        previousStatus.current = {};
        for (const screen of data.page?.screens ?? []) previousStatus.current[screen.key] = screen.status;
      })
      .catch(() => {
        if (!cancelled) setPage(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [productId]);

  const runId = page?.run_id ?? 0;
  const generating = useMemo(
    () => Boolean(page?.screens.some((screen) => screen.status === "generating")),
    [page],
  );
  const imageScreens = useMemo(
    () => page?.screens.filter((screen) => isDetailImageScreen(screen)) ?? [],
    [page],
  );
  const readyToRender = imageScreens.length > 0 && imageScreens.every((screen) => Boolean(screen.asset_url));

  useEffect(() => {
    if (!generating || !runId) return;
    const timer = window.setInterval(() => {
      fetchDetailPage(productId, runId)
        .then((data) => {
          if (!data.page) return;
          setPage(data.page);
          setDeliverable(data.deliverable);
          const changed = data.page.screens.some(
            (screen) =>
              previousStatus.current[screen.key] &&
              previousStatus.current[screen.key] !== screen.status &&
              (screen.status === "succeeded" || screen.status === "failed"),
          );
          for (const screen of data.page.screens) previousStatus.current[screen.key] = screen.status;
          if (changed) onChangeRef.current();
        })
        .catch(() => undefined);
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [generating, runId, productId]);

  async function handlePlan() {
    setPlanning(true);
    try {
      const created = await planDetailPage(productId, {
        platform: form.platform,
        screen_count: form.screen_count,
        style_note: form.style_note,
        requirement: form.requirement,
        text_mode: "blank",
      });
      setPage(created);
      setDeliverable(null);
      previousStatus.current = {};
      setShowForm(false);
      toast({
        tone: "success",
        title: "详情页方案已生成",
        description: `${created.screens.length} 屏，其中 ${created.screens.filter((s) => isDetailImageScreen(s)).length} 张图片待生成。`,
      });
      onChanged();
    } catch (cause) {
      toast({ tone: "error", title: "方案生成失败", description: errorMessage(cause) });
    } finally {
      setPlanning(false);
    }
  }

  async function runScreenAction(
    screen: DetailScreen,
    action: "generate" | "select" | "qa" | "waive",
    extra: { task_id?: number; force?: boolean; reason?: string } = {},
  ) {
    if (!page) return;
    let payload = { ...extra };
    if (action === "waive") {
      const reason = window.prompt("请填写人工豁免原因（会写入成品台账）");
      if (!reason?.trim()) return;
      payload = { ...payload, reason: reason.trim().slice(0, 300) };
    }
    setBusy(`${screen.key}:${action}`);
    if (action === "generate") previousStatus.current[screen.key] = "generating";
    try {
      const data = await detailScreenAction(productId, {
        run_id: page.run_id,
        screen_key: screen.key,
        action,
        ...payload,
      });
      if (data.page) setPage(data.page);
      if (data.deliverable) setDeliverable(data.deliverable);
      if (action === "generate") {
        toast({
          tone: "info",
          title: "已提交生成",
          description: data.points ? `预计消耗 ${data.points} 点，完成后自动刷新。` : "本地占位任务，不扣点。",
        });
      } else if (action === "qa") {
        const report = data.report;
        toast({
          tone: report?.status === "passed" ? "success" : "warning",
          title: report?.status === "passed" ? "自动 QA 通过" : "自动 QA 未通过",
          description: report?.note || "四项检查已完成",
        });
      } else if (action === "waive") {
        toast({ tone: "success", title: "已人工豁免", description: "豁免原因已写入成品台账。" });
      } else {
        toast({ tone: "success", title: "已选用该候选图" });
      }
      onChanged();
    } catch (cause) {
      toast({ tone: "error", title: "操作失败", description: errorMessage(cause) });
    } finally {
      setBusy("");
    }
  }

  async function handleReady() {
    if (!page) return;
    setBusy("ready");
    try {
      const data = await detailScreenAction(productId, {
        run_id: page.run_id,
        screen_key: "",
        action: "ready",
      });
      if (data.deliverable) setDeliverable(data.deliverable);
      toast({
        tone: "success",
        title: "已标记为可交付",
        description: "成品状态 ready 已写入台账。",
      });
      onChanged();
    } catch (cause) {
      toast({ tone: "error", title: "暂不能交付", description: errorMessage(cause) });
    } finally {
      setBusy("");
    }
  }

  function openEditor(screen: DetailScreen) {
    setEditingKey(screen.key);
    setEditForm({
      headline: screen.headline,
      bullets: screen.bullets.join("\n"),
      rows: screen.rows.map((row) => `${row.label}=${row.value}`).join("\n"),
      note: screen.note,
    });
  }

  async function handleSaveContent(screen: DetailScreen) {
    if (!page) return;
    setBusy(`${screen.key}:update`);
    try {
      const rows = editForm.rows
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const [label, ...rest] = line.split(/[=＝:：]/);
          return { label: (label ?? "").trim(), value: rest.join(" ").trim() };
        })
        .filter((row) => row.label || row.value);
      const data = await detailScreenAction(productId, {
        run_id: page.run_id,
        screen_key: screen.key,
        action: "update",
        headline: editForm.headline,
        bullets: editForm.bullets
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean),
        rows,
        note: editForm.note,
      });
      if (data.page) setPage(data.page);
      setEditingKey("");
      toast({
        tone: "success",
        title: "文字已更新",
        description: "已渲染的长图已作废，请重新渲染后交付。",
      });
      onChanged();
    } catch (cause) {
      toast({ tone: "error", title: "保存失败", description: errorMessage(cause) });
    } finally {
      setBusy("");
    }
  }

  async function handleMove(screen: DetailScreen, direction: "up" | "down") {
    if (!page) return;
    setBusy(`${screen.key}:move`);
    try {
      const data = await detailScreenAction(productId, {
        run_id: page.run_id,
        screen_key: screen.key,
        action: "move",
        direction,
      });
      if (data.page) setPage(data.page);
      toast({ tone: "success", title: "屏幕顺序已调整", description: "请重新渲染长图。" });
      onChanged();
    } catch (cause) {
      toast({ tone: "error", title: "调整失败", description: errorMessage(cause) });
    } finally {
      setBusy("");
    }
  }

  async function handleRender(width: 750 | 1242) {
    if (!page) return;
    setBusy(`render:${width}`);
    try {
      const data = await renderDetailPageApi(productId, { run_id: page.run_id, width });
      setPage(data.page);
      const render = data.page.renders.find((item) => item.width === width);
      toast({
        tone: "success",
        title: `${width} 宽长图已生成`,
        description: `${data.page.screens.length} 屏 · ${render?.height ?? 0}px 高，可下载长图与切片。`,
      });
      onChanged();
    } catch (cause) {
      toast({ tone: "error", title: "渲染失败", description: errorMessage(cause) });
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="rounded-[10px] border border-hairline">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-3 py-2">
        <div>
          <p className="text-[13px] font-medium text-ink-strong">详情页生产线（R2）</p>
          <p className="mt-0.5 text-[11px] text-ink-dim">
            卖点结构 → 模块文案 → 场景图 → 模板排版 → 长图渲染 / 切片，6–10 屏。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {page ? (
            <span className="text-[11px] text-ink-dim">
              {page.platform_label || page.platform} · 单张 {page.points_per_image} 点
            </span>
          ) : null}
          {deliverable ? (
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-[11px]",
                QA_TONE[deliverable.qa_status] ?? QA_TONE.pending,
              )}
            >
              {qaStatusLabel(deliverable.qa_status)}
              {deliverable.status === "ready" ? " · 已确认交付" : ""}
            </span>
          ) : null}
          {deliverable && deliverable.status !== "ready" ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={
                Boolean(busy) ||
                (deliverable.qa_status !== "passed" && deliverable.qa_status !== "waived")
              }
              title={
                deliverable.qa_status === "passed" || deliverable.qa_status === "waived"
                  ? undefined
                  : "需全部图片屏 QA 通过或人工豁免后才能确认交付"
              }
              onClick={() => void handleReady()}
            >
              {busy === "ready" ? "确认中…" : "确认交付"}
            </Button>
          ) : null}
          <Button
            type="button"
            variant={page ? "outline" : "brand"}
            size="sm"
            disabled={planning}
            onClick={() => setShowForm((value) => !value)}
          >
            {page ? "重新规划" : "生成详情页方案"}
          </Button>
        </div>
      </div>

      {showForm || (!page && !loading) ? (
        <div className="grid gap-2 border-b border-hairline bg-surface-muted/60 px-3 py-3 sm:grid-cols-2">
          <label className="block">
            <span className="text-[11px] text-ink-muted">平台</span>
            <select
              value={form.platform}
              onChange={(event) => setForm((current) => ({ ...current, platform: event.target.value }))}
              className={cn(inputClass, "mt-1")}
            >
              {ecommercePlatformGroups().map((group) => (
                <optgroup key={group.group} label={group.label}>
                  {group.platforms.map((platform) => (
                    <option key={platform.id} value={platform.id}>
                      {platform.shortLabel}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-[11px] text-ink-muted">
              屏数（{DETAIL_MIN_SCREENS}–{DETAIL_MAX_SCREENS}）
            </span>
            <select
              value={form.screen_count}
              onChange={(event) =>
                setForm((current) => ({ ...current, screen_count: Number(event.target.value) }))
              }
              className={cn(inputClass, "mt-1")}
            >
              {Array.from(
                { length: DETAIL_MAX_SCREENS - DETAIL_MIN_SCREENS + 1 },
                (_, index) => DETAIL_MIN_SCREENS + index,
              ).map((count) => (
                <option key={count} value={count}>
                  {count} 屏
                </option>
              ))}
            </select>
          </label>
          <label className="block sm:col-span-2">
            <span className="text-[11px] text-ink-muted">风格补充（可选）</span>
            <input
              value={form.style_note}
              onChange={(event) => setForm((current) => ({ ...current, style_note: event.target.value }))}
              className={cn(inputClass, "mt-1")}
              placeholder="例如：暖调生活感、留白排版、自然光"
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="text-[11px] text-ink-muted">补充要求（可选）</span>
            <textarea
              value={form.requirement}
              onChange={(event) => setForm((current) => ({ ...current, requirement: event.target.value }))}
              rows={2}
              className="mt-1 w-full rounded-[8px] border border-hairline bg-surface px-3 py-2 text-[13px] text-ink outline-none focus:border-brand"
              placeholder="例如：首屏强调防晒，第二屏讲冰丝触感；不出现价格与促销"
            />
          </label>
          <div className="flex items-center justify-between gap-2 sm:col-span-2">
            <p className="text-[11px] text-ink-dim">
              {hasImages
                ? "方案会读取商品素材，5 张图片保持商品身份一致；文字屏由模板排版。"
                : "尚未上传商品图，将只按商品档案生成，图片一致性可能下降。"}
            </p>
            <Button type="button" variant="brand" size="sm" disabled={planning} onClick={() => void handlePlan()}>
              {planning ? "规划中…" : page ? "重新生成方案" : "生成方案"}
            </Button>
          </div>
        </div>
      ) : null}

      {loading ? (
        <p className="px-3 py-6 text-center text-[12px] text-ink-dim">加载详情页方案…</p>
      ) : !page ? (
        <p className="px-3 py-6 text-center text-[12px] text-ink-dim">
          还没有详情页方案。先生成方案，再逐屏生成图片并渲染长图。
        </p>
      ) : (
        <div className="space-y-3 px-3 py-3">
          <div className="rounded-[8px] bg-surface-muted px-3 py-2 text-[11px] leading-5 text-ink-muted">
            <p>
              {page.mode === "skill" ? "AI 方案" : "内置模板兜底"} · {page.notice}
            </p>
            <p className="mt-0.5">
              参考图 {page.reference_urls.length} 张 · 风格锁：{page.style_lock || "未设置"}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {DETAIL_WIDTHS.map((width) => (
              <Button
                key={width}
                type="button"
                variant="outline"
                size="sm"
                disabled={Boolean(busy) || !readyToRender}
                title={readyToRender ? undefined : "请先生成全部图片屏"}
                onClick={() => void handleRender(width)}
              >
                {busy === `render:${width}` ? "渲染中…" : `渲染 ${width} 宽长图`}
              </Button>
            ))}
            <span className="text-[11px] text-ink-dim">
              {readyToRender ? "图片已齐，可渲染" : "图片未齐，暂不能渲染"}
            </span>
          </div>

          {page.renders.length ? (
            <div className="space-y-2 rounded-[8px] border border-hairline p-2.5">
              {page.renders.map((render) => (
                <div key={render.width} className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[12px] font-medium text-ink-strong">
                      {render.width} 宽 · {render.height}px 高
                    </p>
                    <a
                      href={render.url}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-full border border-hairline px-2 py-0.5 text-[10px] text-brand-strong hover:bg-brand-soft"
                    >
                      下载长图
                    </a>
                  </div>
                  <div className="max-h-72 overflow-y-auto rounded-[6px] border border-hairline bg-surface-muted">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={render.url} alt={`详情页长图 ${render.width}`} className="w-full" />
                  </div>
                  <details className="text-[11px] text-ink-muted">
                    <summary className="cursor-pointer select-none">切片下载（{render.slices.length}）</summary>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {render.slices.map((slice) => (
                        <a
                          key={`${render.width}-${slice.index}`}
                          href={slice.url}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded-full border border-hairline px-2 py-0.5 text-[10px] text-brand-strong hover:bg-brand-soft"
                        >
                          {slice.index + 1}. {DETAIL_KIND_LABELS[slice.kind]}
                        </a>
                      ))}
                    </div>
                  </details>
                </div>
              ))}
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {page.screens.map((screen) => {
              const isImage = isDetailImageScreen(screen);
              return (
                <div key={screen.key} className="overflow-hidden rounded-[10px] border border-hairline">
                  <div className="relative bg-surface-muted">
                    {isImage ? (
                      screen.asset_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={screen.asset_url}
                          alt={screen.title}
                          className="w-full object-cover"
                          style={{ aspectRatio: "3 / 4" }}
                        />
                      ) : (
                        <div className="grid w-full place-items-center text-[12px] text-ink-dim" style={{ aspectRatio: "3 / 4" }}>
                          {screen.status === "generating" ? "生成中…" : "待生成"}
                        </div>
                      )
                    ) : (
                      <div className="min-h-40 space-y-1.5 bg-surface-muted px-3 py-3">
                        <p className="text-[10px] font-medium text-brand-strong">
                          {DETAIL_KIND_LABELS[screen.kind]} · 模板排版
                        </p>
                        <p className="text-[13px] font-medium leading-5 text-ink-strong">{screen.headline}</p>
                        {screen.rows.length ? (
                          <ul className="space-y-0.5">
                            {screen.rows.slice(0, 4).map((row) => (
                              <li key={row.label} className="truncate text-[11px] text-ink-muted">
                                <span className="text-brand-strong">{row.label}</span> {row.value}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        {screen.bullets.length ? (
                          <ul className="space-y-0.5">
                            {screen.bullets.slice(0, 3).map((bullet) => (
                              <li key={bullet} className="truncate text-[11px] text-ink-muted">
                                · {bullet}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                    )}
                    <div className="absolute left-2 top-2 flex gap-1">
                      <span className="rounded-full bg-ink-strong/70 px-1.5 py-0.5 text-[10px] text-white">
                        {screen.index + 1}. {DETAIL_KIND_LABELS[screen.kind]}
                      </span>
                      <span className={cn("rounded-full px-1.5 py-0.5 text-[10px]", SCREEN_TONE[screen.status])}>
                        {detailScreenStatusLabel(screen.status)}
                      </span>
                    </div>
                    <div className="absolute right-2 top-2 flex gap-1">
                      <button
                        type="button"
                        aria-label="上移"
                        disabled={Boolean(busy) || screen.index === 0}
                        onClick={() => void handleMove(screen, "up")}
                        className="grid h-5 w-5 place-items-center rounded-full bg-ink-strong/60 text-[10px] text-white disabled:opacity-30"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        aria-label="下移"
                        disabled={Boolean(busy) || screen.index === page.screens.length - 1}
                        onClick={() => void handleMove(screen, "down")}
                        className="grid h-5 w-5 place-items-center rounded-full bg-ink-strong/60 text-[10px] text-white disabled:opacity-30"
                      >
                        ↓
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2 p-2.5">
                    <div>
                      <p className="truncate text-[12px] font-medium text-ink-strong">{screen.title}</p>
                      <p className="mt-0.5 text-[10px] text-ink-dim">
                        {isImage ? `${screen.width}×${screen.height} · ${screen.role}` : "文字由模板保证正确"}
                      </p>
                    </div>

                    {isImage ? (
                      <>
                        <details className="text-[11px] text-ink-muted">
                          <summary className="cursor-pointer select-none">查看提示词</summary>
                          <p className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-[6px] bg-surface-muted p-2 leading-5">
                            {screen.prompt}
                          </p>
                        </details>
                        {screen.error ? <p className="text-[11px] text-danger">{screen.error}</p> : null}
                        <div className="flex flex-wrap gap-1.5">
                          <Button
                            type="button"
                            variant="brand"
                            size="sm"
                            disabled={Boolean(busy) || screen.status === "generating"}
                            onClick={() =>
                              void runScreenAction(screen, "generate", {
                                force: screen.status === "failed" || Boolean(screen.asset_url),
                              })
                            }
                          >
                            {screen.asset_url ? "重新生成" : "生成图片"}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={Boolean(busy) || !screen.asset_url}
                            onClick={() => void runScreenAction(screen, "qa")}
                          >
                            {busy === `${screen.key}:qa` ? "质检中…" : "自动 QA"}
                          </Button>
                          {screen.qa?.status === "failed" ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={Boolean(busy)}
                              onClick={() => void runScreenAction(screen, "waive")}
                            >
                              人工豁免
                            </Button>
                          ) : null}
                        </div>

                        {screen.qa ? (
                          <div className="space-y-1 rounded-[6px] border border-hairline p-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <span
                                className={cn(
                                  "rounded-full px-1.5 py-0.5 text-[10px]",
                                  QA_TONE[screen.qa.status] ?? QA_TONE.pending,
                                )}
                              >
                                {qaStatusLabel(screen.qa.status)}
                              </span>
                              {screen.qa.score !== null ? (
                                <span className="text-[10px] text-ink-dim">综合分 {screen.qa.score}</span>
                              ) : null}
                            </div>
                            <ul className="space-y-0.5">
                              {screen.qa.checks.map((check) => (
                                <li key={check.id} className="text-[10px] leading-4 text-ink-muted">
                                  <span className="text-ink-strong">{check.label}</span>
                                  <span className={cn("ml-1", QA_CHECK_TONE[check.status])}>
                                    {QA_CHECK_STATUS_LABELS[check.status]}
                                  </span>
                                  <span className="ml-1">{check.note}</span>
                                </li>
                              ))}
                            </ul>
                            {screen.qa.waiver ? (
                              <p className="text-[10px] leading-4 text-warning">
                                豁免原因：{screen.qa.waiver.reason}
                              </p>
                            ) : null}
                          </div>
                        ) : null}
                        {screen.candidates.length > 1 ? (
                          <div>
                            <p className="text-[10px] text-ink-dim">候选（点击选用）</p>
                            <div className="mt-1 flex flex-wrap gap-1.5">
                              {screen.candidates.map((candidate) => (
                                <button
                                  key={candidate.task_id}
                                  type="button"
                                  title={`任务 #${candidate.task_id}`}
                                  disabled={Boolean(busy) || !candidate.url}
                                  onClick={() =>
                                    void runScreenAction(screen, "select", { task_id: candidate.task_id })
                                  }
                                  className={cn(
                                    "h-12 w-12 overflow-hidden rounded-[6px] border bg-surface-muted",
                                    candidate.url === screen.asset_url ? "border-brand" : "border-hairline",
                                  )}
                                >
                                  {candidate.url ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img
                                      src={candidate.url}
                                      alt={`候选 ${candidate.task_id}`}
                                      className="h-full w-full object-cover"
                                    />
                                  ) : (
                                    <span className="grid h-full w-full place-items-center text-[9px] text-ink-dim">
                                      #{candidate.task_id}
                                    </span>
                                  )}
                                </button>
                              ))}
                            </div>
                          </div>
                        ) : null}
                      </>
                    ) : editingKey === screen.key ? (
                      <div className="space-y-1.5">
                        <label className="block">
                          <span className="text-[10px] text-ink-dim">主文案</span>
                          <input
                            value={editForm.headline}
                            onChange={(event) =>
                              setEditForm((current) => ({ ...current, headline: event.target.value }))
                            }
                            className={cn(inputClass, "mt-0.5 h-8 text-[12px]")}
                          />
                        </label>
                        <label className="block">
                          <span className="text-[10px] text-ink-dim">要点（每行一条）</span>
                          <textarea
                            value={editForm.bullets}
                            onChange={(event) =>
                              setEditForm((current) => ({ ...current, bullets: event.target.value }))
                            }
                            rows={3}
                            className="mt-0.5 w-full rounded-[6px] border border-hairline bg-surface px-2 py-1.5 text-[12px] text-ink outline-none focus:border-brand"
                          />
                        </label>
                        <label className="block">
                          <span className="text-[10px] text-ink-dim">参数行（每行“名称=值”）</span>
                          <textarea
                            value={editForm.rows}
                            onChange={(event) =>
                              setEditForm((current) => ({ ...current, rows: event.target.value }))
                            }
                            rows={2}
                            className="mt-0.5 w-full rounded-[6px] border border-hairline bg-surface px-2 py-1.5 text-[12px] text-ink outline-none focus:border-brand"
                          />
                        </label>
                        <label className="block">
                          <span className="text-[10px] text-ink-dim">备注</span>
                          <textarea
                            value={editForm.note}
                            onChange={(event) =>
                              setEditForm((current) => ({ ...current, note: event.target.value }))
                            }
                            rows={2}
                            className="mt-0.5 w-full rounded-[6px] border border-hairline bg-surface px-2 py-1.5 text-[12px] text-ink outline-none focus:border-brand"
                          />
                        </label>
                        <div className="flex gap-1.5">
                          <Button
                            type="button"
                            variant="brand"
                            size="sm"
                            disabled={Boolean(busy)}
                            onClick={() => void handleSaveContent(screen)}
                          >
                            {busy === `${screen.key}:update` ? "保存中…" : "保存文字"}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setEditingKey("")}
                          >
                            取消
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <p className="text-[10px] leading-4 text-ink-muted">
                          模板文字屏，不调用图片模型；可编辑文案并调整屏幕顺序。
                        </p>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={Boolean(busy)}
                          onClick={() => openEditor(screen)}
                        >
                          编辑文字
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
