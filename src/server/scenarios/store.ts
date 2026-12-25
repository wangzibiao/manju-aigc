import { and, desc, eq, ilike, inArray, ne, or } from "drizzle-orm";

import { recordAudit } from "@/server/audit";
import { db } from "@/server/db";
import { runs, scenarioVersions, scenarios, skillVersions, skills } from "@/server/db/schema";
import { PlatformError } from "@/server/platform-error";

export type ScenarioRow = typeof scenarios.$inferSelect;
export type ScenarioVersionRow = typeof scenarioVersions.$inferSelect;

export type ScenarioStepCondition = {
  step: string;
  path?: string;
  exists?: boolean;
  notEmpty?: boolean;
  equals?: unknown;
};

export type ScenarioStepLoop = {
  /** 该步骤最多执行次数（含首次）；1–8。 */
  max: number;
  /** 每次成功后评估，命中则结束循环。 */
  until?: ScenarioStepCondition;
};

export type ScenarioStepConfig = {
  stepKey: string;
  skillSlug: string;
  skillVersion: number;
  inputs: Record<string, unknown>;
  /** 为空表示无依赖（入口步骤）；未填写时默认依赖上一步。 */
  dependsOn: string[];
  when?: ScenarioStepCondition;
  loop?: ScenarioStepLoop;
};

export type ScenarioVersionContent = {
  executionMode?: string;
  stepsConfig?: unknown;
  uiSchema?: unknown;
  defaultInputs?: unknown;
  outputContract?: unknown;
  pricingPolicy?: unknown;
  maxPoints?: unknown;
};

const EXECUTION_MODES = new Set(["atomic", "sequence", "composite_dag"]);
const STEP_KEY_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const SLUG_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const MAX_STEPS = 200;
const MAX_LOOP = 8;
const MAX_EXECUTIONS = 200;
const MAX_LEGACY_PATHS = 20;

/** 旧入口映射只接受站内绝对路径，统一去空、去重并限制数量。 */
export function normalizeLegacyPaths(input: unknown): string[] {
  const raw = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(",")
      : input === undefined || input === null
        ? []
        : [input];
  const result: string[] = [];
  for (const item of raw) {
    const path = String(item ?? "").trim();
    if (!path) continue;
    if (!path.startsWith("/") || path.startsWith("//")) {
      throw new PlatformError("INVALID_INPUT", `旧入口路径需以 / 开头：${path}`);
    }
    if (path.length > 200 || /[\s?#]/.test(path)) {
      throw new PlatformError("INVALID_INPUT", `旧入口路径不合法：${path}`);
    }
    if (!result.includes(path)) result.push(path);
  }
  if (result.length > MAX_LEGACY_PATHS) {
    throw new PlatformError("INVALID_INPUT", `旧入口路径最多 ${MAX_LEGACY_PATHS} 条`);
  }
  return result;
}

function asObject(value: unknown, field: string): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new PlatformError("INVALID_INPUT", `${field} 必须是 JSON 对象`);
  }
  return value as Record<string, unknown>;
}

function normalizeCondition(value: unknown, stepKey: string): ScenarioStepCondition | undefined {
  if (value === undefined || value === null) return undefined;
  const record = asObject(value, `步骤 ${stepKey} 条件`);
  const step = String(record.step ?? "").trim();
  if (!STEP_KEY_PATTERN.test(step)) {
    throw new PlatformError("INVALID_INPUT", `步骤 ${stepKey} 的条件引用了非法步骤`);
  }
  const path = record.path === undefined ? undefined : String(record.path).trim();
  if (record.path !== undefined && !path) {
    throw new PlatformError("INVALID_INPUT", `步骤 ${stepKey} 的条件路径不能为空`);
  }
  const exists = record.exists === undefined ? undefined : Boolean(record.exists);
  const notEmpty = record.notEmpty === undefined ? undefined : Boolean(record.notEmpty);
  const hasEquals = Object.prototype.hasOwnProperty.call(record, "equals");
  if (exists === undefined && notEmpty === undefined && !hasEquals) {
    throw new PlatformError(
      "INVALID_INPUT",
      `步骤 ${stepKey} 的条件需要 exists / notEmpty / equals 之一`,
    );
  }
  return {
    step,
    ...(path ? { path } : {}),
    ...(exists === undefined ? {} : { exists }),
    ...(notEmpty === undefined ? {} : { notEmpty }),
    ...(hasEquals ? { equals: record.equals } : {}),
  };
}

