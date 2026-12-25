"use client";

import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";
import { ErrorState } from "@/components/ui/error-state";
import { Modal } from "@/components/ui/modal";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import {
  createProject,
  deleteProject,
  duplicateProject,
  listProjects,
  updateProject,
  type ProjectRecord,
} from "@/lib/api/projects";
import { errorMessage, assetUrl } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useAuth } from "./providers";

const PAGE_SIZE = 12;

const STATUS_TABS: { value: string; label: string }[] = [
  { value: "", label: "全部" },
  { value: "draft", label: "草稿" },
  { value: "generating", label: "生成中" },
  { value: "done", label: "已完成" },
  { value: "failed", label: "失败" },
];

const TYPE_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "全部类型" },
  { value: "comic", label: "漫剧" },
  { value: "image", label: "电商图" },
  { value: "video", label: "视频" },
];

const TYPE_LABELS: Record<string, string> = {
  comic: "漫剧",
  image: "电商图",
  video: "视频",
};

const STATUS_LABELS: Record<string, string> = {
  draft: "草稿",
  generating: "生成中",
  done: "已完成",
  failed: "失败",
};

function statusTone(status: string): string {
  if (status === "done") return "bg-success-soft text-success";
  if (status === "generating") return "bg-warning-soft text-warning";
  if (status === "failed") return "bg-danger-soft text-danger";
  return "bg-surface-muted text-ink-muted";
}

