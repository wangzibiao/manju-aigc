"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import {
  API_METHOD_BILLING_MODE_OPTIONS,
  API_METHOD_TYPES,
  API_METHOD_TYPE_LABELS,
  apiMethodBillingOption,
  apiMethodCapabilityFor,
  isApiMethodBillingModeAllowed,
  isApiMethodSceneCompatible,
  isApiMethodType,
  isSyncApiMethodType,
  type ApiMethodBillingMode,
  type ApiMethodType,
} from "@/lib/api-method-catalog";
import {
  adminBillingMatrix,
  adminOpenApiLogs,
  adminSaveFrontToolMappings,
  type AdminApiRequestLog,
  type AdminBillingMethodEconomics,
} from "@/lib/api/admin";
import {
  createAdminApiMethod,
  deleteAdminApiMethod,
  fetchAdminApiMethods,
  syncAdminApiMethods,
  updateAdminApiMethod,
  type AdminApiMethod,
  type AdminApiMethodConfigOption,
  type AdminApiMethodRouteInput,
} from "@/lib/api/admin-api-methods";
import { errorMessage } from "@/lib/api/client";
import { vendorLabelForProvider } from "@/lib/provider-labels";

const DEFAULT_RESOLUTIONS = ["360P", "480P", "540P", "720P", "1080P", "2K", "4K"];
import {
  ChannelCostPanel,
  MethodPricingModal,
  formatCostCents,
  formatMoneyCents,
  marginLabel,
} from "./TradeSections";

import {
  AdminBadge,
  AdminButton,
  AdminEmpty,
  AdminField,
  AdminModal,
  AdminPanel,
  AdminTable,
  AdminTabs,
  Td,
  Th,
  inputClass,
  textareaClass,
  useAdminCan,
  useAdminLoad,
  useAdminToast,
} from "../ui";

type Draft = {
  qps: string;
};

type OptionView = {
  id: number;
  name: string;
  provider: string;
  model: string;
  scene: string;
  status: number;
  enabled: boolean;
  hasEndpoint: boolean;
};

type RouteDraft = {
  configId: string;
  priority: string;
  weight: string;
  enabled: boolean;
};

type CreateDraft = {
  key: string;
  name: string;
  type: ApiMethodType;
  category: string;
  description: string;
  capability: string;
  billingMode: ApiMethodBillingMode;
  point: string;
  unit: string;
  qps: string;
  enabled: boolean;
  routes: RouteDraft[];
  content: string;
  requestSchema: string;
};

type LogsState = {
  item: AdminApiMethod;
  configId: number | null;
  items: AdminApiRequestLog[];
  total: number;
  loading: boolean;
  error: string;
};

const METHOD_KEY_PATTERN = /^[a-z][a-z0-9_]{2,63}$/;

function draftOf(item: AdminApiMethod): Draft {
  return {
    qps: String(item.qps ?? 0),
  };
}

function isDirty(item: AdminApiMethod, draft: Draft): boolean {
  return draft.qps !== draftOf(item).qps;
}

function routeDraftsOf(item: AdminApiMethod): RouteDraft[] {
  if (item.routes.length > 0) {
    return item.routes.map((route) => ({
      configId: String(route.configId),
      priority: String(route.priority),
      weight: String(route.weight),
      enabled: route.enabled,
    }));
  }
  if (item.apiConfigId) {
    return [{ configId: String(item.apiConfigId), priority: "0", weight: "100", enabled: true }];
  }
  return [];
}

function emptyCreateDraft(): CreateDraft {
  return {
    key: "",
    name: "",
    type: "image",
    category: "",
    description: "",
    capability: apiMethodCapabilityFor("image"),
    billingMode: "per_call",
    point: "",
    unit: "次",
    qps: "0",
    enabled: false,
    routes: [],
    content: "",
    requestSchema: "",
  };
}

function formatTime(value: string | null): string {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString("zh-CN", { hour12: false });
}

function methodTypeLabel(type: string): string {
  return isApiMethodType(type) ? API_METHOD_TYPE_LABELS[type] : type;
}

function methodTypeTone(type: string): "blue" | "green" | "gray" | "orange" {
  if (type === "video") return "green";
  if (type === "image" || type === "vision" || type === "link_parse") return "blue";
  if (type === "tts" || type === "asr") return "orange";
  return "gray";
}

function optionsForEditor(
  type: string,
  configOptions: AdminApiMethodConfigOption[],
  selectedIds: string[],
  item?: AdminApiMethod | null,
): OptionView[] {
  const map = new Map<number, OptionView>();
  for (const option of configOptions) {
    if (isApiMethodSceneCompatible(type, option.scene)) {
      map.set(option.id, {
        id: option.id,
        name: option.name,
        provider: option.provider,
        model: option.model,
        scene: option.scene,
        status: option.status,
        enabled: option.enabled,
        hasEndpoint: option.hasEndpoint,
      });
    }
  }
  const addSummary = (summary: AdminApiMethod["apiConfig"]) => {
    if (!summary || map.has(summary.id)) return;
    const fromOptions = configOptions.find((option) => option.id === summary.id);
    map.set(summary.id, {
      id: summary.id,
      name: summary.name,
      provider: summary.provider,
      model: summary.model,
      scene: summary.scene,
      status: fromOptions?.status ?? summary.status,
      enabled: fromOptions?.enabled ?? summary.enabled,
      hasEndpoint: fromOptions?.hasEndpoint ?? summary.hasEndpoint,
    });
  };
  if (item) {
    item.routes.forEach((route) => addSummary(route.config));
    addSummary(item.apiConfig);
  }
  for (const selected of selectedIds) {
    const configId = Number(selected);
    if (!configId || map.has(configId)) continue;
    const option = configOptions.find((entry) => entry.id === configId);
    if (option) {
      map.set(option.id, {
        id: option.id,
        name: option.name,
        provider: option.provider,
        model: option.model,
        scene: option.scene,
        status: option.status,
        enabled: option.enabled,
        hasEndpoint: option.hasEndpoint,
      });
    } else if (item) {
      const route = item.routes.find((entry) => entry.configId === configId);
      addSummary(route?.config ?? null);
    }
  }
  return Array.from(map.values());
}

function optionIssue(type: string, option: OptionView | null): string {
  if (!option) return "配置不存在";
  if (!isApiMethodSceneCompatible(type, option.scene)) return "场景不匹配";
  if (option.status !== 1) return "已停用";
  if (!option.hasEndpoint) return "缺少接口地址";
  return "";
}

function optionLabel(type: string, option: OptionView): string {
  const status = option.status === 1 ? "" : "（已停用）";
  const endpoint = option.hasEndpoint ? "" : "（缺地址）";
  const scene = isApiMethodSceneCompatible(type, option.scene) ? "" : `（场景 ${option.scene} 不匹配）`;
  return `${vendorLabelForProvider(option.provider)} · ${option.name} · ${option.provider}${option.model ? `/${option.model}` : ""} · ${option.scene}${status}${endpoint}${scene}`;
}

