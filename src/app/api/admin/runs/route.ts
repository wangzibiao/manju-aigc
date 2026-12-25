import { listAdminRuns } from "@/server/admin-runs";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

function positiveInt(value: string | null): number | undefined {
  const parsed = Number(value ?? "");
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function parseDate(value: string | null, endOfDay = false): Date | undefined {
  if (!value) return undefined;
  const text = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? `${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`
    : value;
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "runs:view");
  if (session instanceof Response) return session;

  const url = new URL(request.url);
  const params = url.searchParams;
  try {
    const data = await listAdminRuns({
      status: params.get("status") ?? undefined,
      userId: positiveInt(params.get("userId")),
      scenarioId: positiveInt(params.get("scenarioId")),
      from: parseDate(params.get("from")),
      to: parseDate(params.get("to"), true),
      anomalyOnly: params.get("anomalyOnly") === "1",
      page: positiveInt(params.get("page")),
      pageSize: positiveInt(params.get("pageSize")),
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 500;
    return Response.json(
      { code: status, message: error instanceof Error ? error.message : "读取运行列表失败" },
      { status },
    );
  }
}