function normalizeLoop(value: unknown, stepKey: string): ScenarioStepLoop | undefined {
  if (value === undefined || value === null) return undefined;
  const record = asObject(value, `步骤 ${stepKey} 循环`);
  const max = Number(record.max ?? MAX_LOOP);
  if (!Number.isInteger(max) || max < 1 || max > MAX_LOOP) {
    throw new PlatformError(
      "INVALID_INPUT",
      `步骤 ${stepKey} 的循环次数需在 1–${MAX_LOOP} 之间`,
    );
  }
  const until = normalizeCondition(record.until, stepKey);
  return { max, ...(until ? { until } : {}) };
}

function collectDependencies(
  record: Record<string, unknown>,
  index: number,
  previousKey: string,
): string[] {
  if (record.dependsOn === undefined || record.dependsOn === null) {
    return previousKey ? [previousKey] : [];
  }
  if (!Array.isArray(record.dependsOn)) {
    throw new PlatformError("INVALID_INPUT", `第 ${index + 1} 个步骤的 dependsOn 必须是数组`);
  }
  const keys = record.dependsOn.map((item) => String(item ?? "").trim());
  if (keys.some((key) => !STEP_KEY_PATTERN.test(key))) {
    throw new PlatformError("INVALID_INPUT", `第 ${index + 1} 个步骤的依赖标识不合法`);
  }
  return [...new Set(keys)];
}

function assertAcyclic(deps: Map<string, string[]>): void {
  const indegree = new Map<string, number>();
  const children = new Map<string, string[]>();
  for (const key of deps.keys()) {
    indegree.set(key, 0);
    children.set(key, []);
  }
  for (const [key, parents] of deps) {
    indegree.set(key, parents.length);
    for (const parent of parents) children.get(parent)?.push(key);
  }
  const queue = [...indegree.entries()].filter(([, count]) => count === 0).map(([key]) => key);
  let visited = 0;
  while (queue.length) {
    const key = queue.pop()!;
    visited += 1;
    for (const child of children.get(key) ?? []) {
      const next = (indegree.get(child) ?? 0) - 1;
      indegree.set(child, next);
      if (next === 0) queue.push(child);
    }
  }
  if (visited !== deps.size) {
    throw new PlatformError("INVALID_INPUT", "步骤依赖存在环路");
  }
}

function normalizeSteps(value: unknown): ScenarioStepConfig[] {
  if (!Array.isArray(value) || !value.length) {
    throw new PlatformError("INVALID_INPUT", "场景至少需要一个步骤");
  }
  if (value.length > MAX_STEPS) {
    throw new PlatformError("INVALID_INPUT", `场景步骤不能超过 ${MAX_STEPS} 个`);
  }
  const list: ScenarioStepConfig[] = [];
  const keys = new Set<string>();
  value.forEach((item, index) => {
    const record = asObject(item, `第 ${index + 1} 个步骤`);
    const stepKey = String(record.stepKey ?? "").trim();
    if (!STEP_KEY_PATTERN.test(stepKey)) {
      throw new PlatformError("INVALID_INPUT", `步骤标识不合法：${stepKey || index + 1}`);
    }
    if (keys.has(stepKey)) {
      throw new PlatformError("INVALID_INPUT", `步骤标识重复：${stepKey}`);
    }
    keys.add(stepKey);

    const skillSlug = String(record.skillSlug ?? "").trim().toLowerCase();
    if (!SLUG_PATTERN.test(skillSlug)) {
      throw new PlatformError("INVALID_INPUT", `步骤 ${stepKey} 的 Skill slug 不合法`);
    }
    const skillVersion = Number(record.skillVersion);
    if (!Number.isInteger(skillVersion) || skillVersion <= 0) {
      throw new PlatformError("INVALID_INPUT", `步骤 ${stepKey} 的 Skill 版本不合法`);
    }
    const when = normalizeCondition(record.when, stepKey);
    list.push({
      stepKey,
      skillSlug,
      skillVersion,
      inputs: asObject(record.inputs, `步骤 ${stepKey} 输入`),
      dependsOn: [],
      ...(when ? { when } : {}),
    });
  });

  const known = new Set(list.map((step) => step.stepKey));
  const deps = new Map<string, string[]>();
  list.forEach((step, index) => {
    const record = asObject(value[index], `第 ${index + 1} 个步骤`);
    const dependsOn = collectDependencies(record, index, index > 0 ? list[index - 1]!.stepKey : "");
    if (step.when && !dependsOn.includes(step.when.step)) dependsOn.push(step.when.step);
    for (const dep of dependsOn) {
      if (dep === step.stepKey) {
        throw new PlatformError("INVALID_INPUT", `步骤 ${step.stepKey} 不能依赖自身`);
      }
      if (!known.has(dep)) {
        throw new PlatformError("INVALID_INPUT", `步骤 ${step.stepKey} 依赖了不存在的步骤 ${dep}`);
      }
    }
    step.dependsOn = dependsOn;
    deps.set(step.stepKey, dependsOn);

    const loop = normalizeLoop(record.loop, step.stepKey);
    if (loop?.until) {
      const ref = loop.until.step;
      if (ref !== step.stepKey && !dependsOn.includes(ref)) {
        throw new PlatformError(
          "INVALID_INPUT",
          `步骤 ${step.stepKey} 的循环结束条件必须引用自身或它的上游步骤`,
        );
      }
    }
    if (loop) step.loop = loop;
  });
  assertAcyclic(deps);

  const projected = list.reduce((sum, step) => sum + (step.loop?.max ?? 1), 0);
  if (projected > MAX_EXECUTIONS) {
    throw new PlatformError(
      "INVALID_INPUT",
      `场景最大执行次数 ${projected} 超过上限 ${MAX_EXECUTIONS}`,
    );
  }
  return list;
}

