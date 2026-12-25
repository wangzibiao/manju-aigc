import { getToken, localRequest, pollDelay, setToken, sleep } from "./client";
import { createTaskNotification } from "./notifications";
import {
  DEFAULT_IMAGE_ASPECT_RATIO,
  DEFAULT_VIDEO_ASPECT_RATIO,
} from "@/lib/aspect-ratios";
import type { AgentResponse } from "@/lib/workflow-agent";
import type { EcomPlanRequest, EcomPlanResponse } from "@/lib/ecommerce-visual";
import type { ViralClonePlan, ViralClonePlanView } from "@/lib/viral-clone-plan";
import type { ViralCloneKeyframeView } from "@/lib/viral-clone-keyframes";
import type { ViralCloneShotVideoView } from "@/lib/viral-clone-shot-videos";
import type { ViralCloneAudioView } from "@/lib/viral-clone-audio";
import type { ViralCloneAssemblyView } from "@/lib/viral-clone-assembly";
import type {
  RecipeAction,
  RecipeCheckpointKey,
  RecipeStageKey,
  ViralCloneRecipeView,
} from "@/lib/viral-clone-recipe";
import type {
  AgentCommission,
  AgentOverview,
  AgentSite,
  AgentTeammate,
  AgentWithdrawal,
  AuthResult,
  ComicAdaptation,
  ComicCase,
  ComicCategory,
  ComicProject,
  Costs,
  GenerationProvider,
  GenerationRecord,
  GenerationStatus,
  ImageProject,
  ImageProjectDetail,
  ImageProjectEdge,
  ImageProjectNode,
  UploadedProjectFile,
  RunDetail,
  WorkflowRunResult,
  MemberPackage,
  Paged,
  PaymentMethod,
  PaymentOrder,
  PointLog,
  ReferralInfo,
  ReverseInsightView,
  ReverseSubmitResult,
  ReverseTask,
  SiteConfig,
  User,
} from "./types";

export { ApiError, assetUrl, errorMessage, formatPoints, formatPrice, formatTime, getToken, pollDelay, setToken, sleep } from "./client";
export type * from "./types";
export type { EcomPlan, EcomPlanItem, EcomPlanResponse } from "@/lib/ecommerce-visual";

/* ---------------------------------- auth --------------------------------- */

export async function login(username: string, password: string): Promise<AuthResult> {
  const data = await localRequest<AuthResult>("/api/front/auth/login", {
    method: "POST",
    body: { username, password },
  });
  setToken(data.token);
  return data;
}

export async function register(
  username: string,
  password: string,
  nickname = "",
  agentCode = "",
): Promise<AuthResult> {
  const data = await localRequest<AuthResult>("/api/front/auth/register", {
    method: "POST",
    body: { username, password, nickname, agent_code: agentCode, scene: agentCode },
  });
  setToken(data.token);
  return data;
}

export function profile(): Promise<User> {
  return localRequest<User>("/api/front/auth/profile");
}

export async function logout(): Promise<void> {
  try {
    await localRequest("/api/front/auth/logout", { method: "POST" });
  } finally {
    setToken(null);
  }
}

export function redeem(code: string): Promise<{ points: number; user_points: number; user: User }> {
  return localRequest("/api/front/auth/redeem", { method: "POST", body: { code } });
}

export function pointLogs(type: "consume" | "refund" | "recharge" = "consume", page = 1, limit = 20): Promise<Paged<PointLog>> {
  return localRequest(`/api/front/auth/point-logs?type=${type}&page=${page}&limit=${limit}`);
}

export function updateProfile(nickname: string): Promise<User> {
  return localRequest("/api/front/auth/profile", { method: "POST", body: { nickname } });
}

/* --------------------------------- config -------------------------------- */

export function siteConfig(): Promise<SiteConfig> {
  return localRequest<SiteConfig>("/api/front/site-config");
}

