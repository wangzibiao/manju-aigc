"use client";

import { useState } from "react";

import { errorMessage } from "@/lib/api/client";
import { vendorLabelForProvider } from "@/lib/provider-labels";
import {
  RUN_ANOMALY_LABELS,
  cancelAdminRun,
  fetchAdminRunDetail,
  fetchAdminRunScenarioOptions,
  fetchAdminRuns,
  retryAdminRun,
  type AdminRunDetail,
  type AdminRunFilters,
  type AdminRunListItem,
  type AdminRunMetrics,
  type RunAnomaly,
} from "@/lib/api/admin-runs";

import {
  AdminBadge,
  AdminButton,
  AdminEmpty,
  AdminField,
  AdminPagination,
  AdminPanel,
  AdminTable,
  Td,
  Th,
  confirmAction,
  inputClass,
  useAdminCan,
  useAdminLoad,
  useAdminToast,
} from "../ui";

const STATUS_OPTIONS = [
  { value: "", label: "全部状态" },
  { value: "queued", label: "排队中" },
  { value: "running", label: "执行中" },
  { value: "succeeded", label: "已成功" },
  { value: "failed", label: "已失败" },
  { value: "canceled", label: "已取消" },
];

const STATUS_META: Record<string, { label: string; tone: "blue" | "green" | "gray" | "red" | "orange" }> = {
  queued: { label: "排队中", tone: "gray" },
  running: { label: "执行中", tone: "blue" },
  succeeded: { label: "已成功", tone: "green" },
  failed: { label: "已失败", tone: "red" },
  canceled: { label: "已取消", tone: "gray" },
};

const STEP_STATUS_META: Record<string, { label: string; tone: "blue" | "green" | "gray" | "red" | "orange" }> = {
  pending: { label: "待执行", tone: "gray" },
  running: { label: "执行中", tone: "blue" },
  waiting_async: { label: "等待异步", tone: "orange" },
  succeeded: { label: "成功", tone: "green" },
  failed: { label: "失败", tone: "red" },
  canceled: { label: "已取消", tone: "gray" },
  skipped: { label: "已跳过", tone: "gray" },
  stale: { label: "待重跑", tone: "orange" },
};

const ERROR_KIND_LABELS: Record<string, string> = {
  billing: "计费配置",
  timeout: "超时",
  input: "输入校验",
  provider: "供应商",
  balance: "点数余额",
  execution: "执行异常",
};

const RED_ANOMALIES = new Set<RunAnomaly>(["failed", "points_mismatch", "cost_mismatch", "refund_missing"]);

type FilterForm = {
  status: string;
  userId: string;
  scenarioId: string;
  from: string;
  to: string;
  anomalyOnly: boolean;
};

const EMPTY_FORM: FilterForm = {
  status: "",
  userId: "",
  scenarioId: "",
  from: "",
  to: "",
  anomalyOnly: false,
};

function toServerFilters(form: FilterForm): AdminRunFilters {
  const userId = Number(form.userId);
  const scenarioId = Number(form.scenarioId);
  return {
    status: form.status || undefined,
    userId: Number.isInteger(userId) && userId > 0 ? userId : undefined,
    scenarioId: Number.isInteger(scenarioId) && scenarioId > 0 ? scenarioId : undefined,
    from: form.from || undefined,
    to: form.to || undefined,
    anomalyOnly: form.anomalyOnly,
  };
}

function formatTime(value: string | null): string {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString("zh-CN", { hour12: false });
}

