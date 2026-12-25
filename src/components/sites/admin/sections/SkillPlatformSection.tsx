"use client";

import { useState } from "react";

import { errorMessage } from "@/lib/api/client";
import {
  applyAdminDictionaryAction,
  applyAdminScenarioAction,
  applyAdminSkillAction,
  createAdminDictionary,
  createAdminScenario,
  createAdminSkill,
  fetchAdminDictionaries,
  fetchAdminDictionaryDetail,
  fetchAdminScenarioDetail,
  fetchAdminScenarios,
  fetchAdminSkillDetail,
  fetchAdminSkills,
  fetchSkillPlatformOptions,
  seedEcomScenario,
  seedPresetScenarios,
  seedPresetSkills,
  seedWorkflowRecipes,
  testAdminSkill,
  updateAdminDictionaryDraft,
  updateAdminDictionaryMeta,
  updateAdminScenarioDraft,
  updateAdminScenarioMeta,
  updateAdminSkillDraft,
  updateAdminSkillMeta,
  type DictionaryAdminItem,
  type DictionaryVersionAdminItem,
  type ScenarioAdminItem,
  type ScenarioVersionAdminItem,
  type SkillAdminItem,
  type SkillPlaygroundResult,
  type SkillPlatformOptions,
  type SkillVersionAdminItem,
} from "@/lib/api/skill-platform";

import {
  AdminBadge,
  AdminButton,
  AdminEmpty,
  AdminField,
  AdminModal,
  AdminPanel,
  AdminTable,
  AdminTabs,
  Td,
  Th,
  confirmAction,
  inputClass,
  textareaClass,
  useAdminCan,
  useAdminLoad,
  useAdminToast,
} from "../ui";

import {
  EMPTY_DICTIONARY_FORM,
  EMPTY_DICTIONARY_META_FORM,
  EMPTY_SKILL_FORM,
  EMPTY_SKILL_META_FORM,
  CheckboxLabel,
  DictionaryFormFields,
  DictionaryMetaFields,
  ScenarioFormFields,
  ScenarioMetaFields,
  SkillFormFields,
  SkillMetaFields,
  dictionaryDraftForm,
  dictionaryPayloadOf,
  emptyScenarioForm,
  emptyScenarioMetaForm,
  scenarioContentOf,
  scenarioFormOf,
  skillContentOf,
  skillFormOf,
  type DictionaryForm,
  type DictionaryMetaForm,
  type ScenarioForm,
  type ScenarioMetaForm,
  type SkillForm,
  type SkillMetaForm,
} from "./skill-platform-forms";

type TabKey = "skills" | "scenarios" | "dictionaries";

const TABS: { key: TabKey; label: string }[] = [
  { key: "skills", label: "技能" },
  { key: "scenarios", label: "业务场景" },
  { key: "dictionaries", label: "数据字典" },
];

const EXECUTOR_LABELS: Record<string, string> = {
  atomic: "单步执行",
  sequence: "顺序编排",
  composite_dag: "组合编排（多步依赖）",
  builtin_processor: "内置处理器",
};

const EXECUTION_MODE_LABELS: Record<string, string> = {
  atomic: "单步执行",
  sequence: "顺序执行",
  composite_dag: "组合编排（多步依赖）",
};

const EMPTY_SKILLS: SkillAdminItem[] = [];

function executorLabel(value: string): string {
  return EXECUTOR_LABELS[value] ?? value;
}

function executionModeLabel(value: string): string {
  return EXECUTION_MODE_LABELS[value] ?? value;
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString("zh-CN", { hour12: false });
}

function statusBadge(status: string) {
  if (status === "published") return <AdminBadge tone="green">已发布</AdminBadge>;
  if (status === "deprecated") return <AdminBadge tone="orange">已弃用</AdminBadge>;
  if (status === "offline") return <AdminBadge tone="red">已下线</AdminBadge>;
  return <AdminBadge tone="gray">草稿</AdminBadge>;
}

function pretty(value: unknown): string {
  return JSON.stringify(value ?? {}, null, 2);
}

/** 从 inputSchema.properties 生成沙箱输入骨架，优先使用 default/enum。 */
function sampleInputsOf(schema: unknown): Record<string, unknown> {
  const shape = schema && typeof schema === "object" ? (schema as Record<string, unknown>) : {};
  const properties =
    shape.properties && typeof shape.properties === "object"
      ? (shape.properties as Record<string, Record<string, unknown>>)
      : {};
  const result: Record<string, unknown> = {};
  for (const [name, raw] of Object.entries(properties)) {
    const prop = raw && typeof raw === "object" ? raw : {};
    if (prop.default !== undefined) result[name] = prop.default;
    else if (Array.isArray(prop.enum) && prop.enum.length) result[name] = prop.enum[0];
    else if (prop.type === "number" || prop.type === "integer") result[name] = 0;
    else if (prop.type === "boolean") result[name] = false;
    else if (prop.type === "array") result[name] = [];
    else if (prop.type === "object") result[name] = {};
    else result[name] = "";
  }
  return result;
}

type PlaygroundField = {
  name: string;
  kind: "string" | "number" | "boolean" | "array" | "object";
  ui: string;
  label: string;
  required: boolean;
  enumValues: unknown[];
};

function playgroundFieldsOf(schema: unknown): PlaygroundField[] {
  const shape = schema && typeof schema === "object" ? (schema as Record<string, unknown>) : {};
  const properties =
    shape.properties && typeof shape.properties === "object"
      ? (shape.properties as Record<string, unknown>)
      : {};
  const required = Array.isArray(shape.required) ? shape.required.map(String) : [];
  return Object.entries(properties).map(([name, raw]) => {
    const prop = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const type = typeof prop.type === "string" ? prop.type : "string";
    let kind: PlaygroundField["kind"] = "string";
    if (type === "number" || type === "integer") kind = "number";
    else if (type === "boolean") kind = "boolean";
    else if (type === "array") kind = "array";
    else if (type === "object") kind = "object";
    const description = typeof prop.description === "string" ? prop.description.trim() : "";
    const title = typeof prop.title === "string" ? prop.title.trim() : "";
    return {
      name,
      kind,
      ui: typeof prop["x-ui"] === "string" ? prop["x-ui"] : "",
      label: description || title || name,
      required: required.includes(name),
      enumValues: Array.isArray(prop.enum) ? prop.enum : [],
    };
  });
}

/* ---------------- Skill ---------------- */

