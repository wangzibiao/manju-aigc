import { and, desc, eq } from "drizzle-orm";
import sharp from "sharp";

import {
  QA_CHECK_LABELS,
  buildQaReport,
  summarizeQa,
  specQaCheck,
  visionQaChecks,
  type ImageQaCheck,
  type ImageQaReport,
  type ProductionDeliverable,
  type QaCheckId,
  type QaSummaryStatus,
} from "@/lib/image-qa";
import { channelSpecIdForPlatform } from "@/lib/channel-specs";
import { isDetailImageScreen, type DetailPage } from "@/lib/product-detail-pages";
import { deliveryUrlFor, type MainImageSuite } from "@/lib/product-main-images";
import { chatCompletion, optionalScene, parseJsonLoose } from "@/server/ai";
import { db } from "@/server/db";
import { deliverables } from "@/server/db/schema";
import {
  DETAIL_PAGE_RECIPE,
  getDetailPage,
  setDetailScreenQa,
} from "@/server/production/detail-pages";
import { validateChannelImages } from "@/server/channel-specs";
import {
  MAIN_IMAGE_SUITE_RECIPE,
  getMainImageSuite,
  setMainImageShotQa,
} from "@/server/production/main-images";
import { loadMediaBuffer } from "@/server/production/media";
import { absoluteMediaUrls } from "@/server/storage";

export type QaTarget = "main" | "detail";

const DELIVERABLE_TYPE: Record<QaTarget, "image_set" | "detail_page"> = {
  main: "image_set",
  detail: "detail_page",
};

const RECIPE_KEY: Record<QaTarget, string> = {
  main: MAIN_IMAGE_SUITE_RECIPE,
  detail: DETAIL_PAGE_RECIPE,
};

const QA_PROMPT = [
  "你是电商图片质检助手。第一张是商家提供的商品原始素材，第二张是待质检的生成图。",
  "请检查：1) 生成图是否保持同一商品（款式/颜色/材质/结构/数量）；2) 画面内文字是否完整可读，无乱码、错字、缺字；3) 若出现人物或手部，检查多指、肢体畸变、面部扭曲；4) 是否存在影响销售的明显瑕疵。",
  "画面没有人物时 person.present 返回 false。只输出 JSON，不要 Markdown：",
  '{"consistency":{"passed":true,"score":0-100,"issues":[]},"text":{"passed":true,"issues":[]},"person":{"present":false,"passed":true,"issues":[]},"note":"一句话结论"}',
].join("\n");

const QA_PROMPT_NO_REFERENCE = [
  "你是电商图片质检助手。只有一张待质检的生成图，请检查：",
  "1) 画面内文字是否完整可读，无乱码、错字、缺字；2) 若出现人物或手部，检查多指、肢体畸变、面部扭曲；3) 是否存在影响销售的明显瑕疵。",
  "画面没有人物时 person.present 返回 false。只输出 JSON，不要 Markdown：",
  '{"text":{"passed":true,"issues":[]},"person":{"present":false,"passed":true,"issues":[]},"note":"一句话结论"}',
].join("\n");

function httpError(message: string, status: 400 | 404 = 400): Error {
  return Object.assign(new Error(message), { status });
}

function seconds(value: Date | null): number {
  return value ? Math.floor(value.getTime() / 1000) : 0;
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function toDeliverable(row: typeof deliverables.$inferSelect): ProductionDeliverable {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    status: row.status,
    qa_status: row.qaStatus as QaSummaryStatus,
    qa_report: recordOf(row.qaReport),
    update_time: seconds(row.updateTime),
  };
}

function qaPassed(status: string): boolean {
  return status === "passed" || status === "waived";
}

async function fetchDeliverable(
  userId: number,
  runId: number,
  target: QaTarget,
): Promise<typeof deliverables.$inferSelect | null> {
  const [row] = await db
    .select()
    .from(deliverables)
    .where(
      and(
        eq(deliverables.userId, userId),
        eq(deliverables.runId, runId),
        eq(deliverables.type, DELIVERABLE_TYPE[target]),
      ),
    )
    .orderBy(desc(deliverables.id))
    .limit(1);
  return row ?? null;
}

export async function getProductionDeliverable(
  userId: number,
  target: QaTarget,
  runId?: number | null,
): Promise<ProductionDeliverable | null> {
  if (!runId) return null;
  const row = await fetchDeliverable(userId, runId, target);
  return row ? toDeliverable(row) : null;
}

