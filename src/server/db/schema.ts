import { sql } from "drizzle-orm";
import {
  bigserial,
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";

// ---------------------------------------------------------------------------
// projects — 统一项目库（漫剧、电商图设计等）
// ---------------------------------------------------------------------------
export const projects = pgTable(
  "projects",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    externalUserId: varchar("external_user_id", { length: 64 }).notNull(),
    type: varchar("type", { length: 32 }).notNull().default("comic"),
    title: varchar("title", { length: 255 }),
    coverUrl: text("cover_url"),
    status: varchar("status", { length: 32 }).notNull().default("draft"),
    currentStep: integer("current_step").notNull().default(0),
    meta: jsonb("meta").notNull().default({}),
    agentId: varchar("agent_id", { length: 64 }),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    index("projects_user_status_idx").on(t.externalUserId, t.status),
    index("projects_agent_idx").on(t.agentId),
  ],
);

// ---------------------------------------------------------------------------
// assets — 素材与作品（图片/视频/音频/脚本）
// ---------------------------------------------------------------------------
export const assets = pgTable(
  "assets",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    projectId: bigint("project_id", { mode: "number" }).references(
      () => projects.id,
      { onDelete: "set null" },
    ),
    externalUserId: varchar("external_user_id", { length: 64 }).notNull(),
    type: varchar("type", { length: 32 }).notNull(),
    url: text("url"),
    localUrl: text("local_url"),
    source: varchar("source", { length: 32 }).notNull().default("upload"),
    /** 对象存储 key；本地回退时为空，旧数据保持不变 */
    storageKey: varchar("storage_key", { length: 512 }),
    meta: jsonb("meta").notNull().default({}),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("assets_project_idx").on(t.projectId),
    index("assets_user_type_idx").on(t.externalUserId, t.type),
  ],
);

// ---------------------------------------------------------------------------
// work_shares — 作品公开分享链接
// ---------------------------------------------------------------------------
export const workShares = pgTable(
  "work_shares",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    externalUserId: varchar("external_user_id", { length: 64 }).notNull(),
    projectId: bigint("project_id", { mode: "number" }).references(
      () => projects.id,
      { onDelete: "cascade" },
    ),
    assetId: bigint("asset_id", { mode: "number" }).references(
      () => assets.id,
      { onDelete: "cascade" },
    ),
    token: varchar("token", { length: 64 }).notNull(),
    title: varchar("title", { length: 255 }),
    coverUrl: text("cover_url"),
    status: varchar("status", { length: 16 }).notNull().default("private"),
    viewCount: integer("view_count").notNull().default(0),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("work_shares_token_idx").on(t.token),
    index("work_shares_user_idx").on(t.externalUserId, t.status),
  ],
);

// ---------------------------------------------------------------------------
// review_records — 人工审核（生成内容 / 投稿 / 分享）
// ---------------------------------------------------------------------------
export const reviewRecords = pgTable(
  "review_records",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    targetType: varchar("target_type", { length: 32 }).notNull(),
    targetId: bigint("target_id", { mode: "number" }).notNull(),
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    reason: text("reason"),
    reviewerId: varchar("reviewer_id", { length: 64 }),
    reviewTime: timestamp("review_time", { withTimezone: true }),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("review_records_status_idx").on(t.targetType, t.status),
    index("review_records_target_idx").on(t.targetType, t.targetId),
  ],
);

// ---------------------------------------------------------------------------
// audit_logs — 后台操作审计
// ---------------------------------------------------------------------------
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    adminId: varchar("admin_id", { length: 64 }).notNull(),
    action: varchar("action", { length: 64 }).notNull(),
    targetType: varchar("target_type", { length: 64 }),
    targetId: varchar("target_id", { length: 64 }),
    before: jsonb("before"),
    after: jsonb("after"),
    ip: varchar("ip", { length: 64 }),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("audit_logs_admin_idx").on(t.adminId, t.createTime),
    index("audit_logs_target_idx").on(t.targetType, t.targetId),
  ],
);

// ---------------------------------------------------------------------------
// notifications — 站内通知
// ---------------------------------------------------------------------------
export const notifications = pgTable(
  "notifications",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    externalUserId: varchar("external_user_id", { length: 64 }).notNull(),
    type: varchar("type", { length: 32 }).notNull().default("system"),
    title: varchar("title", { length: 255 }).notNull(),
    content: text("content"),
    link: varchar("link", { length: 512 }),
    readAt: timestamp("read_at", { withTimezone: true }),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("notifications_user_read_idx").on(t.externalUserId, t.readAt),
  ],
);

// ---------------------------------------------------------------------------
// notification_campaigns — 后台批量推送记录
// ---------------------------------------------------------------------------
export const notificationCampaigns = pgTable("notification_campaigns", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  title: varchar("title", { length: 255 }).notNull(),
  content: text("content"),
  link: varchar("link", { length: 512 }),
  type: varchar("type", { length: 32 }).notNull().default("system"),
  audience: varchar("audience", { length: 32 }).notNull().default("all"),
  audienceValue: varchar("audience_value", { length: 255 }).notNull().default(""),
  recipientCount: integer("recipient_count").notNull().default(0),
  createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
  createTime: timestamp("create_time", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// ---------------------------------------------------------------------------
// tickets / ticket_messages — 客服工单（本地）
// ---------------------------------------------------------------------------
export const tickets = pgTable(
  "tickets",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    externalUserId: varchar("external_user_id", { length: 64 }).notNull(),
    userUsername: varchar("user_username", { length: 128 }).notNull().default(""),
    category: varchar("category", { length: 64 }).notNull().default("other"),
    subject: varchar("subject", { length: 255 }).notNull(),
    content: text("content").notNull(),
    status: varchar("status", { length: 16 }).notNull().default("open"),
    priority: varchar("priority", { length: 16 }).notNull().default("normal"),
    assignedAdminId: varchar("assigned_admin_id", { length: 64 }).notNull().default(""),
    assignedName: varchar("assigned_name", { length: 128 }).notNull().default(""),
    firstResponseAt: timestamp("first_response_at", { withTimezone: true }),
    lastReplyAt: timestamp("last_reply_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createTime: timestamp("create_time", { withTimezone: true }).notNull().defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("tickets_user_idx").on(t.externalUserId),
    index("tickets_status_idx").on(t.status),
  ],
);

export const ticketMessages = pgTable(
  "ticket_messages",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    ticketId: bigint("ticket_id", { mode: "number" })
      .notNull()
      .references(() => tickets.id, { onDelete: "cascade" }),
    senderType: varchar("sender_type", { length: 16 }).notNull().default("user"),
    senderId: varchar("sender_id", { length: 64 }).notNull().default(""),
    senderName: varchar("sender_name", { length: 128 }).notNull().default(""),
    content: text("content").notNull(),
    createTime: timestamp("create_time", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ticket_messages_ticket_idx").on(t.ticketId)],
);

// ---------------------------------------------------------------------------
// admin_accounts — 后台管理员本地角色（源站仍是身份源）
// ---------------------------------------------------------------------------
export const adminAccounts = pgTable(
  "admin_accounts",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    adminId: varchar("admin_id", { length: 64 }).notNull(),
    username: varchar("username", { length: 128 }).notNull().default(""),
    passwordHash: text("password_hash").notNull().default(""),
    role: varchar("role", { length: 32 }).notNull().default("agent"),
    agentId: integer("agent_id").notNull().default(0),
    status: integer("status").notNull().default(1),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("admin_accounts_admin_id_idx").on(t.adminId)],
);

// ---------------------------------------------------------------------------
// point_logs_mirror — 外部点数流水镜像（联调用）
// ---------------------------------------------------------------------------
export const pointLogsMirror = pgTable(
  "point_logs_mirror",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    externalUserId: varchar("external_user_id", { length: 64 }).notNull(),
    scene: varchar("scene", { length: 64 }),
    refType: varchar("ref_type", { length: 64 }),
    refId: varchar("ref_id", { length: 64 }),
    points: integer("points").notNull().default(0),
    balance: integer("balance").notNull().default(0),
    remark: text("remark"),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("point_logs_user_time_idx").on(t.externalUserId, t.createTime),
  ],
);

// ---------------------------------------------------------------------------
// agent_profiles — 代理本地镜像与两级关系（源站仍是代理身份源）
// ---------------------------------------------------------------------------
export const agentProfiles = pgTable(
  "agent_profiles",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    agentId: varchar("agent_id", { length: 64 }).notNull(),
    username: varchar("username", { length: 128 }).notNull().default(""),
    name: varchar("name", { length: 128 }).notNull().default(""),
    contactName: varchar("contact_name", { length: 128 }).notNull().default(""),
    mobile: varchar("mobile", { length: 32 }).notNull().default(""),
    wechat: varchar("wechat", { length: 64 }).notNull().default(""),
    commissionRate: integer("commission_rate").notNull().default(0),
    agentCode: varchar("agent_code", { length: 64 }).notNull().default(""),
    parentAgentId: varchar("parent_agent_id", { length: 64 }),
    level: integer("level").notNull().default(1),
    directRateBp: integer("direct_rate_bp").notNull().default(0),
    subRateBp: integer("sub_rate_bp").notNull().default(0),
    status: integer("status").notNull().default(1),
    syncTime: timestamp("sync_time", { withTimezone: true }),
    updateBy: varchar("update_by", { length: 64 }),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("agent_profiles_agent_id_idx").on(t.agentId),
    index("agent_profiles_parent_idx").on(t.parentAgentId),
    index("agent_profiles_username_idx").on(t.username),
  ],
);

