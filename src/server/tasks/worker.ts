import { randomUUID } from "node:crypto";
import { hostname } from "node:os";

import { claimDueTasks, processDueTask } from "./index";

const globalForWorker = globalThis as unknown as { __aiTaskWorkerStarted?: boolean };

const IDLE_MS = 2_000;
const BATCH_SIZE = 20;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function loop(workerId: string): Promise<void> {
  for (;;) {
    try {
      const tasks = await claimDueTasks(workerId, BATCH_SIZE);
      if (!tasks.length) {
        await sleep(IDLE_MS);
        continue;
      }
      await Promise.all(
        tasks.map((task) =>
          processDueTask(task, { leaseOwner: task.leaseOwner }).catch((cause) => {
            console.error(`[ai-worker] task ${task.id} failed:`, cause);
          }),
        ),
      );
    } catch (cause) {
      console.error("[ai-worker] loop error:", cause);
      await sleep(IDLE_MS);
    }
  }
}

/** 每个服务进程只启动一次；多实例之间靠任务表租约互斥。 */
export function startAiTaskWorker(): void {
  if (globalForWorker.__aiTaskWorkerStarted) return;
  globalForWorker.__aiTaskWorkerStarted = true;
  const workerId = `${hostname()}-${process.pid}-${randomUUID().slice(0, 8)}`;
  void loop(workerId);
}
