import { and, asc, desc, eq, ilike, inArray, like, or, sql } from "drizzle-orm";

import { isApiMethodSceneCompatible } from "@/lib/api-method-catalog";
import { vendorLabelForProvider } from "@/lib/provider-labels";
import { db } from "@/server/db";
import {
  agentCommissions,
  agentProfiles,
  agentSites,
  apiConfigs,
  apiMethodConfigs,
  apiMethods,
  comicCases,
  comicCategories,
  comicProjects,
  siteSettings,
  providerCredentials,
} from "@/server/db/schema";
import {
  emptyObservabilityStat,
  getApiObservabilityStats,
} from "@/server/api-methods/observability";
import type { AdminSession } from "@/server/rbac";
import {
  ManageError,
  asRecord,
  likePattern,
  num,
  paged,
  paging,
  seconds,
  str,
} from "@/server/manage-shared";
import { deleteUploadedMedia, saveUploadedMedia } from "@/server/media-store";
import { invalidateAiBudgetConfig } from "@/server/ai-ledger";
import { invalidateStorageConfig } from "@/server/object-store";
import {
  cleanupExpiredObjects,
  migrateLocalUploadsToS3,
  storageStatus,
} from "@/server/storage";
import {
  providerCredentialProviders,
  resolveProviderApiKey,
  saveProviderApiKeys,
} from "@/server/provider-credentials";

/* --------------------------------- agents --------------------------------- */

export async function listAgents(url: URL) {
  const keyword = (url.searchParams.get("keyword") ?? "").trim();
  const conditions = [];
  if (keyword) {
    const pattern = likePattern(keyword);
    conditions.push(
      or(
        ilike(agentProfiles.username, pattern),
        ilike(agentProfiles.name, pattern),
        ilike(agentProfiles.agentCode, pattern),
      ),
    );
  }
  const rows = await db
    .select()
    .from(agentProfiles)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(agentProfiles.id));

  return rows.map((row) => ({
    id: Number(row.agentId) || row.id,
    agent_code: row.agentCode,
    username: row.username,
    name: row.name,
    contact_name: row.contactName,
    mobile: row.mobile,
    wechat: row.wechat,
    commission_rate: row.commissionRate,
    status: row.status,
    create_time: seconds(row.createTime),
  }));
}

export async function saveAgent(session: AdminSession, input: Record<string, unknown>, id = 0) {
  const now = new Date();
  const username = str(input.username).trim();
  const name = str(input.name).trim();
  if (!username) throw new ManageError("代理用户名不能为空");

  if (id > 0) {
    const [row] = await db
      .update(agentProfiles)
      .set({
        username,
        name,
        contactName: str(input.contact_name),
        mobile: str(input.mobile).slice(0, 32),
        wechat: str(input.wechat).slice(0, 64),
        commissionRate: Math.round(num(input.commission_rate, 0)),
        status: num(input.status, 1) === 0 ? 0 : 1,
        agentCode: str(input.agent_code) || username,
        updateBy: String(session.id),
        updateTime: now,
      })
      .where(eq(agentProfiles.agentId, String(id)))
      .returning();
    if (!row) throw new ManageError("代理不存在", 404, 404);
    return { id: Number(row.agentId) };
  }

  const maxRows = await db
    .select({ value: sql<number>`coalesce(max(${agentProfiles.agentId}::int), 0)::int` })
    .from(agentProfiles);
  const nextId = Number(maxRows[0]?.value ?? 0) + 1;

  await db.insert(agentProfiles).values({
    agentId: String(nextId),
    username,
    name: name || username,
    contactName: str(input.contact_name),
    mobile: str(input.mobile).slice(0, 32),
    wechat: str(input.wechat).slice(0, 64),
    commissionRate: Math.round(num(input.commission_rate, 0)),
    agentCode: str(input.agent_code) || username,
    status: num(input.status, 1) === 0 ? 0 : 1,
    updateBy: String(session.id),
    updateTime: now,
  });

  return { id: nextId };
}

export async function deleteAgent(id: number) {
  await db.delete(agentProfiles).where(eq(agentProfiles.agentId, String(id)));
  return { id };
}

export async function listAgentSites(url: URL) {
  const keyword = (url.searchParams.get("keyword") ?? "").trim();
  const conditions = [];
  if (keyword) {
    const pattern = likePattern(keyword);
    conditions.push(or(ilike(agentSites.domain, pattern), ilike(agentSites.brandName, pattern)));
  }
  const rows = await db
    .select({ site: agentSites, agentName: agentProfiles.name, username: agentProfiles.username })
    .from(agentSites)
    .leftJoin(agentProfiles, sql`${agentProfiles.agentId} = ${agentSites.agentId}`)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(agentSites.id));

  return rows.map((row) => ({
    id: row.site.id,
    agent_id: Number(row.site.agentId) || 0,
    agent_name: row.agentName || row.username || "",
    domain: row.site.domain,
    brand_name: row.site.brandName,
    logo_text: row.site.logoText,
    logo_url: row.site.logoUrl ?? "",
    browser_title: row.site.browserTitle,
    favicon_url: row.site.faviconUrl ?? "",
    brand_subtitle: row.site.brandSubtitle,
    footer_name: row.site.footerName,
    customer_service_wechat: row.site.serviceWechat,
    customer_service_qrcode: row.site.serviceQrcode ?? "",
    status: row.site.status,
  }));
}