// ---------------------------------------------------------------------------
// agent_commissions — 佣金本地镜像（direct 源站 / sub 本地二级分账）
// ---------------------------------------------------------------------------
export const agentCommissions = pgTable(
  "agent_commissions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    remoteKey: varchar("remote_key", { length: 96 }).notNull(),
    agentId: varchar("agent_id", { length: 64 }).notNull(),
    userId: varchar("user_id", { length: 64 }).notNull().default(""),
    userUsername: varchar("user_username", { length: 128 }).notNull().default(""),
    orderNo: varchar("order_no", { length: 128 }).notNull().default(""),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull().default(0),
    commissionCents: bigint("commission_cents", { mode: "number" })
      .notNull()
      .default(0),
    rateBp: integer("rate_bp").notNull().default(0),
    kind: varchar("kind", { length: 16 }).notNull().default("direct"),
    sourceAgentId: varchar("source_agent_id", { length: 64 }),
    status: varchar("status", { length: 32 }).notNull().default("pending"),
    commissionTime: timestamp("commission_time", { withTimezone: true }),
    syncTime: timestamp("sync_time", { withTimezone: true }),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("agent_commissions_remote_key_idx").on(t.remoteKey),
    index("agent_commissions_agent_status_idx").on(t.agentId, t.status),
  ],
);

// ---------------------------------------------------------------------------
// agent_withdrawals — 代理提现申请
// ---------------------------------------------------------------------------
export const agentWithdrawals = pgTable(
  "agent_withdrawals",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    agentId: varchar("agent_id", { length: 64 }).notNull(),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull().default(0),
    channel: varchar("channel", { length: 32 }).notNull().default(""),
    account: varchar("account", { length: 128 }).notNull().default(""),
    remark: text("remark"),
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    auditBy: varchar("audit_by", { length: 64 }),
    auditRemark: text("audit_remark"),
    paidTime: timestamp("paid_time", { withTimezone: true }),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("agent_withdrawals_agent_idx").on(t.agentId, t.status)],
);

// ---------------------------------------------------------------------------
// agent_sites — 贴牌站点本地镜像与配置
// ---------------------------------------------------------------------------
export const agentSites = pgTable(
  "agent_sites",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    agentId: varchar("agent_id", { length: 64 }).notNull(),
    domain: varchar("domain", { length: 255 }).notNull().default(""),
    brandName: varchar("brand_name", { length: 128 }).notNull().default(""),
    logoText: varchar("logo_text", { length: 64 }).notNull().default(""),
    logoUrl: text("logo_url"),
    browserTitle: varchar("browser_title", { length: 255 }).notNull().default(""),
    faviconUrl: text("favicon_url"),
    brandSubtitle: varchar("brand_subtitle", { length: 255 }).notNull().default(""),
    footerName: varchar("footer_name", { length: 128 }).notNull().default(""),
    serviceWechat: varchar("service_wechat", { length: 128 }).notNull().default(""),
    serviceQrcode: text("service_qrcode"),
    status: integer("status").notNull().default(1),
    syncTime: timestamp("sync_time", { withTimezone: true }),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("agent_sites_agent_id_idx").on(t.agentId)],
);

// ---------------------------------------------------------------------------
// agent_settlements — 代理结算单
// ---------------------------------------------------------------------------
export const agentSettlements = pgTable(
  "agent_settlements",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    agentId: varchar("agent_id", { length: 64 }).notNull(),
    periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
    periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull().default(0),
    commissionCount: integer("commission_count").notNull().default(0),
    commissionIds: jsonb("commission_ids").notNull().default([]),
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    remark: text("remark"),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    paidBy: varchar("paid_by", { length: 64 }),
    paidTime: timestamp("paid_time", { withTimezone: true }),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("agent_settlements_agent_status_idx").on(t.agentId, t.status),
  ],
);

// ---------------------------------------------------------------------------
// coupons / coupon_redemptions — 优惠券与核销
// ---------------------------------------------------------------------------
export const coupons = pgTable(
  "coupons",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    name: varchar("name", { length: 128 }).notNull(),
    type: varchar("type", { length: 16 }).notNull().default("discount"),
    value: integer("value").notNull().default(0),
    thresholdCents: bigint("threshold_cents", { mode: "number" })
      .notNull()
      .default(0),
    startTime: timestamp("start_time", { withTimezone: true }),
    endTime: timestamp("end_time", { withTimezone: true }),
    status: integer("status").notNull().default(1),
    total: integer("total").notNull().default(0),
    used: integer("used").notNull().default(0),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("coupons_status_time_idx").on(t.status, t.endTime)],
);

export const couponRedemptions = pgTable(
  "coupon_redemptions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    couponId: bigint("coupon_id", { mode: "number" })
      .notNull()
      .references(() => coupons.id, { onDelete: "cascade" }),
    externalUserId: varchar("external_user_id", { length: 64 }).notNull(),
    orderNo: varchar("order_no", { length: 128 }).notNull().default(""),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull().default(0),
    discountCents: bigint("discount_cents", { mode: "number" })
      .notNull()
      .default(0),
    status: varchar("status", { length: 16 }).notNull().default("used"),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("coupon_redemptions_coupon_idx").on(t.couponId, t.status),
    index("coupon_redemptions_user_idx").on(t.externalUserId),
  ],
);

// ---------------------------------------------------------------------------
// order_supplements — 订单补单记录
// ---------------------------------------------------------------------------
export const orderSupplements = pgTable(
  "order_supplements",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    orderNo: varchar("order_no", { length: 128 }).notNull().default(""),
    userId: varchar("user_id", { length: 64 }).notNull(),
    agentId: varchar("agent_id", { length: 64 }),
    points: integer("points").notNull().default(0),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull().default(0),
    reason: text("reason").notNull().default(""),
    adminId: varchar("admin_id", { length: 64 }).notNull().default(""),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("order_supplements_user_idx").on(t.userId),
    index("order_supplements_order_idx").on(t.orderNo),
  ],
);

// ---------------------------------------------------------------------------
// billing_matrix — 工具 × 模型 × 会员等级计费矩阵
// ---------------------------------------------------------------------------
export const billingMatrix = pgTable(
  "billing_matrix",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    tool: varchar("tool", { length: 64 }).notNull(),
    toolLabel: varchar("tool_label", { length: 128 }).notNull().default(""),
    model: varchar("model", { length: 128 }).notNull().default(""),
    memberLevel: varchar("member_level", { length: 32 }).notNull().default("all"),
    points: integer("points").notNull().default(0),
    costCents: bigint("cost_cents", { mode: "number" }).notNull().default(0),
    status: integer("status").notNull().default(1),
    remark: text("remark"),
    /** 前台扣点动态倍率：缓存命中倍率 + 峰谷时段规则，空对象表示固定扣点。 */
    dynamicRules: jsonb("dynamic_rules").notNull().default({}),
    /** 分辨率售价档位：如 {"480P":15,"720P":25,"1080P":40}，空对象表示沿用基础扣点。 */
    priceTiers: jsonb("price_tiers").notNull().default({}),
    updateBy: varchar("update_by", { length: 64 }).notNull().default(""),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("billing_matrix_unique_idx").on(t.tool, t.model, t.memberLevel),
    index("billing_matrix_tool_idx").on(t.tool, t.status),
  ],
);

// ---------------------------------------------------------------------------
// task_quality_marks — 创作任务质量抽检与违规下架记录
// ---------------------------------------------------------------------------
export const taskQualityMarks = pgTable(
  "task_quality_marks",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    taskType: varchar("task_type", { length: 32 }).notNull().default("generation"),
    taskId: integer("task_id").notNull(),
    quality: varchar("quality", { length: 16 }).notNull().default("good"),
    violated: boolean("violated").notNull().default(false),
    reason: text("reason"),
    authorId: varchar("author_id", { length: 64 }).notNull().default(""),
    authorName: varchar("author_name", { length: 128 }).notNull().default(""),
    prompt: text("prompt"),
    shareId: bigint("share_id", { mode: "number" }),
    shareToken: varchar("share_token", { length: 64 }),
    projectId: bigint("project_id", { mode: "number" }),
    snapshot: jsonb("snapshot").notNull().default({}),
    markedBy: varchar("marked_by", { length: 64 }).notNull().default(""),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("task_quality_marks_task_idx").on(t.taskType, t.taskId),
    index("task_quality_marks_quality_idx").on(t.quality, t.violated),
  ],
);

