export type ExportScope = "single" | "batch";

export type ExportFileKind = "asset" | "render" | "article";

export type ExportFileRecord = {
  path: string;
  product: string;
  product_id: number;
  type: string;
  type_label: string;
  kind: ExportFileKind;
  role: string;
  channel: string;
  channel_label: string;
  qa_status: string;
  status: string;
  source_url: string;
};

export type ExportItemRecord = {
  product_id: number;
  title: string;
  run_id: number;
  deliverable_id: number;
  type: string;
  qa_status: string;
  status: string;
  channel: string;
  channel_label: string;
  asset_count: number;
  render_count: number;
};

export type ExportBatchInfo = {
  run_id: number;
  recipe: string;
  recipe_label: string;
  platform: string;
  platform_label: string;
  style_note: string;
};

export const EXPORT_TYPE_LABELS: Record<string, string> = {
  image_set: "主图套装",
  detail_page: "详情页",
  article: "图文包",
  copy_pack: "文案包",
  video: "视频",
};

export const EXPORT_KIND_LABELS: Record<ExportFileKind, string> = {
  asset: "图片",
  render: "长图",
  article: "文案",
};

const QA_LABELS: Record<string, string> = {
  pending: "待质检",
  passed: "通过",
  failed: "未通过",
  waived: "已豁免",
};

const STATUS_LABELS: Record<string, string> = {
  draft: "草稿",
  ready: "已交付",
  archived: "已归档",
};

export function exportTypeLabel(type: string): string {
  return EXPORT_TYPE_LABELS[type] ?? type;
}

/** 去除 Windows/zip 非法字符，控制长度；用于商品目录与兜底文件名。 */
export function sanitizeExportSegment(value: unknown, fallback: string, maxLength = 60): string {
  const text = typeof value === "string" ? value : "";
  const clean = text
    .replace(/[\\/:*?"<>|\r\n\t]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, maxLength);
  return clean || fallback;
}

export function extensionOf(url: string): string {
  const match = url.split("?")[0]?.match(/\.(png|jpe?g|webp|gif|mp4|webm)$/i);
  return match ? match[1]!.toLowerCase() : "png";
}

/** ZIP 内路径按不区分大小写去重，重名时追加 -2、-3。 */
export function uniqueZipName(name: string, used: Set<string>): string {
  const clean = name || "file";
  const dot = clean.lastIndexOf(".");
  const base = dot > 0 ? clean.slice(0, dot) : clean;
  const ext = dot > 0 ? clean.slice(dot) : "";
  let candidate = clean;
  let index = 2;
  while (used.has(candidate.toLowerCase())) {
    candidate = `${base}-${index}${ext}`;
    index += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function buildExportManifest(input: {
  scope: ExportScope;
  generatedAt: Date;
  batch?: ExportBatchInfo;
  items: ExportItemRecord[];
  files: ExportFileRecord[];
  skipped: number;
}): string {
  return JSON.stringify(
    {
      export_version: 1,
      generated_at: input.generatedAt.toISOString(),
      scope: input.scope,
      batch: input.batch ?? null,
      items: input.items,
      files: input.files,
      skipped: input.skipped,
    },
    null,
    2,
  );
}

function csvCell(value: unknown): string {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** 带 BOM 的 UTF-8 CSV，Excel 直接打开不乱码。 */
export function buildExportCsv(files: ExportFileRecord[]): string {
  const header = [
    "文件名",
    "商品",
    "商品ID",
    "交付类型",
    "用途",
    "渠道",
    "渠道名称",
    "质检状态",
    "交付状态",
    "源地址",
  ];
  const rows = files.map((file) => [
    file.path,
    file.product,
    file.product_id,
    file.type_label,
    `${EXPORT_KIND_LABELS[file.kind] ?? file.kind}${file.role ? ` · ${file.role}` : ""}`,
    file.channel,
    file.channel_label,
    QA_LABELS[file.qa_status] ?? file.qa_status,
    STATUS_LABELS[file.status] ?? file.status,
    file.source_url,
  ]);
  return `\ufeff${[header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

export function buildExportNotice(input: {
  scope: ExportScope;
  generatedAt: Date;
  scopeLabel: string;
  fileCount: number;
  namingNotes: string[];
}): string {
  const lines = [
    "# 版权与 AI 标识说明",
    "",
    `- 导出时间：${isoDate(input.generatedAt)}`,
    `- 导出范围：${input.scopeLabel}`,
    `- 文件数量：${input.fileCount}`,
    "",
    "## 版权说明",
    "",
    "1. 商品照片、品牌素材与文案原稿由商家提供，版权归原权利人所有。",
    "2. 本包内由本站生成的图片与文案仅限本店商品在对应平台发布使用，不得转售、二次分发或用于其他商品。",
    "3. 发布前请人工确认商品信息、价格、功效表述与平台规则一致。",
    "",
    "## AI 生成标识",
    "",
    "1. 本包内图片与文案包含 AI 生成内容，文件本身未嵌入不可见水印。",
    "2. 按平台规则发布时，请主动勾选或标注「AI 生成 / 合成内容」声明。",
    "3. 涉及人物、品牌或功效表述时，请复核后再发布。",
    "",
    "## 文件与命名",
    "",
    "- `manifest.json`：机器可读的商品、渠道、文件与质检信息。",
    "- `清单.csv`：全部文件的人读清单，可直接用 Excel 打开。",
    input.scope === "batch"
      ? "- 文件按商品标题分目录；同名商品自动追加序号，避免覆盖。"
      : "- 文件按当前成品单独打包。",
  ];
  for (const note of input.namingNotes) {
    if (note) lines.push(`- ${note}`);
  }
  lines.push("");
  return lines.join("\n");
}
