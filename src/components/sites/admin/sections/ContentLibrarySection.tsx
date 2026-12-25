"use client";

import { useState } from "react";

import { adminComicData, type AdminComicData } from "@/lib/api/admin";
import {
  applyAdminContentAction,
  createAdminContent,
  fetchAdminContent,
  updateAdminContent,
  type AdminEditorialItem,
  type EditorialAction,
  type EditorialKind,
  type EditorialPayload,
  type EditorialStatus,
} from "@/lib/api/content";

import {
  AdminBadge,
  AdminButton,
  AdminEmpty,
  AdminField,
  AdminModal,
  AdminPanel,
  AdminPagination,
  AdminTable,
  Td,
  Th,
  confirmAction,
  inputClass,
  textareaClass,
  useAdminLoad,
  useAdminToast,
} from "../ui";

type StatusFilter = EditorialStatus | "all";
type KindFilter = EditorialKind | "all";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "请求失败，请稍后重试";
}

const STATUS_TABS: { key: StatusFilter; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "draft", label: "草稿" },
  { key: "pending", label: "待审核" },
  { key: "approved", label: "已上架" },
  { key: "offline", label: "已下架" },
];

const KIND_TABS: { key: KindFilter; label: string }[] = [
  { key: "all", label: "全部类型" },
  { key: "comic", label: "漫剧带货案例" },
  { key: "video", label: "视频提示词/灵感" },
  { key: "image", label: "图片提示词/灵感" },
];

const KIND_LABELS: Record<EditorialKind, string> = {
  comic: "漫剧带货案例",
  video: "视频提示词/灵感",
  image: "图片提示词/灵感",
};

const KIND_SHORT_LABELS: Record<EditorialKind, string> = {
  comic: "漫剧带货",
  video: "视频",
  image: "图片",
};

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString("zh-CN", { hour12: false });
}

function statusBadge(status: EditorialStatus) {
  if (status === "approved") return <AdminBadge tone="green">已上架</AdminBadge>;
  if (status === "pending") return <AdminBadge tone="orange">待审核</AdminBadge>;
  if (status === "offline") return <AdminBadge tone="red">已下架</AdminBadge>;
  return <AdminBadge tone="gray">草稿</AdminBadge>;
}

const EMPTY_FORM: EditorialPayload = {
  kind: "comic",
  title: "",
  category: "",
  coverUrl: "",
  author: "漫剧工坊",
  description: "",
  prompt: "",
  tags: [],
  sort: 0,
  comicProjectId: 0,
};

function toPayload(item: AdminEditorialItem): EditorialPayload {
  return {
    kind: item.kind,
    title: item.title,
    category: item.category,
    coverUrl: item.coverUrl,
    author: item.author,
    description: item.description,
    prompt: item.prompt,
    tags: item.tags,
    sort: item.sort,
    comicProjectId: item.comicProjectId,
  };
}

