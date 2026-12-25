"use client";

import { useState } from "react";

import { assetUrl, errorMessage } from "@/lib/api/client";
import {
  fetchAdminReviews,
  reviewAdminContent,
  type AdminReviewItem,
  type AdminReviewStatus,
  type AdminReviewType,
} from "@/lib/api/reviews";

import {
  AdminBadge,
  AdminButton,
  AdminEmpty,
  AdminModal,
  AdminPanel,
  AdminPagination,
  AdminTable,
  Td,
  Th,
  inputClass,
  textareaClass,
  useAdminLoad,
  useAdminToast,
} from "../ui";

type TypeFilter = AdminReviewType | "all";
type StatusFilter = AdminReviewStatus | "all";

const TYPE_TABS: { key: TypeFilter; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "submission", label: "投稿" },
  { key: "share", label: "分享" },
  { key: "generation", label: "生成内容" },
];

const STATUS_OPTIONS: { key: StatusFilter; label: string }[] = [
  { key: "pending", label: "待审核" },
  { key: "approved", label: "已通过" },
  { key: "rejected", label: "已驳回" },
  { key: "all", label: "全部状态" },
];

const TYPE_LABELS: Record<AdminReviewType, string> = {
  submission: "投稿",
  share: "分享",
  generation: "生成内容",
};

function formatIso(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString("zh-CN", { hour12: false });
}

function statusBadge(status: AdminReviewStatus) {
  if (status === "approved") return <AdminBadge tone="green">已通过</AdminBadge>;
  if (status === "rejected") return <AdminBadge tone="red">已驳回</AdminBadge>;
  return <AdminBadge tone="orange">待审核</AdminBadge>;
}

