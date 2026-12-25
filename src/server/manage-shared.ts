export class ManageError extends Error {
  code: number;
  status: number;

  constructor(message: string, code = 400, status = 400) {
    super(message);
    this.name = "ManageError";
    this.code = code;
    this.status = status;
  }
}

export function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

export function str(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return fallback;
}

export function num(value: unknown, fallback = 0): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function bool(value: unknown, fallback = false): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") return ["1", "true", "yes", "on"].includes(value.toLowerCase());
  return fallback;
}

export function paging(url: URL, defaultLimit = 20, maxLimit = 100): { page: number; limit: number; offset: number } {
  const page = Math.max(1, num(url.searchParams.get("page"), 1));
  const limit = Math.min(maxLimit, Math.max(1, num(url.searchParams.get("limit"), defaultLimit)));
  return { page, limit, offset: (page - 1) * limit };
}

export function paged<T>(list: T[], total: number, page: number, limit: number) {
  return { list, total, page, limit, total_pages: Math.max(1, Math.ceil(total / limit)) };
}

export function seconds(value: Date | null | undefined): number {
  if (!value) return 0;
  return Math.floor(value.getTime() / 1000);
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  return asRecord(await request.json().catch(() => null));
}

export async function readForm(request: Request): Promise<FormData> {
  const form = await request.formData().catch(() => null);
  if (!form) throw new ManageError("请求体格式错误");
  return form;
}

export function likePattern(value: string): string {
  return `%${value.trim().replace(/[%_]/g, (char) => `\\${char}`)}%`;
}
