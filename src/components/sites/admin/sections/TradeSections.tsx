"use client";

import { useEffect, useRef, useState } from "react";
import { errorMessage, formatLocaleTime } from "@/lib/api/client";
import {
  API_METHOD_BILLING_MODE_OPTIONS,
  apiMethodBillingOption,
  isApiMethodBillingModeAllowed,
  type ApiMethodBillingMode,
} from "@/lib/api-method-catalog";
import { updateAdminApiMethod } from "@/lib/api/admin-api-methods";
import {
  type AdminBillingMatrixOverview,
  type AdminBillingMethodEconomics,
  adminCouponRedemptions,
  adminCoupons,
  adminDeleteCoupon,
  adminDeletePackage,
  adminDeleteRedeemCard,
  adminExportCards,
  adminGenerateRedeemCards,
  adminPackages,
  adminRedeemCards,
  adminReviewCouponRedemption,
  adminSaveCoupon,
  adminSavePackage,
  adminSavePackageExtra,
  adminUpdateChannelCost,
  adminUpdateRedeemCard,
  downloadBlob,
  type AdminBillingCostUnitOption,
  type AdminChannelCostItem,
  type AdminCoupon,
  type AdminCouponRedemption,
  type AdminPackage,
  type AdminRedeemCard,
} from "@/lib/api/admin";
import {
  ChannelCostFields,
  PEAK_WEEKDAY_OPTIONS,
  buildChannelCostInput,
  costFormOf,
  emptyCostForm,
  type CostForm,
} from "./ChannelCostForm";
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
  useAdminLoad,
  useAdminToast,
} from "../ui";

const EMPTY_CHANNELS: AdminChannelCostItem[] = [];
const EMPTY_COST_UNITS: AdminBillingCostUnitOption[] = [];
const DEFAULT_COST_RESOLUTIONS = ["360P", "480P", "540P", "720P", "1080P"];

export type PanelDataProps = {
  data: AdminBillingMatrixOverview | null;
  loading: boolean;
  error: string;
  reload: () => void;
};

export function ChannelCostPanel({
  data,
  loading,
  error,
  reload,
  canEdit = true,
  rows,
  title = "上游成本配置",
  description = "成本在这里设置：按上游渠道配置计价方式与单价，任务或接口调用成功后自动核算到实例成本与毛利。计价方式、分辨率档位均来自后台配置。",
  emptyText = "暂无上游渠道，请先在「上游调用配置 → 调用渠道」中添加渠道。",
  initialEditingChannelId = 0,
}: PanelDataProps & {
  canEdit?: boolean;
  rows?: AdminChannelCostItem[];
  title?: string;
  description?: string;
  emptyText?: string;
  initialEditingChannelId?: number;
}) {
  const notify = useAdminToast();
  const channels = rows ?? data?.channels ?? EMPTY_CHANNELS;
  const unitOptions = data?.options.costUnits ?? EMPTY_COST_UNITS;
  const resolutionOptions = data?.options.resolutions ?? DEFAULT_COST_RESOLUTIONS;
  const [keyword, setKeyword] = useState("");
  const [editing, setEditing] = useState<AdminChannelCostItem | null>(null);
  const [form, setForm] = useState<CostForm>(emptyCostForm);
  const [saving, setSaving] = useState(false);
  const openedChannelRef = useRef(0);

  const query = keyword.trim().toLowerCase();
  const filtered = query
    ? channels.filter((row) =>
        [
          row.name,
          row.vendorLabel,
          row.provider,
          row.sceneLabel,
          row.toolName,
          row.model,
          row.costUnitLabel,
          ...row.openApiMethods.flatMap((method) => [method.key, method.name]),
        ]
          .join(" ")
          .toLowerCase()
          .includes(query),
      )
    : channels;
  const unconfiguredCount = channels.filter((row) => !row.configured).length;

  function startEdit(row: AdminChannelCostItem) {
    setEditing(row);
    setForm(costFormOf(row, unitOptions, resolutionOptions));
  }

  useEffect(() => {
    if (!initialEditingChannelId || loading || openedChannelRef.current === initialEditingChannelId) return;
    const target = channels.find((row) => row.id === initialEditingChannelId);
    if (target) {
      openedChannelRef.current = initialEditingChannelId;
      setEditing(target);
      setForm(costFormOf(target, unitOptions, resolutionOptions));
    }
  }, [initialEditingChannelId, loading, channels, unitOptions, resolutionOptions]);

  async function handleSave() {
    if (!editing) return;
    const built = buildChannelCostInput({
      channel: editing,
      form,
      unitOptions,
      resolutionOptions,
    });
    if (!built.ok) {
      notify(built.message, "error");
      return;
    }
    setSaving(true);
    try {
      await adminUpdateChannelCost(built.payload);
      notify("成本配置已保存", "success");
      setEditing(null);
      reload();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminPanel
      title={title}
      description={description}
      actions={<AdminButton variant="ghost" onClick={reload}>刷新</AdminButton>}
      bodyClassName="p-0"
    >
      <div className="flex flex-wrap items-center gap-3 border-b border-[#eef1f6] px-5 py-3">
        <input
          className={`${inputClass} max-w-[280px]`}
          placeholder="搜索厂商 / 渠道 / 模型 / 用途"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
        />
        <span className="text-[12px] text-[#667085]">
          共 {channels.length} 个渠道
          {unconfiguredCount > 0 ? `，其中 ${unconfiguredCount} 个尚未配置成本` : "，成本均已配置"}
        </span>
      </div>
      {error ? <p className="px-5 py-4 text-[13px] text-[#b42318]">{error}</p> : null}
      {loading ? (
        <div className="grid min-h-[160px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
      ) : filtered.length > 0 ? (
        <div className="px-5 pb-2 pt-1">
          <AdminTable minWidth={980}>
            <thead>
              <tr>
                <Th>渠道 / 厂商</Th>
                <Th>被引用计费项 / 使用场景 / 模型</Th>
                <Th>计价方式</Th>
                <Th>成本摘要</Th>
                <Th>状态</Th>
                <Th className="text-right">操作</Th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => (
                <tr key={row.id} className="transition hover:bg-[#fafcff]">
                  <Td>
                    <strong className="block text-[13px] font-medium">{row.name}</strong>
                    <small className="block font-mono text-[12px] text-[#7b8698]">
                      {row.vendorLabel} · {row.provider}
                    </small>
                  </Td>
                  <Td>
                    <span className="block text-[13px] text-[#101828]">{row.sceneLabel}</span>
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      {row.openApiMethods.length > 0 ? (
                        row.openApiMethods.map((method) => (
                          <AdminBadge key={method.key} tone="blue">
                            {method.name}
                          </AdminBadge>
                        ))
                      ) : (
                        <span className="text-[11px] text-[#98a2b3]">未接入开放 API 路由</span>
                      )}
                      {row.frontProvider ? (
                        <AdminBadge tone="green">
                          {row.frontProvider === "video" ? "前台视频生成服务商" : "前台图片生成服务商"}
                        </AdminBadge>
                      ) : row.frontScene ? (
                        <AdminBadge tone="green">前台工具服务场景</AdminBadge>
                      ) : null}
                    </div>
                    <small className="mt-1 block font-mono text-[12px] text-[#7b8698]">
                      {row.scene} · {row.model || "-"}
                    </small>
                  </Td>
                  <Td>{row.configured ? row.costUnitLabel : "未配置"}</Td>
                  <Td>
                    <AdminBadge tone={row.configured ? "green" : "gray"}>{row.summary}</AdminBadge>
                    {row.configured ? (
                      <small className="mt-1 block text-[11px] text-[#7b8698]">
                        参考 {row.referenceLabel}：{formatCostCents(row.referenceCostCents, row.configured)}
                      </small>
                    ) : null}
                  </Td>
                  <Td>
                    <AdminBadge tone={row.status === 1 ? "green" : "gray"}>
                      {row.status === 1 ? "启用" : "停用"}
                    </AdminBadge>
                  </Td>
                  <Td className="text-right">
                    <AdminButton
                      size="sm"
                      variant="text"
                      disabled={!canEdit}
                      onClick={() => startEdit(row)}
                    >
                      设置成本
                    </AdminButton>
                  </Td>
                </tr>
              ))}
            </tbody>
          </AdminTable>
        </div>
      ) : (
        <div className="p-5">
          <AdminEmpty>
            {query ? "没有匹配的渠道" : emptyText}
          </AdminEmpty>
        </div>
      )}

      <AdminModal
        open={Boolean(editing)}
        eyebrow="UPSTREAM COST"
        title={editing ? `设置成本 · ${editing.name}` : "设置成本"}
        description={
          editing
            ? `${editing.vendorLabel} / ${editing.sceneLabel} / ${editing.model || "未指定模型"}。${editing.openApiMethods.length ? `当前被 ${editing.openApiMethods.length} 个计费项引用：${editing.openApiMethods.map((method) => method.name).join("、")}。` : "当前没有开放 API 计费项引用。"}保存后影响该渠道所有后续调用的成本核算与引用计费项利润预估，历史记录不回溯。`
            : undefined
        }
        onClose={() => setEditing(null)}
        width="640px"
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setEditing(null)}>取消</AdminButton>
            <AdminButton onClick={() => void handleSave()} disabled={saving || !canEdit}>
              {saving ? "保存中..." : "保存成本"}
            </AdminButton>
          </>
        }
      >
        <ChannelCostFields
          form={form}
          unitOptions={unitOptions}
          resolutionOptions={resolutionOptions}
          disabled={!canEdit}
          onChange={setForm}
        />
      </AdminModal>
    </AdminPanel>
  );
}

