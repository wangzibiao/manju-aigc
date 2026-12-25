import { describe, expect, it } from "vitest";

import type { EcomPlan } from "@/lib/ecommerce-visual";
import {
  GRAPHIC_CARD_SPEC,
  GRAPHIC_KIND_LABELS,
  buildGraphicPages,
  fallbackGraphicArticle,
  graphicArticleMarkdown,
  graphicPagePromptFor,
  isGraphicImagePage,
  normalizeGraphicArticle,
  normalizeGraphicPlatform,
  type GraphicProductInput,
} from "@/lib/product-graphic-pack";

function fakePlan(): EcomPlan {
  return {
    platform: "xiaohongshu",
    platformLabel: "小红书",
    scope: "main",
    mode: "fallback",
    notice: "",
    productName: "冰丝防晒开衫",
    namingSource: "user",
    drivingForce: "",
    audience: "通勤女性",
    styleLock: "",
    items: [1, 2, 3, 4, 5].map((index) => ({
      id: `kv${index}`,
      role: `KV${index}`,
      title: `主图 ${index}`,
      task: "",
      prompt: `商品画面 ${index}\n画幅 1:1，高清晰度。`,
      negativePrompt: "水印",
      copy: { headline: `标题${index}`, subs: [`子文案${index}`], note: "" },
      aspectRatio: "3:4",
      resolution: "2k",
      evidence: "",
      warnings: [],
    })),
    assumptions: [],
    blocked: [],
  };
}

const product: GraphicProductInput = {
  title: "冰丝防晒开衫女夏装",
  category: "女装",
  brand: "屾哥",
  price_band: "99-199",
  selling_points: ["防晒", "冰丝触感", "轻薄透气", "不闷汗"],
  audience: "通勤女性",
  scenes: ["办公室", "周末出行"],
  compliance_note: "不夸大防晒指数",
};

describe("图文包纯逻辑", () => {
  it("平台只接受小红书与抖音", () => {
    expect(normalizeGraphicPlatform("xiaohongshu")).toBe("xiaohongshu");
    expect(normalizeGraphicPlatform("douyin_shop")).toBe("douyin_shop");
    expect(normalizeGraphicPlatform("taobao")).toBe("xiaohongshu");
    expect(normalizeGraphicPlatform(undefined)).toBe("xiaohongshu");
  });

  it("固定 6 张 3:4 卡片：5 张图片页 + 1 张模板收尾页", () => {
    const pages = buildGraphicPages(fakePlan(), product, "xiaohongshu");
    expect(pages).toHaveLength(6);
    expect(pages.map((page) => page.kind)).toEqual([
      "cover",
      "hook",
      "value",
      "proof",
      "scene",
      "closing",
    ]);
    expect(pages.map((page) => page.index)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(new Set(pages.map((page) => page.key)).size).toBe(6);

    const images = pages.filter((page) => isGraphicImagePage(page));
    expect(images).toHaveLength(5);
    for (const page of images) {
      expect(page.status).toBe("pending");
      expect(page.role.startsWith("KV")).toBe(true);
      expect(page.width).toBe(GRAPHIC_CARD_SPEC.width);
      expect(page.height).toBe(GRAPHIC_CARD_SPEC.height);
      expect(page.prompt.match(/^画幅 /gm)).toHaveLength(1);
      expect(page.prompt).toContain("1242×1656");
      expect(page.prompt).toContain("画面内不出现任何文字");
    }

    const closing = pages[5]!;
    expect(closing.key).toBe("closing");
    expect(closing.role).toBe("TEXT");
    expect(closing.status).toBe("ready");
    expect(closing.prompt).toBe("");
    expect(closing.headline).toBe(product.title);
    expect(closing.bullets).toEqual(["适合通勤女性", "办公室", "周末出行"]);
    expect(closing.note).toContain("主页");
  });

  it("图片页文案沿用逐图卡片并按角色取卖点与场景", () => {
    const pages = buildGraphicPages(fakePlan(), product, "douyin_shop");
    expect(pages[0]!.headline).toBe("标题1");
    expect(pages[1]!.headline).toBe("标题2");
    expect(pages[1]!.bullets).toEqual(["防晒", "冰丝触感"]);
    expect(pages[4]!.bullets).toEqual(["办公室", "周末出行"]);
    expect(pages[0]!.prompt).toContain("抖音图文卡片");
  });

  it("提示词只保留一条画幅行并强制 3:4 规格", () => {
    expect(graphicPagePromptFor("画面\n画幅 1:1，高清。", "小红书")).toMatch(/^画面\n画幅 3:4/);
  });

  it("回退长文来自商品档案，不编造价格与功效", () => {
    const article = fallbackGraphicArticle(product, "xiaohongshu");
    expect(article.title).toContain(product.title);
    expect(article.hook).toContain("防晒");
    expect(article.body.length).toBeGreaterThanOrEqual(3);
    expect(article.body.join("")).toContain("不编价格和赠品");
    expect(article.tags.every((tag) => tag.startsWith("#"))).toBe(true);
    expect(article.tags).toContain("#屾哥");
    expect(article.cta).toContain("主页");
  });

  it("模型长文可归一化，缺字段时回退", () => {
    const fallback = fallbackGraphicArticle(product, "douyin_shop");
    const article = normalizeGraphicArticle(
      {
        title: "开衫真实体验",
        hook: "通勤路上最离不开的一件",
        body: ["段落一", "段落二", "段落三"],
        tags: ["好物", "#穿搭"],
        cta: "点左下角看看",
      },
      fallback,
    );
    expect(article.title).toBe("开衫真实体验");
    expect(article.tags).toEqual(["#好物", "#穿搭"]);
    expect(article.cta).toBe("点左下角看看");

    const empty = normalizeGraphicArticle(null, fallback);
    expect(empty).toEqual(fallback);
  });

  it("Markdown 串起标题、正文、标签与引导", () => {
    const markdown = graphicArticleMarkdown({
      title: "开衫真实体验",
      hook: "开场一句",
      body: ["段落一", "段落二"],
      tags: ["#好物"],
      cta: "点左下角看看",
    });
    expect(markdown).toContain("# 开衫真实体验");
    expect(markdown).toContain("开场一句");
    expect(markdown).toContain("段落一\n\n段落二");
    expect(markdown).toContain("#好物");
    expect(markdown).toContain("点左下角看看");
    expect(markdown.endsWith("\n")).toBe(true);
  });

  it("卡片标签覆盖全部 6 种角色", () => {
    expect(Object.keys(GRAPHIC_KIND_LABELS)).toHaveLength(6);
  });
});