export function stepsConfigOf(version: ScenarioVersionRow): ScenarioStepConfig[] {
  return normalizeSteps(version.stepsConfig);
}

export type CreateScenarioInput = {
  slug: string;
  title: string;
  subtitle?: string;
  category?: string;
  coverUrl?: string;
  navGroup?: string;
  memberLevelMin?: number;
  sort?: number;
  legacyPaths?: unknown;
  createdBy: string;
  content?: ScenarioVersionContent;
};

export async function createScenario(
  input: CreateScenarioInput,
): Promise<{ scenario: ScenarioRow; version: ScenarioVersionRow }> {
  const slug = input.slug.trim().toLowerCase();
  if (!SLUG_PATTERN.test(slug)) {
    throw new PlatformError("INVALID_INPUT", "场景 slug 只能使用小写字母、数字和下划线");
  }
  const title = input.title.trim();
  if (!title) throw new PlatformError("INVALID_INPUT", "请填写场景标题");

  const content = input.content ?? {};
  const executionMode = String(content.executionMode ?? "sequence");
  if (!EXECUTION_MODES.has(executionMode)) {
    throw new PlatformError("INVALID_INPUT", "不支持的场景执行模式");
  }
  const stepsConfig = normalizeSteps(content.stepsConfig);
  const maxPoints = Math.max(0, Math.round(Number(content.maxPoints ?? 0) || 0));

  return db.transaction(async (tx) => {
    const existing = await tx.select({ id: scenarios.id }).from(scenarios).where(eq(scenarios.slug, slug)).limit(1);
    if (existing.length) throw new PlatformError("SLUG_CONFLICT", "场景 slug 已存在", 409);

    const [scenario] = await tx
      .insert(scenarios)
      .values({
        slug,
        title,
        subtitle: input.subtitle?.trim() ?? "",
        category: input.category?.trim() ?? "",
        coverUrl: input.coverUrl?.trim() ?? "",
        navGroup: input.navGroup?.trim() ?? "",
        memberLevelMin: Math.max(0, Math.round(Number(input.memberLevelMin ?? 0) || 0)),
        sort: Math.round(Number(input.sort ?? 0) || 0),
        legacyPaths: normalizeLegacyPaths(input.legacyPaths),
        status: "draft",
        activeVersion: 0,
        createdBy: input.createdBy,
        updateBy: input.createdBy,
      })
      .returning();
    if (!scenario) throw new Error("创建场景失败");

    const [version] = await tx
      .insert(scenarioVersions)
      .values({
        scenarioId: scenario.id,
        version: 1,
        status: "draft",
        presentationMode: "form",
        executionMode,
        stepsConfig,
        uiSchema: content.uiSchema ?? {},
        defaultInputs: content.defaultInputs ?? {},
        outputContract: content.outputContract ?? {},
        pricingPolicy: content.pricingPolicy ?? {},
        maxPoints,
        createdBy: input.createdBy,
      })
      .returning();
    if (!version) throw new Error("创建场景版本失败");

    return { scenario, version };
  });
}

