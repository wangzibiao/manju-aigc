export type ApiEnvelope<T> = {
  code: number;
  message: string;
  data: T;
};

export type ReferralInvitee = {
  id?: number;
  user_id?: number;
  username?: string;
  nickname?: string;
  status?: string;
  reward_points?: number;
  create_time?: number;
};

export type ReferralInfo = {
  code?: string;
  invite_code?: string;
  invite_url?: string;
  invite_count?: number;
  reward_points?: number;
  total_reward_points?: number;
  pending_reward_points?: number;
  bound_code?: string;
  rules?: string[];
  list?: ReferralInvitee[];
};

export type AgentTeammate = {
  id?: number;
  agent_id?: number;
  agent_code?: string;
  username?: string;
  name?: string;
  contact_name?: string;
  mobile?: string;
  wechat?: string;
  level?: number;
  commission_rate?: number;
  status?: number;
  team_count?: number;
  total_commission?: number;
  create_time?: number;
};

export type AgentCommission = {
  id?: number;
  agent_id?: number;
  user_id?: number;
  user_username?: string;
  user_nickname?: string;
  order_no?: string;
  amount?: number;
  commission_amount?: number;
  rate?: number;
  status?: string;
  create_time?: number;
};

export type AgentWithdrawal = {
  id?: number;
  amount?: number;
  channel?: string;
  account?: string;
  status?: string;
  remark?: string;
  create_time?: number;
  paid_time?: number;
};

export type AgentSite = {
  id?: number;
  agent_id?: number;
  domain?: string;
  brand_name?: string;
  logo_text?: string;
  logo_url?: string;
  browser_title?: string;
  favicon_url?: string;
  brand_subtitle?: string;
  footer_name?: string;
  customer_service_wechat?: string;
  customer_service_qrcode?: string;
  status?: number;
};

export type AgentOverview = {
  agent?: Record<string, unknown>;
  stats?: Record<string, unknown>;
  recent_team?: AgentTeammate[];
  recent_commissions?: AgentCommission[];
  [key: string]: unknown;
};

export type SiteConfig = {
  brand_name: string;
  logo_text: string;
  logo_url: string;
  browser_title: string;
  favicon_url: string;
  brand_subtitle: string;
  footer_name: string;
  home_hero_title: string;
  home_hero_subtitle: string;
  home_hero_features: string;
  home_search_placeholder: string;
  home_bg_url: string;
  home_demo_video_url: string;
  customer_service_title: string;
  customer_service_desc: string;
  customer_service_wechat: string;
  customer_service_qrcode: string;
  share_title: string;
  share_cover_url: string;
  provider_discount_name: string;
  provider_discount_label: string;
  provider_jimeng_name: string;
  provider_jimeng_label: string;
  provider_full_video_name: string;
  provider_full_video_label: string;
  download_note: string;
  download_windows_url: string;
  download_mac_url: string;
  download_android_url: string;
  download_ios_url: string;
  agent_id: number;
};

export type User = {
  id: number;
  agent_id: number;
  username: string;
  nickname: string;
  avatar: string;
  mobile: string;
  email: string;
  status: number;
  points: number;
  wechat_openid: string;
};

export type AuthResult = {
  token: string;
  user: User;
};

export type MemberPackage = {
  id: number;
  name: string;
  points: number;
  price: number;
  remark: string;
  virtual_product_id: string;
  bonus_points?: number;
  valid_days?: number;
  recommended?: boolean;
  channel_price?: number;
};

export type Costs = Record<string, number>;

export type PointLog = {
  id: number;
  scene: string;
  ref_type: string;
  ref_id: string;
  points: number;
  balance: number;
  remark: string;
  create_time: number;
  api_config_id?: number | null;
  api_config_name?: string;
  api_vendor?: string;
};

export type ReverseAnalysis = Record<string, unknown>;

export type ReverseTask = {
  id: number;
  task_id: number;
  platform: string;
  media_type: string;
  source_type: string;
  source_url: string;
  source_file: string;
  operation: string;
  prompt: string;
  negative_prompt: string;
  analysis: ReverseAnalysis;
  status: string;
  error_message: string;
  create_time: number;
  update_time: number;
};

export type ReverseSubmitResult = {
  task_id: number;
  platform: string;
  media_type: string;
  operation: string;
  status: string;
  pending?: boolean;
  user_points?: number;
  prompt?: string;
  negative_prompt?: string;
  analysis?: ReverseAnalysis;
  error_message?: string;
};

export type InsightTranscriptSegment = {
  start: number;
  end: number;
  text: string;
};

export type InsightShot = {
  index: number;
  start: number;
  end: number;
  shot_size: string;
  visual: string;
  text_overlay: string;
  role: string;
  emotion: string;
};

export type InsightPayload = {
  type: string;
  source: {
    platform: string;
    duration: number | null;
    url: string;
    rights: string;
  };
  transcript: InsightTranscriptSegment[];
  shots: InsightShot[];
  structure: string[];
  style: { palette: string; pace: string; music: string };
  product_transfer: { keep: string[]; replace: string[] };
  risks: string[];
};

export type InsightRecord = {
  id: number;
  type: string;
  schema_version: string;
  payload: InsightPayload;
  confidence: number;
  evidence: Record<string, unknown>;
  status: string;
  source_url: string;
  rights_note: string;
  create_time: string;
  update_time: string;
};

