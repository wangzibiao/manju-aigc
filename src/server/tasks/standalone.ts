import { startRunWorker } from "@/server/runs/resume";

import { startAiTaskWorker } from "./worker";

startAiTaskWorker();
startRunWorker();

console.log(`[worker] standalone started pid=${process.pid}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    console.log(`[worker] received ${signal}, exiting`);
    process.exit(0);
  });
}
