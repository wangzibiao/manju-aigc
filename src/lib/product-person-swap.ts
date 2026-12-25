export const PERSON_SWAP_RECIPE = "products:person_swap";

export type PersonSwapMode = "dress" | "person";

export const PERSON_SWAP_MODES: { value: PersonSwapMode; label: string; hint: string }[] = [
  { value: "dress", label: "一键换装", hint: "保留人物身份与姿势，把身上同类服饰换成商品图服饰" },
  { value: "person", label: "人物替换", hint: "保留场景与服装结构，把人物换成参考人物" },
];

export type PersonSwapPose =
  | "keep"
  | "standing"
  | "fashion"
  | "walking"
  | "sitting"
  | "side";

export const PERSON_SWAP_POSES: { value: PersonSwapPose; label: string }[] = [
  { value: "keep", label: "保持原姿势" },
  { value: "standing", label: "自然站姿" },
  { value: "fashion", label: "时尚全身站姿" },
  { value: "walking", label: "行走抓拍" },
  { value: "sitting", label: "优雅坐姿" },
  { value: "side", label: "侧身 45°" },
];

export type PersonSwapBox = { x: number; y: number; w: number; h: number };

export type PersonSwapRegion = {
  person: PersonSwapBox | null;
  garment: PersonSwapBox | null;
  note: string;
  source: "vision" | "skipped";
};

export type PersonSwapCandidate = {
  task_id: number;
  url: string;
  state: string;
  pose: PersonSwapPose;
  at: number;
};

export type PersonSwapStepKey = "segment" | "mask" | "repaint" | "fuse" | "candidates";

export const PERSON_SWAP_STEP_LABELS: Record<PersonSwapStepKey, string> = {
  segment: "识别与分割规划",
  mask: "区域蒙版预览",
  repaint: "换装 / 替换重绘",
  fuse: "候选拼版融合",
  candidates: "多姿势候选",
};

export type PersonSwapStepStatus = "pending" | "running" | "succeeded" | "skipped" | "failed";

export type PersonSwapStep = {
  key: PersonSwapStepKey;
  status: PersonSwapStepStatus;
  note: string;
};

export type PersonSwapRun = {
  run_id: number;
  product_id: number;
  mode: PersonSwapMode;
  pose: PersonSwapPose;
  item_url: string;
  base_url: string;
  aspect_ratio: string;
  prompt: string;
  note: string;
  points_per_image: number;
  region: PersonSwapRegion | null;
  mask_url: string;
  sheet_url: string;
  steps: PersonSwapStep[];
  candidates: PersonSwapCandidate[];
  selected_task_id: number | null;
  create_time: number;
};

export type PersonSwapPlanInput = {
  mode?: PersonSwapMode;
  pose?: PersonSwapPose;
  item_url?: string;
  base_url?: string;
  aspect_ratio?: string;
  note?: string;
};

export const PERSON_SWAP_MAX_CANDIDATES = 4;
