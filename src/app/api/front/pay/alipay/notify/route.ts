import { handleAlipayNotify } from "@/server/payments";

export const dynamic = "force-dynamic";

/** 支付宝异步通知：必须返回纯文本 success，否则支付宝会持续重试。 */
export async function POST(request: Request) {
  const raw = await request.text().catch(() => "");
  const form = new URLSearchParams(raw);

  try {
    const result = await handleAlipayNotify(form);
    return new Response(result.ok ? "success" : "failure", {
      status: 200,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  } catch {
    return new Response("failure", {
      status: 200,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
}
