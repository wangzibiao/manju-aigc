"use client";

import {
  type AdminBillingCostUnitOption,
  type AdminChannelCostInput,
  type AdminChannelCostItem,
} from "@/lib/api/admin";
import { AdminField, inputClass, textareaClass } from "../ui";

export type CostForm = {
  costUnit: string;
  priceYuan: string;
  inputYuan: string;
  outputYuan: string;
  cacheHitYuan: string;
  peakEnabled: boolean;
  peakMultiplier: string;
  peakTimezone: string;
  peakWeekdays: number[];
  peakWindows: string;
  peakHolidays: string;
  resolutions: Record<string, string>;
};

export const emptyCostForm: CostForm = {
  costUnit: "per_call",
  priceYuan: "",
  inputYuan: "",
  outputYuan: "",
  cacheHitYuan: "",
  peakEnabled: false,
  peakMultiplier: "2",
  peakTimezone: "Asia/Shanghai",
  peakWeekdays: [1, 2, 3, 4, 5],
  peakWindows: "",
  peakHolidays: "",
  resolutions: {},
};

export const PEAK_WEEKDAY_OPTIONS = [
  { value: 1, label: "周一" },
  { value: 2, label: "周二" },
  { value: 3, label: "周三" },
  { value: 4, label: "周四" },
  { value: 5, label: "周五" },
  { value: 6, label: "周六" },
  { value: 7, label: "周日" },
];

function centsToInput(cents: number): string {
  if (!Number.isFinite(cents) || cents <= 0) return "";
  return String(Number((cents / 100).toFixed(6)));
}

function inputToCents(value: string): number {
  if (!value.trim()) return 0;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return Number.NaN;
  return Math.round(parsed * 100 * 1e6) / 1e6;
}

function costUnitOption(
  options: AdminBillingCostUnitOption[] | undefined,
  value: string,
): AdminBillingCostUnitOption | undefined {
  return options?.find((item) => item.value === value);
}

export function costFormOf(
  row: AdminChannelCostItem,
  unitOptions: AdminBillingCostUnitOption[],
  resolutionOptions: string[],
): CostForm {
  const resolutions: Record<string, string> = {};
  for (const resolution of resolutionOptions) {
    resolutions[resolution] = centsToInput(row.resolutionPrices[resolution] ?? 0);
  }
  const rules = row.peakRules;
  const peakActive =
    (row.peakMultiplier ?? 1) > 1 && (rules?.windows?.length ?? 0) > 0;
  return {
    costUnit: row.costUnit || unitOptions[0]?.value || "per_call",
    priceYuan: centsToInput(row.priceCents),
    inputYuan: centsToInput(row.inputPriceCents),
    outputYuan: centsToInput(row.outputPriceCents),
    cacheHitYuan: centsToInput(row.cacheHitInputPriceCents ?? 0),
    peakEnabled: peakActive,
    peakMultiplier: (row.peakMultiplier ?? 1) > 1 ? String(row.peakMultiplier) : "2",
    peakTimezone: rules?.timezone || "Asia/Shanghai",
    peakWeekdays: rules?.weekdays?.length ? [...rules.weekdays] : [1, 2, 3, 4, 5],
    peakWindows: (rules?.windows ?? []).map((window) => `${window.start}-${window.end}`).join(", "),
    peakHolidays: (rules?.holidays ?? []).join(", "),
    resolutions,
  };
}

export function costFormKey(form: CostForm): string {
  return JSON.stringify(form);
}

export function togglePeakWeekdayInForm(form: CostForm, day: number): CostForm {
  return {
    ...form,
    peakWeekdays: form.peakWeekdays.includes(day)
      ? form.peakWeekdays.filter((item) => item !== day)
      : [...form.peakWeekdays, day].sort((a, b) => a - b),
  };
}

