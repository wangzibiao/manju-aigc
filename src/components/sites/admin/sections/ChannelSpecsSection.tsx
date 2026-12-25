"use client";

import { useMemo, useState } from "react";

import {
  buildChannelFileName,
  channelKindLabel,
  channelScopeLabel,
  type ChannelSpec,
  type ChannelSpecOverride,
} from "@/lib/channel-specs";
import { fetchChannelSpecs, updateChannelSpec } from "@/lib/api/admin-channel-specs";
import { errorMessage } from "@/lib/api/client";

import {
  AdminBadge,
  AdminButton,
  AdminEmpty,
  AdminModal,
  AdminPanel,
  AdminTable,
  Td,
  Th,
  inputClass,
  textareaClass,
  useAdminCan,
  useAdminLoad,
  useAdminToast,
} from "../ui";

type KindFilter = "all" | "image" | "video";

type Draft = {
  enabled: boolean;
  aspect: string;
  minWidth: string;
  minHeight: string;
  maxWidth: string;
  maxHeight: string;
  durationMin: string;
  durationMax: string;
  maxSize: string;
  naming: string;
  note: string;
};

function draftOf(spec: ChannelSpec): Draft {
  return {
    enabled: spec.enabled,
    aspect: spec.aspect_ratios.join(", "),
    minWidth: String(spec.min_width),
    minHeight: String(spec.min_height),
    maxWidth: String(spec.max_width),
    maxHeight: String(spec.max_height),
    durationMin: String(spec.duration_min_sec),
    durationMax: String(spec.duration_max_sec),
    maxSize: String(spec.max_size_mb),
    naming: spec.naming,
    note: spec.note,
  };
}

function summary(spec: ChannelSpec): string {
  const parts = [
    spec.aspect_ratios.length ? spec.aspect_ratios.join(" / ") : "不限比例",
    `≥${spec.min_width}×${spec.min_height}`,
  ];
  if (spec.kind === "video") parts.push(`${spec.duration_min_sec}–${spec.duration_max_sec} 秒`);
  parts.push(`≤${spec.max_size_mb}MB`);
  return parts.join(" · ");
}

