import { and, desc, eq, ilike, inArray, ne, or, sql } from "drizzle-orm";

import { recordAudit } from "@/server/audit";
import { db } from "@/server/db";
import { skillVersions, skills, scenarioVersions, runSteps } from "@/server/db/schema";
import { PlatformError } from "@/server/platform-error";

export const SKILL_EXECUTOR_TYPES = [
  "atomic",
  "sequence",
  "composite_dag",
  "builtin_processor",
] as const;

export type SkillExecutorType = (typeof SKILL_EXECUTOR_TYPES)[number];
export type SkillVersionStatus = "draft" | "published" | "deprecated";
export type SkillStatus = "draft" | "published" | "offline";
export type SkillRow = typeof skills.$inferSelect;
export type SkillVersionRow = typeof skillVersions.$inferSelect;

type JsonObject = Record<string, unknown>;

export type SkillVersionContent = {
  executorType?: string;
  inputSchema?: unknown;
  outputSchema?: unknown;
  uiSchema?: unknown;
  systemPrompt?: unknown;
  userPromptTemplate?: unknown;
  templateEngine?: string;
  capabilityBindings?: unknown;
  dagTemplate?: unknown;
  processorKey?: unknown;
  timeoutMs?: unknown;
  maxAttempts?: unknown;
  maxUnits?: unknown;
  billingKey?: unknown;
  pricingPolicy?: unknown;
};

type SkillContent = {
  executorType: SkillExecutorType;
  inputSchema: JsonObject;
  outputSchema: JsonObject;
  uiSchema: JsonObject;
  systemPrompt: string;
  userPromptTemplate: string;
  templateEngine: "mustache";
  capabilityBindings: JsonObject;
  dagTemplate: JsonObject;
  processorKey: string;
  timeoutMs: number;
  maxAttempts: number;
  maxUnits: number;
  billingKey: string;
  pricingPolicy: JsonObject;
};

const EXECUTOR_SET = new Set<string>(SKILL_EXECUTOR_TYPES);
const SLUG_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

const DEFAULT_CONTENT: SkillContent = {
  executorType: "atomic",
  inputSchema: {},
  outputSchema: {},
  uiSchema: {},
  systemPrompt: "",
  userPromptTemplate: "",
  templateEngine: "mustache",
  capabilityBindings: {},
  dagTemplate: {},
  processorKey: "",
  timeoutMs: 120_000,
  maxAttempts: 2,
  maxUnits: 0,
  billingKey: "",
  pricingPolicy: {},
};

function asObject(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

function objectPatch(value: unknown, field: string): JsonObject {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new PlatformError("INVALID_INPUT", `${field} 必须是 JSON 对象`);
  }
  return value as JsonObject;
}

function textPatch(value: unknown, fallback: string, field: string, max: number): string {
  const text = value === undefined ? fallback : String(value).trim();
  if (text.length > max) {
    throw new PlatformError("INVALID_INPUT", `${field} 不能超过 ${max} 个字符`);
  }
  return text;
}

function intPatch(
  value: unknown,
  fallback: number,
  field: string,
  min: number,
  max: number,
): number {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new PlatformError("INVALID_INPUT", `${field} 必须是 ${min} 到 ${max} 之间的整数`);
  }
  return parsed;
}

function requireSlug(value: unknown): string {
  const slug = String(value ?? "").trim().toLowerCase();
  if (!SLUG_PATTERN.test(slug)) {
    throw new PlatformError(
      "INVALID_INPUT",
      "Skill slug 只能使用小写字母、数字和下划线，且必须以字母开头",
    );
  }
  return slug;
}

function requireText(value: unknown, field: string, max: number): string {
  const text = String(value ?? "").trim();
  if (!text) throw new PlatformError("INVALID_INPUT", `请填写${field}`);
  if (text.length > max) {
    throw new PlatformError("INVALID_INPUT", `${field} 不能超过 ${max} 个字符`);
  }
  return text;
}

