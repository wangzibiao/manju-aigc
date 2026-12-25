"use client";

import { useEffect, useState } from "react";

import {
  adminPaymentConfig,
  adminSavePaymentConfig,
  type AdminPaymentChannelConfig,
  type AdminPaymentConfigInput,
} from "@/lib/api/admin";
import {
  AdminBadge,
  AdminButton,
  AdminField,
  AdminPanel,
  inputClass,
  textareaClass,
  useAdminLoad,
  useAdminToast,
} from "../ui";

const PRODUCT_LABELS: { key: "qr" | "page"; label: string; hint: string }[] = [
  { key: "qr", label: "当面付（扫码）", hint: "生成二维码，用户扫码付款" },
  { key: "page", label: "电脑网站支付", hint: "跳转支付宝收银台，手机端同样可用" },
];

type FormState = {
  enabled: boolean;
  app_id: string;
  private_key: string;
  public_key: string;
  gateway: string;
  notify_url: string;
  return_url: string;
  products: ("qr" | "page")[];
};

function emptyForm(): FormState {
  return {
    enabled: false,
    app_id: "",
    private_key: "",
    public_key: "",
    gateway: "",
    notify_url: "",
    return_url: "",
    products: ["qr"],
  };
}

function fromChannel(channel: AdminPaymentChannelConfig | undefined): FormState {
  if (!channel) return emptyForm();
  return {
    enabled: channel.enabled,
    app_id: channel.app_id,
    private_key: "",
    public_key: channel.public_key,
    gateway: channel.gateway,
    notify_url: channel.notify_url,
    return_url: channel.return_url,
    products: channel.products.length ? channel.products : ["qr"],
  };
}

