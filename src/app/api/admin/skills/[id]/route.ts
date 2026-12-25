import { requirePermission } from "@/server/rbac";
import {
  createSkillDraft,
  deleteSkill,
  getSkill,
  listSkillVersions,
  offlineSkill,
  onlineSkill,
  publishSkillVersion,
  rollbackSkillVersion,
  updateSkillDraft,
  updateSkillMeta,
  type SkillVersionContent,
} from "@/server/skills/versioning";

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
    const skill = await getSkill(id);
    if (!skill) {
      return Response.json({ code: 404, message: "Skill 不存在" }, { status: 404 });
    }
    const versions = await listSkillVersions(skill.id);
    return ok({ skill, versions });
  } catch (error) {
    return fail(error, "读取 Skill 失败");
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
      return ok(await publishSkillVersion(id, body.version, adminId));
    }
    if (action === "rollback") {
      return ok(await rollbackSkillVersion(id, body.version, adminId));
    }
    if (action === "new_draft") {
      return ok(await createSkillDraft(id, { createdBy: adminId }));
    }
    if (action === "update_meta") {
      return ok(
        await updateSkillMeta(
          id,
          {
            name: body.name,
            category: body.category,
            description: body.description,
          },
          adminId,
        ),
      );
    }
    if (action === "offline") {
      return ok(await offlineSkill(id, adminId));
    }
    if (action === "online") {
      return ok(await onlineSkill(id, adminId));
    }
    if (action === "delete") {
      return ok(await deleteSkill(id, adminId));
    }
    if (action === "update_draft") {
      if (body.versionId === undefined) return fail(new Error("缺少版本 ID"), "缺少版本 ID");
      return ok(
        await updateSkillDraft(
          body.versionId,
          (body.content ?? {}) as SkillVersionContent,
          adminId,
        ),
      );
    }
    return fail(new Error("不支持的操作"), "不支持的操作");
  } catch (error) {
    return fail(error, "Skill 操作失败");
  }
}
