"use client";

import { useState, type FormEvent } from "react";

import { AccountHeading, AccountPanel, useAccountLoad } from "@/components/sites/account/AccountUI";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { agentSite, errorMessage, updateAgentSite, type AgentSite } from "@/lib/api";

const DEFAULT_FORM: AgentSite = {
  domain: "",
  brand_name: "",
  logo_text: "",
  logo_url: "",
  browser_title: "",
  favicon_url: "",
  brand_subtitle: "",
  footer_name: "",
  customer_service_wechat: "",
  customer_service_qrcode: "",
  status: 1,
};

const DOMAIN_PATTERN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;

function AgentSiteForm({ initial, onSaved }: { initial: AgentSite; onSaved: () => void }) {
  const { toast } = useToast();
  const [form, setForm] = useState<AgentSite>({ ...DEFAULT_FORM, ...initial });
  const [saving, setSaving] = useState(false);

  function update<K extends keyof AgentSite>(key: K, value: AgentSite[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const brandName = (form.brand_name ?? "").trim();
    if (!brandName) {
      toast({ tone: "warning", title: "请填写品牌名称" });
      return;
    }
    const domain = (form.domain ?? "").trim();
    if (domain && !DOMAIN_PATTERN.test(domain)) {
      toast({ tone: "warning", title: "域名格式不正确", description: "请填写类似 shop.example.com 的域名。" });
      return;
    }
    setSaving(true);
    try {
      await updateAgentSite({
        ...form,
        domain,
        brand_name: brandName,
        status: Number(form.status ?? 1),
      });
      toast({ tone: "success", title: "站点配置已保存", description: "域名与品牌信息审核通过后生效。" });
      onSaved();
    } catch (saveError) {
      toast({ tone: "error", title: "保存失败", description: errorMessage(saveError) });
    } finally {
      setSaving(false);
    }
  }

  const previewName = (form.brand_name ?? "").trim() || "品牌名称";
  const previewSubtitle = (form.brand_subtitle ?? "").trim() || "AI 内容生产与变现平台";
  const previewDomain = (form.domain ?? "").trim();

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      <form onSubmit={submit} className="space-y-4">
        <AccountPanel title="基础信息" description="展示在站点顶部与浏览器标签页。">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-[12px] text-ink-muted">
              品牌名称 *
              <input
                value={form.brand_name ?? ""}
                onChange={(event) => update("brand_name", event.target.value)}
                maxLength={32}
                placeholder="例如 屾哥漫剧带货"
                className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
              />
            </label>
            <label className="text-[12px] text-ink-muted">
              品牌副标题
              <input
                value={form.brand_subtitle ?? ""}
                onChange={(event) => update("brand_subtitle", event.target.value)}
                maxLength={48}
                placeholder="例如 AI 内容生产与变现平台"
                className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
              />
            </label>
            <label className="text-[12px] text-ink-muted">
              浏览器标题
              <input
                value={form.browser_title ?? ""}
                onChange={(event) => update("browser_title", event.target.value)}
                maxLength={64}
                placeholder="浏览器标签页标题"
                className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
              />
            </label>
            <label className="text-[12px] text-ink-muted">
              页脚名称
              <input
                value={form.footer_name ?? ""}
                onChange={(event) => update("footer_name", event.target.value)}
                maxLength={48}
                placeholder="页脚版权名称"
                className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
              />
            </label>
          </div>
        </AccountPanel>

        <AccountPanel title="品牌标识" description="Logo 文案与图片二选一，建议使用方形图片。">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-[12px] text-ink-muted">
              Logo 文案
              <input
                value={form.logo_text ?? ""}
                onChange={(event) => update("logo_text", event.target.value)}
                maxLength={16}
                placeholder="例如 屾哥"
                className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
              />
            </label>
            <label className="text-[12px] text-ink-muted">
              Logo 图片地址
              <input
                value={form.logo_url ?? ""}
                onChange={(event) => update("logo_url", event.target.value)}
                placeholder="https://..."
                className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
              />
            </label>
            <label className="text-[12px] text-ink-muted sm:col-span-2">
              Favicon 地址
              <input
                value={form.favicon_url ?? ""}
                onChange={(event) => update("favicon_url", event.target.value)}
                placeholder="https://..."
                className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
              />
            </label>
          </div>
        </AccountPanel>

        <AccountPanel title="域名与客服" description="域名需在服务商处完成解析并备案，保存后由平台审核。">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-[12px] text-ink-muted">
              绑定域名
              <input
                value={form.domain ?? ""}
                onChange={(event) => update("domain", event.target.value)}
                placeholder="shop.example.com"
                className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
              />
            </label>
            <label className="text-[12px] text-ink-muted">
              站点状态
              <select
                value={String(form.status ?? 1)}
                onChange={(event) => update("status", Number(event.target.value))}
                className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
              >
                <option value="1">启用</option>
                <option value="0">停用</option>
              </select>
            </label>
            <label className="text-[12px] text-ink-muted">
              客服微信
              <input
                value={form.customer_service_wechat ?? ""}
                onChange={(event) => update("customer_service_wechat", event.target.value)}
                maxLength={64}
                placeholder="客服微信号"
                className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
              />
            </label>
            <label className="text-[12px] text-ink-muted">
              客服二维码地址
              <input
                value={form.customer_service_qrcode ?? ""}
                onChange={(event) => update("customer_service_qrcode", event.target.value)}
                placeholder="https://..."
                className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
              />
            </label>
          </div>
        </AccountPanel>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="brand" size="md" disabled={saving}>
            {saving ? "保存中…" : "保存站点配置"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="md"
            disabled={saving}
            onClick={() => setForm({ ...DEFAULT_FORM, ...initial })}
          >
            恢复当前配置
          </Button>
        </div>
      </form>

      <div className="space-y-4">
        <AccountPanel title="站点预览">
          <div className="overflow-hidden rounded-[12px] border border-hairline">
            <div className="flex items-center gap-3 bg-[#0b1220] px-4 py-4 text-white">
              <span className="grid h-10 w-10 place-items-center rounded-full bg-white/15 text-[14px] font-semibold">
                {(form.logo_text || previewName).slice(0, 2)}
              </span>
              <div className="min-w-0">
                <p className="truncate text-[15px] font-semibold">{previewName}</p>
                <p className="mt-0.5 truncate text-[11px] text-white/60">{previewSubtitle}</p>
              </div>
            </div>
            <div className="space-y-2 bg-surface px-4 py-4 text-[12px]">
              <div className="flex items-center justify-between gap-3">
                <span className="text-ink-muted">浏览器标题</span>
                <span className="truncate text-ink-strong">{form.browser_title || previewName}</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-ink-muted">访问域名</span>
                <span className="truncate text-ink-strong">{previewDomain || "未绑定"}</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-ink-muted">站点状态</span>
                <span
                  className={
                    Number(form.status ?? 1) === 1
                      ? "rounded-full bg-success-soft px-2 py-0.5 text-[11px] text-success"
                      : "rounded-full bg-danger-soft px-2 py-0.5 text-[11px] text-danger"
                  }
                >
                  {Number(form.status ?? 1) === 1 ? "启用" : "停用"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-ink-muted">客服微信</span>
                <span className="truncate text-ink-strong">{form.customer_service_wechat || "未配置"}</span>
              </div>
            </div>
          </div>
        </AccountPanel>

        <p className="rounded-[10px] border border-hairline bg-surface-muted px-4 py-3 text-[11px] leading-5 text-ink-muted">
          域名绑定与品牌信息需平台审核后生效。审核期间原站点不受影响，如有疑问请联系平台客服。
        </p>
      </div>
    </div>
  );
}

export function AgentSiteSettings() {
  const { data, error, loading, reload } = useAccountLoad(() => agentSite(), []);

  return (
    <div>
      <AccountHeading
        title="贴牌站点"
        description="配置自有域名与品牌信息，对外展示独立的代理站点。"
        action={
          <Button variant="soft" size="md" onClick={reload} disabled={loading}>
            重新加载
          </Button>
        }
      />

      {error ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-warning/30 bg-warning-soft/50 px-4 py-3 text-[12px] text-warning">
          <span>站点配置加载失败：{error}</span>
          <Button type="button" variant="outline" size="md" onClick={reload}>
            重试
          </Button>
        </div>
      ) : null}

      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : (
        <AgentSiteForm initial={data ?? DEFAULT_FORM} onSaved={reload} />
      )}
    </div>
  );
}