export async function saveAgentSite(input: Record<string, unknown>, id = 0) {
  const now = new Date();
  const agentId = String(Math.round(num(input.agent_id, 0)) || 0);
  const values = {
    agentId,
    domain: str(input.domain),
    brandName: str(input.brand_name),
    logoText: str(input.logo_text).slice(0, 64),
    logoUrl: str(input.logo_url),
    browserTitle: str(input.browser_title),
    faviconUrl: str(input.favicon_url),
    brandSubtitle: str(input.brand_subtitle),
    footerName: str(input.footer_name),
    serviceWechat: str(input.customer_service_wechat),
    serviceQrcode: str(input.customer_service_qrcode),
    status: num(input.status, 1) === 0 ? 0 : 1,
    updateTime: now,
  };

  if (id > 0) {
    const [row] = await db.update(agentSites).set(values).where(eq(agentSites.id, id)).returning();
    if (!row) throw new ManageError("代理站点不存在", 404, 404);
    return { id: row.id };
  }

  const [row] = await db
    .insert(agentSites)
    .values(values)
    .onConflictDoUpdate({ target: agentSites.agentId, set: { ...values } })
    .returning();
  if (!row) throw new ManageError("保存代理站点失败", 500, 500);
  return { id: row.id };
}

export async function deleteAgentSite(id: number) {
  await db.delete(agentSites).where(eq(agentSites.id, id));
  return { id };
}

export async function listCommissions(url: URL) {
  const { page, limit, offset } = paging(url);
  const agentId = url.searchParams.get("agent_id") ?? "";
  const conditions = [];
  if (agentId) conditions.push(eq(agentCommissions.agentId, agentId));
  const where = conditions.length ? and(...conditions) : undefined;

  const [rows, totals] = await Promise.all([
    db
      .select()
      .from(agentCommissions)
      .where(where)
      .orderBy(desc(agentCommissions.createTime))
      .limit(limit)
      .offset(offset),
    db.select({ value: sql<number>`count(*)::int` }).from(agentCommissions).where(where),
  ]);

  const total = Number(totals[0]?.value ?? 0);
  return paged(
    rows.map((row) => ({
      id: row.id,
      agent_id: Number(row.agentId) || 0,
      user_id: Number(row.userId) || 0,
      user_username: row.userUsername,
      order_no: row.orderNo,
      amount: row.amountCents,
      commission: row.commissionCents,
      commission_amount: row.commissionCents,
      rate: row.rateBp,
      commission_rate: row.rateBp,
      status: row.status,
      create_time: seconds(row.createTime),
    })),
    total,
    page,
    limit,
  );
}

/* --------------------------------- comics --------------------------------- */

const COMIC_BASES = new Set(["comic-commerce"]);

function comicBase(value: string): string {
  return COMIC_BASES.has(value) ? value : "comic-commerce";
}

export async function comicData(base: string) {
  const key = comicBase(base);
  const categories = await db
    .select()
    .from(comicCategories)
    .where(eq(comicCategories.base, key))
    .orderBy(comicCategories.sort, comicCategories.id);

  const categoryIds = categories.map((row) => row.id);
  const projects = categoryIds.length
    ? await db
        .select()
        .from(comicProjects)
        .where(inArray(comicProjects.categoryId, categoryIds))
        .orderBy(comicProjects.sort, comicProjects.id)
    : [];
  const projectIds = projects.map((row) => row.id);
  const cases = projectIds.length
    ? await db
        .select()
        .from(comicCases)
        .where(inArray(comicCases.projectId, projectIds))
        .orderBy(comicCases.sort, comicCases.id)
    : [];

  return {
    categories: categories.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      cover_url: row.coverUrl,
      project_count: projects.filter((project) => project.categoryId === row.id).length,
      sort: row.sort,
    })),
    projects: projects.map((row) => ({
      id: row.id,
      category_id: row.categoryId,
      title: row.title,
      subtitle: row.subtitle,
      cover_url: row.coverUrl,
      base_script: row.baseScript,
      cases: cases
        .filter((item) => item.projectId === row.id)
        .map((item) => ({
          id: item.id,
          project_id: item.projectId,
          title: item.title,
          type: item.type as "image" | "video",
          media_url: item.mediaUrl,
          cover_url: item.coverUrl,
        })),
    })),
    cases: cases.map((row) => ({
      id: row.id,
      project_id: row.projectId,
      title: row.title,
      type: row.type as "image" | "video",
      media_url: row.mediaUrl,
      cover_url: row.coverUrl,
    })),
  };
}

export async function saveComicCategory(base: string, input: Record<string, unknown>, id = 0) {
  const values = {
    name: str(input.name) || "未命名分类",
    description: str(input.description),
    coverUrl: str(input.cover_url),
    base: comicBase(base),
    sort: Math.round(num(input.sort, 0)),
    status: num(input.status, 1) === 0 ? 0 : 1,
    updateTime: new Date(),
  };
  if (id > 0) {
    const [row] = await db.update(comicCategories).set(values).where(eq(comicCategories.id, id)).returning();
    if (!row) throw new ManageError("分类不存在", 404, 404);
    return { id: row.id };
  }
  const [row] = await db.insert(comicCategories).values(values).returning();
  if (!row) throw new ManageError("创建分类失败", 500, 500);
  return { id: row.id };
}

export async function saveComicProject(base: string, input: Record<string, unknown>, id = 0) {
  const categoryId = Math.round(num(input.category_id, 0));
  if (categoryId <= 0) throw new ManageError("请选择分类");

  const values = {
    categoryId,
    title: str(input.title) || "未命名项目",
    subtitle: str(input.subtitle),
    coverUrl: str(input.cover_url),
    baseScript: str(input.base_script),
    sort: Math.round(num(input.sort, 0)),
    status: num(input.status, 1) === 0 ? 0 : 1,
    updateTime: new Date(),
  };

  if (id > 0) {
    const [row] = await db.update(comicProjects).set(values).where(eq(comicProjects.id, id)).returning();
    if (!row) throw new ManageError("项目不存在", 404, 404);
    return { id: row.id };
  }
  const [row] = await db.insert(comicProjects).values(values).returning();
  if (!row) throw new ManageError("创建项目失败", 500, 500);
  return { id: row.id };
}

