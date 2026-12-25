"use client";

import { useEffect, useState } from "react";
import { assetUrl, errorMessage, formatLocaleTime } from "@/lib/api/client";
import { vendorLabelForProvider } from "@/lib/provider-labels";
import {
  adminComicData,
  adminCreateTaskRetryRequest,
  adminDeleteComicItem,
  adminDeleteGeneration,
  adminExportComic,
  adminExportTasks,
  adminGenerationDetail,
  adminGenerationRecords,
  adminGenerationStatus,
  adminHandleTaskRetryRequest,
  adminImportComic,
  adminSaveComicCase,
  adminSaveComicCategory,
  adminSaveComicProject,
  adminSyncGeneration,
  adminTaskDetail,
  adminTaskRetryRequests,
  adminTasks,
  adminUnifiedTasks,
  adminUploadComic,
  downloadBlob,
  type AdminGenerationRecord,
  type AdminRetryRequest,
  type AdminTaskDetail,
  type AdminTaskFilters,
} from "@/lib/api/admin";
import type { GenerationRecord, Paged, ReverseTask } from "@/lib/api/types";
import {
  AdminBadge,
  AdminButton,
  AdminEmpty,
  AdminField,
  AdminModal,
  AdminPanel,
  AdminPagination,
  AdminTable,
  AdminTabs,
  Td,
  Th,
  confirmAction,
  inputClass,
  textareaClass,
  useAdminCan,
  useAdminLoad,
  useAdminToast,
} from "../ui";

const MEDIA_ACCEPT = "image/*,video/*";

const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

function uploadTooLarge(file: File | null): boolean {
  return Boolean(file && file.size > MAX_UPLOAD_BYTES);
}

function statusTone(status: string): "green" | "blue" | "red" | "gray" | "orange" {
  if (["success", "succeeded", "completed", "paid"].includes(status)) return "green";
  if (["failed", "error", "cancelled"].includes(status)) return "red";
  if (["pending", "queued", "running", "processing", "submitting"].includes(status)) return "blue";
  if (["refunded", "closed"].includes(status)) return "orange";
  return "gray";
}

const TASK_STATUS_LABELS: Record<string, string> = {
  pending: "待处理",
  processing: "处理中",
  running: "处理中",
  success: "成功",
  succeeded: "成功",
  failed: "失败",
  error: "失败",
};

const TASK_MEDIA_LABELS: Record<string, string> = { video: "视频", image: "图片", audio: "音频", text: "文案" };
const TASK_SOURCE_LABELS: Record<string, string> = { url: "链接", upload: "上传", file: "文件", text: "文本" };

function taskPlatform(value: string) {
  return String(value || "").trim() || "未识别平台";
}

function taskMediaLabel(value: string) {
  return TASK_MEDIA_LABELS[value] || value || "未知类型";
}

function taskSourceLabel(value: string) {
  return TASK_SOURCE_LABELS[value] || value || "未知来源";
}

function taskStatusLabel(value: string) {
  return TASK_STATUS_LABELS[value] || value || "未知状态";
}

function taskResult(row: ReverseTask) {
  return row.prompt || row.error_message || "暂无结果";
}

function isTaskFailed(value: string) {
  return ["failed", "error", "cancelled"].includes(value);
}

