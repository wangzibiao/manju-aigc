import { PlatformError } from "@/server/platform-error";

type JsonObject = Record<string, unknown>;

function asObject(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

function fail(path: string, message: string): never {
  throw new PlatformError("INVALID_INPUT", `${path}${message}`);
}

function typeMatches(value: unknown, type: string): boolean {
  switch (type) {
    case "object":
      return value !== null && typeof value === "object" && !Array.isArray(value);
    case "array":
      return Array.isArray(value);
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
    default:
      return true;
  }
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function checkSchema(schema: JsonObject, value: unknown, path: string): void {
  if (!Object.keys(schema).length) return;

  const types = Array.isArray(schema.type)
    ? schema.type.filter((item): item is string => typeof item === "string")
    : typeof schema.type === "string"
      ? [schema.type]
      : [];
  if (types.length && !types.some((type) => typeMatches(value, type))) {
    fail(path, `类型必须是 ${types.join(" / ")}`);
  }

  if (Array.isArray(schema.enum) && !schema.enum.some((item) => sameValue(item, value))) {
    fail(path, "不在允许的枚举值中");
  }

  if (Array.isArray(schema.anyOf) && schema.anyOf.length) {
    const passed = schema.anyOf.some((item) => {
      try {
        checkSchema(asObject(item), value, path);
        return true;
      } catch {
        return false;
      }
    });
    if (!passed) fail(path, "不满足任一允许的结构");
  }

  const type = types[0];
  if (type === "object" || (!type && (schema.properties || schema.required))) {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      fail(path, "必须是对象");
    }
    const record = value as Record<string, unknown>;
    const properties = asObject(schema.properties);
    const required = Array.isArray(schema.required)
      ? schema.required.filter((item): item is string => typeof item === "string")
      : [];
    for (const key of required) {
      if (!(key in record)) fail(path, `缺少必填字段 ${key}`);
    }
    for (const [key, child] of Object.entries(properties)) {
      if (key in record) checkSchema(asObject(child), record[key], `${path}.${key}`);
    }
    if (schema.additionalProperties === false) {
      const allowed = new Set(Object.keys(properties));
      for (const key of Object.keys(record)) {
        if (!allowed.has(key)) fail(path, `包含未声明字段 ${key}`);
      }
    }
  }

  if (type === "array" && Array.isArray(value)) {
    if (typeof schema.minItems === "number" && value.length < schema.minItems) {
      fail(path, `至少需要 ${schema.minItems} 项`);
    }
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) {
      fail(path, `最多允许 ${schema.maxItems} 项`);
    }
    if (schema.items) {
      value.forEach((item, index) => checkSchema(asObject(schema.items), item, `${path}[${index}]`));
    }
  }

  if (typeof value === "string") {
    if (typeof schema.minLength === "number" && value.length < schema.minLength) {
      fail(path, `长度不能少于 ${schema.minLength}`);
    }
    if (typeof schema.maxLength === "number" && value.length > schema.maxLength) {
      fail(path, `长度不能超过 ${schema.maxLength}`);
    }
    if (typeof schema.pattern === "string") {
      let pattern: RegExp;
      try {
        pattern = new RegExp(schema.pattern);
      } catch {
        fail(path, "的校验规则无效");
      }
      if (!pattern.test(value)) fail(path, "格式不符合要求");
    }
  }

  if (typeof value === "number") {
    if (typeof schema.minimum === "number" && value < schema.minimum) {
      fail(path, `不能小于 ${schema.minimum}`);
    }
    if (typeof schema.maximum === "number" && value > schema.maximum) {
      fail(path, `不能大于 ${schema.maximum}`);
    }
  }
}

export function validateJsonSchema(schema: unknown, value: unknown, path = "输入"): void {
  checkSchema(asObject(schema), value, path);
}
