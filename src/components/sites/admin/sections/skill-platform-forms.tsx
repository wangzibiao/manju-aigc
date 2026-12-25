"use client";

import { useEffect, useRef, useState } from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";

import {
  fetchAdminSkillDetail,
  type BillingToolOption,
  type BuiltinProcessorOption,
  type ScenarioSceneOption,
  type ScenarioVersionAdminItem,
  type SkillAdminDetail,
  type SkillAdminItem,
  type SkillPlatformOptions,
  type SkillVersionAdminItem,
} from "@/lib/api/skill-platform";

import { AdminButton, AdminField, inputClass, textareaClass } from "../ui";

/* ---------------- 共用常量 ---------------- */

export const SKILL_CATEGORY_OPTIONS = ["文案", "视觉", "图片", "视频", "电商", "漫剧", "通用", "能力预设"];
export const SCENARIO_CATEGORY_OPTIONS = ["电商", "漫剧", "文案", "图片", "视频", "通用"];

export const FIELD_PRESETS: { name: string; label: string }[] = [
  { name: "imageUrl", label: "商品图片" },
  { name: "productName", label: "商品名称" },
  { name: "image_analysis", label: "图片分析" },
  { name: "productInfo", label: "商品信息" },
  { name: "prompt", label: "创作要求" },
];

const PRESET_FIELD_LABELS: Record<string, string> = {
  source: "素材来源",
  platform: "发布平台",
  content: "补充说明",
  settings: "文章设置",
  sourceUrl: "音频链接",
  item: "物品图",
  reference: "参考图",
  images: "商品图",
  style: "带货平台",
  pose: "人物姿势",
  angle: "拍摄角度",
};

const FIELD_LABELS: Record<string, string> = {
  ...Object.fromEntries(FIELD_PRESETS.map((item) => [item.name, item.label])),
  ...PRESET_FIELD_LABELS,
};

export const LEGACY_PATH_OPTIONS: { path: string; label: string }[] = [
  { path: "/console/tools/generate_image", label: "生成图片" },
  { path: "/console/tools/image_swap", label: "AI一键换装" },
  { path: "/console/tools/item_replace", label: "AI物品替换" },
  { path: "/console/tools/generate_video", label: "生成视频" },
  { path: "/console/tools/viral_video", label: "爆款视频复刻" },
  { path: "/console/tools/video_script_reverse", label: "视频文案提取" },
  { path: "/console/tools/image_prompt", label: "图片提示词反推" },
  { path: "/console/tools/video_prompt", label: "视频提示词反推" },
  { path: "/console/tools/rewrite", label: "文案改写" },
  { path: "/console/tools/ecom_gallery", label: "AI图文带货" },
  { path: "/console/tools/seeding_article", label: "AI种草文章" },
  { path: "/console/tools/audio_extract", label: "音频转文案" },
  { path: "/console/tools/commerce_script", label: "电商脚本" },
];

export const FALLBACK_SCENES: ScenarioSceneOption[] = [
  {
    scene: "copy_generate",
    label: "文案生成（文本大模型）",
    description: "调用文本模型写标题、卖点、脚本等",
    configured: true,
    configs: [],
  },
  {
    scene: "vision_analyze",
    label: "图片理解（视觉大模型）",
    description: "让视觉模型看图并给出分析结果",
    configured: true,
    configs: [],
  },
  {
    scene: "image_generate",
    label: "图片生成",
    description: "调用图片模型异步生成图片",
    configured: true,
    configs: [],
  },
  {
    scene: "video_generate",
    label: "视频生成",
    description: "调用视频模型异步生成视频",
    configured: true,
    configs: [],
  },
  {
    scene: "video_generate_jimeng",
    label: "即梦视频生成",
    description: "调用即梦视频模型异步生成视频",
    configured: true,
    configs: [],
  },
  {
    scene: "asr_transcribe",
    label: "语音转写（音频转文字）",
    description: "语音识别，把音频转成文字",
    configured: true,
    configs: [],
  },
  {
    scene: "link_parse",
    label: "链接解析",
    description: "抓取并解析商品/内容链接",
    configured: true,
    configs: [],
  },
];

const FALLBACK_PROCESSORS: BuiltinProcessorOption[] = [
  {
    key: "audio_transcribe",
    label: "音频转写（语音识别）",
    description: "输入字段 sourceUrl 传音频地址，输出 transcript 文本",
  },
];

const INPUT_FIELD_TYPES: { value: string; label: string }[] = [
  { value: "text", label: "单行文本" },
  { value: "textarea", label: "多行文本" },
  { value: "image", label: "图片地址" },
  { value: "video", label: "视频地址" },
  { value: "number", label: "数字" },
  { value: "boolean", label: "是 / 否" },
  { value: "array", label: "列表" },
  { value: "object", label: "JSON 对象" },
];

const OUTPUT_FIELD_TYPES: { value: string; label: string }[] = [
  { value: "string", label: "文本" },
  { value: "number", label: "数字" },
  { value: "boolean", label: "是 / 否" },
  { value: "array", label: "列表" },
  { value: "object", label: "JSON 对象" },
];

const IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

/* ---------------- 通用小组件 ---------------- */

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return "";
  return String(value);
}

function optionsWithCurrent(presets: string[], current: string): string[] {
  const list = [...presets];
  const value = current.trim();
  if (value && !list.includes(value)) list.push(value);
  return list;
}