function requireId(value: unknown, field: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) {
    throw new PlatformError("INVALID_INPUT", `${field} 错误`);
  }
  return id;
}

function mergeContent(base: SkillContent, patch: SkillVersionContent): SkillContent {
  const executorType =
    patch.executorType === undefined ? base.executorType : String(patch.executorType).trim();
  if (!EXECUTOR_SET.has(executorType)) {
    throw new PlatformError("INVALID_INPUT", "不支持的 Skill 执行器类型");
  }

  const templateEngine =
    patch.templateEngine === undefined
      ? base.templateEngine
      : String(patch.templateEngine).trim();
  if (templateEngine !== "mustache") {
    throw new PlatformError("INVALID_INPUT", "模板引擎固定为 mustache");
  }

  return {
    executorType: executorType as SkillExecutorType,
    inputSchema:
      patch.inputSchema === undefined
        ? base.inputSchema
        : objectPatch(patch.inputSchema, "输入 Schema"),
    outputSchema:
      patch.outputSchema === undefined
        ? base.outputSchema
        : objectPatch(patch.outputSchema, "输出 Schema"),
    uiSchema:
      patch.uiSchema === undefined ? base.uiSchema : objectPatch(patch.uiSchema, "UI Schema"),
    systemPrompt:
      patch.systemPrompt === undefined ? base.systemPrompt : String(patch.systemPrompt ?? ""),
    userPromptTemplate:
      patch.userPromptTemplate === undefined
        ? base.userPromptTemplate
        : String(patch.userPromptTemplate ?? ""),
    templateEngine: "mustache",
    capabilityBindings:
      patch.capabilityBindings === undefined
        ? base.capabilityBindings
        : objectPatch(patch.capabilityBindings, "能力绑定"),
    dagTemplate:
      patch.dagTemplate === undefined
        ? base.dagTemplate
        : objectPatch(patch.dagTemplate, "DAG 模板"),
    processorKey: textPatch(patch.processorKey, base.processorKey, "处理器 key", 64),
    timeoutMs: intPatch(patch.timeoutMs, base.timeoutMs, "超时时间", 1_000, 3_600_000),
    maxAttempts: intPatch(patch.maxAttempts, base.maxAttempts, "最大重试次数", 1, 10),
    maxUnits: intPatch(patch.maxUnits, base.maxUnits, "最大计量单位", 0, 1_000_000),
    billingKey: textPatch(patch.billingKey, base.billingKey, "计费 key", 64),
    pricingPolicy:
      patch.pricingPolicy === undefined
        ? base.pricingPolicy
        : objectPatch(patch.pricingPolicy, "价格策略"),
  };
}

function contentOf(row: SkillVersionRow): SkillContent {
  return {
    executorType: EXECUTOR_SET.has(row.executorType)
      ? (row.executorType as SkillExecutorType)
      : "atomic",
    inputSchema: asObject(row.inputSchema),
    outputSchema: asObject(row.outputSchema),
    uiSchema: asObject(row.uiSchema),
    systemPrompt: row.systemPrompt,
    userPromptTemplate: row.userPromptTemplate,
    templateEngine: "mustache",
    capabilityBindings: asObject(row.capabilityBindings),
    dagTemplate: asObject(row.dagTemplate),
    processorKey: row.processorKey,
    timeoutMs: row.timeoutMs,
    maxAttempts: row.maxAttempts,
    maxUnits: row.maxUnits,
    billingKey: row.billingKey,
    pricingPolicy: asObject(row.pricingPolicy),
  };
}

function validateForPublish(row: SkillVersionRow): void {
  if (row.executorType === "builtin_processor" && !row.processorKey.trim()) {
    throw new PlatformError("INVALID_INPUT", "内置处理器 Skill 必须填写 processor_key");
  }
}

