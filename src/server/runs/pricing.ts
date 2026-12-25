import { and, eq } from "drizzle-orm";

import {
  cloneBillingDynamicRules,
  defaultBillingDynamicRules,
  normalizeBillingDynamicRules,
  type BillingDynamicRules,
} from "@/server/billing-dynamic";
import {
  loadEnabledBillingRows,
  loadFrontToolMethodAliases,
  resolveFrontToolMethodKey,
  resolveToolBillingRow,
} from "@/server/billing-points";
import { apiMethods, db } from "@/server/db";
import { PlatformError } from "@/server/platform-error";
import type { SkillVersionRow } from "@/server/skills/versioning";

export type SkillPriceQuote = {
  billingKey: string;
  model: string;
  memberLevel: string;
  points: number;
  costCents: number;
  configured: boolean;
  /** 计费矩阵动态倍率快照，Step 预扣与成功结算都按此规则执行。 */
  dynamicRules: BillingDynamicRules;
};

type JsonObject = Record<string, unknown>;

function asObject(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

const CAPABILITY_BILLING_KEYS: Record<string, string> = {
  "text.generate": "copy_generate",
  "vision.analyze": "vision_analyze",
  "asr.transcribe": "asr_transcribe",
  "link.parse": "link_parse",
  "image.generate": "image_generate",
  "video.generate": "video_generate",
};

function deriveSkillBillingTool(version: SkillVersionRow): string {
  const bindings = asObject(version.capabilityBindings);
  for (const raw of Object.values(bindings)) {
    const binding = asObject(raw);
    const scene = String(binding.scene ?? "").trim();
    if (scene) return scene;
    const capability = String(binding.capability ?? "").trim();
    if (CAPABILITY_BILLING_KEYS[capability]) return CAPABILITY_BILLING_KEYS[capability]!;
  }
  if (version.processorKey.trim() === "audio_transcribe") return "asr_transcribe";
  return "";
}

/**
 * S4 先按 billing_key + 会员档解析单一价格；未配 billing_key 的技能按能力绑定
 * 回落到前台工具同一套接口方法定价，S6 再把实际 provider/model 与 Step 预扣、退款接到同一本账。
 */
export async function quoteSkillPrice(
  version: SkillVersionRow,
  memberLevel = "all",
): Promise<SkillPriceQuote> {
  const policy = asObject(version.pricingPolicy);
  const billingKey = version.billingKey.trim();
  const level = memberLevel.trim().toLowerCase() || "all";
  const preferredModel = String(policy.model ?? "").trim();

  if (!billingKey) {
    const explicit = Number(policy.points ?? 0);
    if (Number.isFinite(explicit) && explicit > 0) {
      return {
        billingKey: "",
        model: preferredModel,
        memberLevel: level,
        points: Math.round(explicit),
        costCents: 0,
        configured: false,
        dynamicRules: defaultBillingDynamicRules(),
      };
    }
    const derivedTool = deriveSkillBillingTool(version);
    if (derivedTool) {
      const [rows, aliases] = await Promise.all([
        loadEnabledBillingRows(),
        loadFrontToolMethodAliases(),
      ]);
      const resolved = resolveToolBillingRow(rows, derivedTool, aliases);
      if (resolved.points > 0) {
        return {
          billingKey: resolved.methodKey,
          model: preferredModel || resolved.methodName,
          memberLevel: level,
          points: resolved.points,
          costCents: 0,
          configured: resolved.source === "method",
          dynamicRules: cloneBillingDynamicRules(resolved.dynamicRules),
        };
      }
    }
    if (Number.isFinite(explicit) && explicit >= 0) {
      return {
        billingKey: "",
        model: preferredModel,
        memberLevel: level,
        points: Math.round(explicit),
        costCents: 0,
        configured: false,
        dynamicRules: defaultBillingDynamicRules(),
      };
    }
    throw new PlatformError("BILLING_NOT_CONFIGURED", "Skill 未配置 billing_key");
  }

  const aliases = await loadFrontToolMethodAliases();
  const lookupKey = resolveFrontToolMethodKey(billingKey, aliases) || billingKey.toLowerCase();
  const [row] = await db
    .select()
    .from(apiMethods)
    .where(and(eq(apiMethods.key, lookupKey), eq(apiMethods.status, 1)))
    .limit(1);
  if (!row) {
    throw new PlatformError(
      "BILLING_NOT_CONFIGURED",
      `接口方法未配置 ${billingKey} 的价格`,
    );
  }

  return {
    billingKey,
    model: preferredModel || row.provider || "",
    memberLevel: level,
    points: Math.max(0, Math.round(row.point)),
    costCents: 0,
    configured: true,
    dynamicRules: cloneBillingDynamicRules(normalizeBillingDynamicRules(row.dynamicRules)),
  };
}
