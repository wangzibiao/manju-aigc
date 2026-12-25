"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, Pencil, Settings } from "lucide-react";
import { assetUrl, errorMessage } from "@/lib/api/client";
import { apiSceneLabel, vendorLabelForProvider } from "@/lib/provider-labels";
import {
  adminApiConfigs,
  adminDeleteApiConfig,
  adminSaveApiConfig,
  adminSaveSystemConfig,
  adminSaveVendorApiKey,
  adminSaveVendorOpenUrl,
  adminStorageCleanup,
  adminStorageMigrate,
  adminStorageStatus,
  adminSystemConfig,
  adminTestApiConfig,
  adminUploadSystemAsset,
  type AdminApiConfig,
  type AdminStorageMigrationResult,
  type AdminStorageStatus,
  type AdminSystemConfigRow,
} from "@/lib/api/admin";
import {
  AdminBadge,
  AdminButton,
  AdminEmpty,
  AdminField,
  AdminModal,
  AdminPanel,
  AdminTabs,
  confirmAction,
  inputClass,
  textareaClass,
  useAdminLoad,
  useAdminCan,
  useAdminToast,
} from "../ui";

/* -------------------------------------------------------------------------- */
/*                                  系统配置                                  */
/* -------------------------------------------------------------------------- */

const HIDDEN_CONFIG_KEYS = new Set(["app_update_server_url", "frontend_ui_variant"]);

const BRAND_KEYS = [
  "site_brand_name",
  "site_logo_text",
  "site_logo_url",
  "site_browser_title",
  "site_favicon_url",
  "site_brand_subtitle",
  "site_footer_name",
];

const COLOR_KEYS = new Set([
  "theme_primary_color",
  "theme_secondary_color",
  "theme_gradient_start_color",
  "theme_gradient_end_color",
  "theme_page_bg_color",
  "site_home_title_color",
  "site_home_subtitle_color",
  "site_home_feature_color",
  "h5_theme_primary_color",
  "h5_theme_secondary_color",
  "miniapp_theme_primary_color",
  "miniapp_theme_secondary_color",
]);

const LONG_TEXT_KEYS = new Set([
  "payment_alipay_private_key",
  "payment_alipay_public_key",
  "payment_wechat_private_key",
  "payment_wechat_platform_public_key",
  "content_moderation_text_words",
  "commerce_ad_law_words",
]);

const ASSET_META: Record<
  string,
  {
    kind: "logo" | "favicon" | "home-bg" | "home-demo-video" | "customer-service-qrcode" | "miniapp-share-cover";
    label: string;
    accept: string;
    success: string;
  }
> = {
  site_logo_url: { kind: "logo", label: "上传Logo图片", accept: "image/*,.svg", success: "Logo已上传" },
  site_favicon_url: { kind: "favicon", label: "上传ICO图标", accept: ".ico,image/png,image/svg+xml,image/jpeg,image/webp", success: "站点图标已上传" },
  site_home_bg_url: {
    kind: "home-bg",
    label: "上传首页背景图/视频",
    accept: "image/*,video/mp4,video/webm,video/quicktime",
    success: "首页背景图已上传",
  },
  site_home_demo_video_url: { kind: "home-demo-video", label: "上传右侧演示视频", accept: "video/*", success: "首页右侧演示视频已上传" },
  miniapp_share_cover_url: { kind: "miniapp-share-cover", label: "上传分享封面", accept: "image/*", success: "分享封面已上传" },
  site_customer_service_qrcode: { kind: "customer-service-qrcode", label: "上传客服二维码", accept: "image/*", success: "客服二维码已上传" },
};

const ACCOUNT_EXCLUDED_GROUPS = new Set([
  "site",
  "theme",
  "oss",
  "update",
  "payment",
  "miniapp",
  "share",
  "cron",
  "feature",
  "provider",
  "safety",
  "support",
  "billing",
  "商品",
]);

type ConfigGroup = {
  key: string;
  label: string;
  description: string;
  match: (row: AdminSystemConfigRow) => boolean;
};

const CONFIG_GROUPS: ConfigGroup[] = [
  {
    key: "brand",
    label: "品牌资料",
    description: "前台名称、Logo、浏览器标题、图标和页脚。",
    match: (row) => BRAND_KEYS.includes(row.config_key),
  },
  {
    key: "theme",
    label: "主题配色",
    description: "H5 和小程序共用一套颜色，支持主题色、辅助色、渐变和背景色。",
    match: (row) =>
      ["theme_primary_color", "theme_secondary_color", "theme_gradient_start_color", "theme_gradient_end_color", "theme_page_bg_color"].includes(row.config_key),
  },
  {
    key: "home",
    label: "首页展示",
    description: "首页大标题、副标题、标签、搜索框、背景图/视频和文字颜色。",
    match: (row) => row.group_name === "site" && row.config_key.includes("site_home_"),
  },
  {
    key: "support",
    label: "在线客服",
    description: "工作台左侧客服弹窗里的微信号、二维码和提示文案。",
    match: (row) => row.group_name === "support",
  },
  {
    key: "oss",
    label: "素材存储",
    description: "S3 兼容对象存储（AWS S3 / R2 / OSS / MinIO），配置不完整时自动回退本地磁盘。",
    match: (row) => row.group_name === "oss",
  },
  {
    key: "update",
    label: "在线更新",
    description: "应用版本号、更新服务器和应用标识。",
    match: (row) => row.group_name === "update",
  },
  {
    key: "payment",
    label: "支付配置",
    description: "支付宝当面付、微信支付开关和商户密钥。",
    match: (row) => row.group_name === "payment",
  },
  {
    key: "miniapp",
    label: "小程序配置",
    description: "微信小程序 AppID、AppSecret 和登录能力配置。",
    match: (row) => row.group_name === "miniapp",
  },
  {
    key: "share",
    label: "分享设置",
    description: "小程序首页分享给好友和分享到朋友圈的标题与封面。",
    match: (row) => row.group_name === "share",
  },
  {
    key: "cron",
    label: "计划任务",
    description: "生成记录自动同步和后台任务地址。",
    match: (row) => row.group_name === "cron",
  },
  {
    key: "feature",
    label: "功能开关",
    description: "控制 H5 和小程序页面功能显示。",
    match: (row) => row.group_name === "feature",
  },
  {
    key: "provider",
    label: "渠道名称",
    description: "统一修改 PC、H5 和小程序里的视频生成渠道显示名称。",
    match: (row) => row.group_name === "provider",
  },
  {
    key: "safety",
    label: "安全合规",
    description: "普通生成违规词检测和漫剧带货广告法避词。",
    match: (row) => row.group_name === "safety",
  },
  {
    key: "account",
    label: "账号与默认值",
    description: "注册赠送、默认开关和其他基础参数。",
    match: (row) => !ACCOUNT_EXCLUDED_GROUPS.has(row.group_name),
  },
];