async function nextVersion(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], skillId: number) {
  const [row] = await tx
    .select({
      value: sql<number>`coalesce(max(${skillVersions.version}), 0)::int`,
    })
    .from(skillVersions)
    .where(eq(skillVersions.skillId, skillId));
  return Number(row?.value ?? 0) + 1;
}

export type CreateSkillInput = {
  slug: unknown;
  name: unknown;
  category?: unknown;
  description?: unknown;
  icon?: unknown;
  isBuiltin?: unknown;
  createdBy: string;
  content?: SkillVersionContent;
};

export async function createSkill(
  input: CreateSkillInput,
): Promise<{ skill: SkillRow; version: SkillVersionRow }> {
  const slug = requireSlug(input.slug);
  const name = requireText(input.name, "Skill 名称", 128);
  const category = String(input.category ?? "copy").trim().slice(0, 32) || "copy";
  const description = String(input.description ?? "").trim();
  const icon = String(input.icon ?? "").trim().slice(0, 128);
  const content = mergeContent(DEFAULT_CONTENT, input.content ?? {});

  return db.transaction(async (tx) => {
    const existing = await tx.select({ id: skills.id }).from(skills).where(eq(skills.slug, slug)).limit(1);
    if (existing.length) throw new PlatformError("SLUG_CONFLICT", "Skill slug 已存在", 409);

    const [skill] = await tx
      .insert(skills)
      .values({
        slug,
        name,
        category,
        description,
        icon,
        status: "draft",
        activeVersion: 0,
        isBuiltin: Boolean(input.isBuiltin),
        createdBy: input.createdBy,
        updateBy: input.createdBy,
      })
      .returning();
    if (!skill) throw new Error("创建 Skill 失败");

    const [version] = await tx
      .insert(skillVersions)
      .values({
        skillId: skill.id,
        version: 1,
        status: "draft",
        ...content,
        createdBy: input.createdBy,
      })
      .returning();
    if (!version) throw new Error("创建 Skill 草稿失败");

    return { skill, version };
  });
}

export type CreateSkillDraftInput = {
  createdBy: string;
  baseVersion?: number;
  content?: SkillVersionContent;
};

export async function createSkillDraft(
  skillIdInput: unknown,
  input: CreateSkillDraftInput,
): Promise<SkillVersionRow> {
  const skillId = requireId(skillIdInput, "Skill ID");

  return db.transaction(async (tx) => {
    const [skill] = await tx.select().from(skills).where(eq(skills.id, skillId)).for("update");
    if (!skill) throw new PlatformError("VERSION_NOT_FOUND", "Skill 不存在", 404);

    let base: SkillVersionRow | undefined;
    if (input.baseVersion !== undefined) {
      const baseVersion = requireId(input.baseVersion, "基础版本号");
      [base] = await tx
        .select()
        .from(skillVersions)
        .where(and(eq(skillVersions.skillId, skillId), eq(skillVersions.version, baseVersion)))
        .limit(1);
      if (!base) throw new PlatformError("VERSION_NOT_FOUND", "基础版本不存在", 404);
    } else {
      [base] = await tx
        .select()
        .from(skillVersions)
        .where(eq(skillVersions.skillId, skillId))
        .orderBy(desc(skillVersions.version))
        .limit(1);
    }
    if (!base) throw new PlatformError("VERSION_NOT_FOUND", "Skill 尚无可用版本", 404);

    const version = await nextVersion(tx, skillId);
    const [draft] = await tx
      .insert(skillVersions)
      .values({
        skillId,
        version,
        status: "draft",
        ...mergeContent(contentOf(base), input.content ?? {}),
        createdBy: input.createdBy,
      })
      .returning();
    if (!draft) throw new Error("创建 Skill 草稿失败");

    await tx
      .update(skills)
      .set({ updateBy: input.createdBy, updateTime: new Date() })
      .where(eq(skills.id, skillId));

    return draft;
  });
}

