"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import {
  assetUrl,
  errorMessage,
  saveViralClonePlan,
  viralClonePlan,
} from "@/lib/api";
import {
  viralClonePlanReadiness,
  type ViralClonePlan,
  type ViralClonePlanShot,
  type ViralClonePlanView,
} from "@/lib/viral-clone-plan";
import { cn } from "@/lib/utils";

type ViralCloneEditorProps = { taskId: number };

const STAGES = ["理解", "方案", "分镜", "关键帧", "成片", "确认"];

function clock(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  return `${minutes}:${rest.toFixed(1).padStart(4, "0")}`;
}

function ChipEditor({
  label,
  hint,
  values,
  placeholder,
  onChange,
}: {
  label: string;
  hint?: string;
  values: string[];
  placeholder: string;
  onChange: (values: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  function add() {
    const value = draft.trim();
    if (!value) return;
    setDraft("");
    if (values.includes(value) || values.length >= 20) return;
    onChange([...values, value]);
  }
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12px] font-medium text-ink-strong">{label}</p>
        {hint ? <span className="text-[10px] text-ink-dim">{hint}</span> : null}
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {values.map((value) => (
          <span
            key={value}
            className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2.5 py-1 text-[11px] text-brand-strong"
          >
            {value}
            <button
              type="button"
              aria-label={`移除 ${value}`}
              className="text-brand-strong/60 transition hover:text-brand-strong"
              onClick={() => onChange(values.filter((item) => item !== value))}
            >
              ×
            </button>
          </span>
        ))}
        <input
          value={draft}
          maxLength={60}
          placeholder={placeholder}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              add();
            }
          }}
          onBlur={add}
          className="h-7 w-36 rounded-full border border-dashed border-hairline bg-transparent px-2.5 text-[11px] text-ink outline-none placeholder:text-ink-dim focus:border-brand"
        />
      </div>
    </div>
  );
}

function ShotCard({
  shot,
  points,
  onChange,
  onSeek,
  active,
}: {
  shot: ViralClonePlanShot;
  points: string[];
  onChange: (patch: Partial<ViralClonePlanShot>) => void;
  onSeek: () => void;
  active: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-[12px] border p-3 transition",
        active ? "border-brand bg-brand-soft/20" : "border-hairline bg-surface",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <button
          type="button"
          onClick={onSeek}
          className="text-left text-[12px] font-semibold text-ink-strong transition hover:text-brand-strong"
        >
          镜头 {shot.index}
          <span className="ml-2 font-normal text-ink-muted">
            {clock(shot.start)} – {clock(shot.end)} · {shot.shot_size || "景别待补"}
          </span>
        </button>
        <label className="flex items-center gap-1.5 text-[11px] text-ink-muted">
          <input
            type="checkbox"
            checked={shot.keep}
            onChange={(event) => onChange({ keep: event.target.checked })}
            className="size-3.5 accent-[var(--brand)]"
          />
          保留结构
        </label>
      </div>

      <p className="mt-2 line-clamp-2 text-[11px] leading-5 text-ink-dim">
        原画面：{shot.visual || "无画面描述"}
      </p>
      <p className="mt-0.5 line-clamp-2 text-[11px] leading-5 text-ink-dim">
        原口播：{shot.original_narration || "无口播"}
      </p>

      <label className="mt-2 block text-[11px] font-medium text-ink">改写脚本</label>
      <textarea
        value={shot.script}
        maxLength={600}
        rows={2}
        placeholder="按你的商品重写这一镜的口播"
        onChange={(event) => onChange({ script: event.target.value })}
        className="mt-1 w-full resize-y rounded-[8px] border border-hairline bg-surface px-2.5 py-2 text-[12px] leading-5 text-ink outline-none focus:border-brand"
      />

      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <div>
          <label className="block text-[11px] font-medium text-ink">画面文字</label>
          <input
            value={shot.text_overlay}
            maxLength={120}
            placeholder="大字/字幕，可为空"
            onChange={(event) => onChange({ text_overlay: event.target.value })}
            className="mt-1 h-8 w-full rounded-[8px] border border-hairline bg-surface px-2.5 text-[12px] text-ink outline-none focus:border-brand"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-ink">镜头角色</label>
          <input
            value={shot.role}
            maxLength={40}
            placeholder="hook / demo / 促单"
            onChange={(event) => onChange({ role: event.target.value })}
            className="mt-1 h-8 w-full rounded-[8px] border border-hairline bg-surface px-2.5 text-[12px] text-ink outline-none focus:border-brand"
          />
        </div>
      </div>

      <div className="mt-2">
        <p className="text-[11px] font-medium text-ink">卖点映射</p>
        {points.length ? (
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {points.map((point) => {
              const selected = shot.selling_points.includes(point);
              return (
                <button
                  key={point}
                  type="button"
                  onClick={() =>
                    onChange({
                      selling_points: selected
                        ? shot.selling_points.filter((item) => item !== point)
                        : [...shot.selling_points, point],
                    })
                  }
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-[11px] transition",
                    selected
                      ? "border-brand bg-brand-soft text-brand-strong"
                      : "border-hairline text-ink-muted hover:border-brand/40",
                  )}
                >
                  {point}
                </button>
              );
            })}
          </div>
        ) : (
          <p className="mt-1 text-[11px] text-ink-dim">先在上方维护商品卖点，再映射到镜头。</p>
        )}
      </div>
    </div>
  );
}

