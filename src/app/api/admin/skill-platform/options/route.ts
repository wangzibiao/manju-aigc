import { eq } from "drizzle-orm";

import { db } from "@/server/db";
import { apiConfigs, apiMethods } from "@/server/db/schema";
import { requirePermission } from "@/server/rbac";
import { BUILTIN_PROCESSOR_OPTIONS } from "@/server/skills/processors";

export const dynamic = "force-dynamic";

type SceneMeta = { label: string; description: string };

const KNOWN_SCENES: Record<string, SceneMeta> = {
  copy_generate: {
    label: "文案生成（文本大模型）",
    description: "调用文本模型写标题、卖点、脚本等",
  },
  vision_analyze: {
    label: "图片理解（视觉大模型）",
    description: "让视觉模型看图并给出分析结果",
  },
  image_generate: {
    label: "图片生成",
    description: "调用图片模型异步生成图片",
  },
  video_generate: {
    label: "视频生成",
    description: "调用视频模型异步生成视频",
  },
  video_generate_jimeng: {
    label: "即梦视频生成",
    description: "调用即梦视频模型异步生成视频",
  },
  asr_transcribe: {
    label: "语音转写（音频转文字）",
    description: "语音识别，把音频转成文字",
  },
  link_parse: {
    label: "链接解析",
    description: "抓取并解析商品/内容链接",
  },
};

type ConfigInfo = { id: number; name: string; provider: string; model: string };

function ok<T>(data: T): Response {
  return Response.json({ code: 0, message: "ok", data });
}

function fail(error: unknown, fallback: string): Response {
  const status = (error as { status?: number }).status ?? 500;
  return Response.json(
    { code: status, message: error instanceof Error ? error.message : fallback },
    { status },
  );
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "content:view");
  if (session instanceof Response) return session;

  try {
    const configRows = await db
      .select({
        id: apiConfigs.id,
        name: apiConfigs.name,
        provider: apiConfigs.provider,
        model: apiConfigs.model,
        config: apiConfigs.config,
      })
      .from(apiConfigs)
      .where(eq(apiConfigs.status, 1));

    const byScene = new Map<string, ConfigInfo[]>();
    for (const row of configRows) {
      const raw = row.config && typeof row.config === "object" ? (row.config as Record<string, unknown>) : {};
      const scene = String(raw.scene ?? "").trim();
      if (!scene) continue;
      const list = byScene.get(scene) ?? [];
      list.push({ id: row.id, name: row.name, provider: row.provider, model: row.model });
      byScene.set(scene, list);
    }

    const scenes = Object.entries(KNOWN_SCENES).map(([scene, meta]) => ({
      scene,
      label: meta.label,
      description: meta.description,
      configured: byScene.has(scene),
      configs: byScene.get(scene) ?? [],
    }));
    for (const [scene, configs] of byScene.entries()) {
      if (KNOWN_SCENES[scene]) continue;
      scenes.push({
        scene,
        label: scene,
        description: "",
        configured: true,
        configs,
      });
    }

    const toolRows = await db
      .select({
        tool: apiMethods.key,
        toolLabel: apiMethods.name,
        points: apiMethods.point,
        mode: apiMethods.billingMode,
        unit: apiMethods.unit,
      })
      .from(apiMethods)
      .where(eq(apiMethods.status, 1));
    const billingTools = toolRows
      .filter((row) => row.tool.trim())
      .map((row) => ({
        tool: row.tool.trim(),
        label: row.toolLabel?.trim() || row.tool.trim(),
        models: [] as string[],
        memberLevels: ["all"],
        points: Math.max(0, row.points),
        billingMode: row.mode,
        unit: row.unit,
      }));

    return ok({
      scenes,
      billingTools,
      builtinProcessors: BUILTIN_PROCESSOR_OPTIONS,
    });
  } catch (error) {
    return fail(error, "读取技能平台可选项失败");
  }
}
