import { randomUUID } from "node:crypto";

import { analyticsEvents, db } from "@/server/db";

/** 允许上报的事件名白名单，未命中直接丢弃，避免脏事件污染口径。 */
export const EVENT_NAMES = [
  "page_view",
  "login",
  "register",
  "tool_open",
  "parse_submit",
  "generate_submit",
  "project_create",
  "work_share",
  "case_submit",
  "order_paid",
  "invite_bind",
  "redeem",
] as const;

export type AnalyticsEventName = (typeof EVENT_NAMES)[number];

const EVENT_SET = new Set<string>(EVENT_NAMES);

export type RecordEventInput = {
  eventName: string;
  eventKey?: string;
  externalUserId?: string;
  agentId?: string;
  sessionId?: string;
  projectId?: number;
  page?: string;
  source?: string;
  props?: Record<string, unknown>;
};

function clean(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/**
 * 事件写入。埋点失败不影响主流程，返回是否落库。
 * 口径：event_key 由客户端或服务端生成，重复上报按唯一键去重。
 */
export async function recordEvent(input: RecordEventInput): Promise<boolean> {
  if (!EVENT_SET.has(input.eventName)) return false;

  try {
    await db
      .insert(analyticsEvents)
      .values({
        eventKey: clean(input.eventKey, 96) || randomUUID(),
        eventName: input.eventName,
        externalUserId: clean(input.externalUserId, 64),
        agentId: clean(input.agentId, 64),
        sessionId: clean(input.sessionId, 64),
        projectId:
          Number.isFinite(input.projectId) && Number(input.projectId) > 0
            ? Number(input.projectId)
            : null,
        page: clean(input.page, 255),
        source: clean(input.source, 32) || "web",
        props: input.props ?? {},
      })
      .onConflictDoNothing();
    return true;
  } catch {
    return false;
  }
}