function parseRoutesDraft(
  drafts: RouteDraft[],
): { ok: true; routes: AdminApiMethodRouteInput[] } | { ok: false; message: string } {
  const routes: AdminApiMethodRouteInput[] = [];
  const seen = new Set<number>();
  for (let index = 0; index < drafts.length; index += 1) {
    const route = drafts[index];
    const configId = Number(route.configId);
    if (!route.configId || !Number.isInteger(configId) || configId <= 0) {
      return { ok: false, message: `第 ${index + 1} 条路由请选择上游调用渠道` };
    }
    if (seen.has(configId)) {
      return { ok: false, message: "同一上游渠道不能重复添加到路由" };
    }
    seen.add(configId);
    const priority = Number(route.priority === "" ? "0" : route.priority);
    if (!Number.isInteger(priority) || Math.abs(priority) > 100000) {
      return { ok: false, message: `第 ${index + 1} 条路由优先级必须是整数` };
    }
    const weight = Number(route.weight === "" ? "100" : route.weight);
    if (!Number.isInteger(weight) || weight <= 0 || weight > 10000) {
      return { ok: false, message: `第 ${index + 1} 条路由权重必须是 1-10000 的整数` };
    }
    routes.push({ configId, priority, weight, enabled: route.enabled });
  }
  return { ok: true, routes };
}

function appendRouteDraft(routes: RouteDraft[], options: OptionView[]): RouteDraft[] {
  const used = new Set(routes.map((route) => route.configId));
  const next = options.find((option) => !used.has(String(option.id)));
  const maxPriority = routes.reduce(
    (max, route) => Math.max(max, Number(route.priority) || 0),
    -10,
  );
  return [
    ...routes,
    {
      configId: next ? String(next.id) : "",
      priority: String(maxPriority + 10),
      weight: "100",
      enabled: true,
    },
  ];
}