export async function updateSkillDraft(
  versionIdInput: unknown,
  patch: SkillVersionContent,
  updatedBy: string,
): Promise<SkillVersionRow> {
  const versionId = requireId(versionIdInput, "版本 ID");

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(skillVersions)
      .where(eq(skillVersions.id, versionId))
      .for("update");
    if (!current) throw new PlatformError("VERSION_NOT_FOUND", "Skill 版本不存在", 404);
    if (current.status !== "draft") {
      throw new PlatformError(
        "VERSION_IMMUTABLE",
        "已发布版本不可修改，请基于当前版本新建草稿",
        409,
      );
    }

    const [updated] = await tx
      .update(skillVersions)
      .set({
        ...mergeContent(contentOf(current), patch),
        updateTime: new Date(),
      })
      .where(eq(skillVersions.id, versionId))
      .returning();
    if (!updated) throw new Error("更新 Skill 草稿失败");

    await tx
      .update(skills)
      .set({ updateBy: updatedBy, updateTime: new Date() })
      .where(eq(skills.id, current.skillId));

    return updated;
  });
}

export async function publishSkillVersion(
  skillIdInput: unknown,
  versionInput: unknown,
  publishedBy: string,
): Promise<{ skill: SkillRow; version: SkillVersionRow }> {
  const skillId = requireId(skillIdInput, "Skill ID");
  const versionNumber = requireId(versionInput, "版本号");

  const result = await db.transaction(async (tx) => {
    const [skill] = await tx.select().from(skills).where(eq(skills.id, skillId)).for("update");
    if (!skill) throw new PlatformError("VERSION_NOT_FOUND", "Skill 不存在", 404);

    const [target] = await tx
      .select()
      .from(skillVersions)
      .where(and(eq(skillVersions.skillId, skillId), eq(skillVersions.version, versionNumber)))
      .for("update");
    if (!target) throw new PlatformError("VERSION_NOT_FOUND", "Skill 版本不存在", 404);
    if (target.status !== "draft") {
      throw new PlatformError("VERSION_STATE_INVALID", "只有草稿版本可以发布", 409);
    }
    validateForPublish(target);

    const now = new Date();
    await tx
      .update(skillVersions)
      .set({ status: "deprecated", updateTime: now })
      .where(
        and(
          eq(skillVersions.skillId, skillId),
          eq(skillVersions.status, "published"),
          ne(skillVersions.version, versionNumber),
        ),
      );

    const [published] = await tx
      .update(skillVersions)
      .set({ status: "published", publishedBy, publishedAt: now, updateTime: now })
      .where(eq(skillVersions.id, target.id))
      .returning();

    const [updatedSkill] = await tx
      .update(skills)
      .set({ activeVersion: versionNumber, status: "published", updateBy: publishedBy, updateTime: now })
      .where(eq(skills.id, skillId))
      .returning();

    return { skill: updatedSkill ?? skill, version: published ?? target };
  });

  await recordAudit({
    adminId: publishedBy,
    action: "skill.publish",
    targetType: "skill",
    targetId: String(skillId),
    after: { version: versionNumber },
  });

  return result;
}

