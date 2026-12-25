import type { PaymentOrder } from "@/lib/api";

export type PendingOrder = {
  order_no: string;
  package_name: string;
  points: number;
  amount_yuan: string;
  channel_label: string;
  create_time: number;
};

const MAX_PENDING = 10;

function storageKey(userId: number): string {
  return `manju:pending-orders:${userId}`;
}

function isPendingOrder(value: unknown): value is PendingOrder {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return typeof item.order_no === "string" && typeof item.points === "number";
}

export function readPendingOrders(userId: number): PendingOrder[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isPendingOrder);
  } catch {
    return [];
  }
}

function writePendingOrders(userId: number, orders: PendingOrder[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(orders.slice(0, MAX_PENDING)));
  } catch {
    // 本地记录失败不影响支付主流程
  }
}

export function upsertPendingOrder(userId: number, order: PaymentOrder): void {
  if (order.status === "paid") return;
  const next: PendingOrder = {
    order_no: order.order_no,
    package_name: order.package_name,
    points: order.points,
    amount_yuan: order.amount_yuan,
    channel_label: order.channel_label,
    create_time: order.create_time,
  };
  const rest = readPendingOrders(userId).filter((item) => item.order_no !== order.order_no);
  writePendingOrders(userId, [next, ...rest]);
}

export function removePendingOrder(userId: number, orderNo: string): void {
  const rest = readPendingOrders(userId).filter((item) => item.order_no !== orderNo);
  writePendingOrders(userId, rest);
}
