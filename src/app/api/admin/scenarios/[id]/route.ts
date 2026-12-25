import { requirePermission } from "@/server/rbac";
import {
  createScenarioDraft,
  deleteScenario,
  getScenarioById,
  listScenarioVersions,
  offlineScenario,
  onlineScenario,
  publishScenarioVersion,
  rollbackScenarioVersion,
  updateScenarioDraft,
  updateScenarioMeta,
  type ScenarioVersionPatch,
} from "@/server/scenarios/store";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

function ok<T>(data: T): Response {
  return Response.json({ code: 0, message: "ok", data });
}

function fail(error: unknown, fallback: string): Response {
  const status = (error as { status?: number }).status ?? 400;
  return Response.json(
    { code: status, message: error instanceof Error ? error.message : fallback },
    { status },
  );
}

export async function GET(request: Request, { params }: Params) {
  const session = await requirePermission(request, "content:view");
  if (session instanceof Response) return session;

  const { id } = await params;
  try {
    const scenario = await getScenarioById(id);
    if (!scenario) {
      return Response.json({ code: 404, message: "场景不存在" }, { status: 404 });
    }
    const versions = await listScenarioVersions(scenario.id);
    return ok({ scenario, versions });
  } catch (error) {
    return fail(error, "读取场景失败");
  }
}

export async function POST(request: Request, { params }: Params) {
  const session = await requirePermission(request, "content:edit");
  if (session instanceof Response) return session;

  const { id } = await params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail(new Error("请求体格式错误"), "请求体格式错误");

  const adminId = String(session.id);
  const action = String(body.action ?? "");

  try {
    if (action === "publish") {
      return ok(await publishScenarioVersion(id, body.version, adminId));
    }
    if (action === "rollback") {
      return ok(await rollbackScenarioVersion(id, body.version, adminId));
    }
    if (action === "new_draft") {
      return ok(await createScenarioDraft(id, adminId));
    }
    if (action === "update_meta") {
      return ok(
        await updateScenarioMeta(
          id,
          {
            title: body.title,
            subtitle: body.subtitle,
            category: body.category,
            memberLevelMin: body.memberLevelMin,
            sort: body.sort,
            legacyPaths: body.legacyPaths,
          },
          adminId,
        ),
      );
    }
    if (action === "offline") {
      return ok(await offlineScenario(id, adminId));
    }
    if (action === "online") {
      return ok(await onlineScenario(id, adminId));
    }
    if (action === "delete") {
      return ok(await deleteScenario(id, adminId));
    }
    if (action === "update_draft") {
      if (body.versionId === undefined) return fail(new Error("缺少版本 ID"), "缺少版本 ID");
      return ok(
        await updateScenarioDraft(body.versionId, (body.content ?? {}) as ScenarioVersionPatch, adminId),
      );
    }
    return fail(new Error("不支持的操作"), "不支持的操作");
  } catch (error) {
    return fail(error, "场景操作失败");
  }
}
