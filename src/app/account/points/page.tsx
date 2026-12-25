"use client";

import { useState } from "react";

import {
  AccountHeading,
  AccountPanel,
  PointLogList,
  useAccountLoad,
} from "@/components/sites/account/AccountUI";
import { PurchaseDialog } from "@/components/sites/manju/PurchaseDialog";
import { Button } from "@/components/ui/button";
import { formatPoints, pointLogs } from "@/lib/api";
import { cn } from "@/lib/utils";

type PointType = "consume" | "refund" | "recharge";

const TYPES: { key: PointType; label: string }[] = [
  { key: "consume", label: "消费" },
  { key: "refund", label: "退款" },
  { key: "recharge", label: "充值" },
];

export default function AccountPointsPage() {
  const [type, setType] = useState<PointType>("consume");
  const [page, setPage] = useState(1);
  const [purchaseOpen, setPurchaseOpen] = useState(false);
  const { data, loading, error, reload } = useAccountLoad(
    () => pointLogs(type, page, 20),
    [type, page],
  );

  const logs = data?.list ?? [];
  const totalPages = Math.max(1, data?.total_pages ?? 1);

  return (
    <div>
      <AccountHeading
        title="点数流水"
        description="按类型查看点数消费、退款与充值记录。"
        action={
          <Button variant="brand" size="md" onClick={() => setPurchaseOpen(true)}>
            充值点数
          </Button>
        }
      />

      <AccountPanel
        title="流水明细"
        description={data ? `共 ${formatPoints(data.total)} 条记录` : "加载中…"}
        action={
          <div className="flex flex-wrap gap-1 rounded-full bg-surface-muted p-1">
            {TYPES.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  if (item.key === type) return;
                  setType(item.key);
                  setPage(1);
                }}
                aria-pressed={item.key === type}
                className={cn(
                  "rounded-full px-3.5 py-1.5 text-[12px] transition",
                  item.key === type
                    ? "bg-surface font-medium text-brand-strong shadow-card"
                    : "text-ink-muted hover:text-ink-strong",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
        }
        bodyClassName="pt-2"
      >
        <PointLogList logs={logs} loading={loading} error={error} onRetry={reload} />

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4 text-[12px] text-ink-muted">
          <span>
            第 {data?.page ?? page} / {totalPages} 页
          </span>
          <div className="flex gap-2">
            <Button variant="soft" size="sm" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>
              上一页
            </Button>
            <Button
              variant="soft"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((value) => value + 1)}
            >
              下一页
            </Button>
          </div>
        </div>
      </AccountPanel>

      <PurchaseDialog open={purchaseOpen} onClose={() => setPurchaseOpen(false)} />
    </div>
  );
}