export async function saveComicCase(base: string, input: Record<string, unknown>, id = 0) {
  const projectId = Math.round(num(input.project_id, 0));
  if (projectId <= 0) throw new ManageError("请选择项目");

  const values = {
    projectId,
    title: str(input.title),
    type: str(input.type, "image") === "video" ? "video" : "image",
    mediaUrl: str(input.media_url),
    coverUrl: str(input.cover_url),
    sort: Math.round(num(input.sort, 0)),
  };

  if (id > 0) {
    const [row] = await db.update(comicCases).set(values).where(eq(comicCases.id, id)).returning();
    if (!row) throw new ManageError("案例不存在", 404, 404);
    return { id: row.id };
  }
  const [row] = await db.insert(comicCases).values(values).returning();
  if (!row) throw new ManageError("创建案例失败", 500, 500);
  return { id: row.id };
}

export async function deleteComicItem(kind: string, id: number) {
  if (kind === "categories") {
    await db.delete(comicProjects).where(eq(comicProjects.categoryId, id));
    await db.delete(comicCategories).where(eq(comicCategories.id, id));
  } else if (kind === "projects") {
    await db.delete(comicCases).where(eq(comicCases.projectId, id));
    await db.delete(comicProjects).where(eq(comicProjects.id, id));
  } else if (kind === "cases") {
    await db.delete(comicCases).where(eq(comicCases.id, id));
  } else {
    throw new ManageError("不支持的类型");
  }
  return { id };
}

export async function uploadComicMedia(form: FormData) {
  const file = form.get("file");
  if (!(file instanceof File)) throw new ManageError("请选择文件");
  return { url: await saveUploadedMedia(file, "comic") };
}

export async function exportComic(base: string) {
  const data = await comicData(base);
  return { version: 1, exported_at: new Date().toISOString(), ...data };
}

export async function importComic(base: string, payload: Record<string, unknown>) {
  const wrapped = asRecord(payload.data);
  const data = Object.keys(wrapped).length ? wrapped : payload;
  const categories = Array.isArray(data.categories) ? data.categories : [];
  const projects = Array.isArray(data.projects) ? data.projects : [];
  const cases = Array.isArray(data.cases) ? data.cases : [];
  const categoryName = comicBase(base);
  const warnings: string[] = [];
  let skipped = 0;

  if (!categories.length && !projects.length && !cases.length) {
    return { categories: 0, projects: 0, cases: 0, skipped: 0, warnings: ["JSON 中未找到 categories / projects / cases"] };
  }

  return db.transaction(async (tx) => {
    const existingCategories = await tx
      .select({ id: comicCategories.id, name: comicCategories.name })
      .from(comicCategories)
      .where(eq(comicCategories.base, categoryName));
    const categoryByName = new Map(existingCategories.map((row) => [row.name, row.id]));
    const categoryMap = new Map<number, number>();
    const newCategories: (typeof comicCategories.$inferInsert)[] = [];
    const pendingCategories: Array<{ sourceId: number; index: number }> = [];

    categories.forEach((item, index) => {
      const record = asRecord(item);
      const name = (str(record.name) || `未命名分类 ${index + 1}`).slice(0, 128);
      const existingId = categoryByName.get(name);
      if (existingId) {
        categoryMap.set(num(record.id, 0), existingId);
        skipped += 1;
        return;
      }
      newCategories.push({
        name,
        description: str(record.description),
        coverUrl: str(record.cover_url),
        base: categoryName,
        sort: Math.round(num(record.sort, 0)),
        status: num(record.status, 1) === 0 ? 0 : 1,
        updateTime: new Date(),
      });
      pendingCategories.push({ sourceId: num(record.id, 0), index: newCategories.length - 1 });
    });

    if (newCategories.length) {
      const inserted = await tx
        .insert(comicCategories)
        .values(newCategories)
        .returning({ id: comicCategories.id });
      pendingCategories.forEach(({ sourceId, index }) => {
        if (sourceId > 0 && inserted[index]) categoryMap.set(sourceId, inserted[index].id);
      });
    }

    const existingProjects = categoryMap.size
      ? await tx
          .select({ id: comicProjects.id, categoryId: comicProjects.categoryId, title: comicProjects.title })
          .from(comicProjects)
          .where(inArray(comicProjects.categoryId, [...new Set(categoryMap.values())]))
      : [];
    const projectByKey = new Map(existingProjects.map((row) => [`${row.categoryId}::${row.title}`, row.id]));
    const projectMap = new Map<number, number>();
    const newProjects: (typeof comicProjects.$inferInsert)[] = [];
    const pendingProjects: Array<{ sourceId: number; index: number }> = [];

    projects.forEach((item, index) => {
      const record = asRecord(item);
      const sourceCategory = num(record.category_id, 0);
      const categoryId = categoryMap.get(sourceCategory);
      const title = str(record.title) || `未命名项目 ${index + 1}`;
      if (!categoryId) {
        skipped += 1;
        warnings.push(`项目「${title}」引用的分类 ${sourceCategory || "（空）"} 不存在，已跳过`);
        return;
      }
      const existingId = projectByKey.get(`${categoryId}::${title}`);
      if (existingId) {
        projectMap.set(num(record.id, 0), existingId);
        skipped += 1;
        return;
      }
      newProjects.push({
        categoryId,
        title: title.slice(0, 128),
        subtitle: str(record.subtitle).slice(0, 255),
        coverUrl: str(record.cover_url),
        baseScript: str(record.base_script),
        sort: Math.round(num(record.sort, 0)),
        status: num(record.status, 1) === 0 ? 0 : 1,
        updateTime: new Date(),
      });
      pendingProjects.push({ sourceId: num(record.id, 0), index: newProjects.length - 1 });
    });

    if (newProjects.length) {
      const inserted = await tx
        .insert(comicProjects)
        .values(newProjects)
        .returning({ id: comicProjects.id });
      pendingProjects.forEach(({ sourceId, index }) => {
        if (sourceId > 0 && inserted[index]) projectMap.set(sourceId, inserted[index].id);
      });
    }

    const existingCases = projectMap.size
      ? await tx
          .select({
            id: comicCases.id,
            projectId: comicCases.projectId,
            title: comicCases.title,
            mediaUrl: comicCases.mediaUrl,
          })
          .from(comicCases)
          .where(inArray(comicCases.projectId, [...new Set(projectMap.values())]))
      : [];
    const caseKeys = new Set(
      existingCases.map((row) => `${row.projectId}::${row.title}::${row.mediaUrl}`),
    );
    const newCases: (typeof comicCases.$inferInsert)[] = [];

    cases.forEach((item, index) => {
      const record = asRecord(item);
      const sourceProject = num(record.project_id, 0);
      const projectId = projectMap.get(sourceProject);
      const title = str(record.title);
      const mediaUrl = str(record.media_url);
      if (!projectId) {
        skipped += 1;
        warnings.push(`案例「${title || index + 1}」引用的项目 ${sourceProject || "（空）"} 不存在，已跳过`);
        return;
      }
      const caseKey = `${projectId}::${title}::${mediaUrl}`;
      if (caseKeys.has(caseKey)) {
        skipped += 1;
        return;
      }
      caseKeys.add(caseKey);
      newCases.push({
        projectId,
        title: title.slice(0, 128),
        type: str(record.type, "image") === "video" ? "video" : "image",
        mediaUrl,
        coverUrl: str(record.cover_url),
        sort: Math.round(num(record.sort, 0)),
      });
    });

    if (newCases.length) await tx.insert(comicCases).values(newCases);

    return {
      categories: newCategories.length,
      projects: newProjects.length,
      cases: newCases.length,
      skipped,
      warnings,
    };
  });
}

