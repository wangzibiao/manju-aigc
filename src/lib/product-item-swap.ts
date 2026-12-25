export const ITEM_SWAP_RECIPE = "products:item_swap";

export type ItemSwapMode = "item" | "scene";

export const ITEM_SWAP_MODES: { value: ItemSwapMode; label: string; hint: string }[] = [
  {
    value: "item",
    label: "商品替换",
    hint: "保留原图场景与构图，把画面里的商品换成参考商品",
  },
  {
    value: "scene",
    label: "场景替换",
    hint: "保持商品外观不变，把商品放进参考场景",
  },
];

export type ItemSwapBox = { x: number; y: number; w: number; h: number };

export type ItemSwapRegion = {
  item: ItemSwapBox | null;
  scene: ItemSwapBox | null;
  note: string;
  source: "vision" | "skipped";
};

export type ItemSwapCandidate = {
  task_id: number;
  url: string;
  state: string;
  at: number;
};

export type ItemSwapStepKey = "recognize" | "mask" | "repaint" | "blend";

export const ITEM_SWAP_STEP_LABELS: Record<ItemSwapStepKey, string> = {
  recognize: "识别与区域规划",
  mask: "区域蒙版预览",
  repaint: "替换 / 背景生成",
  blend: "光影融合对比",
};

export type ItemSwapStepStatus = "pending" | "running" | "succeeded" | "skipped" | "failed";

export type ItemSwapStep = {
  key: ItemSwapStepKey;
  status: ItemSwapStepStatus;
  note: string;
};

export type ItemSwapRun = {
  run_id: number;
  product_id: number;
  mode: ItemSwapMode;
  item_url: string;
  scene_url: string;
  aspect_ratio: string;
  prompt: string;
  note: string;
  points_per_image: number;
  region: ItemSwapRegion | null;
  mask_url: string;
  sheet_url: string;
  steps: ItemSwapStep[];
  candidates: ItemSwapCandidate[];
  selected_task_id: number | null;
  create_time: number;
};

export type ItemSwapPlanInput = {
  mode?: ItemSwapMode;
  item_url?: string;
  scene_url?: string;
  aspect_ratio?: string;
  note?: string;
};

export const ITEM_SWAP_MAX_CANDIDATES = 4;
