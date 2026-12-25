"use client";

import Link from "next/link";
import { useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from "react";
import { ToolHeader } from "./ToolHeader";
import { ToolFooter } from "./Footers";
import { AppShell } from "@/components/layout/app-shell";
import { ResultView } from "./ResultView";
import { useAuth, useSite } from "./providers";
import {
  bestPractices,
  capabilities,
  faqItems,
  videoCopyPlatforms,
  videoCopyUseCases,
  workflowSteps,
  writingSkills,
} from "./data";
import {
  errorMessage,
  reverseUpload,
  reverseUrl,
  waitForReverseResult,
  type ReverseTask,
} from "@/lib/api";

const DEFAULT_OPERATION = "video_script_reverse";

const PLATFORM_HOST_PATTERNS: Record<string, RegExp> = {
  douyin: /(douyin\.com|iesdouyin\.com)/i,
  xiaohongshu: /(xiaohongshu\.com|xhslink\.com)/i,
  kuaishou: /(kuaishou\.com|gifshow\.com)/i,
  shipinhao: /(channels\.weixin\.qq\.com|weixin\.qq\.com)/i,
  bilibili: /(bilibili\.com|b23\.tv)/i,
  weibo: /(weibo\.com|weibo\.cn)/i,
  tiktok: /(tiktok\.com)/i,
  youtube: /(youtube\.com|youtu\.be)/i,
};

type SubmitInput = {
  operation: string;
  mediaType: "video";
  platform?: string;
  url?: string;
  content?: string;
  file?: File | null;
  extractAudio?: boolean;
};

type Runner = {
  busy: boolean;
  task: ReverseTask | null;
  message: string;
  dialogOpen: boolean;
  submit: (input: SubmitInput) => void;
  close: () => void;
  cost: (operation: string, fallback?: number) => number;
};

export function resolvePlatformKey(raw?: string | null): string {
  const value = String(raw ?? "").trim();
  if (!value) return videoCopyPlatforms[0].key;
  const lowered = value.toLowerCase();
  const matched = videoCopyPlatforms.find(
    (item) => item.key.toLowerCase() === lowered || item.label.toLowerCase() === lowered,
  );
  return matched?.key ?? videoCopyPlatforms[0].key;
}

function detectPlatformKey(text: string): string | null {
  if (!text.trim()) return null;
  for (const item of videoCopyPlatforms) {
    const pattern = PLATFORM_HOST_PATTERNS[item.key];
    if (pattern?.test(text)) return item.key;
  }
  return null;
}

function withCost(label: string, points: number): string {
  return label.replace(/消耗\s*\d+\s*点/, `消耗${points}点`);
}

const sectionKicker = (text: string) => (
  <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-[#98a2b3]">{text}</p>
);

function Hero({ initialPlatform, runner }: { initialPlatform?: string; runner: Runner }) {
  const [value, setValue] = useState("");
  const [platformKey, setPlatformKey] = useState(() => resolvePlatformKey(initialPlatform));
  const [file, setFile] = useState<File | null>(null);
  const [extractAudio, setExtractAudio] = useState(true);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const platform = videoCopyPlatforms.find((item) => item.key === platformKey) ?? videoCopyPlatforms[0];
  const canSubmit = Boolean(value.trim() || file);

  function selectPlatform(key: string) {
    setPlatformKey(key);
  }

  function handleValueChange(next: string) {
    setValue(next);
    const detected = detectPlatformKey(next);
    if (detected) setPlatformKey(detected);
  }

  function submitValue() {
    const text = value.trim();
    runner.submit({
      operation: DEFAULT_OPERATION,
      mediaType: "video",
      platform: platform.label,
      content: text,
      url: !file && /^https?:\/\//i.test(text) ? text : "",
      file,
      extractAudio,
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitValue();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submitValue();
    }
  }

  function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0] ?? null;
    setFile(selected);
  }

  function clearFile() {
    setFile(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  async function paste() {
    try {
      const text = await navigator.clipboard.readText();
      handleValueChange(text);
      textareaRef.current?.focus();
    } catch {
      textareaRef.current?.focus();
    }
  }

  return (
    <section className="mx-auto max-w-[1320px] px-5 pt-6">
      <div className="tool-hero-dots rounded-[20px] border border-[#e9edf3] bg-white px-6 py-10 shadow-[0_18px_50px_rgba(15,23,42,0.05)] md:px-12 md:py-12">
        <p className="text-[12px] font-semibold uppercase tracking-[0.2em] text-[#98a2b3]">多平台视频文案提取</p>
        <h1 className="mt-2 max-w-[860px] text-[38px] font-extrabold leading-[1.15] tracking-tight text-[#0f172a] md:text-[52px]">
          <span style={{ color: platform.color }}>{platform.label}</span>{" "}
          <span>视频文案提取工具</span>
        </h1>
        <p className="mt-4 max-w-[760px] text-[15px] leading-7 text-[#667085]">{platform.description}</p>

        <div className="mt-6 flex flex-wrap gap-2">
          {videoCopyPlatforms.map((item) => {
            const active = item.key === platform.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => selectPlatform(item.key)}
                aria-pressed={active}
                className={`rounded-full border px-3.5 py-1.5 text-[12px] transition ${
                  active
                    ? "border-brand bg-brand-soft font-medium text-brand-strong"
                    : "border-[#d9e0ea] bg-white text-[#475467] hover:border-[#b7c2d4]"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <form onSubmit={handleSubmit} className="mt-4 rounded-[14px] border border-[#e4e9f1] bg-[#fbfcfe] p-2">
          <textarea
            ref={textareaRef}
            rows={4}
            value={value}
            onChange={(event) => handleValueChange(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={`粘贴${platform.label}视频链接，或直接输入视频文案内容`}
            className="w-full resize-none bg-transparent px-3 py-2 text-[14px] text-[#0f172a] outline-none placeholder:text-[#98a2b3]"
          />
          <div className="flex flex-wrap items-center gap-3 px-1 pb-1 pt-2">
            <button
              type="submit"
              disabled={runner.busy}
              className="h-10 rounded-[9px] bg-brand px-5 text-[14px] font-medium text-white shadow-[0_10px_24px_rgba(255,106,0,0.22)] transition hover:bg-brand-strong disabled:opacity-60"
            >
              {runner.busy ? "正在解析…" : withCost("提取视频文案（消耗20点）", runner.cost(DEFAULT_OPERATION, 20))}
            </button>
            <button
              type="button"
              onClick={() => void paste()}
              className="h-10 rounded-[9px] border border-[#d9e0ea] bg-white px-4 text-[13px] text-[#475467] transition hover:border-[#b7c2d4]"
            >
              粘贴
            </button>
            <button
              type="button"
              onClick={() => {
                setValue("");
                clearFile();
              }}
              className="h-10 rounded-[9px] border border-[#d9e0ea] bg-white px-4 text-[13px] text-[#475467] transition hover:border-[#b7c2d4]"
            >
              清空
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="h-10 rounded-[9px] border border-[#d9e0ea] bg-white px-4 text-[13px] text-[#475467] transition hover:border-[#b7c2d4]"
            >
              上传视频
            </button>
            <input ref={fileRef} type="file" accept="video/*" onChange={handleFile} className="hidden" />
            <span className="text-[12px] text-[#98a2b3]">回车即可提交，Shift + 回车换行</span>
          </div>
        </form>

        {file ? (
          <div className="mt-3 flex flex-wrap items-center gap-3 rounded-[10px] border border-dashed border-[#d5ddea] bg-[#fbfcfe] px-3.5 py-2.5 text-[12px] text-[#475467]">
            <span className="min-w-0 flex-1 truncate">已选择视频：{file.name}</span>
            <button
              type="button"
              disabled={runner.busy}
              onClick={submitValue}
              className="h-8 rounded-[7px] bg-brand px-3 text-[12px] font-medium text-white transition hover:bg-brand-strong disabled:opacity-60"
            >
              解析该视频
            </button>
            <button
              type="button"
              onClick={clearFile}
              className="h-8 rounded-[7px] border border-[#d9e0ea] bg-white px-3 text-[12px] text-[#475467]"
            >
              移除
            </button>
          </div>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[12px] text-[#8a94a6]">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={extractAudio}
              onChange={(event) => setExtractAudio(event.target.checked)}
              className="h-3.5 w-3.5 accent-brand"
            />
            优先提取音频口播
          </label>
          <span>
            当前平台：<span className="font-medium text-[#475467]">{platform.label}</span>
            ，粘贴链接会自动识别平台，示例与解析参数同步切换。
          </span>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-[12px] text-[#8a94a6]">示例：</span>
          {platform.examples.map((example) => (
            <button
              key={example}
              type="button"
              onClick={() => handleValueChange(example)}
              className="max-w-full truncate rounded-full border border-[#e4e9f1] bg-[#fbfcfe] px-3 py-1 text-[12px] text-[#475467] transition hover:border-brand/40 hover:text-brand-strong"
            >
              {example}
            </button>
          ))}
        </div>

        {!canSubmit ? (
          <p className="mt-2 text-[12px] text-[#98a2b3]">支持链接、视频文件或直接输入文案，提交前需登录。</p>
        ) : null}
      </div>
    </section>
  );
}

function Capabilities({ title }: { title: string }) {
  return (
    <section className="mx-auto max-w-[1320px] px-5 pt-16">
      <div className="text-center">
        {sectionKicker("Capabilities")}
        <h2 className="mt-2 text-[30px] font-bold tracking-tight text-[#0f172a] md:text-[34px]">{title}</h2>
      </div>
      <div className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {capabilities.map((item, i) => (
          <article
            key={item.title}
            className="rounded-[14px] border border-[#e8edf4] bg-white p-5 shadow-[0_10px_28px_rgba(15,23,42,0.04)] transition hover:-translate-y-0.5 hover:shadow-[0_16px_36px_rgba(15,23,42,0.08)]"
          >
            <div className="flex items-center justify-between">
              <span className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-[linear-gradient(135deg,#f1e9ff,#efeaff)] text-[16px] text-[#7c3aed]">
                {item.icon}
              </span>
              <span className="text-[12px] font-semibold text-[#b7a8f5]">
                {String(i + 1).padStart(2, "0")}
              </span>
            </div>
            <h3 className="mt-4 text-[16px] font-semibold text-[#0f172a]">{item.title}</h3>
            <p className="mt-2 text-[13px] leading-6 text-[#667085]">{item.desc}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

function Workflow({ title }: { title: string }) {
  return (
    <section className="mx-auto max-w-[1320px] px-5 pt-16">
      <div className="text-center">
        {sectionKicker("Workflow")}
        <h2 className="mt-2 text-[30px] font-bold tracking-tight text-[#0f172a] md:text-[34px]">{title}</h2>
      </div>
      <div className="relative mt-8 grid gap-8 md:grid-cols-3">
        <div className="absolute left-[16%] right-[16%] top-7 hidden h-px bg-[#ddd6fe] md:block" />
        {workflowSteps.map((step, i) => (
          <div key={step.title} className="relative text-center">
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[linear-gradient(135deg,#8b5cf6,#5b21b6)] text-[15px] font-semibold text-white shadow-[0_10px_24px_rgba(124,58,237,0.3)]">
              {String(i + 1).padStart(2, "0")}
            </span>
            <h3 className="mt-4 text-[15px] font-semibold text-[#0f172a]">{step.title}</h3>
            <p className="mx-auto mt-2 max-w-[280px] text-[13px] leading-6 text-[#667085]">{step.desc}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function Cta() {
  return (
    <section className="mt-16">
      <div className="bg-[linear-gradient(105deg,#6d28d9_0%,#7c3aed_38%,#8b5cf6_68%,#6366f1_100%)] px-6 py-12 text-center text-white">
        <h2 className="text-[28px] font-bold md:text-[32px]">准备开始整理内容了吗？</h2>
        <p className="mt-3 text-[13px] text-white/80">
          支持多平台链接、图片、视频、音频、批量任务和文案改写。
        </p>
        <Link
          href="/console/"
          className="mt-6 inline-flex h-10 items-center rounded-[8px] bg-white px-6 text-[13px] font-medium text-[#4c1d95] transition hover:bg-white/90"
        >
          立即开始
        </Link>
      </div>
    </section>
  );
}

function WritingSkills() {
  return (
    <section className="mx-auto max-w-[1320px] px-5 pt-16">
      <div className="text-center">
        {sectionKicker("Writing Skills")}
        <h2 className="mt-2 text-[30px] font-bold tracking-tight text-[#0f172a] md:text-[34px]">视频文案写作技巧</h2>
      </div>
      <div className="mt-8 grid gap-4 md:grid-cols-2">
        {writingSkills.map((skill, i) => (
          <article key={skill.title} className="rounded-[12px] border border-[#e8edf4] bg-white p-5">
            <div className="flex gap-4">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] bg-[#f2edff] text-[12px] font-semibold text-[#7c3aed]">
                {String(i + 1).padStart(2, "0")}
              </span>
              <div>
                <h3 className="text-[15px] font-semibold text-[#0f172a]">{skill.title}</h3>
                <p className="mt-1.5 text-[13px] leading-6 text-[#667085]">{skill.desc}</p>
                <p className="mt-3 border-t border-dashed border-[#e8edf4] pt-2.5 text-[12px] text-[#98a2b3]">
                  <span className="font-medium text-[#667085]">示例：</span>
                  {skill.example}
                </p>
              </div>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

function BestPractices() {
  return (
    <section className="mx-auto max-w-[1320px] px-5 pt-12">
      <div className="rounded-[16px] bg-[linear-gradient(110deg,#6d28d9,#7c3aed_45%,#6366f1)] px-6 py-8 text-white md:px-10">
        <h2 className="text-center text-[22px] font-bold">文案创作最佳实践</h2>
        <div className="mt-6 grid gap-x-10 gap-y-3 md:grid-cols-2">
          {bestPractices.map((item) => (
            <div key={item} className="flex items-start gap-2.5 text-[13px] text-white/90">
              <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-white/40 text-[9px]">
                ✓
              </span>
              {item}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function UseCases({ title }: { title: string }) {
  return (
    <section className="mx-auto max-w-[1320px] px-5 pt-16">
      <div className="text-center">
        {sectionKicker("Use Cases")}
        <h2 className="mt-2 text-[30px] font-bold tracking-tight text-[#0f172a] md:text-[34px]">{title}</h2>
      </div>
      <div className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {videoCopyUseCases.map((item) => (
          <article
            key={item.title}
            className="rounded-[12px] border border-[#e8edf4] border-t-2 border-t-[#7c3aed] bg-white p-5"
          >
            <h3 className="text-[15px] font-semibold text-[#0f172a]">{item.title}</h3>
            <p className="mt-2 text-[13px] leading-6 text-[#667085]">{item.desc}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

function Faq() {
  return (
    <section className="mx-auto max-w-[1320px] px-5 pt-16">
      <div className="text-center">
        {sectionKicker("FAQ")}
        <h2 className="mt-2 text-[30px] font-bold tracking-tight text-[#0f172a] md:text-[34px]">常见问题</h2>
      </div>
      <div className="mt-8 space-y-3">
        {faqItems.map((item) => (
          <details
            key={item.q}
            className="group rounded-[10px] border border-[#e8edf4] bg-white px-5 py-4"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between text-[14px] font-medium text-[#0f172a]">
              {item.q}
              <span className="text-[16px] text-[#98a2b3] transition group-open:rotate-45">+</span>
            </summary>
            <p className="mt-3 text-[13px] leading-6 text-[#667085]">{item.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function ToolLanding({ initialPlatform }: { initialPlatform?: string }) {
  const { costOf } = useSite();
  const { requireLogin, refreshUser } = useAuth();
  const [busy, setBusy] = useState(false);
  const [task, setTask] = useState<ReverseTask | null>(null);
  const [message, setMessage] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  async function execute(input: SubmitInput) {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setDialogOpen(true);
    setBusy(true);
    setTask(null);
    setMessage("");
    try {
      const submitted = input.file
        ? await reverseUpload({
            file: input.file,
            operation: input.operation,
            platform: input.platform,
            mediaType: input.mediaType,
            content: input.content ?? "",
            extractAudio: input.extractAudio,
          })
        : await reverseUrl({
            url: input.url ?? "",
            content: input.content ?? "",
            operation: input.operation,
            platform: input.platform,
            mediaType: input.mediaType,
            extractAudio: input.extractAudio,
          });
      const result = await waitForReverseResult(submitted.task_id, { signal: controller.signal });
      setTask(result);
      void refreshUser();
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setMessage(errorMessage(error));
    } finally {
      if (abortRef.current === controller) {
        setBusy(false);
        abortRef.current = null;
      }
    }
  }

  function submit(input: SubmitInput) {
    if (!input.url && !input.content && !input.file) {
      setDialogOpen(true);
      setTask(null);
      setMessage("请先粘贴链接、输入文案或选择视频文件");
      return;
    }
    if (!requireLogin(() => void execute(input))) return;
    void execute(input);
  }

  function close() {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setDialogOpen(false);
    setTask(null);
    setMessage("");
  }

  const runner: Runner = {
    busy,
    task,
    message,
    dialogOpen,
    submit,
    close,
    cost: costOf,
  };

  return (
    <AppShell
      className="manju-tool"
      header={<ToolHeader />}
      footer={<ToolFooter />}
    >
      <main className="flex-1 pb-16">
        <Hero initialPlatform={initialPlatform} runner={runner} />
        <Capabilities title="多平台视频内容结构化能力" />
        <Workflow title="视频文案提取流程" />
        <Cta />
        <WritingSkills />
        <BestPractices />
        <UseCases title="多平台内容使用场景" />
        <Faq />
      </main>

      {dialogOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/45 px-4 backdrop-blur-[3px]">
          <div className="relative w-full max-w-[720px] rounded-[18px] bg-white p-6 shadow-[0_30px_90px_rgba(15,23,42,0.3)]">
            <button
              type="button"
              onClick={close}
              aria-label="关闭"
              className="absolute right-5 top-5 flex h-8 w-8 items-center justify-center rounded-full border border-[#dbe3ee] text-[14px] text-[#5a6475]"
            >
              ×
            </button>
            <h3 className="text-[18px] font-semibold text-[#0f172a]">解析结果</h3>
            <p className="mt-1 text-[12px] text-[#8a94a6]">
              {busy ? "正在解析，请稍候…" : task ? "解析完成" : "解析失败"}
            </p>

            {busy ? (
              <div className="mt-8 flex flex-col items-center justify-center py-14">
                <span className="h-10 w-10 animate-spin rounded-full border-2 border-[#e4e9f1] border-t-[#7c3aed]" />
                <p className="mt-4 text-[12px] text-[#8a94a6]">通常需要 10-60 秒</p>
              </div>
            ) : task ? (
              <div className="mt-5 max-h-[62vh] overflow-auto">
                <ResultView prompt={task.prompt} negativePrompt={task.negative_prompt} analysis={task.analysis} />
              </div>
            ) : (
              <p className="mt-6 rounded-[10px] border border-[#f3d4d4] bg-[#fdf4f4] p-4 text-[13px] text-[#c43d3d]">
                {message}
              </p>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={close}
                className="h-9 rounded-[8px] border border-[#dfe5ef] px-4 text-[12px] text-[#475467]"
              >
                关闭
              </button>
              <Link
                href="/console/records"
                className="flex h-9 items-center rounded-[8px] bg-[#7c3aed] px-4 text-[12px] font-medium text-white"
              >
                查看解析记录
              </Link>
            </div>
          </div>
        </div>
      ) : null}
    </AppShell>
  );
}
