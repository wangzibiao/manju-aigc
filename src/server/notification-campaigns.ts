import { desc, sql } from "drizzle-orm";

import { recordAudit } from "@/server/audit";
import { db, notificationCampaigns } from "@/server/db";
import { createNotifications, type NotificationType } from "@/server/notifications";
import { remoteAdminRequest } from "@/server/remote-admin";

const PUSH_TYPES = new Set<NotificationType>(["system", "activity", "balance"]);
const AUDIENCES = new Set(["all", "agent", "custom"]);
const MAX_RECIPIENTS = 5000;

export type CampaignInput = {
  title?: unknown;
  content?: unknown;
  link?: unknown;
  type?: unknown;
  audience?: unknown;
  audienceValue?: unknown;
};

export type CampaignPreview = {
  count: number;
  audienceLabel: string;
  sample: { id: string; name: string }[];
};

export type CampaignView = {
  id: number;
  title: string;
  content: string;
  link: string;
  type: string;
  audience: string;
  audienceValue: string;
  recipientCount: number;
  createdBy: string;
  createTime: number;
};

type Recipient = { id: string; name: string };

function clean(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function normalizeInput(input: CampaignInput) {
  const title = clean(input.title, 255);
  if (!title) throw new Error("请填写通知标题");

  const content = clean(input.content, 2000);
  if (!content) throw new Error("请填写通知内容");

  const rawType = String(input.type ?? "system");
  const type: NotificationType = PUSH_TYPES.has(rawType as NotificationType)
    ? (rawType as NotificationType)
    : "system";

  const rawAudience = String(input.audience ?? "all");
  const audience = AUDIENCES.has(rawAudience) ? rawAudience : "all";

  const audienceValue = clean(input.audienceValue, 255);
  if (audience === "agent" && !/^\d+$/.test(audienceValue)) throw new Error("请填写有效的代理 ID");
  if (audience === "custom" && !audienceValue) throw new Error("请填写接收用户 ID");

  const link = clean(input.link, 512);
  return {
    title,
    content,
    type,
    audience,
    audienceValue,
    link: link.startsWith("/") ? link : "",
  };
}

function audienceLabel(audience: string, value: string): string {
  if (audience === "agent") return `代理 #${value} 的下级用户`;
  if (audience === "custom") return "指定用户";
  return "全部用户";
}

function parseCustomIds(value: string): string[] {
  const ids = value
    .split(/[\s,，;；]+/)
    .map((item) => item.trim())
    .filter((item) => /^\d+$/.test(item));
  return Array.from(new Set(ids)).slice(0, MAX_RECIPIENTS);
}

async function fetchRemoteUsers(request: Request, agentId?: number): Promise<Recipient[]> {
  const recipients: Recipient[] = [];
  const seen = new Set<string>();
  const limit = 100;

  for (let page = 1; page <= 25 && recipients.length < MAX_RECIPIENTS; page += 1) {
    const search = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (agentId) search.set("agent_id", String(agentId));

    const data = await remoteAdminRequest<{
      list?: Array<Record<string, unknown>>;
      total_pages?: number;
    }>(request, `/admin/users?${search.toString()}`);

    const list = Array.isArray(data?.list) ? data.list : [];
    for (const row of list) {
      const id = String(row.id ?? "");
      if (!id || seen.has(id)) continue;
      if (agentId && Number(row.agent_id ?? 0) !== agentId) continue;
      seen.add(id);
      recipients.push({ id, name: String(row.nickname || row.username || `用户 ${id}`) });
      if (recipients.length >= MAX_RECIPIENTS) break;
    }

    if (list.length < limit) break;
    const totalPages = Number(data?.total_pages ?? 0);
    if (totalPages > 0 && page >= totalPages) break;
  }

  return recipients;
}

async function resolveRecipients(
  request: Request,
  input: { audience: string; audienceValue: string },
): Promise<{ recipients: Recipient[]; label: string }> {
  if (input.audience === "agent") {
    const agentId = Number(input.audienceValue);
    const recipients = await fetchRemoteUsers(request, agentId);
    return { recipients, label: audienceLabel("agent", input.audienceValue) };
  }

  if (input.audience === "custom") {
    const ids = parseCustomIds(input.audienceValue);
    if (!ids.length) throw new Error("请填写有效的用户 ID");
    const recipients = ids.map((id) => ({ id, name: `用户 ${id}` }));
    return { recipients, label: audienceLabel("custom", input.audienceValue) };
  }

  const recipients = await fetchRemoteUsers(request);
  return { recipients, label: audienceLabel("all", "") };
}

export async function previewCampaign(request: Request, input: CampaignInput): Promise<CampaignPreview> {
  const normalized = normalizeInput(input);
  const { recipients, label } = await resolveRecipients(request, normalized);
  return {
    count: recipients.length,
    audienceLabel: label,
    sample: recipients.slice(0, 5),
  };
}

export async function sendCampaign(
  request: Request,
  adminId: string,
  input: CampaignInput,
): Promise<CampaignView> {
  const normalized = normalizeInput(input);
  const { recipients, label } = await resolveRecipients(request, normalized);
  if (!recipients.length) throw new Error("未匹配到接收用户");

  for (let offset = 0; offset < recipients.length; offset += 200) {
    const chunk = recipients.slice(offset, offset + 200);
    await createNotifications(
      chunk.map((item) => ({
        externalUserId: item.id,
        type: normalized.type,
        title: normalized.title,
        content: normalized.content,
        link: normalized.link,
      })),
    );
  }

  const [row] = await db
    .insert(notificationCampaigns)
    .values({
      title: normalized.title,
      content: normalized.content,
      link: normalized.link || null,
      type: normalized.type,
      audience: normalized.audience,
      audienceValue: normalized.audienceValue,
      recipientCount: recipients.length,
      createdBy: adminId,
    })
    .returning();

  await recordAudit({
    adminId,
    action: "notification.campaign.send",
    targetType: "notification_campaign",
    targetId: String(row.id),
    after: {
      title: normalized.title,
      audience: label,
      recipientCount: recipients.length,
      type: normalized.type,
    },
    ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
  });

  return {
    id: row.id,
    title: row.title,
    content: row.content ?? "",
    link: row.link ?? "",
    type: row.type,
    audience: row.audience,
    audienceValue: row.audienceValue,
    recipientCount: row.recipientCount,
    createdBy: row.createdBy,
    createTime: Math.floor(row.createTime.getTime() / 1000),
  };
}

export async function listCampaigns(options: { page: number; pageSize: number }) {
  const page = Math.max(1, options.page);
  const pageSize = Math.min(100, Math.max(1, options.pageSize));

  const [rows, totals] = await Promise.all([
    db
      .select()
      .from(notificationCampaigns)
      .orderBy(desc(notificationCampaigns.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ value: sql<number>`count(*)::int` }).from(notificationCampaigns),
  ]);

  const items: CampaignView[] = rows.map((row) => ({
    id: row.id,
    title: row.title,
    content: row.content ?? "",
    link: row.link ?? "",
    type: row.type,
    audience: row.audience,
    audienceValue: row.audienceValue,
    recipientCount: row.recipientCount,
    createdBy: row.createdBy,
    createTime: Math.floor(row.createTime.getTime() / 1000),
  }));

  return { items, total: Number(totals[0]?.value ?? 0), page, pageSize };
}