function formatWhen(value: string): string {
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return "";
  return new Date(time).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ProjectsLibrary() {
  const { user, ready, openLogin } = useAuth();
  const { toast } = useToast();

  const [items, setItems] = useState<ProjectRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [version, setVersion] = useState(0);
  const [status, setStatus] = useState("");
  const [type, setType] = useState("");
  const [keyword, setKeyword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [newTitle, setNewTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [renameTarget, setRenameTarget] = useState<ProjectRecord | null>(null);
  const [renameTitle, setRenameTitle] = useState("");
  const [renaming, setRenaming] = useState(false);

  useEffect(() => {
    setPage(0);
  }, [status, type]);

  useEffect(() => {
    if (!ready) return;
    if (!user) {
      setItems([]);
      setTotal(0);
      return;
    }
    setLoading(true);
    setError("");
    void listProjects({ status, type, limit: PAGE_SIZE, offset: page * PAGE_SIZE })
      .then((data) => {
        setItems(data.items);
        setTotal(data.total);
      })
      .catch((fetchError) => setError(errorMessage(fetchError)))
      .finally(() => setLoading(false));
  }, [ready, user, status, type, page, version]);

  const reload = () => setVersion((value) => value + 1);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const visible = useMemo(
    () =>
      items.filter((item) =>
        keyword.trim() ? (item.title || "未命名项目").toLowerCase().includes(keyword.trim().toLowerCase()) : true,
      ),
    [items, keyword],
  );

  async function handleCreate() {
    if (!requireLogin()) return;
    setCreating(true);
    try {
      const created = await createProject({ type: type || "comic", title: newTitle.trim() || "未命名项目" });
      setNewTitle("");
      setPage(0);
      setStatus("");
      setKeyword("");
      if (created.status !== status && status) {
        reload();
      } else {
        setItems((list) => [created, ...list]);
        setTotal((value) => value + 1);
      }
      toast({ tone: "success", title: "项目已创建", description: created.title || "未命名项目" });
    } catch (createError) {
      toast({ tone: "error", title: "创建失败", description: errorMessage(createError) });
    } finally {
      setCreating(false);
    }
  }

  function requireLogin(): boolean {
    if (user) return true;
    openLogin();
    return false;
  }

  async function handleRename() {
    if (!renameTarget) return;
    const title = renameTitle.trim();
    if (!title) {
      toast({ tone: "warning", title: "项目名称不能为空" });
      return;
    }
    setRenaming(true);
    try {
      const updated = await updateProject(renameTarget.id, { title });
      setItems((list) => list.map((item) => (item.id === updated.id ? updated : item)));
      setRenameTarget(null);
      toast({ tone: "success", title: "已重命名", description: title });
    } catch (renameError) {
      toast({ tone: "error", title: "重命名失败", description: errorMessage(renameError) });
    } finally {
      setRenaming(false);
    }
  }

  async function handleCopy(project: ProjectRecord) {
    setBusyId(project.id);
    try {
      const copied = await duplicateProject(project);
      setItems((list) => [copied, ...list]);
      setTotal((value) => value + 1);
      toast({ tone: "success", title: "已复制项目", description: copied.title || "未命名项目" });
    } catch (copyError) {
      toast({ tone: "error", title: "复制失败", description: errorMessage(copyError) });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(project: ProjectRecord) {
    if (!window.confirm(`确定删除项目「${project.title || "未命名项目"}」吗？删除后不可恢复。`)) return;
    setBusyId(project.id);
    try {
      await deleteProject(project.id);
      setItems((list) => list.filter((item) => item.id !== project.id));
      setTotal((value) => Math.max(0, value - 1));
      toast({ tone: "success", title: "项目已删除" });
    } catch (deleteError) {
      toast({ tone: "error", title: "删除失败", description: errorMessage(deleteError) });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="rounded-[14px] border border-hairline bg-surface p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[20px] font-semibold text-ink-strong">项目库</h1>
          <p className="mt-1 text-[13px] text-ink-muted">集中管理漫剧、电商图与视频项目，支持筛选、重命名、复制与删除。</p>
        </div>
        <div className="flex w-full items-center gap-2 rounded-[10px] border border-hairline bg-surface p-1 pl-3 sm:w-auto">
          <input
            value={newTitle}
            onChange={(event) => setNewTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void handleCreate();
            }}
            placeholder="新项目名称"
            className="h-8 min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-dim sm:w-[160px] sm:flex-none"
          />
          <Button type="button" variant="brand" size="md" onClick={() => void handleCreate()} disabled={creating}>
            {creating ? "创建中…" : "新建项目"}
          </Button>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="项目状态">
          {STATUS_TABS.map((item) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={status === item.value}
              onClick={() => setStatus(item.value)}
              className={cn(
                "rounded-[8px] px-3 py-1.5 text-[12px] transition",
                status === item.value
                  ? "bg-brand-soft font-medium text-brand-strong"
                  : "bg-surface-muted text-ink-muted",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
        <select
          value={type}
          onChange={(event) => setType(event.target.value)}
          className="h-9 rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
          aria-label="项目类型"
        >
          {TYPE_OPTIONS.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
        <input
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          placeholder="搜索项目名称"
          className="h-9 min-w-0 flex-1 rounded-[8px] border border-hairline bg-surface px-3 text-[12px] text-ink outline-none placeholder:text-ink-dim focus:border-brand sm:max-w-[220px]"
        />
      </div>

      {error && !items.length ? (
        <ErrorState className="mt-6" title="项目加载失败" description={error} onRetry={reload} />
      ) : !ready || loading ? (
        <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((item) => (
            <Skeleton key={item} className="h-[240px] w-full" />
          ))}
        </div>
      ) : !user ? (
        <Empty
          className="mt-6"
          title="登录后查看项目库"
          description="登录后可创建项目、按状态筛选，并对项目进行重命名、复制与删除。"
          action={
            <Button type="button" variant="brand" size="md" onClick={() => openLogin()}>
              登录 / 注册
            </Button>
          }
        />
      ) : !items.length ? (
        <Empty
          className="mt-6"
          title={status || type ? "当前筛选下没有项目" : "暂无项目"}
          description={status || type ? "试试切换状态或类型筛选。" : "在上方输入名称并新建项目，开始你的第一条漫剧创作。"}
          action={
            status || type ? (
              <Button
                type="button"
                variant="soft"
                size="md"
                onClick={() => {
                  setStatus("");
                  setType("");
                }}
              >
                清空筛选
              </Button>
            ) : undefined
          }
        />
      ) : !visible.length ? (
        <Empty
          className="mt-6"
          title="没有匹配的项目"
          description={`没有名称包含“${keyword.trim()}”的项目。`}
          action={
            <Button type="button" variant="soft" size="md" onClick={() => setKeyword("")}>
              清空关键词
            </Button>
          }
        />
      ) : (
        <>
          <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {visible.map((item) => (
              <article
                key={item.id}
                className="flex flex-col overflow-hidden rounded-[12px] border border-hairline bg-surface"
              >
                <div className="relative aspect-[16/9] bg-surface-muted">
                  {item.coverUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={assetUrl(item.coverUrl)}
                      alt={item.title || "项目封面"}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-[28px] text-ink-dim">
                      {item.type === "comic" ? "▣" : item.type === "video" ? "▷" : "▧"}
                    </div>
                  )}
                  <span
                    className={cn(
                      "absolute left-2 top-2 rounded-full px-2.5 py-0.5 text-[10px]",
                      statusTone(item.status),
                    )}
                  >
                    {STATUS_LABELS[item.status] || item.status}
                  </span>
                </div>
                <div className="flex flex-1 flex-col p-4">
                  <h3 className="truncate text-[14px] font-medium text-ink-strong" title={item.title || "未命名项目"}>
                    {item.title || "未命名项目"}
                  </h3>
                  <p className="mt-1 text-[11px] text-ink-dim">
                    {TYPE_LABELS[item.type] || item.type} · 更新于 {formatWhen(item.updateTime)}
                  </p>
                  <div className="mt-auto flex items-center gap-3 pt-3 text-[12px]">
                    <button
                      type="button"
                      onClick={() => {
                        setRenameTarget(item);
                        setRenameTitle(item.title || "未命名项目");
                      }}
                      className="text-brand transition hover:text-brand-strong"
                    >
                      重命名
                    </button>
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => void handleCopy(item)}
                      className="text-ink-muted transition hover:text-brand disabled:opacity-50"
                    >
                      复制
                    </button>
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => void handleDelete(item)}
                      className="ml-auto text-ink-dim transition hover:text-danger disabled:opacity-50"
                    >
                      删除
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>

          {total > PAGE_SIZE ? (
            <div className="mt-5 flex items-center justify-center gap-3 text-[12px] text-ink-muted">
              <button
                type="button"
                disabled={page <= 0}
                onClick={() => setPage((value) => Math.max(0, value - 1))}
                className="rounded-[6px] border border-hairline px-3 py-1.5 disabled:opacity-40"
              >
                上一页
              </button>
              <span>
                {page + 1} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page + 1 >= totalPages}
                onClick={() => setPage((value) => Math.min(totalPages - 1, value + 1))}
                className="rounded-[6px] border border-hairline px-3 py-1.5 disabled:opacity-40"
              >
                下一页
              </button>
            </div>
          ) : null}
        </>
      )}

      <Modal
        open={Boolean(renameTarget)}
        onClose={() => setRenameTarget(null)}
        title="重命名项目"
        description={renameTarget ? `当前名称：${renameTarget.title || "未命名项目"}` : undefined}
        footer={
          <>
            <Button type="button" variant="outline" size="lg" onClick={() => setRenameTarget(null)}>
              取消
            </Button>
            <Button type="button" variant="brand" size="lg" onClick={() => void handleRename()} disabled={renaming}>
              {renaming ? "保存中…" : "保存"}
            </Button>
          </>
        }
      >
        <label className="block text-[12px] text-ink-muted">
          项目名称
          <input
            value={renameTitle}
            onChange={(event) => setRenameTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void handleRename();
            }}
            autoFocus
            maxLength={80}
            className="mt-1.5 h-10 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink outline-none focus:border-brand"
          />
        </label>
      </Modal>
    </section>
  );
}
