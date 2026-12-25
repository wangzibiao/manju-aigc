"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";
import { ErrorState } from "@/components/ui/error-state";
import { Modal } from "@/components/ui/modal";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { assetUrl, errorMessage, formatTime } from "@/lib/api";
import {
  addProductAsset,
  createProduct,
  deleteProduct,
  getProduct,
  listProductRuns,
  listProducts,
  removeProductAsset,
  updateProduct,
  uploadProductFile,
  type ProductAsset,
  type ProductInput,
  type ProductListItem,
  type ProductRecord,
  type ProductRun,
} from "@/lib/api/products";
import { cn } from "@/lib/utils";

import { useAuth } from "./providers";
import { BatchProductionPanel } from "./BatchProductionPanel";
import { DeliverablesPanel } from "./DeliverablesPanel";
import { DetailPagePanel } from "./DetailPagePanel";
import { GraphicPackPanel } from "./GraphicPackPanel";
import { ItemSwapPanel } from "./ItemSwapPanel";
import { MainImageSuitePanel } from "./MainImageSuite";
import { PersonSwapPanel } from "./PersonSwapPanel";

const ROLES = [
  { value: "main", label: "主图" },
  { value: "detail", label: "详情图" },
  { value: "scene", label: "场景图" },
  { value: "model", label: "模特图" },
  { value: "video", label: "视频" },
];

const RUN_STATUS_LABELS: Record<string, string> = {
  queued: "排队中",
  running: "运行中",
  succeeded: "成功",
  failed: "失败",
  canceled: "已取消",
};

const RECIPE_LABELS: Record<string, string> = {
  "products:main_image_suite": "主图套装方案",
  "products:main_image_shot": "主图单张生成",
  "products:detail_page": "详情页方案",
  "products:detail_screen": "详情页单屏生成",
  "products:graphic_pack": "图文包方案",
  "products:graphic_page": "图文包单页生成",
  "generate:image": "图片生成",
};

const inputClass =
  "h-9 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink outline-none placeholder:text-ink-dim focus:border-brand";

type ProductForm = {
  title: string;
  category: string;
  brand: string;
  priceBand: string;
  audience: string;
  sellingPoints: string;
  scenes: string;
  complianceNote: string;
  status: string;
};

const EMPTY_FORM: ProductForm = {
  title: "",
  category: "",
  brand: "",
  priceBand: "",
  audience: "",
  sellingPoints: "",
  scenes: "",
  complianceNote: "",
  status: "active",
};

