/** CSV 单元格转义：换行折成空格，含逗号或引号时加引号。 */
export function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const text = raw.replace(/\r?\n/g, " ");
  return /[",]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** 秒级时间戳格式化为东八区可读时间，空值返回空串。 */
export function formatCsvTime(value: unknown): string {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  return new Date(seconds * 1000).toLocaleString("zh-CN", {
    hour12: false,
    timeZone: "Asia/Shanghai",
  });
}

/**
 * 流式 CSV 响应：先写表头，再按异步生成器逐行写出。
 * 大批量导出不缓冲整包数据；远端中途失败时保留已导出部分。
 */
export function csvStreamResponse(options: {
  filename: string;
  header: string[];
  rows: AsyncIterable<unknown[]>;
}): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        controller.enqueue(
          encoder.encode(`\uFEFF${options.header.map(csvCell).join(",")}\r\n`),
        );
        for await (const row of options.rows) {
          controller.enqueue(encoder.encode(`${row.map(csvCell).join(",")}\r\n`));
        }
      } catch {
        // 远端分页中断：关闭流并保留已导出的部分数据。
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${options.filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