export function CheckboxLabel({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[12px] leading-5 text-[#344054]">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="h-4 w-4 shrink-0"
      />
      <span className="inline-flex flex-wrap items-center gap-1">{children}</span>
    </label>
  );
}

function FormSection({
  title,
  hint,
  actions,
  children,
}: {
  title: string;
  hint?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-[#e4e9f2] bg-[#fbfcfe] p-3.5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[13px] font-semibold text-[#101828]">{title}</p>
          {hint ? <p className="mt-0.5 text-[12px] leading-5 text-[#7b8698]">{hint}</p> : null}
        </div>
        {actions ? <div className="flex items-center gap-1.5">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

function FieldBlock({
  label,
  hint,
  required,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="block">
      <span className="mb-1.5 block text-[12.5px] font-medium text-[#344054]">
        {label}
        {required ? <span className="ml-0.5 text-[#d92d20]">*</span> : null}
      </span>
      {children}
      {hint ? <div className="mt-1.5 text-[12px] leading-5 text-[#7b8698]">{hint}</div> : null}
    </div>
  );
}

/* ---------------- Skill ---------------- */

export type SkillInputFieldForm = {
  name: string;
  label: string;
  type: string;
  required: boolean;
};

export type SkillOutputFieldForm = {
  name: string;
  type: string;
  required: boolean;
};

export type SkillForm = {
  slug: string;
  name: string;
  category: string;
  description: string;
  executorType: string;
  processorKey: string;
  systemPrompt: string;
  userPromptTemplate: string;
  inputFields: SkillInputFieldForm[];
  outputMode: "text" | "json";
  outputFields: SkillOutputFieldForm[];
  capabilityMode: "scene" | "image" | "video";
  capabilityScene: string;
  capabilityKey: string;
  bindingExtra: Record<string, unknown>;
  pricingPoints: string;
  temperature: string;
  pricingModel: string;
  pricingExtra: Record<string, unknown>;
  billingKey: string;
  timeoutMs: string;
  maxAttempts: string;
};

export const EMPTY_SKILL_FORM: SkillForm = {
  slug: "",
  name: "",
  category: "文案",
  description: "",
  executorType: "atomic",
  processorKey: "",
  systemPrompt: "",
  userPromptTemplate: "",
  inputFields: [],
  outputMode: "text",
  outputFields: [],
  capabilityMode: "scene",
  capabilityScene: "copy_generate",
  capabilityKey: "",
  bindingExtra: {},
  pricingPoints: "0",
  temperature: "",
  pricingModel: "",
  pricingExtra: {},
  billingKey: "",
  timeoutMs: "120000",
  maxAttempts: "2",
};

export function skillFormOf(version: SkillVersionAdminItem): SkillForm {
  const inputSchema = asRecord(version.inputSchema);
  const inputProps = asRecord(inputSchema.properties);
  const requiredInputs = Array.isArray(inputSchema.required)
    ? inputSchema.required.map(String)
    : [];
  const inputFields: SkillInputFieldForm[] = Object.entries(inputProps).map(([name, raw]) => {
    const prop = asRecord(raw);
    const schemaType = stringOf(prop.type) || "string";
    const uiHint = stringOf(prop["x-ui"]);
    let type = "text";
    if (uiHint === "textarea" || uiHint === "image" || uiHint === "video") type = uiHint;
    else if (schemaType === "number" || schemaType === "integer") type = "number";
    else if (schemaType === "boolean") type = "boolean";
    else if (schemaType === "array") type = "array";
    else if (schemaType === "object") type = "object";
    return {
      name,
      label: stringOf(prop.description) || stringOf(prop.title),
      type,
      required: requiredInputs.includes(name),
    };
  });

  const outputSchema = asRecord(version.outputSchema);
  const outputProps = asRecord(outputSchema.properties);
  const isObjectOutput = stringOf(outputSchema.type) === "object" || Object.keys(outputProps).length > 0;
  const requiredOutputs = Array.isArray(outputSchema.required)
    ? outputSchema.required.map(String)
    : [];
  const outputFields: SkillOutputFieldForm[] = isObjectOutput
    ? Object.entries(outputProps).map(([name, raw]) => {
        const prop = asRecord(raw);
        const type = ["number", "boolean", "array", "object"].includes(stringOf(prop.type))
          ? stringOf(prop.type)
          : "string";
        return { name, type, required: requiredOutputs.includes(name) };
      })
    : [];

  const pricing = asRecord(version.pricingPolicy);
  const pricingExtra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(pricing)) {
    if (["points", "temperature", "model", "scene"].includes(key)) continue;
    pricingExtra[key] = value;
  }

  const bindings = asRecord(version.capabilityBindings);
  const bindingEntry = Object.entries(bindings)[0];
  let capabilityMode: SkillForm["capabilityMode"] = "scene";
  let capabilityScene = stringOf(pricing.scene) || "copy_generate";
  let capabilityKey = "";
  const bindingExtra: Record<string, unknown> = {};
  if (bindingEntry) {
    capabilityKey = bindingEntry[0];
    const value = asRecord(bindingEntry[1]);
    const capability = stringOf(value.capability);
    if (capability === "image.generate") capabilityMode = "image";
    else if (capability === "video.generate") capabilityMode = "video";
    else if (stringOf(value.scene)) capabilityScene = stringOf(value.scene);
    for (const [key, entryValue] of Object.entries(value)) {
      if (key === "capability") continue;
      if (capabilityMode === "scene" && key === "scene") continue;
      bindingExtra[key] = entryValue;
    }
  }

  const points = pricing.points;
  const temperature = pricing.temperature;

  return {
    ...EMPTY_SKILL_FORM,
    executorType: version.executorType || "atomic",
    processorKey: version.processorKey,
    systemPrompt: version.systemPrompt,
    userPromptTemplate: version.userPromptTemplate,
    inputFields,
    outputMode: isObjectOutput ? "json" : "text",
    outputFields,
    capabilityMode,
    capabilityScene,
    capabilityKey,
    bindingExtra,
    pricingPoints: points === undefined || points === null ? "0" : String(points),
    temperature: temperature === undefined || temperature === null ? "" : String(temperature),
    pricingModel: stringOf(pricing.model),
    pricingExtra,
    billingKey: version.billingKey,
    timeoutMs: String(version.timeoutMs),
    maxAttempts: String(version.maxAttempts),
  };
}

function capabilityBindingsOf(form: SkillForm): Record<string, unknown> {
  if (form.executorType === "builtin_processor") return {};
  const scene = form.capabilityScene.trim() || "copy_generate";
  const fallbackKey =
    form.capabilityMode === "scene"
      ? scene.startsWith("vision")
        ? "vision"
        : "copy"
      : form.capabilityMode;
  const key = form.capabilityKey.trim() || fallbackKey;
  const value: Record<string, unknown> = { ...form.bindingExtra };
  delete value.scene;
  delete value.capability;
  if (form.capabilityMode === "image") value.capability = "image.generate";
  else if (form.capabilityMode === "video") value.capability = "video.generate";
  else value.scene = scene;
  return { [key]: value };
}

function pricingPolicyOf(form: SkillForm): Record<string, unknown> {
  const policy: Record<string, unknown> = { ...form.pricingExtra };
  delete policy.points;
  delete policy.temperature;
  delete policy.model;
  delete policy.scene;
  const points = Number(form.pricingPoints.trim() || "0");
  if (Number.isFinite(points) && points > 0) policy.points = points;
  if (form.temperature.trim() !== "") {
    const temperature = Number(form.temperature.trim());
    if (Number.isFinite(temperature)) policy.temperature = temperature;
  }
  if (form.pricingModel.trim()) policy.model = form.pricingModel.trim();
  return policy;
}

export function skillContentOf(form: SkillForm) {
  const inputFields = form.inputFields
    .map((field) => ({ ...field, name: field.name.trim(), label: field.label.trim() }))
    .filter((field) => field.name);
  const seenInputs = new Set<string>();
  for (const field of inputFields) {
    if (!IDENTIFIER_PATTERN.test(field.name)) {
      throw new Error(`输入字段标识「${field.name}」需以字母或下划线开头，只能包含字母、数字、下划线`);
    }
    if (seenInputs.has(field.name)) throw new Error(`输入字段标识重复：${field.name}`);
    seenInputs.add(field.name);
  }
  const inputProps: Record<string, unknown> = {};
  const requiredInputs: string[] = [];
  for (const field of inputFields) {
    const prop: Record<string, unknown> = {};
    if (field.type === "number") prop.type = "number";
    else if (field.type === "boolean") prop.type = "boolean";
    else if (field.type === "array") prop.type = "array";
    else if (field.type === "object") prop.type = "object";
    else {
      prop.type = "string";
      if (field.type === "textarea" || field.type === "image" || field.type === "video") {
        prop["x-ui"] = field.type;
      }
    }
    if (field.label) prop.description = field.label;
    inputProps[field.name] = prop;
    if (field.required) requiredInputs.push(field.name);
  }
  const inputSchema: Record<string, unknown> = { type: "object", properties: inputProps };
  if (requiredInputs.length) inputSchema.required = requiredInputs;

  const outputSchema: Record<string, unknown> = {};
  if (form.outputMode === "json") {
    const outputFields = form.outputFields
      .map((field) => ({ ...field, name: field.name.trim() }))
      .filter((field) => field.name);
    if (!outputFields.length) throw new Error("结构化输出至少需要填写一个输出字段");
    const seenOutputs = new Set<string>();
    const outputProps: Record<string, unknown> = {};
    const requiredOutputs: string[] = [];
    for (const field of outputFields) {
      if (!IDENTIFIER_PATTERN.test(field.name)) {
        throw new Error(`输出字段名「${field.name}」需以字母或下划线开头，只能包含字母、数字、下划线`);
      }
      if (seenOutputs.has(field.name)) throw new Error(`输出字段名重复：${field.name}`);
      seenOutputs.add(field.name);
      outputProps[field.name] = {
        type: ["number", "boolean", "array", "object"].includes(field.type) ? field.type : "string",
      };
      if (field.required) requiredOutputs.push(field.name);
    }
    outputSchema.type = "object";
    outputSchema.properties = outputProps;
    if (requiredOutputs.length) outputSchema.required = requiredOutputs;
  }

  const pointsText = form.pricingPoints.trim();
  const points = pointsText === "" ? 0 : Number(pointsText);
  if (!Number.isFinite(points) || points < 0) throw new Error("每次执行扣点需为不小于 0 的数字");
  const temperatureText = form.temperature.trim();
  if (temperatureText !== "") {
    const temperature = Number(temperatureText);
    if (!Number.isFinite(temperature) || temperature < 0 || temperature > 1.5) {
      throw new Error("温度需在 0 到 1.5 之间（留空使用默认 0.4）");
    }
  }
  const timeoutMs = Number(form.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1000 || timeoutMs > 3600000) {
    throw new Error("超时需在 1000 ~ 3600000 毫秒之间");
  }
  const maxAttempts = Number(form.maxAttempts);
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) {
    throw new Error("最大重试需为 1 ~ 10 的整数");
  }
  if (form.executorType === "builtin_processor" && !form.processorKey.trim()) {
    throw new Error("请选择内置处理器");
  }

  return {
    executorType: form.executorType,
    systemPrompt: form.systemPrompt,
    userPromptTemplate: form.userPromptTemplate,
    inputSchema,
    outputSchema,
    capabilityBindings: capabilityBindingsOf(form),
    pricingPolicy: pricingPolicyOf(form),
    billingKey: form.billingKey.trim(),
    processorKey: form.processorKey.trim(),
    timeoutMs,
    maxAttempts,
  };
}

export function SkillFormFields({
  form,
  onChange,
  mode,
  options,
}: {
  form: SkillForm;
  onChange: Dispatch<SetStateAction<SkillForm>>;
  mode: "create" | "edit";
  options: SkillPlatformOptions | null;
}) {
  function patch(next: Partial<SkillForm>) {
    onChange((prev) => ({ ...prev, ...next }));
  }

  function updateInputField(index: number, next: Partial<SkillInputFieldForm>) {
    onChange((prev) => ({
      ...prev,
      inputFields: prev.inputFields.map((field, i) =>
        i === index ? { ...field, ...next } : field,
      ),
    }));
  }
  function addInputField() {
    onChange((prev) => ({
      ...prev,
      inputFields: [
        ...prev.inputFields,
        { name: "", label: "", type: "text", required: true },
      ],
    }));
  }
  function removeInputField(index: number) {
    onChange((prev) => ({
      ...prev,
      inputFields: prev.inputFields.filter((_, i) => i !== index),
    }));
  }
  function updateOutputField(index: number, next: Partial<SkillOutputFieldForm>) {
    onChange((prev) => ({
      ...prev,
      outputFields: prev.outputFields.map((field, i) =>
        i === index ? { ...field, ...next } : field,
      ),
    }));
  }
  function addOutputField() {
    onChange((prev) => ({
      ...prev,
      outputFields: [
        ...prev.outputFields,
        { name: "", type: "string", required: true },
      ],
    }));
  }
  function removeOutputField(index: number) {
    onChange((prev) => ({
      ...prev,
      outputFields: prev.outputFields.filter((_, i) => i !== index),
    }));
  }
  function appendToken(key: "systemPrompt" | "userPromptTemplate", token: string) {
    onChange((prev) => {
      const current = prev[key];
      const separator = current && !/\s$/.test(current) ? " " : "";
      const next = `${current}${separator}${token}`;
      return key === "systemPrompt"
        ? { ...prev, systemPrompt: next }
        : { ...prev, userPromptTemplate: next };
    });
  }

  const scenes: ScenarioSceneOption[] = options?.scenes?.length ? options.scenes : FALLBACK_SCENES;
  const billingTools: BillingToolOption[] = options?.billingTools ?? [];
  const processors: BuiltinProcessorOption[] = options?.builtinProcessors?.length
    ? options.builtinProcessors
    : FALLBACK_PROCESSORS;

  const sceneChoices = [...scenes];
  if (
    form.capabilityScene &&
    !sceneChoices.some((item) => item.scene === form.capabilityScene)
  ) {
    sceneChoices.push({
      scene: form.capabilityScene,
      label: form.capabilityScene,
      description: "",
      configured: false,
      configs: [],
    });
  }
  const configuredScenes = sceneChoices.filter((item) => item.configured);
  const unconfiguredScenes = sceneChoices.filter((item) => !item.configured);
  const chosenScene = sceneChoices.find((item) => item.scene === form.capabilityScene) ?? null;

  const billingKey = form.billingKey.trim();
  const billingChoices = [...billingTools];
  const hasCurrentBilling = billingKey !== "" && billingChoices.some((item) => item.tool === billingKey);
  const categories = optionsWithCurrent(SKILL_CATEGORY_OPTIONS, form.category);
  const executorValues = [
    { value: "atomic", label: "单步执行（调用一次大模型 / 生成能力，最常用）" },
    { value: "builtin_processor", label: "内置处理器（使用平台内置功能，如音频转写）" },
    ...(form.executorType === "sequence"
      ? [{ value: "sequence", label: "顺序编排（旧数据）" }]
      : []),
    ...(form.executorType === "composite_dag"
      ? [{ value: "composite_dag", label: "组合编排（旧数据）" }]
      : []),
  ];

  const namedInputs = form.inputFields
    .map((field) => field.name.trim())
    .filter(Boolean);

  return (
    <div className="grid gap-4">
      {mode === "create" ? (
        <FormSection title="基础信息" hint="给技能起个一看就懂的名字，方便在业务场景里选择。">
          <div className="grid gap-4 sm:grid-cols-2">
            <AdminField
              label="唯一标识"
              required
              hint="小写字母开头，只能包含小写字母、数字、下划线，创建后不可修改"
            >
              <input
                value={form.slug}
                onChange={(event) => patch({ slug: event.target.value })}
                className={inputClass}
                placeholder="例如：ecom_visual_copy"
              />
            </AdminField>
            <AdminField label="名称" required>
              <input
                value={form.name}
                onChange={(event) => patch({ name: event.target.value })}
                className={inputClass}
                placeholder="例如：电商视觉文案"
              />
            </AdminField>
            <AdminField label="分类">
              <select
                value={form.category}
                onChange={(event) => patch({ category: event.target.value })}
                className={inputClass}
              >
                {categories.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
            </AdminField>
            <AdminField label="描述">
              <input
                value={form.description}
                onChange={(event) => patch({ description: event.target.value })}
                className={inputClass}
                placeholder="这个技能是做什么的（可选）"
              />
            </AdminField>
          </div>
        </FormSection>
      ) : null}

      <FormSection title="执行方式" hint="绝大多数情况选「单步执行」即可。">
        <div className="grid gap-4 sm:grid-cols-2">
          <AdminField label="怎么执行">
            <select
              value={form.executorType}
              onChange={(event) => patch({ executorType: event.target.value })}
              className={inputClass}
            >
              {executorValues.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </AdminField>
          {form.executorType === "builtin_processor" ? (
            <AdminField label="使用哪个内置处理器" required>
              <select
                value={form.processorKey}
                onChange={(event) => patch({ processorKey: event.target.value })}
                className={inputClass}
              >
                <option value="">选择内置处理器…</option>
                {processors.map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.label}
                  </option>
                ))}
                {form.processorKey && !processors.some((item) => item.key === form.processorKey) ? (
                  <option value={form.processorKey}>{form.processorKey}（当前值）</option>
                ) : null}
              </select>
            </AdminField>
          ) : null}
        </div>
        {form.executorType === "builtin_processor" ? (
          <p className="mt-2 text-[12px] leading-5 text-[#7b8698]">
            内置处理器由平台代码实现，不需要写提示词；在下方「输入字段」声明它需要的数据即可（例如音频转写需要 sourceUrl）。
          </p>
        ) : null}
      </FormSection>

      {form.executorType !== "builtin_processor" ? (
        <>
          <FormSection
            title="调用能力"
            hint="选择这个技能运行时调用哪类模型或生成能力。"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <AdminField label="能力类型" required>
                <select
                  value={form.capabilityMode}
                  onChange={(event) =>
                    patch({
                      capabilityMode: event.target.value as SkillForm["capabilityMode"],
                      bindingExtra: {},
                    })
                  }
                  className={inputClass}
                >
                  <option value="scene">大模型对话（文案生成 / 图片理解等）</option>
                  <option value="image">文生图（异步图片生成）</option>
                  <option value="video">文生视频（异步视频生成）</option>
                </select>
              </AdminField>
              {form.capabilityMode === "scene" ? (
                <AdminField label="使用哪个场景能力" required>
                  <select
                    value={form.capabilityScene}
                    onChange={(event) => patch({ capabilityScene: event.target.value })}
                    className={inputClass}
                  >
                    {configuredScenes.length ? (
                      <optgroup label="已启用接口">
                        {configuredScenes.map((item) => (
                          <option key={item.scene} value={item.scene}>
                            {item.label}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                    {unconfiguredScenes.length ? (
                      <optgroup label="未启用接口（选了运行时可能报未配置）">
                        {unconfiguredScenes.map((item) => (
                          <option key={item.scene} value={item.scene}>
                            {item.label}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                  </select>
                </AdminField>
              ) : null}
            </div>
            {form.capabilityMode === "scene" ? (
              chosenScene?.configured ? (
                <p className="mt-2 text-[12px] leading-5 text-[#475467]">
                  {chosenScene.configs.length
                    ? `已启用接口：${chosenScene.configs
                        .map((config) => `${config.name}（${config.model || config.provider || "默认模型"}）`)
                        .join("、")}`
                    : "使用系统默认上游调用渠道"}
                  {chosenScene.description ? ` · ${chosenScene.description}` : ""}
                </p>
              ) : (
                <p className="mt-2 text-[12px] leading-5 text-[#b54708]">
                  该能力在「上游调用配置 → 调用渠道」里还没有启用渠道，发布后在运行时可能提示未配置。
                </p>
              )
            ) : (
              <p className="mt-2 text-[12px] leading-5 text-[#7b8698]">
                生图 / 生视频会创建异步生成任务，提示词里直接写清楚要生成什么内容即可；需要先在「上游调用配置 → 调用渠道」启用对应能力。
              </p>
            )}
          </FormSection>

          <FormSection
            title="提示词"
            hint="告诉模型要做什么。用户提示词里可以用 {{字段标识}} 引用下方输入字段的值。"
          >
            <div className="grid gap-3">
              <AdminField label="系统提示词（人设 / 规则）">
                <textarea
                  value={form.systemPrompt}
                  onChange={(event) => patch({ systemPrompt: event.target.value })}
                  className={textareaClass}
                  rows={3}
                  placeholder="例如：你是一位资深电商视觉文案，擅长写高转化主图文案。"
                />
              </AdminField>
              <FieldBlock
                label="用户提示词模板"
                hint="把输入字段插到合适位置，例如：请为 {{productName}} 写 3 条主图卖点，每条不超过 12 个字。"
              >
                <textarea
                  value={form.userPromptTemplate}
                  onChange={(event) => patch({ userPromptTemplate: event.target.value })}
                  className={textareaClass}
                  rows={5}
                  placeholder={"请根据以下信息创作：\n商品名称：{{productName}}\n商品图片：{{imageUrl}}"}
                />
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-[12px] text-[#7b8698]">点击插入变量：</span>
                  {namedInputs.length ? (
                    namedInputs.map((name) => (
                      <button
                        key={name}
                        type="button"
                        onClick={() => appendToken("userPromptTemplate", `{{${name}}}`)}
                        className="rounded-full border border-[#d3dbe7] bg-white px-2.5 py-1 font-mono text-[11px] text-[#2563eb] transition hover:bg-[#eff4ff]"
                      >
                        {`{{${name}}}`}
                      </button>
                    ))
                  ) : (
                    <span className="text-[12px] text-[#98a2b3]">
                      先在下方「输入字段」添加字段，这里就能一键插入变量
                    </span>
                  )}
                  <span className="text-[11.5px] text-[#7b8698]">
                    {"引用数据字典：{{dict.命名空间[字典标识].字段名}}"}
                  </span>
                </div>
              </FieldBlock>
            </div>
          </FormSection>

          <FormSection
            title="输入字段"
            hint="这个技能需要外部提供哪些数据？字段标识会成为提示词里的 {{字段标识}} 变量。"
            actions={
              <AdminButton size="sm" variant="ghost" onClick={addInputField}>
                添加字段
              </AdminButton>
            }
          >
            {form.inputFields.length ? (
              <div className="grid gap-2">
                <div className="hidden gap-2 px-1 text-[11.5px] text-[#7b8698] sm:grid-cols-[1fr_1.1fr_130px_64px_52px] sm:items-center">
                  <span>字段标识（英文）</span>
                  <span>显示名称（中文说明）</span>
                  <span>类型</span>
                  <span>必填</span>
                  <span />
                </div>
                {form.inputFields.map((field, index) => (
                  <div
                    key={index}
                    className="grid gap-2 rounded-lg border border-[#e4e9f2] bg-white p-2.5 sm:grid-cols-[1fr_1.1fr_130px_64px_52px] sm:items-center"
                  >
                    <input
                      value={field.name}
                      onChange={(event) => updateInputField(index, { name: event.target.value })}
                      className={`${inputClass} font-mono`}
                      placeholder="如 imageUrl"
                    />
                    <input
                      value={field.label}
                      onChange={(event) => updateInputField(index, { label: event.target.value })}
                      className={inputClass}
                      placeholder="如 商品图片"
                    />
                    <select
                      value={field.type}
                      onChange={(event) => updateInputField(index, { type: event.target.value })}
                      className={inputClass}
                    >
                      {INPUT_FIELD_TYPES.map((item) => (
                        <option key={item.value} value={item.value}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                    <CheckboxLabel
                      checked={field.required}
                      onChange={(checked) => updateInputField(index, { required: checked })}
                    >
                      必填
                    </CheckboxLabel>
                    <AdminButton
                      size="sm"
                      variant="text"
                      onClick={() => removeInputField(index)}
                    >
                      删除
                    </AdminButton>
                  </div>
                ))}
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-[#d3dbe7] bg-white px-3 py-4 text-center text-[12px] leading-5 text-[#7b8698]">
                {"还没有输入字段。不需要外部数据可以不添加；需要在提示词里用 {{productName}} 这类变量时，点右上角「添加字段」。"}
              </p>
            )}
          </FormSection>

          <FormSection
            title="输出结果"
            hint="模型返回什么格式？纯文本最省事；需要多个字段时选结构化 JSON。"
          >
            <div className="grid gap-3">
              <AdminField label="输出格式" required>
                <select
                  value={form.outputMode}
                  onChange={(event) =>
                    patch({ outputMode: event.target.value as SkillForm["outputMode"] })
                  }
                  className={inputClass}
                >
                  <option value="text">纯文本（模型直接返回文字，下游用 text 引用）</option>
                  <option value="json">结构化 JSON（返回多个字段，需在提示词里要求模型只输出 JSON）</option>
                </select>
              </AdminField>
              {form.outputMode === "text" ? (
                <p className="text-[12px] leading-5 text-[#7b8698]">
                  {"纯文本模式无需定义字段；下游步骤引用时字段路径填 "}
                  <code className="rounded bg-[#f2f4f7] px-1 py-0.5 font-mono text-[11px]">text</code>
                  。
                </p>
              ) : (
                <div className="grid gap-2">
                  {form.outputFields.map((field, index) => (
                    <div
                      key={index}
                      className="grid gap-2 rounded-lg border border-[#e4e9f2] bg-white p-2.5 sm:grid-cols-[1.2fr_150px_56px_52px] sm:items-center"
                    >
                      <input
                        value={field.name}
                        onChange={(event) =>
                          updateOutputField(index, { name: event.target.value })
                        }
                        className={`${inputClass} font-mono`}
                        placeholder="如 title"
                      />
                      <select
                        value={field.type}
                        onChange={(event) =>
                          updateOutputField(index, { type: event.target.value })
                        }
                        className={inputClass}
                      >
                        {OUTPUT_FIELD_TYPES.map((item) => (
                          <option key={item.value} value={item.value}>
                            {item.label}
                          </option>
                        ))}
                      </select>
                      <CheckboxLabel
                        checked={field.required}
                        onChange={(checked) => updateOutputField(index, { required: checked })}
                      >
                        必填
                      </CheckboxLabel>
                      <AdminButton
                        size="sm"
                        variant="text"
                        onClick={() => removeOutputField(index)}
                      >
                        删除
                      </AdminButton>
                    </div>
                  ))}
                  <div className="flex flex-wrap items-center gap-2">
                    <AdminButton size="sm" variant="ghost" onClick={addOutputField}>
                      添加输出字段
                    </AdminButton>
                    <span className="text-[12px] text-[#7b8698]">
                      {"提示词示例：只返回 JSON，格式：{\"title\":\"标题\",\"selling_points\":[\"卖点\"]}"}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </FormSection>
        </>
      ) : null}

      <FormSection title="计费与运行" hint="一般只需关注「每次执行扣点」，其余保持默认。">
        <div className="grid gap-4 sm:grid-cols-2">
          <AdminField
            label="计费方式"
            hint="默认按固定点数扣点即可；只有「扣点配置」里配置了工具时才选按矩阵扣点。"
          >
            <select
              value={billingKey}
              onChange={(event) => patch({ billingKey: event.target.value })}
              className={inputClass}
            >
              <option value="">按固定点数扣点（推荐）</option>
              {billingChoices.map((item) => (
                <option key={item.tool} value={item.tool}>
                  {item.label}（{item.points} 点 / 次）
                </option>
              ))}
              {billingKey && !hasCurrentBilling ? (
                <option value={billingKey}>{billingKey}（当前值）</option>
              ) : null}
            </select>
          </AdminField>
          {!billingKey ? (
            <AdminField label="每次执行扣点" hint="0 表示免费">
              <input
                value={form.pricingPoints}
                onChange={(event) => patch({ pricingPoints: event.target.value })}
                className={inputClass}
                inputMode="decimal"
                placeholder="0"
              />
            </AdminField>
          ) : null}
        </div>
        {!billingTools.length ? (
          <p className="mt-2 text-[12px] leading-5 text-[#7b8698]">
            「扣点配置」里暂时没有可用工具，所以这里保持按每次执行扣点即可。
          </p>
        ) : null}
        <details className="mt-3 rounded-lg border border-[#e4e9f2] bg-white px-3 py-2">
          <summary className="cursor-pointer select-none text-[12px] text-[#475467]">
            高级设置（可选：温度、指定模型、超时、重试次数）
          </summary>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <AdminField label="温度" hint="0 ~ 1.5，留空默认 0.4；越大越发散">
              <input
                value={form.temperature}
                onChange={(event) => patch({ temperature: event.target.value })}
                className={inputClass}
                inputMode="decimal"
                placeholder="默认 0.4"
              />
            </AdminField>
            <AdminField label="指定模型" hint="留空则使用场景能力默认配置的模型">
              <input
                value={form.pricingModel}
                onChange={(event) => patch({ pricingModel: event.target.value })}
                className={`${inputClass} font-mono`}
                placeholder="留空自动"
              />
            </AdminField>
            <AdminField label="超时（毫秒）">
              <input
                value={form.timeoutMs}
                onChange={(event) => patch({ timeoutMs: event.target.value })}
                className={inputClass}
                inputMode="numeric"
              />
            </AdminField>
            <AdminField label="最大重试次数">
              <input
                value={form.maxAttempts}
                onChange={(event) => patch({ maxAttempts: event.target.value })}
                className={inputClass}
                inputMode="numeric"
              />
            </AdminField>
          </div>
        </details>
      </FormSection>
    </div>
  );
}

export type SkillMetaForm = {
  name: string;
  category: string;
  description: string;
};

export const EMPTY_SKILL_META_FORM: SkillMetaForm = {
  name: "",
  category: "",
  description: "",
};

export function SkillMetaFields({
  form,
  onChange,
}: {
  form: SkillMetaForm;
  onChange: (form: SkillMetaForm) => void;
}) {
  function patch(next: Partial<SkillMetaForm>) {
    onChange({ ...form, ...next });
  }
  const categories = optionsWithCurrent(SKILL_CATEGORY_OPTIONS, form.category);
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <AdminField label="名称" required>
          <input
            value={form.name}
            onChange={(event) => patch({ name: event.target.value })}
            className={inputClass}
            placeholder="电商视觉文案"
          />
        </AdminField>
        <AdminField label="分类" hint="留空时保存为 copy">
          <select
            value={form.category}
            onChange={(event) => patch({ category: event.target.value })}
            className={inputClass}
          >
            <option value="">未设置（默认 copy）</option>
            {categories.map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </select>
        </AdminField>
      </div>
      <AdminField label="描述">
        <textarea
          value={form.description}
          onChange={(event) => patch({ description: event.target.value })}
          className={textareaClass}
          rows={3}
        />
      </AdminField>
    </div>
  );
}

/* ---------------- Scenario ---------------- */

export type StepInputSource = {
  kind: "input" | "step" | "literal";
  field: string;
  stepKey: string;
  path: string;
  value: string;
};

export type StepInputBinding = {
  target: string;
  source: StepInputSource;
};

export type ScenarioStepForm = {
  stepKey: string;
  skillSlug: string;
  skillVersion: string;
  bindings: StepInputBinding[];
  extraInputs: Record<string, unknown>;
  dependsOn: string[];
  when?: Record<string, unknown>;
  loop?: Record<string, unknown>;
};

export type ScenarioForm = {
  slug: string;
  title: string;
  subtitle: string;
  category: string;
  memberLevelMin: string;
  sort: string;
  legacyPaths: string[];
  executionMode: string;
  maxPoints: string;
  steps: ScenarioStepForm[];
};

export type ScenarioMetaForm = {
  title: string;
  subtitle: string;
  category: string;
  memberLevelMin: string;
  sort: string;
  legacyPaths: string[];
};

export function emptyScenarioStep(index: number): ScenarioStepForm {
  return {
    stepKey: `step${index}`,
    skillSlug: "",
    skillVersion: "",
    bindings: [],
    extraInputs: {},
    dependsOn: [],
  };
}

export function emptyScenarioForm(withFirstStep = false): ScenarioForm {
  return {
    slug: "",
    title: "",
    subtitle: "",
    category: "电商",
    memberLevelMin: "0",
    sort: "0",
    legacyPaths: [],
    executionMode: "sequence",
    maxPoints: "0",
    steps: withFirstStep ? [emptyScenarioStep(1)] : [],
  };
}

export function emptyScenarioMetaForm(): ScenarioMetaForm {
  return {
    title: "",
    subtitle: "",
    category: "",
    memberLevelMin: "0",
    sort: "0",
    legacyPaths: [],
  };
}

type SkillInputProp = { name: string; label: string; required: boolean };

function inputPropsOf(version: SkillVersionAdminItem | null): SkillInputProp[] {
  if (!version) return [];
  const schema = asRecord(version.inputSchema);
  const properties = asRecord(schema.properties);
  const required = Array.isArray(schema.required) ? schema.required.map(String) : [];
  return Object.entries(properties).map(([name, raw]) => {
    const prop = asRecord(raw);
    return {
      name,
      label: stringOf(prop.description) || stringOf(prop.title),
      required: required.includes(name),
    };
  });
}

function outputPathsOf(version: SkillVersionAdminItem | null): string[] {
  if (!version) return ["text"];
  const schema = asRecord(version.outputSchema);
  const properties = asRecord(schema.properties);
  const keys = Object.keys(properties);
  return keys.length ? keys : ["text"];
}

function defaultBindingsOf(version: SkillVersionAdminItem): StepInputBinding[] {
  return inputPropsOf(version).map((prop) => ({
    target: prop.name,
    source: { kind: "input", field: prop.name, stepKey: "", path: "", value: "" },
  }));
}

function syncBindingsOf(step: ScenarioStepForm, props: SkillInputProp[]): StepInputBinding[] {
  const existing = new Map(step.bindings.map((binding) => [binding.target, binding]));
  return props.map((prop) => {
    const found = existing.get(prop.name);
    if (found) return found;
    return {
      target: prop.name,
      source: { kind: "input" as const, field: prop.name, stepKey: "", path: "", value: "" },
    };
  });
}

export function scenarioFormOf(version: ScenarioVersionAdminItem): ScenarioForm {
  const rawSteps = Array.isArray(version.stepsConfig) ? version.stepsConfig : [];
  const steps: ScenarioStepForm[] = rawSteps.map((raw, index) => {
    const step = asRecord(raw);
    const inputs = asRecord(step.inputs);
    const bindings: StepInputBinding[] = [];
    const extraInputs: Record<string, unknown> = {};
    for (const [target, value] of Object.entries(inputs)) {
      if (typeof value === "string") {
        const trimmed = value.trim();
        const inputMatch = /^\$input\.(.+)$/.exec(trimmed);
        const stepMatch = /^\$steps\.([a-z][a-z0-9_]{0,63})\.(.+)$/.exec(trimmed);
        if (inputMatch) {
          bindings.push({
            target,
            source: { kind: "input", field: inputMatch[1] ?? "", stepKey: "", path: "", value: "" },
          });
          continue;
        }
        if (stepMatch) {
          bindings.push({
            target,
            source: {
              kind: "step",
              field: "",
              stepKey: stepMatch[1] ?? "",
              path: stepMatch[2] ?? "",
              value: "",
            },
          });
          continue;
        }
        bindings.push({
          target,
          source: { kind: "literal", field: "", stepKey: "", path: "", value },
        });
      } else {
        extraInputs[target] = value;
      }
    }
    return {
      stepKey: stringOf(step.stepKey) || `step${index + 1}`,
      skillSlug: stringOf(step.skillSlug),
      skillVersion:
        step.skillVersion === undefined || step.skillVersion === null
          ? ""
          : String(step.skillVersion),
      bindings,
      extraInputs,
      dependsOn: Array.isArray(step.dependsOn) ? step.dependsOn.map(String) : [],
      when:
        step.when && typeof step.when === "object" && !Array.isArray(step.when)
          ? (step.when as Record<string, unknown>)
          : undefined,
      loop:
        step.loop && typeof step.loop === "object" && !Array.isArray(step.loop)
          ? (step.loop as Record<string, unknown>)
          : undefined,
    };
  });
  return {
    ...emptyScenarioForm(),
    executionMode: version.executionMode || "sequence",
    maxPoints: String(version.maxPoints ?? 0),
    steps,
  };
}

export function scenarioContentOf(form: ScenarioForm) {
  if (!form.steps.length) throw new Error("请至少添加一个步骤");
  const seen = new Set<string>();
  const steps = form.steps.map((step, index) => {
    const stepKey = step.stepKey.trim();
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(stepKey)) {
      throw new Error(
        `第 ${index + 1} 个步骤的标识需以小写字母开头，只能包含小写字母、数字、下划线`,
      );
    }
    if (seen.has(stepKey)) throw new Error(`步骤标识重复：${stepKey}`);
    seen.add(stepKey);
    if (!step.skillSlug.trim()) throw new Error(`请为步骤 ${stepKey} 选择技能`);
    const skillVersion = Number(step.skillVersion);
    if (!Number.isInteger(skillVersion) || skillVersion <= 0) {
      throw new Error(`请为步骤 ${stepKey} 选择技能版本`);
    }
    const inputs: Record<string, unknown> = { ...step.extraInputs };
    for (const binding of step.bindings) {
      const target = binding.target.trim();
      if (!target) continue;
      const source = binding.source;
      if (source.kind === "input") {
        const field = source.field.trim();
        if (!field) throw new Error(`步骤 ${stepKey} 的输入「${target}」还没有选择场景输入字段`);
        if (!/^[a-zA-Z0-9_.]+$/.test(field)) {
          throw new Error(
            `步骤 ${stepKey} 的场景输入字段「${field}」只能用字母、数字、下划线和点`,
          );
        }
        inputs[target] = `$input.${field}`;
      } else if (source.kind === "step") {
        const upstream = source.stepKey.trim();
        if (!upstream) throw new Error(`步骤 ${stepKey} 的输入「${target}」还没有选择上游步骤`);
        if (upstream === stepKey) {
          throw new Error(`步骤 ${stepKey} 的输入「${target}」不能引用自己`);
        }
        const path = source.path.trim() || "text";
        inputs[target] = `$steps.${upstream}.${path}`;
      } else {
        inputs[target] = source.value;
      }
    }
    const output: Record<string, unknown> = {
      stepKey,
      skillSlug: step.skillSlug.trim(),
      skillVersion,
      inputs,
    };
    if (form.executionMode === "composite_dag") {
      output.dependsOn = step.dependsOn
        .map((item) => item.trim())
        .filter((item) => item && item !== stepKey);
    }
    if (step.when) output.when = step.when;
    if (step.loop) output.loop = step.loop;
    return output;
  });
  const maxPoints = Number(form.maxPoints);
  return {
    executionMode: form.executionMode,
    maxPoints: Number.isFinite(maxPoints) && maxPoints > 0 ? maxPoints : 0,
    stepsConfig: steps,
  };
}

function LegacyPathSelector({
  value,
  onChange,
}: {
  value: string[];
  onChange: (next: string[]) => void;
}) {
  const [customPath, setCustomPath] = useState("");
  const known = LEGACY_PATH_OPTIONS.map((item) => item.path);
  const extras = value.filter((path) => !known.includes(path));

  function toggle(path: string, checked: boolean) {
    if (checked) onChange([...value.filter((item) => item !== path), path]);
    else onChange(value.filter((item) => item !== path));
  }
  function addCustom() {
    const next = customPath.trim();
    if (!next) return;
    if (!value.includes(next)) onChange([...value, next]);
    setCustomPath("");
  }

  return (
    <div className="grid gap-2">
      <p className="text-[12px] leading-5 text-[#7b8698]">
        勾选后，访问对应的旧工具页面会自动跳转到这个场景（已发布场景立即生效）。
      </p>
      <div className="grid gap-1.5 sm:grid-cols-2">
        {LEGACY_PATH_OPTIONS.map((option) => (
          <CheckboxLabel
            key={option.path}
            checked={value.includes(option.path)}
            onChange={(checked) => toggle(option.path, checked)}
          >
            <span>{option.label}</span>
            <span className="font-mono text-[11px] text-[#7b8698]">{option.path}</span>
          </CheckboxLabel>
        ))}
        {extras.map((path) => (
          <CheckboxLabel key={path} checked onChange={() => toggle(path, false)}>
            <span className="font-mono text-[11px]">{path}</span>
          </CheckboxLabel>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={customPath}
          onChange={(event) => setCustomPath(event.target.value)}
          className={`${inputClass} w-[280px]`}
          placeholder="其他旧路径，如 /console/tools/xxx"
        />
        <AdminButton size="sm" variant="ghost" onClick={addCustom}>
          添加
        </AdminButton>
      </div>
    </div>
  );
}

export function ScenarioMetaFields({
  form,
  onChange,
}: {
  form: ScenarioMetaForm;
  onChange: (form: ScenarioMetaForm) => void;
}) {
  function patch(next: Partial<ScenarioMetaForm>) {
    onChange({ ...form, ...next });
  }
  const categories = optionsWithCurrent(SCENARIO_CATEGORY_OPTIONS, form.category);
  const levels = optionsWithCurrent(["0", "1", "2", "3"], form.memberLevelMin);
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <AdminField label="标题" required>
          <input
            value={form.title}
            onChange={(event) => patch({ title: event.target.value })}
            className={inputClass}
            placeholder="电商主图套装"
          />
        </AdminField>
        <AdminField label="副标题">
          <input
            value={form.subtitle}
            onChange={(event) => patch({ subtitle: event.target.value })}
            className={inputClass}
          />
        </AdminField>
        <AdminField label="分类">
          <select
            value={form.category}
            onChange={(event) => patch({ category: event.target.value })}
            className={inputClass}
          >
            <option value="">未设置</option>
            {categories.map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </select>
        </AdminField>
        <AdminField
          label="最低会员等级"
          hint="前台目录目前只展示 0（所有登录用户可见）的场景"
        >
          <select
            value={form.memberLevelMin}
            onChange={(event) => patch({ memberLevelMin: event.target.value })}
            className={inputClass}
          >
            {levels.map((level) => (
              <option key={level} value={level}>
                {level === "0" ? "0 · 所有登录用户可见" : `${level} · 会员等级 ${level} 及以上（前台暂不展示）`}
              </option>
            ))}
          </select>
        </AdminField>
      </div>
      <details className="rounded-lg border border-[#e4e9f2] bg-[#fbfcfe] px-3 py-2">
        <summary className="cursor-pointer select-none text-[12px] text-[#475467]">
          高级设置（排序、旧工具路径映射）
        </summary>
        <div className="mt-3 grid gap-4">
          <AdminField label="排序" hint="数值越大在前台越靠前">
            <input
              value={form.sort}
              onChange={(event) => patch({ sort: event.target.value })}
              className={inputClass}
              inputMode="numeric"
            />
          </AdminField>
          <LegacyPathSelector
            value={form.legacyPaths}
            onChange={(legacyPaths) => patch({ legacyPaths })}
          />
        </div>
      </details>
    </div>
  );
}

function InputSourceFieldPicker({
  value,
  choices,
  onChange,
}: {
  value: string;
  choices: { name: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const known = choices.some((item) => item.name === value);
  return (
    <>
      <select
        value={known ? value : "__custom__"}
        onChange={(event) => {
          const next = event.target.value;
          onChange(next === "__custom__" ? "" : next);
        }}
        className={`${inputClass} min-w-[190px] flex-1`}
      >
        {choices.map((item) => (
          <option key={item.name} value={item.name}>
            {item.label === item.name ? item.name : `${item.label}（${item.name}）`}
          </option>
        ))}
        <option value="__custom__">自定义字段…</option>
      </select>
      {!known ? (
        <input
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className={`${inputClass} min-w-[140px] flex-1`}
          placeholder="输入字段名，如 productName"
        />
      ) : null}
    </>
  );
}

function OutputPathPicker({
  value,
  paths,
  onChange,
}: {
  value: string;
  paths: string[];
  onChange: (value: string) => void;
}) {
  const options = [...paths];
  if (value && !options.includes(value)) options.push(value);
  const known = options.includes(value);
  return (
    <>
      <select
        value={known ? value : "__custom__"}
        onChange={(event) => {
          const next = event.target.value;
          onChange(next === "__custom__" ? "" : next);
        }}
        className={`${inputClass} min-w-[160px] flex-1`}
        disabled={!paths.length}
      >
        {!paths.length ? <option value="">先选择上游步骤</option> : null}
        {options.map((path) => (
          <option key={path} value={path}>
            {path === "text" ? "text（步骤文本结果）" : path}
          </option>
        ))}
        {paths.length ? <option value="__custom__">自定义字段路径…</option> : null}
      </select>
      {paths.length && !known ? (
        <input
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className={`${inputClass} min-w-[120px] flex-1`}
          placeholder="字段路径，如 text"
        />
      ) : null}
    </>
  );
}

export function ScenarioFormFields({
  form,
  onChange,
  mode,
  skills,
  onOpenSkills,
}: {
  form: ScenarioForm;
  onChange: Dispatch<SetStateAction<ScenarioForm>>;
  mode: "create" | "edit";
  skills: SkillAdminItem[];
  onOpenSkills?: () => void;
}) {
  const [details, setDetails] = useState<Record<string, SkillAdminDetail>>({});
  const requestedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const slugs = [...new Set(form.steps.map((step) => step.skillSlug).filter(Boolean))];
    for (const slug of slugs) {
      if (requestedRef.current.has(slug)) continue;
      const item = skills.find((skill) => skill.slug === slug);
      if (!item) continue;
      requestedRef.current.add(slug);
      void fetchAdminSkillDetail(item.id)
        .then((detail) => {
          setDetails((prev) => (prev[slug] ? prev : { ...prev, [slug]: detail }));
        })
        .catch(() => {
          requestedRef.current.delete(slug);
        });
    }
  }, [form.steps, skills]);

  function patch(next: Partial<ScenarioForm>) {
    onChange((prev) => ({ ...prev, ...next }));
  }

  function patchStep(index: number, next: Partial<ScenarioStepForm>) {
    onChange((prev) => ({
      ...prev,
      steps: prev.steps.map((step, i) => (i === index ? { ...step, ...next } : step)),
    }));
  }

  function updateBinding(index: number, target: string, source: StepInputSource) {
    onChange((prev) => ({
      ...prev,
      steps: prev.steps.map((step, i) =>
        i === index
          ? {
              ...step,
              bindings: step.bindings.map((binding) =>
                binding.target === target ? { ...binding, source } : binding,
              ),
            }
          : step,
      ),
    }));
  }

  function removeBinding(index: number, target: string) {
    onChange((prev) => ({
      ...prev,
      steps: prev.steps.map((step, i) =>
        i === index
          ? { ...step, bindings: step.bindings.filter((binding) => binding.target !== target) }
          : step,
      ),
    }));
  }

  async function handleSkillChange(index: number, slug: string) {
    if (!slug) {
      patchStep(index, { skillSlug: "", skillVersion: "", bindings: [] });
      return;
    }
    patchStep(index, { skillSlug: slug, skillVersion: "", bindings: [] });
    const item = skills.find((skill) => skill.slug === slug);
    if (!item) return;
    let detail: SkillAdminDetail | null = details[slug] ?? null;
    if (!detail) {
      try {
        detail = await fetchAdminSkillDetail(item.id);
      } catch {
        return;
      }
    }
    const loadedDetail = detail;
    requestedRef.current.add(slug);
    setDetails((prev) => (prev[slug] ? prev : { ...prev, [slug]: loadedDetail }));
    const usable = loadedDetail.versions.filter((version) => version.status !== "draft");
    const active =
      usable.find((version) => version.version === loadedDetail.skill.activeVersion) ??
      usable[0] ??
      null;
    onChange((prev) => ({
      ...prev,
      steps: prev.steps.map((stepItem, i) =>
        i === index && stepItem.skillSlug === slug
          ? {
              ...stepItem,
              skillVersion: active ? String(active.version) : "",
              bindings: active ? defaultBindingsOf(active) : [],
            }
          : stepItem,
      ),
    }));
  }

  function handleVersionChange(index: number, versionText: string) {
    onChange((prev) => {
      const step = prev.steps[index];
      if (!step) return prev;
      const detail = details[step.skillSlug];
      const version = detail?.versions.find((item) => String(item.version) === versionText) ?? null;
      const nextStep: ScenarioStepForm = version
        ? { ...step, skillVersion: versionText, bindings: syncBindingsOf(step, inputPropsOf(version)) }
        : { ...step, skillVersion: versionText };
      return {
        ...prev,
        steps: prev.steps.map((item, i) => (i === index ? nextStep : item)),
      };
    });
  }

  function renameStepKey(index: number, nextKey: string) {
    onChange((prev) => {
      const oldKey = prev.steps[index]?.stepKey ?? "";
      const steps = prev.steps.map((step, i) => {
        if (i === index) return { ...step, stepKey: nextKey };
        const dependsOn = step.dependsOn.map((key) => (key === oldKey ? nextKey : key));
        const bindings = step.bindings.map((binding) =>
          binding.source.kind === "step" && binding.source.stepKey === oldKey
            ? { ...binding, source: { ...binding.source, stepKey: nextKey } }
            : binding,
        );
        return { ...step, dependsOn, bindings };
      });
      return { ...prev, steps };
    });
  }

  function addStep() {
    onChange((prev) => {
      const used = new Set(prev.steps.map((step) => step.stepKey));
      let n = prev.steps.length + 1;
      while (used.has(`step${n}`)) n += 1;
      return { ...prev, steps: [...prev.steps, emptyScenarioStep(n)] };
    });
  }

  function removeStep(index: number) {
    onChange((prev) => {
      const removedKey = prev.steps[index]?.stepKey ?? "";
      const fallbackSource = (target: string): StepInputSource => ({
        kind: "input",
        field: target,
        stepKey: "",
        path: "",
        value: "",
      });
      const steps = prev.steps
        .filter((_, i) => i !== index)
        .map((step) => {
          let next = step;
          if (next.dependsOn.includes(removedKey)) {
            next = { ...next, dependsOn: next.dependsOn.filter((key) => key !== removedKey) };
          }
          if (
            next.bindings.some(
              (binding) => binding.source.kind === "step" && binding.source.stepKey === removedKey,
            )
          ) {
            next = {
              ...next,
              bindings: next.bindings.map((binding) =>
                binding.source.kind === "step" && binding.source.stepKey === removedKey
                  ? { ...binding, source: fallbackSource(binding.target) }
                  : binding,
              ),
            };
          }
          return next;
        });
      return { ...prev, steps };
    });
  }

  function toggleDependsOn(index: number, depKey: string, checked: boolean) {
    onChange((prev) => ({
      ...prev,
      steps: prev.steps.map((step, i) => {
        if (i !== index) return step;
        const dependsOn = checked
          ? [...new Set([...step.dependsOn, depKey])]
          : step.dependsOn.filter((key) => key !== depKey);
        return { ...step, dependsOn };
      }),
    }));
  }

  const categories = optionsWithCurrent(SCENARIO_CATEGORY_OPTIONS, form.category);
  const levels = optionsWithCurrent(["0", "1", "2", "3"], form.memberLevelMin);

  const presetNames = FIELD_PRESETS.map((item) => item.name);
  const usedFieldNames = new Set<string>();
  for (const step of form.steps) {
    for (const binding of step.bindings) {
      if (binding.source.kind === "input" && binding.source.field.trim()) {
        usedFieldNames.add(binding.source.field.trim());
      }
    }
  }
  const scenarioFieldChoices = [
    ...FIELD_PRESETS.map((item) => ({ name: item.name, label: item.label })),
    ...[...usedFieldNames]
      .filter((name) => !presetNames.includes(name))
      .sort()
      .map((name) => ({ name, label: FIELD_LABELS[name] ?? name })),
  ];

  const scenarioInputs = new Map<string, string>();
  for (const step of form.steps) {
    for (const binding of step.bindings) {
      if (binding.source.kind === "input" && binding.source.field.trim()) {
        const name = binding.source.field.trim();
        scenarioInputs.set(name, FIELD_LABELS[name] ?? name);
      }
    }
  }

  return (
    <div className="grid gap-4">
      {mode === "create" ? (
        <>
          <FormSection title="基础信息" hint="用户在前台「场景方案」里看到的就是这里填的标题和分类。">
            <div className="grid gap-4 sm:grid-cols-2">
              <AdminField
                label="唯一标识"
                required
                hint="小写字母开头，只能包含小写字母、数字、下划线，创建后不可修改"
              >
                <input
                  value={form.slug}
                  onChange={(event) => patch({ slug: event.target.value })}
                  className={inputClass}
                  placeholder="例如：ecom_main_set"
                />
              </AdminField>
              <AdminField label="标题" required>
                <input
                  value={form.title}
                  onChange={(event) => patch({ title: event.target.value })}
                  className={inputClass}
                  placeholder="电商主图套装"
                />
              </AdminField>
              <AdminField label="副标题">
                <input
                  value={form.subtitle}
                  onChange={(event) => patch({ subtitle: event.target.value })}
                  className={inputClass}
                  placeholder="一句话说明这个场景能做什么（可选）"
                />
              </AdminField>
              <AdminField label="分类">
                <select
                  value={form.category}
                  onChange={(event) => patch({ category: event.target.value })}
                  className={inputClass}
                >
                  {categories.map((category) => (
                    <option key={category} value={category}>
                      {category}
                    </option>
                  ))}
                </select>
              </AdminField>
            </div>
          </FormSection>
          <details className="rounded-xl border border-[#e4e9f2] bg-[#fbfcfe] px-3.5 py-2.5">
            <summary className="cursor-pointer select-none text-[12.5px] font-medium text-[#475467]">
              高级设置（可选：最低会员等级、排序、旧工具路径映射）
            </summary>
            <div className="mt-3 grid gap-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <AdminField
                  label="最低会员等级"
                  hint="前台目录目前只展示 0（所有登录用户可见）的场景"
                >
                  <select
                    value={form.memberLevelMin}
                    onChange={(event) => patch({ memberLevelMin: event.target.value })}
                    className={inputClass}
                  >
                    {levels.map((level) => (
                      <option key={level} value={level}>
                        {level === "0"
                          ? "0 · 所有登录用户可见"
                          : `${level} · 会员等级 ${level} 及以上（前台暂不展示）`}
                      </option>
                    ))}
                  </select>
                </AdminField>
                <AdminField label="排序" hint="数值越大在前台越靠前">
                  <input
                    value={form.sort}
                    onChange={(event) => patch({ sort: event.target.value })}
                    className={inputClass}
                    inputMode="numeric"
                  />
                </AdminField>
              </div>
              <LegacyPathSelector
                value={form.legacyPaths}
                onChange={(legacyPaths) => patch({ legacyPaths })}
              />
            </div>
          </details>
        </>
      ) : null}

      <FormSection
        title="执行模式"
        hint="一般选「顺序执行」；需要并行或复杂依赖时再选「组合编排」。"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <AdminField label="执行模式">
            <select
              value={form.executionMode}
              onChange={(event) => patch({ executionMode: event.target.value })}
              className={inputClass}
            >
              <option value="sequence">顺序执行（按步骤从上到下依次运行，最常用）</option>
              <option value="composite_dag">组合编排（可设置步骤依赖、并行执行）</option>
              <option value="atomic">单步执行（只编排一个技能）</option>
            </select>
          </AdminField>
          <AdminField label="点数上限" hint="0 表示不限制">
            <input
              value={form.maxPoints}
              onChange={(event) => patch({ maxPoints: event.target.value })}
              className={inputClass}
              inputMode="numeric"
            />
          </AdminField>
        </div>
      </FormSection>

      <FormSection
        title="流程步骤"
        hint="每个步骤选择 1 个已发布的技能，再告诉它每一步的数据从哪里来。"
        actions={
          <AdminButton size="sm" variant="ghost" onClick={addStep}>
            添加步骤
          </AdminButton>
        }
      >
        {form.steps.length ? (
          <div className="grid gap-3">
            {form.steps.map((step, index) => {
              const detail = details[step.skillSlug];
              const versions = detail
                ? detail.versions.filter((version) => version.status !== "draft")
                : [];
              const selectedVersion =
                detail?.versions.find((version) => String(version.version) === step.skillVersion) ??
                null;
              const inputProps = inputPropsOf(selectedVersion);
              const inputInfo = new Map(inputProps.map((prop) => [prop.name, prop]));
              const otherSteps = form.steps.filter((_, i) => i !== index);
              const upstreamPaths = (depKey: string) => {
                const depStep = otherSteps.find((item) => item.stepKey === depKey);
                if (!depStep) return [];
                const depDetail = details[depStep.skillSlug];
                const depVersion =
                  depDetail?.versions.find(
                    (version) => String(version.version) === depStep.skillVersion,
                  ) ?? null;
                return outputPathsOf(depVersion);
              };
              const selectedSkillExists = skills.some((item) => item.slug === step.skillSlug);
              return (
                <div key={index} className="rounded-xl border border-[#e4e9f2] bg-white p-3.5">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-[#eff4ff] px-2.5 py-1 text-[11.5px] font-medium text-[#2563eb]">
                        步骤 {index + 1}
                      </span>
                      <span className="text-[12px] text-[#475467]">步骤标识</span>
                      <input
                        value={step.stepKey}
                        onChange={(event) => renameStepKey(index, event.target.value)}
                        className={`${inputClass} w-[150px] font-mono`}
                        placeholder="step1"
                      />
                    </div>
                    <AdminButton
                      size="sm"
                      variant="text"
                      onClick={() => removeStep(index)}
                    >
                      删除步骤
                    </AdminButton>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <FieldBlock
                      label="使用技能"
                      required
                      hint={
                        !skills.length ? (
                          <>
                            还没有技能。
                            {onOpenSkills ? (
                              <button
                                type="button"
                                onClick={onOpenSkills}
                                className="text-[#2563eb] hover:underline"
                              >
                                去「技能」页创建并发布
                              </button>
                            ) : (
                              "请先到「技能」页创建并发布。"
                            )}
                          </>
                        ) : (
                          "只列出已发布的技能可直接选择；未发布的技能需先发布。"
                        )
                      }
                    >
                      <select
                        value={step.skillSlug}
                        onChange={(event) => void handleSkillChange(index, event.target.value)}
                        className={inputClass}
                      >
                        <option value="">选择技能…</option>
                        {step.skillSlug && !selectedSkillExists ? (
                          <option value={step.skillSlug}>{step.skillSlug}（技能已不存在）</option>
                        ) : null}
                        {skills.map((item) => (
                          <option
                            key={item.id}
                            value={item.slug}
                            disabled={item.status !== "published" && item.slug !== step.skillSlug}
                          >
                            {item.name}（{item.slug}）
                            {item.status === "published" ? "" : " · 未发布"}
                          </option>
                        ))}
                      </select>
                    </FieldBlock>

                    <FieldBlock
                      label="技能版本"
                      required
                      hint={
                        detail && !versions.length && step.skillSlug
                          ? "该技能还没有已发布版本，请先到「技能」页把它发布。"
                          : "默认选当前生效版本；需要旧版时可以切换。"
                      }
                    >
                      <select
                        value={step.skillVersion}
                        onChange={(event) => handleVersionChange(index, event.target.value)}
                        disabled={!step.skillSlug}
                        className={inputClass}
                      >
                        <option value="">
                          {!step.skillSlug
                            ? "先选择技能"
                            : detail
                              ? versions.length
                                ? "选择版本…"
                                : "暂无已发布版本"
                              : "加载版本中…"}
                        </option>
                        {versions.map((version) => (
                          <option key={version.id} value={String(version.version)}>
                            v{version.version}
                            {version.version === detail?.skill.activeVersion ? " · 当前生效" : ""}
                            {version.status === "deprecated" ? " · 已弃用（仍可使用）" : ""}
                          </option>
                        ))}
                        {!detail && step.skillVersion ? (
                          <option value={step.skillVersion}>{`v${step.skillVersion}（当前值）`}</option>
                        ) : null}
                        {detail &&
                        step.skillVersion &&
                        !versions.some((version) => String(version.version) === step.skillVersion) ? (
                          <option value={step.skillVersion}>
                            {`v${step.skillVersion}（未发布，发布后才能使用）`}
                          </option>
                        ) : null}
                      </select>
                    </FieldBlock>
                  </div>

                  {selectedVersion ? (
                    <p className="mt-2 text-[11.5px] leading-5 text-[#7b8698]">
                      {`技能输入：${inputProps.length ? inputProps.map((prop) => prop.name).join("、") : "无"} ｜ 输出字段：${outputPathsOf(selectedVersion).join("、")}`}
                    </p>
                  ) : null}

                  <div className="mt-3">
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[12px] font-medium text-[#344054]">
                        输入数据来自哪里
                      </p>
                      <span className="text-[11.5px] text-[#7b8698]">
                        可选：用户在前台填写 / 上游步骤结果 / 固定文本
                      </span>
                    </div>
                    {step.bindings.length ? (
                      <div className="grid gap-2">
                        {step.bindings.map((binding) => {
                          const info = inputInfo.get(binding.target);
                          const source = binding.source;
                          const paths =
                            source.kind === "step" && source.stepKey
                              ? upstreamPaths(source.stepKey)
                              : [];
                          return (
                            <div
                              key={binding.target}
                              className="grid gap-2 rounded-lg border border-[#eef1f6] bg-[#fbfcfe] px-3 py-2.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="text-[12px] text-[#101828]">
                                  <span className="font-medium">
                                    {info?.label || binding.target}
                                  </span>
                                  {info?.label ? (
                                    <span className="ml-1 font-mono text-[11px] text-[#7b8698]">
                                      {binding.target}
                                    </span>
                                  ) : null}
                                  {info?.required ? (
                                    <span className="ml-1 text-[#d92d20]">*</span>
                                  ) : null}
                                </div>
                                {!info ? (
                                  <AdminButton
                                    size="sm"
                                    variant="text"
                                    onClick={() => removeBinding(index, binding.target)}
                                  >
                                    移除此输入
                                  </AdminButton>
                                ) : null}
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <select
                                  value={source.kind}
                                  onChange={(event) => {
                                    const kind = event.target.value as StepInputSource["kind"];
                                    if (kind === "input") {
                                      updateBinding(index, binding.target, {
                                        kind: "input",
                                        field: binding.target,
                                        stepKey: "",
                                        path: "",
                                        value: "",
                                      });
                                    } else if (kind === "step") {
                                      const firstStep = otherSteps[0]?.stepKey ?? "";
                                      const firstPaths = upstreamPaths(firstStep);
                                      updateBinding(index, binding.target, {
                                        kind: "step",
                                        field: "",
                                        stepKey: firstStep,
                                        path: firstPaths.includes("text")
                                          ? "text"
                                          : (firstPaths[0] ?? "text"),
                                        value: "",
                                      });
                                    } else {
                                      updateBinding(index, binding.target, {
                                        kind: "literal",
                                        field: "",
                                        stepKey: "",
                                        path: "",
                                        value: source.kind === "literal" ? source.value : "",
                                      });
                                    }
                                  }}
                                  className={`${inputClass} w-[220px]`}
                                >
                                  <option value="input">用户在前台填写</option>
                                  <option value="step">用上游步骤的结果</option>
                                  <option value="literal">固定文本</option>
                                </select>
                                {source.kind === "input" ? (
                                  <InputSourceFieldPicker
                                    value={source.field}
                                    choices={scenarioFieldChoices}
                                    onChange={(field) =>
                                      updateBinding(index, binding.target, {
                                        ...source,
                                        field,
                                      })
                                    }
                                  />
                                ) : null}
                                {source.kind === "step" ? (
                                  <>
                                    <select
                                      value={source.stepKey}
                                      onChange={(event) => {
                                        const nextKey = event.target.value;
                                        const nextPaths = upstreamPaths(nextKey);
                                        updateBinding(index, binding.target, {
                                          ...source,
                                          stepKey: nextKey,
                                          path: nextPaths.includes("text")
                                            ? "text"
                                            : (nextPaths[0] ?? "text"),
                                        });
                                      }}
                                      className={`${inputClass} w-[170px]`}
                                    >
                                      <option value="">
                                        {otherSteps.length ? "选择上游步骤…" : "没有其他步骤"}
                                      </option>
                                      {otherSteps.map((other) => (
                                        <option key={other.stepKey} value={other.stepKey}>
                                          {other.stepKey || "未命名步骤"}
                                        </option>
                                      ))}
                                    </select>
                                    <OutputPathPicker
                                      value={source.path}
                                      paths={paths}
                                      onChange={(path) =>
                                        updateBinding(index, binding.target, { ...source, path })
                                      }
                                    />
                                  </>
                                ) : null}
                                {source.kind === "literal" ? (
                                  <input
                                    value={source.value}
                                    onChange={(event) =>
                                      updateBinding(index, binding.target, {
                                        ...source,
                                        value: event.target.value,
                                      })
                                    }
                                    className={`${inputClass} min-w-[220px] flex-1`}
                                    placeholder="输入固定内容"
                                  />
                                ) : null}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="rounded-lg border border-dashed border-[#d3dbe7] bg-white px-3 py-3 text-[12px] leading-5 text-[#7b8698]">
                        {step.skillSlug
                          ? "该技能没有输入参数，无需配置。"
                          : "选择技能后会自动列出它需要的输入字段，并默认映射到同名场景输入。"}
                      </p>
                    )}
                  </div>

                  {form.executionMode === "composite_dag" ? (
                    <div className="mt-3">
                      <p className="mb-1.5 text-[12px] font-medium text-[#344054]">
                        执行时机（先完成哪些步骤再执行本步骤）
                      </p>
                      {otherSteps.length ? (
                        <div className="flex flex-wrap gap-3">
                          {otherSteps.map((other) => (
                            <CheckboxLabel
                              key={other.stepKey}
                              checked={step.dependsOn.includes(other.stepKey)}
                              onChange={(checked) =>
                                toggleDependsOn(index, other.stepKey, checked)
                              }
                            >
                              <span>{other.stepKey || "未命名步骤"}</span>
                            </CheckboxLabel>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[12px] text-[#7b8698]">只有一个步骤时无需设置依赖。</p>
                      )}
                      <p className="mt-1 text-[11.5px] leading-5 text-[#7b8698]">
                        不勾选表示入口步骤，可并发执行；带执行条件的步骤会自动依赖条件引用的步骤。
                      </p>
                    </div>
                  ) : null}

                  {step.when ? (
                    <p className="mt-2 text-[11.5px] text-[#7b8698]">
                      此步骤保留了原有的执行条件（when），保存时会一并保留。
                    </p>
                  ) : null}
                  {step.loop ? (
                    <p className="mt-1 text-[11.5px] text-[#7b8698]">
                      此步骤保留了原有的循环配置（loop），保存时会一并保留。
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="rounded-lg border border-dashed border-[#d3dbe7] bg-white px-3 py-5 text-center text-[12px] leading-5 text-[#7b8698]">
            还没有步骤。点击右上角「添加步骤」，选择技能并配置数据来源。
          </p>
        )}
      </FormSection>

      <div className="rounded-xl border border-[#dbe6ff] bg-[#f5f8ff] px-3.5 py-3 text-[12px] text-[#344054]">
        <p className="font-medium">前台会向用户收集这些输入：</p>
        {scenarioInputs.size ? (
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {[...scenarioInputs.entries()].map(([name, label]) => (
              <span
                key={name}
                className="rounded-full border border-[#c7d7fe] bg-white px-2.5 py-0.5 text-[11.5px]"
              >
                {label === name ? name : `${label}（${name}）`}
              </span>
            ))}
          </div>
        ) : (
          <p className="mt-1 leading-5 text-[#7b8698]">
            还没有任何输入来自「用户在前台填写」。如果所有输入都是固定文本或上游结果，前台就不会出现填写表单。
          </p>
        )}
      </div>
    </div>
  );
}

/* ---------------- Dictionary ---------------- */

export type DictionaryFieldForm = {
  key: string;
  value: string;
};

export type DictionaryForm = {
  namespace: string;
  key: string;
  label: string;
  description: string;
  schemaVersion: string;
  fields: DictionaryFieldForm[];
};

export const EMPTY_DICTIONARY_FORM: DictionaryForm = {
  namespace: "",
  key: "",
  label: "",
  description: "",
  schemaVersion: "1",
  fields: [{ key: "", value: "" }],
};

export function dictionaryDraftForm(version: {
  payload: unknown;
  schemaVersion: string;
}): DictionaryForm {
  const payload = asRecord(version.payload);
  const fields = Object.entries(payload).map(([key, value]) => ({
    key,
    value: typeof value === "string" ? value : JSON.stringify(value, null, 2),
  }));
  return {
    ...EMPTY_DICTIONARY_FORM,
    schemaVersion: version.schemaVersion || "1",
    fields: fields.length ? fields : [{ key: "", value: "" }],
  };
}

export function dictionaryPayloadOf(form: DictionaryForm): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const field of form.fields) {
    const key = field.key.trim();
    if (!key) continue;
    if (key in payload) throw new Error(`字典字段名重复：${key}`);
    const raw = field.value;
    const trimmed = raw.trim();
    if (
      (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
      (trimmed.startsWith("[") && trimmed.endsWith("]"))
    ) {
      try {
        payload[key] = JSON.parse(trimmed);
        continue;
      } catch {
        // 不是合法 JSON 时按普通文本保存
      }
    }
    payload[key] = raw;
  }
  if (!Object.keys(payload).length) throw new Error("字典内容至少需要一个字段");
  return payload;
}

export function DictionaryFormFields({
  form,
  onChange,
  mode,
}: {
  form: DictionaryForm;
  onChange: Dispatch<SetStateAction<DictionaryForm>>;
  mode: "create" | "edit";
}) {
  function patch(next: Partial<DictionaryForm>) {
    onChange((prev) => ({ ...prev, ...next }));
  }
  function updateField(index: number, next: Partial<DictionaryFieldForm>) {
    onChange((prev) => ({
      ...prev,
      fields: prev.fields.map((field, i) =>
        i === index ? { ...field, ...next } : field,
      ),
    }));
  }
  function addField() {
    onChange((prev) => ({ ...prev, fields: [...prev.fields, { key: "", value: "" }] }));
  }
  function removeField(index: number) {
    onChange((prev) => ({ ...prev, fields: prev.fields.filter((_, i) => i !== index) }));
  }
  function fillExample() {
    patch({
      namespace: "brand",
      key: "demo",
      label: "品牌资料示例",
      description: "示例：固定品牌信息，写文案时引用",
      fields: [
        { key: "brand_name", value: "山野咖啡" },
        { key: "slogan", value: "每天一杯好心情" },
        { key: "audience", value: "25-35 岁上班族" },
      ],
    });
  }

  const namespace = form.namespace.trim() || "命名空间";
  const dictKey = form.key.trim() || "字典标识";
  const firstField = form.fields.find((field) => field.key.trim())?.key.trim() || "字段名";
  const refExample = `{{dict.${namespace}[${dictKey}].${firstField}}}`;

  return (
    <div className="grid gap-4">
      {mode === "create" ? (
        <FormSection
          title="基础信息"
          hint="数据字典用来集中存放可复用的固定词句 / 资料（如品牌名、语气风格）。"
          actions={
            <AdminButton size="sm" variant="ghost" onClick={fillExample}>
              填入示例
            </AdminButton>
          }
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <AdminField
              label="命名空间"
              required
              hint="相当于分组名，小写字母、数字、下划线、点、短横线"
            >
              <input
                value={form.namespace}
                onChange={(event) => patch({ namespace: event.target.value })}
                className={inputClass}
                placeholder="例如：brand"
              />
            </AdminField>
            <AdminField
              label="字典标识"
              required
              hint="同一分组下的唯一标识（key）"
            >
              <input
                value={form.key}
                onChange={(event) => patch({ key: event.target.value })}
                className={inputClass}
                placeholder="例如：demo"
              />
            </AdminField>
            <AdminField label="名称">
              <input
                value={form.label}
                onChange={(event) => patch({ label: event.target.value })}
                className={inputClass}
                placeholder="例如：品牌资料"
              />
            </AdminField>
            <AdminField label="说明">
              <input
                value={form.description}
                onChange={(event) => patch({ description: event.target.value })}
                className={inputClass}
                placeholder="这个字典用来做什么（可选）"
              />
            </AdminField>
          </div>
        </FormSection>
      ) : null}

      <FormSection
        title="字典内容"
        hint="一行一个字段：左边是字段名（英文），右边是固定内容。"
        actions={
          <AdminButton size="sm" variant="ghost" onClick={addField}>
            添加字段
          </AdminButton>
        }
      >
        <div className="grid gap-2">
          <div className="hidden gap-2 px-1 text-[11.5px] text-[#7b8698] sm:grid-cols-[200px_1fr_52px] sm:items-start">
            <span>字段名（英文）</span>
            <span>内容</span>
            <span />
          </div>
          {form.fields.map((field, index) => (
            <div
              key={index}
              className="grid gap-2 rounded-lg border border-[#e4e9f2] bg-white p-2.5 sm:grid-cols-[200px_1fr_52px] sm:items-start"
            >
              <input
                value={field.key}
                onChange={(event) => updateField(index, { key: event.target.value })}
                className={`${inputClass} font-mono`}
                placeholder="如 brand_name"
              />
              <textarea
                value={field.value}
                onChange={(event) => updateField(index, { value: event.target.value })}
                className={`${textareaClass} min-h-[44px]`}
                rows={2}
                placeholder="如 山野咖啡"
              />
              <AdminButton size="sm" variant="text" onClick={() => removeField(index)}>
                删除
              </AdminButton>
            </div>
          ))}
        </div>
        <div className="mt-3 rounded-lg border border-[#dbe6ff] bg-[#f5f8ff] px-3 py-2 text-[12px] leading-5 text-[#344054]">
          <span className="text-[#475467]">在技能提示词里这样引用：</span>
          <code className="ml-1 rounded bg-white px-1.5 py-0.5 font-mono text-[11.5px] text-[#2563eb]">
            {refExample}
          </code>
          <p className="mt-1 text-[11.5px] text-[#7b8698]">
            使用时需要把该字典加入引用它的技能草稿并发布（在提示词模板里写上方的引用写法即可）。
          </p>
        </div>
      </FormSection>
    </div>
  );
}

export type DictionaryMetaForm = {
  label: string;
  description: string;
  sort: string;
};

export const EMPTY_DICTIONARY_META_FORM: DictionaryMetaForm = {
  label: "",
  description: "",
  sort: "0",
};

export function DictionaryMetaFields({
  form,
  onChange,
}: {
  form: DictionaryMetaForm;
  onChange: (form: DictionaryMetaForm) => void;
}) {
  function patch(next: Partial<DictionaryMetaForm>) {
    onChange({ ...form, ...next });
  }
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <AdminField label="名称">
          <input
            value={form.label}
            onChange={(event) => patch({ label: event.target.value })}
            className={inputClass}
            placeholder="例如：品牌资料"
          />
        </AdminField>
        <AdminField label="排序">
          <input
            value={form.sort}
            onChange={(event) => patch({ sort: event.target.value })}
            className={inputClass}
            inputMode="numeric"
          />
        </AdminField>
      </div>
      <AdminField label="说明">
        <textarea
          value={form.description}
          onChange={(event) => patch({ description: event.target.value })}
          className={textareaClass}
          rows={3}
        />
      </AdminField>
    </div>
  );
}
