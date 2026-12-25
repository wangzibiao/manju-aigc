import { localAdminRequest } from "./admin";

export type PlatformStatus = "draft" | "published" | "offline" | string;

export type SkillAdminItem = {
  id: number;
  slug: string;
  name: string;
  category: string;
  description: string;
  icon: string;
  status: PlatformStatus;
  activeVersion: number;
  isBuiltin: boolean;
  updateTime: string;
};

export type SkillVersionAdminItem = {
  id: number;
  version: number;
  status: string;
  executorType: string;
  inputSchema: unknown;
  outputSchema: unknown;
  uiSchema: unknown;
  systemPrompt: string;
  userPromptTemplate: string;
  capabilityBindings: unknown;
  dagTemplate: unknown;
  processorKey: string;
  timeoutMs: number;
  maxAttempts: number;
  maxUnits: number;
  billingKey: string;
  pricingPolicy: unknown;
  createTime: string;
};

export type SkillAdminDetail = {
  skill: SkillAdminItem;
  versions: SkillVersionAdminItem[];
};

export type ScenarioAdminItem = {
  id: number;
  slug: string;
  title: string;
  subtitle: string;
  category: string;
  coverUrl: string;
  navGroup: string;
  status: PlatformStatus;
  activeVersion: number;
  sort: number;
  memberLevelMin: number;
  legacyPaths: string[];
  updateTime: string;
};

export type ScenarioVersionAdminItem = {
  id: number;
  version: number;
  status: string;
  executionMode: string;
  stepsConfig: unknown;
  uiSchema: unknown;
  defaultInputs: unknown;
  outputContract: unknown;
  pricingPolicy: unknown;
  maxPoints: number;
  createTime: string;
};

export type ScenarioAdminDetail = {
  scenario: ScenarioAdminItem;
  versions: ScenarioVersionAdminItem[];
};

export type DictionaryAdminItem = {
  id: number;
  namespace: string;
  key: string;
  label: string;
  description: string;
  status: PlatformStatus;
  activeVersion: number;
  sort: number;
  updateTime: string;
};

export type DictionaryVersionAdminItem = {
  id: number;
  version: number;
  payload: unknown;
  schemaVersion: string;
  status: string;
  createTime: string;
};

export type DictionaryAdminDetail = {
  dictionary: DictionaryAdminItem;
  versions: DictionaryVersionAdminItem[];
};

export type SkillContentPayload = {
  executorType?: string;
  inputSchema?: unknown;
  outputSchema?: unknown;
  uiSchema?: unknown;
  systemPrompt?: string;
  userPromptTemplate?: string;
  capabilityBindings?: unknown;
  processorKey?: string;
  timeoutMs?: number;
  maxAttempts?: number;
  billingKey?: string;
  pricingPolicy?: unknown;
};

export type SkillCreatePayload = {
  slug: string;
  name: string;
  category?: string;
  description?: string;
  content?: SkillContentPayload;
};

export type SkillPlaygroundResult = {
  skill: { id: number; slug: string; name: string };
  version: { id: number; version: number; status: string; executorType: string };
  mode: "executed" | "preview";
  note: string;
  inputs: Record<string, unknown>;
  systemPrompt: string;
  userPrompt: string;
  output: unknown;
  async?: {
    type: "image" | "video";
    prompt: string;
    options: Record<string, unknown>;
    referenceUrls: string[];
  };
  durationMs: number;
};

export type ScenarioContentPayload = {
  executionMode?: string;
  stepsConfig?: unknown;
  maxPoints?: number;
};

export type ScenarioCreatePayload = {
  slug: string;
  title: string;
  subtitle?: string;
  category?: string;
  memberLevelMin?: number;
  sort?: number;
  legacyPaths?: string[];
  content?: ScenarioContentPayload;
};

export type DictionaryCreatePayload = {
  namespace: string;
  key: string;
  label?: string;
  description?: string;
  schemaVersion?: string;
  payload?: unknown;
};