type UpsertInput = {
  userId: number;
  runId: number;
  target: QaTarget;
  title: string;
  spec: Record<string, unknown>;
  assets: unknown[];
  channel: string;
  qaStatus: QaSummaryStatus;
  qaReport: Record<string, unknown>;
};

async function upsertDeliverable(input: UpsertInput): Promise<ProductionDeliverable> {
  const existing = await fetchDeliverable(input.userId, input.runId, input.target);
  const status = existing?.status === "ready" && qaPassed(input.qaStatus) ? "ready" : "draft";
  const values = {
    title: input.title,
    spec: input.spec,
    assets: input.assets,
    channel: input.channel,
    qaStatus: input.qaStatus,
    qaReport: input.qaReport,
    status,
    updateTime: new Date(),
  };
  if (existing) {
    const [row] = await db
      .update(deliverables)
      .set(values)
      .where(eq(deliverables.id, existing.id))
      .returning();
    if (!row) throw httpError("成品台账更新失败");
    return toDeliverable(row);
  }
  const [row] = await db
    .insert(deliverables)
    .values({
      userId: input.userId,
      runId: input.runId,
      type: DELIVERABLE_TYPE[input.target],
      meta: { recipe: RECIPE_KEY[input.target], qa: "auto" },
      ...values,
    })
    .returning();
  if (!row) throw httpError("成品台账写入失败");
  return toDeliverable(row);
}

async function inspectImage(input: {
  userId: number;
  runId?: number | null;
  assetUrl: string;
  referenceUrl: string;
  expectedWidth: number;
  expectedHeight: number;
}): Promise<ImageQaReport> {
  const checks: ImageQaCheck[] = [];

  try {
    const metadata = await sharp(await loadMediaBuffer(input.assetUrl)).metadata();
    checks.push(
      specQaCheck({
        width: metadata.width ?? 0,
        height: metadata.height ?? 0,
        expectedWidth: input.expectedWidth,
        expectedHeight: input.expectedHeight,
      }),
    );
  } catch {
    checks.push({
      id: "spec",
      label: QA_CHECK_LABELS.spec,
      status: "failed",
      score: null,
      note: "图片无法读取或解码失败",
    });
  }

  const hasReference = Boolean(input.referenceUrl);
  let vision: Record<string, unknown> | null = null;
  try {
    const [generated, reference] = await absoluteMediaUrls(
      hasReference ? [input.assetUrl, input.referenceUrl] : [input.assetUrl],
    );
    const content: Record<string, unknown>[] = [
      { type: "text", text: hasReference ? QA_PROMPT : QA_PROMPT_NO_REFERENCE },
    ];
    if (hasReference && reference) {
      content.push({ type: "image_url", image_url: { url: reference } });
    }
    content.push({ type: "image_url", image_url: { url: generated } });

    vision = await optionalScene(
      "vision_analyze",
      async (config, report) => {
        const raw = await chatCompletion(
          config,
          [
            { role: "system", content: "你是电商图片质检助手，只输出 JSON，不要输出 Markdown。" },
            { role: "user", content },
          ],
          { json: true, temperature: 0.1, onUsage: report },
        );
        return recordOf(parseJsonLoose(raw));
      },
      {
        userId: input.userId,
        capability: "vision.analyze",
        runId: input.runId ?? null,
      },
    );
  } catch (cause) {
    const note =
      cause instanceof Error ? `视觉检查失败：${cause.message.slice(0, 120)}` : "视觉检查失败";
    const failed = (id: QaCheckId): ImageQaCheck => ({
      id,
      label: QA_CHECK_LABELS[id],
      status: "failed",
      score: null,
      note,
    });
    if (hasReference) checks.push(failed("consistency"));
    else
      checks.push({
        id: "consistency",
        label: QA_CHECK_LABELS.consistency,
        status: "skipped",
        score: null,
        note: "缺少商品参考图，无法比对一致性",
      });
    checks.push(failed("text"), failed("person"));
    return buildQaReport(checks);
  }

  checks.push(...visionQaChecks(vision, hasReference));
  const modelNote =
    vision && typeof vision.note === "string" ? vision.note.trim().slice(0, 200) : "";
  return buildQaReport(checks, modelNote);
}

/** 图文包等新生产线复用同一套图片质检逻辑。 */
export async function inspectProductionImage(input: {
  userId: number;
  runId?: number | null;
  assetUrl: string;
  referenceUrl: string;
  expectedWidth: number;
  expectedHeight: number;
}): Promise<ImageQaReport> {
  return inspectImage(input);
}

