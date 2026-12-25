import { chatCompletion, optionalScene, type ChatMessage } from "@/server/ai";
import { PlatformError } from "@/server/platform-error";
import { driveRun } from "@/server/runs/drive";
import type { RunSummary } from "@/server/runs/create";
import { createScenarioRun } from "@/server/scenarios/run";
import type { CatalogField } from "@/server/scenarios/catalog";

import { loadScenarioCandidate, recallScenarios, type AgentCatalogCandidate } from "./catalog";

const MAX_AGENT_STEPS = 8;
const MAX_MESSAGE = 2000;
const MAX_INPUT_LENGTH = 4000;

export type AgentPlanCandidate = {
  slug: string;
  title: string;
  subtitle: string;
  category: string;
  maxPoints: number;
  confidence: number;
  inputFields: CatalogField[];
};

export type AgentPlan = {
  intent: string;
  scenarioSlug: string;
  confidence: number;
  inputs: Record<string, string>;
  missingInputs: string[];
  missingLabels: string[];
  estimatedPoints: number;
  requiresConfirmation: true;
  notes: string[];
  candidates: AgentPlanCandidate[];
};

export type PlanScenarioInput = {
  userId: number;
  message: string;
  inputs?: Record<string, unknown>;
};

export type CreateAgentRunInput = {
  userId: number;
  scenarioSlug: string;
  inputs: Record<string, unknown>;
  idempotencyKey?: string;
};

function asInputObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringValue(value: unknown): string {
  if (typeof value === "string") return value.trim().slice(0, MAX_INPUT_LENGTH);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

function candidateOf(item: AgentCatalogCandidate): AgentPlanCandidate {
  return {
    slug: item.slug,
    title: item.title,
    subtitle: item.subtitle,
    category: item.category,
    maxPoints: item.maxPoints,
    confidence: item.confidence,
    inputFields: item.inputFields,
  };
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  const text = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

async function chooseWithModel(
  userId: number,
  message: string,
  candidates: AgentCatalogCandidate[],
): Promise<{ slug: string; confidence: number; inputs: Record<string, unknown> } | null> {
  if (!candidates.length) return null;
  const catalog = candidates
    .map(
      (item) =>
        `- ${item.slug}｜${item.title}｜${item.subtitle || item.category}｜输入：${item.inputFields
          .map((field) => `${field.name}(${field.label})`)
          .join("、") || "无"}`,
    )
    .join("\n");
  const messages: ChatMessage[] = [
    {
      role: "system",
      content: `你是电商创作场景的规划助理。只能从候选场景里选择一个，不允许编造场景 slug。
只输出一个 JSON 对象：{"scenarioSlug":"候选 slug","confidence":0.0-1.0,"inputs":{}}
inputs 只填写用户已明确给出的值，不要虚构商品图地址或卖点。
候选场景：
${catalog}`,
    },
    { role: "user", content: message },
  ];
  try {
    const raw = await optionalScene(
      "agent_planner",
      (config, report) =>
        chatCompletion(config, messages, {
          json: true,
          temperature: 0.2,
          onUsage: report,
        }),
      { userId, capability: "text.generate" },
    );
    if (!raw) return null;
    const parsed = parseJsonObject(raw);
    if (!parsed) return null;
    const slug = String(parsed.scenarioSlug ?? "").trim().toLowerCase();
    if (!candidates.some((item) => item.slug === slug)) return null;
    const confidence = Number(parsed.confidence);
    return {
      slug,
      confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0.6,
      inputs: asInputObject(parsed.inputs),
    };
  } catch {
    return null;
  }
}

/**
 * 召回 + 计划：只返回结构化的待确认方案，不创建 Run。
 * 模型未配置时用目录排序兜底，保证降级为可手动进入的场景卡片。
 */
export async function planScenario(input: PlanScenarioInput): Promise<AgentPlan | null> {
  const message = input.message.trim().slice(0, MAX_MESSAGE);
  if (!message) return null;

  const candidates = await recallScenarios({ query: message, limit: 5 });
  if (!candidates.length) return null;

  const modelChoice = await chooseWithModel(input.userId, message, candidates);
  const chosenSlug = modelChoice?.slug ?? candidates[0]!.slug;
  const detail = await loadScenarioCandidate(chosenSlug);
  if (!detail) return null;

  const provided = asInputObject(input.inputs);
  const merged: Record<string, string> = {};
  for (const field of detail.inputFields) {
    const value =
      stringValue(provided[field.name]) ||
      stringValue(modelChoice?.inputs[field.name]) ||
      stringValue(field.defaultValue);
    if (value) merged[field.name] = value;
  }
  const missing = detail.inputFields.filter((field) => field.required && !merged[field.name]);

  const confidence = modelChoice?.slug === chosenSlug
    ? Math.round(Math.max(modelChoice.confidence, 0.5) * 100) / 100
    : candidates.find((item) => item.slug === chosenSlug)?.confidence ?? 0.5;

  const notes: string[] = [];
  if (detail.steps.length > MAX_AGENT_STEPS) {
    notes.push(`场景包含 ${detail.steps.length} 个步骤，超过 Agent 单次对话上限 ${MAX_AGENT_STEPS} 步`);
  }
  if (detail.maxPoints <= 0) notes.push("该场景按实际消耗扣点");

  return {
    intent: chosenSlug,
    scenarioSlug: chosenSlug,
    confidence,
    inputs: merged,
    missingInputs: missing.map((field) => field.name),
    missingLabels: missing.map((field) => field.label),
    estimatedPoints: detail.maxPoints,
    requiresConfirmation: true,
    notes,
    candidates: candidates.map(candidateOf),
  };
}

function assertComplete(
  fields: CatalogField[],
  inputs: Record<string, string>,
): void {
  const missing = fields.filter((field) => field.required && !inputs[field.name]);
  if (missing.length) {
    throw new PlatformError(
      "INVALID_INPUT",
      `缺少必填输入：${missing.map((field) => field.label).join("、")}`,
      400,
    );
  }
}

/**
 * 用户确认后创建 Run，并在 manifest 里标记 source=agent 便于审计。
 * 余额、会员、预算和发布状态仍由 createScenarioRun 统一校验。
 */
export async function createAgentScenarioRun(input: CreateAgentRunInput): Promise<{
  runId: number;
  estimatePoints: number;
  scenarioSlug: string;
}> {
  const detail = await loadScenarioCandidate(input.scenarioSlug);
  if (!detail) {
    throw new PlatformError("SKILL_NOT_PUBLISHED", "场景不存在或未发布", 404);
  }
  if (detail.steps.length > MAX_AGENT_STEPS) {
    throw new PlatformError(
      "INVALID_INPUT",
      `场景包含 ${detail.steps.length} 个步骤，超过 Agent 单次上限 ${MAX_AGENT_STEPS} 步`,
      400,
    );
  }

  const rawInputs = asInputObject(input.inputs);
  const normalized: Record<string, string> = {};
  for (const field of detail.inputFields) {
    const value = stringValue(rawInputs[field.name]) || stringValue(field.defaultValue);
    if (value) normalized[field.name] = value;
  }
  assertComplete(detail.inputFields, normalized);

  const created = await createScenarioRun({
    userId: input.userId,
    scenarioSlug: detail.slug,
    inputs: normalized,
    idempotencyKey: input.idempotencyKey,
    source: "agent",
  });
  return {
    runId: created.run.id,
    estimatePoints: created.estimatePoints,
    scenarioSlug: detail.slug,
  };
}

export async function confirmAgentScenario(input: CreateAgentRunInput): Promise<RunSummary> {
  const created = await createAgentScenarioRun(input);
  return driveRun(input.userId, created.runId);
}