export async function rollbackSkillVersion(
  skillIdInput: unknown,
  versionInput: unknown,
  adminId: string,
): Promise<{ skill: SkillRow; version: SkillVersionRow }> {
  const skillId = requireId(skillIdInput, "Skill ID");
  const versionNumber = requireId(versionInput, "版本号");

  const result = await db.transaction(async (tx) => {
    const [skill] = await tx.select().from(skills).where(eq(skills.id, skillId)).for("update");
    if (!skill) throw new PlatformError("VERSION_NOT_FOUND", "Skill 不存在", 404);

    const [target] = await tx
      .select()
      .from(skillVersions)
      .where(and(eq(skillVersions.skillId, skillId), eq(skillVersions.version, versionNumber)))
      .for("update");
    if (!target) throw new PlatformError("VERSION_NOT_FOUND", "Skill 版本不存在", 404);
    if (target.status === "draft") {
      throw new PlatformError("VERSION_STATE_INVALID", "未发布版本不能回滚", 409);
    }
    if (skill.activeVersion === versionNumber && target.status === "published") {
      return { skill, version: target };
    }

    const now = new Date();
    await tx
      .update(skillVersions)
      .set({ status: "deprecated", updateTime: now })
      .where(
        and(
          eq(skillVersions.skillId, skillId),
          eq(skillVersions.status, "published"),
          ne(skillVersions.version, versionNumber),
        ),
      );

    const [restored] = await tx
      .update(skillVersions)
      .set({ status: "published", updateTime: now })
      .where(eq(skillVersions.id, target.id))
      .returning();

    const [updatedSkill] = await tx
      .update(skills)
      .set({ activeVersion: versionNumber, status: "published", updateBy: adminId, updateTime: now })
      .where(eq(skills.id, skillId))
      .returning();

    return { skill: updatedSkill ?? skill, version: restored ?? target };
  });

  await recordAudit({
    adminId,
    action: "skill.rollback",
    targetType: "skill",
    targetId: String(skillId),
    after: { version: versionNumber },
  });

  return result;
}

export type SkillMetaPatch = {
  name?: unknown;
  category?: unknown;
  description?: unknown;
};

function metaText(
  value: unknown,
  fallback: string,
  field: string,
  max: number,
  required = false,
): string {
  const text = String(value ?? "").trim();
  if (required && !text) throw new PlatformError("INVALID_INPUT", `请填写${field}`);
  if (text.length > max) {
    throw new PlatformError("INVALID_INPUT", `${field} 不能超过 ${max} 个字符`);
  }
  return text;
}

export async function updateSkillMeta(
  skillIdInput: unknown,
  patch: SkillMetaPatch,
  adminId: string,
): Promise<SkillRow> {
  const skillId = requireId(skillIdInput, "Skill ID");
  const [before] = await db.select().from(skills).where(eq(skills.id, skillId)).limit(1);
  if (!before) throw new PlatformError("VERSION_NOT_FOUND", "Skill 不存在", 404);

  const next = {
    name:
      patch.name === undefined
        ? before.name
        : metaText(patch.name, before.name, "技能名称", 128, true),
    category:
      patch.category === undefined
        ? before.category
        : metaText(patch.category, before.category, "分类", 32) || "copy",
    description:
      patch.description === undefined
        ? before.description
        : metaText(patch.description, before.description, "描述", 2000),
  };

  const [updated] = await db
    .update(skills)
    .set({ ...next, updateBy: adminId, updateTime: new Date() })
    .where(eq(skills.id, skillId))
    .returning();
  if (!updated) throw new Error("更新技能失败");

  await recordAudit({
    adminId,
    action: "skill.update_meta",
    targetType: "skill",
    targetId: String(skillId),
    before: {
      name: before.name,
      category: before.category,
      description: before.description,
    },
    after: next,
  });

  return updated;
}

