"use client";

import { useState } from "react";

import { errorMessage } from "@/lib/api/client";
import {
  applyAdminTemplateAction,
  createAdminTemplate,
  fetchAdminTemplates,
  updateAdminTemplate,
  type AdminTemplateItem,
  type TemplateAction,
  type TemplatePayload,
  type TemplateStatus,
} from "@/lib/api/content-templates";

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
  useAdminLoad,
  useAdminToast,
} from "../ui";

type StatusFilter = TemplateStatus | "all";

const STATUS_TABS: { key: StatusFilter; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "draft", label: "草稿" },
  { key: "published", label: "已上架" },
  { key: "offline", label: "已下架" },
];

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString("zh-CN", { hour12: false });
}

function statusBadge(status: TemplateStatus) {
  if (status === "published") return <AdminBadge tone="green">已上架</AdminBadge>;
  if (status === "offline") return <AdminBadge tone="red">已下架</AdminBadge>;
  return <AdminBadge tone="gray">草稿</AdminBadge>;
}

const EMPTY_FORM: TemplatePayload = {
  title: "",
  subtitle: "",
  category: "运营模板",
  coverUrl: "",
  remoteProjectId: 0,
  sort: 0,
};

function TemplateForm({
  initial,
  saving,
  onSave,
  onClose,
}: {
  initial: AdminTemplateItem | null;
  saving: boolean;
  onSave: (payload: TemplatePayload) => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState<TemplatePayload>(
    initial
      ? {
          title: initial.title,
          subtitle: initial.subtitle,
          category: initial.category,
          coverUrl: initial.coverUrl,
          remoteProjectId: initial.remoteProjectId,
          sort: initial.sort,
        }
      : EMPTY_FORM,
  );

  function patch(next: Partial<TemplatePayload>) {
    setForm((prev) => ({ ...prev, ...next }));
  }

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <AdminField label="模板名称" required className="sm:col-span-2">
          <input
            value={form.title}
            onChange={(event) => patch({ title: event.target.value })}
            className={inputClass}
            placeholder="例如：豪门赘婿逆袭｜男士理容"
          />
        </AdminField>
        <AdminField
          label="漫剧模板 ID"
          required
          hint="对应源站漫剧项目 ID，套用时将打开该模板的四步向导。"
        >
          <input
            type="number"
            value={form.remoteProjectId || ""}
            onChange={(event) => patch({ remoteProjectId: Number(event.target.value) || 0 })}
            className={inputClass}
            placeholder="例如：12"
          />
        </AdminField>
        <AdminField label="分类">
          <input
            value={form.category}
            onChange={(event) => patch({ category: event.target.value })}
            className={inputClass}
            placeholder="例如：都市逆袭"
          />
        </AdminField>
        <AdminField label="副标题" className="sm:col-span-2">
          <input
            value={form.subtitle}
            onChange={(event) => patch({ subtitle: event.target.value })}
            className={inputClass}
            placeholder="例如：强冲突开场 + 产品功能植入"
          />
        </AdminField>
        <AdminField
          label="封面地址"
          hint="不填则沿用源站模板封面；支持站内路径或完整 URL。"
          className="sm:col-span-2"
        >
          <input
            value={form.coverUrl}
            onChange={(event) => patch({ coverUrl: event.target.value })}
            className={inputClass}
            placeholder="https://... 或 /sites/manju/..."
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
        {form.coverUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={form.coverUrl}
            alt="封面预览"
            className="h-28 w-full rounded-lg border border-[#e4e9f2] object-cover sm:col-span-2"
          />
        ) : null}
      </div>

      <footer className="mt-5 flex justify-end gap-2 border-t border-[#eef1f6] pt-4">
        <AdminButton variant="ghost" onClick={onClose}>
          取消
        </AdminButton>
        <AdminButton disabled={saving} onClick={() => onSave(form)}>
          {saving ? "保存中..." : "保存"}
        </AdminButton>
      </footer>
    </>
  );
}