function formatDuration(seconds: number | null): string {
  if (seconds === null) return "-";
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes}m${rest ? `${rest}s` : ""}`;
}

function formatRate(value: number | null): string {
  return value === null ? "-" : `${(value * 100).toFixed(1)}%`;
}

function formatMoney(value: number | string | null): string {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? `¥${parsed.toFixed(4)}` : "-";
}

function statusBadge(status: string) {
  const meta = STATUS_META[status] ?? { label: status || "-", tone: "gray" as const };
  return <AdminBadge tone={meta.tone}>{meta.label}</AdminBadge>;
}

function AnomalyBadges({ anomalies }: { anomalies: RunAnomaly[] }) {
  if (!anomalies.length) return <span className="text-[12px] text-[#7b8698]">正常</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {anomalies.map((code) => (
        <AdminBadge key={code} tone={RED_ANOMALIES.has(code) ? "red" : "orange"}>
          {RUN_ANOMALY_LABELS[code] ?? code}
        </AdminBadge>
      ))}
    </div>
  );
}

function MetricCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-[#e4e9f2] bg-[#fbfcfe] px-4 py-3">
      <div className="text-[12px] text-[#7b8698]">{label}</div>
      <div className="mt-1 text-[20px] font-semibold text-[#101828]">{value}</div>
      {hint ? <div className="mt-0.5 text-[11px] text-[#b9c4d4]">{hint}</div> : null}
    </div>
  );
}

function MetricsGrid({ metrics }: { metrics: AdminRunMetrics }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
      <MetricCard label="扫描运行" value={String(metrics.scannedRuns)} hint={metrics.truncated ? `仅最近 ${metrics.scannedRuns} 条` : "全量"} />
      <MetricCard label="成功率" value={formatRate(metrics.successRate)} hint={`${metrics.succeededRuns}/${metrics.settledRuns} 已结束`} />
      <MetricCard label="失败 / 取消" value={`${metrics.failedRuns} / ${metrics.canceledRuns}`} hint={`执行中 ${metrics.activeRuns}`} />
      <MetricCard label="平均耗时" value={formatDuration(metrics.avgDurationSec)} hint="已结束运行" />
      <MetricCard label="平均点数" value={metrics.avgActualPoints === null ? "-" : String(metrics.avgActualPoints)} hint="成功运行实扣" />
      <MetricCard label="步骤成功率" value={formatRate(metrics.stepSuccessRate)} hint={`${metrics.stepSucceeded}/${metrics.stepTotal} 步`} />
      <MetricCard label="退款率" value={formatRate(metrics.refundRate)} hint={`退 ${metrics.pointsRefunded} / 扣 ${metrics.pointsCharged}`} />
      <MetricCard
        label="异常运行"
        value={String(metrics.flaggedRuns)}
        hint={`计费缺失 ${formatRate(metrics.billingMissingRate)} · 异步超时 ${metrics.asyncTimeoutSteps}`}
      />
    </div>
  );
}

function JsonBlock({ title, value }: { title: string; value: unknown }) {
  return (
    <details className="rounded-lg border border-[#e4e9f2] bg-[#fbfcfe] px-3 py-2">
      <summary className="cursor-pointer text-[12px] font-medium text-[#2563eb]">{title}</summary>
      <pre className="mt-2 max-h-[320px] overflow-auto whitespace-pre-wrap break-all text-[12px] leading-5 text-[#4b5563]">
        {JSON.stringify(value ?? null, null, 2)}
      </pre>
    </details>
  );
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function EcomMainImageTrace({ detail }: { detail: AdminRunDetail }) {
  const output = recordOf(detail.run.output);
  const trace = recordOf(output.planning_trace);
  const shots = Array.isArray(output.shots) ? output.shots.map(recordOf) : [];
  const isMainImageRun = detail.run.recipeKey === "products:main_image_suite";
  if (!isMainImageRun) return null;

  const source = textOf(trace.source);
  const plannerCalls = detail.modelCalls.filter(
    (call) => call.capability === "text.generate" || call.stepKey === "ecom_plan",
  );

  return (
    <div className="space-y-3 rounded-xl border border-[#c7d7fe] bg-[#f8faff] p-4">
      <div>
        <h3 className="text-[14px] font-semibold text-[#101828]">电商主图规划与生成追踪</h3>
        <p className="mt-1 text-[12px] text-[#667085]">
          从规划 Skill、商品输入到每张图最终提交的提示词和模型渠道。
        </p>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-lg border border-[#e4e9f2] bg-white p-3 text-[12px] leading-5">
          <p className="font-semibold text-[#101828]">规划来源</p>
          <p className="mt-1">
            {source === "skill"
              ? `${textOf(trace.skillSlug)} · v${String(trace.skillVersion ?? "-")} · Skill #${String(trace.skillVersionId ?? "-")}`
              : source === "legacy_prompt"
                ? "旧版固定提示词（兼容路径）"
                : source === "fallback"
                  ? "本地模板兜底"
                  : "运行记录中没有规划来源信息"}
          </p>
          <p>能力场景：{textOf(trace.capabilityScene) || "-"}</p>
          {textOf(trace.note) ? <p className="mt-1 text-[#b54708]">说明：{textOf(trace.note)}</p> : null}
          {textOf(trace.systemPrompt) ? (
            <details className="mt-2 rounded border border-[#e4e9f2] p-2">
              <summary className="cursor-pointer font-medium text-[#2563eb]">规划系统提示词</summary>
              <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words">{textOf(trace.systemPrompt)}</pre>
            </details>
          ) : null}
          {textOf(trace.userPrompt) ? (
            <details className="mt-2 rounded border border-[#e4e9f2] p-2">
              <summary className="cursor-pointer font-medium text-[#2563eb]">本次渲染后的规划输入</summary>
              <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words">{textOf(trace.userPrompt)}</pre>
            </details>
          ) : null}
        </div>

        <div className="rounded-lg border border-[#e4e9f2] bg-white p-3 text-[12px]">
          <p className="font-semibold text-[#101828]">规划模型调用</p>
          {plannerCalls.length ? (
            <div className="mt-2 space-y-2">
              {plannerCalls.map((call) => (
                <div key={call.id} className="rounded border border-[#edf0f5] p-2">
                  <p className="font-medium text-[#344054]">
                    {[call.api_vendor || vendorLabelForProvider(call.provider), call.api_config_name, call.model]
                      .filter(Boolean)
                      .join(" · ") || call.provider || "模型调用"}
                  </p>
                  <p className="mt-0.5 text-[#667085]">
                    {call.status} · {call.units} {call.unitLabel} · {formatMoney(call.rawCost)} · {call.latencyMs}ms
                  </p>
                  {call.error ? <p className="mt-1 text-[#b42318]">{call.error}</p> : null}
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-[#98a2b3]">没有规划模型调用记录，可能走了本地模板兜底。</p>
          )}
          {trace.rawOutput !== undefined ? <JsonBlock title="规划模型原始输出" value={trace.rawOutput} /> : null}
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-[13px] font-semibold text-[#101828]">逐张最终生图请求（{shots.length} 张）</p>
        {shots.length ? shots.map((shot, index) => {
          const generation = recordOf(shot.generation_trace);
          const references = Array.isArray(generation.reference_urls) ? generation.reference_urls : [];
          return (
            <details key={textOf(shot.key) || index} className="rounded-lg border border-[#e4e9f2] bg-white px-3 py-2">
              <summary className="cursor-pointer text-[12px] font-medium text-[#2563eb]">
                {index + 1}. {textOf(shot.title) || textOf(shot.role) || `镜头 ${index + 1}`}
                {textOf(generation.api_vendor || generation.provider)
                  ? ` · ${textOf(generation.api_vendor || generation.provider)}`
                  : " · 尚未提交生成"}
                {textOf(generation.model) ? ` / ${textOf(generation.model)}` : ""}
              </summary>
              <div className="mt-2 space-y-1 text-[12px] leading-5 text-[#475467]">
                <p>生成任务：{generation.task_id ? `#${String(generation.task_id)}` : "尚未提交"} · {textOf(generation.state) || textOf(shot.status) || "-"}</p>
                <p>
                  渠道：{textOf(generation.api_config_name) || "-"}
                  {generation.api_config_id ? `（配置 #${String(generation.api_config_id)}）` : ""}
                  · 协议：{textOf(generation.protocol) || "自动识别"}
                </p>
                <p>参考素材：{references.length} 张</p>
                {textOf(generation.prompt || shot.prompt) ? (
                  <details className="mt-2 rounded border border-[#edf0f5] p-2">
                    <summary className="cursor-pointer font-medium text-[#2563eb]">最终正向提示词</summary>
                    <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words">{textOf(generation.prompt || shot.prompt)}</pre>
                  </details>
                ) : null}
                {textOf(generation.negative_prompt || shot.negative_prompt) ? (
                  <details className="mt-2 rounded border border-[#edf0f5] p-2">
                    <summary className="cursor-pointer font-medium text-[#2563eb]">最终负向提示词</summary>
                    <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words">{textOf(generation.negative_prompt || shot.negative_prompt)}</pre>
                  </details>
                ) : null}
                {Object.keys(recordOf(generation.options)).length ? (
                  <JsonBlock title="实际提交参数" value={generation.options} />
                ) : null}
              </div>
            </details>
          );
        }) : <AdminEmpty>此运行没有镜头输出</AdminEmpty>}
      </div>
    </div>
  );
}

function downloadDiagnostics(detail: AdminRunDetail): void {
  const payload = { exportedAt: new Date().toISOString(), ...detail };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `run-${detail.run.id}-diagnostics.json`;
  anchor.click();
  URL.revokeObjectURL(url);
}

function RunDetailPanel({
  detail,
  busy,
  onRefresh,
}: {
  detail: AdminRunDetail;
  busy: string;
  onRefresh: () => void;
}) {
  const notify = useAdminToast();
  const canRetry = useAdminCan("runs:retry");
  const canCancel = useAdminCan("runs:cancel");
  const [action, setAction] = useState("");
  const [actionError, setActionError] = useState("");

  const run = detail.run;
  const runningStep = detail.steps.find((step) => step.status === "running");
  const hasStale = detail.steps.some((step) => step.status === "stale");
  const canCancelRun = canCancel && (run.status === "queued" || run.status === "running") && !runningStep;

  async function runAction(key: string, fn: () => Promise<unknown>, success: string) {
    setAction(key);
    setActionError("");
    try {
      await fn();
      notify(success, "success");
      onRefresh();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setAction("");
    }
  }

  function retry(stepKey: string, status: string) {
    let confirmRecharge = false;
    if (status === "succeeded") {
      if (!confirmAction(`重跑步骤「${stepKey}」会再次扣费，并把下游标记为待重跑。确认继续？`)) return;
      confirmRecharge = true;
    }
    void runAction(
      `retry:${stepKey}`,
      () => retryAdminRun(run.id, { stepKey, confirmRecharge }),
      "已提交重试",
    );
  }

  function continueDownstream() {
    if (!confirmAction("确认把全部待重跑的下游步骤恢复为待执行？")) return;
    void runAction("continue", () => retryAdminRun(run.id, { continueDownstream: true }), "已恢复下游步骤");
  }

  function cancel() {
    if (!confirmAction("取消后未执行步骤不扣点，等待中的异步任务会取消并退回点数。确认取消？")) return;
    void runAction("cancel", () => cancelAdminRun(run.id), "运行已取消");
  }

  return (
    <div className="space-y-4">
      <AdminPanel
        title={`运行详情 #${run.id}`}
        description={`${run.scenarioTitle || run.recipeKey || run.kind} · 用户 ${run.userLabel}（#${run.userId}）`}
        bodyClassName="space-y-4 p-5"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {statusBadge(run.status)}
            {canCancelRun ? (
              <AdminButton size="sm" variant="ghost" disabled={Boolean(action) || Boolean(busy)} onClick={cancel}>
                取消运行
              </AdminButton>
            ) : null}
            {canRetry && hasStale ? (
              <AdminButton size="sm" variant="ghost" disabled={Boolean(action) || Boolean(busy)} onClick={continueDownstream}>
                恢复下游
              </AdminButton>
            ) : null}
            <AdminButton size="sm" variant="ghost" onClick={() => downloadDiagnostics(detail)}>
              导出诊断
            </AdminButton>
          </div>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <AnomalyBadges anomalies={detail.anomalies} />
          {run.errorKind ? <AdminBadge tone="orange">{ERROR_KIND_LABELS[run.errorKind] ?? run.errorKind}</AdminBadge> : null}
        </div>

        {actionError ? (
          <div className="rounded-lg border border-[#fecdca] bg-[#fef3f2] px-3 py-2 text-[13px] text-[#d92d20]">{actionError}</div>
        ) : null}
        {run.error ? (
          <div className="rounded-lg border border-[#fecdca] bg-[#fef3f2] px-3 py-2 text-[13px] leading-6 text-[#b42318]">
            {run.error}
          </div>
        ) : null}

        <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-[13px] text-[#4b5563] md:grid-cols-4">
          <div>预估点数：<span className="text-[#101828]">{run.estimatePoints}</span></div>
          <div>实扣点数：<span className="font-semibold text-[#101828]">{run.actualPoints}</span></div>
          <div>记录成本：<span className="text-[#101828]">{formatMoney(run.actualCost)}</span></div>
          <div>模型成本：<span className="text-[#101828]">{formatMoney(detail.reconciliation.modelCost)}</span></div>
          <div>入口类型：<span className="text-[#101828]">{run.kind}</span></div>
          <div>状态版本：<span className="text-[#101828]">{run.scenarioSlug || "-"}</span></div>
          <div>耗时：<span className="text-[#101828]">{formatDuration(run.durationSec)}</span></div>
          <div>创建时间：<span className="text-[#101828]">{formatTime(run.createTime)}</span></div>
          <div>开始时间：<span className="text-[#101828]">{formatTime(run.startedAt)}</span></div>
          <div>结束时间：<span className="text-[#101828]">{formatTime(run.finishedAt)}</span></div>
          <div>取消时间：<span className="text-[#101828]">{formatTime(run.canceledAt)}</span></div>
          <div>幂等键：<span className="text-[#101828]">{run.idempotencyKey || "-"}</span></div>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-[#e4e9f2] px-4 py-3 text-[13px]">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-medium text-[#101828]">点数对账</span>
              <AdminBadge tone={detail.reconciliation.pointsOk ? "green" : "red"}>
                {detail.reconciliation.pointsOk ? "已平" : "不平"}
              </AdminBadge>
            </div>
            <div className="text-[#4b5563]">
              runs.actual_points = {detail.reconciliation.actualPoints}，流水净额 = {detail.reconciliation.ledgerNet}
              （扣 {detail.reconciliation.ledgerCharged} / 退 {detail.reconciliation.ledgerRefunded}）
            </div>
          </div>
          <div className="rounded-xl border border-[#e4e9f2] px-4 py-3 text-[13px]">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-medium text-[#101828]">成本对账</span>
              <AdminBadge tone={detail.reconciliation.costOk ? "green" : "red"}>
                {detail.reconciliation.costOk ? "已平" : "不平"}
              </AdminBadge>
            </div>
            <div className="text-[#4b5563]">
              runs.actual_cost = {formatMoney(detail.reconciliation.actualCost)}，model_calls.raw_cost 合计 ={" "}
              {formatMoney(detail.reconciliation.modelCost)}
            </div>
            {detail.costSummary.calls > 0 ? (
              <div className="mt-2 text-[12px] leading-5 text-[#6b7280]">
                共 {detail.costSummary.calls} 次调用
                {detail.costSummary.failedCalls > 0 ? `（失败 ${detail.costSummary.failedCalls}）` : ""}
                {detail.costSummary.byCapability.map((item) => (
                  <span key={item.capability} className="ml-1">
                    · {item.capability} {item.calls} 次 {formatMoney(item.costCents / 100)}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </div>

        <EcomMainImageTrace detail={detail} />

        <div className="space-y-3">
          <div className="text-[14px] font-semibold text-[#101828]">步骤时间线</div>
          {detail.steps.length === 0 ? <AdminEmpty>没有步骤记录</AdminEmpty> : null}
          {detail.steps.map((step) => {
            const meta = STEP_STATUS_META[step.status] ?? { label: step.status, tone: "gray" as const };
            const retryable = canRetry && ["failed", "canceled", "stale", "succeeded"].includes(step.status);
            return (
              <div key={step.id} className="rounded-xl border border-[#e4e9f2] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-semibold text-[#101828]">
                      {step.orderIndex + 1}. {step.stepKey}
                    </span>
                    <AdminBadge tone={meta.tone}>{meta.label}</AdminBadge>
                    <span className="text-[12px] text-[#7b8698]">
                      第 {step.attempt}/{step.maxAttempts} 次 · {formatDuration(step.durationSec)}
                    </span>
                    {step.errorKind ? <AdminBadge tone="orange">{ERROR_KIND_LABELS[classifyKind(step.errorKind)] ?? step.errorKind}</AdminBadge> : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[12px] text-[#7b8698]">
                      点 {step.estimatedPoints} · 扣 {step.chargedPoints} · 退 {step.refundedPoints}
                    </span>
                    {step.ledger.ok ? (
                      <AdminBadge tone="green">账平</AdminBadge>
                    ) : (
                      <AdminBadge tone="red">账差 {step.ledger.ledgerNet}/{step.ledger.expected}</AdminBadge>
                    )}
                    {retryable ? (
                      <AdminButton
                        size="sm"
                        variant="ghost"
                        disabled={Boolean(action) || Boolean(busy)}
                        onClick={() => retry(step.stepKey, step.status)}
                      >
                        {step.status === "succeeded" ? "重跑（再扣费）" : "重试"}
                      </AdminButton>
                    ) : null}
                  </div>
                </div>

                {step.error ? (
                  <div className="mt-2 rounded-lg bg-[#fef3f2] px-3 py-2 text-[12px] leading-5 text-[#b42318]">{step.error}</div>
                ) : null}

                <div className="mt-3 flex flex-wrap gap-2 text-[12px] text-[#7b8698]">
                  <span>开始 {formatTime(step.startedAt)}</span>
                  <span>结束 {formatTime(step.finishedAt)}</span>
                  {step.aiTaskId ? <span>异步任务 #{step.aiTaskId}</span> : null}
                </div>

                <div className="mt-3 space-y-2">
                  <JsonBlock title="价格快照" value={step.priceSnapshot} />
                  {step.promptSnapshot ? (
                    <details className="rounded-lg border border-[#e4e9f2] bg-[#fbfcfe] px-3 py-2">
                      <summary className="cursor-pointer text-[12px] font-medium text-[#2563eb]">Prompt 快照</summary>
                      <pre className="mt-2 max-h-[280px] overflow-auto whitespace-pre-wrap break-words text-[12px] leading-5 text-[#4b5563]">
                        {step.promptSnapshot}
                      </pre>
                    </details>
                  ) : null}
                  <details className="rounded-lg border border-[#e4e9f2] bg-[#fbfcfe] px-3 py-2">
                    <summary className="cursor-pointer text-[12px] font-medium text-[#2563eb]">输入 / 输出快照</summary>
                    <div className="mt-2 grid gap-2 md:grid-cols-2">
                      <pre className="max-h-[260px] overflow-auto whitespace-pre-wrap break-all text-[12px] leading-5 text-[#4b5563]">
                        {JSON.stringify(step.inputSnapshot ?? {}, null, 2)}
                      </pre>
                      <pre className="max-h-[260px] overflow-auto whitespace-pre-wrap break-all text-[12px] leading-5 text-[#4b5563]">
                        {JSON.stringify(step.outputSnapshot ?? {}, null, 2)}
                      </pre>
                    </div>
                  </details>
                  {step.modelCalls.length ? (
                    <div className="overflow-hidden rounded-lg border border-[#e4e9f2]">
                      <table className="w-full text-[12px]">
                        <thead>
                          <tr className="bg-[#f7f9fc] text-left text-[#7b8698]">
                            <th className="px-3 py-2">能力</th>
                            <th className="px-3 py-2">上游渠道 / 模型</th>
                            <th className="px-3 py-2">状态</th>
                            <th className="px-3 py-2">用量</th>
                            <th className="px-3 py-2">成本</th>
                            <th className="px-3 py-2">耗时</th>
                          </tr>
                        </thead>
                        <tbody>
                          {step.modelCalls.map((call) => (
                            <tr key={call.id} className="border-t border-[#f1f4f8] text-[#4b5563]">
                              <td className="px-3 py-2">{call.capability || "-"}</td>
                              <td className="px-3 py-2">
                                {[call.api_vendor || vendorLabelForProvider(call.provider || ""), call.api_config_name]
                                  .filter(Boolean)
                                  .join(" · ") || call.provider || "-"}
                                <span className="block text-[11px] text-[#98a2b3]">
                                  {call.model || "-"}
                                  {call.provider ? ` · ${call.provider}` : ""}
                                </span>
                              </td>
                              <td className="px-3 py-2">{call.status === "succeeded" ? "成功" : call.status}</td>
                              <td className="px-3 py-2">{call.units} {call.unitLabel}</td>
                              <td className="px-3 py-2">{formatMoney(call.rawCost)}</td>
                              <td className="px-3 py-2">{call.latencyMs}ms</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>

        <div className="space-y-3">
          <div className="text-[14px] font-semibold text-[#101828]">点数流水</div>
          {detail.pointLogs.length === 0 ? (
            <AdminEmpty>没有点数流水</AdminEmpty>
          ) : (
            <AdminTable minWidth={920}>
              <thead>
                <tr>
                  <Th>时间</Th>
                  <Th>场景</Th>
                  <Th>类型</Th>
                  <Th>上游渠道</Th>
                  <Th>点数</Th>
                  <Th>余额</Th>
                  <Th>步骤</Th>
                  <Th>幂等键</Th>
                </tr>
              </thead>
              <tbody>
                {detail.pointLogs.map((log) => (
                  <tr key={log.id}>
                    <Td>{formatTime(log.createTime)}</Td>
                    <Td>{log.scene || "-"}</Td>
                    <Td>{log.entryType || "-"}</Td>
                    <Td className="text-[12px] text-[#667085]">
                      {[log.api_vendor, log.api_config_name].filter(Boolean).join(" · ") || "-"}
                    </Td>
                    <Td className={log.points < 0 ? "text-[#d92d20]" : "text-[#067647]"}>{log.points}</Td>
                    <Td>{log.balance}</Td>
                    <Td>{log.runStepId ? `#${log.runStepId}` : "-"}</Td>
                    <Td className="max-w-[220px] truncate">{log.idempotencyKey || "-"}</Td>
                  </tr>
                ))}
              </tbody>
            </AdminTable>
          )}
        </div>

        <div className="grid gap-2 md:grid-cols-3">
          <JsonBlock title="运行输入" value={run.inputs} />
          <JsonBlock title="运行输出" value={run.output} />
          <JsonBlock title="价格快照" value={run.pricingSnapshot} />
          <JsonBlock title="Manifest 快照" value={run.manifestSnapshot} />
        </div>
      </AdminPanel>
    </div>
  );
}

function classifyKind(errorKind: string): string {
  const kind = errorKind.toUpperCase();
  if (kind.includes("BILLING")) return "billing";
  if (kind.includes("INSUFFICIENT_POINTS")) return "balance";
  if (kind.includes("TIMEOUT") || kind.includes("DEADLINE") || kind.includes("EXPIRED")) return "timeout";
  if (kind.includes("INVALID") || kind.includes("SCHEMA") || kind.includes("VALIDATION")) return "input";
  return "execution";
}

function RunRow({ item, onOpen }: { item: AdminRunListItem; onOpen: () => void }) {
  return (
    <tr className="cursor-pointer transition hover:bg-[#f7f9fc]" onClick={onOpen}>
      <Td className="font-medium text-[#2563eb]">#{item.id}</Td>
      <Td>
        <div className="text-[#101828]">{item.userLabel}</div>
        <div className="text-[11px] text-[#7b8698]">#{item.userId}</div>
      </Td>
      <Td>
        <div className="max-w-[180px] truncate text-[#101828]">{item.service || "-"}</div>
        <div className="text-[11px] text-[#7b8698]">{item.scenarioSlug || item.kind}</div>
      </Td>
      <Td>{statusBadge(item.status)}</Td>
      <Td>
        <span className="text-[#4b5563]">
          {item.stepSucceeded}/{item.stepTotal}
        </span>
        {item.stepFailed ? <span className="ml-1 text-[#d92d20]">失败 {item.stepFailed}</span> : null}
        {item.stepWaiting ? <span className="ml-1 text-[#b54708]">等待 {item.stepWaiting}</span> : null}
      </Td>
      <Td>
        <span className="text-[#7b8698]">{item.estimatePoints}</span>
        <span className="mx-1 text-[#b9c4d4]">→</span>
        <span className="font-medium text-[#101828]">{item.actualPoints}</span>
      </Td>
      <Td>
        <div className="text-[12px] text-[#4b5563]">{formatMoney(item.actualCost)}</div>
        <div className="text-[11px] text-[#7b8698]">模型 {formatMoney(item.modelCost)}</div>
      </Td>
      <Td>{formatDuration(item.durationSec)}</Td>
      <Td>{formatTime(item.createTime)}</Td>
      <Td>
        <AnomalyBadges anomalies={item.anomalies} />
      </Td>
    </tr>
  );
}

export function RunSection() {
  const notify = useAdminToast();
  const [form, setForm] = useState<FilterForm>(EMPTY_FORM);
  const [applied, setApplied] = useState<FilterForm>(EMPTY_FORM);
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detailVersion, setDetailVersion] = useState(0);

  const appliedKey = JSON.stringify(applied);
  const listLoad = useAdminLoad(
    () => fetchAdminRuns({ ...toServerFilters(applied), page, pageSize: 20 }),
    [appliedKey, page],
  );
  const scenarioOptions = useAdminLoad(fetchAdminRunScenarioOptions, []);
  const detailLoad = useAdminLoad(
    () => (selectedId ? fetchAdminRunDetail(selectedId) : Promise.resolve(null)),
    [selectedId, detailVersion],
  );

  function applyFilters() {
    if (form.from && form.to && form.from > form.to) {
      notify("开始日期不能晚于结束日期", "error");
      return;
    }
    setPage(1);
    setApplied(form);
  }

  function resetFilters() {
    setForm(EMPTY_FORM);
    setApplied(EMPTY_FORM);
    setPage(1);
  }

  function refreshAfterAction() {
    setDetailVersion((value) => value + 1);
    listLoad.reload();
  }

  const data = listLoad.data;
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-4">
      <AdminPanel
        title="运行监控与对账"
        description="查看异常运行、步骤时间线、点数与成本对账，支持重试、取消和导出诊断。"
        bodyClassName="space-y-4 p-5"
      >
        <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
          <AdminField label="状态">
            <select
              className={inputClass}
              value={form.status}
              onChange={(event) => setForm((prev) => ({ ...prev, status: event.target.value }))}
            >
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </AdminField>
          <AdminField label="用户 ID">
            <input
              className={inputClass}
              inputMode="numeric"
              placeholder="如 10086"
              value={form.userId}
              onChange={(event) => setForm((prev) => ({ ...prev, userId: event.target.value.replace(/\D/g, "") }))}
            />
          </AdminField>
          <AdminField label="场景">
            <select
              className={inputClass}
              value={form.scenarioId}
              onChange={(event) => setForm((prev) => ({ ...prev, scenarioId: event.target.value }))}
            >
              <option value="">全部场景</option>
              {(scenarioOptions.data?.items ?? []).map((item) => (
                <option key={item.id} value={String(item.id)}>
                  {item.title} ({item.slug})
                </option>
              ))}
            </select>
          </AdminField>
          <AdminField label="开始日期">
            <input
              className={inputClass}
              type="date"
              value={form.from}
              onChange={(event) => setForm((prev) => ({ ...prev, from: event.target.value }))}
            />
          </AdminField>
          <AdminField label="结束日期">
            <input
              className={inputClass}
              type="date"
              value={form.to}
              onChange={(event) => setForm((prev) => ({ ...prev, to: event.target.value }))}
            />
          </AdminField>
          <div className="flex items-end gap-2">
            <AdminButton onClick={applyFilters} disabled={listLoad.loading}>
              查询
            </AdminButton>
            <AdminButton variant="ghost" onClick={resetFilters} disabled={listLoad.loading}>
              重置
            </AdminButton>
          </div>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[#4b5563]">
          <input
            type="checkbox"
            checked={form.anomalyOnly}
            onChange={(event) => {
              const checked = event.target.checked;
              setForm((prev) => ({ ...prev, anomalyOnly: checked }));
              setApplied((prev) => ({ ...prev, anomalyOnly: checked }));
              setPage(1);
            }}
          />
          只看异常运行
        </label>

        {data ? <MetricsGrid metrics={data.metrics} /> : null}
        {data?.metrics.truncated ? (
          <div className="rounded-lg bg-[#fffaeb] px-3 py-2 text-[12px] text-[#b54708]">
            当前筛选命中 {data.metrics.totalRuns} 条，指标仅统计最近 {data.metrics.scannedRuns} 条。
          </div>
        ) : null}

        {listLoad.error ? (
          <div className="rounded-lg border border-[#fecdca] bg-[#fef3f2] px-3 py-2 text-[13px] text-[#d92d20]">
            {listLoad.error}
          </div>
        ) : null}

        {listLoad.loading ? (
          <AdminEmpty>加载中…</AdminEmpty>
        ) : !data || data.items.length === 0 ? (
          <AdminEmpty>没有符合条件的运行</AdminEmpty>
        ) : (
          <>
            <AdminTable minWidth={1180}>
              <thead>
                <tr>
                  <Th>ID</Th>
                  <Th>用户</Th>
                  <Th>场景 / 入口</Th>
                  <Th>状态</Th>
                  <Th>步骤</Th>
                  <Th>点数（估 → 实）</Th>
                  <Th>成本</Th>
                  <Th>耗时</Th>
                  <Th>创建时间</Th>
                  <Th>异常</Th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <RunRow key={item.id} item={item} onOpen={() => setSelectedId(item.id)} />
                ))}
              </tbody>
            </AdminTable>
            <AdminPagination page={page} totalPages={totalPages} total={data.total} onChange={setPage} />
          </>
        )}
      </AdminPanel>

      {selectedId ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-[13px] text-[#7b8698]">
              正在查看运行 #{selectedId}
              {detailLoad.loading ? "（加载中…）" : ""}
            </div>
            <AdminButton size="sm" variant="ghost" onClick={() => setSelectedId(null)}>
              关闭详情
            </AdminButton>
          </div>
          {detailLoad.error ? (
            <div className="rounded-lg border border-[#fecdca] bg-[#fef3f2] px-3 py-2 text-[13px] text-[#d92d20]">
              {detailLoad.error}
            </div>
          ) : detailLoad.data ? (
            <RunDetailPanel detail={detailLoad.data} busy={detailLoad.loading ? "loading" : ""} onRefresh={refreshAfterAction} />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