function RouteRowsEditor({
  type,
  options,
  routes,
  disabled,
  onUpdate,
  onRemove,
}: {
  type: string;
  options: OptionView[];
  routes: RouteDraft[];
  disabled: boolean;
  onUpdate: (index: number, patch: Partial<RouteDraft>) => void;
  onRemove: (index: number) => void;
}) {
  if (routes.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-[#d3dbe7] bg-[#fbfcfe] px-4 py-4 text-center text-[12px] text-[#7b8698]">
        暂无路由。点击下方「添加路由」选择上游厂商渠道；停用状态下可暂不绑定，启用前至少需要一条可用路由。
      </div>
    );
  }
  return (
    <div className="space-y-2.5">
      {routes.map((route, index) => {
        const selected = options.find((option) => String(option.id) === route.configId) ?? null;
        const issue = route.configId ? optionIssue(type, selected) : "";
        return (
          <div key={index} className="rounded-xl border border-[#e4e9f2] bg-[#fbfcfe] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-[#344054]">
                路由 {index + 1}
                {index === 0 ? " · 主渠道" : " · 备用渠道"}
              </span>
              <AdminButton
                size="sm"
                variant="danger"
                disabled={disabled}
                onClick={() => onRemove(index)}
              >
                移除
              </AdminButton>
            </div>
            <div className="mt-2.5 grid gap-2.5 sm:grid-cols-[minmax(0,1fr)_96px_96px_92px] sm:items-end">
              <AdminField label="上游厂商渠道" required className="min-w-0">
                <select
                  value={route.configId}
                  disabled={disabled}
                  onChange={(event) => onUpdate(index, { configId: event.target.value })}
                  className={`${inputClass} w-full min-w-0`}
                  aria-label={`路由 ${index + 1} 上游调用渠道`}
                >
                  <option value="">请选择上游渠道</option>
                  {options.map((option) => (
                    <option key={option.id} value={String(option.id)}>
                      {optionLabel(type, option)}
                    </option>
                  ))}
                </select>
              </AdminField>
              <AdminField label="优先级" className="min-w-0">
                <input
                  type="number"
                  value={route.priority}
                  disabled={disabled}
                  title="数值越小越优先"
                  onChange={(event) => onUpdate(index, { priority: event.target.value })}
                  className={`${inputClass} w-full min-w-0`}
                  aria-label={`路由 ${index + 1} 优先级`}
                />
              </AdminField>
              <AdminField label="权重" className="min-w-0">
                <input
                  type="number"
                  min={1}
                  value={route.weight}
                  disabled={disabled}
                  title="数值越大权重越高"
                  onChange={(event) => onUpdate(index, { weight: event.target.value })}
                  className={`${inputClass} w-full min-w-0`}
                  aria-label={`路由 ${index + 1} 权重`}
                />
              </AdminField>
              <label className="flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border border-[#d3dbe7] bg-white px-2.5 text-[12px] text-[#344054]">
                <input
                  type="checkbox"
                  checked={route.enabled}
                  disabled={disabled}
                  onChange={(event) => onUpdate(index, { enabled: event.target.checked })}
                  className="h-4 w-4 accent-[#2563eb]"
                  aria-label={`路由 ${index + 1} 启用`}
                />
                启用
              </label>
            </div>
            <div className="mt-2 text-[11.5px] leading-5">
              {selected ? (
                <span className={issue ? "text-[#b54708]" : "text-[#067647]"}>
                  {vendorLabelForProvider(selected.provider)} · {selected.name} · {selected.provider}
                  {selected.model ? ` / ${selected.model}` : ""} · 场景 {selected.scene}
                  {issue ? ` · ${issue}` : " · 可用"}
                </span>
              ) : (
                <span className="text-[#98a2b3]">
                  {route.configId ? "所选配置不存在，请重新选择" : "尚未选择上游配置"}
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function ApiMethodsSection() {
  const notify = useAdminToast();
  const canManage = useAdminCan("openapi:manage");
  const canCost = useAdminCan("trade:config");
  const canEditPricing = canManage || canCost;
  const [view, setView] = useState<"methods" | "channels">("methods");
  const [mappingOpen, setMappingOpen] = useState(false);
  const [mappingDraft, setMappingDraft] = useState<Record<string, string>>({});
  const [mappingSaving, setMappingSaving] = useState(false);
  const [busyId, setBusyId] = useState<number>(0);
  const [syncing, setSyncing] = useState(false);
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [highlightKey, setHighlightKey] = useState("");
  const scrolledRef = useRef("");

  const [routeEdit, setRouteEdit] = useState<{ itemId: number; routes: RouteDraft[] } | null>(null);
  const [routeBusy, setRouteBusy] = useState(false);

  const [logs, setLogs] = useState<LogsState | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createDraft, setCreateDraft] = useState<CreateDraft>(emptyCreateDraft);
  const [creating, setCreating] = useState(false);

  const { data, error, loading, reload, setData } = useAdminLoad(fetchAdminApiMethods, []);
  const {
    data: billingData,
    loading: billingLoading,
    error: billingError,
    reload: reloadBilling,
  } = useAdminLoad(adminBillingMatrix, []);
  const items = useMemo(() => data?.items ?? [], [data?.items]);
  const configOptions = data?.configOptions ?? [];
  const statsDays = data?.statsDays ?? 30;
  const routeEditItem = routeEdit ? items.find((item) => item.id === routeEdit.itemId) ?? null : null;
  const economicsByKey = useMemo(
    () => new Map((billingData?.methods ?? []).map((method) => [method.key, method])),
    [billingData?.methods],
  );
  const channelCostById = useMemo(
    () => new Map((billingData?.channels ?? []).map((channel) => [channel.id, channel])),
    [billingData?.channels],
  );
  const toolMappings = useMemo(() => billingData?.toolMappings ?? [], [billingData?.toolMappings]);
  const [pricingMethod, setPricingMethod] = useState<AdminBillingMethodEconomics | null>(null);
  const [costTargetId, setCostTargetId] = useState(0);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("view") === "channels") setView("channels");
    const configId = Number(params.get("configId") ?? 0);
    if (Number.isInteger(configId) && configId > 0) setCostTargetId(configId);
  }, []);

  useEffect(() => {
    const fromQuery = new URLSearchParams(window.location.search).get("method");
    if (fromQuery) setHighlightKey(fromQuery.trim());
  }, []);

  useEffect(() => {
    if (!highlightKey || scrolledRef.current === highlightKey || items.length === 0) return;
    const target = document.getElementById(`api-method-row-${highlightKey}`);
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      scrolledRef.current = highlightKey;
    }
  }, [highlightKey, items]);

  function patchItem(next: AdminApiMethod) {
    setData((current) =>
      current
        ? { ...current, items: current.items.map((item) => (item.id === next.id ? next : item)) }
        : current,
    );
  }

  function updateDraft(item: AdminApiMethod, patch: Partial<Draft>) {
    setDrafts((current) => ({
      ...current,
      [item.id]: { ...(current[item.id] ?? draftOf(item)), ...patch },
    }));
  }

  function clearDraft(id: number) {
    setDrafts((current) => {
      const copy = { ...current };
      delete copy[id];
      return copy;
    });
  }

  async function toggle(item: AdminApiMethod, enabled: boolean) {
    if (busyId || !canManage) return;
    setBusyId(item.id);
    try {
      const next = await updateAdminApiMethod(item.id, { enabled });
      patchItem(next);
      notify(enabled ? "已启用" : "已停用", "success");
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setBusyId(0);
    }
  }

  async function save(item: AdminApiMethod) {
    if (busyId || !canManage) return;
    const draft = drafts[item.id] ?? draftOf(item);
    const qps = Number(draft.qps);
    if (!Number.isInteger(qps) || qps < 0) {
      notify("QPS 必须是非负整数（0 表示不限）", "error");
      return;
    }
    setBusyId(item.id);
    try {
      const next = await updateAdminApiMethod(item.id, { qps });
      patchItem(next);
      clearDraft(item.id);
      notify("接口方法已保存", "success");
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setBusyId(0);
    }
  }

  async function handleDelete(item: AdminApiMethod) {
    if (busyId || !canManage) return;
    if (!window.confirm(`确定删除自定义接口方法「${item.name}」(${item.key})？删除后开放 API 将无法再调用该方法。`)) {
      return;
    }
    setBusyId(item.id);
    try {
      await deleteAdminApiMethod(item.id);
      setData((current) =>
        current
          ? { ...current, items: current.items.filter((entry) => entry.id !== item.id) }
          : current,
      );
      notify("自定义接口方法已删除", "success");
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setBusyId(0);
    }
  }

  function openRouteEdit(item: AdminApiMethod) {
    if (!canManage) return;
    setRouteEdit({ itemId: item.id, routes: routeDraftsOf(item) });
  }

  function updateRouteRow(index: number, patch: Partial<RouteDraft>) {
    setRouteEdit((current) => {
      if (!current) return current;
      return {
        ...current,
        routes: current.routes.map((route, idx) => (idx === index ? { ...route, ...patch } : route)),
      };
    });
  }

  function removeRouteRow(index: number) {
    setRouteEdit((current) => {
      if (!current) return current;
      return { ...current, routes: current.routes.filter((_, idx) => idx !== index) };
    });
  }

  function addRouteRow() {
    if (!routeEditItem) return;
    const selectedIds = routeEdit?.routes.map((route) => route.configId) ?? [];
    const options = optionsForEditor(routeEditItem.type, configOptions, selectedIds, routeEditItem);
    setRouteEdit((current) => {
      if (!current) return current;
      return { ...current, routes: appendRouteDraft(current.routes, options) };
    });
  }

  async function saveRoutes() {
    if (!routeEdit || !routeEditItem || routeBusy || !canManage) return;
    const parsed = parseRoutesDraft(routeEdit.routes);
    if (!parsed.ok) {
      notify(parsed.message, "error");
      return;
    }
    if (routeEditItem.enabled) {
      const enabledRoutes = parsed.routes.filter((route) => route.enabled !== false);
      if (enabledRoutes.length === 0) {
        notify("当前方法处于启用状态，请至少保留一条启用的路由", "error");
        return;
      }
      const options = optionsForEditor(
        routeEditItem.type,
        configOptions,
        parsed.routes.map((route) => String(route.configId)),
        routeEditItem,
      );
      for (const route of enabledRoutes) {
        const option = options.find((entry) => entry.id === route.configId) ?? null;
        const issue = optionIssue(routeEditItem.type, option);
        if (issue) {
          notify(
            `启用中的方法不能使用不可用路由「${option?.name ?? `#${route.configId}`}」：${issue}`,
            "error",
          );
          return;
        }
      }
    }
    setRouteBusy(true);
    try {
      const next = await updateAdminApiMethod(routeEditItem.id, { routes: parsed.routes });
      patchItem(next);
      setRouteEdit(null);
      notify("路由链路已保存", "success");
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setRouteBusy(false);
    }
  }

  async function loadLogs(item: AdminApiMethod, configId: number | null) {
    setLogs({ item, configId, items: [], total: 0, loading: true, error: "" });
    try {
      const page = await adminOpenApiLogs({
        method_key: item.key,
        api_config_id: configId ?? undefined,
        days: 30,
        page: 1,
        limit: 50,
      });
      setLogs({ item, configId, items: page.items, total: page.total, loading: false, error: "" });
    } catch (cause) {
      setLogs({
        item,
        configId,
        items: [],
        total: 0,
        loading: false,
        error: errorMessage(cause),
      });
    }
  }

  function openCreate() {
    if (!canManage) return;
    setCreateDraft(emptyCreateDraft());
    setCreateOpen(true);
  }

  function updateCreate(patch: Partial<CreateDraft>) {
    setCreateDraft((current) => ({ ...current, ...patch }));
  }

  function changeCreateType(type: ApiMethodType) {
    setCreateDraft((current) => ({
      ...current,
      type,
      capability: apiMethodCapabilityFor(type),
      billingMode: isApiMethodBillingModeAllowed(current.billingMode, type)
        ? current.billingMode
        : "per_call",
      unit: isApiMethodBillingModeAllowed(current.billingMode, type)
        ? current.unit
        : apiMethodBillingOption("per_call").unit,
      routes: [],
    }));
  }

  function createOptions(): OptionView[] {
    return optionsForEditor(
      createDraft.type,
      configOptions,
      createDraft.routes.map((route) => route.configId),
      null,
    );
  }

  async function submitCreate() {
    if (creating || !canManage) return;
    const key = createDraft.key.trim().toLowerCase();
    if (!METHOD_KEY_PATTERN.test(key)) {
      notify("方法标识需以小写字母开头，由小写字母、数字、下划线组成，长度 3-64", "error");
      return;
    }
    const name = createDraft.name.trim();
    if (!name) {
      notify("请填写接口方法名称", "error");
      return;
    }
    const point = Number(createDraft.point === "" ? "0" : createDraft.point);
    if (!Number.isInteger(point) || point < 0) {
      notify("点数必须是非负整数", "error");
      return;
    }
    const qps = Number(createDraft.qps === "" ? "0" : createDraft.qps);
    if (!Number.isInteger(qps) || qps < 0) {
      notify("QPS 必须是非负整数（0 表示不限）", "error");
      return;
    }
    const unit = createDraft.unit.trim() || apiMethodBillingOption(createDraft.billingMode).unit;
    if (!isApiMethodBillingModeAllowed(createDraft.billingMode, createDraft.type)) {
      notify("同步方法不支持按秒计费，请选择其他计费方式", "error");
      return;
    }
    const parsedRoutes = parseRoutesDraft(createDraft.routes);
    if (!parsedRoutes.ok) {
      notify(parsedRoutes.message, "error");
      return;
    }
    if (createDraft.enabled) {
      const enabledRoutes = parsedRoutes.routes.filter((route) => route.enabled !== false);
      if (enabledRoutes.length === 0) {
        notify("启用方法前请先配置至少一条启用的路由", "error");
        return;
      }
      const options = createOptions();
      for (const route of enabledRoutes) {
        const option = options.find((entry) => entry.id === route.configId) ?? null;
        const issue = optionIssue(createDraft.type, option);
        if (issue) {
          notify(
            `启用中的方法不能使用不可用路由「${option?.name ?? `#${route.configId}`}」：${issue}`,
            "error",
          );
          return;
        }
      }
    }
    let requestSchema: Record<string, unknown> | undefined;
    if (createDraft.requestSchema.trim()) {
      try {
        const parsed = JSON.parse(createDraft.requestSchema) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          notify("入参结构必须是 JSON 对象", "error");
          return;
        }
        requestSchema = parsed as Record<string, unknown>;
      } catch {
        notify("入参结构不是合法的 JSON", "error");
        return;
      }
    }
    setCreating(true);
    try {
      const created = await createAdminApiMethod({
        key,
        name,
        type: createDraft.type,
        category: createDraft.category.trim() || undefined,
        description: createDraft.description.trim() || undefined,
        capability: createDraft.capability.trim() || undefined,
        billingMode: createDraft.billingMode,
        point,
        unit,
        qps,
        enabled: createDraft.enabled,
        content: createDraft.content.trim() || undefined,
        requestSchema,
        routes: parsedRoutes.routes,
      });
      setData((current) =>
        current ? { ...current, items: [...current.items, created] } : current,
      );
      setCreateOpen(false);
      notify("自定义接口方法已创建", "success");
      await reload();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setCreating(false);
    }
  }

  async function syncCatalog() {
    if (syncing || !canManage) return;
    const confirmed = window.confirm(
      "同步目录会补齐代码目录中新增的方法，并刷新名称、说明、入参与返回结构；不会覆盖后台改过的点数、计费方式、单位、QPS、路由配置与启停状态，也不会影响自定义方法。继续同步？",
    );
    if (!confirmed) return;
    setSyncing(true);
    try {
      const result = await syncAdminApiMethods();
      notify(
        `目录已同步：新增 ${result.created} 个，更新元数据 ${result.updated} 个，目录共 ${result.total} 个`,
        "success",
      );
      setDrafts({});
      await reload();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setSyncing(false);
    }
  }

  function openMappingConfig() {
    const draft: Record<string, string> = {};
    for (const mapping of toolMappings) {
      draft[mapping.key] = mapping.targetMethodKey === mapping.key ? "" : mapping.targetMethodKey;
    }
    setMappingDraft(draft);
    setMappingOpen(true);
  }

  function resetMappingDefaults() {
    const draft: Record<string, string> = {};
    for (const mapping of toolMappings) {
      draft[mapping.key] = mapping.defaultMethodKey === mapping.key ? "" : mapping.defaultMethodKey;
    }
    setMappingDraft(draft);
  }

  async function saveMappingConfig() {
    if (mappingSaving || !canCost) return;
    const mappings: Record<string, string | null> = {};
    for (const mapping of toolMappings) {
      const value = mappingDraft[mapping.key] ?? "";
      mappings[mapping.key] = value ? value : null;
    }
    setMappingSaving(true);
    try {
      await adminSaveFrontToolMappings({ mappings });
      notify("前台工具复用关系已保存，页面展示与后续扣点即时生效", "success");
      setMappingOpen(false);
      await reloadBilling();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setMappingSaving(false);
    }
  }

  return (
    <div className="grid gap-4">
      <AdminTabs
        tabs={[
          { key: "methods", label: "计费项" },
          { key: "channels", label: "渠道成本" },
        ]}
        value={view}
        onChange={setView}
      />
    {view === "methods" ? (
    <AdminPanel
      title="计费项（扣点与使用范围）"
      description="计费项负责用户扣点、动态倍率、QPS、启停与主备路由。渠道成本在「渠道成本」视图维护；这里展示关联状态与成本摘要。前台工具使用哪个计费项在「前台工具复用配置」中调整。"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <AdminButton size="sm" variant="ghost" onClick={() => void reload()}>
            刷新
          </AdminButton>
          <AdminButton
            size="sm"
            variant="ghost"
            disabled={!canEditPricing || !billingData}
            onClick={openMappingConfig}
          >
            前台工具复用配置
          </AdminButton>
          <AdminButton
            size="sm"
            variant="primary"
            disabled={!canManage || syncing}
            onClick={() => void syncCatalog()}
          >
            {syncing ? "同步中…" : "同步目录"}
          </AdminButton>
          <AdminButton
            size="sm"
            variant="ghost"
            disabled={!canManage}
            onClick={openCreate}
          >
            新建自定义方法
          </AdminButton>
        </div>
      }
    >
      {error ? (
        <div className="mb-3 rounded-lg bg-[#fef3f2] px-3 py-2 text-[12px] text-[#d92d20]">{error}</div>
      ) : null}

      {loading && !data ? (
        <AdminEmpty>加载中…</AdminEmpty>
      ) : items.length === 0 ? (
        <AdminEmpty>暂无接口方法，请点击右上角「同步目录」从代码目录补齐，或新建自定义方法</AdminEmpty>
      ) : (
        <AdminTable minWidth={1620}>
          <thead>
            <tr>
              <Th className="w-[260px]">计费项 / 使用面</Th>
              <Th className="w-[110px]">类型</Th>
              <Th className="w-[150px]">厂商</Th>
              <Th className="w-[430px]">关联渠道与观测（{statsDays} 天）</Th>
              <Th className="w-[360px]">扣点 / 成本 / 利润</Th>
              <Th className="w-[90px]">QPS</Th>
              <Th className="w-[90px]">状态</Th>
              <Th className="w-[130px]">更新时间</Th>
              <Th className="w-[110px]">操作</Th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const draft = drafts[item.id] ?? draftOf(item);
              const disabled = !canManage || busyId === item.id;
              const dirty = isDirty(item, draft);
              const syncMethod = isSyncApiMethodType(item.type);
              const availabilityTone = !item.availability.ok
                ? "text-[#d92d20]"
                : item.availability.mode === "legacy"
                  ? "text-[#b54708]"
                  : "text-[#067647]";
              const stats = item.stats;
              const economics = economicsByKey.get(item.key);
              const highlighted = item.key === highlightKey;
              const primaryRouteId =
                item.routes.find((route) => route.enabled)?.id ?? item.routes[0]?.id ?? 0;
              return (
                <tr
                  key={item.id}
                  id={`api-method-row-${item.key}`}
                  className={highlighted ? "bg-[#eff6ff]" : undefined}
                >
                  <Td>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-[#0f172a]">{item.name}</span>
                      {item.syncSource === "custom" ? (
                        <AdminBadge tone="orange">自定义</AdminBadge>
                      ) : null}
                      {highlighted ? <AdminBadge tone="blue">当前定位</AdminBadge> : null}
                    </div>
                    <div className="font-mono text-[12px] text-[#101828]">{item.key}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      <AdminBadge tone="blue">开放 API</AdminBadge>
                      {economics && economics.frontTools.length > 0 ? (
                        <AdminBadge tone="green">前台工具共用</AdminBadge>
                      ) : null}
                    </div>
                    {economics && economics.frontTools.length > 0 ? (
                      <div className="mt-1 max-w-[260px] text-[11px] leading-4 text-[#667085]">
                        前台复用：
                        {economics.frontTools
                          .slice(0, 4)
                          .map((tool) => tool.label)
                          .join("、")}
                        {economics.frontTools.length > 4
                          ? ` 等 ${economics.frontTools.length} 项`
                          : ""}
                      </div>
                    ) : null}
                    <div className="mt-0.5 max-w-[260px] text-[12px] leading-5 text-[#7b8698]">
                      {item.description || "-"}
                    </div>
                  </Td>
                  <Td>
                    <div className="flex flex-wrap items-center gap-1">
                      <AdminBadge tone={methodTypeTone(item.type)}>
                        {methodTypeLabel(item.type)}
                      </AdminBadge>
                      <AdminBadge tone="gray">{syncMethod ? "同步" : "异步任务"}</AdminBadge>
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-[#7b8698]">
                      {item.capability || "-"}
                    </div>
                    <div className="mt-1 text-[11px] text-[#b9c4d4]">
                      {item.syncSource === "custom" ? "custom" : "catalog"}
                    </div>
                  </Td>
                  <Td>
                    <div className="flex flex-wrap items-center gap-1">
                      <AdminBadge tone={item.vendorLabels.length ? "blue" : "gray"}>
                        {item.vendorLabel}
                      </AdminBadge>
                    </div>
                    {item.vendorLabels.length > 1 ? (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {item.vendorLabels.slice(1).map((vendor) => (
                          <span
                            key={vendor}
                            className="rounded bg-[#f2f4f7] px-1.5 py-0.5 text-[10.5px] text-[#667085]"
                          >
                            {vendor}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    <div className="mt-1 font-mono text-[10.5px] text-[#98a2b3]">
                      {item.provider || "—"}
                    </div>
                  </Td>
                  <Td>
                    {item.routes.length > 0 ? (
                      <ol className="space-y-1.5">
                        {item.routes.map((route) => {
                          const routeTone = !route.available
                            ? "border-[#fecdca] bg-[#fffbfa]"
                            : route.enabled
                              ? "border-[#d1fadf] bg-[#f6fef9]"
                              : "border-[#e4e9f2] bg-[#f8fafc]";
                          const channelCost = channelCostById.get(route.configId);
                          return (
                            <li
                              key={route.id}
                              className={`rounded-lg border px-2.5 py-1.5 ${routeTone}`}
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="rounded bg-white px-1.5 py-0.5 text-[10.5px] font-semibold text-[#344054]">
                                  {route.id === primaryRouteId ? "主渠道" : "备用渠道"}
                                </span>
                                <span className="text-[12px] font-medium text-[#101828]">
                                  {route.config
                                    ? `${vendorLabelForProvider(route.config.provider)} · ${route.config.name}`
                                    : `配置 #${route.configId}`}
                                </span>
                                <span className="text-[11px] text-[#667085]">
                                  {route.config
                                    ? `${route.config.provider}${route.config.model ? ` / ${route.config.model}` : ""}`
                                    : "配置缺失"}
                                </span>
                                <span className="text-[10.5px] text-[#98a2b3]">
                                  P{route.priority} · W{route.weight}
                                </span>
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[10.5px] ${
                                    route.enabled
                                      ? "bg-[#ecfdf3] text-[#067647]"
                                      : "bg-[#f2f4f7] text-[#667085]"
                                  }`}
                                >
                                  {route.enabled ? "启用" : "停用"}
                                </span>
                                <button
                                  type="button"
                                  className="ml-auto text-[11px] text-[#2563eb] hover:underline disabled:cursor-not-allowed disabled:text-[#98a2b3] disabled:no-underline"
                                  disabled={!canCost || !channelCost}
                                  onClick={() => setView("channels")}
                                >
                                  查看渠道成本
                                </button>
                                <button
                                  type="button"
                                  className="text-[11px] text-[#2563eb] hover:underline"
                                  onClick={() => void loadLogs(item, route.configId)}
                                >
                                  日志
                                </button>
                              </div>
                              {channelCost ? (
                                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                                  <span className="text-[#667085]">渠道成本</span>
                                  <AdminBadge tone={channelCost.configured ? "green" : "gray"}>
                                    {channelCost.configured ? channelCost.summary : "待配置"}
                                  </AdminBadge>
                                  {channelCost.configured ? (
                                    <span className="text-[#98a2b3]">
                                      参考 {channelCost.referenceLabel}：
                                      {formatCostCents(
                                        channelCost.referenceCostCents,
                                        channelCost.configured,
                                      )}
                                    </span>
                                  ) : null}
                                </div>
                              ) : null}
                              {!route.available && route.message ? (
                                <div className="mt-1 text-[11px] leading-4 text-[#d92d20]">
                                  {route.message}
                                </div>
                              ) : null}
                            </li>
                          );
                        })}
                      </ol>
                    ) : item.apiConfig ? (
                      <div className="rounded-lg border border-[#e4e9f2] bg-[#f8fafc] px-2.5 py-1.5 text-[12px]">
                        <div className="font-medium text-[#101828]">
                          {vendorLabelForProvider(item.apiConfig.provider)} · {item.apiConfig.name}
                        </div>
                        <div className="text-[11px] text-[#667085]">
                          {item.apiConfig.provider}
                          {item.apiConfig.model ? ` / ${item.apiConfig.model}` : ""} · 旧版单绑定（未写入路由）
                        </div>
                      </div>
                    ) : (
                      <div className="text-[12px] text-[#98a2b3]">尚未绑定上游厂商渠道</div>
                    )}
                    <div className={`mt-1.5 text-[11px] leading-4 ${availabilityTone}`}>
                      {item.availability.message}
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 rounded-lg bg-[#f8fafc] px-2.5 py-2 text-[11px] text-[#667085] sm:grid-cols-3">
                      <span>
                        调用 <strong>{stats?.requests ?? 0}</strong> 次
                      </span>
                      <span>
                        成功率{" "}
                        <strong>
                          {stats?.successRate !== null && stats?.successRate !== undefined
                            ? `${stats.successRate}%`
                            : "-"}
                        </strong>
                      </span>
                      <span>
                        平均 <strong>{stats?.avgLatencyMs != null ? `${stats.avgLatencyMs} ms` : "-"}</strong>
                      </span>
                      <span>
                        任务 <strong>{stats?.taskCount ?? 0}</strong>
                      </span>
                      <span>
                        耗时点数 <strong>{stats?.pointsConsumed ?? 0}</strong>
                      </span>
                      <span>
                        上游成本 <strong>{(stats?.upstreamCost ?? 0).toFixed(2)}</strong>
                      </span>
                    </div>
                  </Td>
                  <Td>
                    {economics ? (
                      <div className="grid max-w-[340px] gap-1.5">
                        <div className="text-[12px] leading-4 text-[#344054]">
                          {economics.pricingSummary}
                        </div>
                        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] leading-4 text-[#7b8698]">
                          <span>售价档位：{economics.priceTierSummary}</span>
                          <span>动态倍率：{economics.dynamicSummary}</span>
                        </div>
                        <div className="grid gap-0.5 rounded-lg bg-[#f8fafc] px-2.5 py-2 text-[11.5px] text-[#475467]">
                          <div>
                            参考售价 <strong>{formatMoneyCents(economics.revenueCents)}</strong> · 参考成本{" "}
                            <strong>
                              {economics.costConfigured
                                ? formatCostCents(economics.costCents, true)
                                : "待配置"}
                            </strong>
                          </div>
                          <div>
                            参考利润{" "}
                            <strong
                              className={
                                economics.costConfigured && economics.profitCents < 0
                                  ? "text-[#b42318]"
                                  : "text-[#101828]"
                              }
                            >
                              {economics.costConfigured ? formatMoneyCents(economics.profitCents) : "—"}
                            </strong>{" "}
                            · 毛利率{" "}
                            <strong
                              className={
                                economics.marginBp !== null && economics.marginBp < 0
                                  ? "text-[#b42318]"
                                  : "text-[#101828]"
                              }
                            >
                              {economics.marginBp === null ? "待配置" : marginLabel(economics.marginBp)}
                            </strong>
                          </div>
                          <span className="text-[10.5px] text-[#98a2b3]">
                            按 {economics.referenceLabel} 估算，不含峰时与缓存折扣
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <AdminButton
                            size="sm"
                            variant="ghost"
                            disabled={!canEditPricing}
                            onClick={() => setPricingMethod(economics)}
                          >
                            编辑计费项扣点
                          </AdminButton>
                          {syncMethod ? (
                            <span className="text-[10.5px] text-[#98a2b3]">
                              同步方法：成功退差、失败退点
                            </span>
                          ) : null}
                        </div>
                      </div>
                    ) : (
                      <div className="grid gap-1 text-[12px] text-[#667085]">
                        <span>
                          {apiMethodBillingOption(item.billingMode).label} · {item.point} 点 / {item.unit}
                        </span>
                        <span className="text-[11px] text-[#98a2b3]">
                          {billingLoading ? "定价与利润加载中…" : billingError || "定价数据暂不可用"}
                        </span>
                      </div>
                    )}
                  </Td>
                  <Td>
                    <input
                      type="number"
                      min={0}
                      value={draft.qps}
                      disabled={disabled}
                      onChange={(event) => updateDraft(item, { qps: event.target.value })}
                      className="h-8 w-16 rounded-md border border-[#d3dbe7] px-2 text-[12px] outline-none focus:border-[#2563eb]"
                      aria-label={`${item.name} QPS`}
                    />
                    <div className="mt-1 text-[11px] text-[#b9c4d4]">0 不限 · 共享限流</div>
                  </Td>
                  <Td>
                    <label
                      className={`inline-flex items-center gap-2 text-[12px] text-[#475467] ${
                        disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"
                      }`}
                      title="启停时会校验路由中的上游配置是否可用"
                    >
                      <input
                        type="checkbox"
                        checked={item.enabled}
                        disabled={disabled}
                        onChange={(event) => void toggle(item, event.target.checked)}
                        className="h-4 w-4 accent-[#2563eb]"
                        aria-label={`${item.name} 启停`}
                      />
                      {item.enabled ? "启用" : "停用"}
                    </label>
                    <div className="mt-1 text-[11px] text-[#b9c4d4]">排序 {item.sort}</div>
                  </Td>
                  <Td>
                    <span className="text-[12px] text-[#7b8698]">{formatTime(item.updateTime)}</span>
                  </Td>
                  <Td>
                    <div className="flex flex-col gap-1.5">
                      <AdminButton
                        size="sm"
                        variant="primary"
                        disabled={disabled || !dirty}
                        onClick={() => void save(item)}
                      >
                        {busyId === item.id ? "保存中…" : "保存"}
                      </AdminButton>
                      <AdminButton
                        size="sm"
                        variant="ghost"
                        disabled={!canManage || busyId === item.id}
                        onClick={() => openRouteEdit(item)}
                      >
                        编辑路由
                      </AdminButton>
                      <AdminButton
                        size="sm"
                        variant="ghost"
                        disabled={busyId === item.id}
                        onClick={() => void loadLogs(item, null)}
                      >
                        调用日志
                      </AdminButton>
                      {item.syncSource === "custom" ? (
                        <AdminButton
                          size="sm"
                          variant="danger"
                          disabled={disabled}
                          onClick={() => void handleDelete(item)}
                        >
                          删除
                        </AdminButton>
                      ) : null}
                    </div>
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </AdminTable>
      )}

      <p className="mt-3 text-[12px] leading-5 text-[#7b8698]">
        说明：计费项维护扣点、动态规则、QPS、路由与启停；渠道成本只在「渠道成本」视图编辑。一个渠道可被多个计费项引用，修改渠道成本会影响该渠道所有后续调用的成本核算与利润预估，不回溯历史记录。前台工具映射在「前台工具复用配置」中统一调整。路由按优先级从小到大依次尝试，主渠道遇到可重试错误时自动切换到下一条启用的可用路由，认证与配置错误不切换；全部失败后按原规则退点。
      </p>

      <AdminModal
        open={Boolean(routeEdit && routeEditItem)}
        eyebrow="上游链路"
        title={`编辑路由 · ${routeEditItem?.name ?? ""}`}
        description="按优先级从小到大依次尝试（数值越小越优先）；启用中的方法至少需要一条启用的可用路由。主渠道出现可重试错误时自动切换到下一条启用路由。"
        onClose={() => {
          if (!routeBusy) setRouteEdit(null);
        }}
        width="760px"
        footer={
          <>
            <AdminButton
              variant="ghost"
              disabled={routeBusy}
              onClick={() => setRouteEdit(null)}
            >
              取消
            </AdminButton>
            <AdminButton
              variant="primary"
              disabled={routeBusy || !canManage}
              onClick={() => void saveRoutes()}
            >
              {routeBusy ? "保存中…" : "保存路由"}
            </AdminButton>
          </>
        }
      >
        {routeEdit && routeEditItem ? (
          <>
            <div className="mb-3 rounded-lg bg-[#f8fafc] px-3 py-2 text-[12px] leading-5 text-[#667085]">
              方法：<span className="font-medium text-[#101828]">{routeEditItem.name}</span>{" "}
              <span className="font-mono">{routeEditItem.key}</span> · 类型{" "}
              {methodTypeLabel(routeEditItem.type)} ·{" "}
              {routeEditItem.enabled ? "当前启用" : "当前停用"}
              {routeEditItem.routes.length === 0 && routeEditItem.apiConfigId
                ? " · 当前为旧版单绑定，保存后会写入路由表"
                : ""}
            </div>
            <RouteRowsEditor
              type={routeEditItem.type}
              options={optionsForEditor(
                routeEditItem.type,
                configOptions,
                routeEdit.routes.map((route) => route.configId),
                routeEditItem,
              )}
              routes={routeEdit.routes}
              disabled={routeBusy}
              onUpdate={updateRouteRow}
              onRemove={removeRouteRow}
            />
            <div className="mt-3">
              <AdminButton
                size="sm"
                variant="ghost"
                disabled={routeBusy}
                onClick={addRouteRow}
              >
                + 添加路由
              </AdminButton>
            </div>
          </>
        ) : null}
      </AdminModal>

      <AdminModal
        open={Boolean(logs)}
        eyebrow="调用日志"
        title={`调用日志 · ${logs?.item.name ?? ""}`}
        description="展示近 30 天开放 API 请求日志（最多 50 条），可按实际命中的上游厂商渠道筛选；渠道列显示厂商与渠道配置名称，日志按真实命中的渠道归因。"
        onClose={() => setLogs(null)}
        width="920px"
        footer={
          <AdminButton variant="ghost" onClick={() => setLogs(null)}>
            关闭
          </AdminButton>
        }
      >
        {logs ? (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void loadLogs(logs.item, null)}
                className={`rounded-full px-2.5 py-1 text-[11.5px] transition ${
                  logs.configId === null
                    ? "bg-[#2563eb] text-white"
                    : "bg-[#f2f4f7] text-[#475467] hover:bg-[#e4e7ec]"
                }`}
              >
                全部渠道
              </button>
              {logs.item.routes.map((route) => (
                <button
                  key={route.id}
                  type="button"
                  onClick={() => void loadLogs(logs.item, route.configId)}
                  className={`rounded-full px-2.5 py-1 text-[11.5px] transition ${
                    logs.configId === route.configId
                      ? "bg-[#2563eb] text-white"
                      : "bg-[#f2f4f7] text-[#475467] hover:bg-[#e4e7ec]"
                  }`}
                >
                  {route.config
                    ? `${vendorLabelForProvider(route.config.provider)} · ${route.config.name}`
                    : `配置 #${route.configId}`}
                </button>
              ))}
              {logs.item.routes.length === 0 && logs.item.apiConfig ? (
                <button
                  type="button"
                  onClick={() => void loadLogs(logs.item, logs.item.apiConfig?.id ?? null)}
                  className={`rounded-full px-2.5 py-1 text-[11.5px] transition ${
                    logs.configId === logs.item.apiConfig.id
                      ? "bg-[#2563eb] text-white"
                      : "bg-[#f2f4f7] text-[#475467] hover:bg-[#e4e7ec]"
                  }`}
                >
                  {vendorLabelForProvider(logs.item.apiConfig.provider)} · {logs.item.apiConfig.name}
                </button>
              ) : null}
              <span className="ml-auto text-[11.5px] text-[#98a2b3]">
                共 {logs.total} 条
              </span>
            </div>
            {logs.loading ? (
              <AdminEmpty>加载中…</AdminEmpty>
            ) : logs.error ? (
              <div className="rounded-lg bg-[#fef3f2] px-3 py-2 text-[12px] text-[#d92d20]">
                {logs.error}
              </div>
            ) : logs.items.length === 0 ? (
              <AdminEmpty>近 30 天暂无调用日志</AdminEmpty>
            ) : (
              <AdminTable minWidth={760}>
                <thead>
                  <tr>
                    <Th>时间</Th>
                    <Th>方法</Th>
                    <Th>路径</Th>
                    <Th>状态码</Th>
                    <Th>耗时</Th>
                    <Th>渠道</Th>
                    <Th>说明</Th>
                  </tr>
                </thead>
                <tbody>
                  {logs.items.map((log) => (
                    <tr key={log.id}>
                      <Td>
                        <span className="whitespace-nowrap text-[12px] text-[#475467]">
                          {formatTime(log.createTime)}
                        </span>
                      </Td>
                      <Td>
                        <span className="font-mono text-[11.5px] text-[#344054]">
                          {log.methodKey || log.method}
                        </span>
                      </Td>
                      <Td>
                        <span className="font-mono text-[11.5px] text-[#667085]">{log.path}</span>
                      </Td>
                      <Td>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[11.5px] font-medium ${
                            log.statusCode >= 200 && log.statusCode < 400
                              ? "bg-[#ecfdf3] text-[#067647]"
                              : "bg-[#fef3f2] text-[#b42318]"
                          }`}
                        >
                          {log.statusCode}
                        </span>
                      </Td>
                      <Td>
                        <span className="text-[12px] text-[#475467]">{log.latencyMs} ms</span>
                      </Td>
                      <Td>
                        {log.apiConfigId ? (
                          <div className="min-w-0">
                            <div className="text-[12px] font-medium text-[#344054]">
                              {log.apiVendor || vendorLabelForProvider(log.apiConfigProvider || "")}
                              {log.apiConfigName ? ` · ${log.apiConfigName}` : ` · #${log.apiConfigId}`}
                            </div>
                            <div className="font-mono text-[10.5px] text-[#98a2b3]">
                              {log.apiConfigProvider || `#${log.apiConfigId}`}
                            </div>
                          </div>
                        ) : (
                          <span className="text-[12px] text-[#98a2b3]">-</span>
                        )}
                      </Td>
                      <Td>
                        <span className="block max-w-[220px] truncate text-[12px] text-[#667085]" title={log.message}>
                          {log.message || "-"}
                        </span>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </AdminTable>
            )}
          </>
        ) : null}
      </AdminModal>

      <AdminModal
        open={createOpen}
        eyebrow="自定义接口方法"
        title="新建自定义方法"
        description="基于已配置的上游渠道创建开放 API 方法。同步类型（文本/语音/链接解析/视觉理解/音频转写）直接同步返回 result，图片/视频类型进入异步任务队列。"
        onClose={() => {
          if (!creating) setCreateOpen(false);
        }}
        width="820px"
        footer={
          <>
            <AdminButton
              variant="ghost"
              disabled={creating}
              onClick={() => setCreateOpen(false)}
            >
              取消
            </AdminButton>
            <AdminButton
              variant="primary"
              disabled={creating || !canManage}
              onClick={() => void submitCreate()}
            >
              {creating ? "创建中…" : "创建自定义方法"}
            </AdminButton>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <AdminField label="方法标识 key" required hint="小写字母开头，可含小写字母、数字、下划线，3-64 位">
            <input
              type="text"
              value={createDraft.key}
              disabled={creating}
              placeholder="例如 copy_rewrite"
              onChange={(event) => updateCreate({ key: event.target.value })}
              className={`${inputClass} font-mono`}
            />
          </AdminField>
          <AdminField label="方法名称" required>
            <input
              type="text"
              value={createDraft.name}
              disabled={creating}
              placeholder="例如 文案改写"
              onChange={(event) => updateCreate({ name: event.target.value })}
              className={inputClass}
            />
          </AdminField>
          <AdminField label="方法类型" required hint="决定可绑定上游配置的场景与同步/异步执行方式">
            <select
              value={createDraft.type}
              disabled={creating}
              onChange={(event) => changeCreateType(event.target.value as ApiMethodType)}
              className={inputClass}
            >
              {API_METHOD_TYPES.map((type) => (
                <option key={type} value={type}>
                  {API_METHOD_TYPE_LABELS[type]}（{type}）
                </option>
              ))}
            </select>
          </AdminField>
          <AdminField label="能力标识 capability" hint="默认按类型自动生成">
            <input
              type="text"
              value={createDraft.capability}
              disabled={creating}
              onChange={(event) => updateCreate({ capability: event.target.value })}
              className={`${inputClass} font-mono`}
            />
          </AdminField>
          <AdminField label="分类 category">
            <input
              type="text"
              value={createDraft.category}
              disabled={creating}
              placeholder={createDraft.type}
              onChange={(event) => updateCreate({ category: event.target.value })}
              className={inputClass}
            />
          </AdminField>
          <div className="grid grid-cols-2 gap-3">
            <AdminField label="计费方式">
              <select
                value={createDraft.billingMode}
                disabled={creating}
                onChange={(event) => {
                  const billingMode = event.target.value as ApiMethodBillingMode;
                  updateCreate({
                    billingMode,
                    unit: apiMethodBillingOption(billingMode).unit,
                  });
                }}
                className={inputClass}
              >
                {API_METHOD_BILLING_MODE_OPTIONS.map((mode) => (
                  <option
                    key={mode.value}
                    value={mode.value}
                    disabled={!isApiMethodBillingModeAllowed(mode.value, createDraft.type)}
                  >
                    {mode.label}
                  </option>
                ))}
              </select>
            </AdminField>
            <AdminField label="扣点">
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={0}
                  value={createDraft.point}
                  disabled={creating}
                  placeholder="0"
                  onChange={(event) => updateCreate({ point: event.target.value })}
                  className={inputClass}
                />
                <span className="text-[12px] text-[#7b8698]">点 /</span>
                <input
                  type="text"
                  value={createDraft.unit}
                  disabled={creating}
                  onChange={(event) => updateCreate({ unit: event.target.value })}
                  className={`${inputClass} w-16 px-2`}
                  aria-label="计费单位"
                />
              </div>
            </AdminField>
          </div>
          <AdminField label="QPS 上限" hint="0 表示不限；使用数据库共享滑动窗口">
            <input
              type="number"
              min={0}
              value={createDraft.qps}
              disabled={creating}
              onChange={(event) => updateCreate({ qps: event.target.value })}
              className={inputClass}
            />
          </AdminField>
          <AdminField label="描述">
            <input
              type="text"
              value={createDraft.description}
              disabled={creating}
              placeholder="给调用方看的方法说明"
              onChange={(event) => updateCreate({ description: event.target.value })}
              className={inputClass}
            />
          </AdminField>
          <div className="sm:col-span-2">
            <AdminField label="调用说明 content" hint="展示给开放平台调用方的接入说明，留空由系统生成默认说明">
              <textarea
                value={createDraft.content}
                disabled={creating}
                onChange={(event) => updateCreate({ content: event.target.value })}
                className={textareaClass}
                rows={2}
              />
            </AdminField>
          </div>
          <div className="sm:col-span-2">
            <AdminField
              label="入参结构 requestSchema（可选 JSON）"
              hint="留空使用对应类型的默认入参模板；必须是 JSON 对象"
            >
              <textarea
                value={createDraft.requestSchema}
                disabled={creating}
                onChange={(event) => updateCreate({ requestSchema: event.target.value })}
                className={`${textareaClass} font-mono text-[12px]`}
                rows={3}
                placeholder="留空使用默认模板"
              />
            </AdminField>
          </div>
          <div className="sm:col-span-2">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[12.5px] font-medium text-[#344054]">上游路由</span>
              <label className="inline-flex items-center gap-2 text-[12px] text-[#475467]">
                <input
                  type="checkbox"
                  checked={createDraft.enabled}
                  disabled={creating}
                  onChange={(event) => updateCreate({ enabled: event.target.checked })}
                  className="h-4 w-4 accent-[#2563eb]"
                />
                创建后立即启用（需至少一条启用的可用路由）
              </label>
            </div>
            <RouteRowsEditor
              type={createDraft.type}
              options={createOptions()}
              routes={createDraft.routes}
              disabled={creating}
              onUpdate={(index, patch) =>
                setCreateDraft((current) => ({
                  ...current,
                  routes: current.routes.map((route, idx) =>
                    idx === index ? { ...route, ...patch } : route,
                  ),
                }))
              }
              onRemove={(index) =>
                setCreateDraft((current) => ({
                  ...current,
                  routes: current.routes.filter((_, idx) => idx !== index),
                }))
              }
            />
            <div className="mt-3">
              <AdminButton
                size="sm"
                variant="ghost"
                disabled={creating}
                onClick={() =>
                  setCreateDraft((current) => ({
                    ...current,
                    routes: appendRouteDraft(current.routes, createOptions()),
                  }))
                }
              >
                + 添加路由
              </AdminButton>
            </div>
          </div>
        </div>
      </AdminModal>
    </AdminPanel>
    ) : (
      <ChannelCostPanel
        title="渠道成本"
        description="统一维护服务商信息和上游渠道成本。渠道成本属于共享渠道配置：修改后影响所有引用该渠道的后续调用成本核算，不回溯历史记录。计费项扣点与主备路由请回到「计费项」视图维护。"
        emptyText="暂无上游渠道，请先在「上游渠道」中新增服务商渠道配置。"
        data={billingData}
        loading={billingLoading}
        error={billingError}
        reload={reloadBilling}
        canEdit={canCost}
        initialEditingChannelId={costTargetId}
      />
    )}
    <AdminModal
      open={mappingOpen}
      eyebrow="前台工具复用"
      title="前台工具复用计费项配置"
      description="统一维护每个前台工具与计费项的显式映射：包含直接同名计费项，默认映射与自定义覆盖一目了然。保存后前台展示与实际扣点共用新映射；未改动的工具继续跟随默认映射。"
      onClose={() => {
        if (!mappingSaving) setMappingOpen(false);
      }}
      width="880px"
      footer={
        <>
          <AdminButton variant="ghost" disabled={mappingSaving || !canCost} onClick={resetMappingDefaults}>
            恢复默认映射
          </AdminButton>
          <div className="flex-1" />
          <AdminButton variant="ghost" disabled={mappingSaving} onClick={() => setMappingOpen(false)}>
            取消
          </AdminButton>
          <AdminButton
            variant="primary"
            disabled={mappingSaving || !canCost}
            onClick={() => void saveMappingConfig()}
          >
            {mappingSaving ? "保存中…" : "保存映射"}
          </AdminButton>
        </>
      }
    >
      {toolMappings.length === 0 ? (
        <AdminEmpty>暂无可配置的前台工具</AdminEmpty>
      ) : (
        <>
          <div className="mb-3 rounded-lg bg-[#f8fafc] px-3 py-2 text-[12px] leading-5 text-[#667085]">
            共 {toolMappings.length} 个前台工具，均使用下方显式映射
            {toolMappings.some((mapping) => mapping.customized)
              ? `，其中 ${toolMappings.filter((mapping) => mapping.customized).length} 个已自定义`
              : "，当前均为默认映射"}
            。直接同名计费项也在此显式展示；保存后前台展示与实际扣点共用同一映射，未改动的工具继续跟随默认映射。
          </div>
          <div className="max-h-[52vh] overflow-y-auto pr-1">
            <AdminTable minWidth={700}>
              <thead>
                <tr>
                  <Th>前台工具</Th>
                  <Th>默认计费项</Th>
                  <Th>当前计费项（显式映射）</Th>
                </tr>
              </thead>
              <tbody>
                {toolMappings.map((mapping) => (
                  <tr key={mapping.key}>
                    <Td>
                      <div className="text-[12.5px] font-medium text-[#101828]">{mapping.label}</div>
                      <div className="font-mono text-[11px] text-[#7b8698]">{mapping.key}</div>
                    </Td>
                    <Td>
                      <span className="font-mono text-[11.5px] text-[#667085]">{mapping.defaultMethodKey}</span>
                      {mapping.customized ? <AdminBadge tone="orange">已自定义</AdminBadge> : null}
                    </Td>
                    <Td>
                      <select
                        aria-label={`${mapping.label} 当前计费项`}
                        className={`${inputClass} w-full min-w-[190px]`}
                        disabled={!canCost || mappingSaving}
                        value={mappingDraft[mapping.key] ?? (mapping.targetMethodKey === mapping.key ? "" : mapping.targetMethodKey)}
                        onChange={(event) =>
                          setMappingDraft((current) => ({
                            ...current,
                            [mapping.key]: event.target.value,
                          }))
                        }
                      >
                        <option value="">按自身标识（不映射）</option>
                        {mapping.options.map((option) => (
                          <option key={option.key} value={option.key}>
                            {option.name}（{option.key}）{option.enabled ? "" : " · 已停用"}
                          </option>
                        ))}
                      </select>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </AdminTable>
          </div>
        </>
      )}
    </AdminModal>
    <MethodPricingModal
      method={pricingMethod}
      resolutions={billingData?.options.resolutions ?? DEFAULT_RESOLUTIONS}
      onClose={() => setPricingMethod(null)}
      onSaved={() => {
        setPricingMethod(null);
        reloadBilling();
        reload();
      }}
    />
    </div>
  );
}
