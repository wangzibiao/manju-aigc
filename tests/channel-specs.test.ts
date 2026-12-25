import { describe, expect, it } from "vitest";

import {
  buildChannelFileName,
  channelKindLabel,
  channelScopeLabel,
  channelSpecIdForPlatform,
  defaultChannelSpec,
  defaultVideoChannel,
  mergeChannelSpecs,
  validateChannelMedia,
  validateChannelSpec,
  type ChannelSpec,
} from "@/lib/channel-specs";

function mustSpec(id: string): ChannelSpec {
  const spec = defaultChannelSpec(id);
  if (!spec) throw new Error(`missing spec ${id}`);
  return spec;
}

describe("渠道规格默认值与映射", () => {
  it("按平台生成主图/详情页规格，并内置视频渠道", () => {
    const taobaoMain = mustSpec("taobao_main");
    expect(taobaoMain.kind).toBe("image");
    expect(taobaoMain.aspect_ratios).toEqual(["1:1"]);
    expect(taobaoMain.min_width).toBeGreaterThanOrEqual(750);

    const detail = mustSpec("taobao_detail");
    expect(detail.scope).toBe("detail");
    expect(detail.aspect_ratios).toEqual([]);
    expect(detail.min_width).toBe(750);

    for (const id of [
      "douyin_video",
      "xiaohongshu_video",
      "wechat_channels_video",
      "kuaishou_video",
      "generic_video",
    ]) {
      const spec = mustSpec(id);
      expect(spec.kind).toBe("video");
      expect(spec.aspect_ratios).toEqual(["9:16"]);
    }
    expect(defaultChannelSpec("nope")).toBeNull();
  });

  it("平台规格 id 与视频默认渠道有稳定兜底", () => {
    expect(channelSpecIdForPlatform("taobao", "main")).toBe("taobao_main");
    expect(channelSpecIdForPlatform("douyin_shop", "detail")).toBe("douyin_shop_detail");
    expect(channelSpecIdForPlatform("unknown_shop", "main")).toBe("taobao_main");
    expect(defaultVideoChannel("douyin")).toBe("douyin_video");
    expect(defaultVideoChannel("wechat_store")).toBe("wechat_channels_video");
    expect(defaultVideoChannel("")).toBe("douyin_video");
  });

  it("覆盖项只合并允许字段并修正非法值", () => {
    const base = mustSpec("douyin_video");
    const list = mergeChannelSpecs({
      douyin_video: {
        enabled: false,
        aspect_ratios: ["9:16", "3:4", "bad"],
        min_width: 1080,
        min_height: 1920,
        duration_min_sec: 80,
        duration_max_sec: 30,
        max_size_mb: 0,
        naming: "  {product}   {channel} ",
        note: 123,
      },
    });
    expect(list.length).toBeGreaterThan(5);
    expect(list.find((item) => item.id === "douyin_video")).toEqual(
      expect.objectContaining({
        id: base.id,
        enabled: false,
        aspect_ratios: ["9:16", "3:4"],
        min_width: 1080,
        min_height: 1920,
        duration_min_sec: 30,
        duration_max_sec: 30,
        max_size_mb: 1,
        naming: "{product} {channel}",
        note: base.note,
      }),
    );
    expect(list.find((item) => item.id === "taobao_main")?.enabled).toBe(true);
    expect(mergeChannelSpecs({ douyin_video: { enabled: false } }).find(
      (item) => item.id === "douyin_video",
    )?.enabled).toBe(false);
  });

  it("规格校验拦截空命名、时长倒挂与最大尺寸小于最小尺寸", () => {
    const base = mustSpec("douyin_video");
    expect(() => validateChannelSpec({ ...base, naming: "   " })).toThrow("命名规则不能为空");
    expect(() => validateChannelSpec({ ...base, id: "unknown" })).toThrow("未知渠道");
    expect(() =>
      validateChannelSpec({ ...base, duration_min_sec: 40, duration_max_sec: 20 }),
    ).toThrow("最短时长不能大于最长时长");
    expect(() => validateChannelSpec({ ...base, max_width: 600 })).toThrow(
      "最大宽度不能小于最小宽度",
    );
  });
});

