export const ADMIN_ROLES = [
  "super_admin",
  "operator",
  "editor",
  "support",
  "finance",
  "agent",
] as const;

export type AdminRole = (typeof ADMIN_ROLES)[number];

export const ROLE_LABELS: Record<AdminRole, string> = {
  super_admin: "超级管理员",
  operator: "运营",
  editor: "内容编辑",
  support: "客服",
  finance: "财务",
  agent: "代理",
};

export const PERMISSIONS = [
  "content:view",
  "content:edit",
  "review:view",
  "review:manage",
  "tasks:view",
  "tasks:manage",
  "runs:view",
  "runs:retry",
  "runs:cancel",
  "users:view",
  "users:manage",
  "users:points",
  "agents:view",
  "agents:manage",
  "agents:settle",
  "trade:view",
  "trade:manage",
  "trade:config",
  "system:manage",
  "openapi:manage",
  "admins:manage",
  "tickets:view",
  "tickets:manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/** 与 product-plan.md 第 7 节权限矩阵一致 */
export const ROLE_PERMISSIONS: Record<AdminRole, readonly Permission[]> = {
  super_admin: PERMISSIONS,
  operator: [
    "content:view",
    "content:edit",
    "review:view",
    "review:manage",
    "tasks:view",
    "tasks:manage",
    "runs:view",
    "runs:retry",
    "runs:cancel",
    "users:view",
    "agents:view",
    "trade:view",
    "tickets:view",
  ],
  editor: [
    "content:view",
    "content:edit",
    "review:view",
    "tasks:view",
    "runs:view",
  ],
  support: [
    "content:view",
    "tasks:view",
    "runs:view",
    "runs:retry",
    "users:view",
    "users:points",
    "trade:view",
    "tickets:view",
    "tickets:manage",
  ],
  finance: [
    "tasks:view",
    "runs:view",
    "agents:view",
    "agents:settle",
    "trade:view",
    "trade:manage",
    "trade:config",
  ],
  agent: [
    "tasks:view",
    "users:view",
    "users:points",
    "agents:view",
    "trade:view",
  ],
};

const ROLE_SET = new Set<string>(ADMIN_ROLES);

export function isAdminRole(value: unknown): value is AdminRole {
  return typeof value === "string" && ROLE_SET.has(value);
}

export function normalizeAdminRole(value: unknown): AdminRole {
  return isAdminRole(value) ? value : "agent";
}

export function permissionsForRole(role: AdminRole): Permission[] {
  return [...ROLE_PERMISSIONS[role]];
}

export function hasPermission(
  permissions: readonly string[] | null | undefined,
  permission: Permission,
): boolean {
  return Array.isArray(permissions) && permissions.includes(permission);
}