/* ------------------------------- system config ---------------------------- */

type ConfigDef = { key: string; label: string; group: string; type: string; remark?: string };

const CONFIG_DEFS: ConfigDef[] = [
  { key: "brand_name", label: "站点名称", group: "品牌", type: "text" },
  { key: "logo_text", label: "Logo 文字", group: "品牌", type: "text" },
  { key: "logo_url", label: "Logo 图片", group: "品牌", type: "image" },
  { key: "browser_title", label: "浏览器标题", group: "品牌", type: "text" },
  { key: "favicon_url", label: "站点图标", group: "品牌", type: "image" },
  { key: "brand_subtitle", label: "品牌副标题", group: "品牌", type: "text" },
  { key: "footer_name", label: "页脚名称", group: "品牌", type: "text" },
  { key: "home_hero_title", label: "首页主标题", group: "首页", type: "text" },
  { key: "home_hero_subtitle", label: "首页副标题", group: "首页", type: "textarea" },
  { key: "home_hero_features", label: "首页特性", group: "首页", type: "textarea" },
  { key: "home_search_placeholder", label: "搜索占位", group: "首页", type: "text" },
  { key: "home_bg_url", label: "首页背景", group: "首页", type: "image" },
  { key: "home_demo_video_url", label: "演示视频", group: "首页", type: "text" },
  { key: "customer_service_title", label: "客服标题", group: "客服", type: "text" },
  { key: "customer_service_desc", label: "客服说明", group: "客服", type: "textarea" },
  { key: "customer_service_wechat", label: "客服微信", group: "客服", type: "text" },
  { key: "customer_service_qrcode", label: "客服二维码", group: "客服", type: "image" },
  { key: "share_title", label: "分享标题", group: "分享", type: "text" },
  { key: "share_cover_url", label: "分享封面", group: "分享", type: "image" },
  { key: "provider_discount_name", label: "折扣模型名称", group: "模型", type: "text" },
  { key: "provider_discount_label", label: "折扣模型标签", group: "模型", type: "text" },
  { key: "provider_jimeng_name", label: "即梦模型名称", group: "模型", type: "text" },
  { key: "provider_jimeng_label", label: "即梦模型标签", group: "模型", type: "text" },
  { key: "provider_full_video_name", label: "完整视频模型名称", group: "模型", type: "text" },
  { key: "provider_full_video_label", label: "完整视频模型标签", group: "模型", type: "text" },
  { key: "download_note", label: "下载页说明", group: "客户端下载", type: "textarea" },
  { key: "download_windows_url", label: "Windows 客户端地址", group: "客户端下载", type: "text" },
  { key: "download_mac_url", label: "macOS 客户端地址", group: "客户端下载", type: "text" },
  { key: "download_android_url", label: "Android 安装包地址", group: "客户端下载", type: "text" },
  { key: "download_ios_url", label: "iOS 下载地址", group: "客户端下载", type: "text" },
  { key: "point_value_cents", label: "点数单价（分）", group: "交易", type: "number" },
  {
    key: "ai.budget_run_cents",
    label: "单 Run 成本上限（分）",
    group: "模型",
    type: "number",
    remark: "0 表示不限。LLM/视觉/ASR 累计成本超过该值后，本次运行不再调用模型。",
  },
  {
    key: "ai.budget_user_daily_cents",
    label: "单用户每日成本上限（分）",
    group: "模型",
    type: "number",
    remark: "0 表示不限。按自然日累计 model_calls 成本，超限后当天拒绝新的模型调用。",
  },
  {
    key: "storage.enabled",
    label: "启用对象存储",
    group: "oss",
    type: "boolean",
    remark: "关闭或配置不完整时新上传自动落本地磁盘。",
  },
  {
    key: "storage.endpoint",
    label: "Endpoint",
    group: "oss",
    type: "text",
    remark: "S3 兼容地址，如 https://s3.us-east-1.amazonaws.com、https://<account>.r2.cloudflarestorage.com、https://oss-cn-hangzhou.aliyuncs.com。",
  },
  { key: "storage.region", label: "Region", group: "oss", type: "text", remark: "R2 填 auto；OSS/S3 填对应地域。" },
  { key: "storage.bucket", label: "Bucket", group: "oss", type: "text" },
  { key: "storage.access_key_id", label: "AccessKey ID", group: "oss", type: "text" },
  { key: "storage.secret_access_key", label: "Secret Access Key", group: "oss", type: "password", remark: "仅服务端读取，不会下发到前台。" },
  {
    key: "storage.force_path_style",
    label: "Path-style 访问",
    group: "oss",
    type: "boolean",
    remark: "MinIO 需开启；AWS S3 可关闭使用虚拟主机风格。",
  },
  {
    key: "storage.public_base_url",
    label: "公开访问域名",
    group: "oss",
    type: "text",
    remark: "可选。填写 CDN/自定义域名时直接拼公开地址；留空则用签名地址。",
  },
  { key: "storage.key_prefix", label: "对象前缀", group: "oss", type: "text", remark: "例如 manju，便于同 bucket 多环境隔离。" },
  { key: "storage.signed_url_ttl", label: "签名有效期（秒）", group: "oss", type: "number", remark: "默认 3600，60–604800。" },
  {
    key: "storage.original_retention_days",
    label: "原始文件保留天数",
    group: "oss",
    type: "number",
    remark: "默认 90；0 表示永久保留，清理任务只删到期原始文件。",
  },
  {
    key: "storage.final_retention_days",
    label: "成品保留天数",
    group: "oss",
    type: "number",
    remark: "默认 0（永久）。",
  },
];

