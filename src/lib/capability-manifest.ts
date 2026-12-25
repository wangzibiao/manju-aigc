export const CAPABILITY_KINDS = ["operation", "compose_mode", "canvas_recipe"] as const;
export type CapabilityKind = (typeof CAPABILITY_KINDS)[number];

export const CAPABILITY_KIND_LABELS: Record<CapabilityKind, string> = {
  operation: "解析/文案",
  compose_mode: "图像合成",
  canvas_recipe: "画布配方",
};

export type CapabilityField = {
  key: string;
  label: string;
  type: "string" | "number" | "boolean" | "file" | "enum";
  required?: boolean;
  description?: string;
  options?: string[];
};

export type CapabilityExecutor =
  | { kind: "builtin"; handler: string }
  | { kind: "recipe"; recipeSlug: string };

export type CapabilityModel = {
  capability: "text.generate" | "vision.analyze" | "asr.transcribe" | "link.parse" | "image.generate" | "video.generate";
  scene: string;
  note?: string;
};

export type CapabilityPricing =
  | { mode: "points"; tool: string; defaultPoints: number }
  | { mode: "by_node" };

export type CapabilityManifest = {
  id: string;
  kind: CapabilityKind;
  version: string;
  name: string;
  category: string;
  description: string;
  inputs: CapabilityField[];
  outputs: CapabilityField[];
  executor: CapabilityExecutor;
  model: CapabilityModel | null;
  /** 提示词模板；可变占位符使用 {{key}}。 */
  prompt: string;
  pricing: CapabilityPricing;
  status: "active" | "disabled";
};

export type CapabilityRegistryItem = {
  kind: CapabilityKind;
  id: string;
  version: string;
  name: string;
  category: string;
  description: string;
  executor: string;
  model: string;
  prompt: string;
  enabled: boolean;
  points: number | null;
  defaultPoints: number | null;
  pointsSource: "billing" | "default" | "by_node";
  updateTime: string | null;
};

const ID_PATTERN = /^[a-z0-9][a-z0-9_.-]*$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireText(value: unknown, field: string, id: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`manifest ${id || "?"} 缺少字段 ${field}`);
  }
  return value.trim();
}

export function validateManifest(input: unknown): CapabilityManifest {
  if (!isRecord(input)) throw new Error("manifest 必须是对象");
  const id = requireText(input.id, "id", "");
  if (!ID_PATTERN.test(id)) throw new Error(`manifest id 非法：${id}`);
  const kind = input.kind;
  if (typeof kind !== "string" || !CAPABILITY_KINDS.includes(kind as CapabilityKind)) {
    throw new Error(`manifest ${id} 的 kind 非法`);
  }
  const name = requireText(input.name, "name", id);
  const version = requireText(input.version, "version", id);

  const executor = input.executor;
  if (!isRecord(executor)) throw new Error(`manifest ${id} 缺少 executor`);
  if (executor.kind === "builtin") {
    requireText(executor.handler, "executor.handler", id);
  } else if (executor.kind === "recipe") {
    requireText(executor.recipeSlug, "executor.recipeSlug", id);
  } else {
    throw new Error(`manifest ${id} 的 executor.kind 非法`);
  }

  const pricing = input.pricing;
  if (!isRecord(pricing)) throw new Error(`manifest ${id} 缺少 pricing`);
  if (pricing.mode === "points") {
    requireText(pricing.tool, "pricing.tool", id);
    const points = Number(pricing.defaultPoints);
    if (!Number.isFinite(points) || points < 0) throw new Error(`manifest ${id} 的 pricing.defaultPoints 非法`);
  } else if (pricing.mode !== "by_node") {
    throw new Error(`manifest ${id} 的 pricing.mode 非法`);
  }

  for (const key of ["inputs", "outputs"] as const) {
    if (!Array.isArray(input[key])) throw new Error(`manifest ${id} 的 ${key} 必须是数组`);
  }

  return {
    ...(input as unknown as CapabilityManifest),
    id,
    kind: kind as CapabilityKind,
    name,
    version,
  };
}

export function validateManifestList(input: unknown): CapabilityManifest[] {
  if (!Array.isArray(input)) throw new Error("manifest 集合必须是数组");
  const seen = new Set<string>();
  return input.map((item) => {
    const manifest = validateManifest(item);
    const key = `${manifest.kind}:${manifest.id}`;
    if (seen.has(key)) throw new Error(`manifest 重复注册：${key}`);
    seen.add(key);
    return manifest;
  });
}

export function renderManifestPrompt(prompt: string, values: Record<string, string>): string {
  return prompt.replace(/\{\{(\w+)\}\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(values, key) ? values[key]! : match,
  );
}
