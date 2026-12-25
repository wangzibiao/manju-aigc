export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.AI_TASK_WORKER === "0") return;

  const { startAiTaskWorker } = await import("@/server/tasks/worker");
  startAiTaskWorker();
  const { startRunWorker } = await import("@/server/runs/resume");
  startRunWorker();
}
