"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/api/client";
import {
  cancelRun,
  createScenarioRun,
  fetchRunSummary,
  fetchScenarioCatalogItem,
  isRunActive,
  retryRunStep,
  runStatusLabel,
  toCanvasFromRun,
  uploadScenarioMedia,
  type RunSummary,
  type ScenarioCatalogField,
  type ScenarioCatalogItem,
} from "@/lib/api/scenarios";
import { cn } from "@/lib/utils";
import { useAuth } from "./providers";

function statusTone(status: string): string {
  if (status === "succeeded") return "bg-[#f0f9eb] text-[#67c23a]";
  if (status === "failed") return "bg-[#fef0f0] text-[#f56c6c]";
  if (status === "cancelled" || status === "canceled") return "bg-[#f4f4f5] text-[#909399]";
  if (status === "waiting_async" || status === "pending") return "bg-[#fdf6ec] text-[#e6a23c]";
  return "bg-[#ecf5ff] text-[#409eff]";
}

function StatusPill({ status }: { status: string }) {
  return (
    <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium", statusTone(status))}>
      {runStatusLabel(status)}
    </span>
  );
}

function assetUrls(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (typeof item === "string") return item;
      if (item && typeof item === "object") {
        const record = item as Record<string, unknown>;
        const url = record.url ?? record.src ?? record.imageUrl;
        return typeof url === "string" ? url : "";
      }
      return "";
    })
    .filter(Boolean);
}

function OutputView({ output }: { output: unknown }) {
  if (output === null || output === undefined || output === "") {
    return <p className="text-[12px] text-ink-dim">暂无输出</p>;
  }
  if (typeof output !== "object" || Array.isArray(output)) {
    return <pre className="whitespace-pre-wrap break-all text-[12px] text-ink">{String(output)}</pre>;
  }

  const entries = Object.entries(output as Record<string, unknown>);
  return (
    <div className="grid gap-3">
      {entries.map(([key, value]) => {
        const urls = assetUrls(value);
        if (urls.length) {
          return (
            <div key={key} className="grid gap-2">
              <span className="text-[11px] font-medium text-ink-muted">{key}</span>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {urls.map((url) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={url}
                    src={url}
                    alt={`${key} 输出`}
                    className="aspect-square w-full rounded-[8px] border border-hairline object-cover"
                  />
                ))}
              </div>
            </div>
          );
        }
        if (Array.isArray(value)) {
          return (
            <div key={key} className="grid gap-1">
              <span className="text-[11px] font-medium text-ink-muted">{key}</span>
              <ul className="list-disc space-y-0.5 pl-5 text-[12px] leading-5 text-ink">
                {value.map((item, index) => (
                  <li key={index}>{typeof item === "string" ? item : JSON.stringify(item)}</li>
                ))}
              </ul>
            </div>
          );
        }
        if (value && typeof value === "object") {
          return (
            <div key={key} className="grid gap-1">
              <span className="text-[11px] font-medium text-ink-muted">{key}</span>
              <pre className="whitespace-pre-wrap break-all rounded-[8px] bg-surface-muted p-2 text-[12px] text-ink">
                {JSON.stringify(value, null, 2)}
              </pre>
            </div>
          );
        }
        return (
          <div key={key} className="grid gap-1">
            <span className="text-[11px] font-medium text-ink-muted">{key}</span>
            <p className="whitespace-pre-wrap text-[13px] leading-6 text-ink">{String(value)}</p>
          </div>
        );
      })}
    </div>
  );
}

const SHORT_TEXT_FIELDS = new Set(["productName", "platform", "pose", "angle", "style"]);

