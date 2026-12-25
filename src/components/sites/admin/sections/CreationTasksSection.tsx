"use client";

import { useState } from "react";
import type { AdminTaskFilters } from "@/lib/api/admin";
import { AdminButton, AdminPanel, AdminTabs, inputClass } from "../ui";
import { GenerationSection, TasksSection } from "./ContentSections";

type TaskKind = "parse" | "generation";

const EMPTY_FILTERS: AdminTaskFilters = { status: "all", keyword: "", days: 0 };

export function CreationTasksSection() {
  const [kind, setKind] = useState<TaskKind>("parse");
  const [filters, setFilters] = useState<AdminTaskFilters>(EMPTY_FILTERS);
  const [keywordDraft, setKeywordDraft] = useState("");

  const active = filters.status !== "all" || filters.keyword !== "" || filters.days > 0;

  function applyKeyword() {
    setFilters((prev) => ({ ...prev, keyword: keywordDraft.trim() }));
  }

  function resetFilters() {
    setFilters(EMPTY_FILTERS);
    setKeywordDraft("");
  }

  return (
    <div className="grid gap-4">
      <AdminTabs
        tabs={[
          { key: "parse", label: "解析任务" },
          { key: "generation", label: "生成记录" },
        ]}
        value={kind}
        onChange={setKind}
      />
      <AdminPanel
        title="创作任务"
        description="解析任务与生成记录合并管理，统一筛选对两个 Tab 生效；两类任务各自保留原有详情与操作。"
        bodyClassName="p-4"
      >
        <div className="grid gap-3">
          <p className="text-[12px] leading-5 text-[#667085]">
            {kind === "parse"
              ? "解析任务：源站未提供重试接口，失败任务需回到前台重新提交；此处可查看结果与错误原因。"
              : "生成记录：支持同步状态、删除记录与下载结果素材。"}
          </p>

          <div className="flex flex-wrap items-center gap-2 border-t border-[#eef1f6] pt-3">
            <select
              aria-label="按状态筛选"
              className={`${inputClass} w-[132px]`}
              value={filters.status}
              onChange={(event) =>
                setFilters((prev) => ({ ...prev, status: event.target.value as AdminTaskFilters["status"] }))
              }
            >
              <option value="all">全部状态</option>
              <option value="running">进行中</option>
              <option value="success">成功</option>
              <option value="failed">失败</option>
            </select>
            <input
              aria-label="关键词筛选"
              className={`${inputClass} w-[240px]`}
              value={keywordDraft}
              placeholder="任务 ID / 链接 / 结果 / 用户"
              onChange={(event) => setKeywordDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") applyKeyword();
              }}
            />
            <AdminButton size="sm" variant="ghost" onClick={applyKeyword}>
              查询
            </AdminButton>
            <select
              aria-label="按时间筛选"
              className={`${inputClass} w-[132px]`}
              value={String(filters.days)}
              onChange={(event) => setFilters((prev) => ({ ...prev, days: Number(event.target.value) }))}
            >
              <option value="0">全部时间</option>
              <option value="7">近 7 天</option>
              <option value="30">近 30 天</option>
            </select>
            {active ? (
              <AdminButton size="sm" variant="text" onClick={resetFilters}>
                清空筛选
              </AdminButton>
            ) : null}
          </div>

          <p className="text-[11px] leading-5 text-[#98a2b3]">
            筛选基于源站最近最多 1000 条任务采样后本地过滤，非全量检索；清空筛选后恢复源站分页浏览。
          </p>
        </div>
      </AdminPanel>

      {kind === "parse" ? <TasksSection filters={filters} /> : <GenerationSection filters={filters} />}
    </div>
  );
}
