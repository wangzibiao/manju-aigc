import { AsyncLocalStorage } from "node:async_hooks";

import type { SceneUsage } from "@/server/ai-ledger";
import { emptyBillingUsage, type BillingUsageSummary } from "@/server/billing-dynamic";

/** 收集一次业务请求/步骤内所有成功 AI 调用的实际 Token 用量，用于结算缓存命中差额。 */
export class BillingUsageTracker {
  private inputTokens = 0;
  private outputTokens = 0;
  private cacheHitTokens = 0;
  private cacheMissTokens = 0;
  private calls = 0;

  addUsage(usage: Partial<SceneUsage>): void {
    this.calls += 1;
    this.inputTokens += nonNegative(usage.inputTokens);
    this.outputTokens += nonNegative(usage.outputTokens);
    this.cacheHitTokens += nonNegative(usage.cacheHitTokens);
    this.cacheMissTokens += nonNegative(usage.cacheMissTokens);
  }

  get hasCalls(): boolean {
    return this.calls > 0;
  }

  summary(): BillingUsageSummary {
    if (!this.calls) return emptyBillingUsage();
    return {
      inputTokens: this.inputTokens,
      outputTokens: this.outputTokens,
      cacheHitTokens: this.cacheHitTokens,
      cacheMissTokens: this.cacheMissTokens,
      calls: this.calls,
    };
  }
}

function nonNegative(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

const usageStorage = new AsyncLocalStorage<BillingUsageTracker>();

export function createBillingUsageTracker(): BillingUsageTracker {
  return new BillingUsageTracker();
}

export function runWithBillingUsage<T>(tracker: BillingUsageTracker, fn: () => Promise<T>): Promise<T> {
  return usageStorage.run(tracker, fn);
}

/** optionalScene 成功调用后登记 usage；未包裹 tracker 时静默跳过。 */
export function recordBillingUsage(usage: SceneUsage): void {
  usageStorage.getStore()?.addUsage(usage);
}