export function ContentTemplatesSection() {
  const notify = useAdminToast();
  const [status, setStatus] = useState<StatusFilter>("all");
  const [keywordInput, setKeywordInput] = useState("");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number[]>([]);
  const [editing, setEditing] = useState<AdminTemplateItem | "new" | null>(null);
  const [preview, setPreview] = useState<AdminTemplateItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);

  const { data, loading, error, reload } = useAdminLoad(
    () => fetchAdminTemplates({ status, keyword, page, limit: 10 }),
    [status, keyword, page],
  );

  const items = data?.items ?? [];
  const pageIds = items.map((item) => item.id);
  const selectedItems = items.filter((item) => selected.includes(item.id));
  const allSelected = pageIds.length > 0 && pageIds.every((id) => selected.includes(id));
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 10)));

  function resetView() {
    setSelected([]);
    setPage(1);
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

  async function runAction(action: TemplateAction, targets: AdminTemplateItem[]) {
    if (!targets.length) return;
    setBusy(true);
    try {
      const result = await applyAdminTemplateAction({
        action,
        ids: targets.map((item) => item.id),
      });
      notify(
        result.affected
          ? `已处理 ${result.affected} 个模板`
          : "没有符合当前状态的模板可执行该操作",
        result.affected ? "success" : "info",
      );
      setSelected([]);
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleSave(payload: TemplatePayload) {
    setSaving(true);
    try {
      if (editing && editing !== "new") {
        await updateAdminTemplate(editing.id, payload);
        notify("模板已更新", "success");
      } else {
        await createAdminTemplate(payload);
        notify("模板已保存为草稿", "success");
      }
      setEditing(null);
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setSaving(false);
    }
  }

  function handleRemove(targets: AdminTemplateItem[]) {
    if (!targets.length) return;
    if (!confirmAction(`确定删除选中的 ${targets.length} 个模板？删除后不可恢复。`)) return;
    void runAction("remove", targets);
  }

  return (
    <>
      <AdminPanel
        title="内容模板"
        description="维护漫剧向导精选模板：上架后作为剧情快捷入口出现在工作台「热门漫剧模板」，点击即可进入四步向导套用。"
        actions={
          <>
            <AdminButton variant="ghost" onClick={reload}>
              刷新
            </AdminButton>
            <AdminButton onClick={() => setEditing("new")}>新建模板</AdminButton>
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
                  onClick={() => {
                    setStatus(tab.key);
                    resetView();
                  }}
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
            <input
              value={keywordInput}
              onChange={(event) => setKeywordInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  setKeyword(keywordInput.trim());
                  resetView();
                }
              }}
              className={`${inputClass} w-[280px]`}
              placeholder="搜索模板名称、分类或模板 ID"
            />
            <AdminButton
              variant="ghost"
              onClick={() => {
                setKeyword(keywordInput.trim());
                resetView();
              }}
            >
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
              <AdminButton size="sm" variant="ghost" disabled={busy} onClick={() => void runAction("publish", selectedItems)}>
                上架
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
            <AdminEmpty>暂无模板，点击右上角「新建模板」添加。</AdminEmpty>
          </div>
        ) : (
          <AdminTable minWidth={940}>
            <thead>
              <tr>
                <Th className="w-10">
                  <input type="checkbox" checked={allSelected} onChange={toggleSelectAll} aria-label="全选" />
                </Th>
                <Th>模板</Th>
                <Th>分类</Th>
                <Th>模板 ID</Th>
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
                          源站封面
                        </span>
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-[#101828]">{item.title}</p>
                        <p className="mt-1 truncate text-[11px] text-[#7b8698]">
                          {item.subtitle || "暂无副标题"}
                        </p>
                      </div>
                    </div>
                  </Td>
                  <Td className="whitespace-nowrap text-[12px] text-[#475467]">{item.category}</Td>
                  <Td className="whitespace-nowrap text-[12px] text-[#475467]">#{item.remoteProjectId}</Td>
                  <Td>{statusBadge(item.status)}</Td>
                  <Td className="text-[12px] text-[#475467]">{item.sort}</Td>
                  <Td className="whitespace-nowrap text-[12px] text-[#7b8698]">
                    {formatTime(item.updateTime)}
                  </Td>
                  <Td>
                    <div className="flex flex-wrap items-center gap-1">
                      <AdminButton size="sm" variant="text" onClick={() => setPreview(item)}>
                        预览
                      </AdminButton>
                      <AdminButton size="sm" variant="text" onClick={() => setEditing(item)}>
                        编辑
                      </AdminButton>
                      {item.status === "published" ? (
                        <AdminButton
                          size="sm"
                          variant="danger"
                          onClick={() => {
                            if (confirmAction(`确定下架「${item.title}」？工作台将不再展示。`)) {
                              void runAction("offline", [item]);
                            }
                          }}
                        >
                          下架
                        </AdminButton>
                      ) : (
                        <AdminButton size="sm" variant="text" onClick={() => void runAction("publish", [item])}>
                          上架
                        </AdminButton>
                      )}
                      <AdminButton size="sm" variant="danger" onClick={() => handleRemove([item])}>
                        删除
                      </AdminButton>
                    </div>
                  </Td>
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
        title={editing && editing !== "new" ? "编辑模板" : "新建模板"}
        eyebrow="内容模板"
        description="新建模板默认保存为草稿，上架后才会出现在工作台「热门漫剧模板」推荐位。"
        onClose={() => setEditing(null)}
        width="720px"
      >
        {editing !== null ? (
          <TemplateForm
            key={editing === "new" ? "new" : editing.id}
            initial={editing === "new" ? null : editing}
            saving={saving}
            onSave={(payload) => void handleSave(payload)}
            onClose={() => setEditing(null)}
          />
        ) : null}
      </AdminModal>

      <AdminModal
        open={preview !== null}
        title={preview?.title ?? ""}
        eyebrow={preview ? `${preview.category} · 模板 #${preview.remoteProjectId}` : ""}
        onClose={() => setPreview(null)}
        width="640px"
      >
        {preview ? (
          <div className="space-y-4">
            {preview.coverUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={preview.coverUrl}
                alt={preview.title}
                className="h-52 w-full rounded-xl border border-[#e4e9f2] object-cover"
              />
            ) : (
              <div className="grid h-40 place-items-center rounded-xl bg-[#f8fafc] text-[12px] text-[#7b8698]">
                未设置封面，将沿用源站模板封面
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#475467]">
              {statusBadge(preview.status)}
              <span>排序 {preview.sort}</span>
              <span>更新于 {formatTime(preview.updateTime)}</span>
            </div>
            {preview.subtitle ? (
              <p className="text-[13px] leading-6 text-[#101828]">{preview.subtitle}</p>
            ) : null}
            <a
              href={`/console/comic/${preview.remoteProjectId}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-9 items-center rounded-lg bg-[#2563eb] px-4 text-[13px] font-medium text-white"
            >
              打开漫剧向导 ↗
            </a>
          </div>
        ) : null}
      </AdminModal>
    </>
  );
}
