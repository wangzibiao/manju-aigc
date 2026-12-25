export type PlatformErrorCode =
  | "INVALID_INPUT"
  | "SLUG_CONFLICT"
  | "VERSION_NOT_FOUND"
  | "VERSION_IMMUTABLE"
  | "VERSION_STATE_INVALID"
  | "DICTIONARY_NOT_FOUND"
  | "DICTIONARY_NOT_PUBLISHED"
  | "SKILL_NOT_FOUND"
  | "SKILL_NOT_PUBLISHED"
  | "SKILL_IN_USE"
  | "SCENARIO_IN_USE"
  | "DICTIONARY_IN_USE"
  | "RUN_NOT_FOUND"
  | "RUN_BUSY"
  | "STEP_NOT_FOUND"
  | "RECHARGE_CONFIRM_REQUIRED"
  | "IDEMPOTENCY_CONFLICT"
  | "INSUFFICIENT_POINTS"
  | "BILLING_NOT_CONFIGURED"
  | "PROVIDER_NOT_CONFIGURED"
  | "AI_BUDGET_EXCEEDED"
  | "EXECUTION_FAILED";

export class PlatformError extends Error {
  readonly code: PlatformErrorCode;
  readonly status: number;

  constructor(code: PlatformErrorCode, message: string, status = 400) {
    super(message);
    this.name = "PlatformError";
    this.code = code;
    this.status = status;
  }
}