async function assertSkillsPublished(steps: ScenarioStepConfig[]): Promise<void> {
  for (const step of steps) {
    const [skill] = await db.select().from(skills).where(eq(skills.slug, step.skillSlug)).limit(1);
    if (!skill) {
      throw new PlatformError("SKILL_NOT_FOUND", `步骤 ${step.stepKey} 引用的 Skill 不存在`);
    }
    const [version] = await db
      .select()
      .from(skillVersions)
      .where(
        and(
          eq(skillVersions.skillId, skill.id),
          eq(skillVersions.version, step.skillVersion),
        ),
      )
      .limit(1);
    if (!version || version.status !== "published") {
      throw new PlatformError(
        "VERSION_STATE_INVALID",
        `步骤 ${step.stepKey} 引用的 Skill 版本未发布`,
        409,
      );
    }
  }
}

export async function publishScenarioVersion(
  scenarioIdInput: unknown,
  versionInput: unknown,
  publishedBy: string,
): Promise<{ scenario: ScenarioRow; version: ScenarioVersionRow }> {
  const scenarioId = Number(scenarioIdInput);
  const versionNumber = Number(versionInput);
  if (!Number.isInteger(scenarioId) || scenarioId <= 0) {
    throw new PlatformError("INVALID_INPUT", "场景 ID 错误");
  }
  if (!Number.isInteger(versionNumber) || versionNumber <= 0) {
    throw new PlatformError("INVALID_INPUT", "版本号错误");
  }

  const result = await db.transaction(async (tx) => {
    const [scenario] = await tx
      .select()
      .from(scenarios)
      .where(eq(scenarios.id, scenarioId))
      .for("update");
    if (!scenario) throw new PlatformError("VERSION_NOT_FOUND", "场景不存在", 404);

    const [target] = await tx
      .select()
      .from(scenarioVersions)
      .where(
        and(
          eq(scenarioVersions.scenarioId, scenarioId),
          eq(scenarioVersions.version, versionNumber),
        ),
      )
      .for("update");
    if (!target) throw new PlatformError("VERSION_NOT_FOUND", "场景版本不存在", 404);
    if (target.status !== "draft") {
      throw new PlatformError("VERSION_STATE_INVALID", "只有草稿版本可以发布", 409);
    }

    await assertSkillsPublished(stepsConfigOf(target));

    const now = new Date();
    await tx
      .update(scenarioVersions)
      .set({ status: "deprecated", updateTime: now })
      .where(
        and(
          eq(scenarioVersions.scenarioId, scenarioId),
          eq(scenarioVersions.status, "published"),
          ne(scenarioVersions.version, versionNumber),
        ),
      );

    const [published] = await tx
      .update(scenarioVersions)
      .set({ status: "published", publishedBy, publishedAt: now, updateTime: now })
      .where(eq(scenarioVersions.id, target.id))
      .returning();

    const [updatedScenario] = await tx
      .update(scenarios)
      .set({
        activeVersion: versionNumber,
        status: "published",
        updateBy: publishedBy,
        updateTime: now,
      })
      .where(eq(scenarios.id, scenarioId))
      .returning();

    return { scenario: updatedScenario ?? scenario, version: published ?? target };
  });

  await recordAudit({
    adminId: publishedBy,
    action: "scenario.publish",
    targetType: "scenario",
    targetId: String(scenarioId),
    after: { version: versionNumber },
  });

  return result;
}

export async function getScenarioBySlug(slugInput: string): Promise<ScenarioRow | null> {
  const slug = slugInput.trim().toLowerCase();
  if (!slug) return null;
  const [row] = await db.select().from(scenarios).where(eq(scenarios.slug, slug)).limit(1);
  return row ?? null;
}

export type ScenarioMetaPatch = {
  title?: unknown;
  subtitle?: unknown;
  category?: unknown;
  memberLevelMin?: unknown;
  sort?: unknown;
  legacyPaths?: unknown;
};

function normalizeMetaText(value: unknown, field: string, maxLength: number, required = false): string {
  const text = String(value ?? "").trim();
  if (required && !text) {
    throw new PlatformError("INVALID_INPUT", `请填写${field}`);
  }
  if (text.length > maxLength) {
    throw new PlatformError("INVALID_INPUT", `${field}不能超过 ${maxLength} 个字符`);
  }
  return text;
}