async function updateSkillStatus(
  skillIdInput: unknown,
  adminId: string,
  targetStatus: "published" | "offline",
  action: "skill.online" | "skill.offline",
): Promise<SkillRow> {
  const skillId = requireId(skillIdInput, "Skill ID");
  const result = await db.transaction(async (tx) => {
    const [skill] = await tx.select().from(skills).where(eq(skills.id, skillId)).for("update");
    if (!skill) throw new PlatformError("VERSION_NOT_FOUND", "Skill 不存在", 404);

    if (skill.status === targetStatus) return { before: skill, updated: skill };

    if (targetStatus === "offline") {
      if (skill.status !== "published") {
        throw new PlatformError("VERSION_STATE_INVALID", "只有已发布的技能可以下线", 409);
      }
    } else {
      if (skill.status !== "offline") {
        throw new PlatformError("VERSION_STATE_INVALID", "只有已下线的技能可以重新上线", 409);
      }
      if (skill.activeVersion <= 0) {
        throw new PlatformError("VERSION_STATE_INVALID", "技能尚无生效版本，无法上线", 409);
      }
      const [version] = await tx
        .select()
        .from(skillVersions)
        .where(
          and(
            eq(skillVersions.skillId, skillId),
            eq(skillVersions.version, skill.activeVersion),
          ),
        )
        .limit(1);
      if (!version || version.status !== "published") {
        throw new PlatformError(
          "VERSION_STATE_INVALID",
          "生效版本不是已发布状态，请先发布草稿或回滚",
          409,
        );
      }
    }

    const [updated] = await tx
      .update(skills)
      .set({ status: targetStatus, updateBy: adminId, updateTime: new Date() })
      .where(eq(skills.id, skillId))
      .returning();
    if (!updated) throw new Error("更新技能状态失败");
    return { before: skill, updated };
  });

  if (result.before.status !== result.updated.status) {
    await recordAudit({
      adminId,
      action,
      targetType: "skill",
      targetId: String(skillId),
      before: { status: result.before.status },
      after: { status: result.updated.status },
    });
  }
  return result.updated;
}

export function offlineSkill(skillIdInput: unknown, adminId: string): Promise<SkillRow> {
  return updateSkillStatus(skillIdInput, adminId, "offline", "skill.offline");
}

export function onlineSkill(skillIdInput: unknown, adminId: string): Promise<SkillRow> {
  return updateSkillStatus(skillIdInput, adminId, "published", "skill.online");
}

export async function deleteSkill(
  skillIdInput: unknown,
  adminId: string,
): Promise<{ id: number; slug: string }> {
  const skillId = requireId(skillIdInput, "Skill ID");

  const deleted = await db.transaction(async (tx) => {
    const [skill] = await tx.select().from(skills).where(eq(skills.id, skillId)).for("update");
    if (!skill) throw new PlatformError("VERSION_NOT_FOUND", "Skill 不存在", 404);

    const [scenarioRef] = await tx
      .select({ id: scenarioVersions.id })
      .from(scenarioVersions)
      .where(
        sql`jsonb_typeof(${scenarioVersions.stepsConfig}) = 'array' and exists (select 1 from jsonb_array_elements(${scenarioVersions.stepsConfig}) as elem where elem->>'skillSlug' = ${skill.slug})`,
      )
      .limit(1);
    if (scenarioRef) {
      throw new PlatformError(
        "SKILL_IN_USE",
        "该技能已被业务场景版本引用，不能删除；请改为下线以保留场景配置",
        409,
      );
    }

    const [runRef] = await tx
      .select({ id: runSteps.id })
      .from(runSteps)
      .where(eq(runSteps.skillId, skillId))
      .limit(1);
    if (runRef) {
      throw new PlatformError(
        "SKILL_IN_USE",
        "该技能已有运行记录，不能删除；请改为下线以保留历史记录",
        409,
      );
    }

    await tx.delete(skillVersions).where(eq(skillVersions.skillId, skillId));
    await tx.delete(skills).where(eq(skills.id, skillId));
    return skill;
  });

  await recordAudit({
    adminId,
    action: "skill.delete",
    targetType: "skill",
    targetId: String(skillId),
    before: {
      slug: deleted.slug,
      name: deleted.name,
      status: deleted.status,
      activeVersion: deleted.activeVersion,
    },
  });

  return { id: deleted.id, slug: deleted.slug };
}

export type ListSkillsOptions = {
  keyword?: string;
  status?: string;
};

