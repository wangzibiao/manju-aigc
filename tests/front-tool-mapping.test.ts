import { describe, expect, it } from "vitest";

import {
  FRONT_TOOL_CATALOG,
  FRONT_TOOL_DEFAULT_MAPPING,
  generationToolFor,
  listFrontToolMappingOptions,
  loadFrontBillingPoints,
  mergeFrontToolAliases,
  resolveFrontToolMethodKey,
  resolveReverseBilling,
  resolveToolBilling,
} from "@/server/billing-points";

describe("前台工具显式映射", () => {
  it("每个前台工具都有显式默认映射，覆盖映射与不映射语义一致", () => {
    expect(FRONT_TOOL_CATALOG.every((meta) => Boolean(FRONT_TOOL_DEFAULT_MAPPING[meta.tool]))).toBe(
      true,
    );
    expect(resolveFrontToolMethodKey("image_swap", FRONT_TOOL_DEFAULT_MAPPING)).toBe("image_generate");
    expect(resolveFrontToolMethodKey("image_generate", FRONT_TOOL_DEFAULT_MAPPING)).toBe(
      "image_generate",
    );
    expect(resolveFrontToolMethodKey("script", FRONT_TOOL_DEFAULT_MAPPING)).toBe("copy_generate");
    expect(
      resolveFrontToolMethodKey("talking_video_reverse", {
        ...FRONT_TOOL_DEFAULT_MAPPING,
        talking_video_reverse: "vision_analyze",
      }),
    ).toBe("vision_analyze");

    expect(generationToolFor("image", "image_swap")).toBe("image_swap");
    expect(generationToolFor("image", "ecom_plan")).toBe("image_generate");
    expect(generationToolFor("video", "viral_replica")).toBe("viral_replica");

    const unmapped = mergeFrontToolAliases({ rewrite: null });
    expect(unmapped.rewrite).toBeUndefined();
    expect(resolveFrontToolMethodKey("rewrite", unmapped)).toBe("rewrite");
  });

  it("后台映射列表展示全部前台工具（含直接同名计费项）及显式默认/当前映射", async () => {
    const mappings = await listFrontToolMappingOptions();
    const byKey = new Map(mappings.map((item) => [item.key, item]));
    for (const meta of FRONT_TOOL_CATALOG) {
      const item = byKey.get(meta.tool);
      expect(item, `缺少 ${meta.tool} 的映射项`).toBeTruthy();
      expect(item?.defaultMethodKey).toBe(meta.defaultMethodKey);
      expect(item?.targetMethodKey).toBeTruthy();
      expect(item?.customized).toBe(item?.targetMethodKey !== item?.defaultMethodKey);
    }
    expect(byKey.get("image_generate")?.defaultMethodKey).toBe("image_generate");
    expect(byKey.get("ecom_plan")?.defaultMethodKey).toBe("copy_generate");
  }, 60_000);

  it("展示点数与反推/工具实际扣点共用同一显式映射结果", async () => {
    const costs = await loadFrontBillingPoints();
    const script = await resolveReverseBilling("script");
    const talking = await resolveReverseBilling("talking_video_reverse");
    const ecomPlan = await resolveToolBilling("ecom_plan");

    expect(script?.points).toBeGreaterThan(0);
    expect(costs.script).toBe(script?.points);
    expect(script?.tool).toBe(script?.scene);
    expect(talking?.points).toBeGreaterThan(0);
    expect(costs.talking_video_reverse).toBe(talking?.points);
    expect(ecomPlan?.points).toBeGreaterThan(0);
    expect(costs.ecom_plan).toBe(ecomPlan?.points);
    expect(ecomPlan?.tool).toBe("copy_generate");
  }, 60_000);
});
