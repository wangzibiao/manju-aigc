import { describe, expect, it } from "vitest";

import { renderTemplate } from "@/server/skills/template";
import { visualPlannerSkillContent } from "@/server/scenarios/ecom";

describe("电商视觉规划 Skill", () => {
  it("把商品与平台输入渲染进本次规划提示词", () => {
    const skill = visualPlannerSkillContent();
    const schema = skill.inputSchema as { properties: Record<string, unknown> };
    const inputs = {
      operation: "抖音小店主图规划",
      productName: "轻便保温杯",
      audience: "通勤人群",
      sellingPoints: "316 不锈钢，容量 500ml",
      styleNote: "自然光、清爽留白",
      requirement: "不出现未确认的保温时长",
      visionSummary: "银色杯身，单手开盖",
      imageCount: "2",
      outputContract: "输出 5 张卡片及自包含生图提示词",
    };
    const prompt = renderTemplate(String(skill.userPromptTemplate ?? ""), {
      inputs,
      declaredInputs: new Set(Object.keys(schema.properties)),
    });

    expect(skill.capabilityBindings).toEqual({ copy: { scene: "copy_generate" } });
    expect(prompt).toContain("抖音小店主图规划");
    expect(prompt).toContain("轻便保温杯");
    expect(prompt).toContain("不出现未确认的保温时长");
    expect(prompt).toContain("输出 5 张卡片及自包含生图提示词");
    expect(prompt).not.toContain("{{");
  });

  it("输出约束要求规划模型提供逐图卡片", () => {
    const skill = visualPlannerSkillContent();
    const schema = skill.outputSchema as { required: string[] };

    expect(schema.required).toContain("cards");
    expect(String(skill.systemPrompt ?? "")).toContain("不得编造");
    expect(String(skill.systemPrompt ?? "")).toContain("只输出 JSON");
  });
});