// ---------------------------------------------------------------------------
// task_retry_requests — 解析任务人工重试登记（源站未提供重试接口）
// ---------------------------------------------------------------------------
export const taskRetryRequests = pgTable(
  "task_retry_requests",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    taskId: integer("task_id").notNull(),
    kind: varchar("kind", { length: 32 }).notNull().default("parse"),
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    agentId: varchar("agent_id", { length: 64 }).notNull().default("0"),
    platform: varchar("platform", { length: 32 }).notNull().default(""),
    taskType: varchar("task_type", { length: 32 }).notNull().default(""),
    sourceUrl: text("source_url"),
    errorMessage: text("error_message"),
    remark: text("remark").notNull().default(""),
    requestedBy: varchar("requested_by", { length: 64 }).notNull().default(""),
    handledBy: varchar("handled_by", { length: 64 }).notNull().default(""),
    handledAt: timestamp("handled_at", { withTimezone: true }),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("task_retry_requests_task_idx").on(t.taskId, t.status),
    index("task_retry_requests_status_time_idx").on(t.status, t.createTime),
  ],
);

// ---------------------------------------------------------------------------
// ops_alerts — 运维告警（任务失败率 / 源站接口 / 余额 / 调度失败）
// ---------------------------------------------------------------------------
export const opsAlerts = pgTable(
  "ops_alerts",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    type: varchar("type", { length: 32 }).notNull(),
    scope: varchar("scope", { length: 128 }).notNull().default(""),
    severity: varchar("severity", { length: 16 }).notNull().default("warning"),
    title: varchar("title", { length: 255 }).notNull(),
    detail: text("detail").notNull().default(""),
    metric: jsonb("metric").notNull().default({}),
    status: varchar("status", { length: 16 }).notNull().default("open"),
    occurrences: integer("occurrences").notNull().default(1),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    acknowledgedBy: varchar("acknowledged_by", { length: 64 })
      .notNull()
      .default(""),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    closedBy: varchar("closed_by", { length: 64 }).notNull().default(""),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closeReason: text("close_reason").notNull().default(""),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("ops_alerts_type_status_idx").on(t.type, t.status),
    index("ops_alerts_status_seen_idx").on(t.status, t.lastSeenAt),
    index("ops_alerts_type_scope_idx").on(t.type, t.scope),
  ],
);

// ---------------------------------------------------------------------------
// ops_schedules — 定时任务配置
// ---------------------------------------------------------------------------
export const opsSchedules = pgTable(
  "ops_schedules",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    key: varchar("key", { length: 64 }).notNull(),
    name: varchar("name", { length: 128 }).notNull(),
    description: text("description").notNull().default(""),
    intervalMinutes: integer("interval_minutes").notNull().default(15),
    enabled: boolean("enabled").notNull().default(true),
    retryLimit: integer("retry_limit").notNull().default(2),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    lastStatus: varchar("last_status", { length: 16 }).notNull().default("idle"),
    lastMessage: text("last_message").notNull().default(""),
    runCount: integer("run_count").notNull().default(0),
    failCount: integer("fail_count").notNull().default(0),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("ops_schedules_key_idx").on(t.key)],
);

// ---------------------------------------------------------------------------
// ops_schedule_runs — 定时任务执行记录
// ---------------------------------------------------------------------------
export const opsScheduleRuns = pgTable(
  "ops_schedule_runs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    scheduleKey: varchar("schedule_key", { length: 64 }).notNull(),
    status: varchar("status", { length: 16 }).notNull().default("success"),
    attempts: integer("attempts").notNull().default(1),
    durationMs: integer("duration_ms").notNull().default(0),
    message: text("message").notNull().default(""),
    detail: jsonb("detail").notNull().default({}),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("ops_schedule_runs_key_time_idx").on(t.scheduleKey, t.createTime)],
);

// ---------------------------------------------------------------------------
// ops_health_checks — 源站接口健康检查记录
// ---------------------------------------------------------------------------
export const opsHealthChecks = pgTable(
  "ops_health_checks",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    target: varchar("target", { length: 128 }).notNull(),
    label: varchar("label", { length: 128 }).notNull().default(""),
    ok: boolean("ok").notNull().default(false),
    statusCode: integer("status_code").notNull().default(0),
    latencyMs: integer("latency_ms").notNull().default(0),
    attempts: integer("attempts").notNull().default(1),
    message: text("message").notNull().default(""),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("ops_health_checks_target_time_idx").on(t.target, t.createTime)],
);

// ---------------------------------------------------------------------------
// ops_backups — 运维配置备份与回滚记录
// ---------------------------------------------------------------------------
export const opsBackups = pgTable(
  "ops_backups",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    name: varchar("name", { length: 255 }).notNull(),
    kind: varchar("kind", { length: 32 }).notNull().default("system_config"),
    status: varchar("status", { length: 16 }).notNull().default("ready"),
    itemCount: integer("item_count").notNull().default(0),
    sizeBytes: integer("size_bytes").notNull().default(0),
    payload: jsonb("payload").notNull().default({}),
    remark: text("remark").notNull().default(""),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    restoreCount: integer("restore_count").notNull().default(0),
    lastRestoredAt: timestamp("last_restored_at", { withTimezone: true }),
    lastRestoredBy: varchar("last_restored_by", { length: 64 })
      .notNull()
      .default(""),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("ops_backups_kind_time_idx").on(t.kind, t.createTime)],
);

// ---------------------------------------------------------------------------
// package_extras — 会员套餐本地扩展
// ---------------------------------------------------------------------------
export const packageExtras = pgTable(
  "package_extras",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    packageId: bigint("package_id", { mode: "number" }).notNull(),
    bonusPoints: integer("bonus_points").notNull().default(0),
    validDays: integer("valid_days").notNull().default(0),
    recommended: boolean("recommended").notNull().default(false),
    channelPriceCents: bigint("channel_price_cents", { mode: "number" })
      .notNull()
      .default(0),
    updateBy: varchar("update_by", { length: 64 }).notNull().default(""),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("package_extras_package_id_idx").on(t.packageId)],
);

// ---------------------------------------------------------------------------
// analytics_events — 关键行为事件（DATA-02，事件写入后漏斗/留存可复算）
// ---------------------------------------------------------------------------
export const analyticsEvents = pgTable(
  "analytics_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    eventKey: varchar("event_key", { length: 96 }).notNull(),
    eventName: varchar("event_name", { length: 64 }).notNull(),
    externalUserId: varchar("external_user_id", { length: 64 })
      .notNull()
      .default(""),
    agentId: varchar("agent_id", { length: 64 }).notNull().default(""),
    sessionId: varchar("session_id", { length: 64 }).notNull().default(""),
    projectId: bigint("project_id", { mode: "number" }),
    page: varchar("page", { length: 255 }).notNull().default(""),
    source: varchar("source", { length: 32 }).notNull().default("web"),
    props: jsonb("props").notNull().default({}),
    eventTime: timestamp("event_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("analytics_events_key_idx").on(t.eventKey),
    index("analytics_events_name_time_idx").on(t.eventName, t.eventTime),
    index("analytics_events_user_time_idx").on(t.externalUserId, t.eventTime),
    index("analytics_events_agent_time_idx").on(t.agentId, t.eventTime),
  ],
);

// ---------------------------------------------------------------------------
// site_theme_versions — 站点装修版本、灰度与回滚（ADM-23）
// ---------------------------------------------------------------------------
export const siteThemeVersions = pgTable(
  "site_theme_versions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    name: varchar("name", { length: 128 }).notNull(),
    version: integer("version").notNull().default(1),
    status: varchar("status", { length: 16 }).notNull().default("draft"),
    rolloutPercent: integer("rollout_percent").notNull().default(100),
    targetAgentIds: jsonb("target_agent_ids").notNull().default([]),
    tokens: jsonb("tokens").notNull().default({}),
    note: text("note").notNull().default(""),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    publishedBy: varchar("published_by", { length: 64 }).notNull().default(""),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
    rolledBackAt: timestamp("rolled_back_at", { withTimezone: true }),
    rolledBackBy: varchar("rolled_back_by", { length: 64 }).notNull().default(""),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("site_theme_versions_status_idx").on(t.status, t.updateTime)],
);

// ---------------------------------------------------------------------------
// tenant_domains — 多租户域名与品牌映射（ARC-02）
// ---------------------------------------------------------------------------
export const tenantDomains = pgTable(
  "tenant_domains",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    host: varchar("host", { length: 255 }).notNull(),
    agentId: varchar("agent_id", { length: 64 }).notNull().default("0"),
    brandName: varchar("brand_name", { length: 128 }).notNull().default(""),
    browserTitle: varchar("browser_title", { length: 255 }).notNull().default(""),
    logoUrl: text("logo_url"),
    status: integer("status").notNull().default(1),
    verified: boolean("verified").notNull().default(false),
    isPrimary: boolean("is_primary").notNull().default(false),
    remark: text("remark").notNull().default(""),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("tenant_domains_host_idx").on(t.host),
    index("tenant_domains_agent_idx").on(t.agentId),
  ],
);

