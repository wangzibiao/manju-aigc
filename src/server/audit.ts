import { auditLogs, db } from "@/server/db";

export type AuditLogInput = {
  adminId: string;
  action: string;
  targetType?: string;
  targetId?: string;
  before?: unknown;
  after?: unknown;
  ip?: string;
};

export async function recordAudit(input: AuditLogInput): Promise<void> {
  await db.insert(auditLogs).values({
    adminId: input.adminId,
    action: input.action,
    targetType: input.targetType ?? null,
    targetId: input.targetId ?? null,
    before: input.before ?? null,
    after: input.after ?? null,
    ip: input.ip ?? null,
  });
}