export async function systemConfig() {
  const rows = await db.select().from(siteSettings);
  const map = new Map(rows.map((row) => [row.key, row.value]));
  const result: Record<string, unknown> = {};
  CONFIG_DEFS.forEach((def, index) => {
    result[def.key] = {
      config_key: def.key,
      config_label: def.label,
      config_value: map.get(def.key) ?? "",
      value_type: def.type,
      group_name: def.group,
      remark: def.remark ?? "",
      sort: index + 1,
    };
  });
  return result;
}

export async function saveSystemConfig(input: Record<string, unknown>) {
  const configs = asRecord(input.configs);
  const keys = Object.keys(configs);
  for (const key of keys) {
    const value = str(configs[key]);
    await db
      .insert(siteSettings)
      .values({ key, value, updateTime: new Date() })
      .onConflictDoUpdate({ target: siteSettings.key, set: { value, updateTime: new Date() } });
  }
  if (keys.some((key) => key.startsWith("storage."))) invalidateStorageConfig();
  if (keys.some((key) => key.startsWith("ai.budget"))) invalidateAiBudgetConfig();
  return { updated: keys.length };
}

/* ------------------------------ storage admin ----------------------------- */

export async function getStorageStatus() {
  return storageStatus();
}

export async function runStorageCleanup(input: Record<string, unknown>) {
  const limit = Math.round(num(input.limit, 100));
  return cleanupExpiredObjects({ limit });
}

export async function runStorageMigration(input: Record<string, unknown>) {
  return migrateLocalUploadsToS3({
    dryRun: input.dry_run === undefined ? true : num(input.dry_run, 1) !== 0,
    limit: Math.round(num(input.limit, 100)),
    deleteLocal: num(input.delete_local, 0) !== 0,
  });
}

export async function uploadSystemAsset(form: FormData) {
  const file = form.get("file");
  if (!(file instanceof File)) throw new ManageError("请选择文件");
  return { url: await saveUploadedMedia(file, "system", 20 * 1024 * 1024) };
}

/* --------------------------------- api configs ---------------------------- */

/** 参数映射既接受表单里的 JSON 文本，也接受直接提交的对象。 */
function parseParams(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  const text = str(value);
  if (!text) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("not object");
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new ManageError("参数映射需为 JSON 对象");
  }
}

type ApiMethodRef = {
  id: number;
  key: string;
  name: string;
  type: string;
  status: number;
  apiConfigId: number | null;
};

async function apiMethodsUsingConfig(configId: number): Promise<ApiMethodRef[]> {
  const [boundRows, routedRows] = await Promise.all([
    db
      .select({
        id: apiMethods.id,
        key: apiMethods.key,
        name: apiMethods.name,
        type: apiMethods.type,
        status: apiMethods.status,
      })
      .from(apiMethods)
      .where(eq(apiMethods.apiConfigId, configId)),
    db
      .select({
        id: apiMethods.id,
        key: apiMethods.key,
        name: apiMethods.name,
        type: apiMethods.type,
        status: apiMethods.status,
      })
      .from(apiMethods)
      .innerJoin(apiMethodConfigs, eq(apiMethodConfigs.methodId, apiMethods.id))
      .where(and(eq(apiMethodConfigs.configId, configId), eq(apiMethodConfigs.status, 1))),
  ]);
  const refs = new Map<number, ApiMethodRef>();
  for (const row of [...boundRows, ...routedRows]) {
    if (!refs.has(row.id)) refs.set(row.id, { ...row, apiConfigId: configId });
  }
  return [...refs.values()].sort((a, b) => a.id - b.id);
}

