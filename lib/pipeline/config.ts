import { PipelineError } from "./types";

/** AI_MODEL runs the Splitter and Cleaner; AI_MODEL_CHECKER the Checker (falls back to AI_MODEL). */
export function aiModels(): { main: string; checker: string } {
  const main = process.env.AI_MODEL?.trim();
  if (!main) throw new PipelineError("AI_MODEL is not set", [], 500);
  return { main, checker: process.env.AI_MODEL_CHECKER?.trim() || main };
}

export function sttProvider(): "deepgram" | "assemblyai" {
  const p = process.env.STT_PROVIDER?.trim().toLowerCase();
  if (p === "deepgram" || p === "assemblyai") return p;
  throw new PipelineError('STT_PROVIDER must be "deepgram" or "assemblyai"', [], 500);
}

export function requireEnv(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new PipelineError(`${name} is not set`, [], 500);
  return v;
}