export function referralInfo(): Promise<ReferralInfo> {
  return localRequest<ReferralInfo>("/api/front/referral");
}

export function bindReferral(code: string): Promise<unknown> {
  return localRequest("/api/front/referral", { method: "POST", body: { code } });
}

/* ---------------------------------- agent -------------------------------- */

export function agentOverview(): Promise<AgentOverview> {
  return localRequest<AgentOverview>("/api/agent/overview");
}

export function agentTeam(page = 1, limit = 10): Promise<Paged<AgentTeammate>> {
  return localRequest(`/api/agent/team?page=${page}&limit=${limit}`);
}

export type AgentTeammateInput = {
  username: string;
  name?: string;
  contact_name?: string;
  mobile?: string;
  wechat?: string;
  commission_rate?: number;
};

export function createAgentTeammate(input: AgentTeammateInput): Promise<unknown> {
  return localRequest("/api/agent/team", { method: "POST", body: input });
}

export function agentCommissions(page = 1, limit = 20): Promise<Paged<AgentCommission>> {
  return localRequest(`/api/agent/commissions?page=${page}&limit=${limit}`);
}

export function agentWithdrawals(page = 1, limit = 20): Promise<Paged<AgentWithdrawal>> {
  return localRequest(`/api/agent/withdrawals?page=${page}&limit=${limit}`);
}

export type AgentWithdrawalInput = {
  amount: number;
  channel: string;
  account: string;
  remark?: string;
};

export function applyAgentWithdrawal(input: AgentWithdrawalInput): Promise<unknown> {
  return localRequest("/api/agent/withdrawals", { method: "POST", body: input });
}

export function agentSite(): Promise<AgentSite> {
  return localRequest<AgentSite>("/api/agent/site");
}

export function updateAgentSite(input: Partial<AgentSite>): Promise<unknown> {
  return localRequest("/api/agent/site", { method: "POST", body: input });
}

export function memberPackages(): Promise<MemberPackage[]> {
  return localRequest<MemberPackage[]>("/api/packages");
}

export type MemberCoupon = {
  id: number;
  name: string;
  type: string;
  value: number;
  thresholdCents: number;
  startTime: number;
  endTime: number;
  status: number;
  total: number;
  used: number;
  createTime: number;
  updateTime: number;
};

export type MemberCouponClaim = {
  id: number;
  couponId: number;
  couponName: string;
  externalUserId: string;
  orderNo: string;
  amountCents: number;
  discountCents: number;
  status: string;
  createTime: number;
};

export function memberCoupons(): Promise<MemberCoupon[]> {
  return localRequest<MemberCoupon[]>("/api/coupons");
}

export function claimMemberCoupon(couponId: number): Promise<MemberCouponClaim> {
  return localRequest<MemberCouponClaim>("/api/coupons/claim", {
    method: "POST",
    body: { couponId },
  });
}

export function memberCouponClaims(): Promise<MemberCouponClaim[]> {
  return localRequest<MemberCouponClaim[]>("/api/coupons/mine");
}

export type MemberTicket = {
  id: number;
  userId: string;
  username: string;
  category: string;
  subject: string;
  content: string;
  status: string;
  priority: string;
  assignedAdminId: string;
  assignedName: string;
  firstResponseTime: number;
  lastReplyTime: number;
  closedTime: number;
  createTime: number;
  updateTime: number;
  overdue: boolean;
  firstResponseSeconds: number;
};

export type MemberTicketMessage = {
  id: number;
  senderType: string;
  senderId: string;
  senderName: string;
  content: string;
  createTime: number;
};

export function memberTickets(params: { page?: number; limit?: number } = {}): Promise<{
  items: MemberTicket[];
  total: number;
  page: number;
  pageSize: number;
}> {
  const search = new URLSearchParams();
  if (params.page) search.set("page", String(params.page));
  if (params.limit) search.set("limit", String(params.limit));
  const suffix = search.toString() ? `?${search.toString()}` : "";
  return localRequest(`/api/tickets${suffix}`);
}