function apiMethodRefsLabel(methods: ApiMethodRef[]): string {
  return methods.map((method) => `${method.name}（${method.key}）`).join("、");
}

export async function listApiConfigs() {
  const [rows, methodRows, routeRows, observability] = await Promise.all([
    db.select().from(apiConfigs).orderBy(desc(apiConfigs.id)),
    db
      .select({
        id: apiMethods.id,
        key: apiMethods.key,
        name: apiMethods.name,
        status: apiMethods.status,
        apiConfigId: apiMethods.apiConfigId,
      })
      .from(apiMethods)
      .orderBy(apiMethods.id),
    db
      .select({
        methodId: apiMethodConfigs.methodId,
        configId: apiMethodConfigs.configId,
        status: apiMethodConfigs.status,
      })
      .from(apiMethodConfigs)
      .orderBy(asc(apiMethodConfigs.priority), asc(apiMethodConfigs.id)),
    getApiObservabilityStats(30),
  ]);
  const storedCredentials = await providerCredentialProviders(rows.map((row) => row.provider));
  const methodById = new Map(methodRows.map((method) => [method.id, method]));
  type UsageEntry = {
    id: number;
    key: string;
    name: string;
    enabled: boolean;
    via: "bound" | "route" | "both";
    primary: boolean;
    route_enabled: boolean;
  };
  const usage = new Map<number, Map<number, UsageEntry>>();
  const addUsage = (configId: number, entry: UsageEntry) => {
    const bucket = usage.get(configId) ?? new Map<number, UsageEntry>();
    bucket.set(entry.id, entry);
    usage.set(configId, bucket);
  };
  for (const method of methodRows) {
    if (method.apiConfigId === null) continue;
    addUsage(method.apiConfigId, {
      id: method.id,
      key: method.key,
      name: method.name,
      enabled: method.status === 1,
      via: "bound",
      primary: true,
      route_enabled: true,
    });
  }
  for (const route of routeRows) {
    const method = methodById.get(route.methodId);
    if (!method) continue;
    const bucket = usage.get(route.configId);
    const existing = bucket?.get(method.id);
    if (existing) {
      existing.via = existing.via === "bound" ? "both" : "route";
      existing.route_enabled = route.status === 1;
      existing.primary = method.apiConfigId === route.configId;
      continue;
    }
    addUsage(route.configId, {
      id: method.id,
      key: method.key,
      name: method.name,
      enabled: method.status === 1,
      via: "route",
      primary: method.apiConfigId === route.configId,
      route_enabled: route.status === 1,
    });
  }
  return rows.map((row) => {
    const config = asRecord(row.config);
    return {
      id: row.id,
      name: row.name,
      provider: row.provider,
      scene: str(config.scene),
      endpoint: row.baseUrl,
      api_key: storedCredentials.has(row.provider) || row.apiKey ? "********" : "",
      has_api_key: storedCredentials.has(row.provider) || Boolean(row.apiKey.trim()),
      model: row.model,
      status: row.status,
      priority: num(config.priority, 0),
      extra: str(config.extra),
      protocol: str(config.protocol),
      params: config.params ? JSON.stringify(config.params) : "",
      workspace_id: str(config.workspace_id),
      used_by_methods: [...(usage.get(row.id)?.values() ?? [])],
      stats: observability.byConfig[String(row.id)] ?? emptyObservabilityStat(),
    };
  });
}

export async function updateApiConfigPriority(id: number, priorityInput: unknown) {
  const priority = Math.round(Number(priorityInput));
  if (!Number.isFinite(priority) || priority < -100000 || priority > 100000) {
    throw new ManageError("优先级必须是 -100000 到 100000 的整数");
  }
  const [row] = await db.select().from(apiConfigs).where(eq(apiConfigs.id, id)).limit(1);
  if (!row) throw new ManageError("配置不存在", 404, 404);
  const config = { ...asRecord(row.config), priority };
  const [updated] = await db
    .update(apiConfigs)
    .set({ config, updateTime: new Date() })
    .where(eq(apiConfigs.id, id))
    .returning();
  if (!updated) throw new ManageError("更新优先级失败", 500, 500);
  return { id: updated.id, priority };
}

const VENDOR_OPEN_URL_PREFIX = "vendor.open_url.";

