import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import * as z from "zod/v4";
import { PipelineError, type UsageRecord, type UsageStep } from "./types";

let client: Anthropic | null = null;
const getClient = () => (client ??= new Anthropic());

type Effort = "low" | "medium" | "high";

/**
 * One Claude call, laid out for prompt caching (see "Keeping the cost per
 * case low" in histo-ai-prompts.md):
 *   system block 1: the step's fixed prompt   (cached)
 *   system block 2: the lab's context          (cached)
 *   system block 3: style examples (optional, cached)
 *   user message:   this recording             (not cached)
 *
 * Returns the parsed JSON and one usage record. On failure throws a
 * PipelineError that still carries the usage, so the cost is recorded.
 * Never logs or returns any of the text sent or received in an error.
 */
export async function callClaude<S extends z.ZodType>(opts: {
  step: Exclude<UsageStep, "transcription">;
  model: string;
  effort: Effort;
  fixedPrompt: string;
  labContext: string;
  userMessage: string;
  /** Style examples (system block 3, cached on its own): the same specimen type reuses the cache. */
  examples?: string;
  schema: S;
}): Promise<{ data: z.infer<S>; usage: UsageRecord }> {
  let response;
  try {
    response = await getClient().messages.parse({
      model: opts.model,
      max_tokens: 16000,
      system: [
        { type: "text", text: opts.fixedPrompt, cache_control: { type: "ephemeral" } },
        { type: "text", text: opts.labContext, cache_control: { type: "ephemeral" } },
        ...(opts.examples?.trim()
          ? [{ type: "text" as const, text: opts.examples, cache_control: { type: "ephemeral" as const } }]
          : []),
      ],
      messages: [{ role: "user", content: opts.userMessage }],
      output_config: { effort: opts.effort, format: zodOutputFormat(opts.schema) },
    });
  } catch (err) {
    // Typed SDK errors carry a status; their messages don't contain our text.
    const status = err instanceof Anthropic.APIError ? err.status : undefined;
    const kind = err instanceof Error ? err.name : "Error";
    throw new PipelineError(`${opts.step}: Claude request failed (${kind}${status ? ` ${status}` : ""})`);
  }

  const u = response.usage;
  const usage: UsageRecord = {
    step: opts.step,
    model: response.model,
    input_tokens: u.input_tokens ?? 0,
    output_tokens: u.output_tokens ?? 0,
    cache_read_tokens: u.cache_read_input_tokens ?? 0,
    cache_write_tokens: u.cache_creation_input_tokens ?? 0,
    audio_seconds: null,
  };

  if (response.stop_reason === "refusal") {
    throw new PipelineError(`${opts.step}: the model declined this request`, [usage]);
  }
  if (response.stop_reason === "max_tokens") {
    throw new PipelineError(`${opts.step}: the reply was cut off (max_tokens)`, [usage]);
  }
  if (!response.parsed_output) {
    throw new PipelineError(`${opts.step}: the reply was not valid JSON`, [usage]);
  }
  return { data: response.parsed_output as z.infer<S>, usage };
}