export function createMemberTicket(data: {
  subject: string;
  content: string;
  category?: string;
  priority?: string;
}): Promise<MemberTicket> {
  return localRequest<MemberTicket>("/api/tickets", { method: "POST", body: data });
}

export function memberTicketDetail(
  id: number,
): Promise<{ ticket: MemberTicket; messages: MemberTicketMessage[] }> {
  return localRequest(`/api/tickets/${id}`);
}

export function replyMemberTicket(
  id: number,
  content: string,
): Promise<{ ticket: MemberTicket; message: MemberTicketMessage }> {
  return localRequest(`/api/tickets/${id}`, { method: "POST", body: { content } });
}

export function closeMemberTicket(id: number): Promise<MemberTicket> {
  return localRequest(`/api/tickets/${id}`, { method: "PATCH" });
}

export function billingCosts(): Promise<Costs> {
  return localRequest<Costs>("/api/front/billing/costs");
}

/* --------------------------------- reverse ------------------------------- */

export type ReverseUrlInput = {
  url?: string;
  content?: string;
  operation: string;
  platform?: string;
  mediaType?: "video" | "image" | "audio" | "text";
  extractAudio?: boolean;
  settings?: Record<string, string>;
};

export function reverseUrl(input: ReverseUrlInput): Promise<ReverseSubmitResult> {
  return localRequest<ReverseSubmitResult>("/api/front/reverse/url", {
    method: "POST",
    body: {
      url: input.url ?? "",
      content: input.content ?? "",
      operation: input.operation,
      platform: input.platform ?? "",
      media_type: input.mediaType ?? "video",
      extract_audio: input.extractAudio === false ? "0" : "1",
      settings: input.settings ?? {},
    },
  });
}

export type ReverseUploadInput = {
  file: File;
  operation: string;
  platform?: string;
  mediaType: "video" | "image" | "audio" | "text";
  content?: string;
  extractAudio?: boolean;
  settings?: Record<string, string>;
};

export function reverseUpload(input: ReverseUploadInput): Promise<ReverseSubmitResult> {
  const form = new FormData();
  form.append("file", input.file);
  form.append("operation", input.operation);
  form.append("platform", input.platform ?? "");
  form.append("media_type", input.mediaType);
  form.append("content", input.content ?? "");
  form.append("extract_audio", input.extractAudio === false ? "0" : "1");
  form.append("settings", JSON.stringify(input.settings ?? {}));
  return localRequest<ReverseSubmitResult>("/api/front/reverse/upload", { method: "POST", formData: form });
}

export function reverseRecords(page = 1, limit = 10, operation = ""): Promise<Paged<ReverseTask>> {
  const query = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (operation) query.set("operation", operation);
  return localRequest(`/api/front/reverse/records?${query.toString()}`);
}

export function reverseRecord(id: number): Promise<ReverseTask> {
  return localRequest(`/api/front/reverse/records/${id}`);
}

export function reverseInsight(taskId: number): Promise<ReverseInsightView> {
  return localRequest(`/api/front/reverse/records/${taskId}/insight`);
}

export function createReverseInsight(taskId: number): Promise<ReverseInsightView> {
  return localRequest(`/api/front/reverse/records/${taskId}/insight`, { method: "POST" });
}

export function viralClonePlan(taskId: number): Promise<ViralClonePlanView> {
  return localRequest(`/api/front/reverse/records/${taskId}/plan`);
}

export function saveViralClonePlan(
  taskId: number,
  plan: ViralClonePlan,
): Promise<ViralClonePlanView> {
  return localRequest(`/api/front/reverse/records/${taskId}/plan`, {
    method: "PUT",
    body: { plan },
  });
}

export type KeyframeActionResult = {
  view: ViralCloneKeyframeView;
  generated_shots: number;
  submitted_tasks: number;
  points: number;
};