function FieldControl({
  field,
  value,
  disabled,
  onChange,
}: {
  field: ScenarioCatalogField;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);

  const mediaLabel = field.kind === "video" ? "视频" : field.kind === "audio" ? "音频" : "图片";
  const accept = field.kind === "video" ? "video/*" : field.kind === "audio" ? "audio/*" : "image/*";

  async function upload(file: File) {
    if (uploading) return;
    setUploading(true);
    try {
      const uploaded = await uploadScenarioMedia(file);
      onChange(uploaded.url);
      toast({ tone: "success", title: `${mediaLabel}已上传`, description: uploaded.fileName });
    } catch (cause) {
      toast({
        tone: "warning",
        title: "上传暂不可用",
        description: `${errorMessage(cause)}，仍可直接粘贴${mediaLabel}地址。`,
      });
    } finally {
      setUploading(false);
    }
  }

  if (field.kind === "text") {
    return (
      <textarea
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        rows={SHORT_TEXT_FIELDS.has(field.name) ? 1 : 3}
        className="min-h-[40px] w-full rounded-[9px] border border-hairline bg-surface px-3 py-2 text-[13px] leading-6 text-ink outline-none transition focus:border-brand disabled:opacity-60"
        placeholder={`请输入${field.label}`}
      />
    );
  }

  return (
    <div className="grid gap-2">
      <input
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="h-10 w-full rounded-[9px] border border-hairline bg-surface px-3 text-[13px] text-ink outline-none transition focus:border-brand disabled:opacity-60"
        placeholder={`粘贴${mediaLabel}地址`}
      />
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={disabled || uploading}
          onClick={() => fileRef.current?.click()}
          className="h-8 px-3 text-[12px]"
        >
          {uploading ? "上传中…" : `上传${mediaLabel}`}
        </Button>
        <span className="text-[11px] text-ink-dim">或直接粘贴公网可访问的地址</span>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void upload(file);
        }}
      />
      {field.kind === "image" && value ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={value}
          alt={field.label}
          className="h-28 w-28 rounded-[8px] border border-hairline object-cover"
        />
      ) : null}
    </div>
  );
}