// ---------------------------------------------------------------------------
// api_clients — 开放 API 客户端与密钥（BE-01）
// ---------------------------------------------------------------------------
export const apiClients = pgTable(
  "api_clients",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    name: varchar("name", { length: 128 }).notNull(),
    /** 绑定用户：runs / deliverables 等生产数据接口以此账号归属与计费 */
    userId: bigint("user_id", { mode: "number" }),
    keyPrefix: varchar("key_prefix", { length: 24 }).notNull(),
    keyHash: varchar("key_hash", { length: 128 }).notNull(),
    scopes: jsonb("scopes").notNull().default([]),
    rateLimitPerMin: integer("rate_limit_per_min").notNull().default(60),
    status: varchar("status", { length: 16 }).notNull().default("active"),
    remark: text("remark").notNull().default(""),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    requestCount: integer("request_count").notNull().default(0),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("api_clients_prefix_idx").on(t.keyPrefix),
    index("api_clients_status_idx").on(t.status),
    index("api_clients_user_idx").on(t.userId),
  ],
);

// ---------------------------------------------------------------------------
// api_request_logs — 开放 API 调用日志（BE-01）
// ---------------------------------------------------------------------------
export const apiRequestLogs = pgTable(
  "api_request_logs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    clientId: bigint("client_id", { mode: "number" }).notNull(),
    method: varchar("method", { length: 8 }).notNull().default("GET"),
    path: varchar("path", { length: 255 }).notNull().default(""),
    statusCode: integer("status_code").notNull().default(0),
    latencyMs: integer("latency_ms").notNull().default(0),
    ip: varchar("ip", { length: 64 }).notNull().default(""),
    message: text("message").notNull().default(""),
    /** 开放接口方法标识（ai:invoke 调用时记录 req_key） */
    methodKey: varchar("method_key", { length: 64 }).notNull().default(""),
    /** 本次调用实际使用的上游接口配置 */
    apiConfigId: bigint("api_config_id", { mode: "number" }),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("api_request_logs_client_time_idx").on(t.clientId, t.createTime),
    index("api_request_logs_method_time_idx").on(t.methodKey, t.createTime),
    index("api_request_logs_config_time_idx").on(t.apiConfigId, t.createTime),
  ],
);

// ---------------------------------------------------------------------------
// api_rate_limit_events — 共享限流事件（替代进程内计数，多实例一致）
// ---------------------------------------------------------------------------
export const apiRateLimitEvents = pgTable(
  "api_rate_limit_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    bucketKey: varchar("bucket_key", { length: 160 }).notNull(),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("api_rate_limit_events_bucket_time_idx").on(t.bucketKey, t.createTime)],
);

// ---------------------------------------------------------------------------
// webhook_endpoints — Webhook 订阅（BE-01）
// ---------------------------------------------------------------------------
export const webhookEndpoints = pgTable(
  "webhook_endpoints",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    name: varchar("name", { length: 128 }).notNull(),
    url: text("url").notNull(),
    secret: varchar("secret", { length: 128 }).notNull().default(""),
    events: jsonb("events").notNull().default([]),
    status: varchar("status", { length: 16 }).notNull().default("active"),
    failureCount: integer("failure_count").notNull().default(0),
    lastStatus: varchar("last_status", { length: 16 }).notNull().default("idle"),
    lastMessage: text("last_message").notNull().default(""),
    lastTriggeredAt: timestamp("last_triggered_at", { withTimezone: true }),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("webhook_endpoints_status_idx").on(t.status, t.updateTime)],
);

// ---------------------------------------------------------------------------
// webhook_deliveries — Webhook 投递记录（BE-01）
// ---------------------------------------------------------------------------
export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    endpointId: bigint("endpoint_id", { mode: "number" }).notNull(),
    event: varchar("event", { length: 64 }).notNull(),
    payload: jsonb("payload").notNull().default({}),
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    responseStatus: integer("response_status").notNull().default(0),
    message: text("message").notNull().default(""),
    durationMs: integer("duration_ms").notNull().default(0),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("webhook_deliveries_endpoint_time_idx").on(t.endpointId, t.createTime)],
);

// ---------------------------------------------------------------------------
// users — 本地用户主数据（独立运营，不再依赖外部源站）
// ---------------------------------------------------------------------------
export const users = pgTable(
  "users",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    username: varchar("username", { length: 64 }).notNull(),
    passwordHash: text("password_hash").notNull().default(""),
    nickname: varchar("nickname", { length: 64 }).notNull().default(""),
    avatar: text("avatar").notNull().default(""),
    mobile: varchar("mobile", { length: 32 }).notNull().default(""),
    email: varchar("email", { length: 128 }).notNull().default(""),
    points: integer("points").notNull().default(0),
    agentId: integer("agent_id").notNull().default(0),
    referredBy: varchar("referred_by", { length: 64 }).notNull().default(""),
    status: integer("status").notNull().default(1),
    remark: text("remark").notNull().default(""),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("users_username_idx").on(t.username),
    index("users_agent_idx").on(t.agentId),
    index("users_create_time_idx").on(t.createTime),
  ],
);

// ---------------------------------------------------------------------------
// user_sessions — 前台登录会话（Bearer Token）
// ---------------------------------------------------------------------------
export const userSessions = pgTable(
  "user_sessions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    token: varchar("token", { length: 64 }).notNull(),
    userId: bigint("user_id", { mode: "number" }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    ip: varchar("ip", { length: 64 }).notNull().default(""),
    userAgent: text("user_agent").notNull().default(""),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("user_sessions_token_idx").on(t.token),
    index("user_sessions_user_idx").on(t.userId, t.expiresAt),
  ],
);

// ---------------------------------------------------------------------------
// admin_sessions — 后台登录会话
// ---------------------------------------------------------------------------
export const adminSessions = pgTable(
  "admin_sessions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    token: varchar("token", { length: 64 }).notNull(),
    adminId: varchar("admin_id", { length: 64 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    ip: varchar("ip", { length: 64 }).notNull().default(""),
    userAgent: text("user_agent").notNull().default(""),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("admin_sessions_token_idx").on(t.token),
    index("admin_sessions_admin_idx").on(t.adminId, t.expiresAt),
  ],
);

// ---------------------------------------------------------------------------
// packages — 充值套餐（金额以分存储）
// ---------------------------------------------------------------------------
export const packages = pgTable(
  "packages",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    name: varchar("name", { length: 128 }).notNull(),
    points: integer("points").notNull().default(0),
    price: integer("price").notNull().default(0),
    remark: text("remark").notNull().default(""),
    virtualProductId: varchar("virtual_product_id", { length: 64 })
      .notNull()
      .default(""),
    sort: integer("sort").notNull().default(0),
    status: integer("status").notNull().default(1),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("packages_status_sort_idx").on(t.status, t.sort)],
);

// ---------------------------------------------------------------------------
// orders — 充值订单
// ---------------------------------------------------------------------------
export const orders = pgTable(
  "orders",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    orderNo: varchar("order_no", { length: 64 }).notNull(),
    userId: bigint("user_id", { mode: "number" }).notNull(),
    packageId: bigint("package_id", { mode: "number" }).notNull().default(0),
    packageName: varchar("package_name", { length: 128 }).notNull().default(""),
    points: integer("points").notNull().default(0),
    amountCents: integer("amount_cents").notNull().default(0),
    channel: varchar("channel", { length: 32 }).notNull().default(""),
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    agentId: integer("agent_id").notNull().default(0),
    meta: jsonb("meta").notNull().default({}),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("orders_order_no_idx").on(t.orderNo),
    index("orders_user_time_idx").on(t.userId, t.createTime),
    index("orders_status_time_idx").on(t.status, t.createTime),
  ],
);

