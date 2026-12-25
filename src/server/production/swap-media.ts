import sharp from "sharp";

import { saveUploadedMedia } from "@/server/media-store";
import { loadMediaBuffer } from "@/server/production/media";

type Box = { x: number; y: number; w: number; h: number };

export type MaskBox = { box: Box; color: string; label: string };

export async function buildRegionMask(input: {
  baseUrl: string;
  boxes: MaskBox[];
  folder: string;
  name: string;
  maxWidth?: number;
}): Promise<string> {
  const base = sharp(await loadMediaBuffer(input.baseUrl));
  const meta = await base.metadata();
  const width = Math.min(meta.width ?? 900, input.maxWidth ?? 900);
  const height = Math.round(width * ((meta.height ?? width) / (meta.width ?? width)));
  const rects: string[] = [];
  for (const { box, color, label } of input.boxes) {
    if (!box) continue;
    const x = (box.x / 1000) * width;
    const y = (box.y / 1000) * height;
    rects.push(
      `<rect x="${x}" y="${y}" width="${(box.w / 1000) * width}" height="${(box.h / 1000) * height}" fill="none" stroke="${color}" stroke-width="4" />`,
      `<rect x="${x}" y="${Math.max(y - 22, 0)}" width="${label.length * 15 + 16}" height="22" fill="${color}" opacity="0.85" />`,
      `<text x="${x + 6}" y="${Math.max(y - 6, 14)}" font-size="14" fill="#ffffff">${label}</text>`,
    );
  }
  const overlay = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${rects.join("")}</svg>`;
  const buffer = await sharp(await base.resize(width, height, { fit: "fill" }).png().toBuffer())
    .composite([{ input: Buffer.from(overlay), top: 0, left: 0 }])
    .png()
    .toBuffer();
  return saveUploadedMedia(
    new File([new Uint8Array(buffer)], input.name, { type: "image/png" }),
    input.folder,
  );
}

export async function buildContactSheet(input: {
  urls: string[];
  folder: string;
  name: string;
  tileWidth?: number;
  tileHeight?: number;
  gap?: number;
}): Promise<string> {
  const urls = input.urls.slice(0, 3);
  if (!urls.length) throw new Error("没有可拼版的候选图");
  const tileWidth = input.tileWidth ?? 360;
  const tileHeight = input.tileHeight ?? 480;
  const gap = input.gap ?? 12;
  const width = urls.length * tileWidth + (urls.length - 1) * gap;
  const inputs: { input: Buffer; top: number; left: number }[] = [];
  for (let index = 0; index < urls.length; index += 1) {
    const buffer = await sharp(await loadMediaBuffer(urls[index]!))
      .resize(tileWidth, tileHeight, { fit: "cover" })
      .jpeg({ quality: 90 })
      .toBuffer();
    inputs.push({ input: buffer, top: 0, left: index * (tileWidth + gap) });
  }
  const sheet = await sharp({
    create: { width, height: tileHeight, channels: 3, background: { r: 255, g: 255, b: 255 } },
  })
    .composite(inputs)
    .jpeg({ quality: 88 })
    .toBuffer();
  return saveUploadedMedia(
    new File([new Uint8Array(sheet)], input.name, { type: "image/jpeg" }),
    input.folder,
  );
}