function isVideoSource(value: string): boolean {
  return /\.(mp4|mov|webm|avi|mkv)(\?|#|$)/i.test(value);
}

function configControl(row: AdminSystemConfigRow, value: string, onChange: (value: string) => void) {
  if (row.value_type === "boolean") {
    return (
      <select className={inputClass} value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="1">开启</option>
        <option value="0">关闭</option>
      </select>
    );
  }
  if (row.config_key === "content_moderation_action") {
    return (
      <select className={inputClass} value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="block">命中后拦截</option>
        <option value="log">仅记录不拦截</option>
      </select>
    );
  }
  if (row.config_key === "site_home_hero_subtitle" || row.config_key === "site_home_hero_features") {
    return <textarea className={textareaClass} rows={3} value={value} onChange={(event) => onChange(event.target.value)} />;
  }
  if (LONG_TEXT_KEYS.has(row.config_key)) {
    return <textarea className={textareaClass} rows={7} spellCheck={false} value={value} onChange={(event) => onChange(event.target.value)} />;
  }
  if (COLOR_KEYS.has(row.config_key)) {
    const color = /^#[0-9a-f]{6}$/i.test(value) ? value : "#ffffff";
    return (
      <div className="flex items-center gap-2">
        <input className={inputClass} value={value} placeholder="#0f8f80 或 rgba(255,255,255,.82)" onChange={(event) => onChange(event.target.value)} />
        <input type="color" className="h-10 w-12 shrink-0 cursor-pointer rounded-lg border border-[#d3dbe7] bg-white p-1" value={color} onChange={(event) => onChange(event.target.value)} />
      </div>
    );
  }
  if (row.value_type === "password") {
    return <input type="password" className={inputClass} value={value} onChange={(event) => onChange(event.target.value)} />;
  }
  if (row.value_type === "number") {
    return <input type="number" className={inputClass} value={value} onChange={(event) => onChange(event.target.value)} />;
  }
  return <input className={inputClass} value={value} onChange={(event) => onChange(event.target.value)} />;
}

export function SystemConfigSection() {
  const notify = useAdminToast();
  const { data, loading, error, reload } = useAdminLoad(adminSystemConfig, []);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState("");
  const [activeGroupKey, setActiveGroupKey] = useState("brand");
  const [origin, setOrigin] = useState("");

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const values = useMemo(() => {
    const result: Record<string, string> = {};
    Object.values(data ?? {}).forEach((row) => {
      result[row.config_key] = row.config_value ?? "";
    });
    return result;
  }, [data]);

  const merged = useMemo(() => ({ ...values, ...draft }), [values, draft]);

  const groups = useMemo(() => {
    const rows = Object.values(data ?? {}).filter((row) => row.group_name !== "billing" && !HIDDEN_CONFIG_KEYS.has(row.config_key));
    return CONFIG_GROUPS.map((group) => ({
      ...group,
      items: rows.filter((row) => group.match(row)).sort((a, b) => a.sort - b.sort),
    })).filter((group) => group.items.length > 0);
  }, [data]);

  const activeGroup = groups.find((group) => group.key === activeGroupKey) ?? groups[0] ?? null;
  const cronUrl = `${origin}/index.php/api/cron/generation-sync?key=${encodeURIComponent(merged.cron_generation_key || "")}&limit=5`;

  function updateValue(key: string, value: string) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  async function handleUpload(row: AdminSystemConfigRow, file: File | null) {
    const meta = ASSET_META[row.config_key];
    if (!file || !meta) return;
    setUploading(row.config_key);
    try {
      const result = await adminUploadSystemAsset(meta.kind, file);
      await adminSaveSystemConfig({ [row.config_key]: result.url });
      notify(meta.success, "success");
      setDraft((current) => {
        const next = { ...current };
        delete next[row.config_key];
        return next;
      });
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setUploading("");
    }
  }

  async function handleSave() {
    setSaving(true);
    try {
      await adminSaveSystemConfig({ ...values, ...draft });
      notify("配置已保存", "success");
      setDraft({});
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setSaving(false);
    }
  }

  async function copyCronUrl() {
    try {
      await navigator.clipboard.writeText(cronUrl);
      notify("计划任务URL已复制", "success");
    } catch {
      notify("复制失败，请手动复制URL", "error");
    }
  }

  return (
    <AdminPanel
      title="系统配置"
      description="基础服务、素材存储和计划任务配置分组管理。"
      actions={
        <AdminButton onClick={() => void handleSave()} disabled={saving || loading}>{saving ? "保存中..." : "保存配置"}</AdminButton>
      }
    >
      {error ? <p className="mb-4 text-[13px] text-[#b42318]">{error}</p> : null}
      {loading ? (
        <div className="grid min-h-[180px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
      ) : !activeGroup ? (
        <AdminEmpty>暂无系统配置</AdminEmpty>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[220px_1fr]">
          <nav className="flex flex-wrap gap-2 lg:flex-col lg:gap-1">
            {groups.map((group) => {
              const active = group.key === activeGroup.key;
              return (
                <button
                  key={group.key}
                  type="button"
                  onClick={() => setActiveGroupKey(group.key)}
                  className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-[13px] transition ${
                    active ? "bg-[#eff4ff] font-semibold text-[#2563eb]" : "text-[#475467] hover:bg-[#f8fafc]"
                  }`}
                >
                  <span>{group.label}</span>
                  <span className={`text-[11px] ${active ? "text-[#2563eb]" : "text-[#98a2b3]"}`}>{group.items.length}</span>
                </button>
              );
            })}
          </nav>
          <div className="min-w-0">
            <div className="mb-4">
              <h3 className="text-[14px] font-semibold text-[#0f172a]">{activeGroup.label}</h3>
              <span className="mt-1 block text-[12px] text-[#7b8698]">{activeGroup.description}</span>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              {activeGroup.items.map((row) => {
                const meta = ASSET_META[row.config_key];
                const value = merged[row.config_key] ?? "";
                const preview = meta ? assetUrl(value) : "";
                return (
                  <div key={row.config_key} className="rounded-xl border border-[#eef1f6] bg-[#fbfdff] p-3">
                    <div className="mb-1.5">
                      <span className="text-[13px] font-medium text-[#374151]">{row.config_label || row.config_key}</span>
                    </div>
                    {configControl(row, value, (next) => updateValue(row.config_key, next))}
                    {row.remark ? <p className="mt-1 text-[12px] leading-5 text-[#7b8698]">{row.remark}</p> : null}
                    {activeGroup.key === "cron" && row.config_key === "cron_generation_key" ? (
                      <div className="mt-2 rounded-lg border border-[#d6e8ff] bg-[#f2f8ff] p-3">
                        <p className="text-[13px] font-semibold text-[#2563eb]">完整计划任务 URL</p>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <input className={inputClass} readOnly value={cronUrl} />
                          <AdminButton size="sm" variant="ghost" onClick={() => void copyCronUrl()}>复制URL</AdminButton>
                        </div>
                      </div>
                    ) : null}
                    {meta ? (
                      <div className="mt-2 rounded-lg border border-[#e8eef7] bg-white p-2">
                        {preview ? (
                          isVideoSource(preview) ? (
                            <video src={preview} controls className="max-h-[140px] w-full rounded-md bg-black" />
                          ) : (
                            <img src={preview} alt={row.config_label || row.config_key} className="max-h-[120px] rounded-md object-contain" />
                          )
                        ) : (
                          <p className="text-[12px] text-[#98a2b3]">尚未上传文件</p>
                        )}
                        <div className="mt-1 flex items-center justify-between gap-2">
                          <span className="truncate font-mono text-[11px] text-[#98a2b3]">{value || "-"}</span>
                          <div className="flex shrink-0 items-center gap-2">
                            {value ? (
                              <button type="button" className="text-[12px] text-[#7b8698] hover:text-[#d92d20]" onClick={() => updateValue(row.config_key, "")}>×</button>
                            ) : null}
                            <label className="cursor-pointer text-[12px] font-medium text-[#2563eb] hover:underline">
                              {uploading === row.config_key ? "上传中..." : meta.label}
                              <input
                                type="file"
                                className="hidden"
                                accept={meta.accept}
                                onChange={(event) => void handleUpload(row, event.target.files?.[0] ?? null)}
                              />
                            </label>
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
            {activeGroup.key === "oss" ? <StorageOpsPanel /> : null}
          </div>
        </div>
      )}
    </AdminPanel>
  );
}

function StorageOpsPanel() {
  const notify = useAdminToast();
  const [status, setStatus] = useState<AdminStorageStatus | null>(null);
  const [busy, setBusy] = useState("");
  const [migration, setMigration] = useState<AdminStorageMigrationResult | null>(null);

  async function refresh() {
    setBusy("status");
    try {
      setStatus(await adminStorageStatus());
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setBusy("");
    }
  }

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCleanup() {
    if (!confirmAction("将删除已到期的原始文件（成品默认永久保留），确定继续？")) return;
    setBusy("cleanup");
    try {
      const result = await adminStorageCleanup();
      notify(`清理完成：删除 ${result.deleted} / 扫描 ${result.scanned}`, result.failed ? "error" : "success");
      await refresh();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setBusy("");
    }
  }

  async function handleMigrate(dryRun: boolean) {
    if (!dryRun && !confirmAction("将把本地存量文件上传到 S3，成功后站内短地址不变，确定继续？")) return;
    setBusy(dryRun ? "dry" : "migrate");
    try {
      const result = await adminStorageMigrate({ dry_run: dryRun, limit: 100 });
      setMigration(result);
      notify(
        dryRun ? `预检完成：待迁移 ${result.keys.length} 个` : `迁移完成：成功 ${result.migrated}、失败 ${result.failed}`,
        result.failed ? "error" : "success",
      );
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="mt-4 rounded-xl border border-[#e8eef7] bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-[13px] font-semibold text-[#0f172a]">存储运维</h4>
          <p className="mt-1 text-[12px] text-[#7b8698]">查看当前生效后端；迁移本地存量文件；清理到期原始文件。</p>
        </div>
        <AdminButton size="sm" variant="ghost" onClick={() => void refresh()} disabled={busy !== ""}>
          {busy === "status" ? "读取中..." : "刷新状态"}
        </AdminButton>
      </div>

      {status ? (
        <div className="mt-3 grid gap-2 text-[12px] text-[#475467] md:grid-cols-2">
          <p>
            当前后端：
            <AdminBadge tone={status.ready ? "green" : "gray"}>{status.backend === "s3" ? "S3 对象存储" : "本地磁盘"}</AdminBadge>
            <span className="ml-2 text-[#7b8698]">{status.reason}</span>
          </p>
          <p>Endpoint：{status.endpointHost || "-"}</p>
          <p>Bucket：{status.bucket || "-"}</p>
          <p>Region：{status.region || "-"}</p>
          <p>签名有效期：{status.signedUrlTtl}s</p>
          <p>
            保留策略：原始 {status.originalRetentionDays > 0 ? `${status.originalRetentionDays} 天` : "永久"} / 成品{" "}
            {status.finalRetentionDays > 0 ? `${status.finalRetentionDays} 天` : "永久"}
          </p>
          <p className="md:col-span-2">对象前缀：{status.keyPrefix || "-"}</p>
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <AdminButton size="sm" variant="ghost" onClick={() => void handleCleanup()} disabled={busy !== ""}>
          {busy === "cleanup" ? "清理中..." : "清理到期文件"}
        </AdminButton>
        <AdminButton size="sm" variant="ghost" onClick={() => void handleMigrate(true)} disabled={busy !== ""}>
          {busy === "dry" ? "预检中..." : "迁移预检"}
        </AdminButton>
        <AdminButton size="sm" variant="ghost" onClick={() => void handleMigrate(false)} disabled={busy !== "" || !status?.ready}>
          {busy === "migrate" ? "迁移中..." : "迁移到 S3"}
        </AdminButton>
      </div>

      {migration ? (
        <div className="mt-3 rounded-lg border border-[#eef1f6] bg-[#fbfdff] p-3 text-[12px] text-[#475467]">
          <p>
            {migration.dryRun ? "预检" : "迁移"}：扫描 {migration.scanned}，待处理 {migration.keys.length}，成功{" "}
            {migration.migrated}，跳过 {migration.skipped}，失败 {migration.failed}
            {migration.localDeleted ? `，已删本地 ${migration.localDeleted}` : ""}
          </p>
          {migration.keys.length ? (
            <p className="mt-1 break-all font-mono text-[11px] text-[#7b8698]">{migration.keys.slice(0, 5).join("、")}</p>
          ) : null}
          {migration.errors.length ? (
            <p className="mt-1 text-[#b42318]">{migration.errors.join("；")}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                                接口能力配置                                */
/* -------------------------------------------------------------------------- */

type ModelOption = { label: string; value: string };

type ApiProviderChoice = {
  provider: string;
  providerLabel: string;
  registerUrl?: string;
  endpoint: string;
  endpointPlaceholder?: string;
  apiKeyPlaceholder: string;
  model: string;
  modelPlaceholder?: string;
  models?: ModelOption[];
  priceNote?: string;
  extra?: string;
};

type ApiCapability = {
  key: string;
  scene: string;
  title: string;
  desc: string;
  name: string;
  provider: string;
  providerLabel: string;
  registerUrl?: string;
  endpoint: string;
  endpointPlaceholder?: string;
  apiKeyPlaceholder: string;
  model: string;
  modelPlaceholder?: string;
  models?: ModelOption[];
  priceNote?: string;
  priority: number;
  extra?: string;
  params?: string;
  providers?: ApiProviderChoice[];
};

const API_CAPABILITIES: ApiCapability[] = [
  {
    key: "vision_analyze",
    scene: "vision_analyze",
    title: "视觉理解",
    desc: "识别图片和视频画面，生成可用于后续创作的画面描述。",
    name: "千问视觉解析",
    provider: "qwen",
    providerLabel: "阿里云百炼",
    registerUrl: "https://bailian.console.aliyun.com/",
    endpoint: "",
    endpointPlaceholder: "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions",
    apiKeyPlaceholder: "填入百炼 API Key",
    model: "",
    modelPlaceholder: "qwen3.8-omni-flash",
    priority: 10,
  },
  {
    key: "asr_transcribe",
    scene: "asr_transcribe",
    title: "音频转写",
    desc: "把视频里的语音转成文字，供后续文案整理使用。",
    name: "阿里音频口播转写",
    provider: "dashscope_paraformer",
    providerLabel: "阿里云百炼",
    registerUrl: "https://bailian.console.aliyun.com/",
    endpoint: "",
    endpointPlaceholder: "https://dashscope.aliyuncs.com/api/v1/services/audio/asr/transcription",
    apiKeyPlaceholder: "填入百炼 API Key",
    model: "",
    modelPlaceholder: "paraformer-v2",
    priority: 20,
  },
  {
    key: "copy_generate",
    scene: "copy_generate",
    title: "文案生成",
    desc: "根据解析内容生成口播、分镜脚本和发布文案。",
    name: "DeepSeek文案整理",
    provider: "deepseek",
    providerLabel: "DeepSeek",
    registerUrl: "https://platform.deepseek.com/",
    endpoint: "",
    endpointPlaceholder: "https://api.deepseek.com/chat/completions",
    apiKeyPlaceholder: "填入 DeepSeek API Key",
    model: "",
    modelPlaceholder: "deepseek-flash",
    priority: 30,
  },
  {
    key: "link_parse",
    scene: "link_parse",
    title: "链接解析",
    desc: "解析抖音、快手等平台分享链接里的视频和图片素材。",
    name: "ifphp 链接解析",
    provider: "ifphp_parse",
    providerLabel: "ifphp 聚合解析",
    registerUrl: "https://api-new.ifphp.com/docs/5",
    endpoint: "",
    endpointPlaceholder: "https://api-new.ifphp.com/api/svparse",
    apiKeyPlaceholder: "填入解析服务 API Key",
    model: "",
    modelPlaceholder: "一般不需要填写模型",
    priority: 40,
  },
  {
    key: "video_generate_pixverse",
    scene: "video_generate",
    title: "视频生成（爱诗）",
    desc: "使用爱诗 PixVerse 生成人物和场景视频，支持 540P/720P/1080P。",
    name: "阿里百炼爱诗视频接口",
    provider: "aliyun_pixverse",
    providerLabel: "阿里云百炼",
    registerUrl: "https://bailian.console.aliyun.com/",
    endpoint: "",
    endpointPlaceholder: "填写业务空间 ID 后自动生成接口地址",
    apiKeyPlaceholder: "填入百炼 API Key",
    model: "pixverse/pixverse-c1-t2v",
    modelPlaceholder: "pixverse/pixverse-c1-t2v",
    priority: 50,
  },
  {
    key: "video_generate_wan",
    scene: "video_generate",
    title: "视频生成（万相3.0）",
    desc: "使用阿里万相 wan3.0-video 生成视频，支持 480P/720P/1080P。",
    name: "阿里百炼万相3.0视频接口",
    provider: "aliyun_wan",
    providerLabel: "阿里云百炼",
    registerUrl: "https://bailian.console.aliyun.com/",
    endpoint: "",
    endpointPlaceholder: "填写业务空间 ID 后自动生成接口地址",
    apiKeyPlaceholder: "填入百炼 API Key",
    model: "wan3.0-video",
    modelPlaceholder: "wan3.0-video",
    models: [
      { label: "wan3.0-video（480P 0.3元/秒 · 720P 0.6元/秒 · 1080P 1.2元/秒）", value: "wan3.0-video" },
    ],
    priceNote: "计费：视频生成（480P）0.3元/秒 · 视频生成（720P）0.6元/秒 · 视频生成（1080P）1.2元/秒",
    priority: 51,
    params: JSON.stringify({ resolution: "720P" }),
  },
  {
    key: "video_generate_grok",
    scene: "video_generate",
    title: "视频生成（Grok）",
    desc: "使用多米 Grok 渠道生成短视频。",
    name: "多米特惠渠道视频生成",
    provider: "duomi_grok",
    providerLabel: "多米 Grok",
    registerUrl: "https://duomiapi.com/user/register?cps=GUJujvAY",
    endpoint: "https://duomiapi.com/v1/videos/generations",
    endpointPlaceholder: "https://duomiapi.com/v1/videos/generations",
    apiKeyPlaceholder: "填入多米 API Key",
    model: "veo3.1-fast",
    modelPlaceholder: "veo3.1-fast",
    priority: 50,
  },
  {
    key: "video_generate_jimeng",
    scene: "video_generate_jimeng",
    title: "视频生成（即梦）",
    desc: "使用豆包 Seedance 模型生成视频，可选多米、Monster 或 MEAI 渠道。",
    name: "即梦2.0视频生成",
    provider: "duomi_jimeng",
    providerLabel: "多米即梦",
    endpoint: "https://duomiapi.com/api/v3/contents/generations/tasks",
    endpointPlaceholder: "https://duomiapi.com/api/v3/contents/generations/tasks",
    apiKeyPlaceholder: "填入渠道 API Key",
    model: "doubao-seedance-2-0-260128",
    modelPlaceholder: "doubao-seedance-2-0-260128",
    priority: 55,
    providers: [
      {
        provider: "duomi_jimeng",
        providerLabel: "多米即梦",
        registerUrl: "https://duomiapi.com/user/register?cps=GUJujvAY",
        endpoint: "https://duomiapi.com/api/v3/contents/generations/tasks",
        apiKeyPlaceholder: "填入多米 API Key",
        model: "doubao-seedance-2-0-260128",
        modelPlaceholder: "doubao-seedance-2-0-260128",
      },
      {
        provider: "monster_jimeng",
        providerLabel: "Monster 即梦",
        registerUrl: "https://api.monsterapi.ai/",
        endpoint: "https://api.monsterapi.ai/v1/video/generations",
        apiKeyPlaceholder: "填入 Monster API Key",
        model: "doubao-seedance-2-0-260128",
        modelPlaceholder: "doubao-seedance-2-0-260128",
      },
      {
        provider: "meaicc_jimeng",
        providerLabel: "MEAI 即梦",
        registerUrl: "https://api.meaicc.com/",
        endpoint: "https://api.meaicc.com/v1/videos",
        apiKeyPlaceholder: "填入 MEAI API Key",
        model: "sd-2-c1",
        models: [
          { label: "C1 · Seedance 2.0", value: "sd-2-c1" },
          { label: "C2 · Seedance 2.0", value: "sd-2-c2" },
          { label: "C3 · Seedance 2.0", value: "sd-2-c3" },
          { label: "C4 · Seedance 2.0", value: "sd-2-c4" },
          { label: "C5 · Seedance 2.0", value: "sd-2-c5" },
          { label: "C6 · Seedance 2.0", value: "sd-2-c6" },
          { label: "C7 · Seedance 2.0", value: "sd-2-c7" },
          { label: "C8 · Seedance 2.0", value: "sd-2-c8" },
        ],
      },
    ],
  },
  {
    key: "image_generate",
    scene: "image_generate",
    title: "图片生成",
    desc: "使用 GPT Image 生成产品图和参考图。",
    name: "多米图片生成",
    provider: "duomi_gpt",
    providerLabel: "多米 GPT",
    registerUrl: "https://duomiapi.com/user/register?cps=GUJujvAY",
    endpoint: "https://duomiapi.com/v1/images/generations?async=true",
    endpointPlaceholder: "https://duomiapi.com/v1/images/generations?async=true",
    apiKeyPlaceholder: "填入多米 API Key",
    model: "gpt-image-2",
    modelPlaceholder: "gpt-image-2",
    priority: 60,
  },
  {
    key: "tts_generate",
    scene: "tts_generate",
    title: "语音合成",
    desc: "把逐镜口播脚本合成为配音音频，供字幕对齐与成片使用。",
    name: "OpenAI 兼容语音合成",
    provider: "openai_tts",
    providerLabel: "OpenAI 兼容语音接口",
    registerUrl: "https://platform.openai.com/",
    endpoint: "",
    endpointPlaceholder: "https://api.openai.com/v1/audio/speech",
    apiKeyPlaceholder: "填入语音接口 API Key",
    model: "tts-1",
    modelPlaceholder: "tts-1",
    priority: 65,
    params: JSON.stringify({ voice: "alloy", response_format: "mp3", speed: 1 }),
  },
  {
    key: "tts_generate_qwen",
    scene: "tts_generate",
    title: "语音合成（Qwen-Audio）",
    desc: "使用阿里百炼 Qwen-Audio TTS 模型合成语音，按字符计费。",
    name: "阿里百炼 Qwen-Audio 语音合成",
    provider: "aliyun_qwen_tts",
    providerLabel: "阿里云百炼",
    registerUrl: "https://bailian.console.aliyun.com/",
    endpoint: "",
    endpointPlaceholder: "填写业务空间 ID 后自动生成接口地址",
    apiKeyPlaceholder: "填入百炼 API Key",
    model: "qwen-audio-3.0-tts-flash",
    modelPlaceholder: "qwen-audio-3.0-tts-flash",
    models: [
      { label: "qwen-audio-3.0-tts-flash · 1 元/万字符", value: "qwen-audio-3.0-tts-flash" },
      { label: "qwen-audio-3.0-tts-plus · 1.4 元/万字符", value: "qwen-audio-3.0-tts-plus" },
    ],
    priceNote: "计费：qwen-audio-3.0-tts-flash 1元/万字符 · qwen-audio-3.0-tts-plus 1.4元/万字符",
    priority: 66,
    params: JSON.stringify({ voice: "Cherry", format: "mp3", speed: 1 }),
  },
  {
    key: "tts_generate_cosyvoice",
    scene: "tts_generate",
    title: "语音合成（CosyVoice）",
    desc: "使用阿里百炼 CosyVoice WebSocket 合成语音，按字符计费。",
    name: "阿里百炼 CosyVoice 语音合成",
    provider: "aliyun_cosyvoice",
    providerLabel: "阿里云百炼",
    registerUrl: "https://bailian.console.aliyun.com/",
    endpoint: "wss://dashscope.aliyuncs.com/api-ws/v1/inference",
    endpointPlaceholder: "wss://dashscope.aliyuncs.com/api-ws/v1/inference",
    apiKeyPlaceholder: "填入百炼 API Key",
    model: "cosyvoice-v3.5-flash",
    modelPlaceholder: "cosyvoice-v3.5-flash",
    models: [
      { label: "cosyvoice-v3.5-flash · 0.8 元/万字符", value: "cosyvoice-v3.5-flash" },
      { label: "cosyvoice-v3.5-plus · 1.5 元/万字符", value: "cosyvoice-v3.5-plus" },
    ],
    priceNote: "计费：cosyvoice-v3.5-flash 0.8元/万字符 · cosyvoice-v3.5-plus 1.5元/万字符",
    priority: 67,
    params: JSON.stringify({ voice: "longxiaochun_v2", format: "mp3", sample_rate: 22050 }),
  },
];

function parseJsonObject(value: string | undefined): Record<string, string> {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const result: Record<string, string> = {};
      Object.entries(parsed as Record<string, unknown>).forEach(([key, item]) => {
        result[key] = typeof item === "string" ? item : String(item ?? "");
      });
      return result;
    }
    return {};
  } catch {
    return {};
  }
}

function workspaceFromText(text: string): string {
  const value = String(text || "").trim();
  if (!value) return "";
  const llm = value.match(/llm-[a-z0-9-]+/i);
  if (llm) return llm[0];
  const domain = value.match(/^(?:https?:\/\/)?([a-z0-9-]+)\.cn-beijing\.maas\.aliyuncs\.com/i);
  if (domain) return domain[1];
  return value;
}

const VIDEO_SYNTHESIS_PATH = "/api/v1/services/aigc/video-generation/video-synthesis";
const QWEN_TTS_PATH = "/api/v1/services/audio/tts/SpeechSynthesizer";
const WORKSPACE_ENDPOINT_PATHS: Record<string, string> = {
  aliyun_pixverse: VIDEO_SYNTHESIS_PATH,
  aliyun_wan: VIDEO_SYNTHESIS_PATH,
  aliyun_qwen_tts: QWEN_TTS_PATH,
};

function needsWorkspaceEndpoint(provider: string): boolean {
  return provider in WORKSPACE_ENDPOINT_PATHS;
}

function aliyunWorkspaceEndpoint(provider: string, workspace: string): string {
  const suffix = WORKSPACE_ENDPOINT_PATHS[provider];
  let value = workspaceFromText(workspace);
  if (!suffix || !value) return "";
  if (!/^https?:\/\//i.test(value)) value = `https://${value}.cn-beijing.maas.aliyuncs.com`;
  const base = value
    .replace(/\/+$/, "")
    .replace(
      /\/(?:compatible-mode\/v1|api\/v1\/services\/aigc\/video-generation\/video-synthesis|api\/v1\/services\/audio\/tts\/SpeechSynthesizer)$/i,
      "",
    );
  return `${base}${suffix}`;
}

function findApiConfig(cap: ApiCapability, configs: AdminApiConfig[]): AdminApiConfig | null {
  const candidates = configs.filter((config) => config.scene === cap.scene);
  if (!candidates.length) return null;
  const providers = new Set([cap.provider, ...(cap.providers ?? []).map((item) => item.provider)]);
  const matched = candidates.filter((config) => providers.has(config.provider));
  if (!matched.length) return null;
  return matched.find((config) => Number(config.status) === 1) ?? matched[0] ?? null;
}

type ApiDraft = {
  id: number;
  name: string;
  provider: string;
  original_provider: string;
  scene: string;
  endpoint: string;
  api_key: string;
  model: string;
  status: number;
  priority: number;
  extra: string;
  protocol: string;
  params: string;
  workspace_id: string;
};

function providerChoiceOf(cap: ApiCapability, provider: string): ApiProviderChoice | undefined {
  const options = cap.providers ?? [];
  if (options.length) return options.find((item) => item.provider === provider) ?? options[0];
  return {
    provider: cap.provider,
    providerLabel: cap.providerLabel,
    registerUrl: cap.registerUrl,
    endpoint: cap.endpoint,
    endpointPlaceholder: cap.endpointPlaceholder,
    apiKeyPlaceholder: cap.apiKeyPlaceholder,
    model: cap.model,
    modelPlaceholder: cap.modelPlaceholder,
    models: cap.models,
    priceNote: cap.priceNote,
    extra: cap.extra,
  };
}

function buildApiDraft(cap: ApiCapability, config: AdminApiConfig | null, providerOverride?: string): ApiDraft {
  const choice = providerChoiceOf(cap, providerOverride || config?.provider || cap.provider);
  const provider = providerOverride || config?.provider || choice?.provider || cap.provider;
  const secret = config?.api_key || "";
  const draft: ApiDraft = {
    id: config?.id ?? 0,
    name: config?.name || cap.name,
    provider,
    original_provider: config?.provider || "",
    scene: cap.scene,
    endpoint: config?.endpoint || choice?.endpoint || cap.endpoint,
    api_key: /^\*+/.test(secret) ? "" : secret,
    model: config?.model ?? choice?.model ?? cap.model,
    status: config ? Number(config.status ?? 1) : 1,
    priority: config ? Number(config.priority ?? cap.priority) : cap.priority,
    extra: config?.extra || choice?.extra || cap.extra || "",
    protocol: config?.protocol || "",
    params: config?.params || cap.params || "",
    workspace_id: "",
  };
  if (needsWorkspaceEndpoint(provider)) {
    const extra = parseJsonObject(config?.extra);
    draft.workspace_id = config?.workspace_id || extra.workspace_id || extra.base_url || workspaceFromText(config?.endpoint || "");
    draft.endpoint = aliyunWorkspaceEndpoint(provider, draft.workspace_id);
    if (provider === "aliyun_pixverse") {
      if (!draft.model) draft.model = "pixverse/pixverse-c1-t2v";
      if (!config) {
        draft.extra = JSON.stringify({
          workspace_id: draft.workspace_id,
          image_model: "pixverse/pixverse-c1-it2v",
          audio: true,
          watermark: false,
        });
      }
    }
  }
  return draft;
}

function capabilityForLooseConfig(config: AdminApiConfig): ApiCapability {
  const scene = config.scene || "";
  return {
    key: `config_${config.id}`,
    scene,
    title: apiSceneLabel(scene),
    desc: "由后台直接维护的上游厂商渠道配置。",
    name: config.name || `${vendorLabelForProvider(config.provider)}渠道`,
    provider: config.provider,
    providerLabel: vendorLabelForProvider(config.provider),
    endpoint: config.endpoint || "",
    endpointPlaceholder: "https://...",
    apiKeyPlaceholder: "填入 API Key",
    model: config.model || "",
    modelPlaceholder: "填写模型 ID",
    priority: Number(config.priority ?? 0),
    extra: config.extra || "",
    params: config.params,
  };
}

type VendorChannelEntry = {
  key: string;
  cap: ApiCapability;
  provider: string;
  config: AdminApiConfig | null;
};

type VendorGroup = {
  vendor: string;
  registerUrl: string;
  channels: VendorChannelEntry[];
  configs: AdminApiConfig[];
};

const VENDOR_AVATAR_CLASSES = [
  "from-[#3b82f6] to-[#2563eb]",
  "from-[#a855f7] to-[#7c3aed]",
  "from-[#22c55e] to-[#16a34a]",
  "from-[#f97316] to-[#ea580c]",
  "from-[#ec4899] to-[#db2777]",
  "from-[#6366f1] to-[#4f46e5]",
  "from-[#ef4444] to-[#dc2626]",
  "from-[#14b8a6] to-[#0d9488]",
];

function apiRegisterUrl(cap: ApiCapability, provider: string): string {
  return providerChoiceOf(cap, provider)?.registerUrl || cap.registerUrl || "";
}

function defaultVendorOpenUrl(vendor: string): string {
  for (const capItem of API_CAPABILITIES) {
    const choices: Pick<ApiProviderChoice, "provider" | "registerUrl">[] = capItem.providers?.length
      ? capItem.providers
      : [{ provider: capItem.provider, registerUrl: capItem.registerUrl }];
    for (const choice of choices) {
      if (vendorLabelForProvider(choice.provider) !== vendor) continue;
      const url = choice.registerUrl || capItem.registerUrl || "";
      if (url) return url;
    }
  }
  return "";
}

function apiKeySummary(group: VendorGroup): { text: string; configured: boolean } {
  if (!group.configs.length) return { text: "未配置渠道", configured: false };
  const keys = group.configs.map((config) => (config.api_key || "").trim());
  const distinct = new Set(keys.filter(Boolean));
  if (!distinct.size) return { text: `${group.configs.length} 个渠道 · 未填写 Key`, configured: false };
  if (distinct.size > 1 || keys.some((key) => !key)) {
    return { text: `${group.configs.length} 个渠道 · Key 待统一`, configured: false };
  }
  return { text: `${group.configs.length} 个渠道 · API Key 已配置`, configured: true };
}

export function ApiConfigsSection() {
  const notify = useAdminToast();
  const router = useRouter();
  const canEditChannelCost = useAdminCan("trade:config");
  const [view, setView] = useState<"providers" | "channels">("providers");
  const { data, loading, error, reload } = useAdminLoad(adminApiConfigs, []);
  const [editing, setEditing] = useState<{ cap: ApiCapability; draft: ApiDraft } | null>(null);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState(0);
  const [activeVendorName, setActiveVendorName] = useState<string | null>(null);
  const [vendorKeyInput, setVendorKeyInput] = useState("");
  const [savingVendorKey, setSavingVendorKey] = useState(false);
  const [vendorUrlInput, setVendorUrlInput] = useState("");
  const [savingVendorUrl, setSavingVendorUrl] = useState(false);

  const groups = useMemo(() => {
    const configs = data?.configs ?? [];
    const vendorUrls = data?.vendor_urls ?? {};
    const matched = new Set<number>();
    const map = new Map<string, VendorGroup>();
    const ensure = (vendor: string, registerUrl = "") => {
      const effective = (vendorUrls[vendor] || "").trim() || registerUrl;
      let group = map.get(vendor);
      if (!group) {
        group = { vendor, registerUrl: effective, channels: [], configs: [] };
        map.set(vendor, group);
      } else if (!group.registerUrl && effective) {
        group.registerUrl = effective;
      }
      return group;
    };
    const sortConfigs = (items: AdminApiConfig[]) =>
      [...items].sort(
        (a, b) =>
          Number(Number(b.status) === 1) - Number(Number(a.status) === 1) ||
          Number(a.priority ?? 0) - Number(b.priority ?? 0) ||
          a.id - b.id,
      );
    for (const capItem of API_CAPABILITIES) {
      const choices: Pick<ApiProviderChoice, "provider" | "registerUrl">[] = capItem.providers?.length
        ? capItem.providers
        : [{ provider: capItem.provider, registerUrl: capItem.registerUrl }];
      for (const choice of choices) {
        const vendor = vendorLabelForProvider(choice.provider);
        const group = ensure(vendor, choice.registerUrl || capItem.registerUrl || "");
        const matches = sortConfigs(
          configs.filter(
            (config) => config.scene === capItem.scene && config.provider === choice.provider,
          ),
        );
        if (matches.length) {
          for (const config of matches) {
            matched.add(config.id);
            group.channels.push({
              key: `cap_${capItem.key}_${choice.provider}_${config.id}`,
              cap: capItem,
              provider: config.provider,
              config,
            });
          }
        } else {
          group.channels.push({
            key: `cap_${capItem.key}_${choice.provider}`,
            cap: capItem,
            provider: choice.provider,
            config: null,
          });
        }
      }
    }
    for (const config of configs) {
      if (matched.has(config.id)) continue;
      matched.add(config.id);
      const vendor = vendorLabelForProvider(config.provider);
      const group = ensure(vendor);
      group.channels.push({
        key: `config_${config.id}`,
        cap: capabilityForLooseConfig(config),
        provider: config.provider,
        config,
      });
    }
    return Array.from(map.values()).map((group) => ({
      ...group,
      channels: [...group.channels].sort((a, b) => {
        const configuredDiff = Number(!!b.config) - Number(!!a.config);
        if (configuredDiff) return configuredDiff;
        return (
          Number(a.config?.priority ?? a.cap.priority) -
          Number(b.config?.priority ?? b.cap.priority)
        );
      }),
      configs: sortConfigs(
        group.channels
          .map((entry) => entry.config)
          .filter((config): config is AdminApiConfig => !!config),
      ),
    }));
  }, [data]);

  const channelEntries = useMemo(
    () => groups.flatMap((group) => group.channels.map((channel) => ({ ...channel, vendor: group.vendor }))),
    [groups],
  );

  const activeVendor = groups.find((group) => group.vendor === activeVendorName) ?? null;
  const activeVendorConfigs = activeVendor?.configs ?? [];
  const activeVendorUrlOverride = activeVendor ? (data?.vendor_urls?.[activeVendor.vendor] || "").trim() : "";
  const activeVendorKeyConfigured = Boolean(
    activeVendor && (
      data?.vendor_keys?.[activeVendor.vendor] ||
      activeVendorConfigs.some((config) => config.has_api_key || Boolean(config.api_key))
    ),
  );

  async function handleTestConnection(config: AdminApiConfig) {
    if (testingId) return;
    setTestingId(config.id);
    try {
      const result = await adminTestApiConfig(config.id);
      notify(result.message, result.ok ? "success" : result.reachable ? "info" : "error");
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setTestingId(0);
    }
  }

  async function handleSaveVendorKey() {
    if (!activeVendor || savingVendorKey) return;
    const apiKey = vendorKeyInput.trim();
    if (!apiKey) {
      notify("请填写 API Key", "error");
      return;
    }
    const confirmed = window.confirm(
      `此操作会替换 ${activeVendor.vendor} 的唯一共用 API Key，供该服务商下 ${activeVendorConfigs.length} 个模型接入使用。当前其中 ${activeVendorConfigs.filter((config) => (config.used_by_methods ?? []).some((method) => method.enabled)).length} 个被启用计费项引用。确认继续？`,
    );
    if (!confirmed) return;
    setSavingVendorKey(true);
    try {
      const providerCodes = [...new Set(activeVendor.channels.map((channel) => channel.provider))];
      const result = await adminSaveVendorApiKey(activeVendor.vendor, apiKey, providerCodes);
      notify(`服务商 API Key 已加密保存，并应用到 ${result.updated} 个模型接入；新建模型会自动复用`, "success");
      setVendorKeyInput("");
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setSavingVendorKey(false);
    }
  }

  async function handleSaveVendorUrl() {
    if (!activeVendor || savingVendorUrl) return;
    const openUrl = vendorUrlInput.trim();
    if (!openUrl) {
      notify("请填写开放平台地址", "error");
      return;
    }
    setSavingVendorUrl(true);
    try {
      const result = await adminSaveVendorOpenUrl(activeVendor.vendor, openUrl);
      notify("开放平台地址已保存", "success");
      setVendorUrlInput(result.open_url);
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setSavingVendorUrl(false);
    }
  }

  async function handleResetVendorUrl() {
    if (!activeVendor || savingVendorUrl) return;
    setSavingVendorUrl(true);
    try {
      await adminSaveVendorOpenUrl(activeVendor.vendor, "");
      const fallback = defaultVendorOpenUrl(activeVendor.vendor) || activeVendorConfigs[0]?.endpoint || "";
      notify("已恢复内置开放平台地址", "success");
      setVendorUrlInput(fallback);
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setSavingVendorUrl(false);
    }
  }

  async function copyOpenPlatformUrl(url: string) {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      notify("开放平台地址已复制", "success");
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = url;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand("copy");
        notify("开放平台地址已复制", "success");
      } catch {
        notify("复制失败，请手动复制", "error");
      } finally {
        document.body.removeChild(textarea);
      }
    }
  }

  function openEditor(cap: ApiCapability, config: AdminApiConfig | null, providerOverride?: string) {
    closeVendor();
    setView("channels");
    setEditing({ cap, draft: buildApiDraft(cap, config, providerOverride) });
  }

  function openVendor(group: VendorGroup) {
    setActiveVendorName(group.vendor);
    setVendorKeyInput("");
    setVendorUrlInput(group.registerUrl || group.configs[0]?.endpoint || "");
  }

  function closeVendor() {
    setActiveVendorName(null);
    setVendorKeyInput("");
    setVendorUrlInput("");
  }

  function patchDraft(patch: Partial<ApiDraft>) {
    setEditing((current) => (current ? { ...current, draft: { ...current.draft, ...patch } } : current));
  }

  function changeProvider(provider: string) {
    if (!editing) return;
    const config = findApiConfig(editing.cap, (data?.configs ?? []).filter((item) => item.provider === provider)) ?? null;
    setEditing({ cap: editing.cap, draft: buildApiDraft(editing.cap, config, provider) });
  }

  async function handleSave() {
    if (!editing) return;
    const draft = editing.draft;
    if (!draft.name.trim() || !draft.provider.trim()) {
      notify("请填写接口名称与渠道标识", "error");
      return;
    }
    const paramsText = draft.params.trim();
    if (paramsText) {
      try {
        const parsed: unknown = JSON.parse(paramsText);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid");
      } catch {
        notify("参数映射需为 JSON 对象", "error");
        return;
      }
    }
    const savedConfig = (data?.configs ?? []).find((item) => item.id === draft.id);
    const enabledRefs = (savedConfig?.used_by_methods ?? []).filter((method) => method.enabled);
    if (draft.id && enabledRefs.length) {
      const names = enabledRefs.map((method) => `${method.name}（${method.key}）`).join("、");
      if (Number(draft.status) === 0) {
        notify(`该调用渠道正被启用的计费项引用（${names}），请先停用计费项或更换其路由`, "error");
        return;
      }
      if (!draft.endpoint.trim()) {
        notify(`该调用渠道正被启用的计费项引用（${names}），调用地址不能为空`, "error");
        return;
      }
    }
    setSaving(true);
    try {
      const payload: Record<string, unknown> = { ...draft };
      delete payload.id;
      delete payload.original_provider;
      if (needsWorkspaceEndpoint(draft.provider)) {
        payload.endpoint = aliyunWorkspaceEndpoint(draft.provider, draft.workspace_id);
        payload.workspace_id = workspaceFromText(draft.workspace_id);
      }
      if (!String(payload.api_key || "").trim()) delete payload.api_key;
      await adminSaveApiConfig(payload, draft.id);
      notify("模型接入已保存；API Key 统一由服务商信息管理", "success");
      setEditing(null);
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(config: AdminApiConfig) {
    const refs = config.used_by_methods ?? [];
    const enabledRefs = refs.filter((method) => method.enabled);
    if (enabledRefs.length) {
      const names = enabledRefs.map((method) => `${method.name}（${method.key}）`).join("、");
      notify(`该调用渠道正被启用的计费项引用（${names}），请先更换计费项路由后再删除`, "error");
      return;
    }
    if (refs.length) {
      const names = refs.map((method) => `${method.name}（${method.key}）`).join("、");
      const confirmed = window.confirm(
        `有 ${refs.length} 个已停用的计费项引用该渠道（${names}），删除后这些计费项将变为未绑定，继续删除？`,
      );
      if (!confirmed) return;
    }
    try {
      await adminDeleteApiConfig(config.id);
      notify("接口已删除", "success");
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  }

  const draft = editing?.draft ?? null;
  const cap = editing?.cap ?? null;
  const editingConfig = draft?.id ? (data?.configs ?? []).find((item) => item.id === draft.id) : null;
  const enabledChannelRefs = (editingConfig?.used_by_methods ?? []).filter((method) => method.enabled);
  const choice = cap ? providerChoiceOf(cap, draft?.provider || cap.provider) : undefined;
  const registerUrl = cap && draft ? apiRegisterUrl(cap, draft.provider) : "";
  const isWorkspaceProvider = draft ? needsWorkspaceEndpoint(draft.provider) : false;

  return (
    <div className="grid gap-5">
      <AdminTabs
        tabs={[
          { key: "providers", label: "服务商信息" },
          { key: "channels", label: "模型接入" },
        ]}
        value={view}
        onChange={setView}
      />
      {view === "providers" ? (
      <AdminPanel
        title="上游服务商与调用配置"
        description="按服务商维护平台入口与共用凭据，并维护实际调用渠道的地址、场景、模型、协议和参数。计费项的主备路由关系请到「计费项与成本」中绑定；渠道成本也在那里统一维护。"
        actions={<AdminButton variant="ghost" onClick={reload}>刷新</AdminButton>}
        bodyClassName="p-4 sm:p-5"
      >
        {error ? <p className="mb-3 text-[13px] text-[#b42318]">{error}</p> : null}
        {loading ? (
          <div className="grid min-h-[180px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
        ) : (
          <div className="overflow-hidden rounded-xl border border-[#e4e9f2]">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] table-fixed border-collapse text-left">
                <colgroup>
                  <col className="w-[232px]" />
                  <col />
                  <col className="w-[148px]" />
                </colgroup>
                <thead>
                  <tr className="border-b border-[#e4e9f2] bg-[#f5f7fa] text-[13px] font-semibold text-[#606266]">
                    <th className="px-5 py-3.5">平台名称</th>
                    <th className="px-4 py-3.5">开放平台地址</th>
                    <th className="px-4 py-3.5 text-center">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map((group, index) => {
                    const summary = apiKeySummary(group);
                    const openUrl = group.registerUrl || group.configs[0]?.endpoint || "";
                    return (
                      <tr
                        key={group.vendor}
                        className="border-b border-[#eef1f6] transition-colors last:border-b-0 hover:bg-[#f8fbff]"
                      >
                        <td className="px-5 py-4 align-middle">
                          <div className="flex items-center gap-3">
                            <div
                              className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br ${
                                VENDOR_AVATAR_CLASSES[index % VENDOR_AVATAR_CLASSES.length]
                              } text-[16px] font-bold text-white shadow-[0_6px_16px_rgba(37,99,235,0.22)]`}
                            >
                              {group.vendor.slice(0, 1).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <p
                                className="truncate text-[15px] font-semibold text-[#101828]"
                                title={group.vendor}
                              >
                                {group.vendor}
                              </p>
                              <p
                                className={`mt-0.5 truncate text-[11px] ${
                                  summary.configured ? "text-[#067647]" : "text-[#b54708]"
                                }`}
                              >
                                {summary.text}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-4 align-middle">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <div className="min-w-0 flex-1 rounded-lg border border-[#e4e9f2] bg-gradient-to-r from-[#f8fafc] to-[#eff6ff] px-3.5 py-2 transition hover:border-[#93c5fd] hover:shadow-[0_4px_14px_rgba(37,99,235,0.08)]">
                              {openUrl ? (
                                <a
                                  href={openUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="block truncate text-[13px] font-medium text-[#2563eb] hover:text-[#1d4ed8] hover:underline"
                                  title={openUrl}
                                >
                                  {openUrl}
                                </a>
                              ) : (
                                <span className="block truncate text-[13px] text-[#98a2b3]">
                                  暂未填写开放平台地址
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={!openUrl}
                              onClick={() => void copyOpenPlatformUrl(openUrl)}
                              aria-label="复制开放平台地址"
                              title="复制开放平台地址"
                              className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#2563eb] text-white shadow-[0_4px_12px_rgba(37,99,235,0.25)] transition hover:bg-[#1d4ed8] disabled:cursor-not-allowed disabled:bg-[#cbd5e1] disabled:shadow-none"
                            >
                              <Copy className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openVendor(group)}
                              aria-label="修改开放平台地址"
                              title="修改开放平台地址"
                              className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-[#d0d5dd] bg-white text-[#475467] transition hover:border-[#93c5fd] hover:text-[#2563eb]"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                        <td className="px-4 py-4 text-center align-middle">
                          <AdminButton
                            size="sm"
                            onClick={() => openVendor(group)}
                            className="whitespace-nowrap px-3"
                          >
                            <Settings className="h-4 w-4 shrink-0" />
                            配置设置
                          </AdminButton>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </AdminPanel>
      ) : (
        <AdminPanel
          title="模型接入"
          description="每行代表一个可供系统调用的模型配置。此页分别展示前台生成可用性和开放 API 路由引用；“没有开放 API 引用”不代表前台不能使用。"
          actions={<AdminButton variant="ghost" onClick={reload}>刷新</AdminButton>}
          bodyClassName="p-0"
        >
          {error ? <p className="px-5 py-4 text-[13px] text-[#b42318]">{error}</p> : null}
          {loading ? (
            <div className="grid min-h-[180px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
          ) : channelEntries.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1040px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-[#e4e9f2] bg-[#f5f7fa] text-[12px] font-semibold text-[#667085]">
                    <th className="px-4 py-3">服务商 / 场景</th>
                    <th className="px-4 py-3">调用地址 / 模型</th>
                    <th className="px-4 py-3">状态</th>
                    <th className="px-4 py-3">前台使用 / 开放 API 路由引用</th>
                    <th className="px-4 py-3 text-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {channelEntries.map(({ key, cap: item, provider, config, vendor }) => {
                    const enabled = Number(config?.status) === 1;
                    const endpoint = config?.endpoint || providerChoiceOf(item, item.provider)?.endpoint || item.endpoint;
                    return (
                      <tr key={key} className="border-b border-[#eef1f6] align-top hover:bg-[#fafcff]">
                        <td className="px-4 py-3">
                          <strong className="block text-[13px] text-[#101828]">{vendor}</strong>
                          <span className="mt-1 block text-[12px] text-[#667085]">{item.title}</span>
                          <span className="font-mono text-[11px] text-[#98a2b3]">{provider}</span>
                        </td>
                        <td className="max-w-[400px] px-4 py-3">
                          <span className="block truncate font-mono text-[12px] text-[#344054]" title={endpoint || ""}>
                            {endpoint || "尚未配置 endpoint"}
                          </span>
                          <span className="mt-1 block text-[12px] text-[#667085]">
                            模型：{config?.model || item.model || "未指定"} · 协议：{config?.protocol || "自动推断"}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <AdminBadge tone={!config ? "orange" : enabled ? "green" : "gray"}>
                            {!config ? "未配置" : enabled ? "启用" : "停用"}
                          </AdminBadge>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex max-w-[360px] flex-wrap gap-1.5">
                            {config && Number(config.status) === 1 && item.scene === "image_generate" ? (
                              <AdminBadge tone="green">前台图片生成 · 默认渠道</AdminBadge>
                            ) : null}
                            {config && Number(config.status) === 1 && ["video_generate", "video_generate_jimeng"].includes(item.scene) ? (
                              <AdminBadge tone="green">前台视频生成 · 可选服务商</AdminBadge>
                            ) : null}
                            {config?.used_by_methods?.length ? config.used_by_methods.map((method) => (
                              <a
                                key={method.key}
                                href={`/admin?tab=apiMethods&method=${encodeURIComponent(method.key)}`}
                                className={`rounded-md px-2 py-1 text-[11px] hover:underline ${method.enabled ? "bg-[#fff1f0] text-[#b42318]" : "bg-[#f2f4f7] text-[#667085]"}`}
                                title={method.enabled ? "开放 API 计费项当前启用；停用渠道前需先调整该计费项路由" : "开放 API 计费项已停用"}
                              >
                                开放 API · {method.name}{method.enabled ? " · 启用" : " · 停用"}
                              </a>
                            )) : <span className="text-[11px] text-[#98a2b3]">无开放 API 路由引用</span>}
                          </div>
                          {(!config || Number(config.status) !== 1 || !["image_generate", "video_generate", "video_generate_jimeng"].includes(item.scene)) ? (
                            <span className="mt-1 block text-[11px] text-[#98a2b3]">该场景当前不作为前台图片/视频服务商提供</span>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {config ? (
                            <div className="inline-flex gap-1">
                              <AdminButton size="sm" variant="ghost" onClick={() => void handleTestConnection(config)} disabled={testingId === config.id}>
                                {testingId === config.id ? "测试中…" : "测试"}
                              </AdminButton>
                              <AdminButton size="sm" variant="text" onClick={() => openEditor(item, config)}>编辑接入配置</AdminButton>
                              <AdminButton size="sm" variant="danger" onClick={() => void handleDelete(config)}>删除</AdminButton>
                            </div>
                          ) : (
                            <AdminButton size="sm" onClick={() => openEditor(item, null, provider)}>添加模型接入</AdminButton>
                          )}
                          {config ? (
                            <AdminButton
                              size="sm"
                              variant="ghost"
                              onClick={() => { router.push(`/admin?tab=apiMethods&view=channels&configId=${config.id}`); }}
                              disabled={!canEditChannelCost}
                            >
                              去维护成本
                            </AdminButton>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : <div className="p-5"><AdminEmpty>尚无模型接入配置。</AdminEmpty></div>}
        </AdminPanel>
      )}
      <AdminModal
        open={!!activeVendor}
        title={activeVendor ? `${activeVendor.vendor} · 配置设置` : "配置设置"}
        eyebrow="上游服务商与调用配置"
        description="同一服务商下的多个调用渠道可共用凭据；计费项通过主备路由引用具体渠道。"
        onClose={closeVendor}
        width="780px"
        footer={<AdminButton variant="ghost" onClick={closeVendor}>关闭</AdminButton>}
      >
        {activeVendor ? (
          <div className="grid gap-5">
            <div className="rounded-xl border border-[#eef1f6] bg-[#fbfdff] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[12px] font-medium text-[#344054]">开放平台地址</p>
                <AdminBadge tone={activeVendorUrlOverride ? "blue" : "gray"}>
                  {activeVendorUrlOverride ? "已自定义" : "内置默认"}
                </AdminBadge>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input
                  className={`${inputClass} min-w-[260px] flex-1`}
                  placeholder="https://platform.example.com/"
                  value={vendorUrlInput}
                  onChange={(event) => setVendorUrlInput(event.target.value)}
                />
                <AdminButton
                  onClick={() => void handleSaveVendorUrl()}
                  disabled={savingVendorUrl || !vendorUrlInput.trim()}
                >
                  {savingVendorUrl ? "保存中..." : "保存地址"}
                </AdminButton>
                {activeVendorUrlOverride ? (
                  <AdminButton
                    variant="ghost"
                    onClick={() => void handleResetVendorUrl()}
                    disabled={savingVendorUrl}
                  >
                    恢复默认
                  </AdminButton>
                ) : null}
                <button
                  type="button"
                  disabled={!vendorUrlInput.trim()}
                  onClick={() => void copyOpenPlatformUrl(vendorUrlInput.trim())}
                  aria-label="复制开放平台地址"
                  title="复制开放平台地址"
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#2563eb] text-white transition hover:bg-[#1d4ed8] disabled:cursor-not-allowed disabled:bg-[#cbd5e1]"
                >
                  <Copy className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-2 text-[12px] leading-5 text-[#7b8698]">
                可修改为该厂商控制台或开放平台的入口地址；仅影响此处展示与跳转，不会改动各渠道的接口地址。
              </p>
              {/^https?:\/\//i.test(vendorUrlInput.trim()) ? (
                <a
                  href={vendorUrlInput.trim()}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1 block truncate text-[12px] font-medium text-[#2563eb] hover:underline"
                  title={vendorUrlInput.trim()}
                >
                  {vendorUrlInput.trim()}
                </a>
              ) : null}
            </div>

            <div className="grid gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-[#101828]">厂商共用 API Key</span>
                <AdminBadge tone={activeVendorKeyConfigured ? "green" : "orange"}>
                  {activeVendorKeyConfigured ? "已配置" : "未配置"}
                </AdminBadge>
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  className={`${inputClass} min-w-0 flex-1`}
                  type="password"
                  autoComplete="new-password"
                  value={vendorKeyInput}
                  placeholder={activeVendorKeyConfigured ? "已配置；输入新 Key 可统一轮换" : "输入该服务商 API Key"}
                  onChange={(event) => setVendorKeyInput(event.target.value)}
                />
                <AdminButton
                  onClick={() => void handleSaveVendorKey()}
                  disabled={savingVendorKey || !vendorKeyInput.trim()}
                >
                  {savingVendorKey ? "保存中..." : activeVendorKeyConfigured ? "更新共用 Key" : "保存共用 Key"}
                </AdminButton>
              </div>
              <p className="text-[12px] leading-5 text-[#7b8698]">
                Key 加密后按服务商保存。{activeVendorConfigs.length ? `保存后供该服务商下 ${activeVendorConfigs.length} 个模型接入共同使用。` : "尚无模型接入；保存后新建模型会自动使用此 Key。"}模型接入页不再单独填写。
              </p>
            </div>

            <div className="rounded-xl border border-[#dbeafe] bg-[#eff6ff] p-4">
              <p className="text-[13px] font-semibold text-[#1d4ed8]">模型接入已独立管理</p>
              <p className="mt-1 text-[12px] leading-5 text-[#475467]">服务商信息只负责平台入口与共用凭据。具体 endpoint、模型、协议、状态，以及前台生成用途和开放 API 路由引用，请在「模型接入」页查看。</p>
              <AdminButton className="mt-3" size="sm" onClick={() => { closeVendor(); setView("channels"); }}>前往模型接入</AdminButton>
            </div>          </div>
        ) : null}
      </AdminModal>

      <AdminModal
        open={!!editing}
        title={draft?.id ? "编辑上游渠道配置" : "创建上游渠道配置"}
        eyebrow={cap ? `${cap.title} · ${cap.scene} · ${vendorLabelForProvider(draft?.provider || cap.provider)}` : undefined}
        description={cap?.desc}
        onClose={() => setEditing(null)}
        width="640px"
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setEditing(null)} disabled={saving}>取消</AdminButton>
            <AdminButton onClick={() => void handleSave()} disabled={saving || (Number(draft?.status) === 0 && enabledChannelRefs.length > 0)}>{saving ? "保存中..." : draft?.id ? "保存修改" : "创建配置"}</AdminButton>
          </>
        }
      >
        {cap && draft ? (
          <div className="grid gap-4">
            <AdminField label="渠道名称" required>
              <input className={inputClass} value={draft.name} onChange={(event) => patchDraft({ name: event.target.value })} />
            </AdminField>
            {cap.providers?.length ? (
              <div className="grid gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-medium text-[#101828]">所属厂商 / 渠道类型</span>
                  {registerUrl ? (
                    <a href={registerUrl} target="_blank" rel="noreferrer" className="text-[12px] text-[#2563eb] hover:underline">去注册/获取Key</a>
                  ) : null}
                </div>
                <select className={inputClass} value={draft.provider} onChange={(event) => changeProvider(event.target.value)}>
                  {cap.providers.map((option) => (
                    <option key={option.provider} value={option.provider}>{option.providerLabel}</option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 rounded-lg bg-[#fbfdff] px-3 py-2 text-[13px]">
                <span className="text-[#98a2b3]">所属厂商</span>
                <span className="flex items-center gap-2 font-medium text-[#374151]">
                  {cap.providerLabel}
                  {registerUrl ? (
                    <a href={registerUrl} target="_blank" rel="noreferrer" className="text-[12px] font-normal text-[#2563eb] hover:underline">去注册/获取Key</a>
                  ) : null}
                </span>
              </div>
            )}
            {isWorkspaceProvider ? (
              <AdminField label="业务空间 ID 或 Base URL" hint="可直接粘贴百炼控制台 API Key 页面顶部显示的完整 Base URL。">
                <input
                  className={inputClass}
                  value={draft.workspace_id}
                  placeholder="粘贴 llm-... 或控制台 OpenAI compatible Base URL"
                  onChange={(event) => patchDraft({ workspace_id: event.target.value, endpoint: aliyunWorkspaceEndpoint(draft.provider, event.target.value) })}
                  onBlur={() => patchDraft({ workspace_id: workspaceFromText(draft.workspace_id), endpoint: aliyunWorkspaceEndpoint(draft.provider, draft.workspace_id) })}
                />
              </AdminField>
            ) : null}
            <AdminField label="接口地址">
              <input
                className={inputClass}
                readOnly={isWorkspaceProvider}
                value={draft.endpoint}
                placeholder={isWorkspaceProvider ? "填写业务空间 ID 后自动生成接口地址" : choice?.endpointPlaceholder || cap.endpointPlaceholder || cap.endpoint}
                onChange={(event) => patchDraft({ endpoint: event.target.value })}
              />
            </AdminField>
            {enabledChannelRefs.length > 0 ? (
              <div className={`rounded-xl border px-3.5 py-3 ${Number(draft.status) === 0 ? "border-[#fecdca] bg-[#fff1f0]" : "border-[#fedf89] bg-[#fffaeb]"}`}>
                <p className={`text-[12px] font-semibold ${Number(draft.status) === 0 ? "text-[#b42318]" : "text-[#b54708]"}`}>
                  {Number(draft.status) === 0 ? "不能停用：以下启用开放 API 计费项仍引用此渠道" : `停用影响预览：${enabledChannelRefs.length} 个启用开放 API 计费项正在引用此渠道`}
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {enabledChannelRefs.map((method) => (
                    <a
                      key={method.key}
                      href={`/admin?tab=apiMethods&method=${encodeURIComponent(method.key)}`}
                      className="rounded-md border border-current/10 bg-white px-2 py-1 text-[11px] font-medium text-[#b42318] hover:underline"
                    >
                      {method.name} · 调整路由
                    </a>
                  ))}
                </div>
                <p className="mt-2 text-[11px] leading-5 text-[#7b2d25]">
                  先为这些计费项绑定其他可用渠道或停用计费项，再回来停用本渠道。若此渠道也作为前台生图/视频服务商，停用后将从对应前台渠道列表移除或不再参与默认选择。
                </p>
              </div>
            ) : null}
            <div className="rounded-lg border border-[#e4e9f2] bg-[#f8fafc] px-3 py-2 text-[12px] leading-5 text-[#667085]">
              API Key 由「服务商信息」统一维护，同一服务商下的模型接入共用一把 Key。此处无需重复填写。
            </div>
            <AdminField label="模型名称">
              {choice?.models?.length ? (
                <select className={inputClass} value={draft.model} onChange={(event) => patchDraft({ model: event.target.value })}>
                  {choice.models.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              ) : (
                <input
                  className={inputClass}
                  value={draft.model}
                  placeholder={choice?.modelPlaceholder || cap.modelPlaceholder || cap.model}
                  onChange={(event) => patchDraft({ model: event.target.value })}
                />
              )}
            </AdminField>
            {choice?.priceNote || cap.priceNote ? (
              <p className="rounded-lg bg-[#eff6ff] px-3 py-2 text-[12px] leading-5 text-[#1d4ed8]">
                {choice?.priceNote || cap.priceNote}
              </p>
            ) : null}
            <div className="grid gap-4 sm:grid-cols-2">
              <AdminField label="优先级">
                <input type="number" className={inputClass} value={draft.priority} onChange={(event) => patchDraft({ priority: Number(event.target.value) })} />
              </AdminField>
              <AdminField label="状态">
                <select className={inputClass} value={draft.status} onChange={(event) => patchDraft({ status: Number(event.target.value) })}>
                  <option value={1}>启用</option>
                  <option value={0}>停用</option>
                </select>
              </AdminField>
            </div>
            <AdminField label="渠道协议" hint="留空按接口地址自动推断；新增服务商时选择对应协议。">
              <select className={inputClass} value={draft.protocol} onChange={(event) => patchDraft({ protocol: event.target.value })}>
                <option value="">自动推断</option>
                <option value="dashscope">DashScope（百炼）</option>
                <option value="ark">火山方舟</option>
                <option value="openai-images">OpenAI 兼容</option>
                <option value="generic">通用 JSON</option>
              </select>
            </AdminField>
            <AdminField
              label="参数映射"
              hint='JSON 对象，可选。如 {"poll_path":"/api/v1/tasks/{id}","image_param":"image"}；这里只维护适配器参数。成本单价请到「计费项与成本 → 渠道成本」设置，避免修改时覆盖协议参数。'
            >
              <textarea className={textareaClass} rows={4} value={draft.params} placeholder='{"submit_path":"...","poll_path":"...","image_param":"image"}' onChange={(event) => patchDraft({ params: event.target.value })} />
            </AdminField>
            {!isWorkspaceProvider ? (
              <AdminField label="扩展参数" hint="JSON 格式，可选。">
                <textarea className={textareaClass} rows={3} value={draft.extra} placeholder={'JSON，可选。例如 {"timeout":90}'} onChange={(event) => patchDraft({ extra: event.target.value })} />
              </AdminField>
            ) : null}
          </div>
        ) : null}
      </AdminModal>
    </div>
  );
}
