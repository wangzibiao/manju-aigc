"use client";

import { useState } from "react";

import { errorMessage } from "@/lib/api/client";
import {
  applyAdminAssetAction,
  createAdminAsset,
  fetchAdminAssets,
  updateAdminAsset,
  type AdminAssetItem,
  type AssetAction,
  type AssetPayload,
  type AssetStatus,
  type AssetType,
} from "@/lib/api/content-assets";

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

type StatusFilter = AssetStatus | "all";
type TypeFilter = AssetType | "all";

const STATUS_TABS: { key: StatusFilter; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "enabled", label: "已启用" },
  { key: "disabled", label: "已停用" },
];

const TYPE_TABS: { key: TypeFilter; label: string }[] = [
  { key: "all", label: "全部类型" },
  { key: "image", label: "图片" },
  { key: "video", label: "视频" },
  { key: "audio", label: "音频" },
  { key: "script", label: "文本" },
];

const TYPE_LABELS: Record<AssetType, string> = {
  image: "图片",
  video: "视频",
  audio: "音频",
  script: "文本",
};

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString("zh-CN", { hour12: false });
}

function statusBadge(status: AssetStatus) {
  return status === "enabled" ? (
    <AdminBadge tone="green">已启用</AdminBadge>
  ) : (
    <AdminBadge tone="gray">已停用</AdminBadge>
  );
}

const EMPTY_FORM: AssetPayload = {
  title: "",
  type: "image",
  category: "公共素材",
  url: "",
  tags: [],
  sort: 0,
};

