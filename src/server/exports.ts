import { remoteAdminRequest } from "@/server/remote-admin";
import { formatCsvTime } from "@/server/csv-export";

const PAGE_SIZE = 100;
/** 单次导出上限 50 页 × 100 条，避免远端分页拖垮请求。 */
const MAX_PAGES = 50;

type RemotePage<T> = {
  list?: T[];
  total?: number;
  total_pages?: number;
};

type RemoteRow = Record<string, unknown>;

function text(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value);
}

async function* remoteListPages<T>(
  request: Request,
  path: string,
  params: Record<string, string | undefined> = {},
): AsyncGenerator<T[]> {
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const search = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
    Object.entries(params).forEach(([key, value]) => {
      if (value) search.set(key, value);
    });

    const data = await remoteAdminRequest<RemotePage<T>>(request, `${path}?${search.toString()}`);
    const list = Array.isArray(data?.list) ? data.list : [];
    if (list.length) yield list;

    const totalPages = Number(data?.total_pages ?? 0);
    if (list.length < PAGE_SIZE || (totalPages > 0 && page >= totalPages)) break;
  }
}

function selectedIds(ids?: number[]): Set<number> | null {
  if (!Array.isArray(ids) || ids.length === 0) return null;
  return new Set(ids.filter((id) => Number.isInteger(id) && id > 0));
}

export const USER_EXPORT_HEADER = [
  "ID",
  "所属代理",
  "用户名",
  "昵称",
  "手机号",
  "邮箱",
  "点数",
  "状态",
  "备注",
  "注册时间",
];

export async function* userExportRows(
  request: Request,
  filters: { keyword?: string; agentId?: number; ids?: number[] } = {},
): AsyncGenerator<unknown[]> {
  const ids = selectedIds(filters.ids);
  const found = new Set<number>();

  for await (const list of remoteListPages<RemoteRow>(request, "/admin/users", {
    keyword: filters.keyword,
    agent_id: filters.agentId ? String(filters.agentId) : undefined,
  })) {
    for (const row of list) {
      const id = Number(row.id);
      if (ids && !ids.has(id)) continue;
      if (ids) found.add(id);
      const agentName = text(row.agent_name) || (Number(row.agent_id) ? `代理 #${row.agent_id}` : "主站");
      yield [
        row.id,
        agentName,
        row.username,
        row.nickname,
        row.mobile,
        row.email,
        row.points,
        Number(row.status) === 1 ? "正常" : "停用",
        row.remark,
        formatCsvTime(row.create_time),
      ];
    }
    if (ids && found.size >= ids.size) break;
  }
}

export const TASK_EXPORT_HEADERS: Record<"parse" | "generation", string[]> = {
  parse: ["ID", "任务类别", "平台", "媒体类型", "来源类型", "状态", "结果摘要", "错误信息", "创建时间"],
  generation: [
    "ID",
    "任务类别",
    "生成类型",
    "用户",
    "用户ID",
    "状态",
    "参数",
    "提示词",
    "文件数",
    "错误信息",
    "创建时间",
  ],
};

function generationParams(row: RemoteRow): string {
  const options = (row.options && typeof row.options === "object" ? row.options : {}) as RemoteRow;
  const parts: string[] = [];
  const provider = text(options.provider) || text(row.provider);
  if (row.type === "video" && provider) parts.push(provider);
  if (options.aspect_ratio) parts.push(`比例 ${text(options.aspect_ratio)}`);
  if (options.resolution) parts.push(`尺寸 ${text(options.resolution)}`);
  if (row.type === "video" && options.duration) parts.push(`${text(options.duration)}秒`);
  return parts.join(" / ");
}

