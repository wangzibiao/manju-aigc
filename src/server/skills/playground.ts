import { recordAudit } from "@/server/audit";
import { PlatformError } from "@/server/platform-error";
import { asyncBindingOf, callSkillModel, parseOutput, resolveAsyncBinding } from "@/server/runs/execute";
import { collectDictionaryRefs, renderTemplate } from "@/server/skills/template";
import { getSkill, listSkillVersions, type SkillVersionRow } from "@/server/skills/versioning";
import { validateJsonSchema } from "@/server/skills/validate";
import { snapshotDictionaries } from "@/server/dictionaries/store";

export type SkillPlaygroundMode = "executed" | "preview";

export type SkillPlaygroundResult = {
  skill: { id: number; slug: string; name: string };
  version: { id: number; version: number; status: string; executorType: string };
  mode: SkillPlaygroundMode;
  note: string;
  inputs: Record<string, unknown>;
  systemPrompt: string;
  userPrompt: string;
  output: unknown;
  async?: {
    type: "image" | "video";
    prompt: string;
    options: Record<string, unknown>;
    referenceUrls: string[];
  };
  durationMs: number;
};

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function declaredInputsOf(version: SkillVersionRow): Set<string> {
  return new Set(Object.keys(asObject(asObject(version.inputSchema).properties)));
}

function playbackNote(version: SkillVersionRow): string {
  if (version.executorType === "builtin_processor") {
    return version.systemPrompt || version.userPromptTemplate
      ? "内置处理器依赖运行上下文，沙箱仅展示渲染后的提示词，不执行处理器"
      : "内置处理器依赖运行上下文，沙箱仅校验输入，不执行处理器";
  }
  return "该技能绑定异步生成能力，沙箱只渲染提示词与参数，不发起生成任务、不扣点数";
}

/**
 * Playground 沙箱：按与 Run 相同的 Prompt 渲染、字典快照与输出解析执行一次 Skill。
 * 不创建 Run/Step，不写点数流水，不影响任何真实用户余额。
 */
export async function runSkillPlayground(input: {
  skillId: unknown;
  version?: unknown;
  inputs?: unknown;
  adminId: string;
}): Promise<SkillPlaygroundResult> {
  const skillId = Number(input.skillId);
  if (!Number.isInteger(skillId) || skillId <= 0) {
    throw new PlatformError("INVALID_INPUT", "Skill ID 错误");
  }
  const found = await getSkill(skillId);
  if (!found) throw new PlatformError("SKILL_NOT_FOUND", "Skill 不存在", 404);
  const skill = found;

  const versions = await listSkillVersions(skill.id);
  if (!versions.length) throw new PlatformError("VERSION_NOT_FOUND", "Skill 没有可试跑的版本", 404);

  let version: SkillVersionRow | undefined;
  if (input.version !== undefined && input.version !== null && input.version !== "") {
    const versionNumber = Number(input.version);
    if (!Number.isInteger(versionNumber) || versionNumber <= 0) {
      throw new PlatformError("INVALID_INPUT", "版本号错误");
    }
    version = versions.find((row) => row.version === versionNumber);
    if (!version) throw new PlatformError("VERSION_NOT_FOUND", "Skill 版本不存在", 404);
  } else {
    version =
      versions.find((row) => row.version === skill.activeVersion) ??
      versions[0];
  }
  if (!version) throw new PlatformError("VERSION_NOT_FOUND", "Skill 版本不存在", 404);
  const selected = version;

  const inputs = asObject(input.inputs);
  validateJsonSchema(selected.inputSchema, inputs, "inputs");

  const startedAt = Date.now();
  const dictionaries = await snapshotDictionaries(
    collectDictionaryRefs([selected.systemPrompt, selected.userPromptTemplate]),
  );
  const context = {
    inputs,
    dictionaries,
    declaredInputs: declaredInputsOf(selected),
  };
  const systemPrompt = renderTemplate(selected.systemPrompt, context);
  const userPrompt = renderTemplate(selected.userPromptTemplate, context);
  const isBuiltinProcessor = selected.executorType === "builtin_processor";
  if (!systemPrompt && !userPrompt && !isBuiltinProcessor) {
    throw new PlatformError("INVALID_INPUT", "Skill 没有可执行的 Prompt 模板");
  }

  const base = {
    skill: { id: skill.id, slug: skill.slug, name: skill.name },
    version: {
      id: selected.id,
      version: selected.version,
      status: selected.status,
      executorType: selected.executorType,
    },
    inputs,
    systemPrompt,
    userPrompt,
  };

  const recordsPlayback = isBuiltinProcessor || Boolean(asyncBindingOf(selected));

  async function finish(result: Omit<SkillPlaygroundResult, "durationMs">) {
    const durationMs = Date.now() - startedAt;
    await recordAudit({
      adminId: input.adminId,
      action: "skill.playground",
      targetType: "skill",
      targetId: String(skill.id),
      after: { version: selected.version, mode: result.mode, durationMs },
    });
    return { ...result, durationMs };
  }

  if (recordsPlayback) {
    const binding = asyncBindingOf(selected);
    if (!binding) {
      return finish({
        ...base,
        mode: "preview",
        note: playbackNote(selected),
        output: null,
      });
    }
    const resolved = resolveAsyncBinding(binding, context);
    return finish({
      ...base,
      mode: "preview",
      note: playbackNote(selected),
      output: null,
      async: {
        type: resolved.type,
        prompt: userPrompt || systemPrompt,
        options: resolved.options,
        referenceUrls: resolved.referenceUrls,
      },
    });
  }

  const raw = await callSkillModel({ systemPrompt, userPrompt, version: selected });
  const output = parseOutput(raw, selected.outputSchema);
  return finish({
    ...base,
    mode: "executed",
    note: "沙箱试跑完成：未创建 Run，未写点数流水，未扣真实用户点数",
    output,
  });
}
