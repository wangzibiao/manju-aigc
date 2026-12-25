import { and, desc, eq, ilike, inArray, ne, or, sql } from "drizzle-orm";

import { recordAudit } from "@/server/audit";
import { db } from "@/server/db";
import { dictionaries, dictionaryVersions, skillVersions } from "@/server/db/schema";
import { PlatformError } from "@/server/platform-error";

export type DictionaryRow = typeof dictionaries.$inferSelect;
export type DictionaryVersionRow = typeof dictionaryVersions.$inferSelect;
export type DictionaryStatus = "draft" | "published" | "offline";
export type DictionaryVersionStatus = "draft" | "published" | "deprecated";

type JsonObject = Record<string, unknown>;

export type DictionaryRef = {
  namespace: string;
  key: string;
};

export type DictionarySnapshotEntry = {
  dictionaryId: number;
  label: string;
  version: number;
  schemaVersion: string;
  payload: JsonObject;
};

export type DictionarySnapshot = Record<string, Record<string, DictionarySnapshotEntry>>;

export type CreateDictionaryInput = {
  namespace: unknown;
  key: unknown;
  label?: unknown;
  description?: unknown;
  sort?: unknown;
  createdBy: string;
  payload?: unknown;
  schemaVersion?: unknown;
};

export type CreateDictionaryDraftInput = {
  createdBy: string;
  baseVersion?: number;
  payload?: unknown;
  schemaVersion?: unknown;
};

export type UpdateDictionaryDraftInput = {
  payload?: unknown;
  schemaVersion?: unknown;
};

const KEY_PATTERN = /^[a-z0-9][a-z0-9_.-]{0,63}$/;

function asObject(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

function objectInput(value: unknown, field: string): JsonObject {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new PlatformError("INVALID_INPUT", `${field} 必须是 JSON 对象`);
  }
  return value as JsonObject;
}