/** 更新场景级基础信息；发布态立即对目录、旧路径等前台入口生效。 */
export async function updateScenarioMeta(
  scenarioIdInput: unknown,
  patch: ScenarioMetaPatch,
  adminId: string,
): Promise<ScenarioRow> {
  const scenarioId = Number(scenarioIdInput);
  if (!Number.isInteger(scenarioId) || scenarioId <= 0) {
    throw new PlatformError("INVALID_INPUT", "场景 ID 错误");
  }

  const [before] = await db.select().from(scenarios).where(eq(scenarios.id, scenarioId)).limit(1);
  if (!before) throw new PlatformError("VERSION_NOT_FOUND", "场景不存在", 404);

  const next = {
    title:
      patch.title === undefined
        ? before.title
        : normalizeMetaText(patch.title, "场景标题", 128, true),
    subtitle:
      patch.subtitle === undefined
        ? before.subtitle
        : normalizeMetaText(patch.subtitle, "副标题", 255),
    category:
      patch.category === undefined
        ? before.category
        : normalizeMetaText(patch.category, "分类", 32),
    memberLevelMin:
      patch.memberLevelMin === undefined
        ? before.memberLevelMin
        : Math.max(0, Math.round(Number(patch.memberLevelMin) || 0)),
    sort:
      patch.sort === undefined
        ? before.sort
        : Math.round(Number(patch.sort) || 0),
    legacyPaths:
      patch.legacyPaths === undefined
        ? before.legacyPaths
        : normalizeLegacyPaths(patch.legacyPaths),
  };

  const [updated] = await db
    .update(scenarios)
    .set({ ...next, updateBy: adminId, updateTime: new Date() })
    .where(eq(scenarios.id, scenarioId))
    .returning();
  if (!updated) throw new Error("更新场景失败");

  await recordAudit({
    adminId,
    action: "scenario.update_meta",
    targetType: "scenario",
    targetId: String(scenarioId),
    before: {
      title: before.title,
      subtitle: before.subtitle,
      category: before.category,
      memberLevelMin: before.memberLevelMin,
      sort: before.sort,
      legacyPaths: before.legacyPaths,
    },
    after: next,
  });

  return updated;
}

async function updateScenarioStatus(
  scenarioIdInput: unknown,
  adminId: string,
  targetStatus: "published" | "offline",
  action: "scenario.online" | "scenario.offline",
): Promise<ScenarioRow> {
  const scenarioId = Number(scenarioIdInput);
  if (!Number.isInteger(scenarioId) || scenarioId <= 0) {
    throw new PlatformError("INVALID_INPUT", "场景 ID 错误");
  }

  const result = await db.transaction(async (tx) => {
    const [scenario] = await tx
      .select()
      .from(scenarios)
      .where(eq(scenarios.id, scenarioId))
      .for("update");
    if (!scenario) throw new PlatformError("VERSION_NOT_FOUND", "场景不存在", 404);

    if (scenario.status === targetStatus) return { before: scenario, updated: scenario };

    if (targetStatus === "offline") {
      if (scenario.status !== "published") {
        throw new PlatformError("VERSION_STATE_INVALID", "只有已发布的场景可以下线", 409);
      }
    } else {
      if (scenario.status !== "offline") {
        throw new PlatformError("VERSION_STATE_INVALID", "只有已下线的场景可以重新上线", 409);
      }
      if (scenario.activeVersion <= 0) {
        throw new PlatformError("VERSION_STATE_INVALID", "场景尚无生效版本，无法上线", 409);
      }
      const [version] = await tx
        .select()
        .from(scenarioVersions)
        .where(
          and(
            eq(scenarioVersions.scenarioId, scenarioId),
            eq(scenarioVersions.version, scenario.activeVersion),
          ),
        )
        .limit(1);
      if (!version || version.status !== "published") {
        throw new PlatformError("VERSION_STATE_INVALID", "生效版本不是已发布状态，请先发布草稿或回滚", 409);
      }
    }

    const [updated] = await tx
      .update(scenarios)
      .set({ status: targetStatus, updateBy: adminId, updateTime: new Date() })
      .where(eq(scenarios.id, scenarioId))
      .returning();
    if (!updated) throw new Error("更新场景状态失败");
    return { before: scenario, updated };
  });

  if (result.before.status !== result.updated.status) {
    await recordAudit({
      adminId,
      action,
      targetType: "scenario",
      targetId: String(scenarioId),
      before: { status: result.before.status },
      after: { status: result.updated.status },
    });
  }
  return result.updated;
}