function validVendorOpenUrl(value: string): boolean {
  if (!value || value.length > 500) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/** 厂商开放平台地址覆盖值：后台可改，未覆盖时由前端内置地址兜底。 */
export async function listVendorOpenUrls() {
  const [rows, credentials] = await Promise.all([
    db
      .select({ key: siteSettings.key, value: siteSettings.value })
      .from(siteSettings)
      .where(like(siteSettings.key, `${VENDOR_OPEN_URL_PREFIX}%`)),
    db.select({ provider: providerCredentials.provider }).from(providerCredentials),
  ]);
  const vendor_urls: Record<string, string> = {};
  const vendor_keys: Record<string, boolean> = {};
  for (const row of rows) {
    const vendor = row.key.slice(VENDOR_OPEN_URL_PREFIX.length);
    const url = row.value.trim();
    if (vendor && validVendorOpenUrl(url)) vendor_urls[vendor] = url;
  }
  for (const row of credentials) vendor_keys[vendorLabelForProvider(row.provider)] = true;
  return { vendor_urls, vendor_keys };
}

export async function updateVendorOpenUrl(input: Record<string, unknown>) {
  const vendor = str(input.vendor).trim();
  if (!vendor) throw new ManageError("缺少厂商名称");
  if (vendor.length > 64) throw new ManageError("厂商名称过长");
  const key = `${VENDOR_OPEN_URL_PREFIX}${vendor}`;
  const rawUrl = str(input.open_url ?? input.openUrl ?? input.url).trim();
  if (!rawUrl) {
    await db.delete(siteSettings).where(eq(siteSettings.key, key));
    return { vendor, open_url: "", overridden: false };
  }
  if (!validVendorOpenUrl(rawUrl)) {
    throw new ManageError("开放平台地址格式不正确，请填写 http:// 或 https:// 开头的完整地址");
  }
  await db
    .insert(siteSettings)
    .values({ key, value: rawUrl, updateTime: new Date() })
    .onConflictDoUpdate({
      target: siteSettings.key,
      set: { value: rawUrl, updateTime: new Date() },
    });
  return { vendor, open_url: rawUrl, overridden: true };
}

export async function updateVendorApiKey(input: Record<string, unknown>) {
  const vendor = str(input.vendor).trim();
  const apiKey = str(input.api_key).trim();
  if (!vendor) throw new ManageError("缺少厂商名称");
  if (!apiKey) throw new ManageError("请填写 API Key");
  const rows = await db
    .select({ id: apiConfigs.id, provider: apiConfigs.provider })
    .from(apiConfigs);
  const requestedProviders = Array.isArray(input.provider_codes)
    ? input.provider_codes.map((item) => str(item).trim()).filter(Boolean)
    : [];
  const knownProviders = [...new Set(rows
    .map((row) => row.provider)
    .filter((provider) => vendorLabelForProvider(provider) === vendor))];
  const providers = [...new Set(requestedProviders.length ? requestedProviders : knownProviders)];
  if (!providers.length) throw new ManageError("未找到该服务商对应的模型接入", 404, 404);
  if (providers.some((provider) => vendorLabelForProvider(provider) !== vendor)) {
    throw new ManageError("服务商与模型接入不匹配");
  }
  await saveProviderApiKeys(providers, apiKey);
  return {
    vendor,
    providers: providers.length,
    updated: rows.filter((row) => providers.includes(row.provider)).length,
  };
}

export type ApiConfigTestResult = {
  ok: boolean;
  reachable: boolean;
  httpStatus: number;
  latencyMs: number;
  message: string;
  checkedAt: string;
};

/** WebSocket 渠道（如 CosyVoice）只做握手与鉴权探测，不发送合成任务。 */
async function testWebSocketEndpoint(
  url: URL,
  apiKey: string,
  checkedAt: string,
): Promise<ApiConfigTestResult> {
  const Ctor = (
    globalThis as {
      WebSocket?: new (url: string, init?: { headers?: Record<string, string> }) => WebSocket;
    }
  ).WebSocket;
  if (!Ctor) {
    return {
      ok: false,
      reachable: false,
      httpStatus: 0,
      latencyMs: 0,
      message: "当前运行环境不支持 WebSocket 连接测试",
      checkedAt,
    };
  }
  const started = Date.now();
  return new Promise<ApiConfigTestResult>((resolve) => {
    let settled = false;
    let socket: WebSocket | null = null;
    const settle = (result: Omit<ApiConfigTestResult, "latencyMs" | "checkedAt">) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket?.close();
      } catch {
        // 仅探测握手，忽略关闭异常
      }
      resolve({ ...result, latencyMs: Date.now() - started, checkedAt });
    };
    const timer = setTimeout(
      () => settle({ ok: false, reachable: false, httpStatus: 0, message: "连接超时（8 秒）" }),
      8000,
    );
    try {
      const headers: Record<string, string> = {};
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      socket = new Ctor(url.toString(), { headers });
      socket.binaryType = "arraybuffer";
    } catch (cause) {
      settle({
        ok: false,
        reachable: false,
        httpStatus: 0,
        message: `连接失败：${cause instanceof Error ? cause.message : "WebSocket 初始化失败"}`,
      });
      return;
    }
    socket.onopen = () => {
      settle({
        ok: true,
        reachable: true,
        httpStatus: 101,
        message: "连接成功（WebSocket 握手通过）",
      });
    };
    socket.onerror = () => {
      settle({
        ok: false,
        reachable: false,
        httpStatus: 0,
        message: "连接失败：网络不可达或握手被拒绝",
      });
    };
    socket.onclose = (event) => {
      if (event.code === 1006) {
        settle({
          ok: false,
          reachable: false,
          httpStatus: 0,
          message: "连接失败：网络不可达或域名无法解析",
        });
        return;
      }
      const reason = event.reason ? `：${String(event.reason).slice(0, 80)}` : "";
      settle({
        ok: false,
        reachable: true,
        httpStatus: 0,
        message: `连接已关闭（代码 ${event.code}${reason}）`,
      });
    };
  });
}

