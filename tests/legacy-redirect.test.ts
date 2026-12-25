import { afterAll, describe, expect, it } from "vitest";

import { POST as updateScenarioRoute } from "@/app/api/admin/scenarios/[id]/route";
import { loginAdmin } from "@/server/admin-auth";
import { db } from "@/server/db";
import { scenarios } from "@/server/db/schema";
import { PlatformError } from "@/server/platform-error";
import { findLegacyScenario, legacyRedirectEnabled } from "@/server/scenarios/legacy";
import { normalizeLegacyPaths, updateScenarioMeta } from "@/server/scenarios/store";
import { TestContext, adminRequest } from "./helpers";

const ctx = new TestContext();

async function seedScenario(input: {
  slug: string;
  status: string;
  legacyPaths: string[];
}) {
  const [row] = await db
    .insert(scenarios)
    .values({
      slug: input.slug,
      title: `旧入口测试 ${input.slug}`,
      status: input.status,
      legacyPaths: input.legacyPaths,
      updateTime: new Date(),
    })
    .returning();
  if (!row) throw new Error("创建场景失败");
  ctx.trackScenarioId(row.id);
  return row;
}

describe("legacy redirect", () => {
  it("默认开启，可用 0/false/off 回滚", () => {
    const previous = process.env.SCENARIO_LEGACY_REDIRECT;
    try {
      delete process.env.SCENARIO_LEGACY_REDIRECT;
      expect(legacyRedirectEnabled()).toBe(true);
      for (const value of ["0", "false", "OFF"]) {
        process.env.SCENARIO_LEGACY_REDIRECT = value;
        expect(legacyRedirectEnabled()).toBe(false);
      }
      for (const value of ["1", "true", "on"]) {
        process.env.SCENARIO_LEGACY_REDIRECT = value;
        expect(legacyRedirectEnabled()).toBe(true);
      }
    } finally {
      if (previous === undefined) delete process.env.SCENARIO_LEGACY_REDIRECT;
      else process.env.SCENARIO_LEGACY_REDIRECT = previous;
    }
  });

  it("映射路径规范化：去空、去重、拒绝非法路径", () => {
    expect(normalizeLegacyPaths(" /console/tools/a , /console/tools/a, ,/console/tools/b ")).toEqual([
      "/console/tools/a",
      "/console/tools/b",
    ]);
    expect(normalizeLegacyPaths(undefined)).toEqual([]);

    for (const bad of ["console/tools/a", "//evil", "/console/tools/a?x=1", "/console/tools/a b"]) {
      expect(() => normalizeLegacyPaths(bad)).toThrowError(PlatformError);
    }
    expect(() =>
      normalizeLegacyPaths(Array.from({ length: 21 }, (_, i) => `/console/tools/p${i}`)),
    ).toThrowError(PlatformError);
  });

  it("只匹配已发布场景，兼容尾斜杠与查询串", async () => {
    const live = await seedScenario({
      slug: ctx.name("legacy_live"),
      status: "published",
      legacyPaths: [`/console/tools/${ctx.suffix}_live`],
    });
    await seedScenario({
      slug: ctx.name("legacy_draft"),
      status: "draft",
      legacyPaths: [`/console/tools/${ctx.suffix}_draft`],
    });

    const base = `/console/tools/${ctx.suffix}_live`;
    expect(await findLegacyScenario(base)).toEqual({ scenarioSlug: live.slug, path: base });
    expect(await findLegacyScenario(`${base}/`)).toEqual({ scenarioSlug: live.slug, path: base });
    expect(await findLegacyScenario(`${base}?prompt=hello`)).toEqual({
      scenarioSlug: live.slug,
      path: base,
    });
    expect(await findLegacyScenario(`/console/tools/${ctx.suffix}_draft`)).toBeNull();
    expect(await findLegacyScenario(`/console/tools/${ctx.suffix}_missing`)).toBeNull();
  });

  it("后台更新映射后立即生效，清空映射即回退旧入口", async () => {
    const scenario = await seedScenario({
      slug: ctx.name("legacy_meta"),
      status: "published",
      legacyPaths: [],
    });
    const path = `/console/tools/${ctx.suffix}_meta`;
    expect(await findLegacyScenario(path)).toBeNull();

    const updated = await updateScenarioMeta(scenario.id, { legacyPaths: [path] }, "tester");
    expect(updated.legacyPaths).toEqual([path]);
    expect(await findLegacyScenario(path)).toEqual({ scenarioSlug: scenario.slug, path });

    await updateScenarioMeta(scenario.id, { legacyPaths: [] }, "tester");
    expect(await findLegacyScenario(path)).toBeNull();
  });

  it("更新映射校验场景存在与路径格式", async () => {
    await expect(updateScenarioMeta(999_999_999, { legacyPaths: [] }, "tester")).rejects.toMatchObject({
      status: 404,
    });
    const scenario = await seedScenario({
      slug: ctx.name("legacy_invalid"),
      status: "published",
      legacyPaths: [],
    });
    await expect(
      updateScenarioMeta(scenario.id, { legacyPaths: ["relative/path"] }, "tester"),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("后台 update_meta 接口写入映射并按权限放行", async () => {
    const editor = await ctx.createAdmin("editor");
    const { token } = await loginAdmin({ username: editor.username, password: editor.password });
    const scenario = await seedScenario({
      slug: ctx.name("legacy_api"),
      status: "published",
      legacyPaths: [],
    });
    const path = `/console/tools/${ctx.suffix}_api`;

    const response = await updateScenarioRoute(
      adminRequest(`/api/admin/scenarios/${scenario.id}`, token, {
        method: "POST",
        body: { action: "update_meta", legacyPaths: [path] },
      }),
      { params: Promise.resolve({ id: String(scenario.id) }) },
    );
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { data: { legacyPaths: string[] } };
    expect(payload.data.legacyPaths).toEqual([path]);
    expect(await findLegacyScenario(path)).toEqual({ scenarioSlug: scenario.slug, path });

    const anonymous = await updateScenarioRoute(
      adminRequest(`/api/admin/scenarios/${scenario.id}`, "bad-token", {
        method: "POST",
        body: { action: "update_meta", legacyPaths: [] },
      }),
      { params: Promise.resolve({ id: String(scenario.id) }) },
    );
    expect(anonymous.status).toBe(401);
  });
});

afterAll(async () => {
  await ctx.cleanup();
});