// ---------------------------------------------------------------------------
// point_logs — 点数流水（本地账本）
// ---------------------------------------------------------------------------
export const pointLogs = pgTable(
  "point_logs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: bigint("user_id", { mode: "number" }).notNull(),
    scene: varchar("scene", { length: 64 }).notNull().default(""),
    refType: varchar("ref_type", { length: 64 }).notNull().default(""),
    refId: varchar("ref_id", { length: 64 }).notNull().default(""),
    /** Skill 平台：关联 Run/Step；迁移 SQL 补外键 */
    runId: bigint("run_id", { mode: "number" }),
    runStepId: bigint("run_step_id", { mode: "number" }),
    /** charge / refund / adjust */
    entryType: varchar("entry_type", { length: 16 }).notNull().default(""),
    idempotencyKey: varchar("idempotency_key", { length: 64 }).notNull().default(""),
    points: integer("points").notNull().default(0),
    balance: integer("balance").notNull().default(0),
    remark: text("remark").notNull().default(""),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("local_point_logs_user_time_idx").on(t.userId, t.createTime),
    index("point_logs_run_step_idx").on(t.runId, t.runStepId),
    uniqueIndex("point_logs_idem_uidx")
      .on(t.userId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} <> ''`),
  ],
);

// ---------------------------------------------------------------------------
// redeem_cards — 点数卡密
// ---------------------------------------------------------------------------
export const redeemCards = pgTable(
  "redeem_cards",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    code: varchar("code", { length: 64 }).notNull(),
    points: integer("points").notNull().default(0),
    status: integer("status").notNull().default(0),
    batchNo: varchar("batch_no", { length: 64 }).notNull().default(""),
    usedBy: bigint("used_by", { mode: "number" }),
    usedAt: timestamp("used_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    remark: text("remark").notNull().default(""),
    createBy: varchar("create_by", { length: 64 }).notNull().default(""),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("redeem_cards_code_idx").on(t.code),
    index("redeem_cards_status_idx").on(t.status, t.createTime),
  ],
);

// ---------------------------------------------------------------------------
// site_settings — 站点配置键值（替代源站 system-config）
// ---------------------------------------------------------------------------
export const siteSettings = pgTable(
  "site_settings",
  {
    key: varchar("key", { length: 96 }).primaryKey(),
    value: text("value").notNull().default(""),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
);

// ---------------------------------------------------------------------------
// reverse_tasks — 内容解析任务（本地占位执行）
// ---------------------------------------------------------------------------
export const reverseTasks = pgTable(
  "reverse_tasks",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: bigint("user_id", { mode: "number" }).notNull(),
    platform: varchar("platform", { length: 32 }).notNull().default(""),
    mediaType: varchar("media_type", { length: 16 }).notNull().default("video"),
    sourceType: varchar("source_type", { length: 16 }).notNull().default("url"),
    sourceUrl: text("source_url").notNull().default(""),
    sourceFile: text("source_file").notNull().default(""),
    operation: varchar("operation", { length: 64 }).notNull().default(""),
    prompt: text("prompt").notNull().default(""),
    negativePrompt: text("negative_prompt").notNull().default(""),
    analysis: jsonb("analysis").notNull().default({}),
    status: varchar("status", { length: 16 }).notNull().default("success"),
    errorMessage: text("error_message").notNull().default(""),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("reverse_tasks_user_time_idx").on(t.userId, t.createTime),
    index("reverse_tasks_status_idx").on(t.status),
  ],
);

// ---------------------------------------------------------------------------
// insights — 结构化理解结果（当前承载 viral_insight_v1）
// ---------------------------------------------------------------------------
export const insights = pgTable(
  "insights",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: bigint("user_id", { mode: "number" }).notNull(),
    /** source_video；后续可扩展 source_image / product */
    type: varchar("type", { length: 32 }).notNull().default("source_video"),
    schemaVersion: varchar("schema_version", { length: 32 })
      .notNull()
      .default("viral_insight_v1"),
    payload: jsonb("payload").notNull().default({}),
    /** 0–1，按逐镜理解覆盖率与转写状态估算 */
    confidence: numeric("confidence", { precision: 4, scale: 3 }).notNull().default("0"),
    /** 时间戳、关键帧、OCR 区域等证据 */
    evidence: jsonb("evidence").notNull().default({}),
    /** draft / ready / archived */
    status: varchar("status", { length: 16 }).notNull().default("draft"),
    sourceUrl: text("source_url").notNull().default(""),
    /** reference_only / authorized / unknown */
    rightsNote: varchar("rights_note", { length: 32 }).notNull().default("reference_only"),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("insights_user_time_idx").on(t.userId, t.createTime),
    index("insights_user_status_idx").on(t.userId, t.status, t.updateTime),
    index("insights_type_status_idx").on(t.type, t.status),
  ],
);

// ---------------------------------------------------------------------------
// ai_tasks — 图片/视频生成任务（原 generation_records）
// state 即状态机：queued / running / succeeded / failed / canceled / expired
// ---------------------------------------------------------------------------
export const aiTasks = pgTable(
  "ai_tasks",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: bigint("user_id", { mode: "number" }).notNull(),
    /** image / video（等价于 capability 的简写，保留旧字段名兼容前后台查询） */
    type: varchar("type", { length: 16 }).notNull().default("image"),
    provider: varchar("provider", { length: 64 }).notNull().default("local"),
    providerTaskId: varchar("provider_task_id", { length: 96 })
      .notNull()
      .default(""),
    state: varchar("state", { length: 16 }).notNull().default("queued"),
    progress: integer("progress").notNull().default(0),
    prompt: text("prompt").notNull().default(""),
    options: jsonb("options").notNull().default({}),
    referenceUrls: jsonb("reference_urls").notNull().default([]),
    assets: jsonb("assets").notNull().default([]),
    message: text("message").notNull().default(""),

    /** 来源绑定：tool / canvas / run / comic / ecom / agent */
    source: varchar("source", { length: 16 }).notNull().default("tool"),
    sourceId: varchar("source_id", { length: 64 }).notNull().default(""),
    nodeId: bigint("node_id", { mode: "number" }),
    runId: bigint("run_id", { mode: "number" }).references(() => runs.id, {
      onDelete: "set null",
    }),

    /** 渠道快照：任务在途期间不受后台改配置影响 */
    apiConfigId: bigint("api_config_id", { mode: "number" }),
    protocol: varchar("protocol", { length: 32 }).notNull().default(""),
    model: varchar("model", { length: 128 }).notNull().default(""),
    requestSnapshot: jsonb("request_snapshot").notNull().default({}),

    /** 失败分类：config / auth / rate_limit / network / upstream / timeout / invalid_response */
    errorKind: varchar("error_kind", { length: 16 }).notNull().default(""),
    error: text("error").notNull().default(""),

    /** 调度：提交尝试、轮询失败次数、下次轮询、截止时间、租约 */
    attempts: integer("attempts").notNull().default(0),
    pollFailures: integer("poll_failures").notNull().default(0),
    nextPollAt: timestamp("next_poll_at", { withTimezone: true }),
    deadlineAt: timestamp("deadline_at", { withTimezone: true }),
    leaseOwner: varchar("lease_owner", { length: 64 }).notNull().default(""),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),

    /** 计费与台账 */
    pointsCost: integer("points_cost").notNull().default(0),
    pointsCharged: integer("points_charged").notNull().default(0),
    pointsRefunded: integer("points_refunded").notNull().default(0),
    upstreamCost: numeric("upstream_cost", { precision: 14, scale: 6 })
      .notNull()
      .default("0"),
    units: integer("units").notNull().default(0),
    unitLabel: varchar("unit_label", { length: 16 }).notNull().default(""),
    idempotencyKey: varchar("idempotency_key", { length: 64 })
      .notNull()
      .default(""),

    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("ai_tasks_user_time_idx").on(t.userId, t.createTime),
    index("ai_tasks_state_idx").on(t.state, t.updateTime),
    index("ai_tasks_due_idx")
      .on(t.state, t.nextPollAt)
      .where(sql`${t.state} in ('queued', 'running')`),
    index("ai_tasks_source_idx").on(t.source, t.sourceId),
    uniqueIndex("ai_tasks_idem_uidx")
      .on(t.userId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} <> ''`),
    uniqueIndex("ai_tasks_provider_task_uidx")
      .on(t.apiConfigId, t.providerTaskId)
      .where(sql`${t.providerTaskId} <> ''`),
  ],
);

// ---------------------------------------------------------------------------
// image_projects — 画布式图片项目
// ---------------------------------------------------------------------------
export const imageProjects = pgTable(
  "image_projects",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: bigint("user_id", { mode: "number" }).notNull(),
    title: varchar("title", { length: 128 }).notNull().default("未命名项目"),
    description: text("description").notNull().default(""),
    coverUrl: text("cover_url").notNull().default(""),
    viewport: jsonb("viewport").notNull().default({ x: 0, y: 0, zoom: 1 }),
    isPublic: boolean("is_public").notNull().default(false),
    isOfficial: boolean("is_official").notNull().default(false),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("image_projects_user_time_idx").on(t.userId, t.updateTime),
    index("image_projects_official_idx").on(t.isOfficial, t.updateTime),
  ],
);

export const imageProjectNodes = pgTable(
  "image_project_nodes",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    projectId: bigint("project_id", { mode: "number" }).notNull(),
    type: varchar("type", { length: 32 }).notNull().default("text"),
    title: varchar("title", { length: 128 }).notNull().default(""),
    content: text("content").notNull().default(""),
    mediaUrl: text("media_url").notNull().default(""),
    meta: jsonb("meta").notNull().default({}),
    x: integer("x").notNull().default(80),
    y: integer("y").notNull().default(140),
    width: integer("width").notNull().default(240),
    height: integer("height").notNull().default(160),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("image_project_nodes_project_idx").on(t.projectId)],
);

export const imageProjectEdges = pgTable(
  "image_project_edges",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    projectId: bigint("project_id", { mode: "number" }).notNull(),
    sourceNodeId: bigint("source_node_id", { mode: "number" }).notNull(),
    targetNodeId: bigint("target_node_id", { mode: "number" }).notNull(),
    /** 输出端口标识：条件节点用 true/false，其余为空 */
    sourceHandle: varchar("source_handle", { length: 32 }),
    label: varchar("label", { length: 64 }).notNull().default(""),
    meta: jsonb("meta").notNull().default({}),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("image_project_edges_project_idx").on(t.projectId)],
);

