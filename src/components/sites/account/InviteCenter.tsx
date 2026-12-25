"use client";

import { QRCodeCanvas } from "qrcode.react";
import { useEffect, useMemo, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import {
  bindReferral,
  errorMessage,
  formatTime,
  referralInfo,
  type ReferralInfo,
  type ReferralInvitee,
} from "@/lib/api";

const DEFAULT_RULES = [
  "好友通过你的邀请链接或邀请码注册后，邀请关系自动绑定。",
  "好友完成首次充值后，奖励点数按后台规则自动发放到你的账户。",
  "同一手机号、设备或账号的重复注册不计入邀请。",
  "邀请关系一经绑定不可更改，最终奖励以后台结算记录为准。",
];

const PAGE_SIZE = 8;

type ViewData = {
  code: string;
  inviteUrl: string;
  inviteCount: number;
  totalReward: number;
  pendingReward: number;
  boundCode: string;
  rules: string[];
  list: ReferralInvitee[];
};

function pickString(source: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return "";
}

function pickNumber(source: Record<string, unknown>, keys: string[]): number {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "") {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return 0;
}

function pickList(source: Record<string, unknown>): ReferralInvitee[] {
  for (const key of ["list", "invitees", "users", "children", "records"]) {
    const value = source[key];
    if (Array.isArray(value)) return value as ReferralInvitee[];
  }
  return [];
}

function normalize(raw: ReferralInfo): ViewData {
  const source = raw as Record<string, unknown>;
  const list = pickList(source);
  const rulesRaw = source.rules ?? source.rule_list;
  const rules = Array.isArray(rulesRaw)
    ? rulesRaw.filter((item): item is string => typeof item === "string" && item.trim() !== "")
    : DEFAULT_RULES;
  return {
    code: pickString(source, ["code", "invite_code", "referral_code", "promotion_code", "agent_code"]),
    inviteUrl: pickString(source, ["invite_url", "url", "link", "promotion_url", "share_url"]),
    inviteCount: pickNumber(source, ["invite_count", "invitees_count", "total_invitees", "count"]) || list.length,
    totalReward: pickNumber(source, ["total_reward_points", "reward_points", "total_reward", "total_points"]),
    pendingReward: pickNumber(source, ["pending_reward_points", "pending_points", "pending_reward"]),
    boundCode: pickString(source, ["bound_code", "invited_code", "inviter_code", "parent_code"]),
    rules: rules.length ? rules : DEFAULT_RULES,
    list,
  };
}

function inviteeStatus(status?: string): { label: string; tone: string } {
  if (status === "success" || status === "paid" || status === "settled") {
    return { label: "已发放", tone: "bg-success-soft text-success" };
  }
  if (status === "failed" || status === "invalid") {
    return { label: "无效", tone: "bg-danger-soft text-danger" };
  }
  return { label: "待结算", tone: "bg-warning-soft text-warning" };
}

function inviteeTime(item: ReferralInvitee): string {
  const value = Number(item.create_time);
  return Number.isFinite(value) && value > 0 ? formatTime(value) : "-";
}

export function InviteCenter() {
  const { toast } = useToast();

  const [data, setData] = useState<ViewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [origin, setOrigin] = useState("");
  const [page, setPage] = useState(1);
  const [bindCode, setBindCode] = useState("");
  const [binding, setBinding] = useState(false);

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    void referralInfo()
      .then((raw) => {
        if (!cancelled) setData(normalize(raw));
      })
      .catch((fetchError) => {
        if (!cancelled) setError(errorMessage(fetchError));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [version]);

  const code = data?.code ?? "";
  const inviteUrl = useMemo(() => {
    if (data?.inviteUrl && /^https?:\/\//.test(data.inviteUrl)) return data.inviteUrl;
    const base = origin || "";
    if (!code) return base;
    return `${base}${base.includes("?") ? "&" : "?"}scene=${encodeURIComponent(code)}`;
  }, [data, code, origin]);

  const qrValue = inviteUrl || origin;
  const list = data?.list ?? [];
  const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const visible = list.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  async function copyText(text: string, title: string) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast({ tone: "success", title });
    } catch {
      toast({ tone: "error", title: "复制失败", description: "浏览器未授权剪贴板，请手动选择复制。" });
    }
  }

  function savePoster() {
    const qr = document.getElementById("invite-qr") as HTMLCanvasElement | null;
    const canvas = document.createElement("canvas");
    canvas.width = 750;
    canvas.height = 1000;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const gradient = ctx.createLinearGradient(0, 0, 750, 1000);
    gradient.addColorStop(0, "#0b1220");
    gradient.addColorStop(1, "#16233f");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 750, 1000);

    ctx.fillStyle = "rgba(47,107,255,0.22)";
    ctx.beginPath();
    ctx.arc(640, 130, 190, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.font = '700 52px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.fillText("屾哥漫剧带货", 70, 150);

    ctx.fillStyle = "rgba(255,255,255,0.68)";
    ctx.font = '400 28px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.fillText("AI 内容生产与变现平台", 70, 205);

    ctx.fillStyle = "#ffffff";
    ctx.font = '600 42px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.fillText("扫码注册，领取体验点数", 70, 330);

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(255, 410, 240, 240);
    if (qr) ctx.drawImage(qr, 275, 430, 200, 200);

    ctx.fillStyle = "#ffffff";
    ctx.font = '600 36px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.fillText(code ? `邀请码 ${code}` : "扫码注册", 70, 760);

    ctx.fillStyle = "rgba(255,255,255,0.6)";
    ctx.font = '400 24px "Microsoft YaHei", "PingFang SC", sans-serif';
    const linkText = inviteUrl.length > 46 ? `${inviteUrl.slice(0, 46)}…` : inviteUrl;
    ctx.fillText(linkText, 70, 815);

    const anchor = document.createElement("a");
    anchor.download = `邀请海报-${code || "分享"}.png`;
    anchor.href = canvas.toDataURL("image/png");
    anchor.click();
  }

  async function submitBind(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = bindCode.trim();
    if (!value) return;
    setBinding(true);
    try {
      await bindReferral(value);
      toast({ tone: "success", title: "邀请码绑定成功" });
      setBindCode("");
      setVersion((current) => current + 1);
    } catch (bindError) {
      toast({ tone: "error", title: "绑定失败", description: errorMessage(bindError) });
    } finally {
      setBinding(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[24px] font-semibold text-ink-strong">邀请中心</h1>
        <p className="mt-1 text-[13px] text-ink-muted">分享邀请码或海报，好友注册并充值后即可获得点数奖励。</p>
      </div>

      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-warning/30 bg-warning-soft/50 px-4 py-3 text-[12px] text-warning">
          <span>邀请数据加载失败：{error}</span>
          <Button type="button" variant="outline" size="md" onClick={() => setVersion((current) => current + 1)}>
            重试
          </Button>
        </div>
      ) : null}

      {loading ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            { label: "累计邀请", value: `${data?.inviteCount ?? 0}`, unit: "人" },
            { label: "累计奖励", value: `${data?.totalReward ?? 0}`, unit: "点" },
            { label: "待结算奖励", value: `${data?.pendingReward ?? 0}`, unit: "点" },
          ].map((item) => (
            <div key={item.label} className="rounded-[12px] border border-hairline bg-surface p-4">
              <p className="text-[12px] text-ink-muted">{item.label}</p>
              <p className="mt-2 text-[26px] font-semibold leading-none text-ink-strong">
                {item.value}
                <span className="ml-1 text-[12px] font-normal text-ink-muted">{item.unit}</span>
              </p>
            </div>
          ))}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          <section className="rounded-[14px] border border-hairline bg-surface p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[12px] font-medium text-ink-muted">我的邀请码</p>
                {loading ? (
                  <Skeleton className="mt-1 h-8 w-40" />
                ) : (
                  <p className="mt-1 break-all font-mono text-[24px] font-semibold tracking-wide text-ink-strong">
                    {code || "暂未生成"}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="md" disabled={!code} onClick={() => void copyText(code, "邀请码已复制")}>
                  复制邀请码
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="md"
                  disabled={!inviteUrl}
                  onClick={() => void copyText(inviteUrl, "邀请链接已复制")}
                >
                  复制邀请链接
                </Button>
              </div>
            </div>
            <div className="mt-4">
              <p className="text-[12px] font-medium text-ink-muted">邀请链接</p>
              <input
                readOnly
                value={inviteUrl}
                placeholder={loading ? "加载中…" : "邀请链接生成中"}
                onFocus={(event) => event.currentTarget.select()}
                className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface-muted px-3 text-[12px] text-ink-muted"
              />
              {!loading && !code ? (
                <p className="mt-2 text-[11px] text-ink-dim">
                  当前账号还没有邀请码，可稍后刷新或联系客服开通推广权限。
                </p>
              ) : null}
            </div>
          </section>

          <section className="rounded-[14px] border border-hairline bg-surface p-5">
            <h2 className="text-[14px] font-semibold text-ink-strong">邀请规则</h2>
            <ol className="mt-3 space-y-2 text-[12px] leading-6 text-ink-muted">
              {(data?.rules ?? DEFAULT_RULES).map((rule, index) => (
                <li key={`${rule}-${index}`} className="flex gap-2">
                  <span className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full bg-brand-soft text-[10px] text-brand">
                    {index + 1}
                  </span>
                  <span>{rule}</span>
                </li>
              ))}
            </ol>
          </section>

          <section className="rounded-[14px] border border-hairline bg-surface p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[14px] font-semibold text-ink-strong">我的下级</h2>
              <span className="text-[11px] text-ink-dim">共 {list.length} 人</span>
            </div>

            {loading ? (
              <div className="mt-4 space-y-2">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : visible.length ? (
              <>
                <div className="mt-3 hidden overflow-x-auto sm:block">
                  <table className="w-full text-left text-[12px]">
                    <thead className="text-ink-dim">
                      <tr>
                        <th className="py-2 font-normal">用户</th>
                        <th className="py-2 font-normal">状态</th>
                        <th className="py-2 font-normal">奖励</th>
                        <th className="py-2 text-right font-normal">时间</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visible.map((item, index) => {
                        const status = inviteeStatus(item.status);
                        return (
                          <tr key={item.id ?? item.user_id ?? index} className="border-t border-hairline">
                            <td className="py-2.5 text-ink-strong">
                              {item.nickname || item.username || `用户 ${item.user_id ?? "-"}`}
                            </td>
                            <td className="py-2.5">
                              <span className={`rounded-full px-2 py-0.5 text-[11px] ${status.tone}`}>
                                {status.label}
                              </span>
                            </td>
                            <td className="py-2.5 text-ink-muted">{item.reward_points ?? 0} 点</td>
                            <td className="py-2.5 text-right text-ink-dim">{inviteeTime(item)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="mt-3 space-y-2 sm:hidden">
                  {visible.map((item, index) => {
                    const status = inviteeStatus(item.status);
                    return (
                      <div
                        key={item.id ?? item.user_id ?? index}
                        className="rounded-[8px] border border-hairline px-3 py-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[12px] text-ink-strong">
                            {item.nickname || item.username || `用户 ${item.user_id ?? "-"}`}
                          </span>
                          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${status.tone}`}>
                            {status.label}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[11px] text-ink-dim">
                          <span>{item.reward_points ?? 0} 点</span>
                          <span>{inviteeTime(item)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {totalPages > 1 ? (
                  <div className="mt-3 flex items-center justify-between text-[12px] text-ink-muted">
                    <button
                      type="button"
                      disabled={currentPage <= 1}
                      onClick={() => setPage(currentPage - 1)}
                      className="rounded-[6px] border border-hairline px-3 py-1.5 transition hover:text-brand disabled:opacity-40"
                    >
                      上一页
                    </button>
                    <span>
                      {currentPage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={currentPage >= totalPages}
                      onClick={() => setPage(currentPage + 1)}
                      className="rounded-[6px] border border-hairline px-3 py-1.5 transition hover:text-brand disabled:opacity-40"
                    >
                      下一页
                    </button>
                  </div>
                ) : null}
              </>
            ) : (
              <Empty
                className="mt-4"
                title="还没有邀请记录"
                description="复制邀请链接分享给好友，好友注册后会显示在这里。"
                action={
                  <Button
                    type="button"
                    variant="brand"
                    size="md"
                    disabled={!inviteUrl}
                    onClick={() => void copyText(inviteUrl, "邀请链接已复制")}
                  >
                    复制邀请链接
                  </Button>
                }
              />
            )}
          </section>

          {!data?.boundCode ? (
            <section className="rounded-[14px] border border-hairline bg-surface p-5">
              <h2 className="text-[14px] font-semibold text-ink-strong">绑定邀请码</h2>
              <p className="mt-1 text-[12px] text-ink-muted">如果好友给了你邀请码，可在这里绑定，绑定后不可更改。</p>
              <form onSubmit={submitBind} className="mt-3 flex flex-wrap gap-2">
                <input
                  value={bindCode}
                  onChange={(event) => setBindCode(event.target.value)}
                  maxLength={32}
                  placeholder="输入邀请码"
                  className="h-10 min-w-0 flex-1 rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
                />
                <Button type="submit" variant="brand" size="md" disabled={binding || !bindCode.trim()}>
                  {binding ? "绑定中…" : "绑定"}
                </Button>
              </form>
            </section>
          ) : (
            <p className="rounded-[10px] border border-hairline bg-surface-muted px-4 py-3 text-[12px] text-ink-muted">
              已绑定邀请码：<span className="font-mono text-ink-strong">{data.boundCode}</span>
            </p>
          )}
        </div>

        <aside className="space-y-3">
          <div className="overflow-hidden rounded-[16px] bg-[#0b1220] p-5 text-white">
            <p className="text-[10px] uppercase tracking-[0.3em] text-white/50">Invite</p>
            <h2 className="mt-2 text-[22px] font-semibold">加入屾哥漫剧</h2>
            <p className="mt-1 text-[12px] text-white/60">AI 内容生产与变现平台</p>
            <div className="mt-4 w-fit rounded-[10px] bg-white p-3">
              <QRCodeCanvas id="invite-qr" value={qrValue} size={132} level="M" marginSize={2} />
            </div>
            <p className="mt-4 font-mono text-[16px] font-semibold tracking-wide">
              {code ? `邀请码 ${code}` : "扫码注册"}
            </p>
            <p className="mt-1 break-all text-[11px] text-white/50">{inviteUrl || "邀请链接生成中"}</p>
          </div>
          <Button type="button" variant="outline" size="lg" className="w-full" disabled={loading} onClick={savePoster}>
            保存邀请海报
          </Button>
          <p className="text-[11px] leading-5 text-ink-dim">
            海报会保存为 PNG 图片，可直接发送到微信、朋友圈或其他社群。
          </p>
        </aside>
      </div>
    </div>
  );
}