function EditorForm({
  initial,
  comicData,
  saving,
  onSave,
  onClose,
}: {
  initial: AdminEditorialItem | null;
  comicData: AdminComicData | null;
  saving: boolean;
  onSave: (payload: EditorialPayload) => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState<EditorialPayload>(initial ? toPayload(initial) : EMPTY_FORM);
  const [tagsInput, setTagsInput] = useState(initial?.tags.join("，") ?? "");

  function patch(next: Partial<EditorialPayload>) {
    setForm((prev) => ({ ...prev, ...next }));
  }

  function selectComicProject(projectId: number) {
    const project = comicData?.projects.find((item) => item.id === projectId);
    if (!project) {
      patch({ comicProjectId: projectId });
      return;
    }
    const categoryName =
      comicData?.categories.find((item) => item.id === project.category_id)?.name ?? "";
    patch({
      comicProjectId: projectId,
      title: form.title.trim() ? form.title : project.title,
      category: form.category.trim() ? form.category : categoryName,
      coverUrl: form.coverUrl.trim() ? form.coverUrl : project.cover_url,
      description: form.description.trim() ? form.description : project.subtitle,
    });
  }

  const needsPrompt = form.kind !== "comic";
  const boundProject =
    form.kind === "comic" && form.comicProjectId
      ? comicData?.projects.find((item) => item.id === form.comicProjectId)
      : undefined;

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <AdminField label="内容类型" required>
          <select
            value={form.kind}
            onChange={(event) => patch({ kind: event.target.value as EditorialKind })}
            className={inputClass}
          >
            <option value="comic">{KIND_LABELS.comic}</option>
            <option value="video">{KIND_LABELS.video}</option>
            <option value="image">{KIND_LABELS.image}</option>
          </select>
        </AdminField>
        {form.kind === "comic" ? (
          <AdminField label="绑定漫剧剧本" hint="前台点击后将直接进入该剧本的漫剧带货向导">
            <select
              value={form.comicProjectId}
              onChange={(event) => selectComicProject(Number(event.target.value) || 0)}
              className={inputClass}
            >
              <option value={0}>不绑定（进入风格选择页）</option>
              {(comicData?.projects ?? []).map((project) => (
                <option key={project.id} value={project.id}>
                  {project.title}
                  {project.subtitle ? ` · ${project.subtitle}` : ""}
                </option>
              ))}
            </select>
          </AdminField>
        ) : (
          <AdminField label="内容形态">
            <div className="flex h-10 items-center rounded-lg border border-[#e4e9f2] bg-[#f8fafc] px-3 text-[13px] text-[#475467]">
              {form.kind === "image" ? "图片 · 点击进入生成图片并带入提示词" : "视频 · 点击进入生成视频并带入提示词"}
            </div>
          </AdminField>
        )}
        <AdminField label="标题" required className="sm:col-span-2">
          <input
            value={form.title}
            onChange={(event) => patch({ title: event.target.value })}
            className={inputClass}
            placeholder={
              form.kind === "comic"
                ? "例如：雪夜断刀｜男士理容套装植入"
                : form.kind === "image"
                  ? "例如：古装早市｜养生茶封面"
                  : "例如：逆袭打脸｜被辞退当天"
            }
          />
        </AdminField>
        <AdminField label="分类">
          <input
            value={form.category}
            onChange={(event) => patch({ category: event.target.value })}
            className={inputClass}
            placeholder="例如：邵氏风格"
          />
        </AdminField>
        <AdminField label="作者 / 来源">
          <input
            value={form.author}
            onChange={(event) => patch({ author: event.target.value })}
            className={inputClass}
          />
        </AdminField>
        <AdminField
          label="封面地址"
          hint="支持站内路径（/sites/...）或完整 URL；上架前必须填写，否则首页不展示。"
          className="sm:col-span-2"
        >
          <input
            value={form.coverUrl}
            onChange={(event) => patch({ coverUrl: event.target.value })}
            className={inputClass}
            placeholder="https://... 或 /sites/manju/templates/t1.jpg"
          />
        </AdminField>
        <AdminField label="标签" hint="用逗号分隔，最多 8 个">
          <input
            value={tagsInput}
            onChange={(event) => setTagsInput(event.target.value)}
            className={inputClass}
            placeholder="武侠, 男士理容, 硬朗"
          />
        </AdminField>
        <AdminField label="排序权重" hint="数字越小越靠前">
          <input
            type="number"
            value={form.sort}
            onChange={(event) => patch({ sort: Number(event.target.value) || 0 })}
            className={inputClass}
          />
        </AdminField>
        <AdminField label="简介" className="sm:col-span-2">
          <textarea
            value={form.description}
            onChange={(event) => patch({ description: event.target.value })}
            className={textareaClass}
            placeholder="一句话说明这个内容的看点"
          />
        </AdminField>
        {form.kind === "comic" ? (
          <div className="rounded-lg border border-[#e4e9f2] bg-[#f7f9fc] px-3.5 py-3 sm:col-span-2">
            <p className="text-[12px] font-medium text-[#374151]">项目剧本（取自漫剧视频带货 → 添加项目）</p>
            <p className="mt-1.5 whitespace-pre-wrap text-[12px] leading-5 text-[#667085]">
              {boundProject
                ? boundProject.base_script || "该项目尚未填写项目剧本，请到「添加项目」中补充。"
                : "未绑定项目时暂不展示剧本；绑定后首页卡片会直接读取该项目的项目剧本，进入向导用于改写和生成视频。"}
            </p>
          </div>
        ) : (
          <AdminField
            label="提示词"
            required={needsPrompt}
            hint="用户点击一键同款时会带入对应生成工具"
            className="sm:col-span-2"
          >
            <textarea
              value={form.prompt}
              onChange={(event) => patch({ prompt: event.target.value })}
              className={textareaClass}
              placeholder="用户一键同款时带入的提示词"
            />
          </AdminField>
        )}
        {form.coverUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={form.coverUrl}
            alt="封面预览"
            className="sm:col-span-2 h-36 w-full rounded-lg border border-[#e4e9f2] object-cover"
          />
        ) : null}
      </div>

      <footer className="mt-5 flex justify-end gap-2 border-t border-[#eef1f6] pt-4">
        <AdminButton variant="ghost" onClick={onClose}>
          取消
        </AdminButton>
        <AdminButton
          disabled={saving}
          onClick={() =>
            onSave({
              ...form,
              tags: tagsInput
                .split(/[,，]/)
                .map((tag) => tag.trim())
                .filter(Boolean),
            })
          }
        >
          {saving ? "保存中..." : "保存"}
        </AdminButton>
      </footer>
    </>
  );
}