export function viralCloneKeyframes(taskId: number): Promise<ViralCloneKeyframeView> {
  return localRequest(`/api/front/reverse/records/${taskId}/keyframes`);
}

export function viralCloneKeyframeAction(
  taskId: number,
  body:
    | { action: "generate"; shot_index?: number; missing?: boolean; force?: boolean }
    | { action: "select"; shot_index: number; task_id: number }
    | { action: "refresh" },
): Promise<KeyframeActionResult> {
  return localRequest(`/api/front/reverse/records/${taskId}/keyframes`, {
    method: "POST",
    body,
  });
}

export type ShotVideoActionResult = {
  view: ViralCloneShotVideoView;
  generated_shots: number;
  submitted_tasks: number;
  points: number;
};

export function viralCloneShotVideos(taskId: number): Promise<ViralCloneShotVideoView> {
  return localRequest(`/api/front/reverse/records/${taskId}/videos`);
}

export function viralCloneShotVideoAction(
  taskId: number,
  body:
    | {
        action: "generate";
        shot_index?: number;
        missing?: boolean;
        force?: boolean;
        provider: string;
      }
    | { action: "refresh" },
): Promise<ShotVideoActionResult> {
  return localRequest(`/api/front/reverse/records/${taskId}/videos`, {
    method: "POST",
    body,
  });
}

export type AudioActionResult = {
  view: ViralCloneAudioView;
  generated_shots: number;
  succeeded_shots: number;
  failed_shots: number;
  cue_count: number;
};

export function viralCloneAudio(taskId: number): Promise<ViralCloneAudioView> {
  return localRequest(`/api/front/reverse/records/${taskId}/audio`);
}

export function viralCloneAudioAction(
  taskId: number,
  body:
    | {
        action: "generate";
        shot_index?: number;
        missing?: boolean;
        provider: string;
        voice?: string;
      }
    | { action: "set_bgm"; bgm_id: number | null; volume: number },
): Promise<AudioActionResult> {
  return localRequest(`/api/front/reverse/records/${taskId}/audio`, {
    method: "POST",
    body,
  });
}

export type AssemblyActionResult = {
  view: ViralCloneAssemblyView;
  duration_sec: number;
  size_bytes: number;
};

export function viralCloneAssembly(taskId: number): Promise<ViralCloneAssemblyView> {
  return localRequest(`/api/front/reverse/records/${taskId}/assembly`);
}

export function viralCloneAssemblyAction(taskId: number): Promise<AssemblyActionResult> {
  return localRequest(`/api/front/reverse/records/${taskId}/assembly`, {
    method: "POST",
    body: { action: "assemble" },
  });
}

export type RecipeActionResult = {
  view: ViralCloneRecipeView;
  action: RecipeAction;
  message: string;
};

export function viralCloneRecipe(taskId: number): Promise<ViralCloneRecipeView> {
  return localRequest(`/api/front/reverse/records/${taskId}/recipe`);
}

export function viralCloneRecipeAction(
  taskId: number,
  body: {
    action: RecipeAction;
    confirm?: boolean;
    product_id?: number;
    provider?: string;
    tts_provider?: string;
    voice?: string;
    bgm_id?: number;
    bgm_volume?: number;
    checkpoint?: RecipeCheckpointKey;
    target_stage?: RecipeStageKey;
    note?: string;
    verdict?: "pass" | "fail";
    failed_shots?: number[];
    channel?: string;
  },
): Promise<RecipeActionResult> {
  return localRequest(`/api/front/reverse/records/${taskId}/recipe`, {
    method: "POST",
    body,
  });
}

export function reverseLatest(url: string, mediaType = "video", operation = ""): Promise<ReverseTask & { error_message?: string }> {
  const query = new URLSearchParams({ url, media_type: mediaType });
  if (operation) query.set("operation", operation);
  return localRequest(`/api/front/reverse/latest?${query.toString()}`);
}