export function offlineScenario(scenarioIdInput: unknown, adminId: string): Promise<ScenarioRow> {
  return updateScenarioStatus(scenarioIdInput, adminId, "offline", "scenario.offline");
}

export function onlineScenario(scenarioIdInput: unknown, adminId: string): Promise<ScenarioRow> {
  return updateScenarioStatus(scenarioIdInput, adminId, "published", "scenario.online");
}

export async function deleteScenario(
  scenarioIdInput: unknown,
  adminId: string,
): Promise<{ id: number; slug: string }> {
  const scenarioId = Number(scenarioIdInput);
  if (!Number.isInteger(scenarioId) || scenarioId <= 0) {
    throw new PlatformError("INVALID_INPUT", "场景 ID 错误");
  }

  const deleted = await db.transaction(async (tx) => {
    const [scenario] = await tx
      .select()
      .from(scenarios)
      .where(eq(scenarios.id, scenarioId))
      .for("update");
    if (!scenario) throw new PlatformError("VERSION_NOT_FOUND", "场景不存在", 404);

    const [used] = await tx
      .select({ id: runs.id })
      .from(runs)
      .where(eq(runs.scenarioId, scenarioId))
      .limit(1);
    if (used) {
      throw new PlatformError(
        "SCENARIO_IN_USE",
        "该场景已有运行记录，不能删除；请改为下线以保留历史记录",
        409,
      );
    }

    await tx.delete(scenarioVersions).where(eq(scenarioVersions.scenarioId, scenarioId));
    await tx.delete(scenarios).where(eq(scenarios.id, scenarioId));
    return scenario;
  });

  await recordAudit({
    adminId,
    action: "scenario.delete",
    targetType: "scenario",
    targetId: String(scenarioId),
    before: {
      slug: deleted.slug,
      title: deleted.title,
      status: deleted.status,
      activeVersion: deleted.activeVersion,
    },
  });

  return { id: deleted.id, slug: deleted.slug };
}

export type ListScenariosOptions = {
  keyword?: string;
  status?: string;
};

export async function listScenarios(options: ListScenariosOptions = {}): Promise<ScenarioRow[]> {
  const keyword = (options.keyword ?? "").trim();
  const status = (options.status ?? "").trim();
  const conditions = [];
  if (keyword) {
    const pattern = `%${keyword.replace(/[%_\\]/g, (char) => `\\${char}`)}%`;
    conditions.push(or(ilike(scenarios.title, pattern), ilike(scenarios.slug, pattern)));
  }
  if (status === "draft" || status === "published" || status === "offline") {
    conditions.push(eq(scenarios.status, status));
  }
  return db
    .select()
    .from(scenarios)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(scenarios.updateTime), desc(scenarios.id))
    .limit(200);
}

export async function getScenarioById(idInput: unknown): Promise<ScenarioRow | null> {
  const id = Number(idInput);
  if (!Number.isInteger(id) || id <= 0) return null;
  const [row] = await db.select().from(scenarios).where(eq(scenarios.id, id)).limit(1);
  return row ?? null;
}

export async function listScenarioVersions(scenarioIdInput: unknown): Promise<ScenarioVersionRow[]> {
  const scenarioId = Number(scenarioIdInput);
  if (!Number.isInteger(scenarioId) || scenarioId <= 0) {
    throw new PlatformError("INVALID_INPUT", "场景 ID 错误");
  }
  return db
    .select()
    .from(scenarioVersions)
    .where(eq(scenarioVersions.scenarioId, scenarioId))
    .orderBy(desc(scenarioVersions.version));
}

export type ScenarioVersionPatch = {
  executionMode?: unknown;
  stepsConfig?: unknown;
  uiSchema?: unknown;
  defaultInputs?: unknown;
  outputContract?: unknown;
  pricingPolicy?: unknown;
  maxPoints?: unknown;
};

function pickExecutionMode(value: unknown, fallback: string): string {
  if (value === undefined) return fallback;
  const mode = String(value).trim();
  if (!EXECUTION_MODES.has(mode)) {
    throw new PlatformError("INVALID_INPUT", "不支持的场景执行模式");
  }
  return mode;
}