export function ChannelSpecsSection() {
  const notify = useAdminToast();
  const canEdit = useAdminCan("content:edit");
  const [filter, setFilter] = useState<KindFilter>("all");
  const [keyword, setKeyword] = useState("");
  const [editing, setEditing] = useState<ChannelSpec | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);

  const { data, error, loading, reload, setData } = useAdminLoad(fetchChannelSpecs, []);
  const items = useMemo(() => data?.items ?? [], [data]);
  const visible = useMemo(() => {
    const word = keyword.trim().toLowerCase();
    return items.filter((item) => {
      if (filter !== "all" && item.kind !== filter) return false;
      if (!word) return true;
      return (
        item.id.toLowerCase().includes(word) ||
        item.label.toLowerCase().includes(word) ||
        item.platform.toLowerCase().includes(word)
      );
    });
  }, [items, filter, keyword]);

  function openEditor(spec: ChannelSpec) {
    setEditing(spec);
    setDraft(draftOf(spec));
  }

  function closeEditor() {
    setEditing(null);
    setDraft(null);
  }

  function patchItem(next: ChannelSpec) {
    setData((current) =>
      current
        ? { ...current, items: current.items.map((item) => (item.id === next.id ? next : item)) }
        : current,
    );
  }

  async function save() {
    if (!editing || !draft || saving) return;
    const patch: ChannelSpecOverride = {
      enabled: draft.enabled,
      aspect_ratios: draft.aspect
        .split(/[,，\s]+/)
        .map((item) => item.trim())
        .filter(Boolean),
      min_width: Number(draft.minWidth) || 0,
      min_height: Number(draft.minHeight) || 0,
      max_width: Number(draft.maxWidth) || 0,
      max_height: Number(draft.maxHeight) || 0,
      duration_min_sec: Number(draft.durationMin) || 0,
      duration_max_sec: Number(draft.durationMax) || 0,
      max_size_mb: Number(draft.maxSize) || 0,
      naming: draft.naming,
      note: draft.note,
    };
    setSaving(true);
    try {
      const next = await updateChannelSpec(editing.id, patch);
      patchItem(next);
      notify(`${next.label} 已保存`, "success");
      closeEditor();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setSaving(false);
    }
  }

  const preview = useMemo(() => {
    if (!editing || !draft) return "";
    const draftSpec: ChannelSpec = {
      ...editing,
      enabled: draft.enabled,
      aspect_ratios: draft.aspect
        .split(/[,，\s]+/)
        .map((item) => item.trim())
        .filter(Boolean),
      min_width: Number(draft.minWidth) || 0,
      min_height: Number(draft.minHeight) || 0,
      max_width: Number(draft.maxWidth) || 0,
      max_height: Number(draft.maxHeight) || 0,
      duration_min_sec: Number(draft.durationMin) || 0,
      duration_max_sec: Number(draft.durationMax) || 0,
      max_size_mb: Number(draft.maxSize) || 0,
      naming: draft.naming,
      note: draft.note,
    };
    return buildChannelFileName(draftSpec, { product: "示例商品", index: 1 });
  }, [editing, draft]);

  const filters: { key: KindFilter; label: string }[] = [
    { key: "all", label: "全部" },
    { key: "image", label: "图片" },
    { key: "video", label: "视频" },
  ];

  return (
    <AdminPanel
      title="渠道规格中心"
      description="按渠道配置比例、分辨率、时长、体积与命名规则；生成完成后按所选渠道自动校验平台首图/详情长图/成片，不合规不允许标记为可交付。"
      actions={
        <AdminButton variant="ghost" size="sm" onClick={reload} disabled={loading}>
          刷新
        </AdminButton>
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {filters.map((item) => (
          <AdminButton
            key={item.key}
            size="sm"
            variant={filter === item.key ? "primary" : "ghost"}
            onClick={() => setFilter(item.key)}
          >
            {item.label}
          </AdminButton>
        ))}
        <input
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          placeholder="搜索渠道名称 / 标识"
          className={`${inputClass} h-8 max-w-[260px]`}
        />
        <span className="text-[12px] text-[#7b8698]">
          共 {items.length} 个渠道 · {items.filter((item) => !item.enabled).length} 个停用
        </span>
      </div>

      {error ? <p className="mb-3 text-[12px] text-[#d92d20]">{error}</p> : null}
      {loading && !data ? (
        <AdminEmpty>加载中…</AdminEmpty>
      ) : visible.length ? (
        <AdminTable minWidth={1080}>
          <thead>
            <tr>
              <Th>渠道</Th>
              <Th>类型</Th>
              <Th>规格</Th>
              <Th>命名规则</Th>
              <Th>状态</Th>
              <Th>操作</Th>
            </tr>
          </thead>
          <tbody>
            {visible.map((spec) => (
              <tr key={spec.id}>
                <Td>
                  <p className="font-medium text-[#0f172a]">{spec.label}</p>
                  <p className="mt-0.5 font-mono text-[11px] text-[#7b8698]">{spec.id}</p>
                </Td>
                <Td>
                  <AdminBadge tone={spec.kind === "video" ? "orange" : "blue"}>
                    {channelKindLabel(spec.kind)}
                  </AdminBadge>
                  <span className="ml-1.5 text-[12px] text-[#667085]">
                    {channelScopeLabel(spec.scope)}
                  </span>
                </Td>
                <Td className="text-[12px] text-[#667085]">{summary(spec)}</Td>
                <Td>
                  <span className="font-mono text-[11px] text-[#667085]">{spec.naming}</span>
                  <p className="mt-0.5 text-[11px] text-[#7b8698]">
                    示例：{buildChannelFileName(spec, { product: "商品名", index: 1 })}
                  </p>
                </Td>
                <Td>
                  <AdminBadge tone={spec.enabled ? "green" : "gray"}>
                    {spec.enabled ? "启用" : "停用"}
                  </AdminBadge>
                </Td>
                <Td>
                  <AdminButton
                    size="sm"
                    variant="ghost"
                    onClick={() => openEditor(spec)}
                    disabled={!canEdit}
                  >
                    编辑
                  </AdminButton>
                </Td>
              </tr>
            ))}
          </tbody>
        </AdminTable>
      ) : (
        <AdminEmpty>没有匹配的渠道</AdminEmpty>
      )}

      <AdminModal
        open={Boolean(editing && draft)}
        title={editing ? editing.label : "渠道规格"}
        eyebrow={editing ? editing.id : undefined}
        description="比例偏差超过 2% 视为不合规；视频时长按成片实测值校验。"
        onClose={closeEditor}
        footer={
          <>
            <AdminButton variant="ghost" onClick={closeEditor}>
              取消
            </AdminButton>
            <AdminButton onClick={() => void save()} disabled={saving || !canEdit}>
              {saving ? "保存中…" : "保存"}
            </AdminButton>
          </>
        }
      >
        {draft ? (
          <div className="grid gap-3">
            <label className="flex items-center gap-2 text-[13px] text-[#101828]">
              <input
                type="checkbox"
                checked={draft.enabled}
                onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })}
              />
              启用该渠道（停用后不能作为交付渠道）
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-[12px] text-[#667085]">
                画面比例（逗号分隔，留空表示不限）
                <input
                  value={draft.aspect}
                  onChange={(event) => setDraft({ ...draft, aspect: event.target.value })}
                  placeholder="9:16"
                  className={inputClass}
                />
              </label>
              <label className="grid gap-1 text-[12px] text-[#667085]">
                文件体积上限（MB）
                <input
                  value={draft.maxSize}
                  onChange={(event) => setDraft({ ...draft, maxSize: event.target.value })}
                  inputMode="numeric"
                  className={inputClass}
                />
              </label>
              <label className="grid gap-1 text-[12px] text-[#667085]">
                最低宽度
                <input
                  value={draft.minWidth}
                  onChange={(event) => setDraft({ ...draft, minWidth: event.target.value })}
                  inputMode="numeric"
                  className={inputClass}
                />
              </label>
              <label className="grid gap-1 text-[12px] text-[#667085]">
                最低高度
                <input
                  value={draft.minHeight}
                  onChange={(event) => setDraft({ ...draft, minHeight: event.target.value })}
                  inputMode="numeric"
                  className={inputClass}
                />
              </label>
              <label className="grid gap-1 text-[12px] text-[#667085]">
                最大宽度（0 表示不限）
                <input
                  value={draft.maxWidth}
                  onChange={(event) => setDraft({ ...draft, maxWidth: event.target.value })}
                  inputMode="numeric"
                  className={inputClass}
                />
              </label>
              <label className="grid gap-1 text-[12px] text-[#667085]">
                最大高度（0 表示不限）
                <input
                  value={draft.maxHeight}
                  onChange={(event) => setDraft({ ...draft, maxHeight: event.target.value })}
                  inputMode="numeric"
                  className={inputClass}
                />
              </label>
              {editing?.kind === "video" ? (
                <>
                  <label className="grid gap-1 text-[12px] text-[#667085]">
                    最短时长（秒）
                    <input
                      value={draft.durationMin}
                      onChange={(event) => setDraft({ ...draft, durationMin: event.target.value })}
                      inputMode="decimal"
                      className={inputClass}
                    />
                  </label>
                  <label className="grid gap-1 text-[12px] text-[#667085]">
                    最长时长（秒）
                    <input
                      value={draft.durationMax}
                      onChange={(event) => setDraft({ ...draft, durationMax: event.target.value })}
                      inputMode="decimal"
                      className={inputClass}
                    />
                  </label>
                </>
              ) : null}
            </div>
            <label className="grid gap-1 text-[12px] text-[#667085]">
              命名规则（支持 {"{product}"} {"{channel}"} {"{index}"} {"{date}"} {"{ext}"}）
              <input
                value={draft.naming}
                onChange={(event) => setDraft({ ...draft, naming: event.target.value })}
                className={inputClass}
              />
              <span className="text-[11px] text-[#7b8698]">示例：{preview}</span>
            </label>
            <label className="grid gap-1 text-[12px] text-[#667085]">
              渠道说明
              <textarea
                value={draft.note}
                onChange={(event) => setDraft({ ...draft, note: event.target.value })}
                className={textareaClass}
              />
            </label>
          </div>
        ) : null}
      </AdminModal>
    </AdminPanel>
  );
}
