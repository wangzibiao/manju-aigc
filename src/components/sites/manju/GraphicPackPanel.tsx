"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/api";
import {
  fetchGraphicPack,
  graphicPackAction,
  planGraphicPack,
} from "@/lib/api/products";
import {
  QA_CHECK_STATUS_LABELS,
  qaStatusLabel,
  type ProductionDeliverable,
} from "@/lib/image-qa";
import {
  GRAPHIC_DEFAULT_PLATFORM,
  GRAPHIC_KIND_LABELS,
  GRAPHIC_PLATFORMS,
  GRAPHIC_PLATFORM_TONE,
  graphicArticleMarkdown,
  graphicPageStatusLabel,
  isGraphicImagePage,
  type GraphicPage,
  type GraphicPack,
} from "@/lib/product-graphic-pack";
import { cn } from "@/lib/utils";

const inputClass =
  "h-9 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink outline-none placeholder:text-ink-dim focus:border-brand";

const PAGE_TONE: Record<string, string> = {
  pending: "bg-surface-sunken text-ink-muted",
  generating: "bg-warning-soft text-warning",
  succeeded: "bg-brand-soft text-brand-strong",
  failed: "bg-danger-soft text-danger",
  ready: "bg-success-soft text-success",
};

const QA_TONE: Record<string, string> = {
  passed: "bg-success-soft text-success",
  failed: "bg-danger-soft text-danger",
  waived: "bg-warning-soft text-warning",
  pending: "bg-surface-sunken text-ink-muted",
};

const QA_CHECK_TONE: Record<string, string> = {
  passed: "text-success",
  warn: "text-warning",
  failed: "text-danger",
  skipped: "text-ink-dim",
};

type Props = {
  productId: number;
  hasImages: boolean;
  onChanged: () => void;
};

type ArticleForm = {
  title: string;
  hook: string;
  body: string;
  tags: string;
  cta: string;
};

const EMPTY_ARTICLE: ArticleForm = { title: "", hook: "", body: "", tags: "", cta: "" };