export type QaResult = {
  suite?: MainImageSuite;
  page?: DetailPage;
  deliverable: ProductionDeliverable;
  report: ImageQaReport;
};

export async function syncMainImageDeliverable(
  userId: number,
  suite: MainImageSuite,
): Promise<ProductionDeliverable> {
  const items = suite.shots
    .filter((shot) => shot.asset_url)
    .map((shot) => ({
      key: shot.key,
      role: shot.role,
      url: deliveryUrlFor(shot),
      qa: shot.qa,
    }));
  // 汇总按全部镜头计算：未出图的镜头记为 pending，不能提前通过。
  const summary = summarizeQa(suite.shots.map((shot) => shot.qa));
  return upsertDeliverable({
    userId,
    runId: suite.run_id,
    target: "main",
    title: `${suite.product_name || "商品"} 主图套装`,
    spec: {
      recipe: MAIN_IMAGE_SUITE_RECIPE,
      platform: suite.platform,
      shot_count: suite.shots.length,
      expected_items: suite.shots.length,
    },
    assets: items.map(({ key, role, url }) => ({ key, role, url })),
    channel: channelSpecIdForPlatform(suite.platform, "main"),
    qaStatus: summary.status,
    qaReport: { summary, items },
  });
}

async function syncDetailDeliverable(
  userId: number,
  page: DetailPage,
): Promise<ProductionDeliverable> {
  const imageScreens = page.screens.filter((screen) => isDetailImageScreen(screen));
  const items = imageScreens
    .filter((screen) => screen.asset_url)
    .map((screen) => ({
      key: screen.key,
      kind: screen.kind,
      role: screen.role,
      url: screen.asset_url,
      qa: screen.qa,
    }));
  // 汇总按全部图片屏计算：未出图的屏记为 pending，不能提前通过。
  const summary = summarizeQa(imageScreens.map((screen) => screen.qa));
  return upsertDeliverable({
    userId,
    runId: page.run_id,
    target: "detail",
    title: `${page.product_name || "商品"} 详情页`,
    spec: {
      recipe: DETAIL_PAGE_RECIPE,
      platform: page.platform,
      screen_count: page.screens.length,
      expected_items: imageScreens.length,
    },
    assets: items.map(({ key, kind, url }) => ({ key, kind, url })),
    channel: channelSpecIdForPlatform(page.platform, "detail"),
    qaStatus: summary.status,
    qaReport: {
      summary,
      items,
      renders: page.renders.map((render) => ({
        width: render.width,
        height: render.height,
        url: render.url,
      })),
    },
  });
}

export async function runProductionQa(
  userId: number,
  productId: number,
  target: QaTarget,
  input: { run_id: number; key: string },
): Promise<QaResult> {
  if (target === "main") {
    const suite = await getMainImageSuite(userId, productId, input.run_id);
    if (!suite) throw httpError("主图方案不存在", 404);
    const shot = suite.shots.find((item) => item.key === input.key);
    if (!shot) throw httpError("镜头不存在，请刷新方案", 404);
    if (!shot.asset_url) throw httpError("请先生成该镜头图片");
    const report = await inspectImage({
      userId,
      runId: suite.run_id,
      assetUrl: deliveryUrlFor(shot),
      referenceUrl: suite.reference_urls[0] ?? "",
      expectedWidth: shot.width,
      expectedHeight: shot.height,
    });
    const updated = await setMainImageShotQa(userId, productId, suite.run_id, shot.key, report);
    const deliverable = await syncMainImageDeliverable(userId, updated);
    return { suite: updated, deliverable, report };
  }

  const page = await getDetailPage(userId, productId, input.run_id);
  if (!page) throw httpError("详情页方案不存在", 404);
  const screen = page.screens.find((item) => item.key === input.key);
  if (!screen) throw httpError("屏幕不存在，请刷新方案", 404);
  if (!isDetailImageScreen(screen)) throw httpError("模板文字屏无需图片 QA");
  if (!screen.asset_url) throw httpError("请先生成该屏幕图片");
  const report = await inspectImage({
    userId,
    runId: page.run_id,
    assetUrl: screen.asset_url,
    referenceUrl: page.reference_urls[0] ?? "",
    expectedWidth: screen.width,
    expectedHeight: screen.height,
  });
  const updated = await setDetailScreenQa(userId, productId, page.run_id, screen.key, report);
  const deliverable = await syncDetailDeliverable(userId, updated);
  return { page: updated, deliverable, report };
}

