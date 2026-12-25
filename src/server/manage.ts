import { permissionsForRole, type Permission } from "@/lib/permissions";
import { recordAudit } from "@/server/audit";
import {
  adjustPoints,
  deleteGeneration,
  deletePackage,
  deleteRedeemCard,
  deleteUser,
  generateRedeemCards,
  generationDetail,
  getUser,
  listAdminPackages,
  listAgentOrders,
  listGenerations,
  listRedeemCards,
  listTasks,
  listUsers,
  savePackage,
  saveUser,
  syncGenerations,
  taskDetail,
  updateRedeemCard,
  userOrders,
  userPointLogs,
  adminGenerationStatus,
} from "@/server/manage-core";
import {
  comicData,
  deleteAgent,
  deleteAgentSite,
  deleteApiConfig,
  deleteComicItem,
  exportComic,
  getStorageStatus,
  importComic,
  listAgentSites,
  listAgents,
  listApiConfigs,
  listCommissions,
  listVendorOpenUrls,
  runStorageCleanup,
  runStorageMigration,
  saveAgent,
  saveAgentSite,
  saveApiConfig,
  saveComicCase,
  saveComicCategory,
  saveComicProject,
  saveSystemConfig,
  systemConfig,
  testApiConfigConnection,
  updateApiConfigPriority,
  updateVendorApiKey,
  updateVendorOpenUrl,
  uploadComicMedia,
  uploadSystemAsset,
} from "@/server/manage-content";
import { getAdminSession, type AdminSession } from "@/server/rbac";
import { ManageError, asRecord, num } from "@/server/manage-shared";

/** 内部系统身份：仅供服务端任务（开放接口、巡检）直接调用分发器。 */
export const SYSTEM_SESSION: AdminSession = {
  id: 0,
  username: "system",
  nickname: "系统",
  role: "super_admin",
  agent_id: 0,
  permissions: permissionsForRole("super_admin"),
};

function normalizePath(path: string): { segments: string[]; url: URL } {
  const url = new URL(path, "http://local");
  const segments = url.pathname.split("/").filter(Boolean);
  if (segments[0] === "api" && segments[1] === "manage") segments.splice(0, 2);
  return { segments, url };
}

async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  return asRecord(await request.json().catch(() => null));
}

async function formBody(request: Request): Promise<FormData> {
  const form = await request.formData().catch(() => null);
  if (!form) throw new ManageError("请求体格式错误");
  return form;
}

export type ManageOptions = {
  /** 已解析的会话，避免外部路由重复查询 */
  session?: AdminSession;
  /** 是否执行路径级权限校验；仅限已自行鉴权的服务端内部调用关闭 */
  enforcePermissions?: boolean;
  /** 是否写入操作审计；内部调用应关闭，避免重复记录 */
  audit?: boolean;
};

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * 路径 → 权限映射。返回空表示未登记的接口，一律拒绝（fail closed）。
 * 新增分发分支时必须同步登记，否则线上会直接 403。
 */
function permissionRule(segments: string[], verb: string): Permission[] | null {
  const [first, second, , fourth] = segments;
  const write = WRITE_METHODS.has(verb);

  if (first === "admin" && second === "users") {
    if (fourth === "points") return ["users:points"];
    return write ? ["users:manage"] : ["users:view"];
  }
  if (first === "admin" && second === "packages") return ["trade:config"];
  if (first === "admin" && second === "redeem-cards") return ["trade:config"];
  if (first === "admin" && second === "agent-orders") return ["trade:view"];
  if (first === "admin" && second === "agent-commissions") return ["agents:view"];
  if (first === "admin" && (second === "tasks" || second === "task-detail")) return ["tasks:view"];
  if (first === "admin" && second === "runs") {
    if (fourth === "retry") return ["runs:retry"];
    if (fourth === "cancel") return ["runs:cancel"];
    return ["runs:view"];
  }
  if (first === "generation" && second === "records") {
    return write ? ["tasks:manage"] : ["tasks:view"];
  }
  if (first === "generation" && second === "status") return ["tasks:view"];
  if (first === "generation" && second === "sync") return ["tasks:manage"];
  if (first === "admin" && second === "agents") return write ? ["agents:manage"] : ["agents:view"];
  if (first === "admin" && second === "agent-sites") return write ? ["agents:manage"] : ["agents:view"];
  if (first === "admin" && second === "comic-commerce") {
    return write ? ["content:edit"] : ["content:view"];
  }
  if (first === "admin" && second === "system-config") return ["system:manage", "trade:config"];
  if (first === "admin" && second === "storage") return ["system:manage"];
  if (first === "admin" && second === "api-configs") return ["system:manage"];
  return null;
}