export function GraphicPackPanel({ productId, hasImages, onChanged }: Props) {
  const { toast } = useToast();
  const [pack, setPack] = useState<GraphicPack | null>(null);
  const [deliverable, setDeliverable] = useState<ProductionDeliverable | null>(null);
  const [loading, setLoading] = useState(true);
  const [planning, setPlanning] = useState(false);
  const [busy, setBusy] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    platform: GRAPHIC_DEFAULT_PLATFORM as string,
    style_note: "",
    requirement: "",
  });
  const [articleForm, setArticleForm] = useState<ArticleForm>(EMPTY_ARTICLE);
  const [editingKey, setEditingKey] = useState("");
  const [editForm, setEditForm] = useState({ headline: "", bullets: "", note: "" });

  const previousStatus = useRef<Record<string, string>>({});
  const onChangeRef = useRef(onChanged);

  useEffect(() => {
    onChangeRef.current = onChanged;
  }, [onChanged]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setPack(null);
    setDeliverable(null);
    fetchGraphicPack(productId)
      .then((data) => {
        if (cancelled) return;
        setPack(data.pack);
        setDeliverable(data.deliverable);
        previousStatus.current = {};
        for (const page of data.pack?.pages ?? []) previousStatus.current[page.key] = page.status;
      })
      .catch(() => {
        if (!cancelled) setPack(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [productId]);

  useEffect(() => {
    if (!pack) {
      setArticleForm(EMPTY_ARTICLE);
      return;
    }
    setArticleForm({
      title: pack.article.title,
      hook: pack.article.hook,
      body: pack.article.body.join("\n\n"),
      tags: pack.article.tags.join(" "),
      cta: pack.article.cta,
    });
  }, [pack]);

  const runId = pack?.run_id ?? 0;
  const generating = useMemo(
    () => Boolean(pack?.pages.some((page) => page.status === "generating")),
    [pack],
  );
  const imagePages = useMemo(
    () => pack?.pages.filter((page) => isGraphicImagePage(page)) ?? [],
    [pack],
  );
  const readyToRender =
    imagePages.length > 0 && imagePages.every((page) => Boolean(page.asset_url));
  const readyToDeliver =
    Boolean(pack) &&
    pack!.pages.every((page) => Boolean(page.card_url)) &&
    (deliverable?.qa_status === "passed" || deliverable?.qa_status === "waived");

  useEffect(() => {
    if (!generating || !runId) return;
    const timer = window.setInterval(() => {
      fetchGraphicPack(productId, runId)
        .then((data) => {
          if (!data.pack) return;
          setPack(data.pack);
          setDeliverable(data.deliverable);
          const changed = data.pack.pages.some(
            (page) =>
              previousStatus.current[page.key] &&
              previousStatus.current[page.key] !== page.status &&
              (page.status === "succeeded" || page.status === "failed"),
          );
          for (const page of data.pack.pages) previousStatus.current[page.key] = page.status;
          if (changed) onChangeRef.current();
        })
        .catch(() => undefined);
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [generating, runId, productId]);

  async function handlePlan() {
    setPlanning(true);
    try {
      const created = await planGraphicPack(productId, {
        platform: form.platform,
        style_note: form.style_note,
        requirement: form.requirement,
      });
      setPack(created);
      setDeliverable(null);
      previousStatus.current = {};
      setShowForm(false);
      toast({
        tone: "success",
        title: "图文包方案已生成",
        description: `${created.pages.length} 张 3:4 卡片，其中 ${created.pages.filter((page) => isGraphicImagePage(page)).length} 张待出图。`,
      });
      onChanged();
    } catch (cause) {
      toast({ tone: "error", title: "方案生成失败", description: errorMessage(cause) });
    } finally {
      setPlanning(false);
    }
  }

  async function runAction(
    page: GraphicPage | null,
    action: "generate" | "select" | "qa" | "waive",
    extra: { task_id?: number; force?: boolean; reason?: string } = {},
  ) {
    if (!pack) return;
    let payload = { ...extra };
    if (action === "waive") {
      const reason = window.prompt("请填写人工豁免原因（会写入成品台账）");
      if (!reason?.trim()) return;
      payload = { ...payload, reason: reason.trim().slice(0, 300) };
    }
    const key = page ? `${page.key}:${action}` : action;
    setBusy(key);
    if (page && action === "generate") previousStatus.current[page.key] = "generating";
    try {
      const data = await graphicPackAction(productId, {
        run_id: pack.run_id,
        page_key: page?.key,
        action,
        ...payload,
      });
      if (data.pack) setPack(data.pack);
      if (data.deliverable) setDeliverable(data.deliverable);
      if (action === "generate") {
        toast({
          tone: "info",
          title: "已提交生成",
          description: data.points ? `预计消耗 ${data.points} 点，完成后自动刷新。` : "本地占位任务，不扣点。",
        });
      } else if (action === "qa") {
        const report = data.report;
        toast({
          tone: report?.status === "passed" ? "success" : "warning",
          title: report?.status === "passed" ? "自动 QA 通过" : "自动 QA 未通过",
          description: report?.note || "四项检查已完成",
        });
      } else if (action === "waive") {
        toast({ tone: "success", title: "已人工豁免", description: "豁免原因已写入成品台账。" });
      } else {
        toast({ tone: "success", title: "已选用该候选图" });
      }
      onChanged();
    } catch (cause) {
      toast({ tone: "error", title: "操作失败", description: errorMessage(cause) });
    } finally {
      setBusy("");
    }
  }

  function openEditor(page: GraphicPage) {
    setEditingKey(page.key);
    setEditForm({ headline: page.headline, bullets: page.bullets.join("\n"), note: page.note });
  }

  async function savePageContent(page: GraphicPage) {
    if (!pack) return;
    setBusy(`${page.key}:update`);
    try {
      const data = await graphicPackAction(productId, {
        run_id: pack.run_id,
        page_key: page.key,
        action: "update",
        headline: editForm.headline,
        bullets: editForm.bullets
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean),
        note: editForm.note,
      });
      if (data.pack) setPack(data.pack);
      setEditingKey("");
      toast({
        tone: "success",
        title: "卡片文字已更新",
        description: "已渲染卡片已作废，请重新生成卡片后交付。",
      });
      onChanged();
    } catch (cause) {
      toast({ tone: "error", title: "保存失败", description: errorMessage(cause) });
    } finally {
      setBusy("");
    }
  }

  async function saveArticle() {
    if (!pack) return;
    setBusy("article");
    try {
      const data = await graphicPackAction(productId, {
        run_id: pack.run_id,
        action: "article",
        title: articleForm.title,
        hook: articleForm.hook,
        body: articleForm.body
          .split(/\n{2,}/)
          .map((item) => item.trim())
          .filter(Boolean),
        tags: articleForm.tags.split(/[,，\s]+/).filter(Boolean),
        cta: articleForm.cta,
      });
      if (data.pack) setPack(data.pack);
      toast({ tone: "success", title: "种草长文已保存" });
      onChanged();
    } catch (cause) {
      toast({ tone: "error", title: "保存失败", description: errorMessage(cause) });
    } finally {
      setBusy("");
    }
  }

  async function handleRender() {
    if (!pack) return;
    setBusy("render");
    try {
      const data = await graphicPackAction(productId, {
        run_id: pack.run_id,
        action: "render",
      });
      if (data.pack) setPack(data.pack);
      if (data.deliverable) setDeliverable(data.deliverable);
      toast({
        tone: "success",
        title: "卡片已渲染",
        description: `${data.pack?.pages.length ?? 0} 张 3:4 卡片已生成，可逐张下载或导出 ZIP。`,
      });
      onChanged();
    } catch (cause) {
      toast({ tone: "error", title: "渲染失败", description: errorMessage(cause) });
    } finally {
      setBusy("");
    }
  }

  async function handleReady() {
    if (!pack) return;
    setBusy("ready");
    try {
      const data = await graphicPackAction(productId, {
        run_id: pack.run_id,
        action: "ready",
      });
      if (data.deliverable) setDeliverable(data.deliverable);
      toast({
        tone: "success",
        title: "已标记为可交付",
        description: "图文包成品状态 ready 已写入台账。",
      });
      onChanged();
    } catch (cause) {
      toast({ tone: "error", title: "暂不能交付", description: errorMessage(cause) });
    } finally {
      setBusy("");
    }
  }

  function downloadArticle() {
    if (!pack) return;
    const text = graphicArticleMarkdown({
      title: articleForm.title,
      hook: articleForm.hook,
      body: articleForm.body
        .split(/\n{2,}/)
        .map((item) => item.trim())
        .filter(Boolean),
      tags: articleForm.tags.split(/[,，\s]+/).filter(Boolean),
      cta: articleForm.cta,
    });
    const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `graphic-article-run${pack.run_id}.md`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="rounded-[10px] border border-hairline">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-3 py-2">
        <div>
          <p className="text-[13px] font-medium text-ink-strong">图文包生产线（R7）</p>
          <p className="mt-0.5 text-[11px] text-ink-dim">
            平台文案 → 多图排版 → 6 张 3:4 卡片（封面/内页/收尾）+ 种草长文，支持小红书与抖音。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {pack ? (
            <span className="text-[11px] text-ink-dim">
              {pack.platform_label} · 单张 {pack.points_per_image} 点
            </span>
          ) : null}
          {deliverable ? (
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-[11px]",
                QA_TONE[deliverable.qa_status] ?? QA_TONE.pending,
              )}
            >
              {qaStatusLabel(deliverable.qa_status)}
              {deliverable.status === "ready" ? " · 已确认交付" : ""}
            </span>
          ) : null}
          {pack ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={Boolean(busy) || !readyToRender}
              title={readyToRender ? undefined : "请先生成全部图片"}
              onClick={() => void handleRender()}
            >
              {busy === "render" ? "渲染中…" : "生成卡片"}
            </Button>
          ) : null}
          {deliverable && deliverable.status !== "ready" ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={Boolean(busy) || !readyToDeliver}
              title={readyToDeliver ? undefined : "需渲染全部卡片并完成自动 QA 后才能确认交付"}
              onClick={() => void handleReady()}
            >
              {busy === "ready" ? "确认中…" : "确认交付"}
            </Button>
          ) : null}
          <Button
            type="button"
            variant={pack ? "outline" : "brand"}
            size="sm"
            disabled={planning}
            onClick={() => setShowForm((value) => !value)}
          >
            {pack ? "重新规划" : "生成图文包方案"}
          </Button>
        </div>
      </div>

      {showForm || (!pack && !loading) ? (
        <div className="grid gap-2 border-b border-hairline bg-surface-muted/60 px-3 py-3 sm:grid-cols-2">
          <label className="block">
            <span className="text-[11px] text-ink-muted">平台</span>
            <select
              value={form.platform}
              onChange={(event) => setForm((current) => ({ ...current, platform: event.target.value }))}
              className={cn(inputClass, "mt-1")}
            >
              {GRAPHIC_PLATFORMS.map((platform) => (
                <option key={platform} value={platform}>
                  {GRAPHIC_PLATFORM_TONE[platform].label}图文
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-[11px] text-ink-muted">风格补充（可选）</span>
            <input
              value={form.style_note}
              onChange={(event) => setForm((current) => ({ ...current, style_note: event.target.value }))}
              className={cn(inputClass, "mt-1")}
              placeholder="例如：奶油风、生活感、留白排版"
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="text-[11px] text-ink-muted">补充要求（可选）</span>
            <textarea
              value={form.requirement}
              onChange={(event) =>
                setForm((current) => ({ ...current, requirement: event.target.value }))
              }
              rows={2}
              className="mt-1 w-full rounded-[8px] border border-hairline bg-surface px-3 py-2 text-[13px] text-ink outline-none focus:border-brand"
              placeholder="例如：首图强调轻薄，内页讲通勤场景；不出现价格与促销"
            />
          </label>
          <div className="flex items-center justify-between gap-2 sm:col-span-2">
            <p className="text-[11px] text-ink-dim">
              {hasImages
                ? "会读取商品素材保持商品身份一致；画面默认不生成文字，由卡片排版统一叠加。"
                : "尚未上传商品图，将只按商品档案生成，图片一致性可能下降。"}
            </p>
            <Button type="button" variant="brand" size="sm" disabled={planning} onClick={() => void handlePlan()}>
              {planning ? "规划中…" : pack ? "重新生成方案" : "生成方案"}
            </Button>
          </div>
        </div>
      ) : null}

      {loading ? (
        <p className="px-3 py-6 text-center text-[12px] text-ink-dim">加载图文包方案…</p>
      ) : !pack ? (
        <p className="px-3 py-6 text-center text-[12px] text-ink-dim">
          还没有图文包方案。先生成方案，再逐张出图、渲染卡片并确认交付。
        </p>
      ) : (
        <div className="space-y-3 px-3 py-3">
          <div className="rounded-[8px] bg-surface-muted px-3 py-2 text-[11px] leading-5 text-ink-muted">
            <p>
              {pack.mode === "skill" ? "AI 方案" : "内置模板兜底"} · {pack.notice}
            </p>
            <p className="mt-0.5">
              长文：{pack.article_mode === "skill" ? "AI 生成" : "商品档案拼装"}
              {pack.article_notice ? ` · ${pack.article_notice}` : ""}
            </p>
            <p className="mt-0.5">
              参考图 {pack.reference_urls.length} 张 · 风格锁：{pack.style_lock || "未设置"}
            </p>
          </div>

          <div className="rounded-[8px] border border-hairline p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[12px] font-medium text-ink-strong">种草长文</p>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={Boolean(busy)}
                  onClick={() => void saveArticle()}
                >
                  {busy === "article" ? "保存中…" : "保存长文"}
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={downloadArticle}>
                  下载 Markdown
                </Button>
              </div>
            </div>
            <div className="mt-2 grid gap-2">
              <label className="block">
                <span className="text-[10px] text-ink-dim">标题</span>
                <input
                  value={articleForm.title}
                  onChange={(event) =>
                    setArticleForm((current) => ({ ...current, title: event.target.value }))
                  }
                  className={cn(inputClass, "mt-0.5 h-8 text-[12px]")}
                />
              </label>
              <label className="block">
                <span className="text-[10px] text-ink-dim">开头钩子</span>
                <textarea
                  value={articleForm.hook}
                  onChange={(event) =>
                    setArticleForm((current) => ({ ...current, hook: event.target.value }))
                  }
                  rows={2}
                  className="mt-0.5 w-full rounded-[6px] border border-hairline bg-surface px-2 py-1.5 text-[12px] text-ink outline-none focus:border-brand"
                />
              </label>
              <label className="block">
                <span className="text-[10px] text-ink-dim">正文（空行分段）</span>
                <textarea
                  value={articleForm.body}
                  onChange={(event) =>
                    setArticleForm((current) => ({ ...current, body: event.target.value }))
                  }
                  rows={5}
                  className="mt-0.5 w-full rounded-[6px] border border-hairline bg-surface px-2 py-1.5 text-[12px] leading-5 text-ink outline-none focus:border-brand"
                />
              </label>
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="block">
                  <span className="text-[10px] text-ink-dim">话题标签（空格分隔）</span>
                  <input
                    value={articleForm.tags}
                    onChange={(event) =>
                      setArticleForm((current) => ({ ...current, tags: event.target.value }))
                    }
                    className={cn(inputClass, "mt-0.5 h-8 text-[12px]")}
                  />
                </label>
                <label className="block">
                  <span className="text-[10px] text-ink-dim">结尾引导</span>
                  <input
                    value={articleForm.cta}
                    onChange={(event) =>
                      setArticleForm((current) => ({ ...current, cta: event.target.value }))
                    }
                    className={cn(inputClass, "mt-0.5 h-8 text-[12px]")}
                  />
                </label>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-ink-dim">
              {pack.rendered_at
                ? `卡片已于 ${new Date(pack.rendered_at * 1000).toLocaleString()} 渲染`
                : readyToRender
                  ? "图片已齐，可生成 6 张 3:4 卡片"
                  : "图片未齐，暂不能渲染卡片"}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {pack.pages.map((page) => {
              const isImage = isGraphicImagePage(page);
              const preview = page.card_url || page.asset_url;
              return (
                <div key={page.key} className="overflow-hidden rounded-[10px] border border-hairline">
                  <div className="relative bg-surface-muted">
                    {page.card_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={page.card_url}
                        alt={`${GRAPHIC_KIND_LABELS[page.kind]} 卡片`}
                        className="w-full object-cover"
                        style={{ aspectRatio: "3 / 4" }}
                      />
                    ) : preview ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={preview}
                        alt={page.title}
                        className="w-full object-cover"
                        style={{ aspectRatio: "3 / 4" }}
                      />
                    ) : (
                      <div
                        className="space-y-1.5 bg-surface-muted px-3 py-3"
                        style={{ aspectRatio: "3 / 4" }}
                      >
                        <p className="text-[10px] font-medium text-brand-strong">
                          {GRAPHIC_KIND_LABELS[page.kind]} · 模板卡片
                        </p>
                        <p className="text-[13px] font-medium leading-5 text-ink-strong">
                          {page.headline}
                        </p>
                        <ul className="space-y-0.5">
                          {page.bullets.slice(0, 3).map((bullet) => (
                            <li key={bullet} className="truncate text-[11px] text-ink-muted">
                              · {bullet}
                            </li>
                          ))}
                        </ul>
                        {page.note ? (
                          <p className="text-[11px] text-brand-strong">{page.note}</p>
                        ) : null}
                      </div>
                    )}
                    <div className="absolute left-2 top-2 flex gap-1">
                      <span className="rounded-full bg-ink-strong/70 px-1.5 py-0.5 text-[10px] text-white">
                        {page.index + 1}. {GRAPHIC_KIND_LABELS[page.kind]}
                      </span>
                      <span className={cn("rounded-full px-1.5 py-0.5 text-[10px]", PAGE_TONE[page.status])}>
                        {graphicPageStatusLabel(page.status)}
                      </span>
                      {page.card_url ? (
                        <span className="rounded-full bg-success-soft px-1.5 py-0.5 text-[10px] text-success">
                          已排版
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="space-y-2 p-2.5">
                    <div>
                      <p className="truncate text-[12px] font-medium text-ink-strong">{page.title}</p>
                      <p className="mt-0.5 text-[10px] text-ink-dim">
                        {isImage
                          ? `${page.width}×${page.height} · ${page.role}`
                          : "模板收尾页 · 不调用图片模型"}
                      </p>
                    </div>

                    {editingKey === page.key ? (
                      <div className="space-y-1.5">
                        <label className="block">
                          <span className="text-[10px] text-ink-dim">主文案</span>
                          <input
                            value={editForm.headline}
                            onChange={(event) =>
                              setEditForm((current) => ({ ...current, headline: event.target.value }))
                            }
                            className={cn(inputClass, "mt-0.5 h-8 text-[12px]")}
                          />
                        </label>
                        <label className="block">
                          <span className="text-[10px] text-ink-dim">要点（每行一条）</span>
                          <textarea
                            value={editForm.bullets}
                            onChange={(event) =>
                              setEditForm((current) => ({ ...current, bullets: event.target.value }))
                            }
                            rows={3}
                            className="mt-0.5 w-full rounded-[6px] border border-hairline bg-surface px-2 py-1.5 text-[12px] text-ink outline-none focus:border-brand"
                          />
                        </label>
                        <label className="block">
                          <span className="text-[10px] text-ink-dim">
                            {isImage ? "备注" : "行动引导"}
                          </span>
                          <textarea
                            value={editForm.note}
                            onChange={(event) =>
                              setEditForm((current) => ({ ...current, note: event.target.value }))
                            }
                            rows={2}
                            className="mt-0.5 w-full rounded-[6px] border border-hairline bg-surface px-2 py-1.5 text-[12px] text-ink outline-none focus:border-brand"
                          />
                        </label>
                        <div className="flex gap-1.5">
                          <Button
                            type="button"
                            variant="brand"
                            size="sm"
                            disabled={Boolean(busy)}
                            onClick={() => void savePageContent(page)}
                          >
                            {busy === `${page.key}:update` ? "保存中…" : "保存文字"}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setEditingKey("")}
                          >
                            取消
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {isImage ? (
                          <>
                            <details className="text-[11px] text-ink-muted">
                              <summary className="cursor-pointer select-none">查看提示词</summary>
                              <p className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-[6px] bg-surface-muted p-2 leading-5">
                                {page.prompt}
                              </p>
                            </details>
                            {page.error ? <p className="text-[11px] text-danger">{page.error}</p> : null}
                          </>
                        ) : null}
                        <div className="flex flex-wrap gap-1.5">
                          {isImage ? (
                            <>
                              <Button
                                type="button"
                                variant="brand"
                                size="sm"
                                disabled={Boolean(busy) || page.status === "generating"}
                                onClick={() =>
                                  void runAction(page, "generate", {
                                    force: page.status === "failed" || Boolean(page.asset_url),
                                  })
                                }
                              >
                                {page.asset_url ? "重新生成" : "生成图片"}
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={Boolean(busy) || !preview}
                                title={preview ? undefined : "请先生成并渲染卡片"}
                                onClick={() => void runAction(page, "qa")}
                              >
                                {busy === `${page.key}:qa` ? "质检中…" : "自动 QA"}
                              </Button>
                              {page.qa?.status === "failed" ? (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={Boolean(busy)}
                                  onClick={() => void runAction(page, "waive")}
                                >
                                  人工豁免
                                </Button>
                              ) : null}
                            </>
                          ) : null}
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={Boolean(busy)}
                            onClick={() => openEditor(page)}
                          >
                            编辑文字
                          </Button>
                          {page.card_url ? (
                            <a
                              href={page.card_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex h-7 items-center rounded-[6px] border border-hairline bg-surface px-2.5 text-[11px] text-brand-strong transition hover:bg-brand-soft"
                            >
                              下载卡片
                            </a>
                          ) : null}
                        </div>

                        {isImage && page.qa ? (
                          <div className="space-y-1 rounded-[6px] border border-hairline p-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <span
                                className={cn(
                                  "rounded-full px-1.5 py-0.5 text-[10px]",
                                  QA_TONE[page.qa.status] ?? QA_TONE.pending,
                                )}
                              >
                                {qaStatusLabel(page.qa.status)}
                              </span>
                              {page.qa.score !== null ? (
                                <span className="text-[10px] text-ink-dim">综合分 {page.qa.score}</span>
                              ) : null}
                            </div>
                            <ul className="space-y-0.5">
                              {page.qa.checks.map((check) => (
                                <li key={check.id} className="text-[10px] leading-4 text-ink-muted">
                                  <span className="text-ink-strong">{check.label}</span>
                                  <span className={cn("ml-1", QA_CHECK_TONE[check.status])}>
                                    {QA_CHECK_STATUS_LABELS[check.status]}
                                  </span>
                                  <span className="ml-1">{check.note}</span>
                                </li>
                              ))}
                            </ul>
                            {page.qa.waiver ? (
                              <p className="text-[10px] leading-4 text-warning">
                                豁免原因：{page.qa.waiver.reason}
                              </p>
                            ) : null}
                          </div>
                        ) : null}

                        {isImage && page.candidates.length > 1 ? (
                          <div>
                            <p className="text-[10px] text-ink-dim">候选（点击选用）</p>
                            <div className="mt-1 flex flex-wrap gap-1.5">
                              {page.candidates.map((candidate) => (
                                <button
                                  key={candidate.task_id}
                                  type="button"
                                  title={`任务 #${candidate.task_id}`}
                                  disabled={Boolean(busy) || !candidate.url}
                                  onClick={() =>
                                    void runAction(page, "select", { task_id: candidate.task_id })
                                  }
                                  className={cn(
                                    "h-12 w-12 overflow-hidden rounded-[6px] border bg-surface-muted",
                                    candidate.url === page.asset_url ? "border-brand" : "border-hairline",
                                  )}
                                >
                                  {candidate.url ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img
                                      src={candidate.url}
                                      alt={`候选 ${candidate.task_id}`}
                                      className="h-full w-full object-cover"
                                    />
                                  ) : (
                                    <span className="grid h-full w-full place-items-center text-[9px] text-ink-dim">
                                      #{candidate.task_id}
                                    </span>
                                  )}
                                </button>
                              ))}
                            </div>
                          </div>
                        ) : null}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
