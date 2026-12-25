import { queueSnapshot } from "@/server/tasks/queue-health";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

export async function GET() {
  const checkedAt = new Date().toISOString();
  try {
    const queue = await queueSnapshot();
    return Response.json(
      {
        ok: true,
        checkedAt,
        version: process.env.APP_VERSION || "1.0.0",
        queue,
      },
      { headers: NO_STORE },
    );
  } catch (cause) {
    console.error("[health] 队列快照失败：", cause);
    return Response.json(
      { ok: false, checkedAt, version: process.env.APP_VERSION || "1.0.0" },
      { status: 503, headers: NO_STORE },
    );
  }
}
