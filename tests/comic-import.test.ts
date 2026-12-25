import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { comicData, importComic } from "@/server/manage-content";
import { listComicCategories } from "@/server/comics";
import { db } from "@/server/db";
import { comicCases, comicCategories, comicProjects } from "@/server/db/schema";

import { TestContext } from "./helpers";

const ctx = new TestContext();
const categoryName = ctx.name("comic_cat");
const projectTitle = ctx.name("comic_proj");
const mediaUrl = `https://example.com/${ctx.suffix}/case.mp4`;
let categoryIds: number[] = [];

async function cleanup() {
  const categories = await db
    .select({ id: comicCategories.id })
    .from(comicCategories)
    .where(eq(comicCategories.name, categoryName));
  categoryIds = categories.map((row) => row.id);
  if (!categoryIds.length) return;
  const projects = await db
    .select({ id: comicProjects.id })
    .from(comicProjects)
    .where(inArray(comicProjects.categoryId, categoryIds));
  const projectIds = projects.map((row) => row.id);
  if (projectIds.length) {
    await db.delete(comicCases).where(inArray(comicCases.projectId, projectIds));
    await db.delete(comicProjects).where(inArray(comicProjects.id, projectIds));
  }
  await db.delete(comicCategories).where(inArray(comicCategories.id, categoryIds));
}

beforeAll(cleanup);
afterAll(cleanup);

describe("漫剧带货 JSON 导入", () => {
  it("接受顶层导出文件，按源 ID 重映射分类/项目/案例", async () => {
    const result = await importComic("comic-commerce", {
      version: 1,
      categories: [{ id: 9001, name: categoryName, description: "导入分类", status: 1, sort: 10 }],
      projects: [
        {
          id: 9002,
          category_id: 9001,
          title: projectTitle,
          subtitle: "导入项目",
          base_script: "脚本内容",
          status: 1,
          sort: 10,
        },
      ],
      cases: [
        {
          id: 9003,
          project_id: 9002,
          title: "导入案例",
          type: "video",
          media_url: mediaUrl,
          cover_url: "",
          status: 1,
          sort: 10,
        },
      ],
    });

    expect(result).toMatchObject({ categories: 1, projects: 1, cases: 1, skipped: 0 });
    expect(result.warnings).toEqual([]);

    const data = await comicData("comic-commerce");
    const category = data.categories.find((row) => row.name === categoryName);
    expect(category).toBeTruthy();
    expect(category?.project_count).toBe(1);

    const project = data.projects.find(
      (row) => row.title === projectTitle && row.category_id === category?.id,
    );
    expect(project).toMatchObject({ subtitle: "导入项目", base_script: "脚本内容" });

    const item = data.cases.find(
      (row) => row.project_id === project?.id && row.media_url === mediaUrl,
    );
    expect(item).toMatchObject({ title: "导入案例", type: "video" });
  });

  it("重复导入按名称幂等跳过，不产生重复数据", async () => {
    const result = await importComic("comic-commerce", {
      data: {
        categories: [{ id: 9001, name: categoryName }],
        projects: [{ id: 9002, category_id: 9001, title: projectTitle }],
        cases: [{ id: 9003, project_id: 9002, title: "导入案例", type: "video", media_url: mediaUrl }],
      },
    });

    expect(result).toMatchObject({ categories: 0, projects: 0, cases: 0, skipped: 3 });

    const data = await comicData("comic-commerce");
    const category = data.categories.find((row) => row.name === categoryName);
    expect(category?.project_count).toBe(1);
    expect(data.cases.filter((row) => row.media_url === mediaUrl)).toHaveLength(1);
  });

  it("引用缺失的分类时跳过并给出提示", async () => {
    const result = await importComic("comic-commerce", {
      categories: [],
      projects: [{ id: 9100, category_id: 999999, title: `${projectTitle}_orphan` }],
      cases: [{ id: 9101, project_id: 9100, title: "孤儿案例", media_url: `${mediaUrl}?orphan` }],
    });

    expect(result).toMatchObject({ categories: 0, projects: 0, cases: 0, skipped: 2 });
    expect(result.warnings).toHaveLength(2);
  });

  it("前台分类返回真实的项目数量", async () => {
    const before = (await listComicCategories()).find((row) => row.name === categoryName);
    expect(before?.project_count).toBe(1);

    const result = await importComic("comic-commerce", {
      categories: [{ id: 9001, name: categoryName }],
      projects: [{ id: 9004, category_id: 9001, title: `${projectTitle}_second` }],
    });
    expect(result).toMatchObject({ categories: 0, projects: 1, skipped: 1 });

    const after = (await listComicCategories()).find((row) => row.name === categoryName);
    expect(after?.project_count).toBe(2);
  });
});
