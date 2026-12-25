import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";

import { db } from "@/server/db";
import { auditLogs, projects } from "@/server/db/schema";
import {
  applyEditorialAction,
  createEditorial,
  listPublishedContent,
  listPublishedEditorial,
} from "@/server/content-workflow";

const suffix = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
const adminId = `zz-insp-${suffix}`;
const imageTitle = `zz_${suffix}_image`;
const videoTitle = `zz_${suffix}_video`;
const comicTitle = `zz_${suffix}_comic`;
const createdIds: number[] = [];

async function cleanup() {
  const ids = [...createdIds];
  if (ids.length) {
    await db.delete(projects).where(inArray(projects.id, ids));
  }
  await db.delete(auditLogs).where(inArray(auditLogs.adminId, [adminId]));
}

beforeAll(cleanup);
afterAll(cleanup);

it("统一内容库：草稿不上架，审核通过后才进入首页内容流", async () => {
  const draft = await createEditorial(adminId, {
    kind: "image",
    title: imageTitle,
    category: "武侠",
    coverUrl: "https://example.com/insp-cover.jpg",
    description: "草稿图片灵感",
    prompt: "雪夜对峙",
    tags: ["武侠", "雪夜"],
    sort: 10,
  });
  createdIds.push(draft.id);

  const beforeApprove = await listPublishedContent(200);
  expect(beforeApprove.some((item) => item.id === draft.id)).toBe(false);

  await applyEditorialAction(adminId, { action: "submit", ids: [draft.id] });
  await applyEditorialAction(adminId, { action: "approve", ids: [draft.id] });

  const afterApprove = await listPublishedContent(200);
  const published = afterApprove.find((item) => item.id === draft.id);
  expect(published).toMatchObject({
    title: imageTitle,
    kind: "image",
    category: "武侠",
    mediaType: "image",
    coverUrl: "https://example.com/insp-cover.jpg",
    description: "草稿图片灵感",
    prompt: "雪夜对峙",
    tags: ["武侠", "雪夜"],
  });
});

it("三类内容彼此区分：漫剧带货案例保留剧本绑定且不混入视频/图片", async () => {
  const video = await createEditorial(adminId, {
    kind: "video",
    title: videoTitle,
    category: "逆袭",
    coverUrl: "https://example.com/video-cover.jpg",
    prompt: "视频提示词",
  });
  const comic = await createEditorial(adminId, {
    kind: "comic",
    title: comicTitle,
    category: "带货",
    coverUrl: "https://example.com/comic-cover.jpg",
    prompt: "",
    comicProjectId: 42,
  });
  createdIds.push(video.id, comic.id);

  await applyEditorialAction(adminId, { action: "submit", ids: [video.id, comic.id] });
  await applyEditorialAction(adminId, { action: "approve", ids: [video.id, comic.id] });

  const feed = await listPublishedContent(200);
  expect(feed.find((item) => item.id === comic.id)).toMatchObject({
    kind: "comic",
    comicProjectId: 42,
    mediaType: "video",
  });
  expect(feed.find((item) => item.id === video.id)).toMatchObject({ kind: "video", comicProjectId: 0 });

  const images = await listPublishedEditorial("image", 200);
  expect(images.some((row) => row.id === video.id || row.id === comic.id)).toBe(false);
  const comics = await listPublishedEditorial("comic", 200);
  expect(comics.some((row) => row.id === comic.id)).toBe(true);
  expect(comics.some((row) => row.id === video.id)).toBe(false);
});