export type InsightShotClip = {
  index: number;
  kind: string;
  url: string;
  start: number;
  end: number;
  duration_sec: number;
  fragment_url: string;
  precision_sec: number;
};

export type InsightShotView = InsightShot & {
  duration_sec: number;
  narration: string;
  keyframe_url: string | null;
  keyframe_time_sec: number | null;
  status: string | null;
  sources: { asr: string; vision: string; ocr: string } | null;
  errors: string[];
  clip: InsightShotClip;
};

export type InsightShotTimeline = {
  insight_id: number;
  status: string;
  source: { url: string; duration: number | null; rights: string };
  tolerance_sec: number;
  precision_sec: number;
  max_rounding_error_sec: number;
  within_tolerance: boolean;
  shots: InsightShotView[];
  issues: { path: string; code: string; message: string; severity: string }[];
};

export type ReverseInsightView = {
  task_id: number;
  insight: InsightRecord;
  shots: InsightShotTimeline;
};

export type Paged<T> = {
  list: T[];
  total: number;
  page: number;
  limit: number;
  total_pages: number;
};

export type GenerationAsset = {
  url: string;
  local_url?: string;
  mime?: string;
  file_name?: string;
  [key: string]: unknown;
};

export type GenerationRecord = {
  id: number;
  user_id: number;
  type: "video" | "image";
  provider: string;
  api_config_id?: number | null;
  api_config_name?: string;
  api_vendor?: string;
  protocol?: string;
  model?: string;
  provider_task_id: string;
  state: string;
  progress: number;
  prompt: string;
  options: Record<string, unknown>;
  reference_urls: string[];
  assets: GenerationAsset[];
  message: string;
  create_time: number;
  update_time: number;
  cost?: number;
  user_points?: number;
};

export type GenerationStatus = {
  id?: number;
  type: "video" | "image";
  provider: string;
  provider_task_id: string;
  state: string;
  progress: number;
  message: string;
  action?: string;
  assets: GenerationAsset[];
};

export type GenerationProvider = {
  id: number;
  provider: string;
  name: string;
  model: string;
};

export type ComicCategory = {
  id: number;
  name: string;
  description: string;
  cover_url: string;
  project_count: number;
  sort: number;
};

export type ComicCase = {
  id: number;
  project_id: number;
  title: string;
  type: "image" | "video";
  media_url: string;
  cover_url: string;
};

export type ComicProject = {
  id: number;
  category_id: number;
  title: string;
  subtitle: string;
  cover_url: string;
  base_script: string;
  cases?: ComicCase[];
};

export type ComicAdaptation = {
  prompt: string;
  product_profile: Record<string, unknown>;
  adapted_story: Record<string, unknown>;
  validation?: Record<string, unknown>;
  project?: { id: number; title: string };
  product_info?: string;
  product_file_url?: string;
  provider?: string;
  video_style?: string;
  aspect_ratio?: string;
  duration?: number | string;
  resolution?: string;
  adapt_cost?: number;
  cost?: number;
  user_points?: number;
  run_id?: number;
};

export type ImageProject = {
  id: number;
  user_id: number;
  title: string;
  description: string;
  cover_url: string;
  viewport: { x: number; y: number; zoom: number };
  is_public: boolean;
  is_official: boolean;
  node_count: number;
  owner_name: string;
  can_edit: boolean;
  create_time: number;
  update_time: number;
};

export type ImageProjectNode = {
  id: number;
  project_id: number;
  type: string;
  title: string;
  content: string;
  media_url: string;
  meta: Record<string, unknown>;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type ImageProjectEdge = {
  id: number;
  project_id: number;
  source_node_id: number;
  target_node_id: number;
  /** 输出端口：条件节点为 true / false，其余为空串 */
  source_handle: string;
  label: string;
  meta: Record<string, unknown>;
};

export type ImageProjectDetail = ImageProject & {
  nodes: ImageProjectNode[];
  edges: ImageProjectEdge[];
  run: RunSummary | null;
  steps: RunStepView[];
};

export type WorkflowRunResult = {
  runId: number | null;
  nodes: ImageProjectNode[];
  executed: number;
  skipped: number;
  failed: number;
  message: string;
};

export type RunStepView = {
  id: number;
  stepKey: string;
  orderIndex: number;
  stepKind: string;
  status: string;
  inputSnapshot: Record<string, unknown>;
  outputSnapshot: Record<string, unknown>;
  error: string;
  aiTaskId?: number | null;
  startedAt: string | null;
  finishedAt: string | null;
};

export type RunSummary = {
  id: number;
  kind: string;
  status: "queued" | "running" | "succeeded" | "failed" | "canceled";
  output: Record<string, unknown>;
  error: string;
  startedAt: string | null;
  finishedAt: string | null;
};

export type RunDetail = {
  run: RunSummary;
  steps: RunStepView[];
};

export type UploadedProjectFile = {
  url: string;
  fileName: string;
  size: number;
  mime: string;
};

export type PaymentMethod = {
  key: string;
  label: string;
  desc: string;
};

export type PaymentOrder = {
  order_no: string;
  package_id: number;
  package_name: string;
  points: number;
  amount: number;
  amount_yuan: string;
  channel: string;
  channel_label: string;
  status: string;
  pay_url: string;
  qr_code: string;
  create_time: number;
};
