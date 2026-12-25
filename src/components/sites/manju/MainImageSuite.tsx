"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/api";
import { fetchMainImageSuite, mainImageShotAction, planMainImageSuite } from "@/lib/api/products";
import { ecommercePlatformGroups } from "@/lib/ecommerce-visual";
import {
  QA_CHECK_STATUS_LABELS,
  qaStatusLabel,
  type ProductionDeliverable,
} from "@/lib/image-qa";
import {
  MAIN_IMAGE_MAX_SHOTS,
  MAIN_IMAGE_MIN_SHOTS,
  shotStatusLabel,
  type MainImageShot,
  type MainImageSuite,
} from "@/lib/product-main-images";
import { cn } from "@/lib/utils";

const inputClass =
  "h-9 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink outline-none placeholder:text-ink-dim focus:border-brand";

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

const SHOT_TONE: Record<string, string> = {
  pending: "bg-surface-sunken text-ink-muted",
  generating: "bg-warning-soft text-warning",
  succeeded: "bg-brand-soft text-brand-strong",
  cropped: "bg-success-soft text-success",
  failed: "bg-danger-soft text-danger",
};

type Props = {
  productId: number;
  hasImages: boolean;
  onChanged: () => void;
};

export function MainImageSuitePanel({ productId, hasImages, onChanged }: Props) {
  const { toast } = useToast();
  const [suite, setSuite] = useState<MainImageSuite | null>(null);
  const [deliverable, setDeliverable] = useState<ProductionDeliverable | null>(null);
  const [loading, setLoading] = useState(true);
  const [planning, setPlanning] = useState(false);
  const [busy, setBusy] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    platform: "taobao",
    shot_count: 5,
    style_note: "",
    requirement: "",
  });

  const previousStatus = useRef<Record<string, string>>({});
  const onChangeRef = useRef(onChanged);

  useEffect(() => {
    onChangeRef.current = onChanged;
  }, [onChanged]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setSuite(null);
    setDeliverable(null);
    fetchMainImageSuite(productId)
      .then((data) => {
        if (cancelled) return;
        setSuite(data.suite);
        setDeliverable(data.deliverable);
        previousStatus.current = {};
        for (const shot of data.suite?.shots ?? []) previousStatus.current[shot.key] = shot.status;
      })
      .catch(() => {
        if (!cancelled) setSuite(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [productId]);

  const runId = suite?.run_id ?? 0;
  const generating = useMemo(
    () => Boolean(suite?.shots.some((shot) => shot.status === "generating")),
    [suite],
  );

  useEffect(() => {
    if (!generating || !runId) return;
    const timer = window.setInterval(() => {
      fetchMainImageSuite(productId, runId)
        .then((data) => {
          if (!data.suite) return;
          setSuite(data.suite);
          setDeliverable(data.deliverable);
          const changed = data.suite.shots.some(
            (shot) =>
              previousStatus.current[shot.key] &&
              previousStatus.current[shot.key] !== shot.status &&
              (shot.status === "succeeded" || shot.status === "failed"),
          );
          for (const shot of data.suite.shots) previousStatus.current[shot.key] = shot.status;
          if (changed) onChangeRef.current();
        })
        .catch(() => undefined);
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [generating, runId, productId]);

  async function handlePlan() {
    setPlanning(true);
    try {
      const created = await planMainImageSuite(productId, {
        platform: form.platform,
        shot_count: form.shot_count,
        style_note: form.style_note,
        requirement: form.requirement,
        text_mode: "blank",
      });
      setSuite(created);
      setDeliverable(null);
      previousStatus.current = {};
      setShowForm(false);
      toast({
        tone: "success",
        title: "主图方案已生成",
        description: `${created.shots.length} 张镜头，单张 ${created.points_per_shot} 点。`,
      });
      onChanged();
    } catch (cause) {
      toast({ tone: "error", title: "方案生成失败", description: errorMessage(cause) });
    } finally {
      setPlanning(false);
    }
  }

  async function runAction(
    shot: MainImageShot,
    action: "generate" | "screen" | "crop" | "select" | "qa" | "waive",
    extra: { task_id?: number; force?: boolean; reason?: string } = {},
  ) {
    if (!suite) return;
    let payload = { ...extra };
    if (action === "waive") {
      const reason = window.prompt("请填写人工豁免原因（会写入成品台账）");
      if (!reason?.trim()) return;
      payload = { ...payload, reason: reason.trim().slice(0, 300) };
    }
    const key = `${shot.key}:${action}`;
    setBusy(key);
    if (action === "generate") previousStatus.current[shot.key] = "generating";
    try {
      const data = await mainImageShotAction(productId, {
        run_id: suite.run_id,
        shot_key: shot.key,
        action,
        ...payload,
      });
      if (data.suite) setSuite(data.suite);
      if (data.deliverable) setDeliverable(data.deliverable);
      if (action === "generate") {
        toast({
          tone: "info",
          title: "已提交生成",
          description: data.points ? `预计消耗 ${data.points} 点，完成后自动刷新。` : "本地占位任务，不扣点。",
        });
      }
      if (action === "screen") {
        const next = data.suite?.shots.find((item) => item.key === shot.key)?.screen;
        toast({
          tone: next?.status === "warn" ? "warning" : "info",
          title: "一致性检查完成",
          description: next?.note || "检查完成",
        });
      }
      if (action === "qa") {
        const report = data.report;
        toast({
          tone: report?.status === "passed" ? "success" : "warning",
          title: report?.status === "passed" ? "自动 QA 通过" : "自动 QA 未通过",
          description: report?.note || "四项检查已完成",
        });
      }
      if (action === "waive") {
        toast({ tone: "success", title: "已人工豁免", description: "豁免原因已写入成品台账。" });
      }
      if (action === "crop") {
        toast({
          tone: "success",
          title: "规格裁切完成",
          description: "目标画幅已接入成品资产并作为交付图，请重新运行自动 QA。",
        });
      }
      if (action === "select") {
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
    if (!suite) return;
    setBusy("ready");
    try {
      const data = await mainImageShotAction(productId, {
        run_id: suite.run_id,
        shot_key: "",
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

  return (
    <div className="rounded-[10px] border border-hairline">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-3 py-2">
        <div>
          <p className="text-[13px] font-medium text-ink-strong">主图套装（R1）</p>
          <p className="mt-0.5 text-[11px] text-ink-dim">
            商品理解 → 场景规划 → 候选生成 → 一致性筛选 → 规格裁切，稳定 5–9 张。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {suite ? (
            <span className="text-[11px] text-ink-dim">
              {suite.platform_label || suite.platform} · 单张 {suite.points_per_shot} 点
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
                  : "需全部图片 QA 通过或人工豁免后才能确认交付"
              }
              onClick={() => void handleReady()}
            >
              {busy === "ready" ? "确认中…" : "确认交付"}
            </Button>
          ) : null}
          <Button
            type="button"
            variant={suite ? "outline" : "brand"}
            size="sm"
            disabled={planning}
            onClick={() => setShowForm((value) => !value)}
          >
            {suite ? "重新规划" : "生成主图方案"}
          </Button>
        </div>
      </div>

      {showForm || (!suite && !loading) ? (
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
            <span className="text-[11px] text-ink-muted">张数（{MAIN_IMAGE_MIN_SHOTS}–{MAIN_IMAGE_MAX_SHOTS}）</span>
            <select
              value={form.shot_count}
              onChange={(event) =>
                setForm((current) => ({ ...current, shot_count: Number(event.target.value) }))
              }
              className={cn(inputClass, "mt-1")}
            >
              {Array.from(
                { length: MAIN_IMAGE_MAX_SHOTS - MAIN_IMAGE_MIN_SHOTS + 1 },
                (_, index) => MAIN_IMAGE_MIN_SHOTS + index,
              ).map((count) => (
                <option key={count} value={count}>
                  {count} 张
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
              placeholder="例如：奶油风、留白排版、自然光"
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="text-[11px] text-ink-muted">补充要求（可选）</span>
            <textarea
              value={form.requirement}
              onChange={(event) => setForm((current) => ({ ...current, requirement: event.target.value }))}
              rows={2}
              className="mt-1 w-full rounded-[8px] border border-hairline bg-surface px-3 py-2 text-[13px] text-ink outline-none focus:border-brand"
              placeholder="例如：突出防晒指数与冰丝触感，避免价格与促销信息"
            />
          </label>
          <div className="flex items-center justify-between gap-2 sm:col-span-2">
            <p className="text-[11px] text-ink-dim">
              {hasImages ? "方案会读取主图素材并保持商品身份一致。" : "尚未上传商品图，将只按商品档案生成，一致性可能下降。"}
            </p>
            <Button type="button" variant="brand" size="sm" disabled={planning} onClick={() => void handlePlan()}>
              {planning ? "规划中…" : suite ? "重新生成方案" : "生成方案"}
            </Button>
          </div>
        </div>
      ) : null}

      {loading ? (
        <p className="px-3 py-6 text-center text-[12px] text-ink-dim">加载主图方案…</p>
      ) : !suite ? (
        <p className="px-3 py-6 text-center text-[12px] text-ink-dim">
          还没有主图方案。先生成方案，再逐张生成、筛选与裁切规格。
        </p>
      ) : (
        <div className="space-y-3 px-3 py-3">
          <div className="rounded-[8px] bg-surface-muted px-3 py-2 text-[11px] leading-5 text-ink-muted">
            <p>
              {suite.mode === "skill" ? "AI 方案" : "内置模板兜底"} · {suite.notice}
            </p>
            <p className="mt-0.5">
              参考图 {suite.reference_urls.length} 张 · 风格锁：{suite.style_lock || "未设置"}
            </p>
            {suite.planning_trace ? (
              <details className="mt-2 border-t border-hairline pt-2">
                <summary className="cursor-pointer select-none text-ink-strong">
                  规划执行记录 · {suite.planning_trace.source === "skill"
                    ? `${suite.planning_trace.skillSlug} v${suite.planning_trace.skillVersion}`
                    : suite.planning_trace.source === "legacy_prompt"
                      ? "旧版固定提示词"
                      : "本地兜底"}
                </summary>
                {suite.planning_trace.note ? (
                  <p className="mt-1 text-warning">{suite.planning_trace.note}</p>
                ) : null}
                {suite.planning_trace.systemPrompt ? (
                  <div className="mt-2">
                    <p className="font-medium text-ink-strong">规划模型系统提示词</p>
                    <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded-[6px] bg-surface p-2 leading-5">
                      {suite.planning_trace.systemPrompt}
                    </pre>
                  </div>
                ) : null}
                {suite.planning_trace.userPrompt ? (
                  <div className="mt-2">
                    <p className="font-medium text-ink-strong">本次渲染后的规划输入</p>
                    <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded-[6px] bg-surface p-2 leading-5">
                      {suite.planning_trace.userPrompt}
                    </pre>
                  </div>
                ) : null}
                {suite.planning_trace.rawOutput ? (
                  <div className="mt-2">
                    <p className="font-medium text-ink-strong">规划模型原始输出</p>
                    <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded-[6px] bg-surface p-2 leading-5">
                      {suite.planning_trace.rawOutput}
                    </pre>
                  </div>
                ) : null}
              </details>
            ) : null}
          </div>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {suite.shots.map((shot) => (
              <div key={shot.key} className="overflow-hidden rounded-[10px] border border-hairline">
                <div className="relative bg-surface-muted">
                  {shot.asset_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={shot.asset_url}
                      alt={shot.title}
                      className="w-full object-cover"
                      style={{ aspectRatio: shot.aspect_ratio.replace(":", " / ") }}
                    />
                  ) : (
                    <div
                      className="grid w-full place-items-center text-[12px] text-ink-dim"
                      style={{ aspectRatio: shot.aspect_ratio.replace(":", " / ") }}
                    >
                      {shot.status === "generating" ? "生成中…" : "待生成"}
                    </div>
                  )}
                  <div className="absolute left-2 top-2 flex gap-1">
                    <span className="rounded-full bg-ink-strong/70 px-1.5 py-0.5 text-[10px] text-white">
                      {shot.role} · {shot.aspect_ratio}
                    </span>
                    <span className={cn("rounded-full px-1.5 py-0.5 text-[10px]", SHOT_TONE[shot.status])}>
                      {shotStatusLabel(shot.status)}
                    </span>
                  </div>
                </div>

                <div className="space-y-2 p-2.5">
                  <div>
                    <p className="truncate text-[12px] font-medium text-ink-strong">{shot.title}</p>
                    <p className="mt-0.5 text-[10px] text-ink-dim">
                      {shot.width}×{shot.height} · {shot.key}
                      {shot.crops.some((crop) => crop.ratio === shot.aspect_ratio)
                        ? " · 交付图已裁切"
                        : ""}
                    </p>
                  </div>

                  <details className="text-[11px] text-ink-muted">
                    <summary className="cursor-pointer select-none">查看提示词</summary>
                    <p className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-[6px] bg-surface-muted p-2 leading-5">
                      {shot.prompt}
                    </p>
                  </details>

                  {shot.generation_trace ? (
                    <details className="text-[11px] text-ink-muted">
                      <summary className="cursor-pointer select-none">
                        实际生成记录 · {shot.generation_trace.api_vendor || shot.generation_trace.provider || "本地"}
                        {shot.generation_trace.model ? ` / ${shot.generation_trace.model}` : ""}
                      </summary>
                      <div className="mt-1 space-y-1 rounded-[6px] bg-surface-muted p-2 leading-5">
                        <p>任务 #{shot.generation_trace.task_id} · 状态 {shot.generation_trace.state}</p>
                        <p>
                          渠道：{shot.generation_trace.api_config_name || "本地 / 未绑定"}
                          {shot.generation_trace.api_config_id ? `（#${shot.generation_trace.api_config_id}）` : ""}
                        </p>
                        <p>协议：{shot.generation_trace.protocol || "自动识别"}</p>
                        <p>参考素材：{shot.generation_trace.reference_urls.length} 张</p>
                        <p>最终提交参数：{JSON.stringify(shot.generation_trace.options)}</p>
                      </div>
                    </details>
                  ) : null}

                  {shot.error ? <p className="text-[11px] text-danger">{shot.error}</p> : null}

                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      type="button"
                      variant="brand"
                      size="sm"
                      disabled={Boolean(busy) || shot.status === "generating"}
                      onClick={() => void runAction(shot, "generate", { force: shot.status === "failed" || Boolean(shot.asset_url) })}
                    >
                      {shot.asset_url ? "重新生成" : "生成"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={Boolean(busy) || !shot.asset_url}
                      onClick={() => void runAction(shot, "qa")}
                    >
                      {busy === `${shot.key}:qa` ? "质检中…" : "自动 QA"}
                    </Button>
                    {shot.qa?.status === "failed" ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={Boolean(busy)}
                        onClick={() => void runAction(shot, "waive")}
                      >
                        人工豁免
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={Boolean(busy) || !shot.asset_url}
                      onClick={() => void runAction(shot, "crop")}
                    >
                      裁切规格
                    </Button>
                  </div>

                  {shot.qa ? (
                    <div className="space-y-1 rounded-[6px] border border-hairline p-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span
                          className={cn(
                            "rounded-full px-1.5 py-0.5 text-[10px]",
                            QA_TONE[shot.qa.status] ?? QA_TONE.pending,
                          )}
                        >
                          {qaStatusLabel(shot.qa.status)}
                        </span>
                        {shot.qa.score !== null ? (
                          <span className="text-[10px] text-ink-dim">综合分 {shot.qa.score}</span>
                        ) : null}
                      </div>
                      <ul className="space-y-0.5">
                        {shot.qa.checks.map((check) => (
                          <li key={check.id} className="text-[10px] leading-4 text-ink-muted">
                            <span className="text-ink-strong">{check.label}</span>
                            <span className={cn("ml-1", QA_CHECK_TONE[check.status])}>
                              {QA_CHECK_STATUS_LABELS[check.status]}
                            </span>
                            <span className="ml-1">{check.note}</span>
                          </li>
                        ))}
                      </ul>
                      {shot.qa.waiver ? (
                        <p className="text-[10px] leading-4 text-warning">
                          豁免原因：{shot.qa.waiver.reason}
                        </p>
                      ) : null}
                    </div>
                  ) : null}

                  {shot.candidates.length > 1 ? (
                    <div>
                      <p className="text-[10px] text-ink-dim">候选（点击选用）</p>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {shot.candidates.map((candidate) => (
                          <button
                            key={candidate.task_id}
                            type="button"
                            title={`任务 #${candidate.task_id}`}
                            disabled={Boolean(busy) || !candidate.url}
                            onClick={() => void runAction(shot, "select", { task_id: candidate.task_id })}
                            className={cn(
                              "h-12 w-12 overflow-hidden rounded-[6px] border bg-surface-muted",
                              candidate.url === shot.asset_url ? "border-brand" : "border-hairline",
                            )}
                          >
                            {candidate.url ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={candidate.url} alt={`候选 ${candidate.task_id}`} className="h-full w-full object-cover" />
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

                  {shot.crops.length ? (
                    <div className="flex flex-wrap gap-1.5">
                      {shot.crops.map((crop) => (
                        <a
                          key={crop.ratio}
                          href={crop.url}
                          target="_blank"
                          rel="noreferrer"
                          title={
                            crop.ratio === shot.aspect_ratio
                              ? "该画幅已作为成品交付资产"
                              : "下载裁切图"
                          }
                          className={cn(
                            "rounded-full border px-2 py-0.5 text-[10px] hover:bg-brand-soft",
                            crop.ratio === shot.aspect_ratio
                              ? "border-brand bg-brand-soft text-brand-strong"
                              : "border-hairline text-brand-strong",
                          )}
                        >
                          {crop.ratio} {crop.ratio === shot.aspect_ratio ? "交付图" : "下载"}
                        </a>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