export async function waiveProductionQa(
  userId: number,
  productId: number,
  target: QaTarget,
  input: { run_id: number; key: string; reason: string },
): Promise<QaResult> {
  const reason = input.reason.trim().slice(0, 300);
  if (!reason) throw httpError("请填写人工豁免原因");

  const applyWaiver = (report: ImageQaReport | null): ImageQaReport => {
    if (!report) throw httpError("请先运行自动 QA，再人工豁免");
    return {
      ...report,
      status: "waived",
      note: `${report.note}；人工豁免：${reason}`.slice(0, 400),
      waiver: { user_id: userId, reason, at: Math.floor(Date.now() / 1000) },
    };
  };

  if (target === "main") {
    const suite = await getMainImageSuite(userId, productId, input.run_id);
    if (!suite) throw httpError("主图方案不存在", 404);
    const shot = suite.shots.find((item) => item.key === input.key);
    if (!shot) throw httpError("镜头不存在，请刷新方案", 404);
    const waived = applyWaiver(shot.qa);
    const updated = await setMainImageShotQa(userId, productId, suite.run_id, shot.key, waived);
    const deliverable = await syncMainImageDeliverable(userId, updated);
    return { suite: updated, deliverable, report: waived };
  }

  const page = await getDetailPage(userId, productId, input.run_id);
  if (!page) throw httpError("详情页方案不存在", 404);
  const screen = page.screens.find((item) => item.key === input.key);
  if (!screen) throw httpError("屏幕不存在，请刷新方案", 404);
  if (!isDetailImageScreen(screen)) throw httpError("模板文字屏无需图片 QA");
  const waived = applyWaiver(screen.qa);
  const updated = await setDetailScreenQa(userId, productId, page.run_id, screen.key, waived);
  const deliverable = await syncDetailDeliverable(userId, updated);
  return { page: updated, deliverable, report: waived };
}

export async function markProductionReady(
  userId: number,
  target: QaTarget,
  runId: number,
): Promise<ProductionDeliverable> {
  const row = await fetchDeliverable(userId, runId, target);
  if (!row) throw httpError("请先运行自动 QA");
  if (row.qaStatus === "pending") {
    throw httpError("还有图片未完成自动 QA，不能标记为可交付");
  }
  if (!qaPassed(row.qaStatus)) {
    throw httpError("自动 QA 未通过，不能标记为可交付；请处理问题或人工豁免");
  }
  const spec = recordOf(row.spec);
  const expected = Number(spec.expected_items ?? 0);
  const assets = Array.isArray(row.assets) ? row.assets : [];
  if (expected > 0 && assets.length < expected) {
    throw httpError(`图片未齐（${assets.length}/${expected}），不能标记为可交付`);
  }

  const platform = typeof spec.platform === "string" ? spec.platform : "";
  const channel = row.channel || channelSpecIdForPlatform(platform, target);
  const qaReport = recordOf(row.qaReport);
  const renders = Array.isArray(qaReport.renders) ? qaReport.renders : [];
  const urlsOf = (list: unknown[]): string[] =>
    list
      .map((item) => recordOf(item).url)
      .filter((url): url is string => typeof url === "string" && url.length > 0);
  // 主图套内含 1:1/3:4/16:9 多画幅裁切，渠道门禁只校验平台首图；详情校验长图。
  const urls =
    target === "detail" && renders.length ? urlsOf(renders) : urlsOf(assets).slice(0, 1);
  if (!urls.length) throw httpError("没有可校验的图片，不能标记为可交付");
  try {
    const validation = await validateChannelImages({ channel, urls });
    if (!validation.passed) {
      throw httpError(
        `渠道规格不合规（${validation.label}）：${validation.failures.slice(0, 3).join("；")}`.slice(
          0,
          300,
        ),
      );
    }
  } catch (cause) {
    if (cause instanceof Error && "status" in cause) throw cause;
    throw httpError(cause instanceof Error ? cause.message : "渠道规格校验失败");
  }

  const [updated] = await db
    .update(deliverables)
    .set({ status: "ready", updateTime: new Date() })
    .where(eq(deliverables.id, row.id))
    .returning();
  if (!updated) throw httpError("成品台账更新失败");
  return toDeliverable(updated);
}