function StepsTimeline({
  run,
  onRetry,
  retrying,
}: {
  run: RunSummary;
  onRetry: (stepKey: string) => void;
  retrying: string;
}) {
  return (
    <ol className="grid gap-2">
      {run.steps.map((step) => (
        <li key={step.id} className="rounded-[10px] border border-hairline bg-surface px-3 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-medium text-ink-strong">{step.stepKey}</span>
              <StatusPill status={step.status} />
              {step.attempt > 1 ? <span className="text-[11px] text-ink-dim">第 {step.attempt} 次</span> : null}
            </div>
            <div className="flex items-center gap-3 text-[11px] text-ink-muted">
              <span>扣 {step.chargedPoints} 积分</span>
              {step.refundedPoints > 0 ? <span>退 {step.refundedPoints}</span> : null}
              {step.status === "failed" ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={Boolean(retrying)}
                  onClick={() => onRetry(step.stepKey)}
                  className="h-7 px-2 text-[11px]"
                >
                  {retrying === step.stepKey ? "重试中…" : "重试"}
                </Button>
              ) : null}
            </div>
          </div>
          {step.error ? <p className="mt-1.5 text-[12px] text-[#f56c6c]">{step.error}</p> : null}
          {step.status === "succeeded" ? (
            <details className="mt-2">
              <summary className="cursor-pointer text-[11px] text-ink-dim">查看步骤输出</summary>
              <div className="mt-2 rounded-[8px] bg-surface-muted p-2">
                <OutputView output={step.output} />
              </div>
            </details>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

export function ScenarioWorkbench({ slug }: { slug: string }) {
  const { requireLogin } = useAuth();
  const { toast } = useToast();
  const router = useRouter();

  const [scenario, setScenario] = useState<ScenarioCatalogItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const [run, setRun] = useState<RunSummary | null>(null);
  const [runError, setRunError] = useState("");
  const [retrying, setRetrying] = useState("");
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError("");
    fetchScenarioCatalogItem(slug)
      .then((item) => {
        if (cancelled) return;
        setScenario(item);
        setValues(
          Object.fromEntries(
            item.inputFields.map((field) => [
              field.name,
              field.defaultValue === undefined || field.defaultValue === null
                ? ""
                : String(field.defaultValue),
            ]),
          ),
        );
      })
      .catch((cause) => {
        if (!cancelled) setLoadError(errorMessage(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [slug]);

  useEffect(() => {
    if (!run || !isRunActive(run.status)) return;
    const timer = window.setTimeout(() => {
      fetchRunSummary(run.id)
        .then((next) => setRun(next))
        .catch((cause) => setRunError(errorMessage(cause)));
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [run]);

  const active = Boolean(run && isRunActive(run.status));
  const locked = running || active;

  const fieldNames = useMemo(
    () => scenario?.inputFields.map((field) => field.name) ?? [],
    [scenario],
  );

  async function runScenario() {
    if (!scenario) return;
    setRunning(true);
    setError("");
    setRunError("");
    setRun(null);
    try {
      const inputs = Object.fromEntries(fieldNames.map((name) => [name, (values[name] ?? "").trim()]));
      const created = await createScenarioRun({
        scenarioSlug: scenario.slug,
        inputs,
        idempotencyKey: crypto.randomUUID(),
      });
      setRun(created);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setRunning(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!scenario || running) return;
    const missing = scenario.inputFields.filter(
      (field) => field.required && !(values[field.name] ?? "").trim(),
    );
    if (missing.length) {
      setError(`请填写：${missing.map((field) => field.label).join("、")}`);
      return;
    }
    if (!requireLogin(() => void runScenario())) return;
    void runScenario();
  }

  async function retry(stepKey: string) {
    if (!run || retrying) return;
    setRetrying(stepKey);
    setRunError("");
    try {
      setRun(await retryRunStep(run.id, stepKey));
    } catch (cause) {
      setRunError(errorMessage(cause));
    } finally {
      setRetrying("");
    }
  }

  async function cancel() {
    if (!run) return;
    setRunError("");
    try {
      setRun(await cancelRun(run.id));
    } catch (cause) {
      setRunError(errorMessage(cause));
    }
  }

  async function importToCanvas() {
    if (!run || importing) return;
    setImporting(true);
    setRunError("");
    try {
      const project = await toCanvasFromRun(run.id, scenario ? `${scenario.title} · 精调` : undefined);
      toast({
        tone: "success",
        title: "已转为可编辑画布",
        description: `${project.nodeCount} 个节点，可继续调整后重跑。`,
      });
      router.push(`/projects/${project.projectId}`);
    } catch (cause) {
      setRunError(errorMessage(cause));
      setImporting(false);
    }
  }

  return (
    <div className="mx-auto max-w-[1080px]">
      <div className="mb-4 flex items-center gap-2 text-[12px] text-ink-muted">
        <Link href="/console/scenarios" className="transition hover:text-brand-strong">
          场景方案
        </Link>
        <span className="text-ink-dim">/</span>
        <span className="text-ink">{scenario?.title || slug}</span>
      </div>

      {loadError ? (
        <div className="rounded-[10px] border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-600">
          {loadError}
        </div>
      ) : null}

      {loading ? (
        <div className="h-[320px] animate-pulse rounded-[14px] border border-hairline bg-surface-muted" />
      ) : scenario ? (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr),minmax(0,1fr)]">
          <form
            onSubmit={submit}
            className="rounded-[14px] border border-hairline bg-surface p-5"
          >
            <div>
              <h1 className="text-[18px] font-semibold text-ink-strong">{scenario.title}</h1>
              <p className="mt-1 text-[12px] leading-5 text-ink-muted">
                {scenario.subtitle || "按场景编排自动完成多步骤创作"}
              </p>
            </div>

            <div className="mt-4 grid gap-4">
              {scenario.inputFields.map((field) => (
                <label key={field.name} className="grid gap-1.5">
                  <span className="text-[13px] font-medium text-ink">
                    {field.label}
                    {field.required ? <span className="ml-0.5 text-[#f56c6c]">*</span> : null}
                  </span>
                  <FieldControl
                    field={field}
                    value={values[field.name] ?? ""}
                    disabled={locked}
                    onChange={(value) => setValues((prev) => ({ ...prev, [field.name]: value }))}
                  />
                </label>
              ))}
            </div>

            {error ? <p className="mt-3 text-[12px] text-[#f56c6c]">{error}</p> : null}

            <div className="mt-5 flex flex-wrap items-center gap-3">
              <Button type="submit" variant="brand" disabled={locked} className="h-10 px-5 text-[13px]">
                {running ? "创建运行…" : active ? "运行中…" : "开始生成"}
              </Button>
              {active ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void cancel()}
                  className="h-10 px-4 text-[13px]"
                >
                  取消运行
                </Button>
              ) : null}
              <span className="text-[12px] text-ink-muted">
                {scenario.maxPoints > 0 ? `点数上限 ${scenario.maxPoints}` : "按实际消耗扣点"}
              </span>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-hairline pt-3 text-[11px] text-ink-dim">
              <span>流程：</span>
              {scenario.steps.map((step, index) => (
                <span key={step.stepKey} className="flex items-center gap-1.5">
                  {index > 0 ? <span>→</span> : null}
                  <span className="rounded bg-surface-muted px-1.5 py-0.5 text-ink-muted">{step.label}</span>
                </span>
              ))}
            </div>
          </form>

          <section className="rounded-[14px] border border-hairline bg-surface p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[15px] font-semibold text-ink-strong">运行结果</h2>
              {run ? (
                <div className="flex items-center gap-2 text-[11px] text-ink-muted">
                  <StatusPill status={run.status} />
                  <span>#{run.id}</span>
                </div>
              ) : null}
            </div>

            {runError ? <p className="mt-2 text-[12px] text-[#f56c6c]">{runError}</p> : null}

            {!run ? (
              <p className="mt-6 text-[12px] text-ink-dim">填写上方输入后点击「开始生成」。</p>
            ) : (
              <div className="mt-4 grid gap-4">
                {run.error ? (
                  <p className="rounded-[8px] bg-red-50 px-3 py-2 text-[12px] text-[#f56c6c]">{run.error}</p>
                ) : null}

                {run.status === "succeeded" ? (
                  <div className="rounded-[10px] border border-hairline p-3">
                    <p className="mb-2 text-[11px] font-medium text-ink-muted">最终输出</p>
                    <OutputView output={run.output} />
                  </div>
                ) : null}

                {run.steps.some((step) => step.status === "succeeded") ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={importing}
                      onClick={() => void importToCanvas()}
                      className="h-8 px-3 text-[12px]"
                    >
                      {importing ? "转换中…" : "转为可编辑画布"}
                    </Button>
                    <span className="text-[11px] text-ink-dim">
                      把已生成的输入与步骤结果转成自由画布，继续调整后重跑
                    </span>
                  </div>
                ) : null}

                <div className="grid gap-2">
                  <p className="text-[11px] font-medium text-ink-muted">
                    步骤（预估 {run.estimatePoints} / 实扣 {run.actualPoints} 积分）
                  </p>
                  <StepsTimeline run={run} onRetry={(key) => void retry(key)} retrying={retrying} />
                </div>

                {run.ledger.length ? (
                  <details>
                    <summary className="cursor-pointer text-[11px] text-ink-dim">计费明细</summary>
                    <ul className="mt-2 space-y-1 text-[11px] text-ink-muted">
                      {run.ledger.map((entry) => (
                        <li key={entry.id} className="flex justify-between gap-2">
                          <span>{entry.remark || entry.entryType}</span>
                          <span className={entry.points >= 0 ? "text-[#f56c6c]" : "text-[#67c23a]"}>
                            {entry.points >= 0 ? `-${entry.points}` : `+${Math.abs(entry.points)}`}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </div>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
}