export function ReviewsSection() {
  const notify = useAdminToast();
  const [type, setType] = useState<TypeFilter>("all");
  const [status, setStatus] = useState<StatusFilter>("pending");
  const [keywordInput, setKeywordInput] = useState("");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [detail, setDetail] = useState<AdminReviewItem | null>(null);
  const [rejecting, setRejecting] = useState<AdminReviewItem[] | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const { data, loading, error, reload } = useAdminLoad(
    () => fetchAdminReviews({ type, status, keyword, page, limit: 10 }),
    [type, status, keyword, page],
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

  function changeType(next: TypeFilter) {
    setType(next);
    resetView();
  }

  function changeStatus(next: StatusFilter) {
    setStatus(next);
    resetView();
  }

  function applyKeyword() {
    setKeyword(keywordInput.trim());
    resetView();
  }

  function toggleSelect(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((value) => value !== id) : [...prev, id]));
  }

  function toggleSelectAll() {
    if (allSelected) {
      setSelected((prev) => prev.filter((id) => !pageIds.includes(id)));
      return;
    }
    setSelected((prev) => Array.from(new Set([...prev, ...pageIds])));
  }

  async function runAction(
    action: "approve" | "reject" | "assign",
    targets: AdminReviewItem[],
    rejectReason?: string,
  ) {
    if (!targets.length) return;
    setBusy(true);
    try {
      const groups = new Map<AdminReviewType, number[]>();
      for (const item of targets) {
        const ids = groups.get(item.type) ?? [];
        if (!ids.includes(item.targetId)) ids.push(item.targetId);
        groups.set(item.type, ids);
      }

      let affected = 0;
      for (const [targetType, ids] of groups) {
        const result = await reviewAdminContent({ action, type: targetType, ids, reason: rejectReason });
        affected += result.affected;
      }

      const label = action === "approve" ? "已通过" : action === "reject" ? "已驳回" : "已指派";
      notify(`${label} ${affected} 项`, "success");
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

  function openReject(targets: AdminReviewItem[]) {
    setReason("");
    setRejecting(targets);
  }

  return (
    <>
      <AdminPanel
        title="内容审核"
        description="人工审核投稿、分享与生成内容。投稿通过后进入首页内容广场；分享驳回后将立即下架。"
        actions={
          <AdminButton variant="ghost" onClick={reload}>
            刷新
          </AdminButton>
        }
        bodyClassName="p-0"
      >
        <div className="border-b border-[#eef1f6] px-5 py-4">
          <div className="flex flex-wrap items-center gap-2">
            {TYPE_TABS.map((tab) => {
              const count =
                tab.key === "all"
                  ? data?.counts.all
                  : data?.counts[tab.key as AdminReviewType];
              const active = tab.key === type;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => changeType(tab.key)}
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
              value={status}
              onChange={(event) => changeStatus(event.target.value as StatusFilter)}
              className={`${inputClass} w-[140px]`}
            >
              {STATUS_OPTIONS.map((option) => (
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
              placeholder="搜索标题、说明或提交人"
              className={`${inputClass} max-w-[320px] flex-1`}
            />
            <AdminButton variant="ghost" onClick={applyKeyword}>
              搜索
            </AdminButton>
          </div>

          {selected.length > 0 ? (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-[#bfdbfe] bg-[#f2f9ff] px-3 py-2">
              <span className="text-[12px] text-[#2563eb]">已选 {selected.length} 项</span>
              <AdminButton
                size="sm"
                disabled={busy}
                onClick={() => void runAction("approve", selectedItems)}
              >
                批量通过
              </AdminButton>
              <AdminButton
                size="sm"
                variant="danger"
                disabled={busy}
                onClick={() => openReject(selectedItems)}
              >
                批量驳回
              </AdminButton>
              <AdminButton size="sm" variant="ghost" onClick={() => setSelected([])}>
                取消选择
              </AdminButton>
            </div>
          ) : null}
        </div>

        {error ? <p className="px-5 py-4 text-[13px] text-[#b42318]">{error}</p> : null}

        {loading ? (
          <div className="grid min-h-[180px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
        ) : items.length === 0 ? (
          <div className="p-5">
            <AdminEmpty>当前筛选下没有待处理内容</AdminEmpty>
          </div>
        ) : (
          <div className="px-5 pb-3 pt-1">
            <AdminTable minWidth={1080}>
              <thead>
                <tr>
                  <Th className="w-[42px]">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={toggleSelectAll}
                      aria-label="全选当前页"
                      className="h-4 w-4 accent-[#2563eb]"
                    />
                  </Th>
                  <Th>内容</Th>
                  <Th>类型</Th>
                  <Th>提交人</Th>
                  <Th>状态</Th>
                  <Th>审核信息</Th>
                  <Th>提交时间</Th>
                  <Th className="text-right">操作</Th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} className="transition hover:bg-[#fafcff]">
                    <Td>
                      <input
                        type="checkbox"
                        checked={selected.includes(item.id)}
                        onChange={() => toggleSelect(item.id)}
                        aria-label={`选择 ${item.title}`}
                        className="h-4 w-4 accent-[#2563eb]"
                      />
                    </Td>
                    <Td>
                      <div className="flex items-center gap-3">
                        <div className="h-[52px] w-[76px] shrink-0 overflow-hidden rounded-md border border-[#eef1f6] bg-[#f8fafc]">
                          {item.coverUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={assetUrl(item.coverUrl)}
                              alt={item.title}
                              className="h-full w-full object-cover"
                            />
                          ) : null}
                        </div>
                        <div className="min-w-0">
                          <p className="max-w-[280px] truncate font-medium text-[#101828]">{item.title}</p>
                          <p className="mt-0.5 max-w-[280px] truncate text-[12px] text-[#7b8698]">
                            {item.summary}
                          </p>
                        </div>
                      </div>
                    </Td>
                    <Td>
                      <span className="text-[12px] text-[#475467]">{TYPE_LABELS[item.type]}</span>
                    </Td>
                    <Td className="max-w-[150px] truncate text-[12px] text-[#475467]">{item.author}</Td>
                    <Td>{statusBadge(item.status)}</Td>
                    <Td>
                      <p className="text-[12px] text-[#475467]">{item.reviewer || "-"}</p>
                      {item.reason ? (
                        <p className="mt-0.5 max-w-[180px] truncate text-[11px] text-[#d92d20]" title={item.reason}>
                          {item.reason}
                        </p>
                      ) : null}
                    </Td>
                    <Td className="whitespace-nowrap text-[12px] text-[#7b8698]">
                      {formatIso(item.createTime)}
                    </Td>
                    <Td className="whitespace-nowrap text-right">
                      <AdminButton size="sm" variant="text" onClick={() => setDetail(item)}>
                        详情
                      </AdminButton>
                      {item.status !== "approved" ? (
                        <AdminButton
                          size="sm"
                          variant="text"
                          disabled={busy}
                          onClick={() => void runAction("approve", [item])}
                        >
                          通过
                        </AdminButton>
                      ) : null}
                      {item.status !== "rejected" ? (
                        <AdminButton
                          size="sm"
                          variant="danger"
                          disabled={busy}
                          onClick={() => openReject([item])}
                        >
                          驳回
                        </AdminButton>
                      ) : null}
                      {item.status === "pending" ? (
                        <AdminButton
                          size="sm"
                          variant="text"
                          disabled={busy}
                          onClick={() => void runAction("assign", [item])}
                        >
                          指派给我
                        </AdminButton>
                      ) : null}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </AdminTable>

            <AdminPagination page={page} totalPages={totalPages} onChange={(next) => {
              setPage(next);
              setSelected([]);
            }} />
          </div>
        )}
      </AdminPanel>

      <AdminModal
        open={Boolean(detail)}
        title={detail?.title ?? "审核详情"}
        eyebrow={detail ? TYPE_LABELS[detail.type] : undefined}
        onClose={() => setDetail(null)}
        footer={
          detail ? (
            <>
              <AdminButton variant="ghost" onClick={() => setDetail(null)}>
                关闭
              </AdminButton>
              {detail.link ? (
                <AdminButton
                  variant="ghost"
                  onClick={() => window.open(detail.link, "_blank", "noopener")}
                >
                  打开作品
                </AdminButton>
              ) : null}
              {detail.status !== "approved" ? (
                <AdminButton
                  disabled={busy}
                  onClick={() => {
                    const target = detail;
                    setDetail(null);
                    void runAction("approve", [target]);
                  }}
                >
                  通过
                </AdminButton>
              ) : null}
              {detail.status !== "rejected" ? (
                <AdminButton
                  variant="danger"
                  disabled={busy}
                  onClick={() => {
                    const target = detail;
                    setDetail(null);
                    openReject([target]);
                  }}
                >
                  驳回
                </AdminButton>
              ) : null}
            </>
          ) : null
        }
      >
        {detail ? (
          <div className="space-y-4">
            {detail.coverUrl ? (
              <div className="overflow-hidden rounded-lg border border-[#eef1f6] bg-[#f8fafc]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={assetUrl(detail.coverUrl)} alt={detail.title} className="max-h-[320px] w-full object-contain" />
              </div>
            ) : null}
            <div className="grid gap-2 text-[13px] text-[#475467] sm:grid-cols-2">
              <p>类型：{TYPE_LABELS[detail.type]}</p>
              <p>状态：{detail.status === "approved" ? "已通过" : detail.status === "rejected" ? "已驳回" : "待审核"}</p>
              <p>提交人：{detail.author}</p>
              <p>提交时间：{formatIso(detail.createTime)}</p>
              <p>审核人：{detail.reviewer || "-"}</p>
              <p>对象 ID：#{detail.targetId}</p>
            </div>
            <div className="rounded-lg bg-[#f8fafc] p-3 text-[13px] leading-6 text-[#101828]">
              {detail.summary}
            </div>
            {detail.reason ? (
              <div className="rounded-lg bg-[#fef3f2] p-3 text-[12px] leading-5 text-[#d92d20]">
                驳回原因：{detail.reason}
              </div>
            ) : null}
          </div>
        ) : null}
      </AdminModal>

      <AdminModal
        open={Boolean(rejecting)}
        title="驳回内容"
        eyebrow="审核操作"
        description={`将驳回 ${rejecting?.length ?? 0} 项内容，分享链接会立即失效。`}
        onClose={() => {
          setRejecting(null);
          setReason("");
        }}
        footer={
          <>
            <AdminButton
              variant="ghost"
              onClick={() => {
                setRejecting(null);
                setReason("");
              }}
            >
              取消
            </AdminButton>
            <AdminButton
              disabled={busy}
              onClick={() => {
                if (!reason.trim()) {
                  notify("请填写驳回原因", "error");
                  return;
                }
                if (rejecting) void runAction("reject", rejecting, reason.trim());
              }}
            >
              确认驳回
            </AdminButton>
          </>
        }
      >
        <label className="block">
          <span className="mb-1.5 block text-[13px] font-medium text-[#374151]">驳回原因</span>
          <textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={500}
            placeholder="请说明驳回原因，便于创作者修改后重新提交"
            className={textareaClass}
          />
          <span className="mt-1 block text-right text-[11px] text-[#7b8698]">{reason.length}/500</span>
        </label>
      </AdminModal>
    </>
  );
}
