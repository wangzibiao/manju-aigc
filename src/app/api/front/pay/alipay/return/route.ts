import { getAlipayRuntime } from "@/server/payment-config";

export const dynamic = "force-dynamic";

/** 支付宝同步跳回页面：只负责把用户送回订单列表，到账以查单/异步通知为准。 */
export async function GET(request: Request) {
  let target = "/account/orders";
  try {
    const alipay = await getAlipayRuntime();
    if (alipay?.returnUrl) target = alipay.returnUrl;
  } catch {
    // 配置不可读时回到默认订单页
  }
  // 防止 returnUrl 被填成本路由自身造成重定向死循环
  if (target.includes("/api/front/pay/alipay/return")) target = "/account/orders";
  return Response.redirect(new URL(target, request.url), 302);
}
