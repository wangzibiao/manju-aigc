import { PlatformError } from "@/server/platform-error";

type JsonObject = Record<string, unknown>;

const INPUT_PREFIX = "$input.";
const STEPS_PREFIX = "$steps.";

function readPath(root: unknown, parts: string[]): unknown {
  let current: unknown = root;
  for (const part of parts) {
    if (current === null || current === undefined) return undefined;
    if (Array.isArray(current)) {
      const index = Number(part);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) return undefined;
      current = current[index];
      continue;
    }
    if (typeof current !== "object") return undefined;
    const record = current as JsonObject;
    if (!Object.prototype.hasOwnProperty.call(record, part)) return undefined;
    current = record[part];
  }
  return current;
}

function splitPath(path: string): string[] {
  return path
    .split(".")
    .map((part) => part.trim())
    .filter(Boolean);
}

export type StepInputContext = {
  inputs: JsonObject;
  /** 已完成步骤的输出，按 stepKey 索引。 */
  steps: Record<string, unknown>;
};

/**
 * 解析步骤输入映射中的受控引用：
 * - `$input.a.b` 读取 Run 输入；
 * - `$steps.vision.text` 读取已完成步骤输出。
 * 其他字符串原样保留；引用缺失直接报错，不做空值兜底。
 */
export function resolveStepInputs(mapping: unknown, context: StepInputContext): JsonObject {
  if (mapping === undefined || mapping === null) return {};
  if (typeof mapping !== "object" || Array.isArray(mapping)) {
    throw new PlatformError("INVALID_INPUT", "步骤输入必须是 JSON 对象");
  }

  const resolve = (value: unknown, path: string): unknown => {
    if (Array.isArray(value)) {
      return value.map((item, index) => resolve(item, `${path}[${index}]`));
    }
    if (value && typeof value === "object") {
      const record = value as JsonObject;
      const output: JsonObject = {};
      for (const [key, item] of Object.entries(record)) {
        output[key] = resolve(item, path ? `${path}.${key}` : key);
      }
      return output;
    }
    if (typeof value !== "string") return value;

    if (value.startsWith(INPUT_PREFIX)) {
      const parts = splitPath(value.slice(INPUT_PREFIX.length));
      const resolved = readPath(context.inputs, parts);
      if (resolved === undefined) {
        throw new PlatformError("INVALID_INPUT", `步骤输入缺少 ${value}`);
      }
      return resolved;
    }
    if (value.startsWith(STEPS_PREFIX)) {
      const parts = splitPath(value.slice(STEPS_PREFIX.length));
      const [stepKey, ...rest] = parts;
      if (!stepKey || !Object.prototype.hasOwnProperty.call(context.steps, stepKey)) {
        throw new PlatformError("INVALID_INPUT", `步骤输入引用了未完成的步骤 ${value}`);
      }
      const resolved = readPath(context.steps[stepKey], rest);
      if (resolved === undefined) {
        throw new PlatformError("INVALID_INPUT", `步骤输入缺少 ${value}`);
      }
      return resolved;
    }
    return value;
  };

  return resolve(mapping, "") as JsonObject;
}
