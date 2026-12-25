import {
  getCatalogScenario,
  listCatalogScenarios,
  type CatalogField,
  type CatalogScenario,
} from "@/server/scenarios/catalog";

export type AgentCatalogCandidate = {
  slug: string;
  title: string;
  subtitle: string;
  category: string;
  navGroup: string;
  maxPoints: number;
  inputFields: CatalogField[];
  score: number;
  confidence: number;
};

export type RecallInput = {
  query: string;
  limit?: number;
  /** 预留：当前目录只下发无会员门槛场景。 */
  memberLevel?: number;
};

const MIN_CANDIDATES = 3;
const MAX_CANDIDATES = 5;
const STOP_TOKENS = new Set(["帮我", "一个", "一套", "一下", "怎么", "可以", "生成", "制作"]);

function normalize(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function bigrams(text: string): string[] {
  const value = normalize(text);
  if (value.length < 2) return value ? [value] : [];
  const result: string[] = [];
  for (let index = 0; index < value.length - 1; index += 1) {
    result.push(value.slice(index, index + 2));
  }
  return result;
}

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[\s,，。.;；/、|:：!！?？()（）[\]{}"'“”‘’]+/)
    .map((item) => item.trim())
    .filter((item) => item.length >= 2 && !STOP_TOKENS.has(item));
}

function scoreScenario(scenario: CatalogScenario, query: string): number {
  const queryBigrams = new Set(bigrams(query));
  const labels = scenario.inputFields.map((field) => field.label).join(" ");
  const titleBigrams = new Set(bigrams(`${scenario.title} ${scenario.title}`));
  const subtitleBigrams = new Set(bigrams(scenario.subtitle));
  const taxonomyBigrams = new Set(
    bigrams(`${scenario.category} ${scenario.navGroup} ${labels}`),
  );

  let score = 0;
  queryBigrams.forEach((gram) => {
    if (titleBigrams.has(gram)) score += 6;
    else if (subtitleBigrams.has(gram)) score += 3;
    else if (taxonomyBigrams.has(gram)) score += 2;
  });

  const haystack = `${scenario.title} ${scenario.subtitle} ${scenario.category} ${scenario.navGroup} ${labels}`.toLowerCase();
  tokens(query).forEach((token) => {
    if (haystack.includes(token)) score += 5;
  });
  return score;
}

function confidenceOf(score: number, maxScore: number): number {
  if (maxScore <= 0) return 0.45;
  const ratio = Math.max(0, Math.min(1, score / maxScore));
  return Math.round((0.45 + ratio * 0.5) * 100) / 100;
}

function clampLimit(value: number | undefined): number {
  const limit = Math.round(Number(value ?? MAX_CANDIDATES));
  if (!Number.isFinite(limit)) return MAX_CANDIDATES;
  return Math.min(MAX_CANDIDATES, Math.max(1, limit));
}

/**
 * 只下发摘要级目录（标题、分类、输入字段名），不加载完整 Prompt。
 * 目录本身已过滤未发布、有会员门槛和未发布版本的场景。
 */
export async function recallScenarios(input: RecallInput): Promise<AgentCatalogCandidate[]> {
  const query = input.query.trim();
  const all = await listCatalogScenarios();
  if (!all.length) return [];
  const limit = clampLimit(input.limit);

  const scored = all.map((scenario) => ({ scenario, score: scoreScenario(scenario, query) }));
  const maxScore = scored.reduce((max, item) => Math.max(max, item.score), 0);

  const matched = query ? scored.filter((item) => item.score > 0) : scored;
  const pool = matched.length ? matched : scored;
  pool.sort((a, b) => b.score - a.score);
  const picked = pool.slice(0, Math.max(limit, Math.min(MIN_CANDIDATES, pool.length)));

  return picked.map((item) => ({
    slug: item.scenario.slug,
    title: item.scenario.title,
    subtitle: item.scenario.subtitle,
    category: item.scenario.category,
    navGroup: item.scenario.navGroup,
    maxPoints: item.scenario.maxPoints,
    inputFields: item.scenario.inputFields,
    score: item.score,
    confidence: confidenceOf(item.score, maxScore),
  }));
}

export async function loadScenarioCandidate(slug: string): Promise<CatalogScenario | null> {
  return getCatalogScenario(slug);
}
