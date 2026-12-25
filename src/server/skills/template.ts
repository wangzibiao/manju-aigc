import type { DictionaryRef, DictionarySnapshot } from "@/server/dictionaries/store";
import { PlatformError } from "@/server/platform-error";

const TOKEN_PATTERN =
  /\{\{\s*(?:dict\.([a-z0-9_.-]+)\[([a-z0-9_.-]+)\](?:\.([a-zA-Z0-9_.-]+))?|([a-zA-Z_][a-zA-Z0-9_]*))\s*\}\}/g;

const DICT_REF_PATTERN = /\{\{\s*dict\.([a-z0-9_.-]+)\[([a-z0-9_.-]+)\]/g;

function stringify(value: unknown, label: string): string {
  if (value === undefined) {
    throw new PlatformError("INVALID_INPUT", `模板变量 ${label} 没有值`);
  }
  if (value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function resolveDictionary(
  dictionaries: DictionarySnapshot | undefined,
  namespace: string,
  key: string,
  path: string | undefined,
  label: string,
): unknown {
  const entry = dictionaries?.[namespace]?.[key];
  if (!entry) {
    throw new PlatformError("INVALID_INPUT", `模板引用的字典 ${namespace}[${key}] 不在本次快照中`);
  }

  let value: unknown = entry.payload;
  if (path) {
    for (const segment of path.split(".")) {
      if (value === null || typeof value !== "object" || Array.isArray(value)) {
        throw new PlatformError("INVALID_INPUT", `字典变量 ${label} 路径无效`);
      }
      value = (value as Record<string, unknown>)[segment];
    }
  }
  return value;
}

export type TemplateContext = {
  inputs: Record<string, unknown>;
  dictionaries?: DictionarySnapshot;
  declaredInputs?: Set<string>;
};

/** 只支持 {{input}} 与 {{dict.namespace[key].field}}；插入值不会被二次解析。 */
export function renderTemplate(template: string, context: TemplateContext): string {
  if (!template) return "";

  const rendered = template.replace(
    TOKEN_PATTERN,
    (_match, namespace?: string, key?: string, path?: string, variable?: string) => {
      if (namespace && key) {
        const label = `dict.${namespace}[${key}]${path ? `.${path}` : ""}`;
        return stringify(
          resolveDictionary(context.dictionaries, namespace, key, path, label),
          label,
        );
      }

      const name = variable ?? "";
      if (context.declaredInputs && !context.declaredInputs.has(name)) {
        throw new PlatformError("INVALID_INPUT", `模板变量 ${name} 未在输入 Schema 中声明`);
      }
      if (!Object.prototype.hasOwnProperty.call(context.inputs, name)) {
        throw new PlatformError("INVALID_INPUT", `缺少模板变量 ${name}`);
      }
      return stringify(context.inputs[name], name);
    },
  );

  const leftover = rendered.match(/\{\{[^}]+\}\}/);
  if (leftover) {
    throw new PlatformError("INVALID_INPUT", `不支持的模板语法 ${leftover[0]}`);
  }
  return rendered;
}

export function collectDictionaryRefs(templates: string[]): DictionaryRef[] {
  const seen = new Set<string>();
  const refs: DictionaryRef[] = [];
  for (const template of templates) {
    DICT_REF_PATTERN.lastIndex = 0;
    for (const match of template.matchAll(DICT_REF_PATTERN)) {
      const namespace = match[1];
      const key = match[2];
      if (!namespace || !key) continue;
      const id = `${namespace}\u0000${key}`;
      if (seen.has(id)) continue;
      seen.add(id);
      refs.push({ namespace, key });
    }
  }
  return refs;
}
