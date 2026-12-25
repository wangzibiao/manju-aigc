import { requirePermission } from "@/server/rbac";
import {
  createDictionaryDraft,
  deleteDictionary,
  getDictionaryById,
  listDictionaryVersions,
  offlineDictionary,
  onlineDictionary,
  publishDictionaryVersion,
  rollbackDictionaryVersion,
  updateDictionaryDraft,
  updateDictionaryMeta,
} from "@/server/dictionaries/store";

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
    const dictionary = await getDictionaryById(id);
    if (!dictionary) {
      return Response.json({ code: 404, message: "字典不存在" }, { status: 404 });
    }
    const versions = await listDictionaryVersions(dictionary.id);
    return ok({ dictionary, versions });
  } catch (error) {
    return fail(error, "读取字典失败");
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
      return ok(await publishDictionaryVersion(id, body.version, adminId));
    }
    if (action === "rollback") {
      return ok(await rollbackDictionaryVersion(id, body.version, adminId));
    }
    if (action === "new_draft") {
      return ok(
        await createDictionaryDraft(id, {
          createdBy: adminId,
          baseVersion: body.baseVersion === undefined ? undefined : Number(body.baseVersion),
        }),
      );
    }
    if (action === "update_meta") {
      return ok(
        await updateDictionaryMeta(
          id,
          {
            label: body.label,
            description: body.description,
            sort: body.sort,
          },
          adminId,
        ),
      );
    }
    if (action === "offline") {
      return ok(await offlineDictionary(id, adminId));
    }
    if (action === "online") {
      return ok(await onlineDictionary(id, adminId));
    }
    if (action === "delete") {
      return ok(await deleteDictionary(id, adminId));
    }
    if (action === "update_draft") {
      if (body.versionId === undefined) return fail(new Error("缺少版本 ID"), "缺少版本 ID");
      return ok(
        await updateDictionaryDraft(body.versionId, {
          payload: body.payload,
          schemaVersion: body.schemaVersion,
        }),
      );
    }
    return fail(new Error("不支持的操作"), "不支持的操作");
  } catch (error) {
    return fail(error, "字典操作失败");
  }
}
