import { afterAll, describe, expect, it } from "vitest";

import {
  createDictionary,
  createDictionaryDraft,
  publishDictionaryVersion,
  rollbackDictionaryVersion,
  snapshotDictionaries,
  updateDictionaryDraft,
} from "@/server/dictionaries/store";

import { TestContext } from "./helpers";

const ctx = new TestContext();
const adminId = "zz_test_admin";

afterAll(async () => {
  await ctx.cleanup();
});

describe("字典版本与快照", () => {
  it("发布后快照使用激活版本，回滚后快照回到旧版本", async () => {
    const namespace = ctx.name("dict_ns");
    const key = ctx.name("platform");
    const created = await createDictionary({
      namespace,
      key,
      label: "测试平台字典",
      createdBy: adminId,
      payload: { platforms: ["淘宝"], tone: "第一版" },
    });
    ctx.trackDictionaryId(created.dictionary.id);

    await expect(
      snapshotDictionaries([{ namespace, key }]),
    ).rejects.toMatchObject({ code: "DICTIONARY_NOT_PUBLISHED" });

    await publishDictionaryVersion(created.dictionary.id, 1, adminId);
    const v1 = await snapshotDictionaries([{ namespace, key }]);
    expect(v1[namespace]?.[key]).toMatchObject({
      version: 1,
      payload: { platforms: ["淘宝"], tone: "第一版" },
    });

    await expect(
      updateDictionaryDraft(created.version.id, { payload: { tone: "直接改已发布版本" } }),
    ).rejects.toMatchObject({ code: "VERSION_IMMUTABLE" });

    const draft = await createDictionaryDraft(created.dictionary.id, {
      createdBy: adminId,
    });
    expect(draft.version).toBe(2);
    expect(draft.payload).toEqual({ platforms: ["淘宝"], tone: "第一版" });

    await updateDictionaryDraft(draft.id, {
      payload: { platforms: ["淘宝", "抖音"], tone: "第二版" },
    });
    const beforePublish = await snapshotDictionaries([{ namespace, key }]);
    expect(beforePublish[namespace]?.[key]?.version).toBe(1);

    await publishDictionaryVersion(created.dictionary.id, 2, adminId);
    const v2 = await snapshotDictionaries([{ namespace, key }]);
    expect(v2[namespace]?.[key]).toMatchObject({
      version: 2,
      payload: { platforms: ["淘宝", "抖音"], tone: "第二版" },
    });

    await rollbackDictionaryVersion(created.dictionary.id, 1, adminId);
    const restored = await snapshotDictionaries([{ namespace, key }]);
    expect(restored[namespace]?.[key]).toMatchObject({
      version: 1,
      payload: { platforms: ["淘宝"], tone: "第一版" },
    });
  });

  it("缺失字典直接报错，重复引用只返回一份", async () => {
    const namespace = ctx.name("dict_missing");
    const key = ctx.name("key");

    await expect(
      snapshotDictionaries([{ namespace, key }]),
    ).rejects.toMatchObject({ code: "DICTIONARY_NOT_FOUND" });

    const created = await createDictionary({
      namespace,
      key,
      createdBy: adminId,
      payload: { value: 1 },
    });
    ctx.trackDictionaryId(created.dictionary.id);
    await publishDictionaryVersion(created.dictionary.id, 1, adminId);

    const snapshot = await snapshotDictionaries([
      { namespace, key },
      { namespace, key },
    ]);
    expect(Object.keys(snapshot)).toEqual([namespace]);
    expect(Object.keys(snapshot[namespace] ?? {})).toEqual([key]);
  });
});
