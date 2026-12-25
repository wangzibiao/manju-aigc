"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import {
  assetUrl,
  comicAdapt,
  comicProject,
  comicSubmit,
  errorMessage,
  formatPoints,
  waitForGenerationResult,
  type ComicAdaptation,
  type ComicCase,
  type ComicProject,
  type GenerationAsset,
} from "@/lib/api";
import {
  fetchPublicAssets,
  recordPublicAssetUse,
  type PublicAsset,
} from "@/lib/api/content-assets";
import { cn } from "@/lib/utils";
import { useAuth, useSite } from "./providers";

const GENERATE_TIMEOUT = 900_000;

type Step = 1 | 2 | 3 | 4;

type WizardStatus = "idle" | "adapting" | "submitting" | "generating" | "success" | "error" | "cancelled";

type TaskInfo = {
  recordId: number;
  providerTaskId: string;
  submittedAt: number;
  cost?: number;
  userPoints?: number;
};

type WizardSnapshot = {
  step: Step;
  productInfo: string;
  script: string;
  adaptation: ComicAdaptation | null;
  task: TaskInfo | null;
  assets: GenerationAsset[];
  status: WizardStatus;
  message: string;
};

const STEPS: { id: Step; title: string; desc: string }[] = [
  { id: 1, title: "选剧情", desc: "确认剧情模板与案例" },
  { id: 2, title: "上传商品图", desc: "填写商品信息" },
  { id: 3, title: "改写剧本", desc: "检查并调整文案" },
  { id: 4, title: "生成视频", desc: "提交并等待结果" },
];

function storageKey(projectId: number): string {
  return `manju:comic-wizard:${projectId}`;
}