export async function* taskExportRows(
  request: Request,
  filters: { kind: "parse" | "generation"; type?: string; ids?: number[] },
): AsyncGenerator<unknown[]> {
  const ids = selectedIds(filters.ids);
  const found = new Set<number>();

  if (filters.kind === "parse") {
    for await (const list of remoteListPages<RemoteRow>(request, "/admin/tasks", {
      type: filters.type,
    })) {
      for (const row of list) {
        const id = Number(row.id);
        if (ids && !ids.has(id)) continue;
        if (ids) found.add(id);
        yield [
          row.id,
          "解析任务",
          row.platform,
          row.media_type,
          row.source_type,
          row.status,
          row.prompt || row.error_message,
          row.error_message,
          formatCsvTime(row.create_time),
        ];
      }
      if (ids && found.size >= ids.size) break;
    }
    return;
  }

  for await (const list of remoteListPages<RemoteRow>(request, "/generation/records", {
    type: filters.type,
  })) {
    for (const row of list) {
      const id = Number(row.id);
      if (ids && !ids.has(id)) continue;
      if (ids) found.add(id);
      const user = (row.user && typeof row.user === "object" ? row.user : {}) as RemoteRow;
      const assets = Array.isArray(row.assets) ? row.assets : [];
      const errorMessage =
        text(row.error_message) || (row.state === "error" ? text(row.message) : "");
      yield [
        row.id,
        "生成任务",
        row.type,
        text(user.nickname) || text(user.username) || text(row.username),
        row.user_id,
        row.state,
        generationParams(row),
        text(row.prompt) || text(row.message),
        assets.length,
        errorMessage,
        formatCsvTime(row.create_time),
      ];
    }
    if (ids && found.size >= ids.size) break;
  }
}

export const CARD_EXPORT_HEADER = [
  "ID",
  "卡密",
  "点数",
  "状态",
  "兑换用户",
  "到期时间",
  "备注",
  "创建时间",
];

function cardStatusLabel(status: unknown, usedBy: unknown): string {
  if (Number(usedBy)) return "已兑换";
  if (Number(status) === 0) return "已停用";
  return "未使用";
}

export async function* cardExportRows(
  request: Request,
  filters: { status?: string; ids?: number[] } = {},
): AsyncGenerator<unknown[]> {
  const ids = selectedIds(filters.ids);
  const found = new Set<number>();

  for await (const list of remoteListPages<RemoteRow>(request, "/admin/redeem-cards", {
    status: filters.status,
  })) {
    for (const row of list) {
      const id = Number(row.id);
      if (ids && !ids.has(id)) continue;
      if (ids) found.add(id);
      yield [
        row.id,
        row.code,
        row.points,
        cardStatusLabel(row.status, row.used_by),
        text(row.used_username) || text(row.used_nickname) || text(row.used_by),
        row.expires_at ? formatCsvTime(row.expires_at) : "永久",
        row.remark,
        formatCsvTime(row.create_time),
      ];
    }
    if (ids && found.size >= ids.size) break;
  }
}

export const ORDER_EXPORT_HEADER = [
  "订单号",
  "用户ID",
  "用户名",
  "昵称",
  "所属代理",
  "套餐",
  "点数",
  "金额(元)",
  "支付渠道",
  "状态",
  "第三方交易号",
  "下单时间",
  "支付时间",
];

/** 分页拉取源站订单并逐行输出，最多 25 页；支持按订单号筛选选中项。 */
export async function* orderExportRows(
  request: Request,
  filters: { keyword?: string; status?: string; channel?: string; ids?: string[] } = {},
): AsyncGenerator<unknown[]> {
  const ids = Array.isArray(filters.ids) && filters.ids.length > 0 ? new Set(filters.ids) : null;
  const found = new Set<string>();

  for (let page = 1; page <= 25; page += 1) {
    const search = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
    if (filters.keyword) search.set("keyword", filters.keyword);
    if (filters.status) search.set("status", filters.status);
    if (filters.channel) search.set("channel", filters.channel);

    const data = await remoteAdminRequest<RemotePage<RemoteRow>>(
      request,
      `/admin/agent-orders?${search.toString()}`,
    );
    const list = Array.isArray(data?.list) ? data.list : [];

    for (const row of list) {
      const orderNo = text(row.order_no);
      if (ids && !ids.has(orderNo)) continue;
      if (ids) found.add(orderNo);
      yield [
        row.order_no,
        row.user_id,
        row.user_username,
        row.user_nickname,
        row.agent_name || "主站",
        row.package_name,
        row.points,
        (Number(row.amount ?? 0) / 100).toFixed(2),
        row.channel,
        row.status,
        row.trade_no,
        formatCsvTime(row.create_time),
        formatCsvTime(row.paid_time ?? row.pay_time),
      ];
    }

    if (ids && found.size >= ids.size) break;
    if (list.length < PAGE_SIZE) break;
    const totalPages = Number(data?.total_pages ?? 0);
    if (totalPages > 0 && page >= totalPages) break;
  }
}