function requireKey(value: unknown, field: string): string {
  const text = String(value ?? "").trim().toLowerCase();
  if (!KEY_PATTERN.test(text)) {
    throw new PlatformError(
      "INVALID_INPUT",
      `${field} 只能使用小写字母、数字、下划线、点和短横线`,
    );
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

function schemaVersionOf(value: unknown, fallback = "1"): string {
  const text = value === undefined ? fallback : String(value).trim();
  if (!text || text.length > 32) {
    throw new PlatformError("INVALID_INPUT", "schema_version 不能为空且不能超过 32 个字符");
  }
  return text;
}

function sortOf(value: unknown): number {
  const sort = value === undefined ? 0 : Number(value);
  if (!Number.isInteger(sort) || sort < -1_000_000 || sort > 1_000_000) {
    throw new PlatformError("INVALID_INPUT", "字典排序值错误");
  }
  return sort;
}

function textOf(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

async function nextVersion(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  dictionaryId: number,
) {
  const [row] = await tx
    .select({
      value: sql<number>`coalesce(max(${dictionaryVersions.version}), 0)::int`,
    })
    .from(dictionaryVersions)
    .where(eq(dictionaryVersions.dictionaryId, dictionaryId));
  return Number(row?.value ?? 0) + 1;
}

export async function createDictionary(
  input: CreateDictionaryInput,
): Promise<{ dictionary: DictionaryRow; version: DictionaryVersionRow }> {
  const namespace = requireKey(input.namespace, "字典命名空间");
  const key = requireKey(input.key, "字典 key");
  const label = textOf(input.label, 128);
  const description = textOf(input.description, 2000);
  const sort = sortOf(input.sort);
  const payload =
    input.payload === undefined ? {} : objectInput(input.payload, "字典内容");
  const schemaVersion = schemaVersionOf(input.schemaVersion);

  return db.transaction(async (tx) => {
    const existing = await tx
      .select({ id: dictionaries.id })
      .from(dictionaries)
      .where(and(eq(dictionaries.namespace, namespace), eq(dictionaries.key, key)))
      .limit(1);
    if (existing.length) {
      throw new PlatformError("SLUG_CONFLICT", "该命名空间下的字典 key 已存在", 409);
    }

    const [dictionary] = await tx
      .insert(dictionaries)
      .values({
        namespace,
        key,
        label,
        description,
        status: "draft",
        activeVersion: 0,
        sort,
        createdBy: input.createdBy,
      })
      .returning();
    if (!dictionary) throw new Error("创建字典失败");

    const [version] = await tx
      .insert(dictionaryVersions)
      .values({
        dictionaryId: dictionary.id,
        version: 1,
        payload,
        schemaVersion,
        status: "draft",
        createdBy: input.createdBy,
      })
      .returning();
    if (!version) throw new Error("创建字典草稿失败");

    return { dictionary, version };
  });
}

export async function createDictionaryDraft(
  dictionaryIdInput: unknown,
  input: CreateDictionaryDraftInput,
): Promise<DictionaryVersionRow> {
  const dictionaryId = requireId(dictionaryIdInput, "字典 ID");

  return db.transaction(async (tx) => {
    const [dictionary] = await tx
      .select()
      .from(dictionaries)
      .where(eq(dictionaries.id, dictionaryId))
      .for("update");
    if (!dictionary) throw new PlatformError("DICTIONARY_NOT_FOUND", "字典不存在", 404);

    let base: DictionaryVersionRow | undefined;
    if (input.baseVersion !== undefined) {
      const baseVersion = requireId(input.baseVersion, "基础版本号");
      [base] = await tx
        .select()
        .from(dictionaryVersions)
        .where(
          and(
            eq(dictionaryVersions.dictionaryId, dictionaryId),
            eq(dictionaryVersions.version, baseVersion),
          ),
        )
        .limit(1);
      if (!base) throw new PlatformError("VERSION_NOT_FOUND", "基础字典版本不存在", 404);
    } else if (dictionary.activeVersion > 0) {
      [base] = await tx
        .select()
        .from(dictionaryVersions)
        .where(
          and(
            eq(dictionaryVersions.dictionaryId, dictionaryId),
            eq(dictionaryVersions.version, dictionary.activeVersion),
          ),
        )
        .limit(1);
    } else {
      [base] = await tx
        .select()
        .from(dictionaryVersions)
        .where(eq(dictionaryVersions.dictionaryId, dictionaryId))
        .orderBy(desc(dictionaryVersions.version))
        .limit(1);
    }
    if (!base) throw new PlatformError("VERSION_NOT_FOUND", "字典尚无可用版本", 404);

    const version = await nextVersion(tx, dictionaryId);
    const payload =
      input.payload === undefined ? asObject(base.payload) : objectInput(input.payload, "字典内容");
    const schemaVersion =
      input.schemaVersion === undefined
        ? base.schemaVersion
        : schemaVersionOf(input.schemaVersion);

    const [draft] = await tx
      .insert(dictionaryVersions)
      .values({
        dictionaryId,
        version,
        payload,
        schemaVersion,
        status: "draft",
        createdBy: input.createdBy,
      })
      .returning();
    if (!draft) throw new Error("创建字典草稿失败");

    await tx
      .update(dictionaries)
      .set({ updateTime: new Date() })
      .where(eq(dictionaries.id, dictionaryId));

    return draft;
  });
}

export async function updateDictionaryDraft(
  versionIdInput: unknown,
  input: UpdateDictionaryDraftInput,
): Promise<DictionaryVersionRow> {
  const versionId = requireId(versionIdInput, "版本 ID");

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(dictionaryVersions)
      .where(eq(dictionaryVersions.id, versionId))
      .for("update");
    if (!current) throw new PlatformError("VERSION_NOT_FOUND", "字典版本不存在", 404);
    if (current.status !== "draft") {
      throw new PlatformError(
        "VERSION_IMMUTABLE",
        "已发布字典版本不可修改，请基于当前版本新建草稿",
        409,
      );
    }

    const [updated] = await tx
      .update(dictionaryVersions)
      .set({
        payload:
          input.payload === undefined
            ? asObject(current.payload)
            : objectInput(input.payload, "字典内容"),
        schemaVersion:
          input.schemaVersion === undefined
            ? current.schemaVersion
            : schemaVersionOf(input.schemaVersion),
      })
      .where(eq(dictionaryVersions.id, versionId))
      .returning();
    if (!updated) throw new Error("更新字典草稿失败");

    await tx
      .update(dictionaries)
      .set({ updateTime: new Date() })
      .where(eq(dictionaries.id, current.dictionaryId));

    return updated;
  });
}

export async function publishDictionaryVersion(
  dictionaryIdInput: unknown,
  versionInput: unknown,
  publishedBy: string,
): Promise<{ dictionary: DictionaryRow; version: DictionaryVersionRow }> {
  const dictionaryId = requireId(dictionaryIdInput, "字典 ID");
  const versionNumber = requireId(versionInput, "版本号");

  const result = await db.transaction(async (tx) => {
    const [dictionary] = await tx
      .select()
      .from(dictionaries)
      .where(eq(dictionaries.id, dictionaryId))
      .for("update");
    if (!dictionary) throw new PlatformError("DICTIONARY_NOT_FOUND", "字典不存在", 404);

    const [target] = await tx
      .select()
      .from(dictionaryVersions)
      .where(
        and(
          eq(dictionaryVersions.dictionaryId, dictionaryId),
          eq(dictionaryVersions.version, versionNumber),
        ),
      )
      .for("update");
    if (!target) throw new PlatformError("VERSION_NOT_FOUND", "字典版本不存在", 404);
    if (target.status !== "draft") {
      throw new PlatformError("VERSION_STATE_INVALID", "只有草稿版本可以发布", 409);
    }
    objectInput(target.payload, "字典内容");

    const now = new Date();
    await tx
      .update(dictionaryVersions)
      .set({ status: "deprecated" })
      .where(
        and(
          eq(dictionaryVersions.dictionaryId, dictionaryId),
          eq(dictionaryVersions.status, "published"),
          ne(dictionaryVersions.version, versionNumber),
        ),
      );

    const [published] = await tx
      .update(dictionaryVersions)
      .set({ status: "published" })
      .where(eq(dictionaryVersions.id, target.id))
      .returning();

    const [updated] = await tx
      .update(dictionaries)
      .set({
        activeVersion: versionNumber,
        status: "published",
        updateTime: now,
      })
      .where(eq(dictionaries.id, dictionaryId))
      .returning();

    return { dictionary: updated ?? dictionary, version: published ?? target };
  });

  await recordAudit({
    adminId: publishedBy,
    action: "dictionary.publish",
    targetType: "dictionary",
    targetId: String(dictionaryId),
    after: { version: versionNumber },
  });

  return result;
}

export async function rollbackDictionaryVersion(
  dictionaryIdInput: unknown,
  versionInput: unknown,
  adminId: string,
): Promise<{ dictionary: DictionaryRow; version: DictionaryVersionRow }> {
  const dictionaryId = requireId(dictionaryIdInput, "字典 ID");
  const versionNumber = requireId(versionInput, "版本号");

  const result = await db.transaction(async (tx) => {
    const [dictionary] = await tx
      .select()
      .from(dictionaries)
      .where(eq(dictionaries.id, dictionaryId))
      .for("update");
    if (!dictionary) throw new PlatformError("DICTIONARY_NOT_FOUND", "字典不存在", 404);

    const [target] = await tx
      .select()
      .from(dictionaryVersions)
      .where(
        and(
          eq(dictionaryVersions.dictionaryId, dictionaryId),
          eq(dictionaryVersions.version, versionNumber),
        ),
      )
      .for("update");
    if (!target) throw new PlatformError("VERSION_NOT_FOUND", "字典版本不存在", 404);
    if (target.status === "draft") {
      throw new PlatformError("VERSION_STATE_INVALID", "未发布版本不能回滚", 409);
    }
    if (dictionary.activeVersion === versionNumber && target.status === "published") {
      return { dictionary, version: target };
    }

    const now = new Date();
    await tx
      .update(dictionaryVersions)
      .set({ status: "deprecated" })
      .where(
        and(
          eq(dictionaryVersions.dictionaryId, dictionaryId),
          eq(dictionaryVersions.status, "published"),
          ne(dictionaryVersions.version, versionNumber),
        ),
      );

    const [restored] = await tx
      .update(dictionaryVersions)
      .set({ status: "published" })
      .where(eq(dictionaryVersions.id, target.id))
      .returning();

    const [updated] = await tx
      .update(dictionaries)
      .set({
        activeVersion: versionNumber,
        status: "published",
        updateTime: now,
      })
      .where(eq(dictionaries.id, dictionaryId))
      .returning();

    return { dictionary: updated ?? dictionary, version: restored ?? target };
  });

  await recordAudit({
    adminId,
    action: "dictionary.rollback",
    targetType: "dictionary",
    targetId: String(dictionaryId),
    after: { version: versionNumber },
  });

  return result;
}

export type DictionaryMetaPatch = {
  label?: unknown;
  description?: unknown;
  sort?: unknown;
};

export async function updateDictionaryMeta(
  dictionaryIdInput: unknown,
  patch: DictionaryMetaPatch,
  adminId: string,
): Promise<DictionaryRow> {
  const dictionaryId = requireId(dictionaryIdInput, "字典 ID");
  const [before] = await db
    .select()
    .from(dictionaries)
    .where(eq(dictionaries.id, dictionaryId))
    .limit(1);
  if (!before) throw new PlatformError("DICTIONARY_NOT_FOUND", "字典不存在", 404);

  const next = {
    label:
      patch.label === undefined
        ? before.label
        : textOf(patch.label, 128),
    description:
      patch.description === undefined
        ? before.description
        : textOf(patch.description, 2000),
    sort: patch.sort === undefined ? before.sort : sortOf(patch.sort),
  };

  const [updated] = await db
    .update(dictionaries)
    .set({ ...next, updateTime: new Date() })
    .where(eq(dictionaries.id, dictionaryId))
    .returning();
  if (!updated) throw new Error("更新字典失败");

  await recordAudit({
    adminId,
    action: "dictionary.update_meta",
    targetType: "dictionary",
    targetId: String(dictionaryId),
    before: {
      label: before.label,
      description: before.description,
      sort: before.sort,
    },
    after: next,
  });

  return updated;
}

async function updateDictionaryStatus(
  dictionaryIdInput: unknown,
  adminId: string,
  targetStatus: "published" | "offline",
  action: "dictionary.online" | "dictionary.offline",
): Promise<DictionaryRow> {
  const dictionaryId = requireId(dictionaryIdInput, "字典 ID");
  const result = await db.transaction(async (tx) => {
    const [dictionary] = await tx
      .select()
      .from(dictionaries)
      .where(eq(dictionaries.id, dictionaryId))
      .for("update");
    if (!dictionary) throw new PlatformError("DICTIONARY_NOT_FOUND", "字典不存在", 404);

    if (dictionary.status === targetStatus) {
      return { before: dictionary, updated: dictionary };
    }

    if (targetStatus === "offline") {
      if (dictionary.status !== "published") {
        throw new PlatformError("VERSION_STATE_INVALID", "只有已发布的字典可以下线", 409);
      }
    } else {
      if (dictionary.status !== "offline") {
        throw new PlatformError("VERSION_STATE_INVALID", "只有已下线的字典可以重新上线", 409);
      }
      if (dictionary.activeVersion <= 0) {
        throw new PlatformError("VERSION_STATE_INVALID", "字典尚无生效版本，无法上线", 409);
      }
      const [version] = await tx
        .select()
        .from(dictionaryVersions)
        .where(
          and(
            eq(dictionaryVersions.dictionaryId, dictionaryId),
            eq(dictionaryVersions.version, dictionary.activeVersion),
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
      .update(dictionaries)
      .set({ status: targetStatus, updateTime: new Date() })
      .where(eq(dictionaries.id, dictionaryId))
      .returning();
    if (!updated) throw new Error("更新字典状态失败");
    return { before: dictionary, updated };
  });

  if (result.before.status !== result.updated.status) {
    await recordAudit({
      adminId,
      action,
      targetType: "dictionary",
      targetId: String(dictionaryId),
      before: { status: result.before.status },
      after: { status: result.updated.status },
    });
  }
  return result.updated;
}

export function offlineDictionary(
  dictionaryIdInput: unknown,
  adminId: string,
): Promise<DictionaryRow> {
  return updateDictionaryStatus(dictionaryIdInput, adminId, "offline", "dictionary.offline");
}

export function onlineDictionary(
  dictionaryIdInput: unknown,
  adminId: string,
): Promise<DictionaryRow> {
  return updateDictionaryStatus(dictionaryIdInput, adminId, "published", "dictionary.online");
}

export async function deleteDictionary(
  dictionaryIdInput: unknown,
  adminId: string,
): Promise<{ id: number; namespace: string; key: string }> {
  const dictionaryId = requireId(dictionaryIdInput, "字典 ID");

  const deleted = await db.transaction(async (tx) => {
    const [dictionary] = await tx
      .select()
      .from(dictionaries)
      .where(eq(dictionaries.id, dictionaryId))
      .for("update");
    if (!dictionary) throw new PlatformError("DICTIONARY_NOT_FOUND", "字典不存在", 404);

    const needle = `{{dict.${dictionary.namespace}[${dictionary.key}]`;
    const [skillRef] = await tx
      .select({ id: skillVersions.id })
      .from(skillVersions)
      .where(
        sql`position(${needle} in ${skillVersions.systemPrompt}) > 0 or position(${needle} in ${skillVersions.userPromptTemplate}) > 0`,
      )
      .limit(1);
    if (skillRef) {
      throw new PlatformError(
        "DICTIONARY_IN_USE",
        "该字典已被技能提示词引用，不能删除；请改为下线以保留技能配置",
        409,
      );
    }

    await tx
      .delete(dictionaryVersions)
      .where(eq(dictionaryVersions.dictionaryId, dictionaryId));
    await tx.delete(dictionaries).where(eq(dictionaries.id, dictionaryId));
    return dictionary;
  });

  await recordAudit({
    adminId,
    action: "dictionary.delete",
    targetType: "dictionary",
    targetId: String(dictionaryId),
    before: {
      namespace: deleted.namespace,
      key: deleted.key,
      label: deleted.label,
      status: deleted.status,
      activeVersion: deleted.activeVersion,
    },
  });

  return { id: deleted.id, namespace: deleted.namespace, key: deleted.key };
}

export type ListDictionariesOptions = {
  keyword?: string;
  status?: string;
};

export async function listDictionaries(
  options: ListDictionariesOptions = {},
): Promise<DictionaryRow[]> {
  const keyword = (options.keyword ?? "").trim();
  const status = (options.status ?? "").trim();
  const conditions = [];
  if (keyword) {
    const pattern = `%${keyword.replace(/[%_\\]/g, (char) => `\\${char}`)}%`;
    conditions.push(
      or(
        ilike(dictionaries.label, pattern),
        ilike(dictionaries.namespace, pattern),
        ilike(dictionaries.key, pattern),
      ),
    );
  }
  if (status === "draft" || status === "published" || status === "offline") {
    conditions.push(eq(dictionaries.status, status));
  }
  return db
    .select()
    .from(dictionaries)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(dictionaries.updateTime), desc(dictionaries.id))
    .limit(200);
}

export async function getDictionary(
  namespaceInput: unknown,
  keyInput: unknown,
): Promise<DictionaryRow | null> {
  const namespace = requireKey(namespaceInput, "字典命名空间");
  const key = requireKey(keyInput, "字典 key");
  const [row] = await db
    .select()
    .from(dictionaries)
    .where(and(eq(dictionaries.namespace, namespace), eq(dictionaries.key, key)))
    .limit(1);
  return row ?? null;
}

export async function getDictionaryById(idInput: unknown): Promise<DictionaryRow | null> {
  const id = requireId(idInput, "字典 ID");
  const [row] = await db.select().from(dictionaries).where(eq(dictionaries.id, id)).limit(1);
  return row ?? null;
}

export async function getDictionaryVersion(
  versionIdInput: unknown,
): Promise<DictionaryVersionRow | null> {
  const versionId = requireId(versionIdInput, "版本 ID");
  const [row] = await db
    .select()
    .from(dictionaryVersions)
    .where(eq(dictionaryVersions.id, versionId))
    .limit(1);
  return row ?? null;
}

export async function listDictionaryVersions(
  dictionaryIdInput: unknown,
): Promise<DictionaryVersionRow[]> {
  const dictionaryId = requireId(dictionaryIdInput, "字典 ID");
  return db
    .select()
    .from(dictionaryVersions)
    .where(eq(dictionaryVersions.dictionaryId, dictionaryId))
    .orderBy(desc(dictionaryVersions.version));
}

export async function getActiveDictionary(
  namespaceInput: unknown,
  keyInput: unknown,
): Promise<{ dictionary: DictionaryRow; version: DictionaryVersionRow } | null> {
  const dictionary = await getDictionary(namespaceInput, keyInput);
  if (!dictionary || dictionary.status !== "published" || dictionary.activeVersion <= 0) {
    return null;
  }

  const [version] = await db
    .select()
    .from(dictionaryVersions)
    .where(
      and(
        eq(dictionaryVersions.dictionaryId, dictionary.id),
        eq(dictionaryVersions.version, dictionary.activeVersion),
      ),
    )
    .limit(1);
  if (!version || version.status !== "published") return null;
  return { dictionary, version };
}

function normalizeRefs(refs: DictionaryRef[]): DictionaryRef[] {
  const seen = new Set<string>();
  const result: DictionaryRef[] = [];
  for (const ref of refs) {
    const namespace = requireKey(ref.namespace, "字典命名空间");
    const key = requireKey(ref.key, "字典 key");
    const id = `${namespace}\u0000${key}`;
    if (seen.has(id)) continue;
    seen.add(id);
    result.push({ namespace, key });
  }
  return result;
}

/**
 * 创建 Run 时冻结字典内容。只读取已发布版本，缺失或未发布直接报错，
 * 不允许用草稿或空对象静默替代。
 */
export async function snapshotDictionaries(
  refs: DictionaryRef[],
): Promise<DictionarySnapshot> {
  const normalized = normalizeRefs(refs);
  if (!normalized.length) return {};

  const conditions = normalized.map((ref) =>
    and(eq(dictionaries.namespace, ref.namespace), eq(dictionaries.key, ref.key)),
  );
  const rows = await db.select().from(dictionaries).where(or(...conditions));

  const byRef = new Map<string, DictionaryRow>();
  for (const row of rows) {
    byRef.set(`${row.namespace}\u0000${row.key}`, row);
  }

  const dictionaryIds = rows
    .filter((row) => row.status === "published" && row.activeVersion > 0)
    .map((row) => row.id);

  const versions = dictionaryIds.length
    ? await db
        .select()
        .from(dictionaryVersions)
        .where(inArray(dictionaryVersions.dictionaryId, dictionaryIds))
    : [];
  const versionByKey = new Map<string, DictionaryVersionRow>();
  for (const version of versions) {
    versionByKey.set(`${version.dictionaryId}\u0000${version.version}`, version);
  }

  const snapshot: DictionarySnapshot = {};
  for (const ref of normalized) {
    const dictionary = byRef.get(`${ref.namespace}\u0000${ref.key}`);
    if (!dictionary) {
      throw new PlatformError(
        "DICTIONARY_NOT_FOUND",
        `字典 ${ref.namespace}[${ref.key}] 不存在`,
        404,
      );
    }
    if (dictionary.status !== "published" || dictionary.activeVersion <= 0) {
      throw new PlatformError(
        "DICTIONARY_NOT_PUBLISHED",
        `字典 ${ref.namespace}[${ref.key}] 尚未发布`,
        409,
      );
    }

    const version = versionByKey.get(`${dictionary.id}\u0000${dictionary.activeVersion}`);
    if (!version || version.status !== "published") {
      throw new PlatformError(
        "DICTIONARY_NOT_PUBLISHED",
        `字典 ${ref.namespace}[${ref.key}] 的激活版本不可用`,
        409,
      );
    }

    const bucket = snapshot[ref.namespace] ?? {};
    bucket[ref.key] = {
      dictionaryId: dictionary.id,
      label: dictionary.label,
      version: version.version,
      schemaVersion: version.schemaVersion,
      payload: asObject(version.payload),
    };
    snapshot[ref.namespace] = bucket;
  }

  return snapshot;
}