export function refineReverse(input: {
  taskId: number;
  mode: string;
  prompt: string;
  negativePrompt?: string;
  analysis?: Record<string, unknown>;
}): Promise<ReverseSubmitResult> {
  return localRequest("/api/front/reverse/refine", {
    method: "POST",
    body: {
      task_id: input.taskId,
      mode: input.mode,
      prompt: input.prompt,
      negative_prompt: input.negativePrompt ?? "",
      analysis: input.analysis ?? {},
    },
  });
}

/* -------------------------------- generation ----------------------------- */

export type GenerationInput = {
  type: "video" | "image";
  prompt: string;
  aspectRatio?: string;
  duration?: number;
  resolution?: string;
  provider?: string;
  videoStyle?: string;
  referenceUrl?: string;
  referenceUrls?: string[];
  file?: File | null;
  files?: File[];
  count?: number;
  negativePrompt?: string;
  scene?: string;
  ecomPlatform?: string;
  role?: string;
  cardId?: string;
  idempotencyKey?: string;
};

export function createGeneration(input: GenerationInput): Promise<GenerationRecord> {
  const form = new FormData();
  form.append("type", input.type);
  form.append("prompt", input.prompt);
  form.append(
    "aspect_ratio",
    input.aspectRatio ?? (input.type === "video" ? DEFAULT_VIDEO_ASPECT_RATIO : DEFAULT_IMAGE_ASPECT_RATIO),
  );
  form.append("duration", String(input.duration ?? 10));
  form.append("resolution", input.resolution ?? (input.type === "video" ? "720p" : "4k"));
  form.append("provider", input.provider ?? "");
  form.append("video_style", input.videoStyle ?? "");
  form.append("reference_url", input.referenceUrl ?? "");
  form.append("negative_prompt", input.negativePrompt ?? "");
  form.append("scene", input.scene ?? "");
  form.append("ecom_platform", input.ecomPlatform ?? "");
  form.append("role", input.role ?? "");
  form.append("card_id", input.cardId ?? "");
  if (input.idempotencyKey) form.append("idempotency_key", input.idempotencyKey);
  if (input.referenceUrls?.length) {
    form.append("reference_urls", JSON.stringify(input.referenceUrls));
  }
  if (input.count) form.append("count", String(input.count));
  if (input.file) form.append("file", input.file);
  for (const file of input.files ?? []) form.append("files", file);
  return localRequest<GenerationRecord>("/api/front/generation/create", { method: "POST", formData: form });
}

export type ComposeGenerationInput = {
  mode: "image_swap" | "item_replace" | "ecom_gallery";
  prompt?: string;
  item?: File | null;
  reference?: File | null;
  files?: File[];
  aspectRatio?: string;
  resolution?: string;
  provider?: string;
  pose?: string;
  angle?: string;
  style?: string;
};

export function composeGeneration(input: ComposeGenerationInput): Promise<GenerationRecord> {
  const form = new FormData();
  form.append("mode", input.mode);
  form.append("prompt", input.prompt ?? "");
  form.append("aspect_ratio", input.aspectRatio ?? "");
  form.append("resolution", input.resolution ?? "");
  form.append("provider", input.provider ?? "");
  form.append("pose", input.pose ?? "");
  form.append("angle", input.angle ?? "");
  form.append("style", input.style ?? "");
  if (input.item) form.append("item", input.item);
  if (input.reference) form.append("reference", input.reference);
  for (const file of input.files ?? []) form.append("files", file);
  return localRequest<GenerationRecord>("/api/front/generation/compose", {
    method: "POST",
    formData: form,
  });
}

export type ProductAnalysis = {
  description: string;
  summary: string;
  features: string[];
  audience: string;
  scenes: string[];
  image_analysis: string;
};

export type EcomPlanInput = Omit<EcomPlanRequest, "imageUrls"> & {
  files?: File[];
  imageUrls?: string[];
};

