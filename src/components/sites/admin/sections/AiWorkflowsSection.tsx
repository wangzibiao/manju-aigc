"use client";

import { useState } from "react";

import { errorMessage } from "@/lib/api/client";
import {
  fetchAdminWorkflows,
  updateAdminWorkflowFlags,
  type AdminWorkflowFilter,
  type AdminWorkflowItem,
} from "@/lib/api/admin-workflows";

import {
  AdminBadge,
  AdminEmpty,
  AdminPanel,
  AdminPagination,
  AdminTable,
  Td,
  Th,
  inputClass,
  useAdminLoad,
  useAdminToast,
} from "../ui";

const FILTERS: { key: AdminWorkflowFilter; label: string }[] = [
  { key: "all", label: "全部工作流" },
  { key: "public", label: "全员可用" },
  { key: "official", label: "官方模板" },
];

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "-"
    : date.toLocaleString("zh-CN", { hour12: false });
}

function Toggle({
  checked,
  busy,
  label,
  onChange,
}: {
  checked: boolean;
  busy: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] text-[#475467]">
      <input
        type="checkbox"
        checked={checked}
        disabled={busy}
        onChange={(event) => onChange(event.target.checked)}
        className="h-4 w-4 accent-[#2563eb]"
        aria-label={label}
      />
      {label}
    </label>
  );
}

export function AiWorkflowsSection() {
  const notify = useAdminToast();
  const [filter, setFilter] = useState<AdminWorkflowFilter>("all");
  const [keyword, setKeyword] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [busyId, setBusyId] = useState(0);

  const { data, error, loading, reload, setData } = useAdminLoad(
    () => fetchAdminWorkflows({ keyword: search, filter, page, limit: 12 }),
    [search, filter, page],
  );

  function switchFilter(next: AdminWorkflowFilter) {
    setFilter(next);
    setPage(1);
  }

  function patchItem(id: number, patch: Partial<AdminWorkflowItem>) {
    setData((current) =>
      current
        ? { ...current, items: current.items.map((item) => (item.id === id ? { ...item, ...patch } : item)) }
        : current,
    );
  }

  async function toggleFlag(item: AdminWorkflowItem, key: "isPublic" | "isOfficial", next: boolean) {
    if (busyId) return;
    setBusyId(item.id);
    const payload = key === "isPublic" ? { is_public: next } : { is_official: next };
    patchItem(item.id, { [key]: next });
    try {
      await updateAdminWorkflowFlags({ ids: [item.id], ...payload });
      notify(next ? "已开启" : "已关闭", "success");
    } catch (cause) {
      patchItem(item.id, { [key]: !next });
      notify(errorMessage(cause), "error");
    } finally {
      setBusyId(0);
    }
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <AdminPanel
      title="自由画布管理"
      description="查看所有用户创建的无限画布工作流（高级编排），可设置全员可用或标记为官方模板。默认仅创作者本人可用。"
      actions={
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setPage(1);
            setSearch(keyword);
          }}
        >
          <input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="搜索名称 / 创建人 / ID"
            className={`${inputClass} h-9 w-[230px]`}
          />
          <button
            type="submit"
            className="h-9 rounded-lg bg-[#2563eb] px-4 text-[13px] font-medium text-white"
          >
            搜索
          </button>
        </form>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {FILTERS.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => switchFilter(item.key)}
            className={`h-8 rounded-lg px-3 text-[12px] transition ${
              filter === item.key
                ? "bg-[#eff4ff] font-medium text-[#2563eb]"
                : "bg-[#f2f4f7] text-[#475467] hover:bg-[#eef1f6]"
            }`}
          >
            {item.label}
          </button>
        ))}
        <span className="ml-auto text-[12px] text-[#7b8698]">
          {data ? `共 ${data.total} 个工作流` : ""}
        </span>
      </div>

      {error ? (
        <p className="mb-3 rounded-lg bg-[#fef3f2] px-3 py-2 text-[12px] text-[#d92d20]">{error}</p>
      ) : null}

      {loading && !data ? (
        <p className="py-12 text-center text-[13px] text-[#7b8698]">加载中…</p>
      ) : data && data.items.length ? (
        <>
          <AdminTable minWidth={880}>
            <thead>
              <tr>
                <Th>工作流</Th>
                <Th>创建人</Th>
                <Th>节点数</Th>
                <Th>全员可用</Th>
                <Th>官方模板</Th>
                <Th>更新时间</Th>
                <Th>操作</Th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.id} className="hover:bg-[#fafcff]">
                  <Td>
                    <div className="max-w-[260px]">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-medium text-[#101828]">{item.title}</span>
                        {item.isOfficial ? <AdminBadge tone="orange">官方</AdminBadge> : null}
                        {item.isPublic ? <AdminBadge tone="blue">全员</AdminBadge> : null}
                      </div>
                      <p className="mt-0.5 truncate text-[12px] text-[#7b8698]">
                        #{item.id}
                        {item.description ? ` · ${item.description}` : ""}
                      </p>
                    </div>
                  </Td>
                  <Td>
                    <div className="text-[13px]">{item.ownerName}</div>
                    <div className="text-[12px] text-[#7b8698]">
                      {item.ownerUsername || `ID ${item.ownerId}`}
                    </div>
                  </Td>
                  <Td>{item.nodeCount}</Td>
                  <Td>
                    <Toggle
                      checked={item.isPublic}
                      busy={busyId === item.id}
                      label={item.isPublic ? "已开启" : "仅自己"}
                      onChange={(next) => void toggleFlag(item, "isPublic", next)}
                    />
                  </Td>
                  <Td>
                    <Toggle
                      checked={item.isOfficial}
                      busy={busyId === item.id}
                      label={item.isOfficial ? "模板库" : "未上架"}
                      onChange={(next) => void toggleFlag(item, "isOfficial", next)}
                    />
                  </Td>
                  <Td className="whitespace-nowrap text-[12px] text-[#7b8698]">
                    {formatTime(item.updateTime)}
                  </Td>
                  <Td>
                    <a
                      href={`/projects/${item.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[12px] text-[#2563eb] hover:underline"
                    >
                      打开画布
                    </a>
                  </Td>
                </tr>
              ))}
            </tbody>
          </AdminTable>
          <AdminPagination page={page} totalPages={totalPages} total={data.total} onChange={setPage} />
        </>
      ) : (
        <AdminEmpty>{search || filter !== "all" ? "没有匹配的工作流" : "还没有用户创建工作流"}</AdminEmpty>
      )}

      {error ? (
        <button type="button" onClick={reload} className="mt-3 text-[12px] text-[#2563eb]">
          重新加载
        </button>
      ) : null}
    </AdminPanel>
  );
}
