import { and, desc, eq } from "drizzle-orm";

import { buildChannelFileName, type ChannelSpec } from "@/lib/channel-specs";
import {
  buildExportCsv,
  buildExportManifest,
  buildExportNotice,
  exportTypeLabel,
  extensionOf,
  sanitizeExportSegment,
  uniqueZipName,
  type ExportFileKind,
  type ExportFileRecord,
  type ExportItemRecord,
} from "@/lib/export-package";
import type { ProductionDeliverable, QaSummaryStatus } from "@/lib/image-qa";
import { graphicArticleFromRecord, graphicArticleMarkdown } from "@/lib/product-graphic-pack";
import { createZip, type ZipEntry } from "@/lib/zip";
import { getChannelSpec } from "@/server/channel-specs";
import { db } from "@/server/db";
import { deliverables, runs } from "@/server/db/schema";
import { loadMediaBuffer } from "@/server/production/media";

export type DeliverableAsset = {
  key?: string;
  kind?: string;
  role?: string;
  url: string;
};

export type DeliverableRender = {
  width: number;
  height: number;
  url: string;
};

export type ProductDeliverable = ProductionDeliverable & {
  run_id: number;
  recipe: string;
  expected_items: number;
  assets: DeliverableAsset[];
  renders: DeliverableRender[];
};

export type DeliverableArchive = {
  fileName: string;
  buffer: Buffer;
  skipped: number;
};

export type DeliverableFilePlan = {
  name: string;
  data: Buffer;
  kind: ExportFileKind;
  role: string;
  source_url: string;
};

function httpError(message: string, status: 400 | 404 = 400): Error {
  return Object.assign(new Error(message), { status });
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function seconds(value: Date | null): number {
  return value ? Math.floor(value.getTime() / 1000) : 0;
}

function toAssets(value: unknown): DeliverableAsset[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => recordOf(item))
    .filter((item) => typeof item.url === "string" && item.url.trim())
    .map((item) => ({
      url: String(item.url),
      key: typeof item.key === "string" ? item.key : undefined,
      kind: typeof item.kind === "string" ? item.kind : undefined,
      role: typeof item.role === "string" ? item.role : undefined,
    }));
}

function toRenders(value: unknown): DeliverableRender[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => recordOf(item))
    .filter((item) => typeof item.url === "string" && Number(item.width) > 0)
    .map((item) => ({
      url: String(item.url),
      width: Number(item.width),
      height: Number(item.height) || 0,
    }));
}

function toProductDeliverable(
  row: typeof deliverables.$inferSelect,
  runId: number,
): ProductDeliverable {
  const report = recordOf(row.qaReport);
  const spec = recordOf(row.spec);
  return {
    id: row.id,
    run_id: runId,
    type: row.type,
    title: row.title,
    status: row.status,
    qa_status: row.qaStatus as QaSummaryStatus,
    qa_report: report,
    update_time: seconds(row.updateTime),
    recipe: typeof spec.recipe === "string" ? spec.recipe : "",
    expected_items: Number(spec.expected_items) || 0,
    assets: toAssets(row.assets),
    renders: toRenders(report.renders),
  };
}

export async function listProductDeliverables(
  userId: number,
  productId: number,
): Promise<ProductDeliverable[]> {
  const rows = await db
    .select({ deliverable: deliverables, runId: runs.id })
    .from(deliverables)
    .innerJoin(runs, eq(runs.id, deliverables.runId))
    .where(and(eq(runs.userId, userId), eq(runs.productId, productId)))
    .orderBy(desc(deliverables.updateTime), desc(deliverables.id))
    .limit(30);
  return rows.map((row) => toProductDeliverable(row.deliverable, row.runId));
}

async function fetchOwnedDeliverable(
  userId: number,
  productId: number,
  runId: number,
  type: string,
): Promise<typeof deliverables.$inferSelect> {
  const [row] = await db
    .select({ deliverable: deliverables })
    .from(deliverables)
    .innerJoin(runs, eq(runs.id, deliverables.runId))
    .where(
      and(
        eq(deliverables.runId, runId),
        eq(deliverables.type, type),
        eq(runs.userId, userId),
        eq(runs.productId, productId),
      ),
    )
    .limit(1);
  if (!row) throw httpError("成品不存在或尚未生成", 404);
  return row.deliverable;
}

function fallbackName(role: string, index: number, ext: string): string {
  return `${String(index).padStart(2, "0")}-${sanitizeExportSegment(role, "image", 40)}.${ext}`;
}

/**
 * 读取成品素材并生成 ZIP 内文件名：绑定渠道时按渠道规格命名规则生成，
 * 否则退回序号命名；article 成品追加 article.md。
 */
