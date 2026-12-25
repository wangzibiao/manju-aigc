"use client";

import { useState, type FormEvent } from "react";

import { AccountHeading, AccountPanel, useAccountLoad } from "@/components/sites/account/AccountUI";
import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { agentTeam, createAgentTeammate, errorMessage, formatTime } from "@/lib/api";

import {
  agentLevelLabel,
  formatMoney,
  formatRate,
  normalizeTeamPage,
  teammateStatus,
} from "./agent-utils";

const EMPTY_FORM = {
  username: "",
  name: "",
  contact_name: "",
  mobile: "",
  wechat: "",
  commission_rate: "",
};

export function AgentTeam() {
  const { toast } = useToast();
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState("");
  const [level, setLevel] = useState("all");
  const [status, setStatus] = useState("all");
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);

  const { data, error, loading, reload } = useAccountLoad(() => agentTeam(page, 10), [page]);
  const result = normalizeTeamPage(data ?? {});

  const visible = result.list.filter((item) => {
    if (level !== "all" && String(item.level ?? 1) !== level) return false;
    if (status !== "all" && String(item.status ?? 1) !== status) return false;
    if (!keyword.trim()) return true;
    const text = [item.name, item.username, item.agent_code, item.contact_name, item.mobile, item.wechat]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return text.includes(keyword.trim().toLowerCase());
  });

  async function copyCode(code?: string) {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      toast({ tone: "success", title: "推广码已复制" });
    } catch {
      toast({ tone: "error", title: "复制失败", description: "浏览器未授权剪贴板，请手动选择复制。" });
    }
  }

  async function submitCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const username = form.username.trim();
    if (!username) {
      toast({ tone: "warning", title: "请填写代理登录账号" });
      return;
    }
    setBusy(true);
    try {
      await createAgentTeammate({
        username,
        name: form.name.trim(),
        contact_name: form.contact_name.trim(),
        mobile: form.mobile.trim(),
        wechat: form.wechat.trim(),
        commission_rate: Number(form.commission_rate) || 0,
      });
      toast({ tone: "success", title: "下级代理已创建" });
      setForm(EMPTY_FORM);
      setCreating(false);
      setPage(1);
      reload();
    } catch (createError) {
      toast({ tone: "error", title: "创建失败", description: errorMessage(createError) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <AccountHeading
        title="下级代理"
        description="管理直推与二级代理，查看团队规模、佣金比例与状态。"
        action={
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="md" onClick={() => setCreating((value) => !value)}>
              {creating ? "收起表单" : "新增下级"}
            </Button>
            <Button type="button" variant="soft" size="md" onClick={reload} disabled={loading}>
              刷新
            </Button>
          </div>
        }
      />

      {error ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-warning/30 bg-warning-soft/50 px-4 py-3 text-[12px] text-warning">
          <span>下级代理加载失败：{error}</span>
          <Button type="button" variant="outline" size="md" onClick={reload}>
            重试
          </Button>
        </div>
      ) : null}

      {creating ? (
        <AccountPanel className="mb-4" title="新增下级代理" description="创建后下级可使用该账号登录并查看自己的团队数据。">
          <form onSubmit={submitCreate} className="grid gap-3 sm:grid-cols-2">
            <label className="text-[12px] text-ink-muted">
              登录账号 *
              <input
                value={form.username}
                onChange={(event) => setForm({ ...form, username: event.target.value })}
                maxLength={32}
                placeholder="下级代理登录账号"
                className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
              />
            </label>
            <label className="text-[12px] text-ink-muted">
              代理名称
              <input
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                maxLength={32}
                placeholder="展示用名称"
                className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
              />
            </label>
            <label className="text-[12px] text-ink-muted">
              联系人
              <input
                value={form.contact_name}
                onChange={(event) => setForm({ ...form, contact_name: event.target.value })}
                maxLength={32}
                placeholder="联系人姓名"
                className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
              />
            </label>
            <label className="text-[12px] text-ink-muted">
              默认佣金比例（%）
              <input
                value={form.commission_rate}
                onChange={(event) => setForm({ ...form, commission_rate: event.target.value })}
                inputMode="decimal"
                placeholder="例如 20"
                className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
              />
            </label>
            <label className="text-[12px] text-ink-muted">
              手机号
              <input
                value={form.mobile}
                onChange={(event) => setForm({ ...form, mobile: event.target.value })}
                maxLength={20}
                placeholder="选填"
                className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
              />
            </label>
            <label className="text-[12px] text-ink-muted">
              微信号
              <input
                value={form.wechat}
                onChange={(event) => setForm({ ...form, wechat: event.target.value })}
                maxLength={32}
                placeholder="选填"
                className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
              />
            </label>
            <div className="flex items-center gap-2 sm:col-span-2">
              <Button type="submit" variant="brand" size="md" disabled={busy || !form.username.trim()}>
                {busy ? "创建中…" : "创建下级代理"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="md"
                disabled={busy}
                onClick={() => {
                  setForm(EMPTY_FORM);
                  setCreating(false);
                }}
              >
                取消
              </Button>
            </div>
          </form>
        </AccountPanel>
      ) : null}

      <AccountPanel
        title="代理团队"
        description={`共 ${result.total} 人 · 当前筛选 ${visible.length} 人`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="搜索名称 / 账号 / 推广码"
              className="h-9 w-[200px] max-w-full rounded-[8px] border border-hairline bg-surface px-3 text-[12px] text-ink-strong outline-none focus:border-brand"
            />
            <select
              value={level}
              onChange={(event) => setLevel(event.target.value)}
              className="h-9 rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
            >
              <option value="all">全部层级</option>
              <option value="1">一级代理</option>
              <option value="2">二级代理</option>
            </select>
            <select
              value={status}
              onChange={(event) => setStatus(event.target.value)}
              className="h-9 rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
            >
              <option value="all">全部状态</option>
              <option value="1">正常</option>
              <option value="0">已停用</option>
            </select>
          </div>
        }
      >
        {loading ? (
          <div className="space-y-2">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : visible.length ? (
          <>
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full text-left text-[12px]">
                <thead className="text-ink-dim">
                  <tr>
                    <th className="py-2 font-normal">代理</th>
                    <th className="py-2 font-normal">层级</th>
                    <th className="py-2 font-normal">推广码</th>
                    <th className="py-2 font-normal">佣金比例</th>
                    <th className="py-2 font-normal">团队</th>
                    <th className="py-2 font-normal">状态</th>
                    <th className="py-2 text-right font-normal">加入时间</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((item, index) => {
                    const statusMeta = teammateStatus(item.status);
                    return (
                      <tr key={item.id ?? index} className="border-t border-hairline">
                        <td className="py-2.5">
                          <p className="font-medium text-ink-strong">{item.name || item.username || `代理 #${item.id ?? "-"}`}</p>
                          <p className="mt-0.5 text-[11px] text-ink-dim">{item.username || item.contact_name || "-"}</p>
                        </td>
                        <td className="py-2.5 text-ink-muted">{agentLevelLabel(Number(item.level))}</td>
                        <td className="py-2.5">
                          {item.agent_code ? (
                            <button
                              type="button"
                              onClick={() => void copyCode(item.agent_code)}
                              className="font-mono text-[12px] text-brand-strong"
                            >
                              {item.agent_code}
                            </button>
                          ) : (
                            <span className="text-ink-dim">-</span>
                          )}
                        </td>
                        <td className="py-2.5 text-ink-muted">{formatRate(Number(item.commission_rate))}</td>
                        <td className="py-2.5 text-ink-muted">
                          {Number(item.team_count ?? 0)} 人
                          <span className="ml-1 text-[11px] text-ink-dim">{formatMoney(Number(item.total_commission ?? 0))}</span>
                        </td>
                        <td className="py-2.5">
                          <span className={`rounded-full px-2 py-0.5 text-[11px] ${statusMeta.tone}`}>{statusMeta.label}</span>
                        </td>
                        <td className="py-2.5 text-right text-ink-dim">
                          {item.create_time ? formatTime(item.create_time) : "-"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="space-y-2 sm:hidden">
              {visible.map((item, index) => {
                const statusMeta = teammateStatus(item.status);
                return (
                  <div key={item.id ?? index} className="rounded-[10px] border border-hairline px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[13px] font-medium text-ink-strong">
                        {item.name || item.username || `代理 #${item.id ?? "-"}`}
                      </span>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${statusMeta.tone}`}>{statusMeta.label}</span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-muted">
                      <span>{agentLevelLabel(Number(item.level))}</span>
                      <button type="button" onClick={() => void copyCode(item.agent_code)} className="font-mono text-brand-strong">
                        {item.agent_code || "无推广码"}
                      </button>
                      <span>{formatRate(Number(item.commission_rate))}</span>
                      <span>{Number(item.team_count ?? 0)} 人</span>
                    </div>
                  </div>
                );
              })}
            </div>

            {result.totalPages > 1 ? (
              <div className="mt-4 flex items-center justify-between text-[12px] text-ink-muted">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                  className="rounded-[6px] border border-hairline px-3 py-1.5 transition hover:text-brand disabled:opacity-40"
                >
                  上一页
                </button>
                <span>
                  {page} / {result.totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= result.totalPages}
                  onClick={() => setPage(page + 1)}
                  className="rounded-[6px] border border-hairline px-3 py-1.5 transition hover:text-brand disabled:opacity-40"
                >
                  下一页
                </button>
              </div>
            ) : null}
          </>
        ) : (
          <Empty
            className="mt-2"
            title={result.list.length ? "没有符合筛选条件的代理" : "还没有下级代理"}
            description={
              result.list.length
                ? "调整搜索关键词、层级或状态后再试。"
                : "点击右上角「新增下级」，或分享推广码邀请代理加入。"
            }
            action={
              result.list.length ? (
                <Button
                  type="button"
                  variant="outline"
                  size="md"
                  onClick={() => {
                    setKeyword("");
                    setLevel("all");
                    setStatus("all");
                  }}
                >
                  清空筛选
                </Button>
              ) : (
                <Button type="button" variant="brand" size="md" onClick={() => setCreating(true)}>
                  新增下级
                </Button>
              )
            }
          />
        )}
      </AccountPanel>
    </div>
  );
}