export function TasksSection({ filters }: { filters?: AdminTaskFilters }) {
  const notify = useAdminToast();
  const [page, setPage] = useState(1);
  const filtered = Boolean(
    filters && (filters.status !== "all" || filters.keyword.trim() !== "" || filters.days > 0),
  );
  const { data, loading, error, reload } = useAdminLoad<Paged<ReverseTask>>(
    () =>
      filtered
        ? adminUnifiedTasks<ReverseTask>({
            kind: "parse",
            page,
            limit: 10,
            status: filters?.status,
            keyword: filters?.keyword.trim(),
            days: filters?.days,
          })
        : adminTasks({ page, limit: 10 }),
    [page, filtered, filters?.status, filters?.keyword, filters?.days],
  );
  const [detail, setDetail] = useState<AdminTaskDetail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [tab, setTab] = useState<"records" | "retry">("records");
  const [retryTarget, setRetryTarget] = useState<ReverseTask | null>(null);
  const [retryRemark, setRetryRemark] = useState("");
  const [retryBusy, setRetryBusy] = useState(false);
  const [retryVersion, setRetryVersion] = useState(0);

  useEffect(() => {
    setPage(1);
    setSelected(new Set());
  }, [filters?.status, filters?.keyword, filters?.days]);

  const retryQueue = useAdminLoad(
    () => adminTaskRetryRequests({ status: "pending", limit: 5 }),
    [retryVersion],
  );

  function openRetry(row: ReverseTask) {
    setRetryTarget(row);
    setRetryRemark("");
  }

  async function submitRetry() {
    if (!retryTarget) return;
    setRetryBusy(true);
    try {
      const result = await adminCreateTaskRetryRequest({
        taskId: retryTarget.id,
        platform: retryTarget.platform,
        taskType: retryTarget.media_type,
        sourceUrl: retryTarget.source_url || retryTarget.source_file,
        errorMessage: retryTarget.error_message,
        remark: retryRemark.trim(),
      });
      notify(
        result.duplicated ? "该任务已有待处理的重试登记" : "已登记重试，请人工回前台重新提交",
        result.duplicated ? "info" : "success",
      );
      setRetryTarget(null);
      setRetryRemark("");
      setRetryVersion((value) => value + 1);
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setRetryBusy(false);
    }
  }

  async function handleRetry(item: AdminRetryRequest, status: "done" | "cancelled") {
    try {
      await adminHandleTaskRetryRequest(item.id, { status });
      notify(status === "done" ? "已标记处理完成" : "已取消重试登记", "success");
      setRetryVersion((value) => value + 1);
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  }

  async function openDetail(row: ReverseTask) {
    setDetailOpen(true);
    setDetailLoading(true);
    setDetail(null);
    try {
      setDetail(await adminTaskDetail(row.id));
    } catch (err) {
      notify(errorMessage(err), "error");
      setDetailOpen(false);
    } finally {
      setDetailLoading(false);
    }
  }

  async function handleExport() {
    try {
      const blob = await adminExportTasks({
        kind: "parse",
        ids: selected.size > 0 ? [...selected] : undefined,
      });
      downloadBlob(blob, `parse-tasks-${Date.now()}.csv`);
      notify("导出已开始下载", "success");
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  }

  function toggleOne(id: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <>
      <AdminTabs
        tabs={[
          { key: "records", label: "任务记录" },
          { key: "retry", label: "重试登记", badge: retryQueue.data?.pending || undefined },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "retry" ? (
      <AdminPanel
        title="重试登记"
        description="源站未提供解析重试接口：登记后由运营回到前台用任务原始链接重新提交，处理完在此标记完成。"
        actions={
          <AdminButton variant="ghost" size="sm" onClick={retryQueue.reload}>
            刷新
          </AdminButton>
        }
        bodyClassName="p-0"
      >
        {retryQueue.error ? (
          <p className="px-5 py-3 text-[12px] text-[#b42318]">{retryQueue.error}</p>
        ) : null}
        {retryQueue.loading ? (
          <p className="px-5 py-4 text-[12px] text-[#7b8698]">加载中...</p>
        ) : retryQueue.data && retryQueue.data.list.length > 0 ? (
          <>
            <ul className="divide-y divide-[#f2f4f7]">
              {retryQueue.data.list.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-[#0f172a]">
                      任务 #{item.taskId} · {taskPlatform(item.platform)}
                    </p>
                    <p className="mt-0.5 truncate text-[12px] text-[#667085]">
                      {item.remark || item.errorMessage || "未填写备注"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-[#98a2b3]">
                      {formatLocaleTime(Math.round(Date.parse(item.createTime) / 1000))}
                    </span>
                    <AdminButton size="sm" variant="text" onClick={() => void handleRetry(item, "done")}>
                      完成
                    </AdminButton>
                    <AdminButton size="sm" variant="danger" onClick={() => void handleRetry(item, "cancelled")}>
                      取消
                    </AdminButton>
                  </div>
                </li>
              ))}
            </ul>
            {retryQueue.data.pending > retryQueue.data.list.length ? (
              <p className="border-t border-[#f2f4f7] px-5 py-2 text-[11px] text-[#98a2b3]">
                仅展示最近 {retryQueue.data.list.length} 条，共 {retryQueue.data.pending} 条待处理。
              </p>
            ) : null}
          </>
        ) : (
          <div className="p-5">
            <AdminEmpty>暂无待处理的重试登记</AdminEmpty>
          </div>
        )}
      </AdminPanel>
      ) : null}

      {tab === "records" ? (
      <AdminPanel
        title="任务记录"
      description={
        filtered
          ? "已按统一筛选采样过滤（最多最近 1000 条）；清空筛选可恢复源站分页浏览。"
          : undefined
      }
      actions={
        <>
          <AdminButton variant="ghost" onClick={() => void handleExport()}>
            {selected.size > 0 ? `导出选中（${selected.size}）` : "导出 CSV"}
          </AdminButton>
          <AdminButton variant="ghost" onClick={reload}>刷新</AdminButton>
        </>
      }
      bodyClassName="p-0"
    >
      {error ? <p className="px-5 py-4 text-[13px] text-[#b42318]">{error}</p> : null}
      {loading ? (
        <div className="grid min-h-[160px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
      ) : data && data.list.length > 0 ? (
        <div className="px-5 pb-2 pt-1">
          <AdminTable minWidth={1020}>
            <thead>
              <tr>
                <Th className="w-10">
                  <input
                    type="checkbox"
                    aria-label="全选当前页"
                    className="h-4 w-4 accent-[#2563eb]"
                    checked={selected.size === data.list.length}
                    onChange={() =>
                      setSelected((prev) =>
                        prev.size === data.list.length ? new Set() : new Set(data.list.map((row) => row.id)),
                      )
                    }
                  />
                </Th>
                <Th>ID</Th>
                <Th>平台</Th>
                <Th>类型</Th>
                <Th>来源</Th>
                <Th>状态</Th>
                <Th>结果</Th>
                <Th>时间</Th>
                <Th className="text-right">操作</Th>
              </tr>
            </thead>
            <tbody>
              {data.list.map((row) => (
                <tr key={row.id} className="transition hover:bg-[#fafcff]">
                  <Td>
                    <input
                      type="checkbox"
                      aria-label={`选择任务 ${row.id}`}
                      className="h-4 w-4 accent-[#2563eb]"
                      checked={selected.has(row.id)}
                      onChange={() => toggleOne(row.id)}
                    />
                  </Td>
                  <Td className="font-mono text-[12px]">{row.id}</Td>
                  <Td className="whitespace-nowrap">{taskPlatform(row.platform)}</Td>
                  <Td className="whitespace-nowrap">{taskMediaLabel(row.media_type)}</Td>
                  <Td className="whitespace-nowrap">{taskSourceLabel(row.source_type)}</Td>
                  <Td><AdminBadge tone={statusTone(row.status)}>{taskStatusLabel(row.status)}</AdminBadge></Td>
                  <Td className="max-w-[300px] truncate text-[12px] text-[#667085]">{taskResult(row)}</Td>
                  <Td className="whitespace-nowrap text-[12px] text-[#667085]">{formatLocaleTime(row.create_time)}</Td>
                  <Td className="text-right">
                    <AdminButton size="sm" variant="text" onClick={() => void openDetail(row)}>查看</AdminButton>
                    {isTaskFailed(row.status) ? (
                      <AdminButton size="sm" variant="text" onClick={() => openRetry(row)}>登记重试</AdminButton>
                    ) : null}
                  </Td>
                </tr>
              ))}
            </tbody>
          </AdminTable>
          <AdminPagination
            page={data.page}
            totalPages={data.total_pages}
            total={data.total}
            onChange={(next) => {
              setPage(next);
              setSelected(new Set());
            }}
          />
        </div>
      ) : (
        <div className="p-5"><AdminEmpty>暂无任务记录</AdminEmpty></div>
      )}

      <AdminModal
        open={detailOpen}
        title={
          <span className="block">
            <span className="block text-[11px] font-medium tracking-wide text-[#7b8698]">任务记录</span>
            <span className="mt-0.5 block text-[16px] font-semibold text-[#101828]">解析任务 #{detail?.id ?? ""}</span>
            {detail ? (
              <span className="mt-0.5 block text-[12px] font-normal text-[#7b8698]">
                {taskPlatform(detail.platform)} · {taskMediaLabel(detail.media_type)} · {taskStatusLabel(detail.status)} · {formatLocaleTime(detail.create_time)}
              </span>
            ) : null}
          </span>
        }
        onClose={() => setDetailOpen(false)}
        width="860px"
        footer={
          <>
            {detail && isTaskFailed(detail.status) ? (
              <AdminButton
                variant="ghost"
                onClick={() => {
                  setDetailOpen(false);
                  openRetry(detail);
                }}
              >
                登记重试
              </AdminButton>
            ) : null}
            <AdminButton variant="ghost" onClick={() => setDetailOpen(false)}>关闭</AdminButton>
          </>
        }
      >
        {detailLoading ? (
          <p className="text-[13px] text-[#7b8698]">加载中...</p>
        ) : detail ? (
          <div className="grid gap-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <article className="grid gap-1.5 rounded-xl border border-[#eef1f6] bg-[#fafcff] p-4 text-[13px] text-[#101828]">
                <b className="text-[13px] text-[#0f172a]">任务信息</b>
                <span>来源：{taskSourceLabel(detail.source_type)}</span>
                {detail.source_url ? <span className="break-all">链接：{detail.source_url}</span> : null}
                {detail.source_file ? <span className="break-all">文件：{detail.source_file}</span> : null}
                {detail.error_message ? <span className="text-[#d92d20]">错误：{detail.error_message}</span> : null}
              </article>
              <article className="grid gap-1.5 rounded-xl border border-[#eef1f6] bg-[#fafcff] p-4 text-[13px] text-[#101828]">
                <b className="text-[13px] text-[#0f172a]">解析状态</b>
                <span>状态：{taskStatusLabel(detail.status)}</span>
                <span>创建：{formatLocaleTime(detail.create_time)}</span>
                <span>更新：{formatLocaleTime(detail.update_time)}</span>
              </article>
            </div>
            <div>
              <b className="mb-2 block text-[13px] text-[#0f172a]">主要结果</b>
              <pre className="max-h-[260px] overflow-auto rounded-lg bg-[#f8fafc] p-4 text-[12px] leading-6 text-[#344054] whitespace-pre-wrap">
                {detail.prompt || detail.error_message || "暂无结果"}
              </pre>
            </div>
            {detail.negative_prompt ? (
              <div>
                <b className="mb-2 block text-[13px] text-[#0f172a]">补充说明</b>
                <pre className="max-h-[220px] overflow-auto rounded-lg bg-[#f8fafc] p-4 text-[12px] leading-6 text-[#344054] whitespace-pre-wrap">{detail.negative_prompt}</pre>
              </div>
            ) : null}
            {detail.analysis && Object.keys(detail.analysis).length ? (
              <div>
                <b className="mb-2 block text-[13px] text-[#0f172a]">结构化分析</b>
                <pre className="max-h-[340px] overflow-auto rounded-lg bg-[#0f172a] p-4 text-[12px] leading-6 text-[#dbe4f0]">
                  {JSON.stringify(detail.analysis, null, 2)}
                </pre>
              </div>
            ) : null}
          </div>
        ) : null}
      </AdminModal>

      <AdminModal
        open={Boolean(retryTarget)}
        title={`登记重试 · 任务 #${retryTarget?.id ?? ""}`}
        description="源站未提供解析重试接口，本操作仅登记人工重试请求并写入审计，不会自动重新提交。"
        onClose={() => setRetryTarget(null)}
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setRetryTarget(null)}>
              取消
            </AdminButton>
            <AdminButton disabled={retryBusy} onClick={() => void submitRetry()}>
              {retryBusy ? "提交中..." : "确认登记"}
            </AdminButton>
          </>
        }
      >
        <div className="grid gap-3">
          <div className="rounded-lg bg-[#f8fafc] px-4 py-3 text-[12px] leading-5 text-[#667085]">
            <p>
              任务 {retryTarget?.id} · {retryTarget ? taskPlatform(retryTarget.platform) : ""} ·{" "}
              {retryTarget ? taskMediaLabel(retryTarget.media_type) : ""}
            </p>
            {retryTarget?.source_url ? <p className="mt-1 break-all">链接：{retryTarget.source_url}</p> : null}
            {retryTarget?.error_message ? (
              <p className="mt-1 text-[#b42318]">失败原因：{retryTarget.error_message}</p>
            ) : null}
          </div>
          <AdminField label="处理备注" hint="可填写重新提交使用的链接或说明，最多 500 字">
            <textarea
              className={textareaClass}
              value={retryRemark}
              maxLength={500}
              placeholder="可选"
              onChange={(event) => setRetryRemark(event.target.value)}
            />
          </AdminField>
        </div>
      </AdminModal>
    </AdminPanel>
      ) : null}
    </>
  );
}

const GENERATION_STATE_LABELS: Record<string, string> = {
  queued: "排队中",
  submitting: "提交中",
  pending: "队列中",
  running: "生成中",
  succeeded: "已成功",
  error: "失败",
};

const GENERATION_PROVIDER_LABELS: Record<string, string> = {
  ai_dj_full_video: "阿里视频生成",
  aliyun_pixverse: "阿里视频生成",
  duomi_jimeng: "即梦2.0 高质量",
  duomi_grok: "多米 Grok 视频",
};

const GENERATION_RESOLUTION_LABELS: Record<string, string> = {
  "480p": "标清",
  "720p": "高清",
  "1080p": "1080p 高质量",
  "1024": "1024 标准",
  "2k": "2K 像素",
  "4k": "4K 像素",
};

type GenerationAssetView = { url: string; file_name?: string };

function generationTypeLabel(type: string) {
  return type === "image" ? "图片生成" : "视频生成";
}

function generationStateLabel(state: string) {
  return GENERATION_STATE_LABELS[state] || state || "未知";
}

function generationProgress(row: AdminGenerationRecord) {
  const progress = Number(row.progress || 0);
  if (progress <= 0 || ["succeeded", "error"].includes(row.state)) return "";
  return `${progress}%`;
}

function generationStateText(row: AdminGenerationRecord) {
  const progress = generationProgress(row);
  return progress ? `${generationStateLabel(row.state)} · ${progress}` : generationStateLabel(row.state);
}

function generationUser(row: AdminGenerationRecord) {
  const user = row.user || {};
  return user.nickname || user.username || row.username || (row.user_id ? `用户${row.user_id}` : "未绑定用户");
}

function generationChannel(row: AdminGenerationRecord) {
  const vendor = row.api_vendor || vendorLabelForProvider(row.provider || "");
  const name = row.api_config_name || "";
  const base = [vendor, name].filter(Boolean).join(" · ");
  return row.model ? `${base} · ${row.model}` : base;
}

function generationParams(row: AdminGenerationRecord) {
  const options = (row.options || {}) as Record<string, unknown>;
  const parts: string[] = [];
  const provider = String(options.provider || row.provider || "");
  if (row.type === "video" && provider) {
    parts.push(GENERATION_PROVIDER_LABELS[provider] || "视频生成");
  }
  if (options.aspect_ratio) parts.push(`比例 ${String(options.aspect_ratio)}`);
  if (options.resolution) {
    const resolution = String(options.resolution);
    parts.push(`尺寸 ${GENERATION_RESOLUTION_LABELS[resolution.toLowerCase()] || resolution}`);
  }
  if (row.type === "video" && options.duration) parts.push(`${String(options.duration)}秒`);
  return parts.join(" / ") || "-";
}

function generationPrompt(row: AdminGenerationRecord) {
  return String(row.prompt || row.message || "");
}

function generationAssets(row: AdminGenerationRecord): GenerationAssetView[] {
  const list: GenerationAssetView[] = [];
  const push = (item: unknown) => {
    if (!item) return;
    if (typeof item === "string") {
      list.push({ url: item });
      return;
    }
    const asset = item as { url?: string; file_name?: string };
    if (asset.url) list.push({ url: asset.url, file_name: asset.file_name });
  };
  if (Array.isArray(row.assets)) row.assets.forEach(push);
  if (!list.length) {
    const raw = (row.raw_result || {}) as {
      data?: { images?: unknown[]; videos?: unknown[] };
      images?: unknown[];
      videos?: unknown[];
    };
    const images = raw.data?.images || raw.images || [];
    const videos = raw.data?.videos || raw.videos || [];
    if (Array.isArray(images)) images.forEach(push);
    if (Array.isArray(videos)) videos.forEach(push);
  }
  const seen = new Set<string>();
  const result: GenerationAssetView[] = [];
  list.forEach((item) => {
    if (!item.url || seen.has(item.url)) return;
    seen.add(item.url);
    result.push(item);
  });
  return result;
}

function downloadGenerationAsset(row: AdminGenerationRecord, index: number) {
  const asset = generationAssets(row)[index];
  if (!asset) return;
  const link = document.createElement("a");
  link.href = assetUrl(asset.url);
  link.download = asset.file_name || `generation_${row.id}_${index + 1}.${row.type === "video" ? "mp4" : "png"}`;
  link.target = "_blank";
  link.rel = "noreferrer";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function promptCollapsible(prompt: string) {
  return prompt.length > 260 || prompt.split("\n").length > 8;
}

export function GenerationSection({ filters }: { filters?: AdminTaskFilters }) {
  const notify = useAdminToast();
  const [page, setPage] = useState(1);
  const [type, setType] = useState("");
  const [syncing, setSyncing] = useState(false);
  const canManage = useAdminCan("tasks:manage");
  const filtered = Boolean(
    filters && (filters.status !== "all" || filters.keyword.trim() !== "" || filters.days > 0),
  );
  const { data, loading, error, reload } = useAdminLoad<Paged<AdminGenerationRecord>>(
    () =>
      filtered
        ? adminUnifiedTasks<AdminGenerationRecord>({
            kind: "generation",
            page,
            limit: 10,
            type,
            status: filters?.status,
            keyword: filters?.keyword.trim(),
            days: filters?.days,
          })
        : adminGenerationRecords({ page, limit: 10, type }),
    [page, type, filtered, filters?.status, filters?.keyword, filters?.days],
  );

  const [detail, setDetail] = useState<AdminGenerationRecord | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [promptExpanded, setPromptExpanded] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);

  useEffect(() => {
    setPage(1);
    setSelected(new Set());
  }, [filters?.status, filters?.keyword, filters?.days]);

  async function handleSync() {
    setSyncing(true);
    try {
      const result = await adminSyncGeneration(50);
      notify(`同步完成：更新 ${result.updated ?? 0} 条，失败 ${result.failed ?? 0} 条`, "success");
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setSyncing(false);
    }
  }

  async function handleDelete(row: AdminGenerationRecord) {
    if (!confirmAction(`确定删除生成记录 #${row.id} 吗？`)) return;
    try {
      await adminDeleteGeneration(row.id);
      if (detail?.id === row.id) setDetailOpen(false);
      notify("生成记录已删除", "success");
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  }

  async function openDetail(row: GenerationRecord) {
    setDetailOpen(true);
    setDetailLoading(true);
    setPromptExpanded(false);
    setDetail(null);
    try {
      let record = await adminGenerationDetail(row.id);
      if (!generationAssets(record).length && record.provider_task_id) {
        try {
          await adminGenerationStatus(record.type, record.provider_task_id);
          record = await adminGenerationDetail(row.id);
        } catch {
          // 详情仍可展示，同步失败不阻断查看
        }
      }
      setDetail(record);
    } catch (err) {
      notify(errorMessage(err), "error");
      setDetailOpen(false);
    } finally {
      setDetailLoading(false);
    }
  }

  function toggleOne(id: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll(rows: AdminGenerationRecord[]) {
    setSelected((prev) => (prev.size === rows.length ? new Set() : new Set(rows.map((row) => row.id))));
  }

  async function handleBulkDelete() {
    if (selected.size === 0) return;
    if (!confirmAction(`确定删除选中的 ${selected.size} 条生成记录吗？`)) return;
    setBulkBusy(true);
    let success = 0;
    let failed = 0;
    for (const id of selected) {
      try {
        await adminDeleteGeneration(id);
        success += 1;
      } catch {
        failed += 1;
      }
    }
    setBulkBusy(false);
    setSelected(new Set());
    notify(`批量删除完成：成功 ${success} 条${failed ? `，失败 ${failed} 条` : ""}`, failed ? "info" : "success");
    reload();
  }

  async function handleBulkExport() {
    try {
      const blob = await adminExportTasks({
        kind: "generation",
        type,
        ids: selected.size > 0 ? [...selected] : undefined,
      });
      downloadBlob(blob, `generation-tasks-${Date.now()}.csv`);
      notify("导出已开始下载", "success");
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  }

  const detailPrompt = detail ? generationPrompt(detail) : "";
  const detailAssets = detail ? generationAssets(detail) : [];

  return (
    <AdminPanel
      title="生成记录"
      description={
        filtered
          ? "已按统一筛选采样过滤（最多最近 1000 条）；清空筛选可恢复源站分页浏览。"
          : "查看前台用户提交的视频与图片生成效果，支持批量导出与删除"
      }
      actions={
        <>
          <select className={`${inputClass} w-[150px]`} value={type} onChange={(e) => { setType(e.target.value); setPage(1); setSelected(new Set()); }}>
            <option value="">全部类型</option>
            <option value="video">视频生成</option>
            <option value="image">图片生成</option>
          </select>
          <AdminButton variant="ghost" onClick={() => void handleBulkExport()}>导出 CSV</AdminButton>
          {canManage ? (
            <AdminButton variant="ghost" onClick={() => void handleSync()} disabled={syncing}>{syncing ? "同步中..." : "同步结果"}</AdminButton>
          ) : null}
          <AdminButton variant="ghost" onClick={reload}>刷新</AdminButton>
        </>
      }
      bodyClassName="p-0"
    >
      {error ? <p className="px-5 py-4 text-[13px] text-[#b42318]">{error}</p> : null}
      {loading ? (
        <div className="grid min-h-[160px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
      ) : data && data.list.length > 0 ? (
        <div className="px-5 pb-2 pt-1">
          {selected.size > 0 ? (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-[#dbeafe] bg-[#f4f9ff] px-3 py-2 text-[12px] text-[#2563eb]">
              <span className="font-medium">已选 {selected.size} 条</span>
              <AdminButton size="sm" variant="ghost" onClick={() => void handleBulkExport()}>导出选中</AdminButton>
              {canManage ? (
                <AdminButton size="sm" variant="danger" disabled={bulkBusy} onClick={() => void handleBulkDelete()}>
                  {bulkBusy ? "删除中..." : "批量删除"}
                </AdminButton>
              ) : null}
              <AdminButton size="sm" variant="text" onClick={() => setSelected(new Set())}>取消选择</AdminButton>
            </div>
          ) : null}
          <AdminTable minWidth={1280}>
            <thead>
              <tr>
                <Th className="w-10">
                  <input
                    type="checkbox"
                    aria-label="全选当前页"
                    className="h-4 w-4 accent-[#2563eb]"
                    checked={selected.size === data.list.length}
                    onChange={() => toggleAll(data.list)}
                  />
                </Th>
                <Th>ID</Th>
                <Th>用户</Th>
                <Th>类型</Th>
                <Th>上游渠道</Th>
                <Th>状态</Th>
                <Th>尺寸/比例</Th>
                <Th>效果</Th>
                <Th>提示词</Th>
                <Th>时间</Th>
                <Th className="text-right">操作</Th>
              </tr>
            </thead>
            <tbody>
              {data.list.map((row) => {
                const assets = generationAssets(row);
                return (
                  <tr key={row.id} className="transition hover:bg-[#fafcff]">
                    <Td>
                      <input
                        type="checkbox"
                        aria-label={`选择生成记录 ${row.id}`}
                        className="h-4 w-4 accent-[#2563eb]"
                        checked={selected.has(row.id)}
                        onChange={() => toggleOne(row.id)}
                      />
                    </Td>
                    <Td className="font-mono text-[12px]">{row.id}</Td>
                    <Td>
                      <strong className="block text-[13px] font-medium">{generationUser(row)}</strong>
                      <small className="text-[11px] text-[#7b8698]">ID: {row.user_id || "-"}</small>
                    </Td>
                    <Td className="whitespace-nowrap">{generationTypeLabel(row.type)}</Td>
                    <Td className="max-w-[200px] text-[12px] text-[#475467]">
                      <span className="block truncate" title={generationChannel(row)}>{generationChannel(row)}</span>
                    </Td>
                    <Td><AdminBadge tone={statusTone(row.state)}>{generationStateText(row)}</AdminBadge></Td>
                    <Td className="max-w-[190px] text-[12px] text-[#667085]">{generationParams(row)}</Td>
                    <Td>
                      {assets.length ? (
                        <div className="flex items-center gap-2">
                          {row.type === "image" ? (
                            <img src={assetUrl(assets[0].url)} alt="生成图片预览" className="h-11 w-11 rounded object-cover" />
                          ) : (
                            <video src={assetUrl(assets[0].url)} muted playsInline className="h-11 w-16 rounded object-cover" />
                          )}
                          <span className="whitespace-nowrap text-[12px] text-[#667085]">{assets.length} 个文件</span>
                        </div>
                      ) : (
                        <span className="text-[12px] text-[#7b8698]">{row.message || "暂无文件"}</span>
                      )}
                    </Td>
                    <Td className="max-w-[260px] truncate text-[12px] text-[#667085]">{generationPrompt(row) || "-"}</Td>
                    <Td className="whitespace-nowrap text-[12px] text-[#667085]">{formatLocaleTime(row.create_time)}</Td>
                    <Td className="whitespace-nowrap text-right">
                      <AdminButton size="sm" variant="text" onClick={() => void openDetail(row)}>查看</AdminButton>
                      {canManage ? (
                        <AdminButton size="sm" variant="danger" onClick={() => void handleDelete(row)}>删除</AdminButton>
                      ) : null}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </AdminTable>
          <AdminPagination
            page={data.page}
            totalPages={data.total_pages}
            total={data.total}
            onChange={(next) => {
              setPage(next);
              setSelected(new Set());
            }}
          />
        </div>
      ) : (
        <div className="p-5"><AdminEmpty>暂无生成记录</AdminEmpty></div>
      )}

      <AdminModal
        open={detailOpen}
        title={
          <span className="block">
            <span className="block text-[11px] font-medium tracking-wide text-[#7b8698]">
              {detail ? generationTypeLabel(detail.type) : "生成记录"}
            </span>
            <span className="mt-0.5 block text-[16px] font-semibold text-[#101828]">生成记录 #{detail?.id ?? ""}</span>
            {detail ? (
              <span className="mt-0.5 block text-[12px] font-normal text-[#7b8698]">
                {generationStateText(detail)} · {formatLocaleTime(detail.create_time)} · 用户：{generationUser(detail)}
              </span>
            ) : null}
          </span>
        }
        onClose={() => setDetailOpen(false)}
        width="1080px"
        footer={<AdminButton variant="ghost" onClick={() => setDetailOpen(false)}>关闭</AdminButton>}
      >
        {detailLoading ? (
          <p className="text-[13px] text-[#7b8698]">加载中...</p>
        ) : detail ? (
          <div className="grid gap-4">
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
              <div className="grid grid-cols-2 gap-3">
                {detailAssets.length ? (
                  detailAssets.map((asset) => (
                    <div key={asset.url} className="overflow-hidden rounded-xl border border-[#eef1f6] bg-[#0f172a]">
                      {detail.type === "video" ? (
                        <video src={assetUrl(asset.url)} controls className="max-h-[420px] w-full object-contain" />
                      ) : (
                        <img src={assetUrl(asset.url)} alt="生成图片" className="max-h-[420px] w-full object-contain" />
                      )}
                    </div>
                  ))
                ) : (
                  <div className="col-span-2 grid min-h-[220px] place-items-center gap-2 rounded-xl bg-[#f8fafc] p-6 text-center">
                    <b className="text-[13px] text-[#101828]">暂无生成文件</b>
                    <span className="text-[12px] text-[#7b8698]">
                      {detail.message || "任务尚未返回图片/视频地址，可刷新记录或等待计划任务同步。"}
                    </span>
                  </div>
                )}
              </div>
              <aside className="grid content-start gap-4 rounded-xl border border-[#eef1f6] bg-[#fafcff] p-4 text-[12px] text-[#101828]">
                <div className="grid gap-1.5">
                  <b className="text-[13px] text-[#0f172a]">用户信息</b>
                  <span>用户：{generationUser(detail)}</span>
                  <span>用户ID：{detail.user_id || "-"}</span>
                </div>
                <div className="grid gap-1.5">
                  <b className="text-[13px] text-[#0f172a]">任务信息</b>
                  <span>上游渠道：{generationChannel(detail)}</span>
                  <span>厂商标识：{detail.provider || "-"}</span>
                  <span className="break-all">平台任务：{detail.provider_task_id || "-"}</span>
                  <span>参数：{generationParams(detail)}</span>
                  <span>更新时间：{formatLocaleTime(detail.update_time)}</span>
                </div>
                {detailAssets.length ? (
                  <div className="grid gap-1.5">
                    <b className="text-[13px] text-[#0f172a]">文件下载</b>
                    {detailAssets.map((asset, index) => (
                      <AdminButton key={asset.url} size="sm" variant="ghost" onClick={() => downloadGenerationAsset(detail, index)}>
                        下载{detail.type === "video" ? "视频" : "图片"} {index + 1}
                      </AdminButton>
                    ))}
                  </div>
                ) : null}
                {detail.reference_urls && detail.reference_urls.length ? (
                  <div className="grid gap-1.5">
                    <b className="text-[13px] text-[#0f172a]">参考素材</b>
                    <div className="grid grid-cols-4 gap-2">
                      {detail.reference_urls.map((url) => (
                        <a key={url} href={assetUrl(url)} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-md border border-[#eef1f6]">
                          <img src={assetUrl(url)} alt="参考素材" className="h-12 w-full object-cover" />
                        </a>
                      ))}
                    </div>
                  </div>
                ) : null}
              </aside>
            </div>
            <div className="rounded-xl border border-[#eef1f6] p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <b className="text-[13px] text-[#0f172a]">生成提示词</b>
                {promptCollapsible(detailPrompt) ? (
                  <AdminButton size="sm" variant="text" onClick={() => setPromptExpanded((value) => !value)}>
                    {promptExpanded ? "收起" : "展开"}
                  </AdminButton>
                ) : null}
              </div>
              <pre
                className={`overflow-auto text-[12px] leading-6 whitespace-pre-wrap text-[#344054] ${
                  promptCollapsible(detailPrompt) && !promptExpanded ? "max-h-[150px]" : "max-h-[360px]"
                }`}
              >
                {detailPrompt || "暂无提示词内容"}
              </pre>
            </div>
          </div>
        ) : null}
      </AdminModal>

    </AdminPanel>
  );
}

export type ComicKind = "categories" | "projects" | "cases";

type ComicFormState = Record<string, string | number>;

const emptyCategory: ComicFormState = { name: "", description: "", cover_url: "", status: 1, sort: 100 };
const emptyProject: ComicFormState = { category_id: 0, title: "", subtitle: "", cover_url: "", base_script: "", status: 1, sort: 100 };
const emptyCase: ComicFormState = { project_id: 0, title: "", media_url: "", cover_url: "", status: 1, sort: 100 };

function comicMeta(kind: ComicKind) {
  return {
    title: { categories: "漫剧分类管理", projects: "漫剧项目管理", cases: "漫剧案例管理" }[kind],
    description: {
      categories: "分类是前台第一层入口，用来归类不同漫剧带货玩法。",
      projects: "项目就是用户实际选择的创作模板；内容广场会把项目剧本作为漫剧案例的生成依据，进入向导后结合商品信息改写并提交视频生成。",
      cases: "案例用于在项目/向导中展示效果图或视频，不单独保存剧本或提示词；生成依据仍来自所属项目的项目剧本。",
    }[kind],
    addLabel: { categories: "添加分类", projects: "添加项目", cases: "添加案例" }[kind],
    entity: { categories: "分类", projects: "项目", cases: "案例" }[kind],
    projectColumn: "项目",
  };
}

export function ComicSection({ kind = "categories" }: { kind?: ComicKind }) {
  const notify = useAdminToast();
  const meta = comicMeta(kind);
  const { data, loading, error, reload } = useAdminLoad(() => adminComicData(), []);
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState(0);
  const [form, setForm] = useState<ComicFormState>(emptyCategory);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);

  function startCreate() {
    setEditingId(0);
    setForm(kind === "categories" ? { ...emptyCategory } : kind === "projects" ? { ...emptyProject } : { ...emptyCase });
    setOpen(true);
  }

  function startEdit(item: Record<string, unknown>) {
    const next: ComicFormState = {};
    Object.entries(item).forEach(([key, value]) => {
      if (typeof value === "string" || typeof value === "number") next[key] = value;
    });
    setEditingId(Number(item.id || 0));
    setForm({ ...(kind === "categories" ? emptyCategory : kind === "projects" ? emptyProject : emptyCase), ...next });
    setOpen(true);
  }

  async function handleSave() {
    setSaving(true);
    try {
      if (kind === "categories") {
        await adminSaveComicCategory(form);
      } else if (kind === "projects") {
        await adminSaveComicProject(form);
      } else {
        await adminSaveComicCase(form);
      }
      notify("已保存", "success");
      setOpen(false);
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(itemId: number, name: string) {
    const message =
      kind === "categories"
        ? "删除分类会同时删除该分类下的剧本和案例，确定继续吗？"
        : kind === "projects"
          ? "删除剧本会同时删除关联案例，确定继续吗？"
          : `确定删除「${name}」这个案例吗？`;
    if (!confirmAction(message)) return;
    try {
      await adminDeleteComicItem(kind, itemId);
      notify("已删除", "success");
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  }

  async function handleUpload(file: File | null, field: string) {
    if (!file) return;
    if (uploadTooLarge(file)) {
      notify("单个文件不能超过 200MB，请压缩或改用外链地址", "error");
      return;
    }
    setUploading(true);
    try {
      const result = await adminUploadComic(file);
      setForm((current) => {
        const next = { ...current, [field]: result.url };
        if (kind === "cases" && field === "media_url" && !current.cover_url && !/\.(mp4|mov|webm)/i.test(result.url)) {
          next.cover_url = result.url;
        }
        return next;
      });
      notify("上传成功", "success");
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setUploading(false);
    }
  }

  async function handleExport() {
    setExporting(true);
    try {
      const payload = await adminExportComic();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `comic-commerce-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
      notify("导出文件已生成", "success");
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setExporting(false);
    }
  }

  async function handleImport(file: File | null) {
    if (!file) return;
    setImporting(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const source =
        parsed.data && typeof parsed.data === "object" && !Array.isArray(parsed.data)
          ? (parsed.data as Record<string, unknown>)
          : parsed;
      const payload = {
        categories: Array.isArray(source.categories) ? source.categories : [],
        projects: Array.isArray(source.projects) ? source.projects : [],
        cases: Array.isArray(source.cases) ? source.cases : [],
      };
      if (!payload.categories.length && !payload.projects.length && !payload.cases.length) {
        throw new Error("JSON 中未找到 categories / projects / cases，请确认导出文件格式");
      }
      const result = await adminImportComic(payload);
      const warning = result.warnings.length ? `，${result.warnings.length} 条提示` : "";
      notify(
        `导入完成：新增分类 ${result.categories}，项目 ${result.projects}，案例 ${result.cases}，跳过 ${result.skipped}${warning}`,
        "success",
      );
      if (result.warnings.length) console.warn("漫剧导入提示", result.warnings);
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setImporting(false);
    }
  }

  const categories = data?.categories ?? [];
  const projects = data?.projects ?? [];
  const cases = data?.cases ?? [];

  return (
    <AdminPanel
      title={meta.title}
      description={meta.description}
      actions={
        <>
          <input
            id="comic-import"
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(event) => {
              void handleImport(event.target.files?.[0] ?? null);
              event.target.value = "";
            }}
          />
          <AdminButton variant="ghost" onClick={() => document.getElementById("comic-import")?.click()} disabled={importing}>
            {importing ? "导入中..." : "导入 JSON"}
          </AdminButton>
          <AdminButton variant="ghost" onClick={() => void handleExport()} disabled={exporting}>
            {exporting ? "导出中..." : "导出"}
          </AdminButton>
          <AdminButton onClick={startCreate}>{meta.addLabel}</AdminButton>
          <AdminButton variant="ghost" onClick={reload}>刷新</AdminButton>
        </>
      }
      bodyClassName="p-0"
    >
      {error ? <p className="px-5 py-4 text-[13px] text-[#b42318]">{error}</p> : null}
      {loading ? (
        <div className="grid min-h-[160px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
      ) : (
        <div className="px-5 pb-3 pt-2">
          {kind === "categories" ? (
            categories.length > 0 ? (
              <AdminTable minWidth={720}>
                <thead>
                  <tr>
                    <Th>ID</Th>
                    <Th>封面</Th>
                    <Th>名称</Th>
                    <Th>排序</Th>
                    <Th>状态</Th>
                    <Th className="text-right">操作</Th>
                  </tr>
                </thead>
                <tbody>
                  {categories.map((row) => (
                    <tr key={row.id} className="transition hover:bg-[#fafcff]">
                      <Td className="font-mono text-[12px]">{row.id}</Td>
                      <Td>
                        <div className="h-[48px] w-[68px] overflow-hidden rounded border border-[#eef1f6] bg-[#f8fafc]">
                          {row.cover_url ? <img src={assetUrl(row.cover_url)} alt={row.name} className="h-full w-full object-cover" /> : null}
                        </div>
                      </Td>
                      <Td className="max-w-[300px]">
                        <strong className="block truncate font-medium">{row.name}</strong>
                        <small className="block truncate text-[11px] text-[#7b8698]">{row.description || "-"}</small>
                      </Td>
                      <Td>{Number((row as { sort?: number }).sort ?? 100)}</Td>
                      <Td><AdminBadge tone={Number((row as { status?: number }).status ?? 1) === 1 ? "green" : "gray"}>{Number((row as { status?: number }).status ?? 1) === 1 ? "显示" : "隐藏"}</AdminBadge></Td>
                      <Td className="text-right">
                        <AdminButton size="sm" variant="text" onClick={() => startEdit(row as unknown as Record<string, unknown>)}>编辑</AdminButton>
                        <AdminButton size="sm" variant="danger" onClick={() => void handleDelete(row.id, row.name)}>删除</AdminButton>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </AdminTable>
            ) : <AdminEmpty>暂无分类。</AdminEmpty>
          ) : kind === "projects" ? (
            projects.length > 0 ? (
              <AdminTable minWidth={860}>
                <thead>
                  <tr>
                    <Th>ID</Th>
                    <Th>封面</Th>
                    <Th>{meta.projectColumn}</Th>
                    <Th>分类</Th>
                    <Th>排序</Th>
                    <Th>状态</Th>
                    <Th className="text-right">操作</Th>
                  </tr>
                </thead>
                <tbody>
                  {projects.map((row) => (
                    <tr key={row.id} className="transition hover:bg-[#fafcff]">
                      <Td className="font-mono text-[12px]">{row.id}</Td>
                      <Td>
                        <div className="h-[48px] w-[68px] overflow-hidden rounded border border-[#eef1f6] bg-[#f8fafc]">
                          {row.cover_url ? <img src={assetUrl(row.cover_url)} alt={row.title} className="h-full w-full object-cover" /> : null}
                        </div>
                      </Td>
                      <Td className="max-w-[260px]">
                        <strong className="block truncate font-medium">{row.title}</strong>
                        <small className="block truncate text-[11px] text-[#7b8698]">{row.subtitle || "-"}</small>
                      </Td>
                      <Td>{categories.find((item) => item.id === Number(row.category_id))?.name || "未选择"}</Td>
                      <Td>{Number((row as { sort?: number }).sort ?? 100)}</Td>
                      <Td><AdminBadge tone={Number((row as { status?: number }).status ?? 1) === 1 ? "green" : "gray"}>{Number((row as { status?: number }).status ?? 1) === 1 ? "显示" : "隐藏"}</AdminBadge></Td>
                      <Td className="text-right">
                        <AdminButton size="sm" variant="text" onClick={() => startEdit(row as unknown as Record<string, unknown>)}>编辑</AdminButton>
                        <AdminButton size="sm" variant="danger" onClick={() => void handleDelete(row.id, row.title)}>删除</AdminButton>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </AdminTable>
            ) : <AdminEmpty>暂无项目。</AdminEmpty>
          ) : cases.length > 0 ? (
            <AdminTable minWidth={760}>
              <thead>
                <tr>
                  <Th>ID</Th>
                  <Th>预览</Th>
                  <Th>标题</Th>
                  <Th>项目</Th>
                  <Th>排序</Th>
                  <Th>状态</Th>
                  <Th className="text-right">操作</Th>
                </tr>
              </thead>
              <tbody>
                {cases.map((row) => (
                  <tr key={row.id} className="transition hover:bg-[#fafcff]">
                    <Td className="font-mono text-[12px]">{row.id}</Td>
                    <Td>
                      <div className="h-[48px] w-[68px] overflow-hidden rounded border border-[#eef1f6] bg-[#0f172a]">
                        {row.cover_url || row.type !== "video" ? (
                          <img src={assetUrl(row.cover_url || row.media_url)} alt={row.title} className="h-full w-full object-cover" />
                        ) : (
                          <video src={assetUrl(row.media_url)} className="h-full w-full object-cover" muted playsInline />
                        )}
                      </div>
                    </Td>
                    <Td className="max-w-[240px] truncate font-medium">{row.title}</Td>
                    <Td>{projects.find((item) => item.id === Number(row.project_id))?.title || "未选择"}</Td>
                    <Td>{Number((row as { sort?: number }).sort ?? 100)}</Td>
                    <Td><AdminBadge tone={Number((row as { status?: number }).status ?? 1) === 1 ? "green" : "gray"}>{Number((row as { status?: number }).status ?? 1) === 1 ? "显示" : "隐藏"}</AdminBadge></Td>
                    <Td className="text-right">
                      <AdminButton size="sm" variant="text" onClick={() => startEdit(row as unknown as Record<string, unknown>)}>编辑</AdminButton>
                      <AdminButton size="sm" variant="danger" onClick={() => void handleDelete(row.id, row.title)}>删除</AdminButton>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </AdminTable>
          ) : <AdminEmpty>暂无案例。</AdminEmpty>}
        </div>
      )}

      <AdminModal
        open={open}
        title={`${editingId ? "编辑" : "添加"}${meta.entity}`}
        onClose={() => setOpen(false)}
        width="720px"
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setOpen(false)}>取消</AdminButton>
            <AdminButton onClick={() => void handleSave()} disabled={saving}>{saving ? "保存中..." : "保存"}</AdminButton>
          </>
        }
      >
        <div className="grid gap-4">
          {kind === "categories" ? (
            <>
              <AdminField label="分类名称" required>
                <input className={inputClass} value={String(form.name ?? "")} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </AdminField>
              <AdminField label="分类说明" hint="显示在分类卡片上。">
                <textarea className={textareaClass} rows={3} value={String(form.description ?? "")} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </AdminField>
              <AdminField label="封面图">
                <input type="file" accept="image/*" className="block w-full text-[13px]" onChange={(e) => void handleUpload(e.target.files?.[0] ?? null, "cover_url")} />
                <input className={`${inputClass} mt-2`} placeholder="封面图地址" value={String(form.cover_url ?? "")} onChange={(e) => setForm({ ...form, cover_url: e.target.value })} />
              </AdminField>
            </>
          ) : kind === "projects" ? (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <AdminField label="所属分类" required>
                  <select className={inputClass} value={Number(form.category_id ?? 0)} onChange={(e) => setForm({ ...form, category_id: Number(e.target.value) })}>
                    <option value={0}>请选择分类</option>
                    {categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                </AdminField>
                <AdminField label={meta.projectColumn === "宣传剧本" ? "剧本标题" : "项目标题"} required>
                  <input className={inputClass} value={String(form.title ?? "")} onChange={(e) => setForm({ ...form, title: e.target.value })} />
                </AdminField>
              </div>
              <AdminField label="副标题">
                <input className={inputClass} value={String(form.subtitle ?? "")} onChange={(e) => setForm({ ...form, subtitle: e.target.value })} />
              </AdminField>
              <AdminField label="项目封面" hint="上传后对应漫剧案例才会在内容广场展示。">
                <input type="file" accept="image/*" className="block w-full text-[13px]" onChange={(e) => void handleUpload(e.target.files?.[0] ?? null, "cover_url")} />
                <input className={`${inputClass} mt-2`} placeholder="封面图地址" value={String(form.cover_url ?? "")} onChange={(e) => setForm({ ...form, cover_url: e.target.value })} />
              </AdminField>
              <AdminField label="项目剧本" hint="会提交给视频生成渠道作为剧情基础。">
                <textarea className={textareaClass} rows={6} value={String(form.base_script ?? "")} onChange={(e) => setForm({ ...form, base_script: e.target.value })} />
              </AdminField>
            </>
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <AdminField label="所属项目" required>
                  <select className={inputClass} value={Number(form.project_id ?? 0)} onChange={(e) => setForm({ ...form, project_id: Number(e.target.value) })}>
                    <option value={0}>请选择项目</option>
                    {projects.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
                  </select>
                </AdminField>
                <AdminField label="案例标题" required>
                  <input className={inputClass} value={String(form.title ?? "")} onChange={(e) => setForm({ ...form, title: e.target.value })} />
                </AdminField>
              </div>
              <AdminField label="案例图片/视频" hint="仅用于展示项目效果，不参与剧本或提示词生成。">
                <input type="file" accept={MEDIA_ACCEPT} className="block w-full text-[13px]" onChange={(e) => void handleUpload(e.target.files?.[0] ?? null, "media_url")} />
                <input className={`${inputClass} mt-2`} placeholder="图片或视频地址" value={String(form.media_url ?? "")} onChange={(e) => setForm({ ...form, media_url: e.target.value })} />
              </AdminField>
              <AdminField label="案例封面">
                <input type="file" accept="image/*" className="block w-full text-[13px]" onChange={(e) => void handleUpload(e.target.files?.[0] ?? null, "cover_url")} />
                <input className={`${inputClass} mt-2`} placeholder="封面图地址" value={String(form.cover_url ?? "")} onChange={(e) => setForm({ ...form, cover_url: e.target.value })} />
              </AdminField>
            </>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <AdminField label="状态">
              <select className={inputClass} value={Number(form.status ?? 1)} onChange={(e) => setForm({ ...form, status: Number(e.target.value) })}>
                <option value={1}>前台显示</option>
                <option value={0}>隐藏</option>
              </select>
            </AdminField>
            <AdminField label="排序">
              <input type="number" className={inputClass} value={Number(form.sort ?? 100)} onChange={(e) => setForm({ ...form, sort: Number(e.target.value) })} />
            </AdminField>
          </div>
          {uploading ? <p className="text-[12px] text-[#2563eb]">文件上传中...</p> : null}
        </div>
      </AdminModal>
    </AdminPanel>
  );
}
