import { getSessionUser, unauthorized } from "@/server/auth";
import { listWorkflowTemplates } from "@/server/image-projects";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();
  const data = await listWorkflowTemplates(session.id);
  return Response.json({ code: 0, message: "ok", data });
}