// ---------------------------------------------------------------------------
// products / product_assets — 商品主档与素材角色（蓝图 M0-DATA-02）
// 商品是一次生产（Run）的起点；Recipe 复用 scenarios/skill 版本，不另建表。
// ---------------------------------------------------------------------------
export const products = pgTable(
  "products",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: bigint("user_id", { mode: "number" }).notNull(),
    title: varchar("title", { length: 255 }).notNull(),
    /** 类目：服饰/美妆/食品/家居/3C 等，前台自由填写 */
    category: varchar("category", { length: 64 }).notNull().default(""),
    brand: varchar("brand", { length: 128 }).notNull().default(""),
    /** 价格带，例如 99-199 */
    priceBand: varchar("price_band", { length: 64 }).notNull().default(""),
    sellingPoints: jsonb("selling_points").notNull().default([]),
    audience: varchar("audience", { length: 255 }).notNull().default(""),
    scenes: jsonb("scenes").notNull().default([]),
    complianceNote: text("compliance_note").notNull().default(""),
    /** active / archived */
    status: varchar("status", { length: 16 }).notNull().default("active"),
    meta: jsonb("meta").notNull().default({}),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("products_user_status_idx").on(t.userId, t.status, t.updateTime),
    index("products_user_time_idx").on(t.userId, t.createTime),
  ],
);

export const productAssets = pgTable(
  "product_assets",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    productId: bigint("product_id", { mode: "number" })
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    userId: bigint("user_id", { mode: "number" }).notNull(),
    /** main / detail / scene / model / video */
    role: varchar("role", { length: 16 }).notNull().default("main"),
    url: text("url").notNull(),
    name: varchar("name", { length: 255 }).notNull().default(""),
    meta: jsonb("meta").notNull().default({}),
    sort: integer("sort").notNull().default(0),
    version: integer("version").notNull().default(1),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("product_assets_product_idx").on(t.productId, t.role, t.sort),
    index("product_assets_user_idx").on(t.userId),
  ],
);

// ---------------------------------------------------------------------------
// storage_objects — 上传对象台账（S3 对象或本地回退文件，M0-FND-01/02）
// key 即 /api/media/ 后的相对路径；生命周期按 kind 与 expires_at 清理。
// ---------------------------------------------------------------------------
export const storageObjects = pgTable(
  "storage_objects",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    key: varchar("key", { length: 512 }).notNull(),
    /** s3 / local */
    backend: varchar("backend", { length: 16 }).notNull().default("local"),
    userId: bigint("user_id", { mode: "number" }),
    folder: varchar("folder", { length: 128 }).notNull().default(""),
    fileName: varchar("file_name", { length: 255 }).notNull().default(""),
    contentType: varchar("content_type", { length: 128 }).notNull().default(""),
    size: bigint("size", { mode: "number" }).notNull().default(0),
    url: text("url").notNull().default(""),
    /** original / final */
    kind: varchar("kind", { length: 16 }).notNull().default("original"),
    /** active / deleted */
    status: varchar("status", { length: 16 }).notNull().default("active"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    meta: jsonb("meta").notNull().default({}),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("storage_objects_key_uidx").on(t.key),
    index("storage_objects_user_time_idx").on(t.userId, t.createTime),
    index("storage_objects_expiry_idx").on(t.status, t.expiresAt),
  ],
);