function SkillsTab({ options }: { options: SkillPlatformOptions | null }) {
  const notify = useAdminToast();
  const canEdit = useAdminCan("content:edit");
  const [keyword, setKeyword] = useState("");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState<SkillForm>(EMPTY_SKILL_FORM);
  const [metaEditing, setMetaEditing] = useState(false);
  const [metaForm, setMetaForm] = useState<SkillMetaForm>(EMPTY_SKILL_META_FORM);
  const [editing, setEditing] = useState<SkillVersionAdminItem | null>(null);
  const [editForm, setEditForm] = useState<SkillForm>(EMPTY_SKILL_FORM);
  const [saving, setSaving] = useState(false);
  const [busyKey, setBusyKey] = useState("");
  const [playgroundVersion, setPlaygroundVersion] = useState<SkillVersionAdminItem | null>(null);
  const [playgroundValues, setPlaygroundValues] = useState<Record<string, string | boolean>>({});
  const [playgroundRunning, setPlaygroundRunning] = useState(false);
  const [playgroundResult, setPlaygroundResult] = useState<SkillPlaygroundResult | null>(null);
  const [playgroundError, setPlaygroundError] = useState("");

  const list = useAdminLoad(() => fetchAdminSkills({ keyword: search }), [search]);
  const detail = useAdminLoad(
    () => (selectedId > 0 ? fetchAdminSkillDetail(selectedId) : Promise.resolve(null)),
    [selectedId],
  );

  const items = list.data?.items ?? [];
  const skill = detail.data?.skill ?? null;
  const versions = detail.data?.versions ?? [];
  const playgroundFields = playgroundVersion
    ? playgroundFieldsOf(playgroundVersion.inputSchema)
    : [];

  async function submitCreate() {
    if (saving) return;
    setSaving(true);
    try {
      const result = await createAdminSkill({
        slug: createForm.slug,
        name: createForm.name,
        category: createForm.category,
        description: createForm.description,
        content: skillContentOf(createForm),
      });
      notify("技能已创建", "success");
      setCreateOpen(false);
      setCreateForm(EMPTY_SKILL_FORM);
      list.reload();
      setSelectedId(result.skill.id);
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setSaving(false);
    }
  }

  async function runAction(key: string, task: () => Promise<unknown>, message: string) {
    if (busyKey) return;
    setBusyKey(key);
    try {
      await task();
      notify(message, "success");
      list.reload();
      detail.reload();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setBusyKey("");
    }
  }

  function openEdit(version: SkillVersionAdminItem) {
    setEditing(version);
    setEditForm(skillFormOf(version));
  }

  async function submitEdit() {
    if (!editing || !skill) return;
    if (saving) return;
    setSaving(true);
    try {
      await updateAdminSkillDraft(skill.id, editing.id, skillContentOf(editForm));
      notify("草稿已保存", "success");
      setEditing(null);
      detail.reload();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setSaving(false);
    }
  }

  function openMetaEditor() {
    if (!skill) return;
    setMetaForm({
      name: skill.name,
      category: skill.category,
      description: skill.description,
    });
    setMetaEditing(true);
  }

  async function submitMeta() {
    if (!skill || saving) return;
    setSaving(true);
    try {
      await updateAdminSkillMeta(skill.id, {
        name: metaForm.name,
        category: metaForm.category,
        description: metaForm.description,
      });
      notify("技能基础信息已保存", "success");
      setMetaEditing(false);
      list.reload();
      detail.reload();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setSaving(false);
    }
  }

  async function submitDelete() {
    if (!skill || busyKey) return;
    if (
      !confirmAction(
        `确定永久删除技能「${skill.name}」？仅未被业务场景版本引用且无运行记录的技能可删除；否则请改用下线。`,
      )
    ) {
      return;
    }
    setBusyKey("delete");
    try {
      await applyAdminSkillAction(skill.id, { action: "delete" });
      notify("技能已删除", "success");
      setSelectedId(0);
      detail.setData(null);
      setMetaEditing(false);
      setEditing(null);
      list.reload();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setBusyKey("");
    }
  }

  function openPlayground(version: SkillVersionAdminItem) {
    setPlaygroundVersion(version);
    const fields = playgroundFieldsOf(version.inputSchema);
    const samples = sampleInputsOf(version.inputSchema);
    const values: Record<string, string | boolean> = {};
    for (const field of fields) {
      const sample = samples[field.name];
      if (field.kind === "boolean") values[field.name] = Boolean(sample);
      else if (field.kind === "number") values[field.name] = sample === undefined ? "0" : String(sample);
      else if (field.kind === "array" || field.kind === "object") {
        values[field.name] = JSON.stringify(sample ?? (field.kind === "array" ? [] : {}));
      } else values[field.name] = typeof sample === "string" ? sample : "";
    }
    setPlaygroundValues(values);
    setPlaygroundResult(null);
    setPlaygroundError("");
  }

  async function runPlayground() {
    if (!skill || !playgroundVersion || playgroundRunning) return;
    setPlaygroundRunning(true);
    setPlaygroundResult(null);
    setPlaygroundError("");
    try {
      const inputs: Record<string, unknown> = {};
      for (const field of playgroundFields) {
        const raw = playgroundValues[field.name];
        if (field.kind === "boolean") {
          inputs[field.name] = Boolean(raw);
          continue;
        }
        const text = typeof raw === "string" ? raw : "";
        if (field.kind === "number") {
          if (text.trim() === "") {
            inputs[field.name] = 0;
            continue;
          }
          const value = Number(text);
          if (!Number.isFinite(value)) throw new Error(`字段「${field.label}」需要填写数字`);
          inputs[field.name] = value;
        } else if (field.kind === "array" || field.kind === "object") {
          try {
            inputs[field.name] = JSON.parse(
              text.trim() || (field.kind === "array" ? "[]" : "{}"),
            );
          } catch {
            throw new Error(`字段「${field.label}」需要填写合法的 JSON`);
          }
        } else {
          inputs[field.name] = text;
        }
      }
      setPlaygroundResult(await testAdminSkill(skill.id, playgroundVersion.version, inputs));
    } catch (cause) {
      setPlaygroundError(errorMessage(cause));
    } finally {
      setPlaygroundRunning(false);
    }
  }

  return (
    <div className="grid gap-4 xl:grid-cols-[380px,1fr]">
      <AdminPanel
        title="技能列表"
        description="一个技能 = 一次模型调用；发布后冻结，修改需新建草稿。"
        bodyClassName="p-4"
        actions={
          canEdit ? (
            <>
              <AdminButton
                size="sm"
                variant="ghost"
                disabled={Boolean(busyKey)}
                onClick={async () => {
                  if (busyKey) return;
                  if (!confirmAction("按能力注册表补齐缺失的预设技能？已存在的同名技能不会被修改。")) {
                    return;
                  }
                  setBusyKey("presets");
                  try {
                    const seeded = await seedPresetSkills();
                    notify(
                      `预设技能已就绪：新增 ${seeded.created} 个，已存在 ${seeded.existed} 个`,
                      "success",
                    );
                    list.reload();
                    const firstCreated = seeded.items.find((item) => item.status === "created");
                    if (firstCreated) setSelectedId(firstCreated.skillId);
                  } catch (cause) {
                    notify(errorMessage(cause), "error");
                  } finally {
                    setBusyKey("");
                  }
                }}
              >
                补齐预设技能
              </AdminButton>
              <AdminButton
                size="sm"
                onClick={() => {
                  setCreateForm(EMPTY_SKILL_FORM);
                  setCreateOpen(true);
                }}
              >
                新建技能
              </AdminButton>
            </>
          ) : null
        }
      >
        <form
          className="mb-3 flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setSearch(keyword.trim());
          }}
        >
          <input value={keyword} onChange={(e) => setKeyword(e.target.value)} className={`${inputClass} w-[220px] max-w-full`} placeholder="搜索名称或标识" />
          <AdminButton type="submit" variant="ghost" size="sm">搜索</AdminButton>
        </form>
        {list.error ? <p className="mb-2 text-[12px] text-[#d92d20]">{list.error}</p> : null}
        {list.loading ? (
          <p className="py-6 text-center text-[12px] text-[#7b8698]">加载中…</p>
        ) : !items.length ? (
          <AdminEmpty>暂无技能</AdminEmpty>
        ) : (
          <div className="max-h-[560px] overflow-y-auto">
            <table className="w-full text-left text-[13px]">
              <tbody>
                {items.map((item) => (
                  <tr
                    key={item.id}
                    onClick={() => setSelectedId(item.id)}
                    className={`cursor-pointer border-b border-[#f1f4f8] transition hover:bg-[#f8fafc] ${
                      item.id === selectedId ? "bg-[#eff4ff]" : ""
                    }`}
                  >
                    <td className="px-2 py-2.5">
                      <p className="font-medium text-[#101828]">{item.name}</p>
                      <p className="text-[11px] text-[#7b8698]">{item.slug}</p>
                    </td>
                    <td className="px-2 py-2.5 text-right">
                      <div className="flex flex-col items-end gap-1">
                        {statusBadge(item.status)}
                        <span className="text-[11px] text-[#7b8698]">v{item.activeVersion || "-"}</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AdminPanel>

      <AdminPanel
        title={skill ? skill.name : "技能详情"}
        description={skill ? `${skill.slug} · 分类 ${skill.category || "-"}` : "从左侧选择一个技能"}
        bodyClassName="p-5"
        actions={
          skill && canEdit ? (
            <>
              <AdminButton
                size="sm"
                variant="ghost"
                disabled={Boolean(busyKey)}
                onClick={openMetaEditor}
              >
                编辑基础信息
              </AdminButton>
              <AdminButton
                size="sm"
                variant="ghost"
                disabled={Boolean(busyKey)}
                onClick={() =>
                  runAction("new_draft", () => applyAdminSkillAction(skill.id, { action: "new_draft" }), "已创建新草稿")
                }
              >
                新建草稿
              </AdminButton>
              {skill.status === "published" ? (
                <AdminButton
                  size="sm"
                  variant="ghost"
                  disabled={Boolean(busyKey)}
                  onClick={() => {
                    if (!confirmAction(`下线技能「${skill.name}」？下线后该技能及引用它的业务场景将无法创建新运行。`)) return;
                    runAction("offline", () => applyAdminSkillAction(skill.id, { action: "offline" }), "已下线");
                  }}
                >
                  下线
                </AdminButton>
              ) : null}
              {skill.status === "offline" ? (
                <AdminButton
                  size="sm"
                  variant="ghost"
                  disabled={Boolean(busyKey)}
                  onClick={() => {
                    if (!confirmAction(`重新上线技能「${skill.name}」？将恢复生效版本 v${skill.activeVersion} 与运行入口。`)) return;
                    runAction("online", () => applyAdminSkillAction(skill.id, { action: "online" }), "已重新上线");
                  }}
                >
                  重新上线
                </AdminButton>
              ) : null}
              <AdminButton
                size="sm"
                variant="danger"
                disabled={Boolean(busyKey)}
                onClick={submitDelete}
              >
                删除技能
              </AdminButton>
            </>
          ) : null
        }
      >
        {!skill ? (
          <AdminEmpty>请选择左侧技能查看版本</AdminEmpty>
        ) : (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-2 text-[12px] text-[#475467]">
              {statusBadge(skill.status)}
              <span>当前生效版本：v{skill.activeVersion || "-"}</span>
              {skill.status === "published" ? (
                <span className="text-[#7b8698]">已发布的技能可以在「业务场景」的步骤下拉框里直接选择</span>
              ) : (
                <span className="text-[#b54708]">发布后才能在「业务场景」里被步骤选用</span>
              )}
            </div>
            <AdminTable minWidth={720}>
              <thead>
                <tr>
                  <Th>版本</Th>
                  <Th>状态</Th>
                  <Th>执行方式</Th>
                  <Th>计费标识</Th>
                  <Th>创建时间</Th>
                  <Th className="text-right">操作</Th>
                </tr>
              </thead>
              <tbody>
                {versions.map((version) => (
                  <tr key={version.id}>
                    <Td>v{version.version}</Td>
                    <Td>{statusBadge(version.status)}</Td>
                    <Td>{executorLabel(version.executorType)}</Td>
                    <Td>{version.billingKey || "-"}</Td>
                    <Td>{formatTime(version.createTime)}</Td>
                    <Td>
                      <div className="flex justify-end gap-1">
                        {canEdit ? (
                          <AdminButton size="sm" variant="text" onClick={() => openPlayground(version)}>
                            试跑
                          </AdminButton>
                        ) : null}
                        {canEdit && version.status === "draft" ? (
                          <>
                            <AdminButton size="sm" variant="text" onClick={() => openEdit(version)}>编辑</AdminButton>
                            <AdminButton
                              size="sm"
                              variant="ghost"
                              disabled={Boolean(busyKey)}
                              onClick={() => {
                                if (!confirmAction(`发布 v${version.version}？发布后旧版本将被弃用。`)) return;
                                runAction(`publish-${version.id}`, () => applyAdminSkillAction(skill.id, { action: "publish", version: version.version }), "已发布");
                              }}
                            >
                              发布
                            </AdminButton>
                          </>
                        ) : null}
                        {canEdit && version.status !== "draft" && version.version !== skill.activeVersion ? (
                          <AdminButton
                            size="sm"
                            variant="ghost"
                            disabled={Boolean(busyKey)}
                            onClick={() => {
                              if (!confirmAction(`回滚到 v${version.version}？`)) return;
                              runAction(`rollback-${version.id}`, () => applyAdminSkillAction(skill.id, { action: "rollback", version: version.version }), "已回滚");
                            }}
                          >
                            回滚
                          </AdminButton>
                        ) : null}
                      </div>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </AdminTable>
          </>
        )}
      </AdminPanel>

      <AdminModal
        open={createOpen}
        title="新建技能"
        description="填好提示词和输入字段后创建，创建后为 v1 草稿，需在详情中发布才能给业务场景使用。"
        width="960px"
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setCreateOpen(false)}>取消</AdminButton>
            <AdminButton disabled={saving} onClick={submitCreate}>创建</AdminButton>
          </>
        }
      >
        <SkillFormFields form={createForm} onChange={setCreateForm} mode="create" options={options} />
      </AdminModal>

      <AdminModal
        open={metaEditing}
        title="编辑基础信息"
        description={skill ? `当前唯一标识：${skill.slug}（创建后不可修改）` : undefined}
        width="720px"
        onClose={() => setMetaEditing(false)}
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setMetaEditing(false)}>取消</AdminButton>
            <AdminButton disabled={saving} onClick={submitMeta}>保存</AdminButton>
          </>
        }
      >
        <SkillMetaFields form={metaForm} onChange={setMetaForm} />
      </AdminModal>

      <AdminModal
        open={Boolean(editing)}
        title={editing ? `编辑草稿 v${editing.version}` : "编辑草稿"}
        description="只有草稿可修改，保存后需发布。"
        width="960px"
        onClose={() => setEditing(null)}
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setEditing(null)}>取消</AdminButton>
            <AdminButton disabled={saving} onClick={submitEdit}>保存</AdminButton>
          </>
        }
      >
        <SkillFormFields form={editForm} onChange={setEditForm} mode="edit" options={options} />
      </AdminModal>

      <AdminModal
        open={Boolean(playgroundVersion)}
        title={playgroundVersion ? `沙箱试跑 v${playgroundVersion.version}` : "沙箱试跑"}
        description="按与正式运行相同的提示词渲染与输出校验执行，不创建运行记录、不扣用户点数。"
        width="860px"
        onClose={() => setPlaygroundVersion(null)}
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setPlaygroundVersion(null)}>关闭</AdminButton>
            <AdminButton disabled={playgroundRunning} onClick={runPlayground}>
              {playgroundRunning ? "执行中…" : "运行"}
            </AdminButton>
          </>
        }
      >
        <div className="grid gap-4">
          <div className="grid gap-3">
            <div>
              <p className="text-[12.5px] font-medium text-[#344054]">填写输入数据</p>
              <p className="mt-0.5 text-[12px] leading-5 text-[#7b8698]">
                按技能的输入字段填写；异步生成类技能只渲染提示词，不发起真实的付费任务。
              </p>
            </div>
            {playgroundFields.length ? (
              playgroundFields.map((field) =>
                field.kind === "boolean" ? (
                  <div
                    key={field.name}
                    className="rounded-lg border border-[#e4e9f2] bg-white px-3 py-2.5"
                  >
                    <CheckboxLabel
                      checked={Boolean(playgroundValues[field.name])}
                      onChange={(checked) =>
                        setPlaygroundValues((prev) => ({ ...prev, [field.name]: checked }))
                      }
                    >
                      <span className="font-medium text-[#344054]">{field.label}</span>
                      <span className="font-mono text-[11px] text-[#7b8698]">{field.name}</span>
                      {field.required ? <span className="text-[#d92d20]">*</span> : null}
                    </CheckboxLabel>
                  </div>
                ) : (
                  <AdminField
                    key={field.name}
                    label={
                      <span>
                        {field.label}
                        <span className="ml-1.5 font-mono text-[11px] font-normal text-[#7b8698]">
                          {field.name}
                        </span>
                      </span>
                    }
                    required={field.required}
                    hint={
                      field.kind === "array" || field.kind === "object"
                        ? "请填写 JSON 格式"
                        : undefined
                    }
                  >
                    {field.enumValues.length ? (
                      <select
                        value={String(playgroundValues[field.name] ?? "")}
                        onChange={(event) =>
                          setPlaygroundValues((prev) => ({
                            ...prev,
                            [field.name]: event.target.value,
                          }))
                        }
                        className={inputClass}
                      >
                        {field.enumValues.map((value, index) => (
                          <option key={index} value={String(value)}>
                            {String(value)}
                          </option>
                        ))}
                      </select>
                    ) : field.kind === "array" || field.kind === "object" ? (
                      <textarea
                        value={String(playgroundValues[field.name] ?? "")}
                        onChange={(event) =>
                          setPlaygroundValues((prev) => ({
                            ...prev,
                            [field.name]: event.target.value,
                          }))
                        }
                        className={`${textareaClass} font-mono`}
                        rows={3}
                      />
                    ) : field.ui === "textarea" ? (
                      <textarea
                        value={String(playgroundValues[field.name] ?? "")}
                        onChange={(event) =>
                          setPlaygroundValues((prev) => ({
                            ...prev,
                            [field.name]: event.target.value,
                          }))
                        }
                        className={textareaClass}
                        rows={3}
                      />
                    ) : (
                      <input
                        value={String(playgroundValues[field.name] ?? "")}
                        onChange={(event) =>
                          setPlaygroundValues((prev) => ({
                            ...prev,
                            [field.name]: event.target.value,
                          }))
                        }
                        className={inputClass}
                        inputMode={field.kind === "number" ? "decimal" : undefined}
                        placeholder={
                          field.ui === "image"
                            ? "图片地址 https://…"
                            : field.ui === "video"
                              ? "视频地址 https://…"
                              : ""
                        }
                      />
                    )}
                  </AdminField>
                ),
              )
            ) : (
              <p className="rounded-lg border border-dashed border-[#d3dbe7] bg-[#fbfcfe] px-3 py-4 text-center text-[12px] text-[#7b8698]">
                该技能没有输入字段，直接点击右下角「运行」即可。
              </p>
            )}
          </div>
          {playgroundError ? <p className="text-[12px] text-[#d92d20]">{playgroundError}</p> : null}
          {playgroundResult ? (
            <div className="grid gap-3 rounded border border-[#eef1f6] bg-[#f8fafc] p-3 text-[12px] text-[#475467]">
              <div className="flex flex-wrap items-center gap-2">
                <AdminBadge tone={playgroundResult.mode === "executed" ? "green" : "orange"}>
                  {playgroundResult.mode === "executed" ? "已执行" : "仅预览"}
                </AdminBadge>
                <span>{Math.round(playgroundResult.durationMs / 100) / 10}s</span>
                <span className="text-[#7b8698]">{playgroundResult.note}</span>
              </div>
              <div>
                <p className="mb-1 font-medium text-[#101828]">
                  {playgroundResult.mode === "executed" ? "输出" : "渲染结果"}
                </p>
                <pre className="max-h-[260px] overflow-auto rounded bg-white p-2 font-mono text-[11px] leading-5">
                  {pretty(
                    playgroundResult.mode === "executed"
                      ? playgroundResult.output
                      : playgroundResult.async ?? { prompt: playgroundResult.userPrompt || playgroundResult.systemPrompt },
                  )}
                </pre>
              </div>
              <details>
                <summary className="cursor-pointer select-none text-[#2563eb]">系统提示词</summary>
                <pre className="mt-1 max-h-[180px] overflow-auto whitespace-pre-wrap rounded bg-white p-2 font-mono text-[11px] leading-5">
                  {playgroundResult.systemPrompt || "（空）"}
                </pre>
              </details>
              <details>
                <summary className="cursor-pointer select-none text-[#2563eb]">用户提示词</summary>
                <pre className="mt-1 max-h-[180px] overflow-auto whitespace-pre-wrap rounded bg-white p-2 font-mono text-[11px] leading-5">
                  {playgroundResult.userPrompt || "（空）"}
                </pre>
              </details>
            </div>
          ) : null}
        </div>
      </AdminModal>
    </div>
  );
}