export function buildChannelCostInput(input: {
  channel: AdminChannelCostItem;
  form: CostForm;
  unitOptions: AdminBillingCostUnitOption[];
  resolutionOptions: string[];
}): { ok: true; payload: AdminChannelCostInput } | { ok: false; message: string } {
  const { channel, form, unitOptions, resolutionOptions } = input;
  const selectedUnit = costUnitOption(unitOptions, form.costUnit);
  if (!selectedUnit) return { ok: false, message: "请选择成本计价方式" };
  const isMillionTokenUnit =
    selectedUnit.supportsCachePricing === true || selectedUnit.value === "per_1m_tokens";

  const priceCents = inputToCents(form.priceYuan);
  const inputPriceCents = inputToCents(form.inputYuan);
  const outputPriceCents = inputToCents(form.outputYuan);
  const cacheHitInputPriceCents = inputToCents(form.cacheHitYuan);
  const resolutionPrices: Record<string, number> = {};
  for (const resolution of resolutionOptions) {
    const cents = inputToCents(form.resolutions[resolution] ?? "");
    if (!Number.isFinite(cents) || cents < 0) {
      return { ok: false, message: `${resolution} 每秒成本必须是不小于 0 的数字` };
    }
    if (cents > 0) resolutionPrices[resolution] = cents;
  }
  const values = [priceCents, inputPriceCents, outputPriceCents, cacheHitInputPriceCents];
  if (values.some((value) => !Number.isFinite(value) || value < 0)) {
    return { ok: false, message: "成本单价必须是不小于 0 的数字" };
  }
  let peakMultiplier = 1;
  if (isMillionTokenUnit && form.peakEnabled) {
    peakMultiplier = Number(form.peakMultiplier);
    if (!Number.isFinite(peakMultiplier) || peakMultiplier < 1 || peakMultiplier > 10) {
      return { ok: false, message: "峰时倍率必须是 1 到 10 的数字" };
    }
    if (!form.peakWeekdays.length) {
      return { ok: false, message: "启用峰谷计费时，请至少选择一个峰时星期" };
    }
    if (!form.peakWindows.trim()) {
      return { ok: false, message: "启用峰谷计费时，请填写峰时时段" };
    }
  }

  const payload: AdminChannelCostInput = {
    configId: channel.id,
    costUnit: selectedUnit.value,
    ...(selectedUnit.usesTokenPrices
      ? {
          inputPriceCents,
          outputPriceCents,
          ...(isMillionTokenUnit
            ? {
                cacheHitInputPriceCents,
                ...(form.peakEnabled
                  ? {
                      peakMultiplier,
                      peakTimezone: form.peakTimezone.trim() || "Asia/Shanghai",
                      peakWeekdays: form.peakWeekdays,
                      peakWindows: form.peakWindows.trim(),
                      peakHolidays: form.peakHolidays.trim(),
                    }
                  : { peakMultiplier: 1 }),
              }
            : {}),
        }
      : selectedUnit.supportsResolutionTiers
        ? { priceCents, resolutionPrices }
        : { priceCents }),
  };
  return { ok: true, payload };
}