function assertManagePermission(session: AdminSession, segments: string[], verb: string): void {
  const allowed = permissionRule(segments, verb);
  if (!allowed) {
    throw new ManageError(`接口未配置权限（${verb} /${segments.join("/")}）`, 403, 403);
  }
  if (!allowed.some((permission) => session.permissions.includes(permission))) {
    throw new ManageError("无权限执行此操作", 403, 403);
  }
}

const SENSITIVE_KEY = /password|secret|token|authorization|api_?key|key_?hash|private/i;
/** 单次审计只保留请求体的有限信息，且密码/密钥一律脱敏。 */
function redactAudit(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[depth]";
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => redactAudit(item, depth + 1));
  if (value && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      result[key] = SENSITIVE_KEY.test(key) ? "[redacted]" : redactAudit(item, depth + 1);
    }
    return result;
  }
  if (typeof value === "string" && value.length > 500) return `${value.slice(0, 500)}…`;
  return value;
}

type AuditContext = {
  action: string;
  targetType: string;
  targetId: string;
  after: unknown;
};

async function buildAuditContext(
  request: Request,
  segments: string[],
  verb: string,
): Promise<AuditContext | null> {
  if (!WRITE_METHODS.has(verb)) return null;
  const action = `${verb} /${segments.join("/")}`;

  const contentType = request.headers.get("content-type") ?? "";
  let after: unknown = null;
  if (contentType.includes("multipart/form-data")) {
    after = { upload: true };
  } else if (contentType.includes("application/json")) {
    const text = await request
      .clone()
      .text()
      .catch(() => "");
    if (!text) {
      after = {};
    } else if (text.length > 4096) {
      after = { truncated: true, size: text.length };
    } else {
      try {
        after = redactAudit(JSON.parse(text));
      } catch {
        after = { unparsable: true };
      }
    }
  }

  return {
    action,
    targetType: segments[0] === "admin" ? (segments[1] ?? "") : (segments[0] ?? ""),
    targetId: segments.slice(1).find((segment) => /^\d+$/.test(segment)) ?? "",
    after,
  };
}

function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
}

/**
 * 后台本地分发器：按路径把请求路由到 manage-core / manage-content 的本地实现。
 * `remoteAdminRequest`、`/api/manage/[...path]` 以及服务端内部任务共用此入口。
 * 对外入口默认“登录 + 路径权限 + 写操作审计”三重校验；
 * 内部调用（已完成自身鉴权）通过 options 关闭重复校验。
 */
export async function handleManageRequest(
  request: Request,
  path: string,
  method = request.method,
  options: ManageOptions = {},
): Promise<unknown> {
  const session = options.session ?? (await getAdminSession(request));
  if (!session) throw new ManageError("请先登录", 401, 401);

  const { segments, url } = normalizePath(path);
  const verb = method.toUpperCase();

  if (options.enforcePermissions !== false) {
    assertManagePermission(session, segments, verb);
  }

  const audit =
    options.audit === false ? null : await buildAuditContext(request, segments, verb);

  const data = await dispatchManageRequest(request, segments, url, verb, session);

  if (audit) {
    await recordAudit({
      adminId: String(session.id),
      action: audit.action,
      targetType: audit.targetType,
      targetId: audit.targetId,
      after: audit.after,
      ip: clientIp(request),
    }).catch(() => undefined);
  }

  return data;
}