function AssetForm({
  initial,
  saving,
  onSave,
  onClose,
}: {
  initial: AdminAssetItem | null;
  saving: boolean;
  onSave: (payload: AssetPayload) => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState<AssetPayload>(
    initial
      ? {
          title: initial.title,
          type: initial.type,
          category: initial.category,
          url: initial.url,
          tags: initial.tags,
          sort: initial.sort,
        }
      : EMPTY_FORM,
  );
  const [tagInput, setTagInput] = useState((initial?.tags ?? []).join(", "));

  function patch(next: Partial<AssetPayload>) {
    setForm((prev) => ({ ...prev, ...next }));
  }

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <AdminField label="素材名称" required className="sm:col-span-2">
          <input
            value={form.title}
            onChange={(event) => patch({ title: event.target.value })}
            className={inputClass}
            placeholder="例如：男士理容商品主图"
          />
        </AdminField>
        <AdminField label="素材类型" required>
          <select
            value={form.type}
            onChange={(event) => patch({ type: event.target.value as AssetType })}
            className={inputClass}
          >
            {TYPE_TABS.filter((item) => item.key !== "all").map((item) => (
              <option key={item.key} value={item.key}>
                {item.label}
              </option>
            ))}
          </select>
        </AdminField>
        <AdminField label="分类">
          <input
            value={form.category}
            onChange={(event) => patch({ category: event.target.value })}
            className={inputClass}
            placeholder="例如：商品图 / 参考图"
          />
        </AdminField>
        <AdminField
          label="素材地址"
          required
          hint="支持站内路径（/sites/...）或完整 URL，漫剧向导将据此加载素材。"
          className="sm:col-span-2"
        >
          <input
            value={form.url}
            onChange={(event) => patch({ url: event.target.value })}
            className={inputClass}
            placeholder="https://... 或 /sites/manju/..."
          />
        </AdminField>
        <AdminField label="标签" hint="多个标签用逗号分隔，最多 8 个。" className="sm:col-span-2">
          <input
            value={tagInput}
            onChange={(event) => {
              setTagInput(event.target.value);
              patch({
                tags: event.target.value
                  .split(/[,，、]/)
                  .map((tag) => tag.trim())
                  .filter(Boolean),
              });
            }}
            className={inputClass}
            placeholder="例如：商品图, 人像, 白底"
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
        {form.type === "image" && form.url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={form.url}
            alt="素材预览"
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

export function ContentAssetsSection() {
  const notify = useAdminToast();
  const [status, setStatus] = useState<StatusFilter>("all");
  const [type, setType] = useState<TypeFilter>("all");
  const [keywordInput, setKeywordInput] = useState("");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number[]>([]);
  const [editing, setEditing] = useState<AdminAssetItem | "new" | null>(null);
  const [preview, setPreview] = useState<AdminAssetItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);

  const { data, loading, error, reload } = useAdminLoad(
    () => fetchAdminAssets({ status, type, keyword, page, limit: 10 }),
    [status, type, keyword, page],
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

  async function runAction(action: AssetAction, targets: AdminAssetItem[]) {
    if (!targets.length) return;
    setBusy(true);
    try {
      const result = await applyAdminAssetAction({
        action,
        ids: targets.map((item) => item.id),
      });
      notify(result.affected ? `已处理 ${result.affected} 个素材` : "没有可执行该操作的素材", result.affected ? "success" : "info");
      setSelected([]);
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleSave(payload: AssetPayload) {
    setSaving(true);
    try {
      if (editing && editing !== "new") {
        await updateAdminAsset(editing.id, payload);
        notify("素材已更新", "success");
      } else {
        await createAdminAsset(payload);
        notify("素材已加入公共素材库", "success");
      }
      setEditing(null);
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setSaving(false);
    }
  }

  function handleRemove(targets: AdminAssetItem[]) {
    if (!targets.length) return;
    if (!confirmAction(`确定删除选中的 ${targets.length} 个素材？删除后无法被项目引用。`)) return;
    void runAction("remove", targets);
  }

  return (
    <>
      <AdminPanel
        title="公共素材库"
        description="维护商品图 / 参考图等公共素材，启用后可在漫剧向导第 2 步直接选择，被项目引用会累计引用次数。"
        actions={
          <>
            <AdminButton variant="ghost" onClick={reload}>
              刷新
            </AdminButton>
            <AdminButton onClick={() => setEditing("new")}>新建素材</AdminButton>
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
            {TYPE_TABS.map((tab) => {
              const active = tab.key === type;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setType(tab.key);
                    resetView();
                  }}
                  className={`h-8 rounded-full border px-3 text-[12px] transition ${
                    active
                      ? "border-[#2563eb] bg-[#eff4ff] text-[#2563eb]"
                      : "border-[#d3dbe7] bg-white text-[#475467] hover:border-[#b9c4d4]"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
            <input
              value={keywordInput}
              onChange={(event) => setKeywordInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  setKeyword(keywordInput.trim());
                  resetView();
                }
              }}
              className={`${inputClass} w-[240px]`}
              placeholder="搜索素材名称、分类或标签"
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
              <AdminButton size="sm" variant="ghost" disabled={busy} onClick={() => void runAction("enable", selectedItems)}>
                启用
              </AdminButton>
              <AdminButton size="sm" variant="ghost" disabled={busy} onClick={() => void runAction("disable", selectedItems)}>
                停用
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
            <AdminEmpty>暂无公共素材，点击右上角「新建素材」添加。</AdminEmpty>
          </div>
        ) : (
          <AdminTable minWidth={920}>
            <thead>
              <tr>
                <Th className="w-10">
                  <input type="checkbox" checked={allSelected} onChange={toggleSelectAll} aria-label="全选" />
                </Th>
                <Th>素材</Th>
                <Th>类型</Th>
                <Th>分类</Th>
                <Th>引用次数</Th>
                <Th>状态</Th>
                <Th>排序</Th>
                <Th>创建时间</Th>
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
                    <div className="flex min-w-[220px] items-center gap-3">
                      {item.type === "image" && item.url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={item.url}
                          alt={item.title}
                          className="h-12 w-16 shrink-0 rounded-md border border-[#e4e9f2] object-cover"
                        />
                      ) : (
                        <span className="grid h-12 w-16 shrink-0 place-items-center rounded-md bg-[#f8fafc] text-[11px] text-[#7b8698]">
                          {TYPE_LABELS[item.type]}
                        </span>
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-[#101828]">{item.title}</p>
                        <p className="mt-1 max-w-[240px] truncate text-[11px] text-[#7b8698]">
                          {item.tags.length ? item.tags.join(" · ") : item.url || "暂无地址"}
                        </p>
                      </div>
                    </div>
                  </Td>
                  <Td className="whitespace-nowrap text-[12px] text-[#475467]">{TYPE_LABELS[item.type]}</Td>
                  <Td className="whitespace-nowrap text-[12px] text-[#475467]">{item.category}</Td>
                  <Td className="whitespace-nowrap text-[12px] text-[#475467]">{item.referenceCount}</Td>
                  <Td>{statusBadge(item.status)}</Td>
                  <Td className="text-[12px] text-[#475467]">{item.sort}</Td>
                  <Td className="whitespace-nowrap text-[12px] text-[#7b8698]">
                    {formatTime(item.createTime)}
                  </Td>
                  <Td>
                    <div className="flex flex-wrap items-center gap-1">
                      <AdminButton size="sm" variant="text" onClick={() => setPreview(item)}>
                        预览
                      </AdminButton>
                      <AdminButton size="sm" variant="text" onClick={() => setEditing(item)}>
                        编辑
                      </AdminButton>
                      {item.status === "enabled" ? (
                        <AdminButton size="sm" variant="danger" onClick={() => void runAction("disable", [item])}>
                          停用
                        </AdminButton>
                      ) : (
                        <AdminButton size="sm" variant="text" onClick={() => void runAction("enable", [item])}>
                          启用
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
        title={editing && editing !== "new" ? "编辑素材" : "新建素材"}
        eyebrow="公共素材库"
        description="素材启用后可被项目引用：漫剧向导第 2 步「从公共素材库选择」即可加载。"
        onClose={() => setEditing(null)}
        width="720px"
      >
        {editing !== null ? (
          <AssetForm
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
        eyebrow={preview ? `${TYPE_LABELS[preview.type]} · ${preview.category}` : ""}
        onClose={() => setPreview(null)}
        width="640px"
      >
        {preview ? (
          <div className="space-y-4">
            {preview.type === "image" && preview.url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={preview.url}
                alt={preview.title}
                className="h-56 w-full rounded-xl border border-[#e4e9f2] object-contain"
              />
            ) : (
              <div className="grid h-40 place-items-center rounded-xl bg-[#f8fafc] text-[12px] text-[#7b8698]">
                非图片素材，暂不支持在线预览
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#475467]">
              {statusBadge(preview.status)}
              <span>引用 {preview.referenceCount} 次</span>
              <span>排序 {preview.sort}</span>
              <span>创建于 {formatTime(preview.createTime)}</span>
            </div>
            {preview.tags.length ? (
              <div className="flex flex-wrap gap-1.5">
                {preview.tags.map((tag) => (
                  <span key={tag} className="rounded bg-[#f2f4f7] px-2 py-0.5 text-[11px] text-[#475467]">
                    {tag}
                  </span>
                ))}
              </div>
            ) : null}
            <p className="break-all rounded-lg bg-[#f8fafc] px-3 py-2 text-[12px] text-[#475467]">
              {preview.url || "暂无素材地址"}
            </p>
          </div>
        ) : null}
      </AdminModal>
    </>
  );
}