export function PaymentConfigSection() {
  const notify = useAdminToast();
  const { data, error, loading, reload } = useAdminLoad(() => adminPaymentConfig(), []);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [origin, setOrigin] = useState("");

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  useEffect(() => {
    if (data && !loaded) {
      setForm(fromChannel(data.channels.find((item) => item.channel === "alipay")));
      setLoaded(true);
    }
  }, [data, loaded]);

  const channel = data?.channels.find((item) => item.channel === "alipay");
  const gateways = data?.gateways ?? {
    production: "https://openapi.alipay.com/gateway.do",
    sandbox: "https://openapi-sandbox.dl.alipaydev.com/gateway.do",
  };
  const gatewayOptions = Array.from(
    new Set([gateways.production, gateways.sandbox, form.gateway].filter(Boolean)),
  );

  function patch(next: Partial<FormState>) {
    setForm((current) => ({ ...current, ...next }));
  }

  function toggleProduct(key: "qr" | "page") {
    setForm((current) => {
      const has = current.products.includes(key);
      const products = has ? current.products.filter((item) => item !== key) : [...current.products, key];
      return { ...current, products };
    });
  }

  async function save() {
    if (!form.app_id.trim()) {
      notify("请填写支付宝 AppID", "error");
      return;
    }
    if (!form.products.length) {
      notify("至少选择一种支付产品", "error");
      return;
    }
    if (form.enabled && !form.notify_url.trim()) {
      notify("启用前请填写异步通知地址", "error");
      return;
    }
    const payload: AdminPaymentConfigInput = {
      channel: "alipay",
      enabled: form.enabled,
      app_id: form.app_id.trim(),
      public_key: form.public_key.trim(),
      gateway: form.gateway.trim(),
      notify_url: form.notify_url.trim(),
      return_url: form.return_url.trim(),
      products: form.products,
    };
    if (form.private_key.trim()) payload.private_key = form.private_key.trim();
    if (form.enabled && !channel?.has_private_key && !payload.private_key) {
      notify("首次启用需要填写应用私钥", "error");
      return;
    }

    setSaving(true);
    try {
      await adminSavePaymentConfig(payload);
      notify("支付宝配置已保存", "success");
      setForm((current) => ({ ...current, private_key: "" }));
      reload();
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "保存失败", "error");
    } finally {
      setSaving(false);
    }
  }

  const ready = Boolean(
    channel?.enabled && channel.has_private_key && channel.app_id && channel.public_key,
  );

  return (
    <div className="grid gap-5">
      <AdminPanel
        title="支付宝支付配置"
        description="在后台填入开放平台应用信息即可启用真实支付；未启用时继续使用本地模拟结算，方便测试下单流程。"
        actions={
          <>
            <AdminBadge tone={ready ? "green" : channel?.enabled ? "orange" : "gray"}>
              {ready ? "真实支付已启用" : channel?.enabled ? "配置不完整" : "模拟支付中"}
            </AdminBadge>
            <AdminButton variant="ghost" onClick={reload}>
              刷新
            </AdminButton>
          </>
        }
      >
        {error ? <p className="mb-4 text-[13px] text-[#b42318]">{error}</p> : null}
        {data && !data.secret_key_configured ? (
          <p className="mb-4 rounded-lg border border-[#fecdca] bg-[#fef3f2] px-4 py-3 text-[13px] leading-6 text-[#b42318]">
            服务端未配置 <code className="font-mono">PAYMENT_CONFIG_SECRET</code>，暂时无法加密保存应用私钥。
            请在部署环境补充后重启服务再填写。
          </p>
        ) : null}
        {loading && !loaded ? (
          <div className="grid min-h-[180px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
        ) : (
          <div className="grid gap-5">
            <div className="grid gap-4 md:grid-cols-2">
              <AdminField label="支付宝 AppID" required>
                <input
                  className={inputClass}
                  value={form.app_id}
                  onChange={(event) => patch({ app_id: event.target.value })}
                  placeholder="开放平台应用的 APPID，如 2021xxxxxxxx"
                />
              </AdminField>
              <AdminField label="网关地址" hint="正式环境与沙箱环境网关不同，切换前请确认应用类型。">
                <select
                  className={inputClass}
                  value={form.gateway}
                  onChange={(event) => patch({ gateway: event.target.value })}
                >
                  {gatewayOptions.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </AdminField>
            </div>

            <AdminField
              label="应用私钥"
              hint={
                channel?.has_private_key
                  ? "已保存私钥（不会回显）。如需更换请粘贴新私钥，留空则保持不变。"
                  : "粘贴开放平台生成的应用私钥（PKCS#8 或 PKCS#1 均可），保存后加密存储、不再回显。"
              }
            >
              <textarea
                className={`${textareaClass} font-mono text-[12px]`}
                value={form.private_key}
                onChange={(event) => patch({ private_key: event.target.value })}
                placeholder={channel?.has_private_key ? "已配置，留空不修改" : "-----BEGIN PRIVATE KEY-----"}
                spellCheck={false}
              />
            </AdminField>

            <AdminField label="支付宝公钥" hint="注意不是应用公钥：开放平台「开发设置 → 接口加签方式」里展示的支付宝公钥。">
              <textarea
                className={`${textareaClass} font-mono text-[12px]`}
                value={form.public_key}
                onChange={(event) => patch({ public_key: event.target.value })}
                placeholder="-----BEGIN PUBLIC KEY-----"
                spellCheck={false}
              />
            </AdminField>

            <div className="grid gap-4 md:grid-cols-2">
              <AdminField
                label="异步通知地址"
                hint={
                  origin
                    ? `需公网可访问，建议填 ${origin}/api/front/pay/alipay/notify`
                    : "需要公网可访问，指向本服务的 /api/front/pay/alipay/notify"
                }
              >
                <input
                  className={inputClass}
                  value={form.notify_url}
                  onChange={(event) => patch({ notify_url: event.target.value })}
                  placeholder="https://your-domain.com/api/front/pay/alipay/notify"
                />
              </AdminField>
              <AdminField
                label="同步跳转地址"
                hint="支付完成后用户浏览器跳回的页面，通常填站点订单页；留空则停留在支付宝结果页。"
              >
                <input
                  className={inputClass}
                  value={form.return_url}
                  onChange={(event) => patch({ return_url: event.target.value })}
                  placeholder="https://your-domain.com/account/orders"
                />
              </AdminField>
            </div>

            <div className="rounded-xl border border-[#eef1f6] bg-[#fbfdff] p-4">
              <p className="text-[13px] font-medium text-[#374151]">支付产品</p>
              <div className="mt-3 flex flex-wrap gap-5">
                {PRODUCT_LABELS.map((item) => (
                  <label key={item.key} className="flex items-start gap-2 text-[13px] text-[#374151]">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={form.products.includes(item.key)}
                      onChange={() => toggleProduct(item.key)}
                    />
                    <span>
                      {item.label}
                      <span className="ml-1 text-[12px] text-[#98a2b3]">{item.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#fbfcfe] px-4 py-3">
              <label className="flex items-center gap-2 text-[13px] font-medium text-[#374151]">
                <input
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(event) => patch({ enabled: event.target.checked })}
                />
                启用真实支付宝支付
              </label>
              <AdminButton onClick={save} disabled={saving || !data?.secret_key_configured}>
                {saving ? "保存中..." : "保存配置"}
              </AdminButton>
            </div>

            <p className="text-[12px] leading-6 text-[#7b8698]">
              启用后，支付宝渠道订单会调用真实接口下单，并通过「主动查单 + 异步通知」双重确认到账；
              金额不一致或验签失败的订单不会加点。关闭开关即回到模拟结算，已真实下单的遗留订单不会被补点。
            </p>
            {channel?.update_time ? (
              <p className="text-[12px] text-[#98a2b3]">
                最近更新：{new Date(channel.update_time).toLocaleString("zh-CN", { hour12: false })}
                {channel.updated_by ? ` · ${channel.updated_by}` : ""}
              </p>
            ) : null}
          </div>
        )}
      </AdminPanel>
    </div>
  );
}
