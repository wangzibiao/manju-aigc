"use client";

import { useMemo, useState } from "react";

import {
  CAPABILITY_KIND_LABELS,
  CAPABILITY_KINDS,
  type CapabilityKind,
  type CapabilityRegistryItem,
} from "@/lib/capability-manifest";
import { fetchCapabilityRegistry, updateCapabilityRegistry } from "@/lib/api/admin-capabilities";
import { errorMessage } from "@/lib/api/client";

import {
  AdminBadge,
  AdminButton,
  AdminEmpty,
  AdminPanel,
  AdminTable,
  Td,
  Th,
  useAdminCan,
  useAdminLoad,
  useAdminToast,
} from "../ui";

type KindFilter = "all" | CapabilityKind;

const KIND_TONES: Record<CapabilityKind, "blue" | "green" | "orange"> = {
  operation: "blue",
  compose_mode: "green",
  canvas_recipe: "orange",
};

function keyOf(item: { kind: CapabilityKind; id: string }): string {
  return `${item.kind}:${item.id}`;
}

function formatTime(value: string | null): string {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString("zh-CN", { hour12: false });
}

export function CapabilityRegistrySection() {
  const notify = useAdminToast();
  const canToggle = useAdminCan("content:edit");
  const canPrice = useAdminCan("trade:config");
  const [filter, setFilter] = useState<KindFilter>("all");
  const [busyKey, setBusyKey] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const { data, error, loading, reload, setData } = useAdminLoad(fetchCapabilityRegistry, []);

  const items = useMemo(() => data?.items ?? [], [data]);
  const visible = useMemo(
    () => (filter === "all" ? items : items.filter((item) => item.kind === filter)),
    [items, filter],
  );
  const counts = useMemo(() => {
    const map: Record<KindFilter, number> = { all: items.length, operation: 0, compose_mode: 0, canvas_recipe: 0 };
    for (const item of items) map[item.kind] += 1;
    return map;
  }, [items]);

  function patchItem(next: CapabilityRegistryItem) {
    setData((current) =>
      current
        ? { ...current, items: current.items.map((item) => (keyOf(item) === keyOf(next) ? next : item)) }
        : current,
    );
  }

  async function toggle(item: CapabilityRegistryItem, enabled: boolean) {
    const key = keyOf(item);
    if (busyKey) return;
    setBusyKey(key);
    patchItem({ ...item, enabled });
    try {
      const next = await updateCapabilityRegistry({ kind: item.kind, id: item.id, enabled });
      patchItem(next);
      notify(enabled ? "已启用" : "已停用", "success");
    } catch (cause) {
      patchItem({ ...item, enabled: !enabled });
      notify(errorMessage(cause), "error");
    } finally {
      setBusyKey("");
    }
  }

  async function savePoints(item: CapabilityRegistryItem) {
    const key = keyOf(item);
    if (busyKey) return;
    const raw = drafts[key] ?? String(item.points ?? 0);
    const amount = Number(raw);
    if (!Number.isFinite(amount) || amount < 0) {
      notify("点数必须是非负整数", "error");
      return;
    }
    setBusyKey(key);
    try {
      const next = await updateCapabilityRegistry({ kind: item.kind, id: item.id, points: Math.round(amount) });
      patchItem(next);
      setDrafts((current) => {
        const copy = { ...current };
        delete copy[key];
        return copy;
      });
      notify("价格已更新", "success");
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setBusyKey("");
    }
  }

  const filters: { key: KindFilter; label: string }[] = [
    { key: "all", label: "全部" },
    ...CAPABILITY_KINDS.map((kind) => ({ key: kind, label: CAPABILITY_KIND_LABELS[kind] })),
  ];

  return (
    <AdminPanel
      title="能力与配方注册表"
      description="manifest 是提示词、模型与默认价格的唯一事实源；这里只控制启停与实际扣点。停用后对应入口会立即拒绝调用。"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {filters.map((entry) => (
            <AdminButton
              key={entry.key}
              size="sm"
              variant={filter === entry.key ? "primary" : "ghost"}
              onClick={() => setFilter(entry.key)}
            >
              {entry.label}（{counts[entry.key]}）
            </AdminButton>
          ))}
          <AdminButton size="sm" variant="ghost" onClick={() => void reload()}>
            刷新
          </AdminButton>
        </div>
      }
    >
      {error ? (
        <div className="mb-3 rounded-lg bg-[#fef3f2] px-3 py-2 text-[12px] text-[#d92d20]">{error}</div>
      ) : null}

      {loading && !data ? (
        <AdminEmpty>加载中…</AdminEmpty>
      ) : visible.length === 0 ? (
        <AdminEmpty>暂无登记的能力</AdminEmpty>
      ) : (
        <AdminTable minWidth={1080}>
          <thead>
            <tr>
              <Th>能力</Th>
              <Th>类型</Th>
              <Th>标识 / 版本</Th>
              <Th>执行器 / 模型</Th>
              <Th>提示词模板</Th>
              <Th className="w-[190px]">扣点</Th>
              <Th className="w-[90px]">状态</Th>
              <Th className="w-[150px]">更新时间</Th>
            </tr>
          </thead>
          <tbody>
            {visible.map((item) => {
              const key = keyOf(item);
              const draft = drafts[key] ?? String(item.points ?? 0);
              return (
                <tr key={key}>
                  <Td>
                    <div className="font-medium text-[#0f172a]">{item.name}</div>
                    <div className="mt-0.5 max-w-[260px] text-[12px] leading-5 text-[#7b8698]">
                      {item.description || "-"}
                    </div>
                  </Td>
                  <Td>
                    <AdminBadge tone={KIND_TONES[item.kind]}>{CAPABILITY_KIND_LABELS[item.kind]}</AdminBadge>
                  </Td>
                  <Td>
                    <div className="font-mono text-[12px] text-[#101828]">{item.id}</div>
                    <div className="text-[12px] text-[#7b8698]">{item.version}</div>
                  </Td>
                  <Td>
                    <div className="font-mono text-[12px] text-[#101828]">{item.executor}</div>
                    <div className="text-[12px] text-[#7b8698]">{item.model}</div>
                  </Td>
                  <Td>
                    <div className="max-w-[300px] truncate text-[12px] text-[#475467]" title={item.prompt}>
                      {item.prompt || "-"}
                    </div>
                  </Td>
                  <Td>
                    {item.pointsSource === "by_node" ? (
                      <span className="text-[12px] text-[#7b8698]">按节点执行计费</span>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          value={draft}
                          disabled={!canPrice || busyKey === key}
                          onChange={(event) => setDrafts((current) => ({ ...current, [key]: event.target.value }))}
                          className="h-8 w-16 rounded-md border border-[#d3dbe7] px-2 text-[12px] outline-none focus:border-[#2563eb]"
                          aria-label={`${item.name} 扣点`}
                        />
                        <AdminButton
                          size="sm"
                          variant="ghost"
                          disabled={!canPrice || busyKey === key || draft === String(item.points ?? 0)}
                          onClick={() => void savePoints(item)}
                        >
                          保存
                        </AdminButton>
                        <span className="text-[11px] text-[#b9c4d4]">
                          {item.pointsSource === "billing" ? "已配置" : `默认 ${item.defaultPoints ?? 0}`}
                        </span>
                      </div>
                    )}
                  </Td>
                  <Td>
                    <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] text-[#475467]">
                      <input
                        type="checkbox"
                        checked={item.enabled}
                        disabled={!canToggle || busyKey === key}
                        onChange={(event) => void toggle(item, event.target.checked)}
                        className="h-4 w-4 accent-[#2563eb]"
                        aria-label={`${item.name} 启停`}
                      />
                      {item.enabled ? "启用" : "停用"}
                    </label>
                  </Td>
                  <Td>
                    <span className="text-[12px] text-[#7b8698]">{formatTime(item.updateTime)}</span>
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </AdminTable>
      )}

      <p className="mt-3 text-[12px] text-[#7b8698]">
        说明：画布配方按节点执行计点（与「扣点配置」一致）；解析/文案与图像合成按次扣点，改价写入计费矩阵的 default 规则。
      </p>
    </AdminPanel>
  );
}
