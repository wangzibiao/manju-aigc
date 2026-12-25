"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DependencyList,
  type ReactNode,
} from "react";

import { Empty } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage, formatPoints, formatTime, type PointLog } from "@/lib/api";
import { cn } from "@/lib/utils";

const SCENE_LABELS: Record<string, string> = {
  video_script_reverse: "视频文案提取",
  talking_video_reverse: "口播复刻",
  dance_action_reverse: "舞蹈动作",
  drama_script_reverse: "短剧反推",
  commerce_video_reverse: "带货视频",
  image_prompt: "图片提示词",
  image_extract: "图片解析",
  video_prompt: "视频提示词",
  video_extract: "视频解析",
  audio_extract: "音频转文案",
  rewrite: "文案改写",
  commerce_script: "电商脚本",
  video_generate: "视频生成",
  image_generate: "图片生成",
  image_swap: "AI一键换装",
  item_replace: "AI物品替换",
  ecom_gallery: "AI图文带货",
  ecom_plan: "电商视觉方案",
  seeding_article: "AI种草文章",
  viral_replica: "爆款视频复刻",
  copy_generate: "文案生成",
  vision_analyze: "视觉理解",
  asr_transcribe: "音频转写",
  link_parse: "链接解析",
  tts_generate: "语音合成",
  product_analysis: "商品信息分析",
  refine: "提示词优化",
  run_charge: "工作流预扣",
  run_refund: "工作流退回",
  recharge: "点数充值",
  redeem: "卡密兑换",
  refund: "退款返还",
  admin_adjust: "后台调整",
};

export function pointSceneLabel(scene: string): string {
  const raw = scene.trim();
  const refund = raw.startsWith("ai_refund:");
  const key = refund ? raw.slice("ai_refund:".length) : raw.startsWith("ai:") ? raw.slice(3) : raw;
  const label = SCENE_LABELS[key] || SCENE_LABELS[raw] || key;
  if (!label) return raw || "点数变动";
  return refund ? `${label}（退回）` : label;
}

export function pointTypeLabel(type: string): string {
  if (type === "recharge") return "充值";
  if (type === "refund") return "退款";
  return "消费";
}

export function formatSignedPoints(points: number): string {
  if (points > 0) return `+${formatPoints(points)}`;
  return formatPoints(points);
}

export function useAccountLoad<T>(loader: () => Promise<T>, deps: DependencyList = []) {
  const loaderRef = useRef(loader);
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    loaderRef.current = loader;
  });

  useEffect(() => {
    let cancelled = false;
    Promise.resolve()
      .then(() => {
        if (!cancelled) setLoading(true);
        return loaderRef.current();
      })
      .then((value) => {
        if (cancelled) return;
        setData(value);
        setError("");
      })
      .catch((err) => {
        if (cancelled) return;
        setError(errorMessage(err));
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version]);

  const reload = useCallback(() => setVersion((value) => value + 1), []);
  return { data, error, loading, reload };
}

export function AccountHeading({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-[24px] font-semibold tracking-tight text-ink-strong sm:text-[28px]">{title}</h1>
        {description ? <p className="mt-2 text-[13px] leading-6 text-ink-muted">{description}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function AccountPanel({
  title,
  description,
  action,
  children,
  className,
  bodyClassName,
}: {
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn("rounded-[16px] border border-hairline bg-surface shadow-card", className)}>
      {title || action ? (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-ink-strong">{title}</h2>
            {description ? <p className="mt-1 text-[12px] leading-5 text-ink-muted">{description}</p> : null}
          </div>
          {action}
        </header>
      ) : null}
      <div className={cn("px-5 py-4", bodyClassName)}>{children}</div>
    </section>
  );
}

export function PointLogList({
  logs,
  loading,
  error,
  onRetry,
  emptyText = "暂无点数记录",
}: {
  logs: PointLog[];
  loading: boolean;
  error?: string;
  onRetry?: () => void;
  emptyText?: string;
}) {
  if (loading && logs.length === 0) {
    return (
      <div className="space-y-2">
        {[0, 1, 2].map((item) => (
          <Skeleton key={item} className="h-14 w-full" />
        ))}
      </div>
    );
  }

  if (error && logs.length === 0) {
    return (
      <div className="rounded-[12px] border border-dashed border-danger/30 bg-danger-soft/40 px-5 py-6 text-center">
        <p className="text-[13px] text-ink-muted">{error}</p>
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="mt-3 rounded-full border border-danger/30 bg-surface px-4 py-1.5 text-[12px] text-danger"
          >
            重试
          </button>
        ) : null}
      </div>
    );
  }

  if (logs.length === 0) {
    return <Empty title={emptyText} description="完成一次创作或充值后，点数变动会记录在这里。" />;
  }

  return (
    <ul className={cn("divide-y divide-hairline", loading && "opacity-60")}>
      {logs.map((log) => {
        const channel = [log.api_vendor, log.api_config_name].filter(Boolean).join(" · ");
        return (
          <li key={log.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-ink-strong">{pointSceneLabel(log.scene)}</p>
              <p className="mt-1 text-[11px] text-ink-dim">
                {formatTime(log.create_time)}
                {log.remark ? ` · ${log.remark}` : ""}
                {channel ? ` · 上游渠道：${channel}` : ""}
              </p>
            </div>
            <div className="text-right">
              <p
                className={cn(
                  "text-[14px] font-semibold",
                  log.points >= 0 ? "text-success" : "text-ink-strong",
                )}
              >
                {formatSignedPoints(log.points)}
              </p>
              <p className="mt-1 text-[11px] text-ink-dim">余额 {formatPoints(log.balance)}</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
