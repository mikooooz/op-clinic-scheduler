import highsLoader from "highs";
import highsWasmUrl from "highs/runtime?url";
import { HighsInstance, SolveInput, solveWithHighs } from "./milp";
import { SolveResult } from "../types";

export interface SolverWorkerRequest {
  id: string;
  payload: SolveInput;
}

export interface SolverWorkerResponse {
  id: string;
  result: SolveResult;
}

let highsPromise: Promise<HighsInstance> | null = null;

function getHighs(): Promise<HighsInstance> {
  if (!highsPromise) {
    highsPromise = (highsLoader as unknown as (opts?: { locateFile?: (file: string) => string }) => Promise<HighsInstance>)({
      locateFile: (file: string) => {
        if (file.endsWith(".wasm")) return highsWasmUrl;
        return file;
      },
    });
  }
  return highsPromise;
}

self.onmessage = async (event: MessageEvent<SolverWorkerRequest>) => {
  const { id, payload } = event.data;
  try {
    const highs = await getHighs();
    const result = solveWithHighs(highs, payload);
    const response: SolverWorkerResponse = { id, result };
    self.postMessage(response);
  } catch (err) {
    const response: SolverWorkerResponse = {
      id,
      result: {
        status: "Error",
        solveTimeMs: 0,
        message: err instanceof Error ? err.message : String(err),
      },
    };
    self.postMessage(response);
  }
};