export async function listSkills(options: ListSkillsOptions = {}): Promise<SkillRow[]> {
  const keyword = (options.keyword ?? "").trim();
  const status = (options.status ?? "").trim();
  const conditions = [];
  if (keyword) {
    const pattern = `%${keyword.replace(/[%_\\]/g, (char) => `\\${char}`)}%`;
    conditions.push(or(ilike(skills.name, pattern), ilike(skills.slug, pattern)));
  }
  if (status === "draft" || status === "published" || status === "offline") {
    conditions.push(eq(skills.status, status));
  }
  return db
    .select()
    .from(skills)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(skills.updateTime), desc(skills.id))
    .limit(200);
}

export async function getSkill(skillIdInput: unknown): Promise<SkillRow | null> {
  const skillId = requireId(skillIdInput, "Skill ID");
  const [row] = await db.select().from(skills).where(eq(skills.id, skillId)).limit(1);
  return row ?? null;
}

export async function getSkillBySlug(slug: string): Promise<SkillRow | null> {
  const [row] = await db.select().from(skills).where(eq(skills.slug, slug.trim().toLowerCase())).limit(1);
  return row ?? null;
}

export async function getSkillVersion(versionIdInput: unknown): Promise<SkillVersionRow | null> {
  const versionId = requireId(versionIdInput, "版本 ID");
  const [row] = await db.select().from(skillVersions).where(eq(skillVersions.id, versionId)).limit(1);
  return row ?? null;
}

export async function listSkillVersions(skillIdInput: unknown): Promise<SkillVersionRow[]> {
  const skillId = requireId(skillIdInput, "Skill ID");
  return db
    .select()
    .from(skillVersions)
    .where(eq(skillVersions.skillId, skillId))
    .orderBy(desc(skillVersions.version));
}

export async function getActiveSkillVersion(
  skillIdInput: unknown,
): Promise<{ skill: SkillRow; version: SkillVersionRow } | null> {
  const skillId = requireId(skillIdInput, "Skill ID");
  const [skill] = await db.select().from(skills).where(eq(skills.id, skillId)).limit(1);
  if (!skill || skill.status !== "published" || skill.activeVersion <= 0) return null;

  const [version] = await db
    .select()
    .from(skillVersions)
    .where(
      and(eq(skillVersions.skillId, skillId), eq(skillVersions.version, skill.activeVersion)),
    )
    .limit(1);
  if (!version || version.status !== "published") return null;
  return { skill, version };
}

export async function getActiveSkillBySlug(
  slug: string,
): Promise<{ skill: SkillRow; version: SkillVersionRow } | null> {
  const skill = await getSkillBySlug(slug);
  if (!skill) return null;
  return getActiveSkillVersion(skill.id);
}

/** 批量按 slug 查询技能及其已发布版本，供预设补齐等批量场景减少远程库往返。 */
export async function getSkillsWithActiveVersionsBySlugs(
  slugsInput: string[],
): Promise<Map<string, { skill: SkillRow; version: SkillVersionRow | null }>> {
  const slugList = [...new Set(slugsInput.map((slug) => slug.trim().toLowerCase()).filter(Boolean))];
  if (!slugList.length) return new Map();

  const rows = await db.select().from(skills).where(inArray(skills.slug, slugList));
  const activeRows = rows.filter((row) => row.status === "published" && row.activeVersion > 0);
  const versions = activeRows.length
    ? await db
        .select()
        .from(skillVersions)
        .where(
          and(
            inArray(
              skillVersions.skillId,
              activeRows.map((row) => row.id),
            ),
            eq(skillVersions.status, "published"),
          ),
        )
    : [];
  const versionMap = new Map<string, SkillVersionRow>();
  for (const version of versions) {
    versionMap.set(`${version.skillId}:${version.version}`, version);
  }

  const result = new Map<string, { skill: SkillRow; version: SkillVersionRow | null }>();
  for (const skill of rows) {
    const version =
      skill.status === "published" && skill.activeVersion > 0
        ? versionMap.get(`${skill.id}:${skill.activeVersion}`) ?? null
        : null;
    result.set(skill.slug, { skill, version });
  }
  return result;
}