export async function createScenarioDraft(
  scenarioIdInput: unknown,
  createdBy: string,
): Promise<ScenarioVersionRow> {
  const scenarioId = Number(scenarioIdInput);
  if (!Number.isInteger(scenarioId) || scenarioId <= 0) {
    throw new PlatformError("INVALID_INPUT", "场景 ID 错误");
  }

  return db.transaction(async (tx) => {
    const [scenario] = await tx
      .select()
      .from(scenarios)
      .where(eq(scenarios.id, scenarioId))
      .for("update");
    if (!scenario) throw new PlatformError("VERSION_NOT_FOUND", "场景不存在", 404);

    const versions = await tx
      .select()
      .from(scenarioVersions)
      .where(eq(scenarioVersions.scenarioId, scenarioId))
      .orderBy(desc(scenarioVersions.version))
      .limit(1);
    const base = versions[0];
    if (!base) throw new PlatformError("VERSION_NOT_FOUND", "场景尚无可用版本", 404);

    const [draft] = await tx
      .insert(scenarioVersions)
      .values({
        scenarioId,
        version: base.version + 1,
        status: "draft",
        presentationMode: base.presentationMode,
        executionMode: base.executionMode,
        stepsConfig: base.stepsConfig,
        uiSchema: base.uiSchema,
        defaultInputs: base.defaultInputs,
        outputContract: base.outputContract,
        pricingPolicy: base.pricingPolicy,
        maxPoints: base.maxPoints,
        createdBy,
      })
      .returning();
    if (!draft) throw new Error("创建场景草稿失败");

    await tx
      .update(scenarios)
      .set({ updateBy: createdBy, updateTime: new Date() })
      .where(eq(scenarios.id, scenarioId));

    return draft;
  });
}

export async function updateScenarioDraft(
  versionIdInput: unknown,
  patch: ScenarioVersionPatch,
  updatedBy: string,
): Promise<ScenarioVersionRow> {
  const versionId = Number(versionIdInput);
  if (!Number.isInteger(versionId) || versionId <= 0) {
    throw new PlatformError("INVALID_INPUT", "版本 ID 错误");
  }

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(scenarioVersions)
      .where(eq(scenarioVersions.id, versionId))
      .for("update");
    if (!current) throw new PlatformError("VERSION_NOT_FOUND", "场景版本不存在", 404);
    if (current.status !== "draft") {
      throw new PlatformError(
        "VERSION_IMMUTABLE",
        "已发布场景版本不可修改，请基于当前版本新建草稿",
        409,
      );
    }

    const stepsConfig =
      patch.stepsConfig === undefined ? undefined : normalizeSteps(patch.stepsConfig);
    const maxPoints =
      patch.maxPoints === undefined
        ? undefined
        : Math.max(0, Math.round(Number(patch.maxPoints) || 0));

    const [updated] = await tx
      .update(scenarioVersions)
      .set({
        executionMode: pickExecutionMode(patch.executionMode, current.executionMode),
        stepsConfig: stepsConfig ?? current.stepsConfig,
        uiSchema: patch.uiSchema === undefined ? current.uiSchema : asObject(patch.uiSchema, "UI Schema"),
        defaultInputs:
          patch.defaultInputs === undefined
            ? current.defaultInputs
            : asObject(patch.defaultInputs, "默认输入"),
        outputContract:
          patch.outputContract === undefined
            ? current.outputContract
            : asObject(patch.outputContract, "输出契约"),
        pricingPolicy:
          patch.pricingPolicy === undefined
            ? current.pricingPolicy
            : asObject(patch.pricingPolicy, "价格策略"),
        maxPoints: maxPoints ?? current.maxPoints,
        updateTime: new Date(),
      })
      .where(eq(scenarioVersions.id, versionId))
      .returning();
    if (!updated) throw new Error("更新场景草稿失败");

    await tx
      .update(scenarios)
      .set({ updateBy: updatedBy, updateTime: new Date() })
      .where(eq(scenarios.id, current.scenarioId));

    return updated;
  });
}