export function ChannelCostFields({
  form,
  unitOptions,
  resolutionOptions,
  disabled = false,
  onChange,
}: {
  form: CostForm;
  unitOptions: AdminBillingCostUnitOption[];
  resolutionOptions: string[];
  disabled?: boolean;
  onChange: (next: CostForm) => void;
}) {
  const selectedUnit = costUnitOption(unitOptions, form.costUnit);
  const isMillionTokenUnit =
    selectedUnit?.supportsCachePricing === true || selectedUnit?.value === "per_1m_tokens";

  return (
    <div className="grid gap-4">
      <AdminField label="计价方式" required hint={selectedUnit?.hint ?? "选择上游供应商的计费口径。"}>
        <select
          className={inputClass}
          value={form.costUnit}
          disabled={disabled}
          onChange={(event) => onChange({ ...form, costUnit: event.target.value })}
        >
          {unitOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </AdminField>

      {selectedUnit?.usesTokenPrices ? (
        isMillionTokenUnit ? (
          <div className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <AdminField
                label="输入单价（缓存未命中，元 / 百万 Token）"
                hint="即未命中缓存的输入 Token 单价，例如 1 元/百万 Token 填 1。"
              >
                <input
                  type="number"
                  min={0}
                  step="0.0001"
                  className={inputClass}
                  disabled={disabled}
                  placeholder="例如 1"
                  value={form.inputYuan}
                  onChange={(event) => onChange({ ...form, inputYuan: event.target.value })}
                />
              </AdminField>
              <AdminField
                label="输出单价（元 / 百万 Token）"
                hint="输入与输出至少填写一项。"
              >
                <input
                  type="number"
                  min={0}
                  step="0.0001"
                  className={inputClass}
                  disabled={disabled}
                  placeholder="例如 4"
                  value={form.outputYuan}
                  onChange={(event) => onChange({ ...form, outputYuan: event.target.value })}
                />
              </AdminField>
            </div>
            <AdminField
              label="缓存命中输入单价（元 / 百万 Token，可选）"
              hint="命中缓存的输入 Token 走此单价；留空则按未命中输入单价计算。例如 DeepSeek 命中缓存 0.02 元/百万 Token 填 0.02。"
            >
              <input
                type="number"
                min={0}
                step="0.0001"
                className={inputClass}
                disabled={disabled}
                placeholder="例如 0.02，留空则按输入单价"
                value={form.cacheHitYuan}
                onChange={(event) => onChange({ ...form, cacheHitYuan: event.target.value })}
              />
            </AdminField>
            {selectedUnit.supportsPeakPricing ? (
              <div className="grid gap-3.5 rounded-xl border border-[#eef1f6] bg-[#fbfdff] p-3.5">
                <label className="flex cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 accent-[#2563eb]"
                    checked={form.peakEnabled}
                    disabled={disabled}
                    onChange={(event) =>
                      onChange({ ...form, peakEnabled: event.target.checked })
                    }
                  />
                  <span>
                    <span className="block text-[13px] font-medium text-[#101828]">
                      启用峰谷时段计费
                    </span>
                    <span className="mt-0.5 block text-[12px] leading-5 text-[#7b8698]">
                      峰时按倍率加价，其余时段按标准价（闲时）。DeepSeek 官方峰时为北京时间周一至周五
                      09:00-12:00、14:00-18:00（法定节假日除外），峰时价格为闲时的 2 倍。
                    </span>
                  </span>
                </label>
                {form.peakEnabled ? (
                  <div className="grid gap-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <AdminField label="峰时倍率" hint="峰时单价 = 标准价 × 倍率，DeepSeek 为 2。">
                        <input
                          type="number"
                          min={1}
                          max={10}
                          step="0.1"
                          className={inputClass}
                          disabled={disabled}
                          value={form.peakMultiplier}
                          onChange={(event) =>
                            onChange({ ...form, peakMultiplier: event.target.value })
                          }
                        />
                      </AdminField>
                      <AdminField label="峰时时区" hint="按该时区判断星期与时段，默认北京时间 Asia/Shanghai。">
                        <input
                          className={inputClass}
                          disabled={disabled}
                          value={form.peakTimezone}
                          placeholder="Asia/Shanghai"
                          onChange={(event) =>
                            onChange({ ...form, peakTimezone: event.target.value })
                          }
                        />
                      </AdminField>
                    </div>
                    <AdminField label="峰时星期" required hint="周末默认不勾选，即周末全天按闲时价计费。">
                      <div className="flex flex-wrap gap-2">
                        {PEAK_WEEKDAY_OPTIONS.map((option) => {
                          const active = form.peakWeekdays.includes(option.value);
                          return (
                            <button
                              key={option.value}
                              type="button"
                              disabled={disabled}
                              onClick={() =>
                                onChange(togglePeakWeekdayInForm(form, option.value))
                              }
                              className={`rounded-lg border px-3 py-1.5 text-[12px] font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
                                active
                                  ? "border-[#2563eb] bg-[#eff6ff] text-[#1d4ed8]"
                                  : "border-[#d0d5dd] bg-white text-[#475467] hover:border-[#93c5fd]"
                              }`}
                            >
                              {option.label}
                            </button>
                          );
                        })}
                      </div>
                    </AdminField>
                    <AdminField
                      label="峰时时段"
                      required
                      hint="多个时段用逗号分隔，格式 HH:MM-HH:MM；开始时间含、结束时间不含。"
                    >
                      <input
                        className={inputClass}
                        disabled={disabled}
                        placeholder="09:00-12:00, 14:00-18:00"
                        value={form.peakWindows}
                        onChange={(event) =>
                          onChange({ ...form, peakWindows: event.target.value })
                        }
                      />
                    </AdminField>
                    <AdminField
                      label="法定节假日（可选，全天按闲时价）"
                      hint="格式 YYYY-MM-DD，逗号或换行分隔；列入的日期不按峰时计费。"
                    >
                      <textarea
                        className={textareaClass}
                        rows={2}
                        disabled={disabled}
                        placeholder="2026-01-01, 2026-02-17"
                        value={form.peakHolidays}
                        onChange={(event) =>
                          onChange({ ...form, peakHolidays: event.target.value })
                        }
                      />
                    </AdminField>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <AdminField label="输入 Token 单价（元 / 千 Token）" hint="例如 0.001 表示 0.1 分 / 千 Token。">
              <input
                type="number"
                min={0}
                step="0.0001"
                className={inputClass}
                disabled={disabled}
                placeholder="0.00"
                value={form.inputYuan}
                onChange={(event) => onChange({ ...form, inputYuan: event.target.value })}
              />
            </AdminField>
            <AdminField label="输出 Token 单价（元 / 千 Token）" hint="输入与输出至少填写一项。">
              <input
                type="number"
                min={0}
                step="0.0001"
                className={inputClass}
                disabled={disabled}
                placeholder="0.00"
                value={form.outputYuan}
                onChange={(event) => onChange({ ...form, outputYuan: event.target.value })}
              />
            </AdminField>
          </div>
        )
      ) : selectedUnit?.supportsResolutionTiers ? (
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            {resolutionOptions.map((resolution) => (
              <AdminField key={resolution} label={`${resolution}（元 / 秒）`}>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  className={inputClass}
                  disabled={disabled}
                  placeholder="例如 0.60"
                  value={form.resolutions[resolution] ?? ""}
                  onChange={(event) =>
                    onChange({
                      ...form,
                      resolutions: { ...form.resolutions, [resolution]: event.target.value },
                    })
                  }
                />
              </AdminField>
            ))}
          </div>
          <AdminField label="基础单价（元 / 秒）" hint="未匹配到分辨率档位时的兜底价格，可留空。">
            <input
              type="number"
              min={0}
              step="0.01"
              className={inputClass}
              disabled={disabled}
              placeholder="可留空"
              value={form.priceYuan}
              onChange={(event) => onChange({ ...form, priceYuan: event.target.value })}
            />
          </AdminField>
        </div>
      ) : (
        <AdminField
          label={selectedUnit?.priceLabel ?? "单位成本（元）"}
          required
          hint="请输入大于 0 的单价，成本会按计价单位自动计算。"
        >
          <input
            type="number"
            min={0}
            step="0.01"
            className={inputClass}
            disabled={disabled}
            placeholder="例如 0.50"
            value={form.priceYuan}
            onChange={(event) => onChange({ ...form, priceYuan: event.target.value })}
          />
        </AdminField>
      )}
    </div>
  );
}