async function dispatchManageRequest(
  request: Request,
  segments: string[],
  url: URL,
  verb: string,
  session: AdminSession,
): Promise<unknown> {
  const [first, second, third, fourth] = segments;

  /* ------------------------------- 认证辅助 ------------------------------- */
  if (first === "admin" && second === "users") {
    if (!third) {
      if (verb === "GET") return listUsers(session, url);
      if (verb === "POST") return saveUser(session, await jsonBody(request));
      throw new ManageError("不支持的请求方法", 405, 405);
    }
    const userId = Math.round(num(third, 0));
    if (userId <= 0) throw new ManageError("用户 ID 不合法");
    if (!fourth) {
      if (verb === "GET") return getUser(session, userId);
      if (verb === "PUT" || verb === "POST") return saveUser(session, await jsonBody(request), userId);
      if (verb === "DELETE") return deleteUser(session, userId);
      throw new ManageError("不支持的请求方法", 405, 405);
    }
    if (fourth === "points" && verb === "POST") {
      return adjustPoints(session, userId, await jsonBody(request));
    }
    if (fourth === "point-logs" && verb === "GET") return userPointLogs(session, userId);
    if (fourth === "orders" && verb === "GET") return userOrders(session, userId);
    throw new ManageError("本地未实现该用户接口", 404, 404);
  }

  if (first === "admin" && second === "packages") {
    if (!third) {
      if (verb === "GET") return listAdminPackages();
      if (verb === "POST" || verb === "PUT") return savePackage(session, await jsonBody(request));
      throw new ManageError("不支持的请求方法", 405, 405);
    }
    const packageId = Math.round(num(third, 0));
    if (packageId <= 0) throw new ManageError("套餐 ID 不合法");
    if (verb === "PUT" || verb === "POST") return savePackage(session, await jsonBody(request), packageId);
    if (verb === "DELETE") return deletePackage(packageId);
    throw new ManageError("不支持的请求方法", 405, 405);
  }

  if (first === "admin" && second === "redeem-cards") {
    if (!third) {
      if (verb === "GET") return listRedeemCards(url);
      throw new ManageError("不支持的请求方法", 405, 405);
    }
    if (third === "generate" && verb === "POST") {
      return generateRedeemCards(session, await jsonBody(request));
    }
    const cardId = Math.round(num(third, 0));
    if (cardId <= 0) throw new ManageError("卡密 ID 不合法");
    if (verb === "PUT" || verb === "PATCH") return updateRedeemCard(cardId, await jsonBody(request));
    if (verb === "DELETE") return deleteRedeemCard(cardId);
    throw new ManageError("不支持的请求方法", 405, 405);
  }

  if (first === "admin" && second === "agent-orders" && verb === "GET") {
    return listAgentOrders(session, url);
  }

  if (first === "admin" && second === "agent-commissions" && verb === "GET") {
    if (session.role === "agent") {
      if (session.agent_id <= 0) throw new ManageError("当前代理账号未绑定代理档案", 403, 403);
      url.searchParams.set("agent_id", String(session.agent_id));
    }
    return listCommissions(url);
  }

  if (first === "admin" && second === "tasks" && verb === "GET") {
    return listTasks(session, url);
  }

  if (first === "admin" && second === "task-detail" && third && verb === "GET") {
    return taskDetail(session, Math.round(num(third, 0)));
  }

  if (first === "generation" && second === "records") {
    if (!third) {
      if (verb === "GET") return listGenerations(session, url);
      throw new ManageError("不支持的请求方法", 405, 405);
    }
    const recordId = Math.round(num(third, 0));
    if (recordId <= 0) throw new ManageError("记录 ID 不合法");
    if (verb === "GET") return generationDetail(session, recordId);
    if (verb === "DELETE") return deleteGeneration(session, recordId);
    throw new ManageError("不支持的请求方法", 405, 405);
  }

  if (first === "generation" && second === "status" && verb === "GET") {
    return adminGenerationStatus(
      session,
      url.searchParams.get("type") ?? "",
      url.searchParams.get("task_id") ?? "",
    );
  }

  if (first === "generation" && second === "sync" && verb === "POST") {
    const body = await jsonBody(request);
    return syncGenerations(num(body.limit, 50));
  }

  /* --------------------------------- 代理 -------------------------------- */
  if (first === "admin" && second === "agents") {
    if (session.role === "agent" && verb !== "GET") {
      throw new ManageError("代理账号不能管理代理档案", 403, 403);
    }
    if (!third) {
      if (verb === "GET") return listAgents(url);
      if (verb === "POST") return saveAgent(session, await jsonBody(request));
      throw new ManageError("不支持的请求方法", 405, 405);
    }
    const agentId = Math.round(num(third, 0));
    if (agentId <= 0) throw new ManageError("代理 ID 不合法");
    if (verb === "PUT" || verb === "POST") return saveAgent(session, await jsonBody(request), agentId);
    if (verb === "DELETE") return deleteAgent(agentId);
    throw new ManageError("不支持的请求方法", 405, 405);
  }

  if (first === "admin" && second === "agent-sites") {
    if (session.role === "agent" && verb !== "GET") {
      throw new ManageError("代理账号不能管理贴牌站点", 403, 403);
    }
    if (!third) {
      if (verb === "GET") return listAgentSites(url);
      if (verb === "POST" || verb === "PUT") return saveAgentSite(await jsonBody(request));
      throw new ManageError("不支持的请求方法", 405, 405);
    }
    if (third === "upload" && verb === "POST") {
      return { url: (await uploadSystemAsset(await formBody(request))).url };
    }
    const siteId = Math.round(num(third, 0));
    if (siteId <= 0) throw new ManageError("站点 ID 不合法");
    if (verb === "PUT" || verb === "POST") return saveAgentSite(await jsonBody(request), siteId);
    if (verb === "DELETE") return deleteAgentSite(siteId);
    throw new ManageError("不支持的请求方法", 405, 405);
  }

  /* -------------------------------- 漫剧内容 ------------------------------ */
  if (first === "admin" && second === "comic-commerce") {
    const base = "comic-commerce";
    if (!third) {
      if (verb === "GET") return comicData(base);
      throw new ManageError("不支持的请求方法", 405, 405);
    }
    if (["categories", "projects", "cases"].includes(third)) {
      if (!fourth) {
        if (verb !== "POST") throw new ManageError("不支持的请求方法", 405, 405);
        const body = await jsonBody(request);
        if (third === "categories") return saveComicCategory(base, body);
        if (third === "projects") return saveComicProject(base, body);
        return saveComicCase(base, body);
      }
      if (verb !== "DELETE") throw new ManageError("不支持的请求方法", 405, 405);
      return deleteComicItem(third, Math.round(num(fourth, 0)));
    }
    if (third === "upload" && verb === "POST") {
      return uploadComicMedia(await formBody(request));
    }
    if (third === "export" && verb === "GET") return exportComic(base);
    if (third === "import" && verb === "POST") return importComic(base, await jsonBody(request));
    throw new ManageError("本地未实现该漫剧接口", 404, 404);
  }

  /* ------------------------------- 系统配置 ------------------------------ */
  if (first === "admin" && second === "system-config") {
    if (!third) {
      if (verb === "GET") return systemConfig();
      if (verb === "PUT" || verb === "POST") return saveSystemConfig(await jsonBody(request));
      throw new ManageError("不支持的请求方法", 405, 405);
    }
    if (verb === "POST") return uploadSystemAsset(await formBody(request));
    throw new ManageError("不支持的请求方法", 405, 405);
  }

  /* ------------------------------- 存储运维 ------------------------------ */
  if (first === "admin" && second === "storage") {
    if (third === "status" && verb === "GET") return getStorageStatus();
    if (third === "cleanup" && (verb === "POST" || verb === "GET")) {
      return runStorageCleanup(verb === "GET" ? {} : await jsonBody(request));
    }
    if (third === "migrate" && verb === "POST") {
      return runStorageMigration(await jsonBody(request));
    }
    throw new ManageError("不支持的存储运维接口", 404, 404);
  }

  /* ------------------------------- API 配置 ------------------------------ */
  if (first === "admin" && second === "api-configs") {
    if (!third) {
      if (verb === "GET") return listApiConfigs();
      if (verb === "POST") return saveApiConfig(await jsonBody(request));
      throw new ManageError("不支持的请求方法", 405, 405);
    }
    const id = Math.round(num(third, 0));
    if (third === "vendor-key") {
      if (verb !== "POST") throw new ManageError("不支持的请求方法", 405, 405);
      return updateVendorApiKey(await jsonBody(request));
    }
    if (third === "vendor-urls") {
      if (verb === "GET") return listVendorOpenUrls();
      if (verb === "POST" || verb === "PUT") {
        return updateVendorOpenUrl(await jsonBody(request));
      }
      throw new ManageError("不支持的请求方法", 405, 405);
    }
    if (id <= 0) throw new ManageError("配置 ID 不合法");
    const fourth = segments[3];
    if (fourth === "test") {
      if (verb !== "POST") throw new ManageError("不支持的请求方法", 405, 405);
      return testApiConfigConnection(id);
    }
    if (fourth === "priority") {
      if (verb !== "PATCH" && verb !== "PUT" && verb !== "POST") {
        throw new ManageError("不支持的请求方法", 405, 405);
      }
      const body = await jsonBody(request);
      return updateApiConfigPriority(id, body.priority);
    }
    if (fourth) throw new ManageError("不支持的管理接口", 404, 404);
    if (verb === "PUT" || verb === "POST") return saveApiConfig(await jsonBody(request), id);
    if (verb === "DELETE") return deleteApiConfig(id);
    throw new ManageError("不支持的请求方法", 405, 405);
  }

  throw new ManageError(`本地未实现该后台接口（${verb} ${url.pathname}）`, 404, 404);
}