function readSnapshot(projectId: number): WizardSnapshot | null {
  try {
    const raw = window.localStorage.getItem(storageKey(projectId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WizardSnapshot> | null;
    if (!parsed || typeof parsed !== "object") return null;
    const step = Number(parsed.step);
    const rawStatus = parsed.status;
    const status: WizardStatus =
      rawStatus === "generating" || rawStatus === "success" || rawStatus === "error" || rawStatus === "cancelled"
        ? rawStatus
        : "idle";
    return {
      step: (step >= 1 && step <= 4 ? step : 1) as Step,
      productInfo: typeof parsed.productInfo === "string" ? parsed.productInfo : "",
      script: typeof parsed.script === "string" ? parsed.script : "",
      adaptation: (parsed.adaptation as ComicAdaptation | undefined) ?? null,
      task: (parsed.task as TaskInfo | undefined) ?? null,
      assets: Array.isArray(parsed.assets) ? (parsed.assets as GenerationAsset[]) : [],
      status: status === "generating" && !parsed.task ? "idle" : status,
      message: typeof parsed.message === "string" ? parsed.message : "",
    };
  } catch {
    return null;
  }
}

function projectCases(project: ComicProject & { cases?: ComicCase[] }): ComicCase[] {
  return project.cases ?? [];
}

function resolveAssetUrl(url: string): string {
  if (!url) return "";
  return url.startsWith("/") || url.startsWith("http") ? url : assetUrl(url);
}

function statusTone(status: WizardStatus): string {
  if (status === "success") return "border-success/30 bg-success-soft text-success";
  if (status === "error") return "border-danger/30 bg-danger-soft text-danger";
  if (status === "generating" || status === "submitting" || status === "adapting") {
    return "border-brand/30 bg-brand-soft/70 text-brand-strong";
  }
  return "border-hairline bg-surface-muted text-ink-muted";
}

export function ComicWizard({ projectId }: { projectId: number }) {
  const { costOf } = useSite();
  const { user, ready, requireLogin, refreshUser } = useAuth();
  const { toast } = useToast();

  const adaptCost = costOf("commerce_script", 8);
  const generateCost = costOf("video_generate", 10);

  const [project, setProject] = useState<(ComicProject & { cases: ComicCase[] }) | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [loadError, setLoadError] = useState("");
  const [loadVersion, setLoadVersion] = useState(0);

  const [restored, setRestored] = useState(false);
  const [step, setStep] = useState<Step>(1);
  const [productInfo, setProductInfo] = useState("");
  const [script, setScript] = useState("");
  const [adaptation, setAdaptation] = useState<ComicAdaptation | null>(null);
  const [task, setTask] = useState<TaskInfo | null>(null);
  const [assets, setAssets] = useState<GenerationAsset[]>([]);
  const [status, setStatus] = useState<WizardStatus>("idle");
  const [message, setMessage] = useState("");

  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [now, setNow] = useState(0);
  const [submittingAction, setSubmittingAction] = useState(false);

  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryState, setLibraryState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [libraryAssets, setLibraryAssets] = useState<PublicAsset[]>([]);
  const [pickingAssetId, setPickingAssetId] = useState<number | null>(null);

  const fileRef = useRef<HTMLInputElement>(null);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let alive = true;
    setLoadState("loading");
    void comicProject(projectId)
      .then((data) => {
        if (!alive) return;
        setProject(data);
        setLoadState("ready");
      })
      .catch((fetchError) => {
        if (!alive) return;
        setLoadError(errorMessage(fetchError));
        setLoadState("error");
      });
    return () => {
      alive = false;
    };
  }, [projectId, loadVersion]);

  useEffect(() => {
    const snapshot = readSnapshot(projectId);
    if (snapshot) {
      setStep(snapshot.step);
      setProductInfo(snapshot.productInfo);
      setScript(snapshot.script);
      setAdaptation(snapshot.adaptation);
      setTask(snapshot.task);
      setAssets(snapshot.assets);
      setStatus(snapshot.status);
      setMessage(snapshot.message);
    }
    setRestored(true);
  }, [projectId]);

  useEffect(() => {
    if (!restored) return;
    const snapshot: WizardSnapshot = {
      step,
      productInfo,
      script,
      adaptation,
      task,
      assets,
      status,
      message,
    };
    try {
      window.localStorage.setItem(storageKey(projectId), JSON.stringify(snapshot));
    } catch {
      // 忽略本地存储写入失败（隐私模式或配额不足）
    }
  }, [restored, projectId, step, productInfo, script, adaptation, task, assets, status, message]);

  useEffect(() => {
    if (!file) {
      setPreview("");
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const poll = useCallback(
    async (providerTaskId: string) => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      setStatus("generating");
      try {
        const result = await waitForGenerationResult("video", providerTaskId, {
          signal: controller.signal,
          timeoutMs: GENERATE_TIMEOUT,
        });
        if (controller.signal.aborted) return;
        setAssets(result.assets ?? []);
        setStatus("success");
        setMessage("生成完成，可预览或下载视频");
        void refreshUser();
      } catch (fetchError) {
        if (controller.signal.aborted) return;
        if (fetchError instanceof DOMException && fetchError.name === "AbortError") return;
        setStatus("error");
        setMessage(errorMessage(fetchError));
      } finally {
        if (controllerRef.current === controller) controllerRef.current = null;
      }
    },
    [refreshUser],
  );

  useEffect(() => {
    if (!restored || !ready || !user) return;
    if (status !== "generating" || !task?.providerTaskId) return;
    if (controllerRef.current) return;
    void poll(task.providerTaskId);
  }, [restored, ready, user, status, task, poll]);

  useEffect(() => {
    if (status !== "generating") return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [status]);

  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, []);

  async function runAdapt() {
    if (!project) return;
    if (!productInfo.trim()) {
      setMessage("请填写商品信息或创作要求");
      setStep(2);
      return;
    }
    if (!file) {
      setMessage("请先上传商品图（刷新页面后需重新选择）");
      setStep(2);
      return;
    }
    setStatus("adapting");
    setMessage("AI 正在改写剧本…");
    setAssets([]);
    try {
      const result = await comicAdapt(project.id, productInfo.trim(), file);
      setAdaptation(result);
      setScript(result.prompt || "");
      setStep(3);
      setStatus("idle");
      setMessage("剧本已改写，请检查后进入生成步骤");
      toast({
        tone: "success",
        title: "剧本改写完成",
        description: `本次消耗 ${result.adapt_cost ?? adaptCost} 点`,
      });
      void refreshUser();
    } catch (fetchError) {
      setStatus("error");
      setMessage(errorMessage(fetchError));
    }
  }

  async function runSubmit() {
    if (!project) return;
    if (!adaptation) {
      setMessage("请先完成 AI 剧本改写");
      setStep(2);
      return;
    }
    if (!script.trim()) {
      setMessage("请填写生成剧本后再提交");
      setStep(3);
      return;
    }
    setSubmittingAction(true);
    setStatus("submitting");
    setMessage("正在提交生成任务…");
    setAssets([]);
    try {
      const record = await comicSubmit(project.id, {
        prompt: script.trim(),
        productInfo,
        productFileUrl: adaptation.product_file_url || "",
        comicAdaptation: adaptation as unknown as Record<string, unknown>,
      });
      void refreshUser();
      if (!record.provider_task_id) {
        throw new Error("生成任务已提交，请稍后在生成记录中查看结果");
      }
      setTask({
        recordId: record.id,
        providerTaskId: record.provider_task_id,
        submittedAt: Date.now(),
        cost: record.cost,
        userPoints: record.user_points,
      });
      setStep(4);
      setMessage("视频生成中，可取消等待或前往生成记录查看");
      await poll(record.provider_task_id);
    } catch (fetchError) {
      setStatus("error");
      setMessage(errorMessage(fetchError));
    } finally {
      setSubmittingAction(false);
    }
  }

  function cancelWaiting() {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setStatus("cancelled");
    setMessage("已取消等待。任务仍在后台生成，可继续等待或前往生成记录查看。");
  }

  function resumeWaiting() {
    if (!task?.providerTaskId) return;
    setMessage("继续等待生成结果…");
    void poll(task.providerTaskId);
  }

  async function openLibrary() {
    if (libraryOpen) {
      setLibraryOpen(false);
      return;
    }
    setLibraryOpen(true);
    if (libraryState === "ready" || libraryState === "loading") return;
    setLibraryState("loading");
    try {
      const data = await fetchPublicAssets("image", 24);
      setLibraryAssets(data);
      setLibraryState("ready");
    } catch {
      setLibraryState("error");
    }
  }

  async function pickLibraryAsset(item: PublicAsset) {
    setPickingAssetId(item.id);
    try {
      const response = await fetch(resolveAssetUrl(item.url));
      if (!response.ok) throw new Error("素材加载失败");
      const blob = await response.blob();
      const ext = blob.type.startsWith("image/") ? blob.type.slice(6) : "png";
      setFile(new File([blob], `${item.title || "public-asset"}.${ext}`, { type: blob.type || "image/png" }));
      setLibraryOpen(false);
      setMessage(`已选择公共素材「${item.title}」`);
      void recordPublicAssetUse(item.id, projectId).catch(() => undefined);
    } catch {
      setMessage("素材加载失败，可能受跨域限制，请手动上传商品图");
    } finally {
      setPickingAssetId(null);
    }
  }

  function goTo(target: Step) {
    if (target >= 3 && !adaptation) {
      setMessage("请先上传商品图并完成 AI 剧本改写");
      return;
    }
    if (target === 4 && !script.trim()) {
      setMessage("请先确认生成剧本");
      setStep(3);
      return;
    }
    setStep(target);
  }

  if (loadState === "error") {
    return (
      <ErrorState
        title="模板加载失败"
        description={loadError}
        onRetry={() => setLoadVersion((value) => value + 1)}
      />
    );
  }

  if (loadState === "loading" || !project) {
    return (
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          <Skeleton className="h-9 w-48" />
          <Skeleton className="h-20 w-full rounded-[14px]" />
          <Skeleton className="h-[360px] w-full rounded-[14px]" />
        </div>
        <Skeleton className="h-72 w-full rounded-[14px]" />
      </div>
    );
  }

  const backHref = project.category_id
    ? `/console/comic?category=${project.category_id}`
    : "/console/comic";

  if (!ready) {
    return <Skeleton className="h-[420px] w-full rounded-[14px]" />;
  }

  if (!user) {
    return (
      <section className="rounded-[14px] border border-hairline bg-surface px-6 py-16 text-center">
        <h1 className="text-[22px] font-semibold text-ink-strong">{project.title}</h1>
        <p className="mt-2 text-[13px] text-ink-muted">登录后可上传商品图、改写剧本并生成带货视频。</p>
        <Button type="button" variant="brand" size="md" className="mt-6" onClick={() => requireLogin()}>
          登录 / 注册
        </Button>
        <div className="mt-4">
          <Link href={backHref} className="text-[12px] text-brand">
            ‹ 返回选择剧本
          </Link>
        </div>
      </section>
    );
  }

  const progress =
    status === "success"
      ? 100
      : status === "generating" && task
        ? Math.min(92, Math.max(1, Math.round((((now || task.submittedAt) - task.submittedAt) / GENERATE_TIMEOUT) * 100)))
        : 0;

  const actualAdaptCost = adaptation?.adapt_cost ?? adaptCost;
  const actualGenerateCost = task?.cost ?? generateCost;
  const remaining = task?.userPoints ?? adaptation?.user_points ?? user.points;
  const cases = projectCases(project);
  const generating = status === "generating" || status === "submitting";

  let primary: { label: string; onClick: () => void; disabled?: boolean; busy?: boolean } = {
    label: "下一步：上传商品图",
    onClick: () => goTo(2),
  };

  if (step === 2) {
    primary = {
      label: status === "adapting" ? "AI 改写剧本中…" : `AI 改写剧本（消耗 ${adaptCost} 点）`,
      onClick: () => {
        if (!requireLogin(() => void runAdapt())) return;
        void runAdapt();
      },
      disabled: status === "adapting",
      busy: status === "adapting",
    };
  } else if (step === 3) {
    primary = {
      label: "下一步：确认并生成",
      onClick: () => goTo(4),
      disabled: !adaptation,
    };
  } else if (step === 4) {
    if (generating) {
      primary = {
        label: status === "submitting" ? "提交中…" : `视频生成中${progress ? ` ${progress}%` : "…"}`,
        onClick: () => undefined,
        disabled: true,
        busy: true,
      };
    } else if (status === "cancelled") {
      primary = { label: "继续等待结果", onClick: resumeWaiting };
    } else if (status === "success") {
      primary = { label: `重新生成（消耗 ${generateCost} 点）`, onClick: () => void runSubmit() };
    } else if (status === "error") {
      primary = {
        label: `重试生成（消耗 ${generateCost} 点）`,
        onClick: () => {
          if (!requireLogin(() => void runSubmit())) return;
          void runSubmit();
        },
      };
    } else {
      primary = {
        label: `生成带货视频（消耗 ${generateCost} 点）`,
        onClick: () => {
          if (!requireLogin(() => void runSubmit())) return;
          void runSubmit();
        },
      };
    }
  }

  const showBanner = Boolean(message);

  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-4">
        <section className="rounded-[14px] border border-hairline bg-surface px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <Link href={backHref} className="text-[12px] text-brand transition hover:text-brand-strong">
                ‹ 返回选择剧本
              </Link>
              <h1 className="mt-2 truncate text-[20px] font-semibold text-ink-strong">{project.title}</h1>
              <p className="mt-1 text-[13px] text-ink-muted">
                {project.subtitle || "按模板改写剧本并生成带货视频"}
              </p>
            </div>
            <span className="rounded-full bg-brand-soft px-3 py-1 text-[11px] text-brand-strong">
              第 {step} / 4 步
            </span>
          </div>

          <ol className="hide-scrollbar mt-4 flex gap-2 overflow-x-auto">
            {STEPS.map((item) => {
              const active = item.id === step;
              const done = item.id < step;
              const reachable = item.id <= 2 || Boolean(adaptation);
              return (
                <li key={item.id} className="shrink-0">
                  <button
                    type="button"
                    onClick={() => goTo(item.id)}
                    disabled={!reachable}
                    aria-current={active ? "step" : undefined}
                    className={cn(
                      "flex min-w-[132px] items-center gap-2.5 rounded-[10px] border px-3 py-2 text-left transition",
                      active
                        ? "border-brand bg-brand-soft"
                        : done
                          ? "border-hairline bg-surface hover:border-brand/40"
                          : "border-hairline bg-surface-muted",
                      !reachable && "opacity-50",
                    )}
                  >
                    <span
                      className={cn(
                        "grid h-7 w-7 shrink-0 place-items-center rounded-full text-[12px] font-semibold",
                        active
                          ? "bg-brand text-white"
                          : done
                            ? "bg-success-soft text-success"
                            : "bg-surface text-ink-dim",
                      )}
                    >
                      {done ? "✓" : item.id}
                    </span>
                    <span className="min-w-0">
                      <span className={cn("block text-[12px] font-medium", active ? "text-brand-strong" : "text-ink")}>
                        {item.title}
                      </span>
                      <span className="mt-0.5 block truncate text-[10px] text-ink-dim">{item.desc}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </section>

        {showBanner ? (
          <p role="status" className={cn("rounded-[10px] border px-4 py-3 text-[12px] leading-5", statusTone(status))}>
            {message}
          </p>
        ) : null}

        {step === 1 ? (
          <section className="overflow-hidden rounded-[14px] border border-hairline bg-surface">
            {project.cover_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={assetUrl(project.cover_url)} alt={project.title} className="h-56 w-full object-cover sm:h-64" />
            ) : (
              <div className="flex h-44 items-center justify-center bg-brand-soft text-[34px] text-brand">▣</div>
            )}
            <div className="space-y-4 p-5">
              <div>
                <p className="text-[12px] font-medium text-ink-dim">模板剧本</p>
                <p className="mt-1.5 max-h-32 overflow-y-auto whitespace-pre-wrap rounded-[10px] border border-hairline bg-surface-muted px-3.5 py-3 text-[12px] leading-6 text-ink-muted">
                  {project.base_script || "该模板暂无基础剧本，可在下一步通过商品信息生成。"}
                </p>
              </div>

              {cases.length ? (
                <div>
                  <p className="text-[12px] font-medium text-ink-dim">模板案例</p>
                  <div className="hide-scrollbar mt-2 flex gap-3 overflow-x-auto pb-1">
                    {cases.map((item) => (
                      <div key={item.id} className="w-[140px] shrink-0">
                        {item.type === "video" ? (
                          <video
                            src={assetUrl(item.media_url || item.cover_url)}
                            controls
                            className="h-[200px] w-full rounded-[8px] bg-black object-cover"
                          />
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={assetUrl(item.cover_url || item.media_url)}
                            alt={item.title}
                            className="h-[200px] w-full rounded-[8px] object-cover"
                          />
                        )}
                        <p className="mt-1 truncate text-[11px] text-ink-muted">{item.title}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        {step === 2 ? (
          <section className="space-y-4 rounded-[14px] border border-hairline bg-surface p-5">
            <div>
              <label htmlFor="comic-product-info" className="text-[12px] font-medium text-ink">
                商品信息 / 创作要求
              </label>
              <textarea
                id="comic-product-info"
                rows={7}
                value={productInfo}
                onChange={(event) => setProductInfo(event.target.value)}
                placeholder="填写商品名称、核心卖点、目标人群和剧情要求"
                className="mt-2 w-full resize-none rounded-[10px] border border-hairline bg-surface-muted px-3.5 py-3 text-[13px] text-ink-strong outline-none placeholder:text-ink-dim focus:border-brand"
              />
            </div>

            <div className="rounded-[10px] border border-dashed border-hairline bg-surface-muted p-4">
              <p className="text-[12px] font-medium text-ink">上传商品图</p>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                className="hidden"
              />
              <div className="mt-3 flex items-center gap-3">
                {preview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={preview} alt="商品图预览" className="h-20 w-20 rounded-[8px] object-cover" />
                ) : (
                  <span className="grid h-20 w-20 place-items-center rounded-[8px] border border-hairline bg-surface text-[22px] text-ink-dim">
                    ▧
                  </span>
                )}
                <div className="min-w-0">
                  <Button type="button" variant="outline" size="md" onClick={() => fileRef.current?.click()}>
                    {file ? "更换商品图" : "选择商品图"}
                  </Button>
                  <p className="mt-1.5 text-[11px] text-ink-dim">
                    {file ? file.name : "支持 jpg / png，刷新页面后需重新选择"}
                  </p>
                </div>
              </div>

              <div className="mt-3 border-t border-hairline pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[12px] text-ink-muted">或从运营维护的公共素材库选择</p>
                  <Button type="button" variant="ghost" size="sm" onClick={() => void openLibrary()}>
                    {libraryOpen ? "收起素材库" : "浏览公共素材库"}
                  </Button>
                </div>
                {libraryOpen ? (
                  libraryState === "loading" ? (
                    <p className="mt-3 text-[12px] text-ink-dim">素材库加载中…</p>
                  ) : libraryState === "error" ? (
                    <p className="mt-3 text-[12px] text-danger">素材库加载失败，请重试或手动上传。</p>
                  ) : libraryAssets.length === 0 ? (
                    <p className="mt-3 text-[12px] text-ink-dim">公共素材库暂无图片素材。</p>
                  ) : (
                    <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                      {libraryAssets.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          disabled={pickingAssetId !== null}
                          onClick={() => void pickLibraryAsset(item)}
                          className="group overflow-hidden rounded-[8px] border border-hairline bg-surface text-left transition hover:border-brand/40 disabled:opacity-60"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={resolveAssetUrl(item.url)}
                            alt={item.title}
                            className="h-16 w-full object-cover"
                          />
                          <span className="block truncate px-1.5 py-1 text-[10px] text-ink-muted">
                            {pickingAssetId === item.id ? "加载中…" : item.title}
                          </span>
                        </button>
                      ))}
                    </div>
                  )
                ) : null}
              </div>
            </div>

            {adaptation ? (
              <p className="rounded-[10px] border border-warning/30 bg-warning-soft px-4 py-3 text-[12px] leading-5 text-warning">
                已生成改写剧本。重新改写会再次消耗 {adaptCost} 点；可直接进入下一步。
              </p>
            ) : null}
          </section>
        ) : null}

        {step === 3 ? (
          <section className="space-y-3 rounded-[14px] border border-hairline bg-surface p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="comic-script" className="text-[12px] font-medium text-ink">
                生成剧本（可编辑）
              </label>
              <span className="text-[11px] text-ink-dim">{script.length} 字</span>
            </div>
            <textarea
              id="comic-script"
              rows={16}
              value={script}
              onChange={(event) => setScript(event.target.value)}
              placeholder="完成剧本改写后可在此调整生成剧本"
              className="w-full resize-y rounded-[10px] border border-hairline bg-surface-muted px-3.5 py-3 text-[12px] leading-6 text-ink-strong outline-none placeholder:text-ink-dim focus:border-brand"
            />
            <p className="text-[11px] leading-5 text-ink-dim">
              剧本会直接用于视频生成。如商品信息有调整，可返回上一步重新改写（会再次扣点）。
            </p>
          </section>
        ) : null}

        {step === 4 ? (
          <section className="space-y-4 rounded-[14px] border border-hairline bg-surface p-5">
            <div className="rounded-[10px] border border-hairline bg-surface-muted px-4 py-3">
              <p className="text-[12px] font-medium text-ink">生成摘要</p>
              <p className="mt-1.5 line-clamp-3 text-[12px] leading-5 text-ink-muted">
                {script.trim() || "尚未确认剧本"}
              </p>
              <p className="mt-2 text-[11px] text-ink-dim">
                模板：{project.title} · 剧本 {script.trim().length} 字
              </p>
            </div>

            {generating ? (
              <div className="rounded-[10px] border border-hairline bg-surface-muted px-4 py-5">
                <div className="flex items-center justify-between text-[12px] text-ink-muted">
                  <span>{status === "submitting" ? "任务提交中…" : "视频生成中"}</span>
                  <span className="font-medium text-brand-strong">{progress}%</span>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-surface-sunken">
                  <div
                    className="h-full rounded-full bg-brand transition-all duration-500"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <p className="mt-3 text-[11px] leading-5 text-ink-dim">
                  任务已进入后台队列，通常需要数分钟。可取消等待，任务仍会在后台继续。
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={cancelWaiting}>
                    取消等待
                  </Button>
                  <Link
                    href="/console/records/generation"
                    className="inline-flex h-7 items-center rounded-[8px] px-2.5 text-[0.8rem] text-brand hover:underline"
                  >
                    查看生成记录
                  </Link>
                </div>
              </div>
            ) : null}

            {status === "cancelled" ? (
              <div className="rounded-[10px] border border-hairline bg-surface-muted px-4 py-4">
                <p className="text-[12px] text-ink-muted">已停止本地等待，可继续等待结果或重新发起生成。</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button type="button" variant="soft" size="sm" onClick={resumeWaiting}>
                    继续等待
                  </Button>
                  <Link
                    href="/console/records/generation"
                    className="inline-flex h-7 items-center rounded-[8px] px-2.5 text-[0.8rem] text-brand hover:underline"
                  >
                    查看生成记录
                  </Link>
                </div>
              </div>
            ) : null}

            {status === "error" ? (
              <ErrorState
                title="生成失败"
                description={message || "任务生成失败，请重试或前往生成记录查看。"}
                onRetry={() => {
                  if (!requireLogin(() => void runSubmit())) return;
                  void runSubmit();
                }}
                retrying={submittingAction}
              />
            ) : null}

            {status === "success" ? (
              <div className="space-y-3">
                <div className="rounded-[10px] border border-success/30 bg-success-soft px-4 py-3 text-[12px] text-success">
                  生成完成，共 {assets.length} 个视频素材。
                </div>
                {assets.length ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {assets.map((asset, index) => (
                      <div
                        key={`${asset.url}-${index}`}
                        className="overflow-hidden rounded-[10px] border border-hairline"
                      >
                        <video
                          src={assetUrl(asset.url)}
                          controls
                          className="h-56 w-full bg-black object-contain"
                        />
                        <a
                          href={assetUrl(asset.url)}
                          target="_blank"
                          rel="noreferrer"
                          className="block border-t border-hairline px-4 py-2 text-center text-[12px] text-brand"
                        >
                          打开素材
                        </a>
                      </div>
                    ))}
                  </div>
                ) : null}
                <Link href="/console/records/generation" className="inline-block text-[12px] text-brand">
                  前往生成记录查看全部结果 ›
                </Link>
              </div>
            ) : null}

            {status === "idle" ? (
              <p className="rounded-[10px] border border-dashed border-hairline bg-surface-muted px-4 py-10 text-center text-[12px] text-ink-dim">
                点击右侧「生成带货视频」提交任务，生成结果会展示在这里。
              </p>
            ) : null}
          </section>
        ) : null}
      </div>

      <aside className="h-fit rounded-[14px] border border-hairline bg-surface p-5 xl:sticky xl:top-20">
        <p className="text-[13px] font-semibold text-ink-strong">本次创作消耗</p>
        <dl className="mt-3 space-y-2.5 text-[12px]">
          <div className="flex items-center justify-between">
            <dt className="text-ink-muted">剧本改写</dt>
            <dd className={cn("font-medium", adaptation ? "text-success" : "text-ink-strong")}>
              {adaptation ? `已扣 ${actualAdaptCost} 点` : `${adaptCost} 点`}
            </dd>
          </div>
          <div className="flex items-center justify-between">
            <dt className="text-ink-muted">视频生成</dt>
            <dd className="font-medium text-ink-strong">
              {task?.cost != null ? `已扣 ${actualGenerateCost} 点` : `${generateCost} 点`}
            </dd>
          </div>
          <div className="flex items-center justify-between border-t border-hairline pt-2.5">
            <dt className="text-ink-muted">剩余点数</dt>
            <dd className="text-[15px] font-semibold text-brand-strong">{formatPoints(remaining)}</dd>
          </div>
        </dl>

        <Button
          type="button"
          variant="brand"
          size="md"
          className="mt-4 w-full"
          disabled={primary.disabled}
          onClick={primary.onClick}
          aria-busy={primary.busy || undefined}
        >
          {primary.busy ? (
            <span className="mr-1.5 h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
          ) : null}
          {primary.label}
        </Button>

        {step === 4 && generating ? (
          <Button type="button" variant="outline" size="md" className="mt-2 w-full" onClick={cancelWaiting}>
            取消等待
          </Button>
        ) : null}

        {step === 4 && status === "cancelled" ? (
          <Button type="button" variant="outline" size="md" className="mt-2 w-full" onClick={resumeWaiting}>
            继续等待结果
          </Button>
        ) : null}

        {step > 1 ? (
          <Button
            type="button"
            variant="ghost"
            size="md"
            className="mt-2 w-full"
            onClick={() => goTo((step - 1) as Step)}
          >
            上一步
          </Button>
        ) : null}

        <Link
          href="/console/records/generation"
          className="mt-3 block text-center text-[12px] text-brand transition hover:text-brand-strong"
        >
          前往生成记录
        </Link>

        <div className="mt-4 rounded-[10px] border border-hairline bg-surface-muted px-3.5 py-3 text-[11px] leading-5 text-ink-dim">
          {step === 1 ? "确认模板后进入商品信息填写。" : null}
          {step === 2 ? "改写会按实际消耗扣除点数，完成后进入剧本编辑。" : null}
          {step === 3 ? "剧本确认后进入生成步骤，生成会再次扣点。" : null}
          {step === 4
            ? "刷新页面会保留当前步骤与剧本；生成中可离开，结果可在生成记录查看。"
            : null}
        </div>
      </aside>
    </div>
  );
}
