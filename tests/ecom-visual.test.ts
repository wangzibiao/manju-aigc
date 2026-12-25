import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  aspectForRole,
  ecommercePlatformById,
  ecommercePlatformGroups,
  rolesForScope,
} from "@/lib/ecommerce-visual";

const state = vi.hoisted(() => ({
  mode: "fallback" as "fallback" | "skill",
  data: null as unknown,
}));

vi.mock("@/server/ai", () => ({
  optionalScene: vi.fn(
    async (scene: string, run: (config: Record<string, unknown>) => Promise<unknown>) => {
      if (scene !== "copy_generate" || state.mode === "fallback") return null;
      return run({});
    },
  ),
  generateReverseCopy: vi.fn(async () => ({ raw: "{}", data: state.data })),
  analyzeImageWithVision: vi.fn(),
}));

const { buildEcomPlan } = await import("@/server/ecom-visual");

const baseInput = {
  platform: "taobao" as const,
  scope: "main" as const,
  limit: 0,
  productName: "316 不锈钢保温杯",
  audience: "通勤白领",
  sellingPoints: "24 小时保温\n316 不锈钢内胆",
  styleNote: "奶油风、留白排版",
  requirement: "主图干净有质感",
  textMode: "blank" as const,
  imageUrls: [] as string[],
};

beforeEach(() => {
  state.mode = "fallback";
  state.data = null;
});

describe("电商平台注册表", () => {
  it("覆盖国内 8 个平台与跨境 6 个平台", () => {
    const groups = ecommercePlatformGroups();
    expect(groups).toHaveLength(2);
    expect(groups[0].platforms).toHaveLength(8);
    expect(groups[1].platforms).toHaveLength(6);
    expect(groups.flatMap((group) => group.platforms)).toHaveLength(14);
  });

  it("主图与详情页各有 5 个角色，比例按角色归属", () => {
    const taobao = ecommercePlatformById("taobao");
    expect(rolesForScope(taobao, "main")).toHaveLength(5);
    expect(rolesForScope(taobao, "detail")).toHaveLength(5);
    expect(rolesForScope(taobao, "both")).toHaveLength(10);
    expect(aspectForRole(taobao, taobao.mainRoles[0])).toBe("1:1");
    expect(aspectForRole(taobao, taobao.detailRoles[0])).toBe("3:4");
  });
});

describe("方案生成兜底", () => {
  it("无文案模型时用本地模板生成完整卡片", async () => {
    const { plan, referenceUrls } = await buildEcomPlan(1, { ...baseInput, scope: "both" });

    expect(referenceUrls).toEqual([]);
    expect(plan.mode).toBe("fallback");
    expect(plan.notice).toContain("内置电商模板");
    expect(plan.items).toHaveLength(10);
    expect(plan.items[0].role).toBe("KV1");
    expect(plan.items[5].role).toBe("M1");
    expect(plan.items[0].prompt).toContain("316 不锈钢保温杯");
    expect(plan.items[0].prompt).toContain("画面内不要出现任何文字");
    expect(plan.items[0].negativePrompt).toContain("水印");
    expect(plan.items[0].negativePrompt).toContain("画面文字");
    expect(plan.namingSource).toBe("user");
  });
});

describe("Skill 方案规范化", () => {
  it("截断超长标题、补全缺失卡片、合并负向词", async () => {
    state.mode = "skill";
    state.data = {
      product_name: "智能保温杯",
      driving_force: "以痛点解决为主",
      style_lock: { composition: "商品居中，顶部留白", negative_constraints: "不要文字" },
      assumptions: ["未提供检测报告"],
      blocked: ["不写价格与销量"],
      cards: [
        {
          role: "KV1",
          title: "商品识别",
          headline: "这是一个明显超过十二个汉字的超长主标题",
          support: ["副文案一", "副文案二", "副文案三"],
          image_prompt:
            "Studio shot of a stainless steel tumbler on a warm beige background, soft morning light, clean composition, accurate product details",
          negative_prompt: "logo, extra cup",
        },
        {
          role: "KV2",
          title: "核心利益",
          headline: "热饮陪你一整天",
          image_prompt:
            "Close-up of a travel mug on a commuter desk, gentle steam, warm daylight, realistic reflections",
        },
      ],
    };

    const { plan } = await buildEcomPlan(1, baseInput);

    expect(plan.mode).toBe("skill");
    expect(plan.productName).toBe("316 不锈钢保温杯");
    expect(plan.items).toHaveLength(5);
    expect(Array.from(plan.items[0].copy.headline).length).toBeLessThanOrEqual(12);
    expect(plan.items[0].copy.subs).toHaveLength(2);
    expect(plan.items[0].prompt).toContain("商品居中，顶部留白");
    expect(plan.items[0].negativePrompt).toContain("logo");
    expect(plan.items[0].negativePrompt).toContain("水印");
    expect(plan.items[0].warnings).toEqual([]);
    expect(plan.items[1].warnings.join("")).not.toContain("本地模板补全");
    expect(plan.items[2].warnings.join("")).toContain("本地模板");
    expect(plan.items[4].warnings.join("")).toContain("模型仅返回 2 张卡片");
    expect(plan.blocked).toEqual(["不写价格与销量"]);
  });
});