export async function rollbackScenarioVersion(
  scenarioIdInput: unknown,
  versionInput: unknown,
  adminId: string,
): Promise<{ scenario: ScenarioRow; version: ScenarioVersionRow }> {
  const scenarioId = Number(scenarioIdInput);
  const versionNumber = Number(versionInput);
  if (!Number.isInteger(scenarioId) || scenarioId <= 0) {
    throw new PlatformError("INVALID_INPUT", "场景 ID 错误");
  }
  if (!Number.isInteger(versionNumber) || versionNumber <= 0) {
    throw new PlatformError("INVALID_INPUT", "版本号错误");
  }

  const result = await db.transaction(async (tx) => {
    const [scenario] = await tx
      .select()
      .from(scenarios)
      .where(eq(scenarios.id, scenarioId))
      .for("update");
    if (!scenario) throw new PlatformError("VERSION_NOT_FOUND", "场景不存在", 404);

    const [target] = await tx
      .select()
      .from(scenarioVersions)
      .where(
        and(
          eq(scenarioVersions.scenarioId, scenarioId),
          eq(scenarioVersions.version, versionNumber),
        ),
      )
      .for("update");
    if (!target) throw new PlatformError("VERSION_NOT_FOUND", "场景版本不存在", 404);
    if (target.status === "draft") {
      throw new PlatformError("VERSION_STATE_INVALID", "未发布版本不能回滚", 409);
    }
    if (scenario.activeVersion === versionNumber && target.status === "published") {
      return { scenario, version: target };
    }

    const now = new Date();
    await tx
      .update(scenarioVersions)
      .set({ status: "deprecated", updateTime: now })
      .where(
        and(
          eq(scenarioVersions.scenarioId, scenarioId),
          eq(scenarioVersions.status, "published"),
          ne(scenarioVersions.version, versionNumber),
        ),
      );

    const [restored] = await tx
      .update(scenarioVersions)
      .set({ status: "published", updateTime: now })
      .where(eq(scenarioVersions.id, target.id))
      .returning();

    const [updatedScenario] = await tx
      .update(scenarios)
      .set({ activeVersion: versionNumber, status: "published", updateBy: adminId, updateTime: now })
      .where(eq(scenarios.id, scenarioId))
      .returning();

    return { scenario: updatedScenario ?? scenario, version: restored ?? target };
  });

  await recordAudit({
    adminId,
    action: "scenario.rollback",
    targetType: "scenario",
    targetId: String(scenarioId),
    after: { version: versionNumber },
  });

  return result;
}

export async function getScenarioVersion(
  scenarioId: number,
  version: number,
): Promise<ScenarioVersionRow | null> {
  const [row] = await db
    .select()
    .from(scenarioVersions)
    .where(
      and(
        eq(scenarioVersions.scenarioId, scenarioId),
        eq(scenarioVersions.version, version),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function getActiveScenarioBySlug(
  slugInput: string,
): Promise<{ scenario: ScenarioRow; version: ScenarioVersionRow } | null> {
  const scenario = await getScenarioBySlug(slugInput);
  if (!scenario || scenario.status !== "published" || scenario.activeVersion <= 0) return null;
  const version = await getScenarioVersion(scenario.id, scenario.activeVersion);
  if (!version || version.status !== "published") return null;
  return { scenario, version };
}

/** 批量按 slug 查询场景及其当前已发布版本，供预设补齐等批量场景减少远程库往返。 */
export async function getScenariosWithActiveVersionsBySlugs(
  slugsInput: string[],
): Promise<Map<string, { scenario: ScenarioRow; version: ScenarioVersionRow | null }>> {
  const slugList = [...new Set(slugsInput.map((slug) => slug.trim().toLowerCase()).filter(Boolean))];
  if (!slugList.length) return new Map();

  const rows = await db.select().from(scenarios).where(inArray(scenarios.slug, slugList));
  const activeRows = rows.filter((row) => row.status === "published" && row.activeVersion > 0);
  const versions = activeRows.length
    ? await db
        .select()
        .from(scenarioVersions)
        .where(
          and(
            inArray(
              scenarioVersions.scenarioId,
              activeRows.map((row) => row.id),
            ),
            eq(scenarioVersions.status, "published"),
          ),
        )
    : [];
  const versionMap = new Map<string, ScenarioVersionRow>();
  for (const version of versions) {
    versionMap.set(`${version.scenarioId}:${version.version}`, version);
  }

  const result = new Map<string, { scenario: ScenarioRow; version: ScenarioVersionRow | null }>();
  for (const scenario of rows) {
    const version =
      scenario.status === "published" && scenario.activeVersion > 0
        ? versionMap.get(`${scenario.id}:${scenario.activeVersion}`) ?? null
        : null;
    result.set(scenario.slug, { scenario, version });
  }
  return result;
}
