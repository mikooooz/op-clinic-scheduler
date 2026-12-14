import { SolveResult } from "../types";
import { SolveInput } from "./milp";
import type { SolverWorkerRequest, SolverWorkerResponse } from "./solver.worker";

let workerInstance: Worker | null = null;
let reqCounter = 0;

function getWorker(): Worker {
  if (!workerInstance) {
    workerInstance = new Worker(new URL("./solver.worker.ts", import.meta.url), {
      type: "module",
    });
  }
  return workerInstance;
}

export function terminateSolverWorker(): void {
  if (workerInstance) {
    workerInstance.terminate();
    workerInstance = null;
  }
}

export function solveScheduleInWorker(input: SolveInput): Promise<SolveResult> {
  return new Promise((resolve) => {
    const worker = getWorker();
    const id = `solve-${++reqCounter}`;

    const onMessage = (event: MessageEvent<SolverWorkerResponse>) => {
      if (event.data.id !== id) return;
      cleanup();
      resolve(event.data.result);
    };

    const onError = (err: ErrorEvent) => {
      cleanup();
      resolve({
        status: "Error",
        solveTimeMs: 0,
        message: err.message || "Solver Web Worker error",
      });
    };

    const cleanup = () => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
    };

    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);

    const request: SolverWorkerRequest = { id, payload: input };
    worker.postMessage(request);
  });
}
