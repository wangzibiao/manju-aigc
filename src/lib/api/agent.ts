import { localRequest } from "./client";
import type {
  RunSummary,
  ScenarioCatalogField,
  ScenarioRunInputs,
} from "./scenarios";

export type AgentPlanCandidate = {
  slug: string;
  title: string;
  subtitle: string;
  category: string;
  maxPoints: number;
  confidence: number;
  inputFields: ScenarioCatalogField[];
};

export type AgentPlan = {
  intent: string;
  scenarioSlug: string;
  confidence: number;
  inputs: Record<string, string>;
  missingInputs: string[];
  missingLabels: string[];
  estimatedPoints: number;
  requiresConfirmation: boolean;
  notes: string[];
  candidates: AgentPlanCandidate[];
};

export function planAgentScenario(message: string) {
  return localRequest<{
    plan: AgentPlan | null;
    items: AgentPlanCandidate[];
    hint: string;
  }>("/api/front/agent/plan", { method: "POST", body: { message } });
}

export function confirmAgentRun(input: {
  scenarioSlug: string;
  inputs: ScenarioRunInputs;
  idempotencyKey: string;
}) {
  return localRequest<RunSummary>("/api/front/agent/runs", {
    method: "POST",
    body: { ...input, confirm: true },
  });
}