export async function buildDeliverableFilePlan(input: {
  row: typeof deliverables.$inferSelect;
  type: string;
  productTitle: string;
  channelSpec: ChannelSpec | null;
  date?: Date;
}): Promise<{ files: DeliverableFilePlan[]; skipped: number }> {
  const now = input.date ?? new Date();
  const spec = input.channelSpec;
  const used = new Set<string>();
  const files: DeliverableFilePlan[] = [];
  let skipped = 0;
  let index = 0;

  const push = async (
    url: string,
    kind: ExportFileKind,
    role: string,
    fallback: () => string,
  ) => {
    index += 1;
    const ext = extensionOf(url);
    const raw = spec
      ? buildChannelFileName(spec, {
          product: input.productTitle,
          index,
          ext,
          date: now,
        })
      : fallback();
    const name = uniqueZipName(raw, used);
    try {
      files.push({ name, data: await loadMediaBuffer(url), kind, role, source_url: url });
    } catch {
      skipped += 1;
    }
  };

  for (const asset of toAssets(input.row.assets)) {
    const role = asset.key || asset.kind || `图片 ${index + 1}`;
    await push(asset.url, "asset", role, () => fallbackName(role, index, extensionOf(asset.url)));
  }
  for (const render of toRenders(recordOf(input.row.qaReport).renders)) {
    const role = `${render.width} 宽长图`;
    await push(render.url, "render", role, () =>
      `long-${String(index).padStart(2, "0")}-${render.width}w.${extensionOf(render.url)}`,
    );
  }
  if (input.type === "article") {
    const article = graphicArticleFromRecord(recordOf(input.row.spec).article);
    if (article) {
      files.push({
        name: "article.md",
        data: Buffer.from(graphicArticleMarkdown(article), "utf8"),
        kind: "article",
        role: "种草长文",
        source_url: "",
      });
    }
  }
  return { files, skipped };
}

export async function buildDeliverableArchive(
  userId: number,
  productId: number,
  runId: number,
  type: string,
): Promise<DeliverableArchive> {
  const row = await fetchOwnedDeliverable(userId, productId, runId, type);
  const spec = row.channel ? await getChannelSpec(row.channel) : null;
  const now = new Date();
  const plan = await buildDeliverableFilePlan({
    row,
    type,
    productTitle: row.title,
    channelSpec: spec,
    date: now,
  });
  if (!plan.files.length) throw httpError("成品图片均不可读取，无法导出");

  const entries: ZipEntry[] = plan.files.map((file) => ({ name: file.name, data: file.data }));
  const files: ExportFileRecord[] = plan.files.map((file) => ({
    path: file.name,
    product: row.title,
    product_id: productId,
    type,
    type_label: exportTypeLabel(type),
    kind: file.kind,
    role: file.role,
    channel: spec?.id ?? row.channel,
    channel_label: spec?.label ?? row.channel,
    qa_status: row.qaStatus,
    status: row.status,
    source_url: file.source_url,
  }));
  if (plan.skipped) {
    entries.push({
      name: "_missing.txt",
      data: Buffer.from(`有 ${plan.skipped} 个文件读取失败，未包含在压缩包内。\n`, "utf8"),
    });
  }

  const item: ExportItemRecord = {
    product_id: productId,
    title: row.title,
    run_id: runId,
    deliverable_id: row.id,
    type,
    qa_status: row.qaStatus,
    status: row.status,
    channel: spec?.id ?? row.channel,
    channel_label: spec?.label ?? row.channel,
    asset_count: toAssets(row.assets).length,
    render_count: toRenders(recordOf(row.qaReport).renders).length,
  };
  entries.push({
    name: "manifest.json",
    data: Buffer.from(
      buildExportManifest({
        scope: "single",
        generatedAt: now,
        items: [item],
        files,
        skipped: plan.skipped,
      }),
      "utf8",
    ),
  });
  entries.push({ name: "清单.csv", data: Buffer.from(buildExportCsv(files), "utf8") });
  entries.push({
    name: "版权与AI标识说明.md",
    data: Buffer.from(
      buildExportNotice({
        scope: "single",
        generatedAt: now,
        scopeLabel: `成品 Run #${runId} · ${exportTypeLabel(type)}`,
        fileCount: files.length,
        namingNotes: [
          spec
            ? `渠道「${spec.label}」命名规则：${spec.naming}`
            : "未绑定渠道的成品按默认序号命名。",
        ],
      }),
      "utf8",
    ),
  });

  const label =
    type === "detail_page" ? "detail-page" : type === "article" ? "graphic-pack" : "main-images";
  return {
    fileName: `${label}-run${runId}.zip`,
    buffer: createZip(entries),
    skipped: plan.skipped,
  };
}