export async function testApiConfigConnection(id: number): Promise<ApiConfigTestResult> {
  const [row] = await db.select().from(apiConfigs).where(eq(apiConfigs.id, id)).limit(1);
  if (!row) throw new ManageError("配置不存在", 404, 404);
  const checkedAt = new Date().toISOString();
  const endpoint = row.baseUrl.trim();
  if (!endpoint) {
    return {
      ok: false,
      reachable: false,
      httpStatus: 0,
      latencyMs: 0,
      message: "接口地址为空，无法测试",
      checkedAt,
    };
  }
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return {
      ok: false,
      reachable: false,
      httpStatus: 0,
      latencyMs: 0,
      message: "接口地址不是合法的 URL",
      checkedAt,
    };
  }
  if (url.protocol === "ws:" || url.protocol === "wss:") {
    return testWebSocketEndpoint(url, await resolveProviderApiKey(row.provider, row.apiKey), checkedAt);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return {
      ok: false,
      reachable: false,
      httpStatus: 0,
      latencyMs: 0,
      message: "接口地址仅支持 http/https/ws/wss",
      checkedAt,
    };
  }
  const started = Date.now();
  try {
    const headers: Record<string, string> = { Accept: "application/json" };
    const apiKey = await resolveProviderApiKey(row.provider, row.apiKey);
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const response = await fetch(url.toString(), {
      method: "GET",
      headers,
      redirect: "follow",
      signal: AbortSignal.timeout(8000),
    });
    const latencyMs = Date.now() - started;
    try {
      await response.body?.cancel();
    } catch {
      // 仅探测连通性，忽略响应体释放异常
    }
    if (response.ok) {
      return {
        ok: true,
        reachable: true,
        httpStatus: response.status,
        latencyMs,
        message: `连接成功（HTTP ${response.status}）`,
        checkedAt,
      };
    }
    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        reachable: true,
        httpStatus: response.status,
        latencyMs,
        message: `已连通但鉴权失败（HTTP ${response.status}），请检查 API Key`,
        checkedAt,
      };
    }
    if (response.status === 404 || response.status === 405) {
      return {
        ok: false,
        reachable: true,
        httpStatus: response.status,
        latencyMs,
        message: `接口可达，但返回 HTTP ${response.status}，请核对接口地址或请求方法`,
        checkedAt,
      };
    }
    if (response.status === 400 || response.status === 422) {
      return {
        ok: true,
        reachable: true,
        httpStatus: response.status,
        latencyMs,
        message: `接口地址可达（HTTP ${response.status}）。服务商拒绝了不带业务参数的连通性请求；模型与密钥需通过真实业务请求验证。`,
        checkedAt,
      };
    }
    return {
      ok: false,
      reachable: true,
      httpStatus: response.status,
      latencyMs,
      message: `接口返回 HTTP ${response.status}`,
      checkedAt,
    };
  } catch (cause) {
    const latencyMs = Date.now() - started;
    const name = cause instanceof Error ? cause.name : "";
    const timeout = name === "TimeoutError" || name === "AbortError";
    return {
      ok: false,
      reachable: false,
      httpStatus: 0,
      latencyMs,
      message: timeout ? "连接超时（8 秒）" : "连接失败：网络不可达或域名无法解析",
      checkedAt,
    };
  }
}

export async function saveApiConfig(input: Record<string, unknown>, id = 0) {
  const provider = str(input.provider);
  const suppliedApiKey = str(input.api_key).trim();
  const [existing] = id > 0
    ? await db.select().from(apiConfigs).where(eq(apiConfigs.id, id)).limit(1)
    : [];
  if (id > 0 && !existing) throw new ManageError("模型接入不存在", 404, 404);
  if (suppliedApiKey) {
    try {
      await saveProviderApiKeys([provider], suppliedApiKey);
    } catch (cause) {
      throw new ManageError(cause instanceof Error ? cause.message : "服务商 API Key 保存失败");
    }
  } else if (existing?.apiKey.trim()) {
    // One-time compatibility: move a legacy per-model key into the shared encrypted record.
    try {
      await saveProviderApiKeys([existing.provider], existing.apiKey.trim());
    } catch (cause) {
      throw new ManageError(cause instanceof Error ? cause.message : "旧 API Key 迁移失败");
    }
  }
  const values = {
    name: str(input.name) || "未命名配置",
    provider,
    baseUrl: str(input.endpoint),
    apiKey: "",
    model: str(input.model),
    status: num(input.status, 1) === 0 ? 0 : 1,
    remark: str(input.remark),
    config: {
      scene: str(input.scene),
      priority: Math.round(num(input.priority, 0)),
      extra: str(input.extra),
      protocol: str(input.protocol).slice(0, 32),
      params: parseParams(input.params),
      workspace_id: str(input.workspace_id),
    },
    updateTime: new Date(),
  };

  if (id > 0) {
    const refs = await apiMethodsUsingConfig(id);
    const enabledRefs = refs.filter((method) => method.status === 1);
    const incompatibleRefs = refs.filter(
      (method) => !isApiMethodSceneCompatible(method.type, values.config.scene),
    );
    if (incompatibleRefs.length) {
      throw new ManageError(
        `该接口配置的场景与接口方法（${apiMethodRefsLabel(incompatibleRefs)}）类型不匹配，无法保存`,
        409,
        409,
      );
    }
    if (enabledRefs.length && values.status === 0) {
      throw new ManageError(
        `该接口配置正被启用的接口方法引用（${apiMethodRefsLabel(enabledRefs)}），请先停用或更换接口方法绑定`,
        409,
        409,
      );
    }
    if (enabledRefs.length && !values.baseUrl.trim()) {
      throw new ManageError(
        `该接口配置正被启用的接口方法引用（${apiMethodRefsLabel(enabledRefs)}），接口地址不能为空`,
        409,
        409,
      );
    }
    const [row] = await db.update(apiConfigs).set(values).where(eq(apiConfigs.id, id)).returning();
    if (!row) throw new ManageError("配置不存在", 404, 404);
    return { id: row.id };
  }
  const [row] = await db.insert(apiConfigs).values(values).returning();
  if (!row) throw new ManageError("创建配置失败", 500, 500);
  return { id: row.id };
}

export async function deleteApiConfig(id: number) {
  const refs = await apiMethodsUsingConfig(id);
  const enabledRefs = refs.filter((method) => method.status === 1);
  if (enabledRefs.length) {
    throw new ManageError(
      `该接口配置正被启用的接口方法引用（${apiMethodRefsLabel(enabledRefs)}），请先停用或更换接口方法绑定后再删除`,
      409,
      409,
    );
  }
  await db.delete(apiConfigs).where(eq(apiConfigs.id, id));
  return { id };
}