export function ContentLibrarySection() {
  const notify = useAdminToast();
  const [status, setStatus] = useState<StatusFilter>("all");
  const [kind, setKind] = useState<KindFilter>("all");
  const [keywordInput, setKeywordInput] = useState("");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number[]>([]);
  const [editing, setEditing] = useState<AdminEditorialItem | "new" | null>(null);
  const [preview, setPreview] = useState<AdminEditorialItem | null>(null);
  const [rejecting, setRejecting] = useState<AdminEditorialItem[] | null>(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);

  const { data, loading, error, reload } = useAdminLoad(
    () => fetchAdminContent({ status, kind, keyword, page, limit: 10 }),
    [status, kind, keyword, page],
  );
  const { data: comicData } = useAdminLoad(() => adminComicData(), []);

  const items = data?.items ?? [];
  const previewProject =
    preview?.kind === "comic" && preview.comicProjectId
      ? comicData?.projects.find((item) => item.id === preview.comicProjectId)
      : undefined;
  const pageIds = items.map((item) => item.id);
  const selectedItems = items.filter((item) => selected.includes(item.id));
  const allSelected = pageIds.length > 0 && pageIds.every((id) => selected.includes(id));
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 10)));

  function resetView() {
    setSelected([]);
    setPage(1);
  }

  function changeStatus(next: StatusFilter) {
    setStatus(next);
    resetView();
  }

  function changeKind(next: KindFilter) {
    setKind(next);
    resetView();
  }

  function applyKeyword() {
    setKeyword(keywordInput.trim());
    resetView();
  }

  function toggleSelect(id: number) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((value) => value !== id) : [...prev, id]));
  }

  function toggleSelectAll() {
    if (allSelected) {
      setSelected((prev) => prev.filter((id) => !pageIds.includes(id)));
      return;
    }
    setSelected((prev) => Array.from(new Set([...prev, ...pageIds])));
  }

  async function runAction(action: EditorialAction, targets: AdminEditorialItem[], actionReason?: string) {
    if (!targets.length) return;
    setBusy(true);
    try {
      const result = await applyAdminContentAction({
        action,
        ids: targets.map((item) => item.id),
        reason: actionReason,
      });
      notify(
        result.affected
          ? `已处理 ${result.affected} 项内容`
          : "没有符合当前状态的内容可执行该操作",
        result.affected ? "success" : "info",
      );
      setSelected([]);
      setRejecting(null);
      setReason("");
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleSave(payload: EditorialPayload) {
    setSaving(true);
    try {
      if (editing && editing !== "new") {
        await updateAdminContent(editing.id, payload);
        notify("内容已更新", "success");
      } else {
        await createAdminContent(payload);
        notify("内容草稿已创建", "success");
      }
      setEditing(null);
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setSaving(false);
    }
  }

  function handleRemove(targets: AdminEditorialItem[]) {
    if (!targets.length) return;
    if (!confirmAction(`确定删除选中的 ${targets.length} 项内容？删除后不可恢复。`)) return;
    void runAction("remove", targets);
  }

  function rowActions(item: AdminEditorialItem) {
    const itemName = item.title;
    return (
      <div className="flex flex-wrap items-center gap-1">
        <AdminButton size="sm" variant="text" onClick={() => setPreview(item)}>
          预览
        </AdminButton>
        <AdminButton size="sm" variant="text" onClick={() => setEditing(item)}>
          编辑
        </AdminButton>
        {item.status === "draft" || item.status === "offline" ? (
          <AdminButton size="sm" variant="text" onClick={() => void runAction("submit", [item])}>
            提交审核
          </AdminButton>
        ) : null}
        {item.status === "pending" ? (
          <>
            <AdminButton size="sm" variant="text" onClick={() => void runAction("approve", [item])}>
              通过上架
            </AdminButton>
            <AdminButton
              size="sm"
              variant="danger"
              onClick={() => {
                setReason("");
                setRejecting([item]);
              }}
            >
              驳回
            </AdminButton>
          </>
        ) : null}
        {item.status === "approved" ? (
          <AdminButton
            size="sm"
            variant="danger"
            onClick={() => {
              if (confirmAction(`确定下架「${itemName}」？首页将立即停止展示。`)) {
                void runAction("offline", [item]);
              }
            }}
          >
            下架
          </AdminButton>
        ) : null}
        {item.status === "offline" ? (
          <AdminButton size="sm" variant="text" onClick={() => void runAction("publish", [item])}>
            重新上架
          </AdminButton>
        ) : null}
        <AdminButton size="sm" variant="danger" onClick={() => handleRemove([item])}>
          删除
        </AdminButton>
      </div>
    );
  }

  return (
    <>
      <AdminPanel
        title="内容/灵感库"
        description="统一管理漫剧带货案例、视频提示词/灵感、图片提示词/灵感：草稿 → 待审核 → 已上架 / 已下架。首页内容流只展示「已上架」且有封面的内容。"
        actions={
          <>
            <AdminButton variant="ghost" onClick={reload}>
              刷新
            </AdminButton>
            <AdminButton onClick={() => setEditing("new")}>新建内容</AdminButton>
          </>
        }
        bodyClassName="p-0"
      >
        <div className="border-b border-[#eef1f6] px-5 py-4">
          <div className="flex flex-wrap items-center gap-2">
            {STATUS_TABS.map((tab) => {
              const count = tab.key === "all" ? data?.counts.all : data?.counts[tab.key];
              const active = tab.key === status;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => changeStatus(tab.key)}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3.5 text-[13px] font-medium transition ${
                    active
                      ? "border-[#2563eb] bg-[#eff4ff] text-[#2563eb]"
                      : "border-[#d3dbe7] bg-white text-[#475467] hover:border-[#b9c4d4]"
                  }`}
                >
                  {tab.label}
                  <span
                    className={`rounded px-1.5 text-[11px] ${
                      active ? "bg-[#2563eb] text-white" : "bg-[#f2f4f7] text-[#7b8698]"
                    }`}
                  >
                    {typeof count === "number" ? count : 0}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <select
              value={kind}
              onChange={(event) => changeKind(event.target.value as KindFilter)}
              className={`${inputClass} w-[170px]`}
            >
              {KIND_TABS.map((option) => (
                <option key={option.key} value={option.key}>
                  {option.label}
                </option>
              ))}
            </select>
            <input
              value={keywordInput}
              onChange={(event) => setKeywordInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") applyKeyword();
              }}
              className={`${inputClass} w-[260px]`}
              placeholder="搜索标题、分类、作者或标签"
            />
            <AdminButton variant="ghost" onClick={applyKeyword}>
              搜索
            </AdminButton>
            {keyword ? (
              <AdminButton
                variant="ghost"
                onClick={() => {
                  setKeywordInput("");
                  setKeyword("");
                  resetView();
                }}
              >
                清除
              </AdminButton>
            ) : null}
          </div>

          {selectedItems.length ? (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-[#f8fafc] px-3 py-2">
              <span className="text-[12px] text-[#475467]">已选 {selectedItems.length} 项</span>
              <AdminButton size="sm" variant="ghost" disabled={busy} onClick={() => void runAction("submit", selectedItems)}>
                提交审核
              </AdminButton>
              <AdminButton size="sm" variant="ghost" disabled={busy} onClick={() => void runAction("approve", selectedItems)}>
                通过上架
              </AdminButton>
              <AdminButton
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setReason("");
                  setRejecting(selectedItems);
                }}
              >
                驳回
              </AdminButton>
              <AdminButton size="sm" variant="ghost" disabled={busy} onClick={() => void runAction("offline", selectedItems)}>
                下架
              </AdminButton>
              <AdminButton size="sm" variant="danger" disabled={busy} onClick={() => handleRemove(selectedItems)}>
                删除
              </AdminButton>
              <AdminButton size="sm" variant="text" onClick={() => setSelected([])}>
                取消选择
              </AdminButton>
            </div>
          ) : null}
        </div>

        {error ? (
          <div className="px-5 py-10 text-center text-[13px] text-[#d92d20]">
            {error}
            <div className="mt-3">
              <AdminButton size="sm" variant="ghost" onClick={reload}>
                重试
              </AdminButton>
            </div>
          </div>
        ) : loading && items.length === 0 ? (
          <div className="px-5 py-10 text-center text-[13px] text-[#7b8698]">加载中...</div>
        ) : items.length === 0 ? (
          <div className="p-5">
            <AdminEmpty>暂无内容，点击右上角「新建内容」开始创作。</AdminEmpty>
          </div>
        ) : (
          <AdminTable minWidth={980}>
            <thead>
              <tr>
                <Th className="w-10">
                  <input type="checkbox" checked={allSelected} onChange={toggleSelectAll} aria-label="全选" />
                </Th>
                <Th>内容</Th>
                <Th>类型</Th>
                <Th>作者 / 来源</Th>
                <Th>状态</Th>
                <Th>排序</Th>
                <Th>更新时间</Th>
                <Th>操作</Th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className={loading ? "opacity-60" : undefined}>
                  <Td>
                    <input
                      type="checkbox"
                      checked={selected.includes(item.id)}
                      onChange={() => toggleSelect(item.id)}
                      aria-label={`选择 ${item.title}`}
                    />
                  </Td>
                  <Td>
                    <div className="flex min-w-[240px] items-center gap-3">
                      {item.coverUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={item.coverUrl}
                          alt={item.title}
                          className="h-12 w-16 shrink-0 rounded-md border border-[#e4e9f2] object-cover"
                        />
                      ) : (
                        <span className="grid h-12 w-16 shrink-0 place-items-center rounded-md bg-[#f8fafc] text-[11px] text-[#b9c4d4]">
                          无封面
                        </span>
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-[#101828]">{item.title}</p>
                        <p className="mt-1 truncate text-[11px] text-[#7b8698]">
                          {item.category}
                          {item.kind === "comic" && item.comicProjectId
                            ? ` · 绑定漫剧剧本 #${item.comicProjectId}`
                            : ""}
                          {item.reason ? ` · 驳回原因：${item.reason}` : ""}
                        </p>
                      </div>
                    </div>
                  </Td>
                  <Td>
                    <AdminBadge tone={item.kind === "comic" ? "blue" : item.kind === "video" ? "orange" : "green"}>
                      {KIND_LABELS[item.kind]}
                    </AdminBadge>
                  </Td>
                  <Td className="whitespace-nowrap text-[12px] text-[#475467]">{item.author}</Td>
                  <Td>{statusBadge(item.status)}</Td>
                  <Td className="text-[12px] text-[#475467]">{item.sort}</Td>
                  <Td className="whitespace-nowrap text-[12px] text-[#7b8698]">
                    {formatTime(item.updateTime)}
                  </Td>
                  <Td>{rowActions(item)}</Td>
                </tr>
              ))}
            </tbody>
          </AdminTable>
        )}

        <div className="px-5 pb-5">
          <AdminPagination page={page} totalPages={totalPages} onChange={(next) => setPage(next)} />
        </div>
      </AdminPanel>

      <AdminModal
        open={editing !== null}
        title={editing && editing !== "new" ? "编辑内容" : "新建内容"}
        eyebrow="内容/灵感库"
        description="新建内容默认保存为草稿；提交审核并通过后才会在首页内容流展示。"
        onClose={() => setEditing(null)}
        width="760px"
      >
        {editing !== null ? (
          <EditorForm
            key={editing === "new" ? "new" : editing.id}
            initial={editing === "new" ? null : editing}
            comicData={comicData}
            saving={saving}
            onSave={(payload) => void handleSave(payload)}
            onClose={() => setEditing(null)}
          />
        ) : null}
      </AdminModal>

      <AdminModal
        open={preview !== null}
        title={preview?.title ?? ""}
        eyebrow={preview ? `${KIND_LABELS[preview.kind]} · ${preview.category}` : ""}
        onClose={() => setPreview(null)}
        width="720px"
      >
        {preview ? (
          <div className="space-y-4">
            {preview.coverUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={preview.coverUrl}
                alt={preview.title}
                className="h-60 w-full rounded-xl border border-[#e4e9f2] object-cover"
              />
            ) : (
              <div className="grid h-40 place-items-center rounded-xl bg-[#f8fafc] text-[12px] text-[#7b8698]">
                尚未设置封面，上架后首页不会展示
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#475467]">
              {statusBadge(preview.status)}
              <span>{preview.author}</span>
              <span>排序 {preview.sort}</span>
              <span>更新于 {formatTime(preview.updateTime)}</span>
            </div>
            {preview.kind === "comic" ? (
              <p className="rounded-lg bg-[#f7f9fc] px-3 py-2 text-[12px] leading-6 text-[#475467]">
                {preview.comicProjectId
                  ? `首页点击后进入漫剧带货向导：剧本 #${preview.comicProjectId}`
                  : "首页点击后进入漫剧带货风格选择页"}
              </p>
            ) : null}
            {preview.description ? (
              <p className="text-[13px] leading-6 text-[#101828]">{preview.description}</p>
            ) : null}
            {preview.kind === "comic" && previewProject?.base_script ? (
              <div>
                <p className="mb-1.5 text-[12px] font-medium text-[#374151]">项目剧本</p>
                <p className="whitespace-pre-wrap rounded-lg bg-[#f7f9fc] px-3 py-2 text-[12px] leading-6 text-[#475467]">
                  {previewProject.base_script}
                </p>
              </div>
            ) : null}
            {preview.kind !== "comic" && preview.prompt ? (
              <div>
                <p className="mb-1.5 text-[12px] font-medium text-[#374151]">提示词</p>
                <p className="rounded-lg bg-[#f7f9fc] px-3 py-2 text-[12px] leading-6 text-[#475467]">
                  {preview.prompt}
                </p>
              </div>
            ) : null}
            {preview.tags.length ? (
              <div className="flex flex-wrap gap-1.5">
                {preview.tags.map((tag) => (
                  <span key={tag} className="rounded bg-[#f2f4f7] px-2 py-1 text-[11px] text-[#7b8698]">
                    {tag}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </AdminModal>

      <AdminModal
        open={rejecting !== null}
        title="驳回内容"
        eyebrow="内容/灵感库"
        description="驳回后内容将进入「已下架」，可修改后重新提交审核。"
        onClose={() => setRejecting(null)}
        width="520px"
      >
        <AdminField label="驳回原因" required>
          <textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            className={textareaClass}
            placeholder="请说明需要修改的问题"
          />
        </AdminField>
        <footer className="mt-5 flex justify-end gap-2 border-t border-[#eef1f6] pt-4">
          <AdminButton variant="ghost" onClick={() => setRejecting(null)}>
            取消
          </AdminButton>
          <AdminButton
            variant="danger"
            disabled={busy || !reason.trim()}
            onClick={() => {
              if (rejecting) void runAction("reject", rejecting, reason.trim());
            }}
          >
            确认驳回
          </AdminButton>
        </footer>
      </AdminModal>
    </>
  );
}