/* ---------------- Scenario ---------------- */

function ScenariosTab({ onOpenSkills }: { onOpenSkills: () => void }) {
  const notify = useAdminToast();
  const canEdit = useAdminCan("content:edit");
  const [keyword, setKeyword] = useState("");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState<ScenarioForm>(() => emptyScenarioForm(true));
  const [metaEditing, setMetaEditing] = useState(false);
  const [metaForm, setMetaForm] = useState<ScenarioMetaForm>(() => emptyScenarioMetaForm());
  const [editing, setEditing] = useState<ScenarioVersionAdminItem | null>(null);
  const [editForm, setEditForm] = useState<ScenarioForm>(() => emptyScenarioForm());
  const [saving, setSaving] = useState(false);
  const [busyKey, setBusyKey] = useState("");

  const list = useAdminLoad(() => fetchAdminScenarios({ keyword: search }), [search]);
  const detail = useAdminLoad(
    () => (selectedId > 0 ? fetchAdminScenarioDetail(selectedId) : Promise.resolve(null)),
    [selectedId],
  );
  const skillsLoad = useAdminLoad(() => fetchAdminSkills({}), []);

  const items: ScenarioAdminItem[] = list.data?.items ?? [];
  const scenario = detail.data?.scenario ?? null;
  const versions = detail.data?.versions ?? [];
  const skills = skillsLoad.data?.items ?? EMPTY_SKILLS;

  async function submitCreate() {
    if (saving) return;
    setSaving(true);
    try {
      const result = await createAdminScenario({
        slug: createForm.slug,
        title: createForm.title,
        subtitle: createForm.subtitle,
        category: createForm.category,
        memberLevelMin: Number(createForm.memberLevelMin) || 0,
        sort: Number(createForm.sort) || 0,
        legacyPaths: createForm.legacyPaths,
        content: scenarioContentOf(createForm),
      });
      notify("场景已创建", "success");
      setCreateOpen(false);
      setCreateForm(emptyScenarioForm(true));
      list.reload();
      setSelectedId(result.scenario.id);
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setSaving(false);
    }
  }

  async function runAction(key: string, task: () => Promise<unknown>, message: string) {
    if (busyKey) return;
    setBusyKey(key);
    try {
      await task();
      notify(message, "success");
      list.reload();
      detail.reload();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setBusyKey("");
    }
  }

  async function submitEdit() {
    if (!editing || !scenario) return;
    if (saving) return;
    setSaving(true);
    try {
      await updateAdminScenarioDraft(scenario.id, editing.id, scenarioContentOf(editForm));
      notify("草稿已保存", "success");
      setEditing(null);
      detail.reload();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setSaving(false);
    }
  }

  function openMetaEditor() {
    if (!scenario) return;
    setMetaForm({
      title: scenario.title,
      subtitle: scenario.subtitle,
      category: scenario.category,
      memberLevelMin: String(scenario.memberLevelMin),
      sort: String(scenario.sort),
      legacyPaths: scenario.legacyPaths ?? [],
    });
    setMetaEditing(true);
  }

  async function submitMeta() {
    if (!scenario || saving) return;
    setSaving(true);
    try {
      await updateAdminScenarioMeta(scenario.id, {
        title: metaForm.title,
        subtitle: metaForm.subtitle,
        category: metaForm.category,
        memberLevelMin: Number(metaForm.memberLevelMin) || 0,
        sort: Number(metaForm.sort) || 0,
        legacyPaths: metaForm.legacyPaths,
      });
      notify("场景基础信息已保存", "success");
      setMetaEditing(false);
      list.reload();
      detail.reload();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setSaving(false);
    }
  }

  async function submitDelete() {
    if (!scenario || busyKey) return;
    if (
      !confirmAction(
        `确定永久删除场景「${scenario.title}」？仅无历史运行记录的场景可删除；已有运行记录请改用下线。`,
      )
    ) {
      return;
    }
    setBusyKey("delete");
    try {
      await applyAdminScenarioAction(scenario.id, { action: "delete" });
      notify("场景已删除", "success");
      setSelectedId(0);
      detail.setData(null);
      setMetaEditing(false);
      setEditing(null);
      list.reload();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setBusyKey("");
    }
  }

  return (
    <div className="grid gap-4 xl:grid-cols-[380px,1fr]">
      <AdminPanel
        title="场景列表"
        description="场景发布会校验引用的技能版本均已发布；「补齐预设场景」可按 14 个预设技能一键生成业务场景。"
        bodyClassName="p-4"
        actions={
          canEdit ? (
            <>
              <AdminButton
                size="sm"
                variant="ghost"
                disabled={Boolean(busyKey)}
                onClick={async () => {
                  if (busyKey) return;
                  setBusyKey("presets");
                  try {
                    const seeded = await seedPresetScenarios();
                    notify(
                      `预设场景已就绪：新增 ${seeded.created} 个，已存在 ${seeded.existed} 个`,
                      "success",
                    );
                    list.reload();
                    const firstCreated = seeded.items.find((item) => item.status === "created");
                    if (firstCreated) setSelectedId(firstCreated.scenarioId);
                  } catch (cause) {
                    notify(errorMessage(cause), "error");
                  } finally {
                    setBusyKey("");
                  }
                }}
              >
                补齐预设场景
              </AdminButton>
              <AdminButton
                size="sm"
                variant="ghost"
                disabled={Boolean(busyKey)}
                onClick={async () => {
                  if (busyKey) return;
                  setBusyKey("seed");
                  try {
                    const seeded = await seedEcomScenario();
                    notify(
                      `已初始化 ${seeded.scenarioSlug}${seeded.comic ? ` 与 ${seeded.comic.scenarioSlug}` : ""}`,
                      "success",
                    );
                    list.reload();
                    setSelectedId(seeded.scenarioId);
                  } catch (cause) {
                    notify(errorMessage(cause), "error");
                  } finally {
                    setBusyKey("");
                  }
                }}
              >
                初始化电商/漫剧示例
              </AdminButton>
              <AdminButton
                size="sm"
                variant="ghost"
                disabled={Boolean(busyKey)}
                onClick={async () => {
                  if (busyKey) return;
                  setBusyKey("recipes");
                  try {
                    const seeded = await seedWorkflowRecipes();
                    notify(`已写入 ${seeded.count} 条画布配方`, "success");
                  } catch (cause) {
                    notify(errorMessage(cause), "error");
                  } finally {
                    setBusyKey("");
                  }
                }}
              >
                初始化画布配方
              </AdminButton>
              <AdminButton
                size="sm"
                onClick={() => {
                  setCreateForm(emptyScenarioForm(true));
                  setCreateOpen(true);
                }}
              >
                新建场景
              </AdminButton>
            </>
          ) : null
        }
      >
        <form
          className="mb-3 flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setSearch(keyword.trim());
          }}
        >
          <input value={keyword} onChange={(e) => setKeyword(e.target.value)} className={`${inputClass} w-[220px] max-w-full`} placeholder="搜索标题或标识" />
          <AdminButton type="submit" variant="ghost" size="sm">搜索</AdminButton>
        </form>
        {list.error ? <p className="mb-2 text-[12px] text-[#d92d20]">{list.error}</p> : null}
        {list.loading ? (
          <p className="py-6 text-center text-[12px] text-[#7b8698]">加载中…</p>
        ) : !items.length ? (
          <AdminEmpty>暂无场景</AdminEmpty>
        ) : (
          <div className="max-h-[560px] overflow-y-auto">
            <table className="w-full text-left text-[13px]">
              <tbody>
                {items.map((item) => (
                  <tr
                    key={item.id}
                    onClick={() => setSelectedId(item.id)}
                    className={`cursor-pointer border-b border-[#f1f4f8] transition hover:bg-[#f8fafc] ${
                      item.id === selectedId ? "bg-[#eff4ff]" : ""
                    }`}
                  >
                    <td className="px-2 py-2.5">
                      <p className="font-medium text-[#101828]">{item.title}</p>
                      <p className="text-[11px] text-[#7b8698]">{item.slug}</p>
                    </td>
                    <td className="px-2 py-2.5 text-right">
                      <div className="flex flex-col items-end gap-1">
                        {statusBadge(item.status)}
                        <span className="text-[11px] text-[#7b8698]">v{item.activeVersion || "-"}</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AdminPanel>

      <AdminPanel
        title={scenario ? scenario.title : "场景详情"}
        description={scenario ? `${scenario.slug} · 分类 ${scenario.category || "-"}` : "从左侧选择一个场景"}
        bodyClassName="p-5"
        actions={
          scenario && canEdit ? (
            <>
              <AdminButton
                size="sm"
                variant="ghost"
                disabled={Boolean(busyKey)}
                onClick={openMetaEditor}
              >
                编辑基础信息
              </AdminButton>
              <AdminButton
                size="sm"
                variant="ghost"
                disabled={Boolean(busyKey)}
                onClick={() =>
                  runAction("new_draft", () => applyAdminScenarioAction(scenario.id, { action: "new_draft" }), "已创建新草稿")
                }
              >
                新建草稿
              </AdminButton>
              {scenario.status === "published" ? (
                <AdminButton
                  size="sm"
                  variant="ghost"
                  disabled={Boolean(busyKey)}
                  onClick={() => {
                    if (!confirmAction(`下线场景「${scenario.title}」？前台目录、旧路径与运行入口将立即隐藏或拦截。`)) return;
                    runAction("offline", () => applyAdminScenarioAction(scenario.id, { action: "offline" }), "已下线");
                  }}
                >
                  下线
                </AdminButton>
              ) : null}
              {scenario.status === "offline" ? (
                <AdminButton
                  size="sm"
                  variant="ghost"
                  disabled={Boolean(busyKey)}
                  onClick={() => {
                    if (!confirmAction(`重新上线场景「${scenario.title}」？将恢复前台展示与运行入口。`)) return;
                    runAction("online", () => applyAdminScenarioAction(scenario.id, { action: "online" }), "已重新上线");
                  }}
                >
                  重新上线
                </AdminButton>
              ) : null}
              <AdminButton
                size="sm"
                variant="danger"
                disabled={Boolean(busyKey)}
                onClick={submitDelete}
              >
                删除场景
              </AdminButton>
            </>
          ) : null
        }
      >
        {!scenario ? (
          <AdminEmpty>请选择左侧场景查看版本</AdminEmpty>
        ) : (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-2 text-[12px] text-[#475467]">
              {statusBadge(scenario.status)}
              <span>当前生效版本：v{scenario.activeVersion || "-"}</span>
            </div>
            <AdminTable minWidth={720}>
              <thead>
                <tr>
                  <Th>版本</Th>
                  <Th>状态</Th>
                  <Th>执行模式</Th>
                  <Th>点数上限</Th>
                  <Th>创建时间</Th>
                  <Th className="text-right">操作</Th>
                </tr>
              </thead>
              <tbody>
                {versions.map((version) => (
                  <tr key={version.id}>
                    <Td>v{version.version}</Td>
                    <Td>{statusBadge(version.status)}</Td>
                    <Td>{executionModeLabel(version.executionMode)}</Td>
                    <Td>{version.maxPoints || "不限"}</Td>
                    <Td>{formatTime(version.createTime)}</Td>
                    <Td>
                      <div className="flex justify-end gap-1">
                        {canEdit && version.status === "draft" ? (
                          <>
                            <AdminButton
                              size="sm"
                              variant="text"
                              onClick={() => {
                                setEditing(version);
                                setEditForm(scenarioFormOf(version));
                              }}
                            >
                              编辑
                            </AdminButton>
                            <AdminButton
                              size="sm"
                              variant="ghost"
                              disabled={Boolean(busyKey)}
                              onClick={() => {
                                if (!confirmAction(`发布 v${version.version}？`)) return;
                                runAction(`publish-${version.id}`, () => applyAdminScenarioAction(scenario.id, { action: "publish", version: version.version }), "已发布");
                              }}
                            >
                              发布
                            </AdminButton>
                          </>
                        ) : null}
                        {canEdit && version.status !== "draft" && version.version !== scenario.activeVersion ? (
                          <AdminButton
                            size="sm"
                            variant="ghost"
                            disabled={Boolean(busyKey)}
                            onClick={() => {
                              if (!confirmAction(`回滚到 v${version.version}？`)) return;
                              runAction(`rollback-${version.id}`, () => applyAdminScenarioAction(scenario.id, { action: "rollback", version: version.version }), "已回滚");
                            }}
                          >
                            回滚
                          </AdminButton>
                        ) : null}
                      </div>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </AdminTable>
          </>
        )}
      </AdminPanel>

      <AdminModal
        open={createOpen}
        title="新建场景"
        description="创建后为 v1 草稿，发布前请确认引用的技能已发布。"
        width="980px"
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setCreateOpen(false)}>取消</AdminButton>
            <AdminButton disabled={saving} onClick={submitCreate}>创建</AdminButton>
          </>
        }
      >
        <ScenarioFormFields
          form={createForm}
          onChange={setCreateForm}
          mode="create"
          skills={skills}
          onOpenSkills={onOpenSkills}
        />
      </AdminModal>

      <AdminModal
        open={metaEditing}
        title="编辑基础信息"
        description={scenario ? `当前 slug：${scenario.slug}（创建后不可修改）` : undefined}
        width="760px"
        onClose={() => setMetaEditing(false)}
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setMetaEditing(false)}>取消</AdminButton>
            <AdminButton disabled={saving} onClick={submitMeta}>保存</AdminButton>
          </>
        }
      >
        <ScenarioMetaFields form={metaForm} onChange={setMetaForm} />
      </AdminModal>

      <AdminModal
        open={Boolean(editing)}
        title={editing ? `编辑草稿 v${editing.version}` : "编辑草稿"}
        width="980px"
        onClose={() => setEditing(null)}
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setEditing(null)}>取消</AdminButton>
            <AdminButton disabled={saving} onClick={submitEdit}>保存</AdminButton>
          </>
        }
      >
        <ScenarioFormFields
          form={editForm}
          onChange={setEditForm}
          mode="edit"
          skills={skills}
          onOpenSkills={onOpenSkills}
        />
      </AdminModal>
    </div>
  );
}

/* ---------------- Dictionary ---------------- */

function newDictionaryForm(): DictionaryForm {
  return { ...EMPTY_DICTIONARY_FORM, fields: [{ key: "", value: "" }] };
}

function DictionariesTab() {
  const notify = useAdminToast();
  const canEdit = useAdminCan("content:edit");
  const [keyword, setKeyword] = useState("");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState<DictionaryForm>(() => newDictionaryForm());
  const [metaEditing, setMetaEditing] = useState(false);
  const [metaForm, setMetaForm] = useState<DictionaryMetaForm>(EMPTY_DICTIONARY_META_FORM);
  const [editing, setEditing] = useState<DictionaryVersionAdminItem | null>(null);
  const [editForm, setEditForm] = useState<DictionaryForm>(() => newDictionaryForm());
  const [saving, setSaving] = useState(false);
  const [busyKey, setBusyKey] = useState("");

  const list = useAdminLoad(() => fetchAdminDictionaries({ keyword: search }), [search]);
  const detail = useAdminLoad(
    () => (selectedId > 0 ? fetchAdminDictionaryDetail(selectedId) : Promise.resolve(null)),
    [selectedId],
  );

  const items: DictionaryAdminItem[] = list.data?.items ?? [];
  const dictionary = detail.data?.dictionary ?? null;
  const versions = detail.data?.versions ?? [];

  async function submitCreate() {
    if (saving) return;
    setSaving(true);
    try {
      const result = await createAdminDictionary({
        namespace: createForm.namespace,
        key: createForm.key,
        label: createForm.label,
        description: createForm.description,
        schemaVersion: createForm.schemaVersion || "1",
        payload: dictionaryPayloadOf(createForm),
      });
      notify("字典已创建", "success");
      setCreateOpen(false);
      setCreateForm(newDictionaryForm());
      list.reload();
      setSelectedId(result.dictionary.id);
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setSaving(false);
    }
  }

  async function runAction(key: string, task: () => Promise<unknown>, message: string) {
    if (busyKey) return;
    setBusyKey(key);
    try {
      await task();
      notify(message, "success");
      list.reload();
      detail.reload();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setBusyKey("");
    }
  }

  async function submitEdit() {
    if (!editing || !dictionary) return;
    if (saving) return;
    setSaving(true);
    try {
      await updateAdminDictionaryDraft(dictionary.id, editing.id, {
        schemaVersion: editForm.schemaVersion || "1",
        payload: dictionaryPayloadOf(editForm),
      });
      notify("草稿已保存", "success");
      setEditing(null);
      detail.reload();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setSaving(false);
    }
  }

  function openMetaEditor() {
    if (!dictionary) return;
    setMetaForm({
      label: dictionary.label,
      description: dictionary.description,
      sort: String(dictionary.sort),
    });
    setMetaEditing(true);
  }

  async function submitMeta() {
    if (!dictionary || saving) return;
    setSaving(true);
    try {
      await updateAdminDictionaryMeta(dictionary.id, {
        label: metaForm.label,
        description: metaForm.description,
        sort: Number(metaForm.sort) || 0,
      });
      notify("字典基础信息已保存", "success");
      setMetaEditing(false);
      list.reload();
      detail.reload();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setSaving(false);
    }
  }

  async function submitDelete() {
    if (!dictionary || busyKey) return;
    const title = dictionary.label || dictionary.key;
    if (
      !confirmAction(
        `确定永久删除字典「${title}」？仅未被技能提示词引用的字典可删除；否则请改用下线。`,
      )
    ) {
      return;
    }
    setBusyKey("delete");
    try {
      await applyAdminDictionaryAction(dictionary.id, { action: "delete" });
      notify("字典已删除", "success");
      setSelectedId(0);
      detail.setData(null);
      setMetaEditing(false);
      setEditing(null);
      list.reload();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setBusyKey("");
    }
  }

  return (
    <div className="grid gap-4 xl:grid-cols-[380px,1fr]">
      <AdminPanel
        title="字典列表"
        description="Run 创建时冻结已发布字典内容，适合存放固定词句和品牌资料。"
        bodyClassName="p-4"
        actions={
          canEdit ? (
            <AdminButton
              size="sm"
              onClick={() => {
                setCreateForm(newDictionaryForm());
                setCreateOpen(true);
              }}
            >
              新建字典
            </AdminButton>
          ) : null
        }
      >
        <form
          className="mb-3 flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setSearch(keyword.trim());
          }}
        >
          <input value={keyword} onChange={(e) => setKeyword(e.target.value)} className={`${inputClass} w-[280px] max-w-full`} placeholder="搜索名称、命名空间或 key" />
          <AdminButton type="submit" variant="ghost" size="sm">搜索</AdminButton>
        </form>
        {list.error ? <p className="mb-2 text-[12px] text-[#d92d20]">{list.error}</p> : null}
        {list.loading ? (
          <p className="py-6 text-center text-[12px] text-[#7b8698]">加载中…</p>
        ) : !items.length ? (
          <AdminEmpty>暂无字典</AdminEmpty>
        ) : (
          <div className="max-h-[560px] overflow-y-auto">
            <table className="w-full text-left text-[13px]">
              <tbody>
                {items.map((item) => (
                  <tr
                    key={item.id}
                    onClick={() => setSelectedId(item.id)}
                    className={`cursor-pointer border-b border-[#f1f4f8] transition hover:bg-[#f8fafc] ${
                      item.id === selectedId ? "bg-[#eff4ff]" : ""
                    }`}
                  >
                    <td className="px-2 py-2.5">
                      <p className="font-medium text-[#101828]">{item.label || item.key}</p>
                      <p className="text-[11px] text-[#7b8698]">{item.namespace}.{item.key}</p>
                    </td>
                    <td className="px-2 py-2.5 text-right">
                      <div className="flex flex-col items-end gap-1">
                        {statusBadge(item.status)}
                        <span className="text-[11px] text-[#7b8698]">v{item.activeVersion || "-"}</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AdminPanel>

      <AdminPanel
        title={dictionary ? dictionary.label || dictionary.key : "字典详情"}
        description={dictionary ? `${dictionary.namespace}.${dictionary.key}` : "从左侧选择一个字典"}
        bodyClassName="p-5"
        actions={
          dictionary && canEdit ? (
            <>
              <AdminButton
                size="sm"
                variant="ghost"
                disabled={Boolean(busyKey)}
                onClick={openMetaEditor}
              >
                编辑基础信息
              </AdminButton>
              <AdminButton
                size="sm"
                variant="ghost"
                disabled={Boolean(busyKey)}
                onClick={() =>
                  runAction("new_draft", () => applyAdminDictionaryAction(dictionary.id, { action: "new_draft" }), "已创建新草稿")
                }
              >
                新建草稿
              </AdminButton>
              {dictionary.status === "published" ? (
                <AdminButton
                  size="sm"
                  variant="ghost"
                  disabled={Boolean(busyKey)}
                  onClick={() => {
                    if (!confirmAction(`下线字典「${dictionary.label || dictionary.key}」？下线后引用该字典的技能将无法冻结字典内容并创建新运行。`)) return;
                    runAction("offline", () => applyAdminDictionaryAction(dictionary.id, { action: "offline" }), "已下线");
                  }}
                >
                  下线
                </AdminButton>
              ) : null}
              {dictionary.status === "offline" ? (
                <AdminButton
                  size="sm"
                  variant="ghost"
                  disabled={Boolean(busyKey)}
                  onClick={() => {
                    if (!confirmAction(`重新上线字典「${dictionary.label || dictionary.key}」？将恢复生效版本 v${dictionary.activeVersion}。`)) return;
                    runAction("online", () => applyAdminDictionaryAction(dictionary.id, { action: "online" }), "已重新上线");
                  }}
                >
                  重新上线
                </AdminButton>
              ) : null}
              <AdminButton
                size="sm"
                variant="danger"
                disabled={Boolean(busyKey)}
                onClick={submitDelete}
              >
                删除字典
              </AdminButton>
            </>
          ) : null
        }
      >
        {!dictionary ? (
          <AdminEmpty>请选择左侧字典查看版本</AdminEmpty>
        ) : (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-2 text-[12px] text-[#475467]">
              {statusBadge(dictionary.status)}
              <span>当前生效版本：v{dictionary.activeVersion || "-"}</span>
            </div>
            <AdminTable minWidth={640}>
              <thead>
                <tr>
                  <Th>版本</Th>
                  <Th>状态</Th>
                  <Th>结构版本</Th>
                  <Th>创建时间</Th>
                  <Th className="text-right">操作</Th>
                </tr>
              </thead>
              <tbody>
                {versions.map((version) => (
                  <tr key={version.id}>
                    <Td>v{version.version}</Td>
                    <Td>{statusBadge(version.status)}</Td>
                    <Td>{version.schemaVersion}</Td>
                    <Td>{formatTime(version.createTime)}</Td>
                    <Td>
                      <div className="flex justify-end gap-1">
                        {canEdit && version.status === "draft" ? (
                          <>
                            <AdminButton
                              size="sm"
                              variant="text"
                              onClick={() => {
                                setEditing(version);
                                setEditForm(dictionaryDraftForm(version));
                              }}
                            >
                              编辑
                            </AdminButton>
                            <AdminButton
                              size="sm"
                              variant="ghost"
                              disabled={Boolean(busyKey)}
                              onClick={() => {
                                if (!confirmAction(`发布 v${version.version}？`)) return;
                                runAction(`publish-${version.id}`, () => applyAdminDictionaryAction(dictionary.id, { action: "publish", version: version.version }), "已发布");
                              }}
                            >
                              发布
                            </AdminButton>
                          </>
                        ) : null}
                        {canEdit && version.status !== "draft" && version.version !== dictionary.activeVersion ? (
                          <AdminButton
                            size="sm"
                            variant="ghost"
                            disabled={Boolean(busyKey)}
                            onClick={() => {
                              if (!confirmAction(`回滚到 v${version.version}？`)) return;
                              runAction(`rollback-${version.id}`, () => applyAdminDictionaryAction(dictionary.id, { action: "rollback", version: version.version }), "已回滚");
                            }}
                          >
                            回滚
                          </AdminButton>
                        ) : null}
                      </div>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </AdminTable>
          </>
        )}
      </AdminPanel>

      <AdminModal
        open={createOpen}
        title="新建字典"
        description="创建后为 v1 草稿；发布后在技能提示词里引用即可使用。"
        width="780px"
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setCreateOpen(false)}>取消</AdminButton>
            <AdminButton disabled={saving} onClick={submitCreate}>创建</AdminButton>
          </>
        }
      >
        <DictionaryFormFields form={createForm} onChange={setCreateForm} mode="create" />
      </AdminModal>

      <AdminModal
        open={metaEditing}
        title="编辑基础信息"
        description={
          dictionary
            ? `当前命名空间与字典标识：${dictionary.namespace}.${dictionary.key}（创建后不可修改）`
            : undefined
        }
        width="720px"
        onClose={() => setMetaEditing(false)}
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setMetaEditing(false)}>取消</AdminButton>
            <AdminButton disabled={saving} onClick={submitMeta}>保存</AdminButton>
          </>
        }
      >
        <DictionaryMetaFields form={metaForm} onChange={setMetaForm} />
      </AdminModal>

      <AdminModal
        open={Boolean(editing)}
        title={editing ? `编辑字典草稿 v${editing.version}` : "编辑字典草稿"}
        width="780px"
        onClose={() => setEditing(null)}
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setEditing(null)}>取消</AdminButton>
            <AdminButton disabled={saving} onClick={submitEdit}>保存</AdminButton>
          </>
        }
      >
        <DictionaryFormFields form={editForm} onChange={setEditForm} mode="edit" />
      </AdminModal>
    </div>
  );
}

/* ---------------- Section ---------------- */

function SkillPlatformGuide({
  tab,
  onSwitchTab,
}: {
  tab: TabKey;
  onSwitchTab: (tab: TabKey) => void;
}) {
  const [open, setOpen] = useState(true);
  const steps: {
    tab: TabKey;
    step: string;
    title: string;
    desc: string;
    optional?: boolean;
  }[] = [
    {
      tab: "dictionaries",
      step: "1",
      title: "数据字典",
      optional: true,
      desc: "集中存放固定词句 / 品牌资料（如品牌名、固定语气）。只有想在提示词里引用 {{dict.命名空间[字典标识].字段}} 时才需要建。",
    },
    {
      tab: "skills",
      step: "2",
      title: "技能",
      desc: "一个技能 = 一次模型调用。选好调用能力、写好提示词、声明输入字段，保存后点「发布」。",
    },
    {
      tab: "scenarios",
      step: "3",
      title: "业务场景",
      desc: "把 1 个或多个已发布技能串成流程，为每个输入选择「用户在前台填写 / 上游步骤结果 / 固定文本」，发布后前台「场景方案」就会出现入口。",
    },
  ];
  return (
    <section className="rounded-xl border border-[#dbe6ff] bg-[#f5f8ff] px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[13px] font-semibold text-[#1d2939]">怎么搭建一套能用的场景？</p>
          <p className="mt-0.5 text-[12px] leading-5 text-[#475467]">
            按下面 3 步即可；最快的方法：去「业务场景」页点「初始化电商示例」，照着已有配置改一遍就懂了。
          </p>
        </div>
        <AdminButton size="sm" variant="text" onClick={() => setOpen((prev) => !prev)}>
          {open ? "收起说明" : "展开说明"}
        </AdminButton>
      </div>
      {open ? (
        <div className="mt-3 grid gap-2 lg:grid-cols-3">
          {steps.map((item) => (
            <div
              key={item.tab}
              className="flex flex-col gap-1.5 rounded-lg border border-[#dbe6ff] bg-white p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-[12.5px] font-semibold text-[#101828]">
                  <span className="mr-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#2563eb] text-[11px] font-semibold text-white">
                    {item.step}
                  </span>
                  {item.title}
                  {item.optional ? (
                    <span className="ml-1.5 text-[11px] font-normal text-[#7b8698]">（可选）</span>
                  ) : null}
                </p>
                <button
                  type="button"
                  onClick={() => onSwitchTab(item.tab)}
                  className={`rounded-full px-2 py-0.5 text-[11.5px] transition ${
                    tab === item.tab
                      ? "bg-[#eff4ff] text-[#2563eb]"
                      : "text-[#2563eb] hover:bg-[#eff4ff]"
                  }`}
                >
                  {tab === item.tab ? "当前页面" : "去这里"}
                </button>
              </div>
              <p className="text-[12px] leading-5 text-[#475467]">{item.desc}</p>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

export function SkillPlatformSection() {
  const [tab, setTab] = useState<TabKey>("skills");
  const optionsLoad = useAdminLoad(() => fetchSkillPlatformOptions(), []);
  const options: SkillPlatformOptions | null = optionsLoad.data ?? null;
  return (
    <div className="space-y-4">
      <SkillPlatformGuide tab={tab} onSwitchTab={setTab} />
      <AdminTabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === "skills" ? <SkillsTab options={options} /> : null}
      {tab === "scenarios" ? <ScenariosTab onOpenSkills={() => setTab("skills")} /> : null}
      {tab === "dictionaries" ? <DictionariesTab /> : null}
    </div>
  );
}
