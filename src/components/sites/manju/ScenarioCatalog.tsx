"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Loader2, Sparkles, Wand2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/api/client";
import { confirmAgentRun, planAgentScenario, type AgentPlan } from "@/lib/api/agent";
import {
  fetchScenarioCatalog,
  isRunActive,
  runStatusLabel,
  toCanvasFromRun,
  type RunSummary,
  type ScenarioCatalogItem,
} from "@/lib/api/scenarios";
import { cn } from "@/lib/utils";
import { useAuth } from "./providers";

type PanelState = {
  plan: AgentPlan | null;
  hint: string;
  error: string;
  confirmed: RunSummary | null;
};

const EMPTY_PANEL: PanelState = { plan: null, hint: "", error: "", confirmed: null };

export function ScenarioCatalog() {
  const { requireLogin } = useAuth();
  const { toast } = useToast();
  const router = useRouter();

  const [items, setItems] = useState<ScenarioCatalogItem[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState("全部");

  const [message, setMessage] = useState("");
  const [planning, setPlanning] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [importing, setImporting] = useState(false);
  const [panel, setPanel] = useState<PanelState>(EMPTY_PANEL);

  useEffect(() => {
    let cancelled = false;
    fetchScenarioCatalog()
      .then((result) => {
        if (!cancelled) setItems(result.items);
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
  }, []);

  async function requestPlan() {
    const text = message.trim();
    if (!text || planning) return;
    setPlanning(true);
    setPanel(EMPTY_PANEL);
    try {
      const result = await planAgentScenario(text);
      setPanel({
        plan: result.plan,
        hint: result.plan ? "" : result.hint || "没有匹配到可用场景",
        error: "",
        confirmed: null,
      });
    } catch (cause) {
      setPanel({ ...EMPTY_PANEL, error: errorMessage(cause) });
    } finally {
      setPlanning(false);
    }
  }

  async function confirm() {
    if (!panel.plan || confirming) return;
    if (!requireLogin(() => void confirm())) return;
    setConfirming(true);
    setPanel((current) => ({ ...current, error: "" }));
    try {
      const summary = await confirmAgentRun({
        scenarioSlug: panel.plan.scenarioSlug,
        inputs: panel.plan.inputs,
        idempotencyKey: crypto.randomUUID(),
      });
      setPanel((current) => ({ ...current, confirmed: summary }));
    } catch (cause) {
      setPanel((current) => ({ ...current, error: errorMessage(cause) }));
    } finally {
      setConfirming(false);
    }
  }

  async function importCanvas() {
    const run = panel.confirmed;
    if (!run || importing) return;
    setImporting(true);
    try {
      const project = await toCanvasFromRun(run.id, `Agent · ${panel.plan?.scenarioSlug ?? "场景"}`);
      toast({
        tone: "success",
        title: "已转为可编辑画布",
        description: `${project.nodeCount} 个节点，可继续调整后重跑。`,
      });
      router.push(`/projects/${project.projectId}`);
    } catch (cause) {
      setPanel((current) => ({ ...current, error: errorMessage(cause) }));
      setImporting(false);
    }
  }

  const plan = panel.plan;
  const chosen = plan?.candidates.find((item) => item.slug === plan.scenarioSlug);
  const missing = plan?.missingLabels ?? [];

  const categories = useMemo(() => {
    const list = ["全部"];
    for (const item of items) {
      const name = item.category.trim();
      if (name && !list.includes(name)) list.push(name);
    }
    return list;
  }, [items]);

  const visibleItems = useMemo(
    () => (category === "全部" ? items : items.filter((item) => item.category === category)),
    [items, category],
  );

  return (
    <div className="mx-auto max-w-[1080px]">
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-[22px] font-semibold text-ink-strong">场景方案</h1>
            <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-medium text-brand-strong">
              一键生成
            </span>
          </div>
          <p className="mt-1 text-[13px] text-ink-muted">
            选择现成标准方案，填写参数一键生成；不确定用哪个，可让 AI 场景助理帮你匹配。
          </p>
        </div>
        <Link
          href="/projects"
          className="text-[12px] text-ink-muted transition hover:text-brand-strong"
        >
          需要自由编排？去自由画布 →
        </Link>
      </header>

      <section className="mb-5 rounded-[14px] border border-hairline bg-surface p-4">
        <div className="flex items-center gap-2">
          <span className="grid h-6 w-6 place-items-center rounded-[6px] bg-[linear-gradient(135deg,#ff8a2b,#fb4512)] text-white">
            <Sparkles size={13} />
          </span>
          <p className="text-[13px] font-semibold text-ink-strong">AI 场景助理</p>
          <span className="text-[11px] text-ink-dim">只召回已发布场景，确认后才创建运行</span>
        </div>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <textarea
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            rows={2}
            maxLength={2000}
            placeholder="例如：上传商品图，帮我分析卖点并生成电商主图文案"
            className="min-h-[52px] flex-1 resize-none rounded-[9px] border border-hairline bg-surface px-3 py-2 text-[13px] leading-6 text-ink outline-none transition focus:border-brand"
          />
          <Button
            type="button"
            variant="brand"
            disabled={!message.trim() || planning}
            onClick={() => void requestPlan()}
            className="h-[52px] shrink-0 px-5 text-[13px] sm:h-auto"
          >
            {planning ? <Loader2 size={14} className="mr-1 animate-spin" /> : <Wand2 size={14} className="mr-1" />}
            规划场景
          </Button>
        </div>

        {panel.error ? <p className="mt-2 text-[12px] text-[#f56c6c]">{panel.error}</p> : null}
        {panel.hint ? <p className="mt-2 text-[12px] text-ink-dim">{panel.hint}</p> : null}

        {plan ? (
          <div className="mt-3 rounded-[10px] border border-brand/25 bg-brand-soft/30 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[13px] font-semibold text-ink-strong">
                {chosen?.title ?? plan.scenarioSlug}
              </p>
              <span className="rounded-full bg-surface px-2 py-0.5 text-[10px] text-ink-muted">
                置信度 {Math.round(plan.confidence * 100)}%
              </span>
              <span className="rounded-full bg-surface px-2 py-0.5 text-[10px] text-ink-muted">
                {plan.estimatedPoints > 0 ? `预计上限 ${plan.estimatedPoints} 积分` : "按实际消耗扣点"}
              </span>
            </div>
            {chosen?.subtitle ? (
              <p className="mt-1 text-[12px] text-ink-muted">{chosen.subtitle}</p>
            ) : null}

            <div className="mt-2 grid gap-1 text-[12px]">
              {plan.missingInputs.length ? (
                <p className="text-[#b54708]">待填写：{missing.join("、")}</p>
              ) : (
                <p className="text-[#067647]">输入已齐，确认后立即创建运行</p>
              )}
              {plan.notes.map((note) => (
                <p key={note} className="text-ink-dim">
                  {note}
                </p>
              ))}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              {plan.missingInputs.length ? (
                <Link
                  href={`/console/scenarios/${encodeURIComponent(plan.scenarioSlug)}`}
                  className="inline-flex h-8 items-center rounded-[7px] bg-brand px-3 text-[12px] font-medium text-white"
                >
                  去填写输入
                </Link>
              ) : (
                <Button
                  type="button"
                  variant="brand"
                  disabled={confirming || Boolean(panel.confirmed)}
                  onClick={() => void confirm()}
                  className="h-8 px-3 text-[12px]"
                >
                  {confirming ? "创建运行…" : panel.confirmed ? "已确认" : "确认并运行"}
                </Button>
              )}
              <Link
                href={`/console/scenarios/${encodeURIComponent(plan.scenarioSlug)}`}
                className="text-[12px] text-ink-muted underline-offset-2 hover:text-brand hover:underline"
              >
                查看场景详情
              </Link>
            </div>

            {plan.candidates.length > 1 ? (
              <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-brand/15 pt-2">
                <span className="text-[10px] text-ink-dim">其它候选：</span>
                {plan.candidates
                  .filter((item) => item.slug !== plan.scenarioSlug)
                  .map((item) => (
                    <Link
                      key={item.slug}
                      href={`/console/scenarios/${encodeURIComponent(item.slug)}`}
                      className="rounded-full border border-hairline bg-surface px-2 py-0.5 text-[10px] text-ink-muted hover:border-brand/40 hover:text-brand"
                    >
                      {item.title}
                    </Link>
                  ))}
              </div>
            ) : null}

            {panel.confirmed ? (
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-brand/15 pt-2 text-[12px]">
                <span className="text-ink-muted">
                  运行 #{panel.confirmed.id} · {runStatusLabel(panel.confirmed.status)}
                </span>
                {isRunActive(panel.confirmed.status) ? (
                  <Loader2 size={12} className="animate-spin text-ink-dim" />
                ) : null}
                {panel.confirmed.steps.some((step) => step.status === "succeeded") ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={importing}
                    onClick={() => void importCanvas()}
                    className="h-7 px-2.5 text-[11px]"
                  >
                    {importing ? "转换中…" : "转为可编辑画布"}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      {error ? (
        <div className="mb-4 rounded-[10px] border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-600">
          {error}
        </div>
      ) : null}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {[0, 1].map((key) => (
            <div key={key} className="h-[160px] animate-pulse rounded-[14px] border border-hairline bg-surface-muted" />
          ))}
        </div>
      ) : !items.length ? (
        <Empty
          title="暂无可用场景"
          description="请先到后台「Skill 平台 → 场景」发布场景，或初始化电商示例。"
        />
      ) : (
        <>
          {categories.length > 1 ? (
            <div className="mb-4 flex flex-wrap items-center gap-1.5">
              {categories.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => setCategory(name)}
                  className={cn(
                    "h-7 rounded-full border px-3 text-[12px] transition",
                    category === name
                      ? "border-brand bg-brand-soft font-medium text-brand-strong"
                      : "border-hairline bg-surface text-ink-muted hover:border-brand/40 hover:text-brand",
                  )}
                >
                  {name}
                </button>
              ))}
            </div>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            {visibleItems.map((item) => (
              <Link
                key={item.slug}
                href={`/console/scenarios/${encodeURIComponent(item.slug)}`}
                className="group flex flex-col rounded-[14px] border border-hairline bg-surface p-5 transition hover:border-brand/50 hover:shadow-[0_12px_32px_rgba(15,23,42,0.08)]"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-semibold text-ink-strong">{item.title}</p>
                    <p className="mt-1 line-clamp-2 text-[12px] leading-5 text-ink-muted">
                      {item.subtitle || "按场景编排自动完成多步骤创作"}
                    </p>
                  </div>
                  {item.category ? (
                    <span className="shrink-0 rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand-strong">
                      {item.category}
                    </span>
                  ) : null}
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-1.5">
                  {item.steps.map((step, index) => (
                    <span key={step.stepKey} className="flex items-center gap-1.5 text-[11px] text-ink-muted">
                      {index > 0 ? <span className="text-ink-dim">→</span> : null}
                      <span className="rounded bg-surface-muted px-1.5 py-0.5">{step.label}</span>
                    </span>
                  ))}
                </div>

                <div className="mt-auto flex items-end justify-between gap-3 pt-4 text-[12px] text-ink-muted">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span>{item.inputFields.length} 项输入</span>
                    <span>{item.maxPoints > 0 ? `上限 ${item.maxPoints} 积分` : "积分按实际消耗"}</span>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-brand-soft px-3 py-1 font-medium text-brand-strong transition group-hover:bg-brand group-hover:text-white">
                    开始使用 <span aria-hidden="true">→</span>
                  </span>
                </div>
              </Link>
            ))}
            {items.length < 3 ? (
              <div className="flex flex-col items-start justify-center rounded-[14px] border border-dashed border-hairline bg-surface-muted/40 p-5">
                <p className="text-[14px] font-semibold text-ink-strong">更多场景方案建设中</p>
                <p className="mt-1.5 text-[12px] leading-5 text-ink-muted">
                  新场景方案发布后会出现在这里；需要完全自定义流程，可去自由画布（高级编排）自行组合节点。
                </p>
                <Link
                  href="/projects"
                  className="mt-3 text-[12px] font-medium text-brand-strong transition hover:text-brand"
                >
                  去看看自由画布 →
                </Link>
              </div>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