export function buildEcomPlan(input: EcomPlanInput): Promise<EcomPlanResponse> {
  const form = new FormData();
  form.append("platform", input.platform);
  form.append("scope", input.scope);
  form.append("limit", String(input.limit || 0));
  form.append("product_name", input.productName ?? "");
  form.append("audience", input.audience ?? "");
  form.append("selling_points", input.sellingPoints ?? "");
  form.append("style_note", input.styleNote ?? "");
  form.append("requirement", input.requirement ?? "");
  form.append("text_mode", input.textMode ?? "blank");
  for (const file of input.files ?? []) form.append("files", file);
  if (input.imageUrls?.length) form.append("image_urls", JSON.stringify(input.imageUrls));
  return localRequest<EcomPlanResponse>("/api/front/generation/ecom-plan", {
    method: "POST",
    formData: form,
  });
}

export function analyzeProduct(input: {
  text?: string;
  files?: File[];
}): Promise<ProductAnalysis> {
  const form = new FormData();
  form.append("text", input.text ?? "");
  for (const file of input.files ?? []) form.append("files", file);
  return localRequest<ProductAnalysis>("/api/front/generation/product-analysis", {
    method: "POST",
    formData: form,
  });
}

export function generationProviders(type: "video" | "image" = "video"): Promise<GenerationProvider[]> {
  return localRequest<GenerationProvider[]>(`/api/front/generation/providers?type=${type}`);
}

export function generationStatus(type: "video" | "image", taskId: string): Promise<GenerationStatus> {
  const query = new URLSearchParams({ type, task_id: taskId });
  return localRequest(`/api/front/generation/status?${query.toString()}`);
}

export function generationRecords(page = 1, limit = 10, type = ""): Promise<Paged<GenerationRecord>> {
  const query = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (type) query.set("type", type);
  return localRequest(`/api/front/generation/records?${query.toString()}`);
}

export function generationDetail(id: number): Promise<GenerationRecord> {
  return localRequest(`/api/front/generation/records/${id}`);
}

export function deleteGeneration(id: number): Promise<void> {
  return localRequest(`/api/front/generation/records/${id}`, { method: "DELETE" });
}