function splitList(value: string): string[] {
  return value
    .split(/[,，、\n]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function runTone(status: string): string {
  if (status === "succeeded") return "bg-success-soft text-success";
  if (status === "failed") return "bg-danger-soft text-danger";
  if (status === "running" || status === "queued") return "bg-warning-soft text-warning";
  return "bg-surface-muted text-ink-muted";
}

export function ProductWorkbench() {
  const { user, ready, openLogin } = useAuth();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);

  const [items, setItems] = useState<ProductListItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [keyword, setKeyword] = useState("");
  const [version, setVersion] = useState(0);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<{ product: ProductRecord; assets: ProductAsset[] } | null>(null);
  const [runs, setRuns] = useState<ProductRun[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [editing, setEditing] = useState<ProductRecord | null>(null);
  const [form, setForm] = useState<ProductForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [assetRole, setAssetRole] = useState("main");
  const [assetUrlInput, setAssetUrlInput] = useState("");
  const [assetName, setAssetName] = useState("");
  const [assetBusy, setAssetBusy] = useState(false);

  const userId = user?.id ?? 0;
  const locked = !ready || !userId;

  useEffect(() => {
    if (locked) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    listProducts({ limit: 100, keyword: keyword.trim() || undefined })
      .then((data) => {
        if (cancelled) return;
        setItems(data);
        setSelectedId((current) =>
          current && data.some((item) => item.id === current) ? current : data[0]?.id ?? null,
        );
      })
      .catch((cause) => {
        if (!cancelled) setError(errorMessage(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [locked, keyword, version]);

  useEffect(() => {
    if (locked || !selectedId) {
      setDetail(null);
      setRuns([]);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    Promise.all([getProduct(selectedId), listProductRuns(selectedId)])
      .then(([record, runData]) => {
        if (cancelled) return;
        setDetail(record);
        setRuns(runData.items);
      })
      .catch((cause) => {
        if (!cancelled) {
          toast({ tone: "error", title: "商品详情加载失败", description: errorMessage(cause) });
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [locked, selectedId, version, toast]);

  const reload = () => setVersion((value) => value + 1);

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setFormOpen(true);
  }

  function openEdit() {
    if (!detail) return;
    const { product } = detail;
    setEditing(product);
    setForm({
      title: product.title,
      category: product.category,
      brand: product.brand,
      priceBand: product.price_band,
      audience: product.audience,
      sellingPoints: product.selling_points.join("，"),
      scenes: product.scenes.join("，"),
      complianceNote: product.compliance_note,
      status: product.status,
    });
    setFormOpen(true);
  }

  async function handleSave() {
    const title = form.title.trim();
    if (!title) {
      toast({ tone: "warning", title: "请填写商品标题" });
      return;
    }
    const payload: ProductInput = {
      title,
      category: form.category.trim(),
      brand: form.brand.trim(),
      priceBand: form.priceBand.trim(),
      audience: form.audience.trim(),
      sellingPoints: splitList(form.sellingPoints),
      scenes: splitList(form.scenes),
      complianceNote: form.complianceNote.trim(),
      status: form.status,
    };
    setSaving(true);
    try {
      if (editing) {
        await updateProduct(editing.id, payload);
        toast({ tone: "success", title: "商品已更新", description: title });
      } else {
        const created = await createProduct(payload);
        setSelectedId(created.id);
        toast({ tone: "success", title: "商品已创建", description: title });
      }
      setFormOpen(false);
      reload();
    } catch (cause) {
      toast({ tone: "error", title: "保存失败", description: errorMessage(cause) });
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!detail) return;
    if (!window.confirm(`确定删除商品「${detail.product.title}」吗？素材会一并删除。`)) return;
    setDeleting(true);
    try {
      await deleteProduct(detail.product.id);
      toast({ tone: "success", title: "商品已删除" });
      setSelectedId(null);
      reload();
    } catch (cause) {
      toast({ tone: "error", title: "删除失败", description: errorMessage(cause) });
    } finally {
      setDeleting(false);
    }
  }

  async function handleUpload(file: File | null) {
    if (!file || !selectedId) return;
    setAssetBusy(true);
    try {
      const uploaded = await uploadProductFile(file);
      await addProductAsset(selectedId, {
        role: assetRole,
        url: uploaded.url,
        name: assetName.trim() || uploaded.fileName,
      });
      setAssetName("");
      toast({ tone: "success", title: "素材已上传" });
      reload();
    } catch (cause) {
      toast({ tone: "error", title: "上传失败", description: errorMessage(cause) });
    } finally {
      setAssetBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function handleAddUrl() {
    if (!selectedId) return;
    const url = assetUrlInput.trim();
    if (!url) {
      toast({ tone: "warning", title: "请填写素材地址" });
      return;
    }
    setAssetBusy(true);
    try {
      await addProductAsset(selectedId, { role: assetRole, url, name: assetName.trim() });
      setAssetUrlInput("");
      setAssetName("");
      toast({ tone: "success", title: "素材已添加" });
      reload();
    } catch (cause) {
      toast({ tone: "error", title: "添加失败", description: errorMessage(cause) });
    } finally {
      setAssetBusy(false);
    }
  }

  async function handleRemoveAsset(asset: ProductAsset) {
    if (!selectedId) return;
    if (!window.confirm("确定移除该素材吗？")) return;
    setAssetBusy(true);
    try {
      await removeProductAsset(selectedId, asset.id);
      toast({ tone: "success", title: "素材已移除" });
      reload();
    } catch (cause) {
      toast({ tone: "error", title: "移除失败", description: errorMessage(cause) });
    } finally {
      setAssetBusy(false);
    }
  }

  const grouped = ROLES.map((role) => ({
    ...role,
    assets: detail?.assets.filter((asset) => asset.role === role.value) ?? [],
  }));
  const otherAssets =
    detail?.assets.filter((asset) => !ROLES.some((role) => role.value === asset.role)) ?? [];

  return (
    <section className="rounded-[14px] border border-hairline bg-surface p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[20px] font-semibold text-ink-strong">商品工作台</h1>
          <p className="mt-1 text-[13px] text-ink-muted">
            维护商品档案与图片/视频素材，后续生成任务会挂到对应商品下统一管理。
          </p>
        </div>
        {ready && userId ? (
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <input
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="搜索标题/分类/品牌"
              className={cn(inputClass, "sm:w-[220px]")}
            />
            <Button type="button" variant="soft" size="md" onClick={() => setBatchOpen(true)}>
              批量生产
            </Button>
            <Button type="button" variant="brand" size="md" onClick={openCreate}>
              新建商品
            </Button>
          </div>
        ) : null}
      </div>

      {!ready ? (
        <div className="mt-6 grid gap-3 lg:grid-cols-[320px_minmax(0,1fr)]">
          <Skeleton className="h-[320px] w-full" />
          <Skeleton className="h-[320px] w-full" />
        </div>
      ) : !user ? (
        <Empty
          className="mt-6"
          title="登录后使用商品工作台"
          description="登录后即可维护商品档案与素材，并开展批量生产。"
          action={
            <Button type="button" variant="brand" size="md" onClick={() => openLogin()}>
              登录 / 注册
            </Button>
          }
        />
      ) : (
        <div className="mt-5 grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
          <div className="rounded-[12px] border border-hairline">
            <div className="flex items-center justify-between border-b border-hairline px-3 py-2">
              <span className="text-[12px] font-medium text-ink-muted">商品列表</span>
              <span className="text-[11px] text-ink-dim">{items.length} 个</span>
            </div>
            {error ? (
              <ErrorState className="m-3" title="商品加载失败" description={error} onRetry={reload} />
            ) : loading && !items.length ? (
              <div className="space-y-2 p-3">
                {[0, 1, 2].map((key) => (
                  <Skeleton key={key} className="h-[72px] w-full" />
                ))}
              </div>
            ) : !items.length ? (
              <Empty
                className="m-3 border-0 bg-transparent"
                title={keyword ? "没有匹配的商品" : "还没有商品"}
                description={keyword ? "换个关键词试试。" : "点击右上角新建第一个商品。"}
              />
            ) : (
              <ul className="max-h-[620px] space-y-1 overflow-y-auto p-2">
                {items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-[10px] border px-2.5 py-2 text-left transition",
                        selectedId === item.id
                          ? "border-brand bg-brand-soft/60"
                          : "border-transparent hover:bg-surface-muted",
                      )}
                    >
                      <div className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-[8px] bg-surface-muted text-ink-dim">
                        {item.cover_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={assetUrl(item.cover_url)}
                            alt={item.title}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          "▧"
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-medium text-ink-strong">{item.title}</p>
                        <p className="mt-0.5 truncate text-[11px] text-ink-dim">
                          {[item.category, item.brand].filter(Boolean).join(" · ") || "未分类"} ·{" "}
                          {item.asset_count} 素材
                        </p>
                      </div>
                      {item.status === "archived" ? (
                        <span className="rounded-full bg-surface-sunken px-1.5 py-0.5 text-[10px] text-ink-dim">
                          归档
                        </span>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="min-w-0 rounded-[12px] border border-hairline p-4">
            {!selectedId ? (
              <Empty
                className="border-0 bg-transparent"
                title="选择一个商品"
                description="从左侧选择商品查看档案与素材，或新建商品。"
              />
            ) : detailLoading && !detail ? (
              <div className="space-y-3">
                <Skeleton className="h-8 w-1/2" />
                <Skeleton className="h-[120px] w-full" />
                <Skeleton className="h-[200px] w-full" />
              </div>
            ) : detail ? (
              <div className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="truncate text-[16px] font-semibold text-ink-strong">
                      {detail.product.title}
                    </h2>
                    <p className="mt-1 text-[11px] text-ink-dim">
                      更新于 {formatTime(detail.product.update_time)} ·{" "}
                      {detail.product.status === "archived" ? "已归档" : "在售"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button type="button" variant="outline" size="md" onClick={openEdit}>
                      编辑
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="md"
                      onClick={() => void handleDelete()}
                      disabled={deleting}
                    >
                      {deleting ? "删除中…" : "删除"}
                    </Button>
                  </div>
                </div>

                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {[
                    ["分类", detail.product.category],
                    ["品牌", detail.product.brand],
                    ["价格带", detail.product.price_band],
                    ["受众", detail.product.audience],
                  ].map(([label, value]) => (
                    <div key={label} className="rounded-[8px] bg-surface-muted px-3 py-2">
                      <p className="text-[10px] text-ink-dim">{label}</p>
                      <p className="mt-0.5 truncate text-[12px] text-ink">{value || "-"}</p>
                    </div>
                  ))}
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <p className="text-[11px] font-medium text-ink-dim">卖点</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {detail.product.selling_points.length ? (
                        detail.product.selling_points.map((point) => (
                          <span
                            key={point}
                            className="rounded-full bg-brand-soft px-2 py-0.5 text-[11px] text-brand-strong"
                          >
                            {point}
                          </span>
                        ))
                      ) : (
                        <span className="text-[12px] text-ink-dim">未填写</span>
                      )}
                    </div>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-ink-dim">使用场景</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {detail.product.scenes.length ? (
                        detail.product.scenes.map((scene) => (
                          <span
                            key={scene}
                            className="rounded-full bg-surface-sunken px-2 py-0.5 text-[11px] text-ink-muted"
                          >
                            {scene}
                          </span>
                        ))
                      ) : (
                        <span className="text-[12px] text-ink-dim">未填写</span>
                      )}
                    </div>
                  </div>
                </div>

                {detail.product.compliance_note ? (
                  <div className="rounded-[8px] border border-hairline bg-surface-muted px-3 py-2">
                    <p className="text-[11px] font-medium text-ink-dim">合规备注</p>
                    <p className="mt-1 whitespace-pre-wrap text-[12px] leading-5 text-ink">
                      {detail.product.compliance_note}
                    </p>
                  </div>
                ) : null}

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[13px] font-medium text-ink-strong">商品素材</p>
                    <span className="text-[11px] text-ink-dim">共 {detail.assets.length} 个</span>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-2 rounded-[8px] bg-surface-muted px-2.5 py-2">
                    <select
                      value={assetRole}
                      onChange={(event) => setAssetRole(event.target.value)}
                      className="h-8 rounded-[6px] border border-hairline bg-surface px-2 text-[12px] text-ink"
                      aria-label="素材角色"
                    >
                      {ROLES.map((role) => (
                        <option key={role.value} value={role.value}>
                          {role.label}
                        </option>
                      ))}
                    </select>
                    <input
                      value={assetName}
                      onChange={(event) => setAssetName(event.target.value)}
                      placeholder="素材名称（可选）"
                      className="h-8 min-w-0 flex-1 rounded-[6px] border border-hairline bg-surface px-2 text-[12px] text-ink outline-none placeholder:text-ink-dim"
                    />
                    <input
                      ref={fileRef}
                      type="file"
                      accept="image/*,video/*"
                      className="hidden"
                      onChange={(event) => void handleUpload(event.target.files?.[0] ?? null)}
                    />
                    <Button
                      type="button"
                      variant="brand"
                      size="sm"
                      disabled={assetBusy}
                      onClick={() => fileRef.current?.click()}
                    >
                      {assetBusy ? "处理中…" : "上传"}
                    </Button>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <input
                      value={assetUrlInput}
                      onChange={(event) => setAssetUrlInput(event.target.value)}
                      placeholder="或粘贴素材地址（站内路径 / http(s)）"
                      className="h-8 min-w-0 flex-1 rounded-[6px] border border-hairline bg-surface px-2 text-[12px] text-ink outline-none placeholder:text-ink-dim"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={assetBusy}
                      onClick={() => void handleAddUrl()}
                    >
                      添加地址
                    </Button>
                  </div>

                  <div className="mt-3 space-y-3">
                    {[...grouped, { value: "_other", label: "其他", assets: otherAssets }]
                      .filter((group) => group.assets.length > 0)
                      .map((group) => (
                        <div key={group.value}>
                          <p className="text-[11px] font-medium text-ink-dim">
                            {group.label}（{group.assets.length}）
                          </p>
                          <div className="mt-1.5 grid grid-cols-3 gap-2 sm:grid-cols-4 xl:grid-cols-5">
                            {group.assets.map((asset) => (
                              <div
                                key={asset.id}
                                className="group relative overflow-hidden rounded-[8px] border border-hairline bg-surface-muted"
                              >
                                <div className="aspect-square">
                                  {asset.role === "video" ? (
                                    <div className="grid h-full w-full place-items-center text-[22px] text-ink-dim">
                                      ▷
                                    </div>
                                  ) : (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img
                                      src={assetUrl(asset.url)}
                                      alt={asset.name || group.label}
                                      className="h-full w-full object-cover"
                                    />
                                  )}
                                </div>
                                <p className="truncate px-1.5 py-1 text-[10px] text-ink-muted">
                                  {asset.name || "未命名"}
                                </p>
                                <button
                                  type="button"
                                  onClick={() => void handleRemoveAsset(asset)}
                                  disabled={assetBusy}
                                  className="absolute right-1 top-1 rounded-full bg-ink-strong/60 px-1.5 py-0.5 text-[10px] text-white opacity-0 transition group-hover:opacity-100"
                                >
                                  移除
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    {!detail.assets.length ? (
                      <p className="rounded-[8px] border border-dashed border-hairline px-3 py-6 text-center text-[12px] text-ink-dim">
                        还没有素材，上传主图后即可作为商品封面。
                      </p>
                    ) : null}
                  </div>
                </div>

                <MainImageSuitePanel
                  productId={detail.product.id}
                  hasImages={detail.assets.some((asset) => asset.role !== "video")}
                  onChanged={reload}
                />

                <DetailPagePanel
                  productId={detail.product.id}
                  hasImages={detail.assets.some((asset) => asset.role !== "video")}
                  onChanged={reload}
                />

                <GraphicPackPanel
                  productId={detail.product.id}
                  hasImages={detail.assets.some((asset) => asset.role !== "video")}
                  onChanged={reload}
                />

                <PersonSwapPanel
                  productId={detail.product.id}
                  assets={detail.assets}
                  onChanged={reload}
                />

                <ItemSwapPanel
                  productId={detail.product.id}
                  assets={detail.assets}
                  onChanged={reload}
                />

                <DeliverablesPanel productId={detail.product.id} version={version} />

                <div>
                  <div className="flex items-center justify-between">
                    <p className="text-[13px] font-medium text-ink-strong">关联运行</p>
                    <span className="text-[11px] text-ink-dim">最近 {runs.length} 条</span>
                  </div>
                  {runs.length ? (
                    <ul className="mt-2 divide-y divide-hairline rounded-[8px] border border-hairline">
                      {runs.map((run) => (
                        <li key={run.id} className="flex items-center gap-3 px-3 py-2">
                          <span
                            className={cn(
                              "rounded-full px-2 py-0.5 text-[10px]",
                              runTone(run.status),
                            )}
                          >
                            {RUN_STATUS_LABELS[run.status] || run.status}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-[12px] text-ink">
                            {(run.recipe_key && RECIPE_LABELS[run.recipe_key]) ||
                              run.recipe_key ||
                              `运行 #${run.id}`}
                          </span>
                          <span className="shrink-0 text-[11px] text-ink-dim">
                            {run.actual_points} 点 ·{" "}
                            {run.create_time ? formatTime(run.create_time) : "-"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 rounded-[8px] border border-dashed border-hairline px-3 py-5 text-center text-[12px] text-ink-dim">
                      暂无关联运行记录。后续从商品发起的生成任务会显示在这里。
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <Empty
                className="border-0 bg-transparent"
                title="商品详情加载失败"
                description="请稍后重试，或重新选择商品。"
                action={
                  <Button type="button" variant="soft" size="md" onClick={reload}>
                    重新加载
                  </Button>
                }
              />
            )}
          </div>
        </div>
      )}

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? "编辑商品" : "新建商品"}
        description="商品档案会作为后续生成任务的结构化输入。"
        size="lg"
        footer={
          <>
            <Button type="button" variant="outline" size="lg" onClick={() => setFormOpen(false)}>
              取消
            </Button>
            <Button
              type="button"
              variant="brand"
              size="lg"
              disabled={saving}
              onClick={() => void handleSave()}
            >
              {saving ? "保存中…" : "保存"}
            </Button>
          </>
        }
      >
        <div className="grid gap-3">
          <label className="block">
            <span className="text-[12px] text-ink-muted">商品标题 *</span>
            <input
              value={form.title}
              onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}
              className={cn(inputClass, "mt-1")}
              placeholder="例如：冰丝防晒开衫女夏季"
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block">
              <span className="text-[12px] text-ink-muted">分类</span>
              <input
                value={form.category}
                onChange={(event) =>
                  setForm((current) => ({ ...current, category: event.target.value }))
                }
                className={cn(inputClass, "mt-1")}
              />
            </label>
            <label className="block">
              <span className="text-[12px] text-ink-muted">品牌</span>
              <input
                value={form.brand}
                onChange={(event) => setForm((current) => ({ ...current, brand: event.target.value }))}
                className={cn(inputClass, "mt-1")}
              />
            </label>
            <label className="block">
              <span className="text-[12px] text-ink-muted">价格带</span>
              <input
                value={form.priceBand}
                onChange={(event) =>
                  setForm((current) => ({ ...current, priceBand: event.target.value }))
                }
                className={cn(inputClass, "mt-1")}
                placeholder="99-199"
              />
            </label>
          </div>
          <label className="block">
            <span className="text-[12px] text-ink-muted">目标受众</span>
            <input
              value={form.audience}
              onChange={(event) => setForm((current) => ({ ...current, audience: event.target.value }))}
              className={cn(inputClass, "mt-1")}
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="text-[12px] text-ink-muted">核心卖点（逗号分隔）</span>
              <input
                value={form.sellingPoints}
                onChange={(event) =>
                  setForm((current) => ({ ...current, sellingPoints: event.target.value }))
                }
                className={cn(inputClass, "mt-1")}
                placeholder="透气，显瘦，冰丝"
              />
            </label>
            <label className="block">
              <span className="text-[12px] text-ink-muted">使用场景（逗号分隔）</span>
              <input
                value={form.scenes}
                onChange={(event) => setForm((current) => ({ ...current, scenes: event.target.value }))}
                className={cn(inputClass, "mt-1")}
                placeholder="通勤，度假"
              />
            </label>
          </div>
          <label className="block">
            <span className="text-[12px] text-ink-muted">合规备注</span>
            <textarea
              value={form.complianceNote}
              onChange={(event) =>
                setForm((current) => ({ ...current, complianceNote: event.target.value }))
              }
              rows={3}
              className="mt-1 w-full rounded-[8px] border border-hairline bg-surface px-3 py-2 text-[13px] text-ink outline-none focus:border-brand"
              placeholder="例如：避免绝对化用语、不要出现医疗功效"
            />
          </label>
          {editing ? (
            <label className="block sm:w-40">
              <span className="text-[12px] text-ink-muted">状态</span>
              <select
                value={form.status}
                onChange={(event) => setForm((current) => ({ ...current, status: event.target.value }))}
                className={cn(inputClass, "mt-1")}
              >
                <option value="active">在售</option>
                <option value="archived">已归档</option>
              </select>
            </label>
          ) : null}
        </div>
      </Modal>

      <Modal
        open={batchOpen}
        onClose={() => setBatchOpen(false)}
        title="批量生产"
        description="一次最多 10 个商品，队列逐个推进方案；失败项可在矩阵中单点重跑。"
        size="xl"
      >
        <BatchProductionPanel
          onOpenProduct={(productId) => {
            setBatchOpen(false);
            setSelectedId(productId);
            reload();
          }}
        />
      </Modal>
    </section>
  );
}