// ---------------------------------------------------------------------------
// runs / deliverables / model_calls — 统一生产流水线（蓝图 M0）
// 一次生产 = runs；成品 = deliverables；模型调用成本台账 = model_calls。
// 兼容层：ai_tasks 兼容原 generation_records 字段，后续由 run_steps 收口。
// ---------------------------------------------------------------------------
export const runs = pgTable(
  "runs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: bigint("user_id", { mode: "number" }).notNull(),
    /** 入口形态：tool / wizard / canvas / comic / batch */
    kind: varchar("kind", { length: 32 }).notNull().default("tool"),
    /** Recipe 标识；recipes 表在 M0-DATA-02 落地后改为外键 */
    recipeKey: varchar("recipe_key", { length: 64 }).notNull().default(""),
    recipeVersion: varchar("recipe_version", { length: 32 }).notNull().default(""),
    /** Skill 平台：场景 Run 的来源版本；画布 Run 保持为空 */
    scenarioId: bigint("scenario_id", { mode: "number" }),
    scenarioVersionId: bigint("scenario_version_id", { mode: "number" }),
    /** 创建 Run 时冻结的场景、Skill、字典、Prompt、价格快照 */
    manifestSnapshot: jsonb("manifest_snapshot").notNull().default({}),
    pricingSnapshot: jsonb("pricing_snapshot").notNull().default({}),
    idempotencyKey: varchar("idempotency_key", { length: 64 }).notNull().default(""),
    productId: bigint("product_id", { mode: "number" }).references(
      () => products.id,
      { onDelete: "set null" },
    ),
    projectId: bigint("project_id", { mode: "number" }).references(
      () => projects.id,
      { onDelete: "set null" },
    ),
    /** queued / running / succeeded / failed / canceled / draft（方案稿，不执行） */
    status: varchar("status", { length: 16 }).notNull().default("queued"),
    estimatePoints: integer("estimate_points").notNull().default(0),
    actualPoints: integer("actual_points").notNull().default(0),
    /** 实际成本（人民币元，6 位小数） */
    actualCost: numeric("actual_cost", { precision: 14, scale: 6 }).notNull().default("0"),
    inputs: jsonb("inputs").notNull().default({}),
    output: jsonb("output").notNull().default({}),
    error: text("error").notNull().default(""),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    canceledAt: timestamp("canceled_at", { withTimezone: true }),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("runs_user_time_idx").on(t.userId, t.createTime),
    index("runs_status_idx").on(t.status, t.updateTime),
    index("runs_project_idx").on(t.projectId),
    index("runs_recipe_idx").on(t.recipeKey, t.recipeVersion),
    index("runs_scenario_version_idx").on(t.scenarioVersionId),
    uniqueIndex("runs_idem_uidx")
      .on(t.userId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} <> ''`),
  ],
);

export const deliverables = pgTable(
  "deliverables",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: bigint("user_id", { mode: "number" }).notNull(),
    runId: bigint("run_id", { mode: "number" })
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    /** image_set / detail_page / video / article / copy_pack */
    type: varchar("type", { length: 32 }).notNull().default("image_set"),
    channel: varchar("channel", { length: 32 }).notNull().default(""),
    title: varchar("title", { length: 255 }).notNull().default(""),
    spec: jsonb("spec").notNull().default({}),
    assets: jsonb("assets").notNull().default([]),
    /** pending / passed / failed / waived */
    qaStatus: varchar("qa_status", { length: 16 }).notNull().default("pending"),
    qaReport: jsonb("qa_report").notNull().default({}),
    exportUrl: text("export_url").notNull().default(""),
    version: integer("version").notNull().default(1),
    /** draft / ready / archived */
    status: varchar("status", { length: 16 }).notNull().default("draft"),
    meta: jsonb("meta").notNull().default({}),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("deliverables_run_idx").on(t.runId),
    index("deliverables_user_time_idx").on(t.userId, t.createTime),
    index("deliverables_type_qa_idx").on(t.type, t.qaStatus),
  ],
);

export const modelCalls = pgTable(
  "model_calls",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: bigint("user_id", { mode: "number" }).notNull(),
    runId: bigint("run_id", { mode: "number" }).references(() => runs.id, {
      onDelete: "set null",
    }),
    /** 配方内步骤标识；run_steps 落地后改为 step_id 外键 */
    stepKey: varchar("step_key", { length: 64 }).notNull().default(""),
    /** run_steps.id；迁移 SQL 补外键，避免此处与后续表定义循环引用 */
    runStepId: bigint("run_step_id", { mode: "number" }),
    capability: varchar("capability", { length: 64 }).notNull().default(""),
    provider: varchar("provider", { length: 64 }).notNull().default(""),
    model: varchar("model", { length: 128 }).notNull().default(""),
    /** succeeded / failed */
    status: varchar("status", { length: 16 }).notNull().default("succeeded"),
    units: integer("units").notNull().default(0),
    /** 计量单位：image / second / token / call */
    unitLabel: varchar("unit_label", { length: 16 }).notNull().default(""),
    /** 供应商原始成本（人民币元，6 位小数） */
    rawCost: numeric("raw_cost", { precision: 14, scale: 6 }).notNull().default("0"),
    latencyMs: integer("latency_ms").notNull().default(0),
    requestHash: varchar("request_hash", { length: 64 }).notNull().default(""),
    error: text("error").notNull().default(""),
    meta: jsonb("meta").notNull().default({}),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("model_calls_run_idx").on(t.runId),
    index("model_calls_run_step_idx").on(t.runStepId),
    index("model_calls_user_time_idx").on(t.userId, t.createTime),
    index("model_calls_provider_model_idx").on(t.provider, t.model, t.createTime),
    index("model_calls_request_hash_idx").on(t.requestHash),
  ],
);

// ---------------------------------------------------------------------------
// comic_* — 漫剧带货内容库
// ---------------------------------------------------------------------------
export const comicCategories = pgTable(
  "comic_categories",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    name: varchar("name", { length: 128 }).notNull(),
    description: text("description").notNull().default(""),
    coverUrl: text("cover_url").notNull().default(""),
    base: varchar("base", { length: 32 }).notNull().default("comic-commerce"),
    sort: integer("sort").notNull().default(0),
    status: integer("status").notNull().default(1),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("comic_categories_status_sort_idx").on(t.status, t.sort)],
);

export const comicProjects = pgTable(
  "comic_projects",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    categoryId: bigint("category_id", { mode: "number" }).notNull(),
    title: varchar("title", { length: 128 }).notNull(),
    subtitle: varchar("subtitle", { length: 255 }).notNull().default(""),
    coverUrl: text("cover_url").notNull().default(""),
    baseScript: text("base_script").notNull().default(""),
    sort: integer("sort").notNull().default(0),
    status: integer("status").notNull().default(1),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("comic_projects_category_idx").on(t.categoryId, t.status)],
);

export const comicCases = pgTable(
  "comic_cases",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    projectId: bigint("project_id", { mode: "number" }).notNull(),
    title: varchar("title", { length: 128 }).notNull().default(""),
    type: varchar("type", { length: 16 }).notNull().default("image"),
    mediaUrl: text("media_url").notNull().default(""),
    coverUrl: text("cover_url").notNull().default(""),
    sort: integer("sort").notNull().default(0),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("comic_cases_project_idx").on(t.projectId)],
);

// ---------------------------------------------------------------------------
// inspirations — 首页灵感库
// ---------------------------------------------------------------------------
export const inspirations = pgTable(
  "inspirations",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    title: varchar("title", { length: 128 }).notNull().default(""),
    type: varchar("type", { length: 16 }).notNull().default("image"),
    inputMediaUrl: text("input_media_url").notNull().default(""),
    mediaUrl: text("media_url").notNull().default(""),
    coverUrl: text("cover_url").notNull().default(""),
    previewUrl: text("preview_url").notNull().default(""),
    prompt: text("prompt").notNull().default(""),
    description: text("description").notNull().default(""),
    tags: varchar("tags", { length: 255 }).notNull().default(""),
    usageCount: integer("usage_count").notNull().default(0),
    sort: integer("sort").notNull().default(0),
    status: integer("status").notNull().default(1),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("inspirations_status_sort_idx").on(t.status, t.sort)],
);

// ---------------------------------------------------------------------------
// api_configs — 后台模型/接口配置（替代源站 api-configs）
// ---------------------------------------------------------------------------
export const apiConfigs = pgTable(
  "api_configs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    name: varchar("name", { length: 64 }).notNull(),
    provider: varchar("provider", { length: 64 }).notNull().default(""),
    baseUrl: text("base_url").notNull().default(""),
    apiKey: text("api_key").notNull().default(""),
    model: varchar("model", { length: 128 }).notNull().default(""),
    status: integer("status").notNull().default(1),
    remark: text("remark").notNull().default(""),
    config: jsonb("config").notNull().default({}),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("api_configs_name_idx").on(t.name)],
);

// ---------------------------------------------------------------------------
// provider_credentials — one encrypted shared API key per upstream provider
// ---------------------------------------------------------------------------
export const providerCredentials = pgTable("provider_credentials", {
  provider: varchar("provider", { length: 64 }).primaryKey(),
  apiKeyCipher: text("api_key_cipher").notNull(),
  updateTime: timestamp("update_time", { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// home_carousels — 首页轮播（本地内容运营）
// ---------------------------------------------------------------------------
export const homeCarousels = pgTable(
  "home_carousels",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    title: varchar("title", { length: 128 }).notNull().default(""),
    imageUrl: text("image_url").notNull().default(""),
    linkUrl: text("link_url").notNull().default(""),
    status: integer("status").notNull().default(1),
    sort: integer("sort").notNull().default(0),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("home_carousels_status_sort_idx").on(t.status, t.sort)],
);

// ---------------------------------------------------------------------------
// update_tasks — 系统升级任务（本地记录）
// ---------------------------------------------------------------------------
export const updateTasks = pgTable(
  "update_tasks",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    versionFrom: varchar("version_from", { length: 32 }).notNull().default(""),
    versionTo: varchar("version_to", { length: 32 }).notNull().default(""),
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    step: varchar("step", { length: 64 }).notNull().default(""),
    progress: integer("progress").notNull().default(0),
    message: text("message").notNull().default(""),
    errorMsg: text("error_msg").notNull().default(""),
    logs: jsonb("logs").notNull().default([]),
    createBy: varchar("create_by", { length: 64 }).notNull().default(""),
    startedTime: timestamp("started_time", { withTimezone: true }),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("update_tasks_status_idx").on(t.status, t.createTime)],
);

// ---------------------------------------------------------------------------
// miniprogram_tasks — 小程序发布任务（本地记录）
// ---------------------------------------------------------------------------
export const miniprogramTasks = pgTable(
  "miniprogram_tasks",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    adminId: varchar("admin_id", { length: 64 }).notNull().default(""),
    wxAppid: varchar("wx_appid", { length: 64 }).notNull().default(""),
    version: varchar("version", { length: 32 }).notNull().default(""),
    description: text("description").notNull().default(""),
    robot: integer("robot").notNull().default(1),
    packageId: integer("package_id").notNull().default(0),
    domain: varchar("domain", { length: 255 }).notNull().default(""),
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    remoteTaskId: varchar("remote_task_id", { length: 96 }).notNull().default(""),
    message: text("message").notNull().default(""),
    rawResult: jsonb("raw_result").notNull().default({}),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("miniprogram_tasks_status_idx").on(t.status, t.createTime)],
);

// ---------------------------------------------------------------------------
// payment_configs — 支付渠道配置（私钥加密存储，接口只回传是否已配置）
// ---------------------------------------------------------------------------
export const paymentConfigs = pgTable(
  "payment_configs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    channel: varchar("channel", { length: 32 }).notNull(),
    enabled: boolean("enabled").notNull().default(false),
    appId: varchar("app_id", { length: 64 }).notNull().default(""),
    privateKeyCipher: text("private_key_cipher").notNull().default(""),
    publicKey: text("public_key").notNull().default(""),
    gateway: text("gateway").notNull().default(""),
    notifyUrl: text("notify_url").notNull().default(""),
    returnUrl: text("return_url").notNull().default(""),
    products: jsonb("products").notNull().default([]),
    updatedBy: varchar("updated_by", { length: 64 }).notNull().default(""),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("payment_configs_channel_idx").on(t.channel)],
);

// ---------------------------------------------------------------------------
// Skill 平台注册表（v3.0 施工规格）
// dictionaries / dictionary_versions / skills / skill_versions
// scenarios / scenario_versions / run_steps
// 注意：active_version 存整数版本号，由发布事务校验；避免循环外键。
// ---------------------------------------------------------------------------
export const dictionaries = pgTable(
  "dictionaries",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    namespace: varchar("namespace", { length: 64 }).notNull(),
    key: varchar("key", { length: 64 }).notNull(),
    label: varchar("label", { length: 128 }).notNull().default(""),
    description: text("description").notNull().default(""),
    status: varchar("status", { length: 16 }).notNull().default("draft"),
    activeVersion: integer("active_version").notNull().default(0),
    sort: integer("sort").notNull().default(0),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("dictionaries_namespace_key_uidx").on(t.namespace, t.key),
    index("dictionaries_status_sort_idx").on(t.status, t.sort),
  ],
);

export const dictionaryVersions = pgTable(
  "dictionary_versions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    dictionaryId: bigint("dictionary_id", { mode: "number" })
      .notNull()
      .references(() => dictionaries.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    payload: jsonb("payload").notNull().default({}),
    schemaVersion: varchar("schema_version", { length: 32 }).notNull().default("1"),
    status: varchar("status", { length: 16 }).notNull().default("draft"),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("dictionary_versions_uidx").on(t.dictionaryId, t.version),
    index("dictionary_versions_status_idx").on(t.status, t.createTime),
  ],
);

export const skills = pgTable(
  "skills",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    slug: varchar("slug", { length: 64 }).notNull(),
    name: varchar("name", { length: 128 }).notNull(),
    category: varchar("category", { length: 32 }).notNull().default("copy"),
    description: text("description").notNull().default(""),
    icon: varchar("icon", { length: 128 }).notNull().default(""),
    status: varchar("status", { length: 16 }).notNull().default("draft"),
    activeVersion: integer("active_version").notNull().default(0),
    isBuiltin: boolean("is_builtin").notNull().default(false),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    updateBy: varchar("update_by", { length: 64 }).notNull().default(""),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("skills_slug_uidx").on(t.slug),
    index("skills_status_category_idx").on(t.status, t.category),
  ],
);

export const skillVersions = pgTable(
  "skill_versions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    skillId: bigint("skill_id", { mode: "number" })
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    status: varchar("status", { length: 16 }).notNull().default("draft"),
    executorType: varchar("executor_type", { length: 24 }).notNull().default("atomic"),
    inputSchema: jsonb("input_schema").notNull().default({}),
    outputSchema: jsonb("output_schema").notNull().default({}),
    uiSchema: jsonb("ui_schema").notNull().default({}),
    systemPrompt: text("system_prompt").notNull().default(""),
    userPromptTemplate: text("user_prompt_template").notNull().default(""),
    templateEngine: varchar("template_engine", { length: 16 }).notNull().default("mustache"),
    capabilityBindings: jsonb("capability_bindings").notNull().default({}),
    dagTemplate: jsonb("dag_template").notNull().default({}),
    processorKey: varchar("processor_key", { length: 64 }).notNull().default(""),
    timeoutMs: integer("timeout_ms").notNull().default(120000),
    maxAttempts: integer("max_attempts").notNull().default(2),
    maxUnits: integer("max_units").notNull().default(0),
    billingKey: varchar("billing_key", { length: 64 }).notNull().default(""),
    pricingPolicy: jsonb("pricing_policy").notNull().default({}),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    publishedBy: varchar("published_by", { length: 64 }).notNull().default(""),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("skill_versions_uidx").on(t.skillId, t.version),
    index("skill_versions_status_idx").on(t.status, t.createTime),
  ],
);

export const scenarios = pgTable(
  "scenarios",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    slug: varchar("slug", { length: 64 }).notNull(),
    title: varchar("title", { length: 128 }).notNull(),
    subtitle: varchar("subtitle", { length: 255 }).notNull().default(""),
    category: varchar("category", { length: 32 }).notNull().default(""),
    coverUrl: text("cover_url").notNull().default(""),
    navGroup: varchar("nav_group", { length: 32 }).notNull().default(""),
    status: varchar("status", { length: 16 }).notNull().default("draft"),
    activeVersion: integer("active_version").notNull().default(0),
    sort: integer("sort").notNull().default(0),
    memberLevelMin: integer("member_level_min").notNull().default(0),
    legacyPaths: jsonb("legacy_paths").notNull().default([]),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    updateBy: varchar("update_by", { length: 64 }).notNull().default(""),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("scenarios_slug_uidx").on(t.slug),
    index("scenarios_status_sort_idx").on(t.status, t.sort),
    index("scenarios_category_idx").on(t.category),
  ],
);

export const scenarioVersions = pgTable(
  "scenario_versions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    scenarioId: bigint("scenario_id", { mode: "number" })
      .notNull()
      .references(() => scenarios.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    status: varchar("status", { length: 16 }).notNull().default("draft"),
    presentationMode: varchar("presentation_mode", { length: 24 }).notNull().default("form"),
    executionMode: varchar("execution_mode", { length: 24 }).notNull().default("sequence"),
    stepsConfig: jsonb("steps_config").notNull().default([]),
    uiSchema: jsonb("ui_schema").notNull().default({}),
    defaultInputs: jsonb("default_inputs").notNull().default({}),
    outputContract: jsonb("output_contract").notNull().default({}),
    pricingPolicy: jsonb("pricing_policy").notNull().default({}),
    maxPoints: integer("max_points").notNull().default(0),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    publishedBy: varchar("published_by", { length: 64 }).notNull().default(""),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("scenario_versions_uidx").on(t.scenarioId, t.version),
    index("scenario_versions_status_idx").on(t.status, t.createTime),
  ],
);

export const runSteps = pgTable(
  "run_steps",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    runId: bigint("run_id", { mode: "number" })
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    stepKey: varchar("step_key", { length: 64 }).notNull(),
    orderIndex: integer("order_index").notNull().default(0),
    stepKind: varchar("step_kind", { length: 16 }).notNull().default("skill"),
    skillId: bigint("skill_id", { mode: "number" }),
    skillVersionId: bigint("skill_version_id", { mode: "number" }).references(
      () => skillVersions.id,
      { onDelete: "set null" },
    ),
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    attempt: integer("attempt").notNull().default(1),
    maxAttempts: integer("max_attempts").notNull().default(2),
    inputSnapshot: jsonb("input_snapshot").notNull().default({}),
    outputSnapshot: jsonb("output_snapshot").notNull().default({}),
    outputHistory: jsonb("output_history").notNull().default([]),
    promptSnapshot: text("prompt_snapshot").notNull().default(""),
    priceSnapshot: jsonb("price_snapshot").notNull().default({}),
    estimatedPoints: integer("estimated_points").notNull().default(0),
    chargedPoints: integer("charged_points").notNull().default(0),
    refundedPoints: integer("refunded_points").notNull().default(0),
    aiTaskId: bigint("ai_task_id", { mode: "number" }).references(() => aiTasks.id, {
      onDelete: "set null",
    }),
    errorKind: varchar("error_kind", { length: 32 }).notNull().default(""),
    error: text("error").notNull().default(""),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    leaseOwner: varchar("lease_owner", { length: 64 }).notNull().default(""),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("run_steps_run_key_uidx").on(t.runId, t.stepKey),
    index("run_steps_run_status_idx").on(t.runId, t.status, t.orderIndex),
    index("run_steps_due_idx")
      .on(t.status, t.nextRunAt)
      .where(sql`${t.status} = 'pending'`),
    index("run_steps_ai_task_idx").on(t.aiTaskId),
  ],
);

// ---------------------------------------------------------------------------
// workflow_recipes — 画布配方注册表（由代码数组迁入，支持启停与排序）
// ---------------------------------------------------------------------------
export const workflowRecipes = pgTable(
  "workflow_recipes",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    slug: varchar("slug", { length: 64 }).notNull(),
    title: varchar("title", { length: 128 }).notNull(),
    summary: text("summary").notNull().default(""),
    prompt: text("prompt").notNull().default(""),
    note: text("note").notNull().default(""),
    keywords: jsonb("keywords").notNull().default([]),
    nodes: jsonb("nodes").notNull().default([]),
    edges: jsonb("edges").notNull().default([]),
    enabled: boolean("enabled").notNull().default(true),
    sort: integer("sort").notNull().default(0),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("workflow_recipes_slug_uidx").on(t.slug),
    index("workflow_recipes_enabled_sort_idx").on(t.enabled, t.sort),
  ],
);

// ---------------------------------------------------------------------------
// api_methods — 开放接口方法目录（以代码目录为事实源，后台可调价/启停/限流）
// ---------------------------------------------------------------------------
export const apiMethods = pgTable(
  "api_methods",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    key: varchar("key", { length: 64 }).notNull(),
    name: varchar("name", { length: 128 }).notNull(),
    category: varchar("category", { length: 32 }).notNull().default(""),
    description: text("description").notNull().default(""),
    type: varchar("type", { length: 16 }).notNull().default("image"),
    capability: varchar("capability", { length: 32 }).notNull().default(""),
    provider: varchar("provider", { length: 64 }).notNull().default(""),
    apiConfigId: bigint("api_config_id", { mode: "number" }).references(
      () => apiConfigs.id,
      { onDelete: "set null" },
    ),
    billingMode: varchar("billing_mode", { length: 16 }).notNull().default("per_call"),
    point: integer("point").notNull().default(0),
    unit: varchar("unit", { length: 16 }).notNull().default("次"),
    priceTiers: jsonb("price_tiers").notNull().default({}),
    priceRules: jsonb("price_rules").notNull().default({}),
    dynamicRules: jsonb("dynamic_rules").notNull().default({}),
    qps: integer("qps").notNull().default(0),
    status: integer("status").notNull().default(1),
    sort: integer("sort").notNull().default(0),
    requestSchema: jsonb("request_schema").notNull().default({}),
    responseSchema: jsonb("response_schema").notNull().default({}),
    content: text("content").notNull().default(""),
    syncSource: varchar("sync_source", { length: 16 }).notNull().default("catalog"),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("api_methods_key_uidx").on(t.key),
    index("api_methods_status_sort_idx").on(t.status, t.sort),
    index("api_methods_config_idx").on(t.apiConfigId),
  ],
);

// ---------------------------------------------------------------------------
// api_method_configs — 接口方法 ↔ 上游接口配置的多路由（主备/优先级/启停）
// ---------------------------------------------------------------------------
export const apiMethodConfigs = pgTable(
  "api_method_configs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    methodId: bigint("method_id", { mode: "number" })
      .notNull()
      .references(() => apiMethods.id, { onDelete: "cascade" }),
    configId: bigint("config_id", { mode: "number" })
      .notNull()
      .references(() => apiConfigs.id, { onDelete: "cascade" }),
    priority: integer("priority").notNull().default(0),
    weight: integer("weight").notNull().default(100),
    status: integer("status").notNull().default(1),
    createTime: timestamp("create_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updateTime: timestamp("update_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("api_method_configs_method_config_uidx").on(t.methodId, t.configId),
    index("api_method_configs_method_priority_idx").on(t.methodId, t.priority),
    index("api_method_configs_config_idx").on(t.configId),
  ],
);