describe("渠道媒体校验", () => {
  it("9:16 竖屏视频按比例、分辨率、时长与体积放行", () => {
    const spec = mustSpec("douyin_video");
    const result = validateChannelMedia(spec, {
      kind: "video",
      width: 1080,
      height: 1920,
      duration_sec: 30,
      size_bytes: 8 * 1024 * 1024,
    });
    expect(result.passed).toBe(true);
    expect(result.checks.map((check) => check.key)).toEqual([
      "enabled",
      "kind",
      "aspect",
      "min_size",
      "duration",
      "size",
    ]);
  });

  it("比例超出 2% 容差、低分辨率、超时长与超体积均不合规", () => {
    const spec = mustSpec("douyin_video");
    const tooWide = validateChannelMedia(spec, {
      kind: "video",
      width: 720,
      height: 1280,
      duration_sec: 10,
      size_bytes: 300 * 1024 * 1024,
    });
    expect(tooWide.passed).toBe(false);
    expect(tooWide.checks.find((check) => check.key === "duration")?.passed).toBe(false);
    expect(tooWide.checks.find((check) => check.key === "size")?.passed).toBe(false);

    const wrongRatio = validateChannelMedia(spec, {
      kind: "video",
      width: 1280,
      height: 720,
      duration_sec: 30,
      size_bytes: 1024,
    });
    expect(wrongRatio.checks.find((check) => check.key === "aspect")?.passed).toBe(false);

    const lowRes = validateChannelMedia(spec, {
      kind: "video",
      width: 540,
      height: 960,
      duration_sec: 30,
      size_bytes: 1024,
    });
    expect(lowRes.checks.find((check) => check.key === "min_size")?.passed).toBe(false);
  });

  it("比例容差内放行，空比例列表视为不限，未知体积拦截", () => {
    const spec = mustSpec("douyin_video");
    const near = validateChannelMedia(spec, {
      kind: "video",
      width: 721,
      height: 1280,
      duration_sec: 20,
      size_bytes: 1024,
    });
    expect(near.checks.find((check) => check.key === "aspect")?.passed).toBe(true);

    const detail = mustSpec("taobao_detail");
    const unlimited = validateChannelMedia(detail, {
      kind: "image",
      width: 750,
      height: 3000,
      size_bytes: 1024,
    });
    expect(unlimited.checks.find((check) => check.key === "aspect")?.passed).toBe(true);
    expect(unlimited.passed).toBe(true);

    const unknownSize = validateChannelMedia(detail, {
      kind: "image",
      width: 750,
      height: 3000,
    });
    expect(unknownSize.checks.find((check) => check.key === "size")?.passed).toBe(false);
  });

  it("停用渠道与错误媒体类型不合规", () => {
    const spec = { ...mustSpec("douyin_video"), enabled: false };
    const result = validateChannelMedia(spec, {
      kind: "image",
      width: 720,
      height: 1280,
      size_bytes: 1024,
    });
    expect(result.passed).toBe(false);
    expect(result.checks.find((check) => check.key === "enabled")?.passed).toBe(false);
    expect(result.checks.find((check) => check.key === "kind")?.passed).toBe(false);
  });
});

describe("渠道命名与文案", () => {
  it("按 token 生成文件名并清洗非法字符", () => {
    const spec = mustSpec("taobao_main");
    const name = buildChannelFileName(
      { ...spec, naming: "{product}-{channel}-{index}-{date}.{ext}" },
      { product: "夏季/防晒 衣", index: 2, date: new Date(2026, 11, 14) },
    );
    expect(name).toMatch(/^夏季-防晒-衣-.+-2-20261214\.jpg$/);

    const video = buildChannelFileName(mustSpec("douyin_video"), { product: "折叠椅" });
    expect(video).toMatch(/^折叠椅-抖音短视频-\d{8}\.mp4$/);
  });

  it("命名规则为空时回退，并输出中文字段", () => {
    const spec = mustSpec("taobao_main");
    expect(buildChannelFileName({ ...spec, naming: "" }, { product: "商品" })).toBe(
      "商品-1.jpg",
    );
    expect(channelKindLabel("video")).toBe("视频");
    expect(channelKindLabel("image")).toBe("图片");
    expect(channelScopeLabel("main")).toBe("主图");
    expect(channelScopeLabel("detail")).toBe("详情页");
    expect(channelScopeLabel("video")).toBe("视频");
  });
});