export function ViralCloneEditor({ taskId }: ViralCloneEditorProps) {
  const { toast } = useToast();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const pendingSeekRef = useRef<{ start: number; end: number } | null>(null);
  const [view, setView] = useState<ViralClonePlanView | null>(null);
  const [plan, setPlan] = useState<ViralClonePlan | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [videoError, setVideoError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [stopAt, setStopAt] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    viralClonePlan(taskId)
      .then((data) => {
        if (cancelled) return;
        setView(data);
        setPlan(data.plan);
        setActiveIndex(data.plan.shots[0]?.index ?? null);
      })
      .catch((cause) => {
        if (!cancelled) setError(errorMessage(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [taskId]);

  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  function update(patch: Partial<ViralClonePlan>) {
    setPlan((current) => (current ? { ...current, ...patch } : current));
    setDirty(true);
  }

  function updateShot(index: number, patch: Partial<ViralClonePlanShot>) {
    setPlan((current) =>
      current
        ? {
            ...current,
            shots: current.shots.map((shot) =>
              shot.index === index ? { ...shot, ...patch } : shot,
            ),
          }
        : current,
    );
    setDirty(true);
  }

  function setSellingPoints(values: string[]) {
    setPlan((current) =>
      current
        ? {
            ...current,
            selling_points: values,
            shots: current.shots.map((shot) => ({
              ...shot,
              selling_points: shot.selling_points.filter((point) => values.includes(point)),
            })),
          }
        : current,
    );
    setDirty(true);
  }

  function onProductChange(value: string) {
    if (!plan || !view) return;
    if (!value) {
      update({ product_id: null });
      return;
    }
    const productId = Number(value);
    const product = view.products.find((item) => item.id === productId);
    if (!product) return;
    const shouldFill = plan.selling_points.length === 0 && product.selling_points.length > 0;
    update({ product_id: product.id });
    if (shouldFill) setSellingPoints(product.selling_points);
  }

  function applyPendingSeek() {
    const video = videoRef.current;
    const pending = pendingSeekRef.current;
    if (!video || !pending) return;
    pendingSeekRef.current = null;
    try {
      video.currentTime = pending.start;
      void video.play().catch(() => undefined);
      setStopAt(pending.end);
    } catch {
      setStopAt(null);
    }
  }

  function seek(shot: ViralClonePlanShot) {
    setActiveIndex(shot.index);
    setVideoError("");
    pendingSeekRef.current = { start: shot.start, end: shot.end };
    const video = videoRef.current;
    if (!video) return;
    if (video.readyState >= 1) {
      applyPendingSeek();
    } else {
      video.load();
    }
  }

  function onTimeUpdate() {
    const video = videoRef.current;
    if (!video || stopAt === null) return;
    if (video.currentTime >= stopAt - 0.02) {
      video.pause();
      try {
        video.currentTime = stopAt;
      } catch {
        // 元数据未就绪时忽略，保留当前帧。
      }
      setStopAt(null);
    }
  }

  async function save() {
    if (!plan) return;
    setSaving(true);
    setError("");
    try {
      const data = await saveViralClonePlan(taskId, plan);
      setView(data);
      setPlan(data.plan);
      setDirty(false);
      toast({
        tone: "success",
        title: "改写方案已保存",
        description: data.run_id ? `已写入 Run #${data.run_id} 的输入` : "已保存为 Run 输入",
      });
    } catch (cause) {
      setError(errorMessage(cause));
      toast({ tone: "error", title: "保存失败", description: errorMessage(cause) });
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <section className="rounded-[14px] border border-hairline bg-surface p-5 sm:p-7">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="mt-4 h-72 w-full" />
      </section>
    );
  }

  if (!view || !plan) {
    return (
      <section className="rounded-[14px] border border-hairline bg-surface p-5 sm:p-7">
        <Link href="/console/records" className="text-[12px] text-brand hover:text-brand-strong">
          ‹ 返回解析记录
        </Link>
        <h1 className="mt-2 text-[20px] font-semibold text-ink-strong">改写方案</h1>
        <p className="mt-3 rounded-[10px] border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800">
          {error || "当前解析记录还不能编辑改写方案，请先生成可用的分镜理解。"}
        </p>
      </section>
    );
  }

  const issues = viralClonePlanReadiness(plan);
  const selectedProduct = view.products.find((item) => item.id === plan.product_id);
  const videoUrl = assetUrl(view.source_url);

  return (
    <section className="rounded-[14px] border border-hairline bg-surface p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href="/console/records" className="text-[12px] text-brand hover:text-brand-strong">
            ‹ 返回解析记录
          </Link>
          <h1 className="mt-2 text-[20px] font-semibold text-ink-strong">改写方案</h1>
          <p className="mt-1 text-[13px] text-ink-muted">
            保留原片结构，替换成你的商品与卖点；保存后作为爆款复刻 Run 的输入。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              "rounded-full px-3 py-1 text-[11px]",
              issues.length
                ? "bg-amber-50 text-amber-700"
                : "bg-emerald-50 text-emerald-700",
            )}
          >
            {issues.length ? "方案待完善" : "方案完整"}
          </span>
          <span className="rounded-full bg-surface-muted px-3 py-1 text-[11px] text-ink-muted">
            {view.saved && view.run_id ? `Run #${view.run_id}` : "尚未保存"}
          </span>
          {view.saved && view.run_id && !dirty ? (
            <Link
              href={`/console/records/viral-clone/${taskId}/keyframes`}
              className="rounded-full bg-brand px-3 py-1 text-[11px] font-medium text-white transition hover:bg-brand-strong"
            >
              关键帧 →
            </Link>
          ) : null}
          <Link
            href={`/console/records/viral-clone/${taskId}/recipe`}
            className="rounded-full bg-surface-muted px-3 py-1 text-[11px] text-ink-muted transition hover:text-brand-strong"
          >
            端到端 Recipe
          </Link>
          {dirty ? (
            <span className="rounded-full bg-warning-soft px-3 py-1 text-[11px] text-warning">
              有未保存修改
            </span>
          ) : null}
          <Button
            type="button"
            variant="brand"
            size="md"
            disabled={saving || (!dirty && view.saved)}
            onClick={() => void save()}
          >
            {saving ? "保存中…" : "保存方案"}
          </Button>
        </div>
      </div>

      <ol className="mt-4 flex flex-wrap items-center gap-1.5 text-[11px]">
        {STAGES.map((stage, index) => (
          <li
            key={stage}
            className={cn(
              "rounded-full px-2.5 py-1",
              index === 1
                ? "bg-brand-soft font-medium text-brand-strong"
                : index < 1
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-surface-muted text-ink-dim",
            )}
          >
            {index < 1 ? "✓ " : ""}
            {stage}
          </li>
        ))}
      </ol>

      {error ? (
        <p className="mt-3 rounded-[10px] border border-danger/30 bg-danger-soft px-3 py-2 text-[12px] text-danger">
          {error}
        </p>
      ) : null}
      {issues.length ? (
        <div className="mt-3 rounded-[10px] border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-5 text-amber-800">
          {issues.map((issue) => (
            <p key={issue}>· {issue}</p>
          ))}
        </div>
      ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="space-y-3">
          <div className="overflow-hidden rounded-[12px] border border-hairline bg-black">
            {videoUrl ? (
              <video
                ref={videoRef}
                src={videoUrl}
                controls
                playsInline
                muted
                className="aspect-[9/16] max-h-[520px] w-full object-contain"
                onLoadedMetadata={() => applyPendingSeek()}
                onTimeUpdate={onTimeUpdate}
                onError={() => setVideoError("原视频加载失败，可返回解析记录查看。")}
              />
            ) : (
              <p className="p-6 text-center text-[12px] text-white/70">该记录没有可播放的原视频</p>
            )}
          </div>
          {videoError ? <p className="text-[11px] text-danger">{videoError}</p> : null}
          <div className="flex flex-wrap gap-1.5">
            {plan.shots.map((shot) => (
              <button
                key={shot.index}
                type="button"
                onClick={() => seek(shot)}
                className={cn(
                  "rounded-full px-2.5 py-1 text-[11px] transition",
                  activeIndex === shot.index
                    ? "bg-brand text-white"
                    : "bg-surface-muted text-ink-muted hover:text-ink",
                )}
              >
                镜 {shot.index} · {clock(shot.start)}
              </button>
            ))}
          </div>
          <p className="text-[11px] leading-5 text-ink-dim">
            原片仅作结构参考；口播、卖点、画面文字都按你的商品重写。当前理解状态：
            {view.insight_status === "ready" ? "已就绪" : "草稿"}
          </p>
        </div>

        <div className="space-y-4">
          <div className="rounded-[12px] border border-hairline bg-surface-muted/30 p-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-[12px] font-medium text-ink-strong">我的商品</label>
                <select
                  value={plan.product_id ?? ""}
                  onChange={(event) => onProductChange(event.target.value)}
                  className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2.5 text-[12px] text-ink outline-none focus:border-brand"
                >
                  <option value="">不绑定商品</option>
                  {view.products.map((product) => (
                    <option key={product.id} value={product.id}>
                      {product.title}
                      {product.status === "archived" ? "（已归档）" : ""}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[10px] text-ink-dim">
                  {selectedProduct
                    ? `卖点来自商品库，可继续修改；共 ${selectedProduct.selling_points.length} 条。`
                    : "选择商品后可一键带入卖点。"}
                </p>
              </div>
              <ChipEditor
                label="商品卖点"
                hint={`${plan.selling_points.length}/20`}
                values={plan.selling_points}
                placeholder="输入卖点后回车"
                onChange={setSellingPoints}
              />
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <ChipEditor
                label="保留什么"
                hint="结构/节奏/动作"
                values={plan.keep}
                placeholder="添加要保留的结构"
                onChange={(values) => update({ keep: values })}
              />
              <ChipEditor
                label="替换什么"
                hint="品类/卖点/价格"
                values={plan.replace}
                placeholder="添加要替换的内容"
                onChange={(values) => update({ replace: values })}
              />
            </div>
            <div className="mt-3">
              <label className="block text-[12px] font-medium text-ink-strong">方案备注</label>
              <textarea
                value={plan.notes}
                maxLength={1000}
                rows={2}
                placeholder="例如：用自家承重测试替换原片暴力测试，价格口播改成日常价"
                onChange={(event) => update({ notes: event.target.value })}
                className="mt-1.5 w-full resize-y rounded-[8px] border border-hairline bg-surface px-2.5 py-2 text-[12px] leading-5 text-ink outline-none focus:border-brand"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            {plan.shots.map((shot) => (
              <ShotCard
                key={shot.index}
                shot={shot}
                points={plan.selling_points}
                active={activeIndex === shot.index}
                onSeek={() => seek(shot)}
                onChange={(patch) => updateShot(shot.index, patch)}
              />
            ))}
            {!plan.shots.length ? (
              <p className="rounded-[10px] border border-dashed border-hairline px-3 py-6 text-center text-[12px] text-ink-dim">
                原片还没有可用分镜，请先回到解析记录生成分镜理解。
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