export type ScenarioSceneOption = {
  scene: string;
  label: string;
  description: string;
  configured: boolean;
  configs: { id: number; name: string; provider: string; model: string }[];
};

export type BillingToolOption = {
  tool: string;
  label: string;
  models: string[];
  memberLevels: string[];
  points: number;
};

export type BuiltinProcessorOption = {
  key: string;
  label: string;
  description: string;
};

export type SkillPlatformOptions = {
  scenes: ScenarioSceneOption[];
  billingTools: BillingToolOption[];
  builtinProcessors: BuiltinProcessorOption[];
};

export function fetchSkillPlatformOptions() {
  return localAdminRequest<SkillPlatformOptions>("/api/admin/skill-platform/options");
}

function qs(params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export function fetchAdminSkills(params: { keyword?: string; status?: string } = {}) {
  return localAdminRequest<{ items: SkillAdminItem[] }>(
    `/api/admin/skills${qs(params)}`,
  );
}

export function fetchAdminSkillDetail(id: number) {
  return localAdminRequest<SkillAdminDetail>(`/api/admin/skills/${id}`);
}

export function createAdminSkill(payload: SkillCreatePayload) {
  return localAdminRequest<{ skill: SkillAdminItem; version: SkillVersionAdminItem }>(
    "/api/admin/skills",
    { method: "POST", body: payload },
  );
}

export function applyAdminSkillAction(
  id: number,
  body:
    | { action: "publish" | "rollback"; version: number }
    | { action: "new_draft" }
    | { action: "offline" | "online" | "delete" },
) {
  return localAdminRequest<unknown>(`/api/admin/skills/${id}`, {
    method: "POST",
    body,
  });
}

export type SkillMetaPayload = {
  name: string;
  category: string;
  description: string;
};

export function updateAdminSkillMeta(skillId: number, payload: SkillMetaPayload) {
  return localAdminRequest<SkillAdminItem>(`/api/admin/skills/${skillId}`, {
    method: "POST",
    body: { action: "update_meta", ...payload },
  });
}

export function updateAdminSkillDraft(
  skillId: number,
  versionId: number,
  content: SkillContentPayload,
) {
  return localAdminRequest<SkillVersionAdminItem>(`/api/admin/skills/${skillId}`, {
    method: "POST",
    body: { action: "update_draft", versionId, content },
  });
}

export function testAdminSkill(skillId: number, version: number, inputs: Record<string, unknown>) {
  return localAdminRequest<SkillPlaygroundResult>(`/api/admin/skills/${skillId}/test`, {
    method: "POST",
    body: { version, inputs },
  });
}

export function fetchAdminScenarios(params: { keyword?: string; status?: string } = {}) {
  return localAdminRequest<{ items: ScenarioAdminItem[] }>(
    `/api/admin/scenarios${qs(params)}`,
  );
}

export function fetchAdminScenarioDetail(id: number) {
  return localAdminRequest<ScenarioAdminDetail>(`/api/admin/scenarios/${id}`);
}

export function createAdminScenario(payload: ScenarioCreatePayload) {
  return localAdminRequest<{ scenario: ScenarioAdminItem; version: ScenarioVersionAdminItem }>(
    "/api/admin/scenarios",
    { method: "POST", body: payload },
  );
}

export function applyAdminScenarioAction(
  id: number,
  body:
    | { action: "publish" | "rollback"; version: number }
    | { action: "new_draft" }
    | { action: "offline" | "online" | "delete" },
) {
  return localAdminRequest<unknown>(`/api/admin/scenarios/${id}`, {
    method: "POST",
    body,
  });
}

export type EcomSeedResult = {
  scenarioId: number;
  scenarioSlug: string;
  scenarioVersion: number;
  comic?: {
    scenarioId: number;
    scenarioSlug: string;
    scenarioVersion: number;
  };
};

export function seedEcomScenario() {
  return localAdminRequest<EcomSeedResult>("/api/admin/scenarios/seed", { method: "POST" });
}

export function seedWorkflowRecipes() {
  return localAdminRequest<{ count: number }>("/api/admin/recipes/seed", { method: "POST" });
}

export type PresetScenarioSeedItem = {
  slug: string;
  title: string;
  status: "created" | "existed";
  scenarioId: number;
  scenarioVersion: number;
};

export type PresetScenarioSeedResult = {
  total: number;
  created: number;
  existed: number;
  items: PresetScenarioSeedItem[];
};

export function seedPresetScenarios() {
  return localAdminRequest<PresetScenarioSeedResult>("/api/admin/scenarios/presets", {
    method: "POST",
    timeoutMs: 300_000,
  });
}

export type PresetSkillSeedItem = {
  slug: string;
  name: string;
  status: "created" | "existed";
  skillId: number;
  version: number;
};

export type PresetSkillSeedResult = {
  total: number;
  created: number;
  existed: number;
  items: PresetSkillSeedItem[];
};

export function seedPresetSkills() {
  return localAdminRequest<PresetSkillSeedResult>("/api/admin/skills/presets", {
    method: "POST",
    timeoutMs: 300_000,
  });
}

export function updateAdminScenarioDraft(
  scenarioId: number,
  versionId: number,
  content: ScenarioContentPayload,
) {
  return localAdminRequest<ScenarioVersionAdminItem>(`/api/admin/scenarios/${scenarioId}`, {
    method: "POST",
    body: { action: "update_draft", versionId, content },
  });
}

export type ScenarioMetaPayload = {
  title: string;
  subtitle: string;
  category: string;
  memberLevelMin: number;
  sort: number;
  legacyPaths: string[];
};

export function updateAdminScenarioMeta(scenarioId: number, payload: ScenarioMetaPayload) {
  return localAdminRequest<ScenarioAdminItem>(`/api/admin/scenarios/${scenarioId}`, {
    method: "POST",
    body: { action: "update_meta", ...payload },
  });
}

export function fetchAdminDictionaries(params: { keyword?: string; status?: string } = {}) {
  return localAdminRequest<{ items: DictionaryAdminItem[] }>(
    `/api/admin/dictionaries${qs(params)}`,
  );
}

export function fetchAdminDictionaryDetail(id: number) {
  return localAdminRequest<DictionaryAdminDetail>(`/api/admin/dictionaries/${id}`);
}

export function createAdminDictionary(payload: DictionaryCreatePayload) {
  return localAdminRequest<{
    dictionary: DictionaryAdminItem;
    version: DictionaryVersionAdminItem;
  }>("/api/admin/dictionaries", { method: "POST", body: payload });
}

export function applyAdminDictionaryAction(
  id: number,
  body:
    | { action: "publish" | "rollback"; version: number }
    | { action: "new_draft"; baseVersion?: number }
    | { action: "offline" | "online" | "delete" },
) {
  return localAdminRequest<unknown>(`/api/admin/dictionaries/${id}`, {
    method: "POST",
    body,
  });
}

export type DictionaryMetaPayload = {
  label: string;
  description: string;
  sort: number;
};

export function updateAdminDictionaryMeta(dictionaryId: number, payload: DictionaryMetaPayload) {
  return localAdminRequest<DictionaryAdminItem>(`/api/admin/dictionaries/${dictionaryId}`, {
    method: "POST",
    body: { action: "update_meta", ...payload },
  });
}

export function updateAdminDictionaryDraft(
  dictionaryId: number,
  versionId: number,
  content: { payload?: unknown; schemaVersion?: string },
) {
  return localAdminRequest<DictionaryVersionAdminItem>(`/api/admin/dictionaries/${dictionaryId}`, {
    method: "POST",
    body: { action: "update_draft", versionId, ...content },
  });
}
