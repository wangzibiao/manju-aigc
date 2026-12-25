"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { ConsoleShell } from "@/components/layout/console-shell";
import { useAuth } from "@/components/sites/manju/providers";
import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";
import {
  createImageProject,
  deleteImageProject,
  duplicateImageProject,
  errorMessage,
  formatTime,
  imageProjects,
  importWorkflow,
  updateImageProject,
  workflowTemplates,
  type ImageProject,
} from "@/lib/api";

export default function Page() {
  return (
    <ConsoleShell tool="projects">
      <WorkflowLibrary />
    </ConsoleShell>
  );
}

function Badge({ children, tone = "gray" }: { children: React.ReactNode; tone?: "gray" | "brand" | "orange" }) {
  const cls =
    tone === "brand"
      ? "bg-brand-soft text-brand"
      : tone === "orange"
        ? "bg-[#fff4e8] text-[#b54708]"
        : "bg-surface-muted text-ink-muted";
  return <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${cls}`}>{children}</span>;
}

function WorkflowCard({
  item,
  own,
  busy,
  onOpen,
  onCopy,
  onDelete,
}: {
  item: ImageProject;
  own: boolean;
  busy: boolean;
  onOpen: () => void;
  onCopy: () => void;
  onDelete?: () => void;
}) {
  return (
    <div className="group flex flex-col overflow-hidden rounded-[14px] border border-hairline bg-surface transition hover:-translate-y-0.5 hover:shadow-[0_16px_36px_rgba(15,23,42,0.08)]">
      <button
        type="button"
        onClick={onOpen}
        className="relative block h-[132px] w-full overflow-hidden bg-[linear-gradient(135deg,#eef4ff,#f8f5ff_55%,#fff4ec)] text-left"
      >
        <span className="absolute inset-0 opacity-60 [background-image:radial-gradient(circle_at_1px_1px,rgba(21,94,239,0.16)_1px,transparent_0)] [background-size:18px_18px]" />
        <span className="absolute left-4 top-4 flex items-center gap-1.5">
          {item.is_official ? <Badge tone="orange">官方模板</Badge> : null}
          {item.is_public ? <Badge tone="brand">全员可用</Badge> : null}
          {!item.is_official && !item.is_public ? <Badge>仅自己</Badge> : null}
        </span>
        <span className="absolute bottom-3 right-4 rounded-full bg-surface/85 px-2 py-0.5 text-[11px] text-ink-muted">
          {item.node_count} 个节点
        </span>
        <span className="absolute bottom-3 left-4 text-[15px] font-semibold text-ink-strong">{item.title}</span>
      </button>
      <div className="flex flex-1 flex-col gap-2 px-4 pb-4 pt-3">
        <p className="line-clamp-2 min-h-[34px] text-[12px] leading-[17px] text-ink-muted">
          {item.description || "自由画布工作流：可自由编排输入、模型与输出节点。"}
        </p>
        <div className="mt-auto flex items-center justify-between text-[11px] text-ink-dim">
          <span>{own ? `更新于 ${formatTime(item.update_time)}` : item.owner_name || "官方"}</span>
          <span className="flex items-center gap-1">
            <button
              type="button"
              disabled={busy}
              onClick={onOpen}
              className="h-7 rounded-[6px] bg-brand px-2.5 text-[11px] font-medium text-white disabled:opacity-60"
            >
              打开
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={onCopy}
              className="h-7 rounded-[6px] border border-hairline px-2.5 text-[11px] text-ink-strong hover:border-brand hover:text-brand disabled:opacity-60"
            >
              复制
            </button>
            {own && onDelete ? (
              <button
                type="button"
                disabled={busy}
                onClick={onDelete}
                className="h-7 rounded-[6px] px-2 text-[11px] text-ink-dim hover:bg-danger-soft hover:text-danger disabled:opacity-60"
              >
                删除
              </button>
            ) : null}
          </span>
        </div>
      </div>
    </div>
  );
}

function WorkflowLibrary() {
  const router = useRouter();
  const { user, ready, openLogin, requireLogin } = useAuth();
  const [mine, setMine] = useState<ImageProject[]>([]);
  const [templates, setTemplates] = useState<ImageProject[]>([]);
  const [keyword, setKeyword] = useState("");
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState(0);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [creating, setCreating] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!ready) return;
    if (!user) {
      setMine([]);
      setTemplates([]);
      return;
    }
    setLoading(true);
    setError("");
    void Promise.all([imageProjects(), workflowTemplates()])
      .then(([own, shared]) => {
        setMine(own);
        setTemplates(shared);
      })
      .catch((cause) => setError(errorMessage(cause)))
      .finally(() => setLoading(false));
  }, [ready, user]);

  const filteredMine = useMemo(() => {
    const key = keyword.trim().toLowerCase();
    if (!key) return mine;
    return mine.filter(
      (item) =>
        item.title.toLowerCase().includes(key) ||
        (item.description || "").toLowerCase().includes(key),
    );
  }, [mine, keyword]);

  const filteredTemplates = useMemo(() => {
    const key = keyword.trim().toLowerCase();
    if (!key) return templates;
    return templates.filter(
      (item) =>
        item.title.toLowerCase().includes(key) ||
        (item.description || "").toLowerCase().includes(key),
    );
  }, [templates, keyword]);

  async function handleCreate() {
    if (!requireLogin(() => setDialogOpen(true))) return;
    setCreating(true);
    setError("");
    try {
      const created = await createImageProject(name.trim() || "未命名工作流");
      if (description.trim()) {
        await updateImageProject(created.id, { description: description.trim() });
      }
      setDialogOpen(false);
      setName("");
      setDescription("");
      router.push(`/projects/${created.id}`);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setCreating(false);
    }
  }

  async function handleImport(file: File) {
    if (!requireLogin()) return;
    setError("");
    setMessage("");
    try {
      const payload = JSON.parse(await file.text()) as Record<string, unknown>;
      const nodes = Array.isArray(payload.nodes) ? payload.nodes : [];
      if (!nodes.length) throw new Error("文件里没有 nodes 节点列表");
      setCreating(true);
      const created = await importWorkflow({
        title: typeof payload.title === "string" ? payload.title : file.name.replace(/\.json$/i, ""),
        description: typeof payload.description === "string" ? payload.description : "",
        nodes,
        edges: Array.isArray(payload.edges) ? payload.edges : [],
      });
      router.push(`/projects/${created.id}`);
    } catch (cause) {
      setError(cause instanceof SyntaxError ? "文件不是合法的 JSON" : errorMessage(cause));
    } finally {
      setCreating(false);
    }
  }

  async function handleCopy(item: ImageProject) {
    if (!requireLogin()) return;
    setBusyId(item.id);
    setError("");
    try {
      const copy = await duplicateImageProject(item.id);
      setMine((items) => [{ ...copy, node_count: copy.nodes.length }, ...items]);
      setMessage(`已复制「${item.title}」到自己工作流`);
      router.push(`/projects/${copy.id}`);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyId(0);
    }
  }

  async function handleDelete(item: ImageProject) {
    if (!window.confirm(`确定删除工作流「${item.title}」吗？`)) return;
    setBusyId(item.id);
    setError("");
    try {
      await deleteImageProject(item.id);
      setMine((items) => items.filter((current) => current.id !== item.id));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyId(0);
    }
  }

  if (!ready) {
    return <div className="py-16 text-center text-[13px] text-ink-dim">加载中…</div>;
  }

  if (!user) {
    return (
      <div className="relative min-h-[60vh]">
        <div className="pointer-events-none select-none blur-[3px]">
          <div className="rounded-[18px] border border-hairline bg-surface p-8">
            <p className="text-[12px] uppercase tracking-[0.28em] text-ink-dim">Canvas · Advanced</p>
            <h1 className="mt-3 text-[38px] font-bold text-ink-strong">自由画布</h1>
            <p className="mt-3 text-[14px] text-ink-muted">高级编排：用无限画布自由连接输入、模型与输出节点。</p>
          </div>
        </div>
        <div className="absolute inset-0 z-10 flex items-center justify-center px-4">
          <div className="w-full max-w-[420px] rounded-[18px] border border-hairline bg-surface p-8 text-center shadow-[0_24px_70px_rgba(15,23,42,0.14)]">
            <h2 className="text-[22px] font-semibold text-ink-strong">登录后使用自由画布</h2>
            <p className="mt-2 text-[13px] leading-6 text-ink-muted">
              登录后可创建、导入和运行画布工作流，也能使用官方模板快速开始。
            </p>
            <button
              type="button"
              onClick={() => openLogin("login")}
              className="mt-6 h-10 w-full rounded-[8px] bg-[linear-gradient(100deg,#ff8a2b,#fb4512)] text-[14px] font-semibold text-white"
            >
              登录 / 注册
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="manju-tool">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.28em] text-ink-dim">Canvas · Advanced</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <h1 className="text-[28px] font-bold text-ink-strong">自由画布</h1>
            <span className="rounded-full bg-[#fff4e8] px-2.5 py-1 text-[11px] font-medium text-[#b54708]">
              高级编排
            </span>
          </div>
          <p className="mt-1 text-[13px] text-ink-muted">
            面向进阶用户的自由画布：连接输入、模型与工具节点，按自己的流程运行。
            <Link
              href="/console/scenarios"
              className="ml-1.5 font-medium text-brand-strong transition hover:text-brand hover:underline"
            >
              标准需求先去场景方案 →
            </Link>
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="rounded-full bg-surface px-4 py-1.5 text-[12px] text-ink-muted shadow-[0_6px_18px_rgba(15,23,42,0.05)]">
            剩余 {user.points} 点
          </span>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void handleImport(file);
            }}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={creating}
            className="h-9 rounded-[8px] border border-hairline px-4 text-[12px] font-medium text-ink-strong hover:border-brand hover:text-brand disabled:opacity-60"
          >
            导入工作流
          </button>
          <button
            type="button"
            onClick={() => {
              if (!requireLogin(() => setDialogOpen(true))) return;
              setDialogOpen(true);
            }}
            disabled={creating}
            className="h-9 rounded-[8px] bg-brand px-5 text-[12px] font-semibold text-white disabled:opacity-60"
          >
            新建工作流
          </button>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <div className="flex h-10 min-w-[280px] flex-1 items-center gap-2 rounded-[10px] border border-hairline bg-surface px-3 md:max-w-[420px]">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4 text-ink-dim" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m16.5 16.5 4 4" />
          </svg>
          <input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="搜索工作流名称或描述"
            className="h-full w-full bg-transparent text-[13px] outline-none placeholder:text-ink-dim"
          />
        </div>
        <span className="text-[12px] text-ink-dim">
          我的工作流 {mine.length} 个 · 官方模板 {templates.length} 个
        </span>
      </div>

      {error ? (
        <p className="mt-4 rounded-[8px] border border-danger/30 bg-danger-soft px-4 py-2.5 text-[12px] text-danger">
          {error}
        </p>
      ) : null}
      {message ? (
        <p className="mt-4 rounded-[8px] border border-brand/30 bg-brand-soft px-4 py-2.5 text-[12px] text-ink-muted">
          {message}
        </p>
      ) : null}

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[16px] font-semibold text-ink-strong">我的工作流</h2>
            {keyword ? <span className="text-[11px] text-ink-dim">筛选出 {filteredMine.length} 个</span> : null}
          </div>
          {loading ? (
            <div className="rounded-[14px] border border-dashed border-hairline bg-surface py-20 text-center text-[13px] text-ink-dim">
              加载中…
            </div>
          ) : filteredMine.length ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {filteredMine.map((item) => (
                <WorkflowCard
                  key={item.id}
                  item={item}
                  own
                  busy={busyId === item.id}
                  onOpen={() => router.push(`/projects/${item.id}`)}
                  onCopy={() => void handleCopy(item)}
                  onDelete={() => void handleDelete(item)}
                />
              ))}
            </div>
          ) : (
            <Empty
              title={keyword ? "没有匹配的工作流" : "还没有工作流"}
              description={keyword ? "换个关键词试试。" : "新建一个空白工作流，或使用官方模板库一键使用。"}
              action={
                keyword ? (
                  <Button type="button" variant="soft" size="md" onClick={() => setKeyword("")}>
                    清空关键词
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="brand"
                    size="md"
                    onClick={() => {
                      if (!requireLogin(() => setDialogOpen(true))) return;
                      setDialogOpen(true);
                    }}
                  >
                    新建工作流
                  </Button>
                )
              }
            />
          )}
        </section>

        <aside className="h-fit rounded-[14px] border border-hairline bg-surface">
          <div className="flex items-center justify-between border-b border-hairline px-4 py-3">
            <div>
              <h2 className="text-[15px] font-semibold text-ink-strong">官方模板库</h2>
              <p className="mt-0.5 text-[11px] text-ink-dim">官方发布，一键复制成自己的工作流</p>
            </div>
            <Badge tone="orange">官方</Badge>
          </div>
          <div className="max-h-[620px] space-y-2 overflow-auto p-3">
            {filteredTemplates.length ? (
              filteredTemplates.map((item) => (
                <div
                  key={item.id}
                  className="rounded-[10px] border border-hairline bg-surface-muted/60 px-3 py-2.5 transition hover:border-brand/50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <strong className="truncate text-[12px] text-ink-strong">{item.title}</strong>
                    {item.is_official ? <Badge tone="orange">模板</Badge> : <Badge>共享</Badge>}
                  </div>
                  <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-ink-muted">
                    {item.description || "官方预制工作流，复制后即可在画布中自由修改。"}
                  </p>
                  <div className="mt-2 flex items-center justify-between">
                    <span className="text-[10px] text-ink-dim">{item.node_count} 个节点</span>
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => void handleCopy(item)}
                      className="h-7 rounded-[6px] bg-brand-soft px-2.5 text-[11px] font-medium text-brand disabled:opacity-60"
                    >
                      使用模板
                    </button>
                  </div>
                </div>
              ))
            ) : (
              <Empty
                className="border-0 bg-transparent px-2 py-8"
                title={keyword ? "没有匹配的模板" : "暂无官方模板"}
                description={keyword ? "换个关键词试试。" : "后台模板上架后会显示在这里。"}
              />
            )}
          </div>
        </aside>
      </div>

      {dialogOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(15,23,42,0.45)] px-4">
          <div className="w-full max-w-[440px] rounded-[16px] border border-hairline bg-surface p-6 shadow-[0_24px_70px_rgba(15,23,42,0.2)]">
            <h3 className="text-[18px] font-semibold text-ink-strong">新建工作流</h3>
            <p className="mt-1 text-[12px] text-ink-muted">创建后进入无限画布，从左侧节点面板开始搭建。</p>
            <label className="mt-4 block text-[12px] text-ink-muted">
              名称
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="例如：商品主图生成"
                className="mt-1 h-9 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] outline-none focus:border-brand"
              />
            </label>
            <label className="mt-3 block text-[12px] text-ink-muted">
              描述（可选）
              <textarea
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                rows={3}
                placeholder="简单说明这个工作流解决什么问题"
                className="mt-1 w-full resize-none rounded-[8px] border border-hairline bg-surface px-3 py-2 text-[13px] outline-none focus:border-brand"
              />
            </label>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDialogOpen(false)}
                className="h-9 rounded-[8px] border border-hairline px-4 text-[12px] text-ink-muted"
              >
                取消
              </button>
              <button
                type="button"
                disabled={creating}
                onClick={() => void handleCreate()}
                className="h-9 rounded-[8px] bg-brand px-5 text-[12px] font-semibold text-white disabled:opacity-60"
              >
                {creating ? "创建中…" : "创建并打开"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
