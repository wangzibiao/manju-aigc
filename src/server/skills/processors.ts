import { optionalScene, transcribeAudio } from "@/server/ai";
import { PlatformError } from "@/server/platform-error";

type JsonObject = Record<string, unknown>;

export type BuiltinProcessorContext = {
  inputs: JsonObject;
  userId: number;
  runId: number;
  stepKey: string;
  stepId: number;
};

export type BuiltinProcessor = (context: BuiltinProcessorContext) => Promise<unknown>;

/** ASR 未启用时返回空转写，由调用方沿用占位逻辑，与旧实现一致。 */
const PROCESSORS: Record<string, BuiltinProcessor> = {
  audio_transcribe: async ({ inputs, userId, runId, stepKey, stepId }) => {
    const sourceUrl = String(inputs.sourceUrl ?? "").trim();
    if (!/^https?:\/\//i.test(sourceUrl)) return { transcript: "" };
    const transcript = await optionalScene(
      "asr_transcribe",
      (config) => transcribeAudio(config, sourceUrl),
      { userId, runId, stepKey, stepId, capability: "asr.transcribe" },
    );
    return { transcript: (transcript ?? "").trim() };
  },
};

export const BUILTIN_PROCESSOR_OPTIONS: { key: string; label: string; description: string }[] = [
  {
    key: "audio_transcribe",
    label: "音频转写（语音识别）",
    description: "输入字段 sourceUrl 传音频地址，输出 transcript 文本",
  },
];

export function getBuiltinProcessor(key: string): BuiltinProcessor | null {
  const processor = PROCESSORS[key.trim()];
  if (!processor) return null;
  return processor;
}

export function requireBuiltinProcessor(key: string): BuiltinProcessor {
  const processor = getBuiltinProcessor(key);
  if (!processor) {
    throw new PlatformError("EXECUTION_FAILED", `未注册的内置处理器 ${key || "(空)"}`);
  }
  return processor;
}
