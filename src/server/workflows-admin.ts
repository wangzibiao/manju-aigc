import { and, count, desc, eq, ilike, inArray, or } from "drizzle-orm";

import { auditLogs, db, imageProjectNodes, imageProjects, users } from "@/server/db";

export type AdminWorkflowItem = {
  id: number;
  title: string;
  description: string;
  ownerId: number;
  ownerName: string;
  ownerUsername: string;
  nodeCount: number;
  isPublic: boolean;
  isOfficial: boolean;
  createTime: string;
  updateTime: string;
};

export type AdminWorkflowFilters = {
  keyword: string;
  filter: "all" | "public" | "official";
  page: number;
  pageSize: number;
};

export type AdminWorkflowListResult = {
  items: AdminWorkflowItem[];
  total: number;
  page: number;
  pageSize: number;
};

function ownerLabel(username: string, nickname: string, ownerId: number): string {
  return nickname.trim() || username.trim() || `用户 ${ownerId}`;
}

export async function listAdminWorkflows(
  input: AdminWorkflowFilters,
): Promise<AdminWorkflowListResult> {
  const conditions = [];
  const keyword = input.keyword.trim();
  if (keyword) {
    const pattern = `%${keyword}%`;
    const maybeId = Number(keyword);
    conditions.push(
      or(
        ilike(imageProjects.title, pattern),
        ilike(imageProjects.description, pattern),
        ilike(users.username, pattern),
        ilike(users.nickname, pattern),
        ...(Number.isInteger(maybeId) && maybeId > 0 ? [eq(imageProjects.id, maybeId)] : []),
      ),
    );
  }
  if (input.filter === "public") conditions.push(eq(imageProjects.isPublic, true));
  if (input.filter === "official") conditions.push(eq(imageProjects.isOfficial, true));
  const where = conditions.length ? and(...conditions) : undefined;

  const [totalRow] = await db
    .select({ value: count() })
    .from(imageProjects)
    .leftJoin(users, eq(users.id, imageProjects.userId))
    .where(where);

  const rows = await db
    .select({
      id: imageProjects.id,
      title: imageProjects.title,
      description: imageProjects.description,
      ownerId: imageProjects.userId,
      username: users.username,
      nickname: users.nickname,
      isPublic: imageProjects.isPublic,
      isOfficial: imageProjects.isOfficial,
      createTime: imageProjects.createTime,
      updateTime: imageProjects.updateTime,
    })
    .from(imageProjects)
    .leftJoin(users, eq(users.id, imageProjects.userId))
    .where(where)
    .orderBy(desc(imageProjects.updateTime))
    .limit(input.pageSize)
    .offset((input.page - 1) * input.pageSize);

  const ids = rows.map((row) => row.id);
  const counts = ids.length
    ? await db
        .select({ projectId: imageProjectNodes.projectId, value: count() })
        .from(imageProjectNodes)
        .where(inArray(imageProjectNodes.projectId, ids))
        .groupBy(imageProjectNodes.projectId)
    : [];
  const nodeCounts = new Map(counts.map((row) => [row.projectId, Number(row.value)]));

  return {
    items: rows.map((row) => ({
      id: row.id,
      title: row.title || "未命名工作流",
      description: row.description || "",
      ownerId: row.ownerId,
      ownerName: ownerLabel(row.username ?? "", row.nickname ?? "", row.ownerId),
      ownerUsername: row.username ?? "",
      nodeCount: nodeCounts.get(row.id) ?? 0,
      isPublic: row.isPublic,
      isOfficial: row.isOfficial,
      createTime: row.createTime.toISOString(),
      updateTime: row.updateTime.toISOString(),
    })),
    total: Number(totalRow?.value ?? 0),
    page: input.page,
    pageSize: input.pageSize,
  };
}

export async function updateWorkflowFlags(
  adminId: string,
  input: { ids: number[]; isPublic?: boolean; isOfficial?: boolean },
): Promise<{ affected: number }> {
  if (!input.ids.length) throw new Error("请选择工作流");
  if (input.isPublic === undefined && input.isOfficial === undefined) {
    throw new Error("没有需要修改的开关");
  }

  const existing = await db
    .select({ id: imageProjects.id })
    .from(imageProjects)
    .where(inArray(imageProjects.id, input.ids));
  if (!existing.length) return { affected: 0 };

  const updated = await db
    .update(imageProjects)
    .set({
      ...(input.isPublic !== undefined ? { isPublic: input.isPublic } : {}),
      ...(input.isOfficial !== undefined ? { isOfficial: input.isOfficial } : {}),
      updateTime: new Date(),
    })
    .where(inArray(imageProjects.id, existing.map((row) => row.id)))
    .returning({ id: imageProjects.id });

  await db.insert(auditLogs).values({
    adminId,
    action: "workflow_flags_update",
    targetType: "image_project",
    targetId: String(updated[0]?.id ?? ""),
    after: {
      ids: updated.map((row) => row.id),
      ...(input.isPublic !== undefined ? { isPublic: input.isPublic } : {}),
      ...(input.isOfficial !== undefined ? { isOfficial: input.isOfficial } : {}),
    },
  });

  return { affected: updated.length };
}
