import { and, desc, eq, inArray, isNull } from "drizzle-orm";

import { auditLogs, db, projects, reviewRecords, workShares } from "@/server/db";
import { createNotifications, type CreateNotificationInput } from "@/server/notifications";

export type TargetType = "generation" | "submission" | "share";
export type ReviewStatus = "pending" | "approved" | "rejected";
export type ReviewAction = "approve" | "reject" | "assign";

export type ReviewItem = {
  id: string;
  type: TargetType;
  targetId: number;
  title: string;
  summary: string;
  coverUrl: string;
  author: string;
  status: ReviewStatus;
  reason: string;
  reviewer: string;
  createTime: string;
  targetStatus: string;
  link: string;
};

export type ReviewCounts = {
  all: number;
  generation: number;
  submission: number;
  share: number;
  pending: number;
};

export type ReviewFilters = {
  type: TargetType | "all";
  status: ReviewStatus | "all";
  keyword: string;
  page: number;
  pageSize: number;
};

export type ReviewListResult = {
  items: ReviewItem[];
  total: number;
  page: number;
  pageSize: number;
  counts: ReviewCounts;
};

type ReviewRecordRow = {
  targetType: string;
  targetId: number;
  status: string;
  reason: string | null;
  reviewerId: string | null;
};

const STATUS_VALUES = new Set<ReviewStatus>(["pending", "approved", "rejected"]);

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readMeta(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function firstAssetUrl(meta: Record<string, unknown>): string {
  if (!Array.isArray(meta.assets)) return "";
  for (const asset of meta.assets) {
    if (!asset || typeof asset !== "object") continue;
    const url = readString((asset as Record<string, unknown>).url);
    if (url) return url;
  }
  return "";
}

function resolveStatus(rowStatus: string, recordStatus?: string): ReviewStatus {
  if (recordStatus && STATUS_VALUES.has(recordStatus as ReviewStatus)) {
    return recordStatus as ReviewStatus;
  }
  if (rowStatus === "approved") return "approved";
  if (rowStatus === "rejected") return "rejected";
  return "pending";
}

function statusPriority(status: ReviewStatus): number {
  if (status === "pending") return 0;
  if (status === "rejected") return 1;
  return 2;
}

async function loadItems(): Promise<ReviewItem[]> {
  const [projectRows, shareRows, records] = await Promise.all([
    db
      .select()
      .from(projects)
      .where(and(inArray(projects.type, ["submission", "generation"]), isNull(projects.deletedAt)))
      .orderBy(desc(projects.createTime))
      .limit(300),
    db.select().from(workShares).orderBy(desc(workShares.createTime)).limit(200),
    db
      .select({
        targetType: reviewRecords.targetType,
        targetId: reviewRecords.targetId,
        status: reviewRecords.status,
        reason: reviewRecords.reason,
        reviewerId: reviewRecords.reviewerId,
      })
      .from(reviewRecords)
      .orderBy(desc(reviewRecords.id))
      .limit(1000),
  ]);

  const latest = new Map<string, ReviewRecordRow>();
  for (const record of records) {
    const key = `${record.targetType}-${record.targetId}`;
    if (!latest.has(key)) latest.set(key, record);
  }

  const shareTokenByProject = new Map<number, string>();
  for (const share of shareRows) {
    if (share.projectId) shareTokenByProject.set(share.projectId, share.token);
  }

  const projectItems: ReviewItem[] = projectRows.map((row) => {
    const type: TargetType = row.type === "submission" ? "submission" : "generation";
    const meta = readMeta(row.meta);
    const record = latest.get(`${type}-${row.id}`);
    const shareToken = type === "generation" ? shareTokenByProject.get(row.id) : undefined;
    return {
      id: `${type}-${row.id}`,
      type,
      targetId: row.id,
      title: row.title?.trim() || (type === "submission" ? "用户投稿作品" : "生成作品"),
      summary: readString(meta.description) || readString(meta.prompt) || "暂无描述",
      coverUrl: row.coverUrl?.trim() || firstAssetUrl(meta),
      author: readString(meta.author) || `用户 ${row.externalUserId}`,
      status: resolveStatus(row.status, record?.status),
      reason: record?.reason?.trim() ?? "",
      reviewer: record?.reviewerId ? `审核员 ${record.reviewerId}` : "",
      createTime: row.createTime.toISOString(),
      targetStatus: row.status,
      link: shareToken ? `/share/${shareToken}` : type === "submission" ? "/" : "",
    };
  });

  const shareItems: ReviewItem[] = shareRows.map((row) => {
    const record = latest.get(`share-${row.id}`);
    return {
      id: `share-${row.id}`,
      type: "share",
      targetId: row.id,
      title: row.title?.trim() || "公开分享作品",
      summary: `公开分享链接 · 浏览 ${row.viewCount}`,
      coverUrl: row.coverUrl?.trim() ?? "",
      author: `用户 ${row.externalUserId}`,
      status: resolveStatus(row.status, record?.status),
      reason: record?.reason?.trim() ?? "",
      reviewer: record?.reviewerId ? `审核员 ${record.reviewerId}` : "",
      createTime: row.createTime.toISOString(),
      targetStatus: row.status,
      link: `/share/${row.token}`,
    };
  });

  return [...projectItems, ...shareItems].sort(
    (a, b) => statusPriority(a.status) - statusPriority(b.status) || b.createTime.localeCompare(a.createTime),
  );
}

export async function listReviews(filters: ReviewFilters): Promise<ReviewListResult> {
  const keyword = filters.keyword.trim().toLowerCase();
  const items = await loadItems();

  const matchesKeyword = (item: ReviewItem) => {
    if (!keyword) return true;
    return [item.title, item.summary, item.author, item.reason].join(" ").toLowerCase().includes(keyword);
  };

  const scoped = items.filter(
    (item) => matchesKeyword(item) && (filters.status === "all" || item.status === filters.status),
  );

  const counts: ReviewCounts = {
    all: scoped.length,
    generation: scoped.filter((item) => item.type === "generation").length,
    submission: scoped.filter((item) => item.type === "submission").length,
    share: scoped.filter((item) => item.type === "share").length,
    pending: items.filter((item) => item.status === "pending").length,
  };

  const filtered = filters.type === "all" ? scoped : scoped.filter((item) => item.type === filters.type);
  const total = filtered.length;
  const start = (filters.page - 1) * filters.pageSize;

  return {
    items: filtered.slice(start, start + filters.pageSize),
    total,
    page: filters.page,
    pageSize: filters.pageSize,
    counts,
  };
}

async function buildReviewNotifications(
  type: TargetType,
  ids: number[],
  status: ReviewStatus,
  reason: string,
): Promise<CreateNotificationInput[]> {
  const approved = status === "approved";
  const suffix = approved ? "已通过审核。" : reason ? `未通过审核：${reason}` : "未通过审核。";
  const items: CreateNotificationInput[] = [];

  if (type === "submission") {
    const rows = await db
      .select({ id: projects.id, externalUserId: projects.externalUserId, title: projects.title })
      .from(projects)
      .where(inArray(projects.id, ids));
    for (const row of rows) {
      const title = row.title?.trim() || "用户投稿作品";
      items.push({
        externalUserId: row.externalUserId,
        type: "review",
        title: approved ? "投稿审核通过" : "投稿未通过审核",
        content: `《${title}》${suffix}`,
        link: approved ? "/" : "/console/records",
      });
    }
  }

  if (type === "generation") {
    const rows = await db
      .select({ id: projects.id, externalUserId: projects.externalUserId, title: projects.title })
      .from(projects)
      .where(and(inArray(projects.id, ids), eq(projects.type, "generation")));
    for (const row of rows) {
      const title = row.title?.trim() || "生成作品";
      items.push({
        externalUserId: row.externalUserId,
        type: "review",
        title: approved ? "生成内容审核通过" : "生成内容未通过审核",
        content: `《${title}》${suffix}`,
        link: "/console/records/generation",
      });
    }
  }

  if (type === "share") {
    const rows = await db
      .select({
        id: workShares.id,
        externalUserId: workShares.externalUserId,
        token: workShares.token,
        title: workShares.title,
      })
      .from(workShares)
      .where(inArray(workShares.id, ids));
    for (const row of rows) {
      const title = row.title?.trim() || "公开分享作品";
      items.push({
        externalUserId: row.externalUserId,
        type: "review",
        title: approved ? "分享审核通过" : "分享已下架",
        content: approved
          ? `《${title}》审核通过，分享链接可正常访问。`
          : `《${title}》未通过审核${reason ? `：${reason}` : "。"}分享链接已停止访问。`,
        link: approved ? `/share/${row.token}` : "",
      });
    }
  }

  return items;
}

export async function applyReview(
  adminId: string,
  input: { action: ReviewAction; type: TargetType; ids: number[]; reason?: string },
): Promise<{ affected: number; status: ReviewStatus }> {
  const { action, type, ids } = input;
  const reason = readString(input.reason).slice(0, 500);
  const now = new Date();
  const recordStatus: ReviewStatus =
    action === "approve" ? "approved" : action === "reject" ? "rejected" : "pending";
  const reviewerId = adminId;

  async function writeRecords(targetType: TargetType, targetIds: number[]) {
    if (!targetIds.length) return;
    await db.insert(reviewRecords).values(
      targetIds.map((targetId) => ({
        targetType,
        targetId,
        status: recordStatus,
        reason: action === "reject" ? reason : null,
        reviewerId,
        reviewTime: action === "assign" ? null : now,
      })),
    );
  }

  if (type === "submission") {
    if (action !== "assign") {
      await db
        .update(projects)
        .set({ status: recordStatus === "approved" ? "approved" : "rejected", updateTime: now })
        .where(and(inArray(projects.id, ids), eq(projects.type, "submission")));
    }
    await writeRecords("submission", ids);
  }

  if (type === "generation") {
    const linkedShares = await db
      .select({ id: workShares.id })
      .from(workShares)
      .where(inArray(workShares.projectId, ids));

    if (action !== "assign") {
      await db
        .update(projects)
        .set({ status: recordStatus === "approved" ? "approved" : "rejected", updateTime: now })
        .where(and(inArray(projects.id, ids), eq(projects.type, "generation")));

      if (linkedShares.length) {
        await db
          .update(workShares)
          .set({ status: recordStatus === "approved" ? "public" : "rejected" })
          .where(inArray(workShares.id, linkedShares.map((share) => share.id)));
        await writeRecords(
          "share",
          linkedShares.map((share) => share.id),
        );
      }
    }

    await writeRecords("generation", ids);
  }

  if (type === "share") {
    const rows = await db
      .select({ id: workShares.id, projectId: workShares.projectId })
      .from(workShares)
      .where(inArray(workShares.id, ids));
    const projectIds = rows
      .map((row) => row.projectId)
      .filter((projectId): projectId is number => typeof projectId === "number");

    if (action !== "assign") {
      await db
        .update(workShares)
        .set({ status: recordStatus === "approved" ? "public" : "rejected" })
        .where(inArray(workShares.id, ids));

      if (projectIds.length) {
        await db
          .update(projects)
          .set({ status: recordStatus === "approved" ? "approved" : "rejected", updateTime: now })
          .where(inArray(projects.id, projectIds));
        await writeRecords("generation", projectIds);
      }
    }

    await writeRecords("share", ids);
  }

  await db.insert(auditLogs).values({
    adminId: reviewerId,
    action: `review_${action}`,
    targetType: type,
    targetId: ids.join(","),
    after: { status: recordStatus, reason: action === "reject" ? reason : "" },
  });

  if (action !== "assign") {
    const items = await buildReviewNotifications(type, ids, recordStatus, reason);
    await createNotifications(items);
  }

  return { affected: ids.length, status: recordStatus };
}