type MethodPricingForm = {
  billingMode: ApiMethodBillingMode;
  point: string;
  unit: string;
  priceTiers: Record<string, string>;
  inputPoint: string;
  outputPoint: string;
  cacheHitMultiplier: string;
  peakEnabled: boolean;
  peakMultiplier: string;
  peakTimezone: string;
  peakWeekdays: number[];
  peakWindows: string;
  peakHolidays: string;
};

function splitRuleList(value: string): string[] {
  return value
    .split(/[,，\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function marginLabel(bp: number | null): string {
  return bp === null ? "-" : `${(bp / 100).toFixed(1)}%`;
}

export function formatMoneyCents(cents: number): string {
  if (!Number.isFinite(cents)) return "-";
  const yuan = cents / 100;
  const digits = Math.abs(yuan) > 0 && Math.abs(yuan) < 1 ? 4 : 2;
  return `${yuan < 0 ? "-" : ""}¥${Math.abs(yuan).toFixed(digits)}`;
}

export function formatCostCents(cents: number, configured: boolean): string {
  return configured && cents <= 0 ? "<¥0.01" : formatMoneyCents(cents);
}

function methodPricingFormOf(method: AdminBillingMethodEconomics): MethodPricingForm {
  const rules = method.dynamicRules;
  const peakRules = rules?.peakRules;
  return {
    billingMode: method.billingMode,
    point: String(method.points ?? 0),
    unit: method.unit || apiMethodBillingOption(method.billingMode).unit,
    priceTiers: Object.fromEntries(
      Object.entries(method.priceTiers ?? {})
        .filter(([, points]) => Number(points) > 0)
        .map(([resolution, points]) => [resolution, String(points)]),
    ),
    inputPoint: String(method.priceRules?.inputPoint ?? 0),
    outputPoint: String(method.priceRules?.outputPoint ?? 0),
    cacheHitMultiplier:
      rules && rules.cacheHitMultiplier < 1 ? String(rules.cacheHitMultiplier) : "1",
    peakEnabled:
      (rules?.peakMultiplier ?? 1) > 1 && (peakRules?.windows?.length ?? 0) > 0,
    peakMultiplier: (rules?.peakMultiplier ?? 1) > 1 ? String(rules.peakMultiplier) : "2",
    peakTimezone: peakRules?.timezone || "Asia/Shanghai",
    peakWeekdays: peakRules?.weekdays?.length ? [...peakRules.weekdays] : [1, 2, 3, 4, 5],
    peakWindows: (peakRules?.windows ?? [])
      .map((window) => `${window.start}-${window.end}`)
      .join(", "),
    peakHolidays: (peakRules?.holidays ?? []).join(", "),
  };
}

export function MethodPricingModal({
  method,
  resolutions,
  onClose,
  onSaved,
}: {
  method: AdminBillingMethodEconomics | null;
  resolutions: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const notify = useAdminToast();
  const [form, setForm] = useState<MethodPricingForm | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setForm(method ? methodPricingFormOf(method) : null);
  }, [method]);

  const mode = form?.billingMode ?? "per_call";
  const option = apiMethodBillingOption(mode);
  const allowed = method ? isApiMethodBillingModeAllowed(mode, method.type) : true;
  function update(patch: Partial<MethodPricingForm>) {
    setForm((current) => (current ? { ...current, ...patch } : current));
  }

  function changeMode(next: ApiMethodBillingMode) {
    if (!method || !isApiMethodBillingModeAllowed(next, method.type)) return;
    update({ billingMode: next, unit: apiMethodBillingOption(next).unit });
  }

  function toggleWeekday(day: number) {
    setForm((current) => {
      if (!current) return current;
      return {
        ...current,
        peakWeekdays: current.peakWeekdays.includes(day)
          ? current.peakWeekdays.filter((item) => item !== day)
          : [...current.peakWeekdays, day].sort((a, b) => a - b),
      };
    });
  }

  async function handleSave() {
    if (!method || !form || saving) return;
    const point = Number(form.point);
    if (!Number.isInteger(point) || point < 0) {
      notify("单位扣点必须是非负整数", "error");
      return;
    }
    const unit = form.unit.trim();
    if (!unit) {
      notify("计费单位不能为空", "error");
      return;
    }
    const priceTiers: Record<string, number> = {};
    if (!option.usesTokenPrices) {
      for (const resolution of resolutions) {
        const raw = form.priceTiers[resolution] ?? "";
        if (!raw.trim()) continue;
        const parsed = Number(raw);
        if (!Number.isFinite(parsed) || parsed < 0) {
          notify(`${resolution} 档位扣点必须是不小于 0 的数字`, "error");
          return;
        }
        const rounded = Math.round(parsed);
        if (rounded > 0) priceTiers[resolution] = rounded;
      }
    }
    const inputPoint = option.usesTokenPrices ? Number(form.inputPoint || "0") : 0;
    const outputPoint = option.usesTokenPrices ? Number(form.outputPoint || "0") : 0;
    if (
      !Number.isFinite(inputPoint) ||
      inputPoint < 0 ||
      !Number.isFinite(outputPoint) ||
      outputPoint < 0
    ) {
      notify("输入/输出 Token 扣点必须是不小于 0 的数字", "error");
      return;
    }
    const cacheHitMultiplier = Number(form.cacheHitMultiplier);
    if (!Number.isFinite(cacheHitMultiplier) || cacheHitMultiplier < 0 || cacheHitMultiplier > 1) {
      notify("缓存命中倍率必须是 0 到 1 的数字（1 表示不区分缓存）", "error");
      return;
    }
    let peakMultiplier = 1;
    if (form.peakEnabled) {
      peakMultiplier = Number(form.peakMultiplier);
      if (!Number.isFinite(peakMultiplier) || peakMultiplier < 1 || peakMultiplier > 10) {
        notify("峰时倍率必须是 1 到 10 的数字", "error");
        return;
      }
      if (!form.peakWeekdays.length) {
        notify("启用峰谷动态扣点时，请至少选择一个峰时星期", "error");
        return;
      }
      if (!form.peakWindows.trim()) {
        notify("启用峰谷动态扣点时，请填写峰时时段", "error");
        return;
      }
    }
    setSaving(true);
    try {
      await updateAdminApiMethod(method.id, {
        billingMode: form.billingMode,
        point,
        unit,
        priceTiers,
        priceRules: { inputPoint, outputPoint },
        dynamicRules: {
          cacheHitMultiplier: cacheHitMultiplier === 1 ? 1 : cacheHitMultiplier,
          peakMultiplier: form.peakEnabled ? peakMultiplier : 1,
          peakRules: {
            timezone: form.peakTimezone.trim() || "Asia/Shanghai",
            weekdays: form.peakEnabled ? form.peakWeekdays : [1, 2, 3, 4, 5],
            windows: splitRuleList(form.peakWindows),
            holidays: splitRuleList(form.peakHolidays),
          },
        },
      });
      notify("计费项扣点已保存", "success");
      onSaved();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminModal
      open={Boolean(method && form)}
      eyebrow="METHOD PRICING"
      title={method ? `编辑计费项扣点 · ${method.name}` : "编辑计费项扣点"}
      description="设置平台向用户收取的扣点、计费方式与动态规则。上游渠道成本属于共享渠道配置，请到「上游渠道」维护；修改后会影响所有引用该渠道的后续调用成本核算。"
      onClose={() => {
        if (!saving) onClose();
      }}
      width="760px"
      footer={
        <>
          <AdminButton variant="ghost" disabled={saving} onClick={onClose}>
            取消
          </AdminButton>
          <AdminButton
            variant="primary"
            disabled={saving || !method}
            onClick={() => void handleSave()}
          >
            {saving
              ? "保存中…"
              : "保存计费项扣点"}
          </AdminButton>
        </>
      }
    >
      {method && form ? (
        <div className="grid gap-4">
          <div className="rounded-lg bg-[#f8fafc] px-3 py-2 text-[12px] leading-5 text-[#667085]">
            方法：<span className="font-medium text-[#101828]">{method.name}</span>{" "}
            <span className="font-mono">{method.key}</span> · 类型 {method.typeLabel} ·{" "}
            {method.enabled ? "当前启用" : "当前停用"}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <AdminField label="计费方式" required hint={option.hint}>
              <select
                className={inputClass}
                value={form.billingMode}
                onChange={(event) => changeMode(event.target.value as ApiMethodBillingMode)}
              >
                {API_METHOD_BILLING_MODE_OPTIONS.map((item) => (
                  <option
                    key={item.value}
                    value={item.value}
                    disabled={!isApiMethodBillingModeAllowed(item.value, method.type)}
                  >
                    {item.label}
                  </option>
                ))}
              </select>
            </AdminField>
            <div className="grid grid-cols-[minmax(0,1fr)_88px] gap-3">
              <AdminField label={option.priceLabel} required hint="按当前计费单位扣除的基础点数。">
                <input
                  type="number"
                  min={0}
                  step={1}
                  className={inputClass}
                  value={form.point}
                  onChange={(event) => update({ point: event.target.value })}
                />
              </AdminField>
              <AdminField label="计费单位" required>
                <input
                  type="text"
                  className={inputClass}
                  value={form.unit}
                  onChange={(event) => update({ unit: event.target.value })}
                />
              </AdminField>
            </div>
          </div>
          {!allowed ? (
            <p className="rounded-lg bg-[#fef3f2] px-3 py-2 text-[12px] text-[#b42318]">
              同步方法不支持按秒计费，请选择其他计费方式。
            </p>
          ) : null}

          {option.usesTokenPrices ? (
            <div className="grid gap-3 rounded-xl border border-[#e4e7ec] bg-[#fafcff] p-4">
              <div>
                <span className="block text-[13px] font-medium text-[#101828]">
                  Token 输入 / 输出单价（可选）
                </span>
                <span className="mt-0.5 block text-[12px] leading-5 text-[#7b8698]">
                  填写后按实际输入/输出 Token 分别计费，单位与计费方式一致（
                  {mode === "per_1m_tokens" ? "点数 / 百万 Token" : "点数 / 千 Token"}）；都留 0 时按上面的基础扣点 × 总 Token。
                </span>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <AdminField label="输入 Token 扣点">
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    className={inputClass}
                    placeholder="0"
                    value={form.inputPoint}
                    onChange={(event) => update({ inputPoint: event.target.value })}
                  />
                </AdminField>
                <AdminField label="输出 Token 扣点">
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    className={inputClass}
                    placeholder="0"
                    value={form.outputPoint}
                    onChange={(event) => update({ outputPoint: event.target.value })}
                  />
                </AdminField>
              </div>
            </div>
          ) : (
            <div className="grid gap-3 rounded-xl border border-[#e4e7ec] bg-[#fafcff] p-4">
              <div>
                <span className="block text-[13px] font-medium text-[#101828]">
                  分辨率扣点档位（可选）
                </span>
                <span className="mt-0.5 block text-[12px] leading-5 text-[#7b8698]">
                  {mode === "per_second"
                    ? `按分辨率覆盖每秒扣点；留空或 0 沿用基础每秒扣点 ${Math.round(Number(form.point) || 0)} 点。`
                    : `按分辨率覆盖单次/单张扣点；留空或 0 沿用基础扣点 ${Math.round(Number(form.point) || 0)} 点。`}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {resolutions.map((resolution) => (
                  <AdminField key={resolution} label={resolution}>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      className={inputClass}
                      placeholder={String(Math.round(Number(form.point) || 0))}
                      value={form.priceTiers[resolution] ?? ""}
                      onChange={(event) =>
                        update({
                          priceTiers: { ...form.priceTiers, [resolution]: event.target.value },
                        })
                      }
                    />
                  </AdminField>
                ))}
              </div>
            </div>
          )}

          <div className="grid gap-4 rounded-xl border border-[#e4e7ec] bg-[#fafcff] p-4">
            <div>
              <span className="block text-[13px] font-medium text-[#101828]">动态倍率规则</span>
              <span className="mt-0.5 block text-[12px] leading-5 text-[#7b8698]">
                缓存命中按比例降低扣点；峰时按倍率先预扣，成功后按实际用量结算退差，失败全额退回。默认关闭时按固定扣点。
              </span>
            </div>
            <AdminField
              label="缓存命中倍率"
              hint="0 到 1 之间，命中缓存部分按该倍率计入扣点；例如 0.2 表示命中部分按两折；1 表示不区分缓存。"
            >
              <input
                type="number"
                min={0}
                max={1}
                step="0.1"
                className={inputClass}
                value={form.cacheHitMultiplier}
                onChange={(event) => update({ cacheHitMultiplier: event.target.value })}
              />
            </AdminField>
            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={form.peakEnabled}
                onChange={(event) => update({ peakEnabled: event.target.checked })}
              />
              <span>
                <span className="block text-[13px] font-medium text-[#101828]">
                  启用峰谷时段倍率
                </span>
                <span className="mt-0.5 block text-[12px] leading-5 text-[#7b8698]">
                  峰时按倍率提高预扣与扣点，其余时段按标准价；法定节假日全天按闲时。
                </span>
              </span>
            </label>
            {form.peakEnabled ? (
              <div className="grid gap-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <AdminField label="峰时倍率" hint="峰时扣点 = 标准扣点 × 倍率。">
                    <input
                      type="number"
                      min={1}
                      max={10}
                      step="0.1"
                      className={inputClass}
                      value={form.peakMultiplier}
                      onChange={(event) => update({ peakMultiplier: event.target.value })}
                    />
                  </AdminField>
                  <AdminField label="峰时时区" hint="按该时区判断星期与时段，默认北京时间。">
                    <input
                      className={inputClass}
                      value={form.peakTimezone}
                      placeholder="Asia/Shanghai"
                      onChange={(event) => update({ peakTimezone: event.target.value })}
                    />
                  </AdminField>
                </div>
                <AdminField label="峰时星期" required>
                  <div className="flex flex-wrap gap-2">
                    {PEAK_WEEKDAY_OPTIONS.map((weekday) => {
                      const active = form.peakWeekdays.includes(weekday.value);
                      return (
                        <button
                          key={weekday.value}
                          type="button"
                          onClick={() => toggleWeekday(weekday.value)}
                          className={`rounded-lg border px-3 py-1.5 text-[12px] font-medium transition ${
                            active
                              ? "border-[#2563eb] bg-[#eff6ff] text-[#1d4ed8]"
                              : "border-[#d0d5dd] bg-white text-[#475467] hover:border-[#93c5fd]"
                          }`}
                        >
                          {weekday.label}
                        </button>
                      );
                    })}
                  </div>
                </AdminField>
                <AdminField
                  label="峰时时段"
                  required
                  hint="多个时段用逗号分隔，格式 HH:MM-HH:MM；开始含、结束不含。"
                >
                  <input
                    className={inputClass}
                    placeholder="09:00-12:00, 14:00-18:00"
                    value={form.peakWindows}
                    onChange={(event) => update({ peakWindows: event.target.value })}
                  />
                </AdminField>
                <AdminField label="法定节假日（可选，全天按闲时）" hint="格式 YYYY-MM-DD，逗号或换行分隔。">
                  <textarea
                    className={textareaClass}
                    rows={2}
                    placeholder="2026-01-01, 2026-02-17"
                    value={form.peakHolidays}
                    onChange={(event) => update({ peakHolidays: event.target.value })}
                  />
                </AdminField>
              </div>
            ) : null}
          </div>

        </div>
      ) : null}
    </AdminModal>
  );
}

type PackageForm = {
  name: string;
  points: number;
  price: number;
  virtual_product_id: string;
  status: number;
  sort: number;
  remark: string;
};

const emptyPackage: PackageForm = {
  name: "",
  points: 0,
  price: 0,
  virtual_product_id: "",
  status: 1,
  sort: 100,
  remark: "",
};

export function PackagesSection() {
  const notify = useAdminToast();
  const { data, loading, error, reload } = useAdminLoad(adminPackages, []);
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState(0);
  const [form, setForm] = useState<PackageForm>(emptyPackage);
  const [saving, setSaving] = useState(false);
  const [extraOpen, setExtraOpen] = useState(false);
  const [extraTarget, setExtraTarget] = useState<AdminPackage | null>(null);
  const [extraForm, setExtraForm] = useState({
    bonusPoints: 0,
    validDays: 0,
    recommended: false,
    channelPrice: 0,
  });
  const [extraSaving, setExtraSaving] = useState(false);

  function startCreate() {
    setEditingId(0);
    setForm(emptyPackage);
    setOpen(true);
  }

  function startEdit(row: AdminPackage) {
    setEditingId(row.id);
    setForm({
      name: row.name || "",
      points: Number(row.points || 0),
      price: Number(row.price || 0) / 100,
      virtual_product_id: row.virtual_product_id || "",
      status: Number(row.status ?? 1),
      sort: Number(row.sort ?? 100),
      remark: row.remark || "",
    });
    setOpen(true);
  }

  async function handleSave() {
    if (!form.name.trim()) {
      notify("请填写套餐名称", "error");
      return;
    }
    setSaving(true);
    try {
      await adminSavePackage({ ...form }, editingId);
      notify("套餐已保存", "success");
      setOpen(false);
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(row: AdminPackage) {
    if (!confirmAction(`确定删除套餐「${row.name}」吗？`)) return;
    try {
      await adminDeletePackage(row.id);
      notify("套餐已删除", "success");
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  }

  function startEditExtra(row: AdminPackage) {
    setExtraTarget(row);
    setExtraForm({
      bonusPoints: Number(row.extra?.bonusPoints ?? 0),
      validDays: Number(row.extra?.validDays ?? 0),
      recommended: Boolean(row.extra?.recommended),
      channelPrice: Number(row.extra?.channelPriceCents ?? 0) / 100,
    });
    setExtraOpen(true);
  }

  async function handleSaveExtra() {
    if (!extraTarget) return;
    setExtraSaving(true);
    try {
      await adminSavePackageExtra({
        packageId: extraTarget.id,
        bonusPoints: extraForm.bonusPoints,
        validDays: extraForm.validDays,
        recommended: extraForm.recommended,
        channelPriceCents: Math.round(extraForm.channelPrice * 100),
      });
      notify("套餐扩展已保存", "success");
      setExtraOpen(false);
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setExtraSaving(false);
    }
  }

  return (
    <AdminPanel
      title="会员套餐"
      description="前台用户购买后会获得对应点数；扩展项支持赠送点数、有效期、首页推荐与代理渠道价。"
      actions={
        <>
          <AdminButton onClick={startCreate}>新增套餐</AdminButton>
          <AdminButton variant="ghost" onClick={reload}>刷新</AdminButton>
        </>
      }
      bodyClassName="p-0"
    >
      {error ? <p className="px-5 py-4 text-[13px] text-[#b42318]">{error}</p> : null}
      {loading ? (
        <div className="grid min-h-[160px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
      ) : data && data.length > 0 ? (
        <div className="grid gap-4 p-5 md:grid-cols-2 xl:grid-cols-3">
          {data.map((row) => (
            <div
              key={row.id}
              className={`rounded-2xl border p-5 shadow-[0_8px_24px_rgba(15,23,42,0.04)] ${
                Number(row.status) === 1 ? "border-[#e4e9f2] bg-white" : "border-[#eef1f6] bg-[#f8fafc]"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-[15px] font-semibold text-[#0f172a]">{row.name}</p>
                  <p className="mt-1 text-[12px] text-[#667085]">
                    {row.points} 点
                    {Number(row.extra?.bonusPoints ?? 0) > 0 ? `（赠 ${row.extra?.bonusPoints} 点）` : ""}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <AdminBadge tone={Number(row.status) === 1 ? "green" : "gray"}>
                    {Number(row.status) === 1 ? "已上架" : "已下架"}
                  </AdminBadge>
                  {row.extra?.recommended ? <AdminBadge tone="orange">推荐位</AdminBadge> : null}
                </div>
              </div>
              <p className="mt-4 text-[26px] font-bold text-[#2563eb]">¥{(Number(row.price || 0) / 100).toFixed(2)}</p>
              <p className="mt-1 text-[12px] text-[#7b8698]">{row.remark || "暂无套餐说明"}</p>
              <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#7b8698]">
                <span>有效期：{Number(row.extra?.validDays ?? 0) > 0 ? `${row.extra?.validDays} 天` : "长期"}</span>
                <span>渠道价：{Number(row.extra?.channelPriceCents ?? 0) > 0 ? `¥${(Number(row.extra?.channelPriceCents) / 100).toFixed(2)}` : "未设置"}</span>
              </div>
              <div className="mt-4 flex justify-end gap-2 border-t border-[#f3f5f9] pt-3">
                <AdminButton size="sm" variant="text" onClick={() => startEdit(row)}>编辑</AdminButton>
                <AdminButton size="sm" variant="text" onClick={() => startEditExtra(row)}>扩展</AdminButton>
                <AdminButton size="sm" variant="danger" onClick={() => void handleDelete(row)}>删除</AdminButton>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="p-5"><AdminEmpty>暂无套餐。点击新增套餐后填写名称、点数和价格，前台才会显示可购买套餐。</AdminEmpty></div>
      )}

      <AdminModal
        open={open}
        eyebrow={editingId ? "PACKAGE EDIT" : "PACKAGE CREATE"}
        title={editingId ? "编辑套餐" : "新增套餐"}
        description="设置前台充值套餐，价格单位为元。"
        onClose={() => setOpen(false)}
        width="680px"
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setOpen(false)}>取消</AdminButton>
            <AdminButton onClick={() => void handleSave()} disabled={saving}>
              {saving ? "保存中..." : editingId ? "保存修改" : "保存套餐"}
            </AdminButton>
          </>
        }
      >
        <div className="grid gap-4">
          <AdminField label="套餐名称" required>
            <input
              className={inputClass}
              placeholder="例如：体验套餐 / 标准套餐 / 高级套餐"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </AdminField>
          <div className="grid gap-4 sm:grid-cols-2">
            <AdminField label="到账点数" required hint="用户支付成功后增加的点数。">
              <input type="number" className={inputClass} placeholder="例如 100" value={form.points} onChange={(e) => setForm({ ...form, points: Number(e.target.value) })} />
            </AdminField>
            <AdminField label="售价（元）" required hint="前台展示和支付下单金额。">
              <input type="number" step="0.01" className={inputClass} placeholder="例如 19.9" value={form.price} onChange={(e) => setForm({ ...form, price: Number(e.target.value) })} />
            </AdminField>
            <AdminField label="排序">
              <input type="number" className={inputClass} placeholder="数字越小越靠前" value={form.sort} onChange={(e) => setForm({ ...form, sort: Number(e.target.value) })} />
            </AdminField>
            <AdminField label="上架状态">
              <select className={inputClass} value={form.status} onChange={(e) => setForm({ ...form, status: Number(e.target.value) })}>
                <option value={1}>上架，前台显示</option>
                <option value={0}>下架，前台隐藏</option>
              </select>
            </AdminField>
          </div>
          <AdminField
            label="微信虚拟支付 ProductId"
            hint="仅 short_series_goods 道具直购模式必填；点数充值 short_series_coin 可留空。"
          >
            <input
              className={inputClass}
              placeholder="微信虚拟支付后台配置的商品 ID"
              value={form.virtual_product_id}
              onChange={(e) => setForm({ ...form, virtual_product_id: e.target.value })}
            />
          </AdminField>
          <AdminField label="套餐说明">
            <textarea
              className={textareaClass}
              rows={4}
              placeholder="例如：适合少量体验，可用于视频解析、文案改写和视频生成。"
              value={form.remark}
              onChange={(e) => setForm({ ...form, remark: e.target.value })}
            />
          </AdminField>
        </div>
      </AdminModal>

      <AdminModal
        open={extraOpen}
        eyebrow="PACKAGE EXTRAS"
        title="套餐扩展"
        description={extraTarget ? `为「${extraTarget.name}」设置赠送点数、有效期、推荐位与代理渠道价。` : ""}
        onClose={() => setExtraOpen(false)}
        width="620px"
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setExtraOpen(false)}>取消</AdminButton>
            <AdminButton onClick={() => void handleSaveExtra()} disabled={extraSaving}>
              {extraSaving ? "保存中..." : "保存扩展"}
            </AdminButton>
          </>
        }
      >
        <div className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <AdminField label="赠送点数" hint="购买后额外赠送的点数，0 表示不赠送。">
              <input
                type="number"
                min={0}
                className={inputClass}
                value={extraForm.bonusPoints}
                onChange={(e) => setExtraForm({ ...extraForm, bonusPoints: Number(e.target.value) })}
              />
            </AdminField>
            <AdminField label="有效期（天）" hint="0 表示长期有效。">
              <input
                type="number"
                min={0}
                className={inputClass}
                value={extraForm.validDays}
                onChange={(e) => setExtraForm({ ...extraForm, validDays: Number(e.target.value) })}
              />
            </AdminField>
          </div>
          <AdminField label="代理渠道价（元）" hint="仅供代理渠道展示与结算，0 表示不设置。">
            <input
              type="number"
              min={0}
              step="0.01"
              className={inputClass}
              value={extraForm.channelPrice}
              onChange={(e) => setExtraForm({ ...extraForm, channelPrice: Number(e.target.value) })}
            />
          </AdminField>
          <label className="flex items-center gap-2 text-[13px] text-[#475467]">
            <input
              type="checkbox"
              checked={extraForm.recommended}
              onChange={(e) => setExtraForm({ ...extraForm, recommended: e.target.checked })}
            />
            设为首页推荐套餐
          </label>
        </div>
      </AdminModal>
    </AdminPanel>
  );
}

type CouponForm = {
  name: string;
  type: "discount" | "points";
  value: number;
  threshold: number;
  startTime: string;
  endTime: string;
  total: number;
  status: number;
};

const emptyCoupon: CouponForm = {
  name: "",
  type: "discount",
  value: 10,
  threshold: 0,
  startTime: "",
  endTime: "",
  total: 0,
  status: 1,
};

const REDEMPTION_STATUS_LABELS: Record<string, string> = {
  claimed: "已领取",
  used: "已核销",
  void: "已作废",
};

function toLocalInput(seconds: number): string {
  if (!seconds) return "";
  const date = new Date(seconds * 1000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function couponValueLabel(row: { type: string; value: number }): string {
  return row.type === "points" ? `${row.value} 点` : `${row.value}% 抵扣`;
}

export function CouponsSection() {
  const notify = useAdminToast();
  const { data, loading, error, reload } = useAdminLoad(adminCoupons, []);
  const list: AdminCoupon[] = Array.isArray(data) ? data : [];
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState(0);
  const [form, setForm] = useState<CouponForm>(emptyCoupon);
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<"coupons" | "records">("coupons");
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [redemptions, setRedemptions] = useState<AdminCouponRedemption[]>([]);
  const [recordStatus, setRecordStatus] = useState("");

  function startCreate() {
    setEditingId(0);
    setForm(emptyCoupon);
    setOpen(true);
  }

  function startEdit(row: AdminCoupon) {
    setEditingId(row.id);
    setForm({
      name: row.name,
      type: row.type === "points" ? "points" : "discount",
      value: row.value,
      threshold: Number(row.thresholdCents || 0) / 100,
      startTime: toLocalInput(row.startTime),
      endTime: toLocalInput(row.endTime),
      total: row.total,
      status: Number(row.status ?? 1),
    });
    setOpen(true);
  }

  async function handleSave() {
    if (!form.name.trim()) {
      notify("请填写优惠券名称", "error");
      return;
    }
    if (form.value <= 0) {
      notify("请填写有效的优惠值", "error");
      return;
    }
    setSaving(true);
    try {
      await adminSaveCoupon(
        {
          name: form.name.trim(),
          type: form.type,
          value: Math.round(form.value),
          thresholdCents: Math.round(form.threshold * 100),
          startTime: form.startTime ? new Date(form.startTime).toISOString() : "",
          endTime: form.endTime ? new Date(form.endTime).toISOString() : "",
          total: Math.round(form.total),
          status: form.status,
        },
        editingId,
      );
      notify("优惠券已保存", "success");
      setOpen(false);
      reload();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(row: AdminCoupon) {
    if (!confirmAction(`确定删除优惠券「${row.name}」吗？已领取记录会一并删除。`)) return;
    try {
      await adminDeleteCoupon(row.id);
      notify("优惠券已删除", "success");
      reload();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    }
  }

  async function loadRecords(status = recordStatus) {
    setRecordsLoading(true);
    try {
      const page = await adminCouponRedemptions({ page: 1, limit: 50, status });
      setRedemptions(page.items);
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setRecordsLoading(false);
    }
  }

  async function handleReview(item: AdminCouponRedemption, status: "used" | "void") {
    try {
      await adminReviewCouponRedemption({ id: item.id, status });
      notify(status === "used" ? "已标记核销" : "已作废该券", "success");
      void loadRecords();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    }
  }

  return (
    <div className="grid gap-4">
      <AdminTabs
        tabs={[
          { key: "coupons", label: "优惠券" },
          { key: "records", label: "核销记录" },
        ]}
        value={tab}
        onChange={(next) => {
          setTab(next);
          if (next === "records" && redemptions.length === 0 && !recordsLoading) void loadRecords();
        }}
      />
      {tab === "coupons" ? (
    <AdminPanel
      title="优惠券"
      description="配置折扣券与点数券，用户可在账户中心领取；当前版本用于活动登记与线下核销，支付页抵扣待源站支持后开放。"
      actions={
        <>
          <AdminButton onClick={startCreate}>新增优惠券</AdminButton>
          <AdminButton variant="ghost" onClick={reload}>刷新</AdminButton>
        </>
      }
      bodyClassName="p-0"
    >
      {error ? <p className="px-5 py-4 text-[13px] text-[#b42318]">{error}</p> : null}
      {loading ? (
        <div className="grid min-h-[160px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
      ) : list.length > 0 ? (
        <div className="px-5 pb-2 pt-1">
          <AdminTable minWidth={960}>
            <thead>
              <tr>
                <Th>名称</Th>
                <Th>类型 / 优惠</Th>
                <Th>使用门槛</Th>
                <Th>有效期</Th>
                <Th>领取情况</Th>
                <Th>状态</Th>
                <Th>操作</Th>
              </tr>
            </thead>
            <tbody>
              {list.map((row) => (
                <tr key={row.id} className="transition hover:bg-[#fafcff]">
                  <Td>
                    <strong className="block text-[13px] font-medium">{row.name}</strong>
                    <small className="block text-[12px] text-[#7b8698]">ID：{row.id}</small>
                  </Td>
                  <Td>
                    <span className="block text-[13px]">{couponValueLabel(row)}</span>
                    <small className="block text-[12px] text-[#7b8698]">
                      {row.type === "points" ? "点数券" : "折扣券"}
                    </small>
                  </Td>
                  <Td className="text-[12px] text-[#667085]">
                    {Number(row.thresholdCents) > 0 ? `满 ¥${(row.thresholdCents / 100).toFixed(2)}` : "无门槛"}
                  </Td>
                  <Td className="whitespace-nowrap text-[12px] text-[#667085]">
                    <span className="block">{row.startTime ? formatLocaleTime(row.startTime) : "立即开始"}</span>
                    <small className="block">{row.endTime ? `至 ${formatLocaleTime(row.endTime)}` : "长期有效"}</small>
                  </Td>
                  <Td className="text-[12px] text-[#667085]">
                    {row.total > 0 ? `${row.used} / ${row.total}` : `不限量（已领 ${row.used}）`}
                  </Td>
                  <Td>
                    <AdminBadge tone={Number(row.status) === 1 ? "green" : "gray"}>
                      {Number(row.status) === 1 ? "启用" : "停用"}
                    </AdminBadge>
                  </Td>
                  <Td>
                    <div className="flex gap-2">
                      <AdminButton size="sm" variant="text" onClick={() => startEdit(row)}>编辑</AdminButton>
                      <AdminButton size="sm" variant="danger" onClick={() => void handleDelete(row)}>删除</AdminButton>
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </AdminTable>
        </div>
      ) : (
        <div className="p-5"><AdminEmpty>暂无优惠券。新增后用户可在账户中心「优惠券」页面领取。</AdminEmpty></div>
      )}

      <AdminModal
        open={open}
        eyebrow={editingId ? "COUPON EDIT" : "COUPON CREATE"}
        title={editingId ? "编辑优惠券" : "新增优惠券"}
        description="折扣券按百分比抵扣，点数券用于活动登记；时间与数量留空表示不限。"
        onClose={() => setOpen(false)}
        width="620px"
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setOpen(false)}>取消</AdminButton>
            <AdminButton onClick={() => void handleSave()} disabled={saving}>
              {saving ? "保存中..." : editingId ? "保存修改" : "保存优惠券"}
            </AdminButton>
          </>
        }
      >
        <div className="grid gap-4">
          <AdminField label="优惠券名称" required>
            <input
              className={inputClass}
              placeholder="例如：新人首充 9 折 / 双十一活动券"
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
          </AdminField>
          <div className="grid gap-4 sm:grid-cols-2">
            <AdminField label="券类型">
              <select
                className={inputClass}
                value={form.type}
                onChange={(event) =>
                  setForm({ ...form, type: event.target.value === "points" ? "points" : "discount" })
                }
              >
                <option value="discount">折扣券（按百分比抵扣）</option>
                <option value="points">点数券（活动登记）</option>
              </select>
            </AdminField>
            <AdminField label={form.type === "points" ? "赠送点数" : "抵扣百分比"} required>
              <input
                type="number"
                min={1}
                max={form.type === "discount" ? 100 : undefined}
                className={inputClass}
                value={form.value}
                onChange={(event) => setForm({ ...form, value: Number(event.target.value) })}
              />
            </AdminField>
            <AdminField label="使用门槛（元）" hint="0 表示无门槛。">
              <input
                type="number"
                min={0}
                step="0.01"
                className={inputClass}
                value={form.threshold}
                onChange={(event) => setForm({ ...form, threshold: Number(event.target.value) })}
              />
            </AdminField>
            <AdminField label="发放总量" hint="0 表示不限量。">
              <input
                type="number"
                min={0}
                className={inputClass}
                value={form.total}
                onChange={(event) => setForm({ ...form, total: Number(event.target.value) })}
              />
            </AdminField>
            <AdminField label="开始时间" hint="留空表示立即生效。">
              <input
                type="datetime-local"
                className={inputClass}
                value={form.startTime}
                onChange={(event) => setForm({ ...form, startTime: event.target.value })}
              />
            </AdminField>
            <AdminField label="结束时间" hint="留空表示长期有效。">
              <input
                type="datetime-local"
                className={inputClass}
                value={form.endTime}
                onChange={(event) => setForm({ ...form, endTime: event.target.value })}
              />
            </AdminField>
          </div>
          <AdminField label="状态">
            <select
              className={inputClass}
              value={form.status}
              onChange={(event) => setForm({ ...form, status: Number(event.target.value) })}
            >
              <option value={1}>启用，前台可领取</option>
              <option value={0}>停用，前台隐藏</option>
            </select>
          </AdminField>
        </div>
      </AdminModal>
    </AdminPanel>
      ) : (
      <AdminPanel
        title="核销记录"
        description="查看用户领取与核销情况，可将券标记为已核销或作废。"
        actions={<AdminButton variant="ghost" onClick={() => void loadRecords()}>刷新</AdminButton>}
        bodyClassName="p-0"
      >
        <div className="grid gap-3 p-5">
          <div className="flex items-center gap-2">
            <select
              className={`${inputClass} w-[150px]`}
              value={recordStatus}
              onChange={(event) => {
                setRecordStatus(event.target.value);
                void loadRecords(event.target.value);
              }}
            >
              <option value="">全部状态</option>
              <option value="claimed">已领取</option>
              <option value="used">已核销</option>
              <option value="void">已作废</option>
            </select>
          </div>
          {recordsLoading ? (
            <p className="text-[12px] text-[#7b8698]">加载中...</p>
          ) : redemptions.length > 0 ? (
            <div className="overflow-hidden rounded-xl border border-[#eef1f6]">
              <table className="w-full text-[12px]">
                <thead className="bg-[#f8fafc] text-[#667085]">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">优惠券</th>
                    <th className="px-3 py-2 text-left font-medium">用户 ID</th>
                    <th className="px-3 py-2 text-left font-medium">订单号</th>
                    <th className="px-3 py-2 text-left font-medium">抵扣金额</th>
                    <th className="px-3 py-2 text-left font-medium">状态</th>
                    <th className="px-3 py-2 text-left font-medium">领取时间</th>
                    <th className="px-3 py-2 text-left font-medium">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {redemptions.map((item) => (
                    <tr key={item.id} className="border-t border-[#f1f5f9]">
                      <td className="px-3 py-2 text-[#0f172a]">{item.couponName}</td>
                      <td className="px-3 py-2 font-mono text-[#667085]">{item.externalUserId}</td>
                      <td className="px-3 py-2 font-mono text-[#667085]">{item.orderNo || "-"}</td>
                      <td className="px-3 py-2">¥{(item.discountCents / 100).toFixed(2)}</td>
                      <td className="px-3 py-2">
                        <AdminBadge
                          tone={item.status === "used" ? "green" : item.status === "void" ? "gray" : "orange"}
                        >
                          {REDEMPTION_STATUS_LABELS[item.status] ?? item.status}
                        </AdminBadge>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-[#667085]">
                        {formatLocaleTime(item.createTime)}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex gap-2">
                          {item.status === "claimed" ? (
                            <>
                              <AdminButton size="sm" variant="text" onClick={() => void handleReview(item, "used")}>
                                核销
                              </AdminButton>
                              <AdminButton size="sm" variant="danger" onClick={() => void handleReview(item, "void")}>
                                作废
                              </AdminButton>
                            </>
                          ) : (
                            <span className="text-[#b9c4d4]">-</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <AdminEmpty>暂无核销记录。</AdminEmpty>
          )}
        </div>
      </AdminPanel>
      )}
    </div>
  );
}

function redeemCardStatus(row: AdminRedeemCard): string {
  if (Number(row.status) === 2 || Number(row.used_by) > 0) return "已兑换";
  if (Number(row.status) === 0) return "已停用";
  if (Number(row.expires_at || 0) > 0 && Number(row.expires_at) < Math.floor(Date.now() / 1000)) return "已过期";
  return "未使用";
}

type GenerateForm = {
  points: number;
  count: number;
  prefix: string;
  expires_at: string;
  remark: string;
};

const defaultGenerate: GenerateForm = { points: 100, count: 10, prefix: "YM", expires_at: "", remark: "" };

export function RedeemCardsSection() {
  const notify = useAdminToast();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const [tab, setTab] = useState<"list" | "generate">("list");
  const { data, loading, error, reload } = useAdminLoad(
    () => adminRedeemCards({ page, limit: 20, status }),
    [page, status],
  );
  const [form, setForm] = useState<GenerateForm>(defaultGenerate);
  const [generating, setGenerating] = useState(false);
  const [codes, setCodes] = useState<string[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const list = Array.isArray(data) ? data : data?.list ?? [];
  const currentPage = Array.isArray(data) ? 1 : data?.page ?? page;
  const totalPages = Array.isArray(data) ? 1 : data?.total_pages ?? 1;

  async function handleGenerate() {
    if (form.points <= 0) {
      notify("请填写卡密点数", "error");
      return;
    }
    if (form.count <= 0) {
      notify("请填写生成数量", "error");
      return;
    }
    setGenerating(true);
    try {
      const result = await adminGenerateRedeemCards({ ...form });
      setCodes(result.codes ?? []);
      notify(`已生成 ${result.count ?? result.codes?.length ?? 0} 张卡密`, "success");
      setPage(1);
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setGenerating(false);
    }
  }

  async function handleToggle(row: AdminRedeemCard, next: number) {
    try {
      await adminUpdateRedeemCard(row.id, {
        points: row.points,
        status: next,
        expires_at: row.expires_at || "",
        remark: row.remark || "",
      });
      notify(next === 1 ? "卡密已启用" : "卡密已停用", "success");
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  }

  async function handleDelete(row: AdminRedeemCard) {
    if (!confirmAction(`确定删除卡密「${row.code}」吗？`)) return;
    try {
      await adminDeleteRedeemCard(row.id);
      notify("卡密已删除", "success");
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  }

  function toggleCard(id: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleExportCards() {
    try {
      const blob = await adminExportCards({
        status,
        ids: selected.size > 0 ? [...selected] : undefined,
      });
      downloadBlob(blob, `redeem-cards-${Date.now()}.csv`);
      notify("导出已开始下载", "success");
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  }

  async function handleBulkToggle(next: number) {
    const targets = list.filter(
      (row) => selected.has(row.id) && !Number(row.used_by) && Number(row.status) !== next,
    );
    if (targets.length === 0) {
      notify("选中的卡密没有可变更状态的项", "info");
      return;
    }
    if (!confirmAction(`确定${next === 1 ? "启用" : "停用"}选中的 ${targets.length} 张卡密吗？`)) return;
    setBulkBusy(true);
    let success = 0;
    let failed = 0;
    for (const row of targets) {
      try {
        await adminUpdateRedeemCard(row.id, {
          points: row.points,
          status: next,
          expires_at: row.expires_at || "",
          remark: row.remark || "",
        });
        success += 1;
      } catch {
        failed += 1;
      }
    }
    setBulkBusy(false);
    setSelected(new Set());
    notify(
      `批量${next === 1 ? "启用" : "停用"}完成：成功 ${success} 张${failed ? `，失败 ${failed} 张` : ""}`,
      failed ? "info" : "success",
    );
    reload();
  }

  async function handleBulkDelete() {
    const targets = list.filter((row) => selected.has(row.id) && !Number(row.used_by));
    if (targets.length === 0) {
      notify("选中的卡密均已兑换，无法删除", "info");
      return;
    }
    if (!confirmAction(`确定删除选中的 ${targets.length} 张卡密吗？`)) return;
    setBulkBusy(true);
    let success = 0;
    let failed = 0;
    for (const row of targets) {
      try {
        await adminDeleteRedeemCard(row.id);
        success += 1;
      } catch {
        failed += 1;
      }
    }
    setBulkBusy(false);
    setSelected(new Set());
    notify(`批量删除完成：成功 ${success} 张${failed ? `，失败 ${failed} 张` : ""}`, failed ? "info" : "success");
    reload();
  }

  async function handleCopy(code: string) {
    const value = String(code || "").trim();
    if (!value) {
      notify("暂无可复制内容", "error");
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      notify("已复制", "success");
    } catch {
      notify("复制失败，请手动复制", "error");
    }
  }

  return (
    <div className="grid gap-4">
      <AdminTabs
        tabs={[
          { key: "list", label: "卡密列表" },
          { key: "generate", label: "生成卡密" },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "list" ? (
      <AdminPanel
        title="卡密列表"
        description="查看并管理已生成的卡密；用户可在 PC 和小程序的卡密兑换入口兑换到账户点数。"
        actions={
          <>
            <AdminButton variant="ghost" onClick={() => void handleExportCards()}>
              {selected.size > 0 ? `导出选中（${selected.size}）` : "导出 CSV"}
            </AdminButton>
            <AdminButton variant="ghost" onClick={reload}>刷新</AdminButton>
          </>
        }
        bodyClassName="p-0"
      >
        <div className="border-b border-[#eef1f6] px-5 py-4 sm:max-w-[240px]">
          <AdminField label="状态筛选">
            <select className={inputClass} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); setSelected(new Set()); }}>
              <option value="">全部</option>
              <option value="1">未使用</option>
              <option value="2">已兑换</option>
              <option value="0">已停用</option>
            </select>
          </AdminField>
        </div>
        {error ? <p className="px-5 py-4 text-[13px] text-[#b42318]">{error}</p> : null}
      {loading ? (
        <div className="grid min-h-[160px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
      ) : list.length > 0 ? (
        <div className="px-5 pb-2 pt-1">
          {selected.size > 0 ? (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-[#dbeafe] bg-[#f4f9ff] px-3 py-2 text-[12px] text-[#2563eb]">
              <span className="font-medium">已选 {selected.size} 张</span>
              <AdminButton size="sm" variant="ghost" disabled={bulkBusy} onClick={() => void handleBulkToggle(1)}>批量启用</AdminButton>
              <AdminButton size="sm" variant="ghost" disabled={bulkBusy} onClick={() => void handleBulkToggle(0)}>批量停用</AdminButton>
              <AdminButton size="sm" variant="danger" disabled={bulkBusy} onClick={() => void handleBulkDelete()}>
                {bulkBusy ? "处理中..." : "批量删除"}
              </AdminButton>
              <AdminButton size="sm" variant="text" onClick={() => setSelected(new Set())}>取消选择</AdminButton>
            </div>
          ) : null}
          <AdminTable minWidth={1040}>
            <thead>
              <tr>
                <Th className="w-10">
                  <input
                    type="checkbox"
                    aria-label="全选当前页"
                    className="h-4 w-4 accent-[#2563eb]"
                    checked={list.length > 0 && selected.size === list.length}
                    onChange={() =>
                      setSelected((prev) =>
                        prev.size === list.length ? new Set() : new Set(list.map((row) => row.id)),
                      )
                    }
                  />
                </Th>
                <Th>ID</Th>
                <Th>卡密</Th>
                <Th>点数</Th>
                <Th>状态</Th>
                <Th>兑换用户</Th>
                <Th>到期</Th>
                <Th>备注</Th>
                <Th className="text-right">操作</Th>
              </tr>
            </thead>
            <tbody>
              {list.map((row) => (
                <tr key={row.id} className="transition hover:bg-[#fafcff]">
                  <Td>
                    <input
                      type="checkbox"
                      aria-label={`选择卡密 ${row.code}`}
                      className="h-4 w-4 accent-[#2563eb]"
                      checked={selected.has(row.id)}
                      onChange={() => toggleCard(row.id)}
                    />
                  </Td>
                  <Td className="font-mono text-[12px]">{row.id}</Td>
                  <Td>
                    <button
                      type="button"
                      className="rounded bg-[#f2f4f7] px-2 py-1 font-mono text-[12px] text-[#475467] transition hover:bg-[#eff4ff] hover:text-[#2563eb]"
                      onClick={() => void handleCopy(row.code)}
                    >
                      {row.code}
                    </button>
                  </Td>
                  <Td>{row.points}</Td>
                  <Td>{redeemCardStatus(row)}</Td>
                  <Td>{row.used_username || row.used_nickname || "-"}</Td>
                  <Td className="whitespace-nowrap text-[12px] text-[#667085]">{row.expires_at ? formatLocaleTime(row.expires_at) : "永久"}</Td>
                  <Td className="max-w-[180px] truncate text-[12px] text-[#667085]">{row.remark || "-"}</Td>
                  <Td className="text-right">
                    {Number(row.status) === 1 && !Number(row.used_by) ? (
                      <AdminButton size="sm" variant="text" onClick={() => void handleToggle(row, 0)}>停用</AdminButton>
                    ) : null}
                    {Number(row.status) === 0 ? (
                      <AdminButton size="sm" variant="text" onClick={() => void handleToggle(row, 1)}>启用</AdminButton>
                    ) : null}
                    {!Number(row.used_by) ? (
                      <AdminButton size="sm" variant="danger" onClick={() => void handleDelete(row)}>删除</AdminButton>
                    ) : null}
                  </Td>
                </tr>
              ))}
            </tbody>
          </AdminTable>
          <AdminPagination
            page={currentPage}
            totalPages={totalPages}
            onChange={(next) => {
              setPage(next);
              setSelected(new Set());
            }}
          />
        </div>
      ) : (
        <div className="p-5"><AdminEmpty>暂无卡密，切换到「生成卡密」填写点数和数量后生成。</AdminEmpty></div>
      )}
      </AdminPanel>
      ) : (
      <AdminPanel
        title="生成卡密"
        description="批量生成点数卡密，生成结果会显示在下方，可复制后发放或回到「卡密列表」导出。"
        actions={
          <AdminButton onClick={() => void handleGenerate()} disabled={generating}>
            {generating ? "生成中..." : "生成卡密"}
          </AdminButton>
        }
      >
        <div className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <AdminField label="单张点数">
              <input type="number" min={1} className={inputClass} placeholder="例如 100" value={form.points} onChange={(e) => setForm({ ...form, points: Number(e.target.value) })} />
            </AdminField>
            <AdminField label="生成数量">
              <input type="number" min={1} max={500} className={inputClass} placeholder="例如 10" value={form.count} onChange={(e) => setForm({ ...form, count: Number(e.target.value) })} />
            </AdminField>
            <AdminField label="前缀">
              <input className={inputClass} placeholder="例如 YM" value={form.prefix} onChange={(e) => setForm({ ...form, prefix: e.target.value.toUpperCase() })} />
            </AdminField>
            <AdminField label="到期日期">
              <input type="date" className={inputClass} value={form.expires_at} onChange={(e) => setForm({ ...form, expires_at: e.target.value })} />
            </AdminField>
            <AdminField label="备注">
              <input className={inputClass} placeholder="例如 线下活动/代理发放" value={form.remark} onChange={(e) => setForm({ ...form, remark: e.target.value })} />
            </AdminField>
          </div>
          {codes.length > 0 ? (
            <div>
              <p className="mb-2 text-[12px] text-[#667085]">本次生成结果（{codes.length} 张）</p>
              <textarea
                className="h-[180px] w-full rounded-lg border border-[#d3dbe7] bg-[#fafcff] px-3 py-2 font-mono text-[12px] leading-6 text-[#101828] outline-none"
                readOnly
                value={codes.join("\n")}
              />
            </div>
          ) : (
            <p className="text-[12px] text-[#7b8698]">填写点数和数量后点击「生成卡密」，生成结果会显示在这里。</p>
          )}
        </div>
      </AdminPanel>
      )}
    </div>
  );
}
