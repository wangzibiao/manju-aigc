export const ASPECT_RATIO_SPECS = {
  "1:1": { width: 1, height: 1 },
  "3:4": { width: 3, height: 4 },
  "4:3": { width: 4, height: 3 },
  "9:16": { width: 9, height: 16 },
  "16:9": { width: 16, height: 9 },
} as const;

export type AspectRatio = keyof typeof ASPECT_RATIO_SPECS;

export const IMAGE_ASPECT_RATIOS = [
  "3:4",
  "1:1",
  "4:3",
  "9:16",
  "16:9",
] as const satisfies readonly AspectRatio[];

export const VIDEO_ASPECT_RATIOS = [
  "9:16",
  "16:9",
  "1:1",
] as const satisfies readonly AspectRatio[];

export const DEFAULT_IMAGE_ASPECT_RATIO: AspectRatio = "3:4";
export const DEFAULT_VIDEO_ASPECT_RATIO: AspectRatio = "16:9";
export const DEFAULT_VERTICAL_ASPECT_RATIO: AspectRatio = "9:16";

export function parseAspectRatio(value: unknown): AspectRatio | null {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(ASPECT_RATIO_SPECS, value)
    ? (value as AspectRatio)
    : null;
}

export function aspectRatioParts(value: unknown, fallback: AspectRatio = DEFAULT_IMAGE_ASPECT_RATIO) {
  return ASPECT_RATIO_SPECS[parseAspectRatio(value) ?? fallback];
}