export async function downloadGenerationAsset(id: number, assetIndex = 0): Promise<void> {
  const response = await fetch(`/api/front/generation/records/${id}/download?asset=${assetIndex}`, {
    headers: { "X-User-Token": getToken() },
  });
  if (!response.ok) {
    throw new Error("下载失败");
  }
  const blob = await response.blob();
  const disposition = response.headers.get("Content-Disposition") || "";
  const match = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  const fileName = match ? decodeURIComponent(match[1]) : `generation_${id}_${assetIndex + 1}`;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/* --------------------------------- comics -------------------------------- */

export function comicCategories(): Promise<ComicCategory[]> {
  return localRequest<ComicCategory[]>("/api/front/comic-commerce/categories");
}

export function comicProjects(categoryId: number): Promise<ComicProject[]> {
  return localRequest<ComicProject[]>(`/api/front/comic-commerce/categories/${categoryId}/projects`);
}

export function comicProject(id: number): Promise<ComicProject & { cases: ComicCase[] }> {
  return localRequest(`/api/front/comic-commerce/projects/${id}`);
}

export function comicAdapt(id: number, productInfo: string, file: File): Promise<ComicAdaptation> {
  const form = new FormData();
  form.append("product_info", productInfo);
  form.append("file", file);
  return localRequest<ComicAdaptation>(`/api/front/comic-commerce/projects/${id}/adapt`, {
    method: "POST",
    formData: form,
  });
}

export function comicSubmit(id: number, input: {
  prompt: string;
  productInfo: string;
  productFileUrl: string;
  comicAdaptation?: Record<string, unknown>;
}): Promise<GenerationRecord> {
  return localRequest<GenerationRecord>(`/api/front/comic-commerce/projects/${id}/submit`, {
    method: "POST",
    body: {
      prompt: input.prompt,
      product_info: input.productInfo,
      product_file_url: input.productFileUrl,
      comic_adaptation: input.comicAdaptation ?? {},
    },
  });
}

/* ------------------------------ image projects --------------------------- */

export function imageProjects(): Promise<ImageProject[]> {
  return localRequest<ImageProject[]>("/api/front/projects");
}

export function createImageProject(title: string): Promise<ImageProjectDetail> {
  return localRequest("/api/front/projects", { method: "POST", body: { title } });
}

export function imageProject(id: number): Promise<ImageProjectDetail> {
  return localRequest(`/api/front/projects/${id}`);
}

export function deleteImageProject(id: number): Promise<void> {
  return localRequest(`/api/front/projects/${id}`, { method: "DELETE" });
}

export function updateImageProject(
  id: number,
  input: { title?: string; description?: string; viewport?: { x: number; y: number; zoom: number } },
): Promise<ImageProjectDetail> {
  return localRequest(`/api/front/projects/${id}`, { method: "PUT", body: input });
}

export function workflowTemplates(): Promise<ImageProject[]> {
  return localRequest<ImageProject[]>("/api/front/projects/templates");
}

export function createImageNode(
  projectId: number,
  input: {
    type: string;
    title?: string;
    content?: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    meta?: Record<string, unknown>;
  },
): Promise<{ node: ImageProjectNode }> {
  return localRequest(`/api/front/projects/${projectId}/nodes`, { method: "POST", body: input });
}

export function updateImageNode(
  projectId: number,
  nodeId: number,
  input: Partial<Pick<ImageProjectNode, "title" | "content" | "media_url" | "x" | "y" | "width" | "height">> & {
    meta?: Record<string, unknown>;
  },
): Promise<{ node: ImageProjectNode }> {
  return localRequest(`/api/front/projects/${projectId}/nodes/${nodeId}`, { method: "PUT", body: input });
}

export function deleteImageNode(projectId: number, nodeId: number): Promise<{ id: number }> {
  return localRequest(`/api/front/projects/${projectId}/nodes/${nodeId}`, { method: "DELETE" });
}

export function createImageEdge(
  projectId: number,
  input: { source_node_id: number; target_node_id: number; source_handle?: string; label?: string },
): Promise<{ edge: ImageProjectEdge }> {
  return localRequest(`/api/front/projects/${projectId}/edges`, { method: "POST", body: input });
}

export function deleteImageEdge(projectId: number, edgeId: number): Promise<{ id: number }> {
  return localRequest(`/api/front/projects/${projectId}/edges/${edgeId}`, { method: "DELETE" });
}

export function duplicateImageProject(projectId: number): Promise<ImageProjectDetail> {
  return localRequest(`/api/front/projects/${projectId}/duplicate`, { method: "POST" });
}

export function importWorkflow(payload: {
  title?: string;
  description?: string;
  nodes: unknown[];
  edges: unknown[];
}): Promise<ImageProjectDetail> {
  return localRequest(`/api/front/projects/import`, { method: "POST", body: payload });
}

export function runWorkflow(projectId: number, nodeIds?: number[]): Promise<WorkflowRunResult> {
  return localRequest(`/api/front/projects/${projectId}/run`, {
    method: "POST",
    body: { node_ids: nodeIds },
  });
}

export function runDetail(runId: number): Promise<RunDetail> {
  return localRequest(`/api/front/runs/${runId}`);
}

export function workflowAgent(
  projectId: number,
  input: {
    messages: Array<{ role: "user" | "assistant"; content: string }>;
    mode: "chat" | "build";
    recipeHint?: string;
    contextNodeIds?: number[];
  },
): Promise<AgentResponse> {
  return localRequest<AgentResponse>(`/api/front/projects/${projectId}/agent`, {
    method: "POST",
    body: {
      messages: input.messages,
      mode: input.mode,
      recipe_hint: input.recipeHint ?? "",
      context_node_ids: input.contextNodeIds ?? [],
    },
  });
}

export function uploadProjectFile(projectId: number, file: File): Promise<UploadedProjectFile> {
  const form = new FormData();
  form.append("file", file);
  return localRequest(`/api/front/projects/${projectId}/uploads`, { method: "POST", formData: form });
}

export function analyzeImageNode(projectId: number, input: {
  file: File;
  content?: string;
  x?: number;
  y?: number;
}): Promise<ImageProjectDetail> {
  const form = new FormData();
  form.append("file", input.file);
  form.append("content", input.content ?? "");
  form.append("x", String(input.x ?? 80));
  form.append("y", String(input.y ?? 140));
  return localRequest(`/api/front/projects/${projectId}/analyze-image`, { method: "POST", formData: form });
}

export function generateProjectImage(projectId: number, input: {
  nodeId: number;
  prompt: string;
  aspectRatio?: string;
  resolution?: string;
}): Promise<{
  project: ImageProjectDetail;
  generation_task: GenerationRecord;
  generation_node_id: number | null;
}> {
  return localRequest(`/api/front/projects/${projectId}/generate`, {
    method: "POST",
    body: {
      node_id: input.nodeId,
      prompt: input.prompt,
      aspect_ratio: input.aspectRatio ?? DEFAULT_IMAGE_ASPECT_RATIO,
      resolution: input.resolution ?? "4k",
    },
  });
}

/* --------------------------------- payment ------------------------------- */

export function paymentMethods(): Promise<PaymentMethod[]> {
  return localRequest<PaymentMethod[]>("/api/front/pay/methods");
}

export function createPackageOrder(packageId: number, channel: string): Promise<PaymentOrder> {
  return localRequest<PaymentOrder>("/api/front/pay/package", {
    method: "POST",
    body: { package_id: packageId, channel },
  });
}

export function paymentOrder(orderNo: string): Promise<PaymentOrder> {
  return localRequest<PaymentOrder>(`/api/front/pay/orders/${orderNo}`);
}

/* --------------------------------- polling ------------------------------- */

export async function waitForReverseResult(
  taskId: number,
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<ReverseTask> {
  const deadline = Date.now() + (options.timeoutMs ?? 240_000);
  let attempt = 0;
  while (Date.now() < deadline) {
    await sleep(pollDelay(attempt++), options.signal);
    const task = await reverseRecord(taskId);
    if (task.status === "success") return task;
    if (task.status === "failed") {
      throw new Error(task.error_message || "解析失败");
    }
  }
  throw new Error("解析超时，可稍后在解析记录中查看结果");
}

export async function waitForGenerationResult(
  type: "video" | "image",
  providerTaskId: string,
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<GenerationStatus> {
  const label = type === "video" ? "视频" : "图片";
  const deadline = Date.now() + (options.timeoutMs ?? 600_000);
  let attempt = 0;
  while (Date.now() < deadline) {
    await sleep(Math.min(8000, 2500 + attempt++ * 800), options.signal);
    const status = await generationStatus(type, providerTaskId);
    if (status.state === "succeeded" || status.state === "success") {
      void createTaskNotification({
        title: `${label}生成任务已完成`,
        content: "任务结果已生成，可前往生成记录查看与下载。",
        link: "/console/records/generation",
      }).catch(() => undefined);
      return status;
    }
    if (
      status.state === "error" ||
      status.state === "failed" ||
      status.state === "expired" ||
      status.state === "canceled"
    ) {
      const message = status.message || "生成失败";
      void createTaskNotification({
        title: `${label}生成任务失败`,
        content: message,
        link: "/console/records/generation",
      }).catch(() => undefined);
      throw new Error(message);
    }
  }
  throw new Error("生成任务仍在处理中，可稍后在生成记录中查看");
}

export { frontRecipes } from "./recipes";
