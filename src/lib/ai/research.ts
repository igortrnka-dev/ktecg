import type Anthropic from "@anthropic-ai/sdk";
import type * as z from "zod/v4";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { anthropic, FALLBACK, MODEL, textOf } from "./client";
import { AiStepError } from "./errors";
import { recordSkillError } from "./skill-status";

type Skills = Anthropic.Beta.BetaSkillParams[];
const CODE_EXECUTION_BETA = "code-execution-2025-08-25";

/**
 * Request fields that load Agent Skills: the skills go into the code-execution container, which
 * Claude uses to read them. `containerId` continues the same container after a `pause_turn`.
 */
function skillFields(skills: Skills | undefined, containerId?: string | null) {
  if (!skills?.length) return { betas: FALLBACK.betas, tools: [] as Anthropic.Beta.BetaToolUnion[] };
  return {
    betas: [...FALLBACK.betas, CODE_EXECUTION_BETA],
    container: { ...(containerId ? { id: containerId } : {}), skills },
    tools: [{ type: "code_execution_20260521", name: "code_execution" }] as Anthropic.Beta.BetaToolUnion[],
  };
}

/** A request the API rejected because of the skills (deleted skill, bad id): retried once without them. */
function skillsRejected(err: unknown, skills: Skills | undefined): boolean {
  if (!skills?.length || !(err instanceof Error)) return false;
  const status = (err as { status?: number }).status;
  return status === 400 || status === 404 || status === 422;
}

export type Usage = { input_tokens: number; output_tokens: number; web_searches: number };

function addUsage(total: Usage, u: Anthropic.Beta.BetaUsage) {
  total.input_tokens += u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
  total.output_tokens += u.output_tokens;
  total.web_searches += u.server_tool_use?.web_search_requests ?? 0;
}

/**
 * Runs a web-research turn with Claude's server-side web search and returns the written findings
 * (with source URLs). Resumes `pause_turn` stops so long searches finish.
 */
export async function webResearch(opts: {
  system: string;
  prompt: string;
  maxSearches: number;
  usage: Usage;
  /** Called as each web search starts, with its query, so the caller can show progress. */
  onSearch?: (query: string) => void;
  /** Agent Skills to load (see skills.ts); empty or missing = none. */
  skills?: Skills;
}): Promise<string> {
  try {
    return await webResearchOnce(opts);
  } catch (err) {
    if (!skillsRejected(err, opts.skills)) throw err;
    await recordSkillError(err);
    return webResearchOnce({ ...opts, skills: undefined });
  }
}

async function webResearchOnce(opts: {
  system: string;
  prompt: string;
  maxSearches: number;
  usage: Usage;
  onSearch?: (query: string) => void;
  skills?: Skills;
}): Promise<string> {
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: opts.prompt }];

  let containerId: string | null = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    const { tools: skillTools, ...skillRest } = skillFields(opts.skills, containerId);
    const stream = anthropic().beta.messages.stream({
      model: MODEL,
      max_tokens: 64000,
      ...FALLBACK,
      ...skillRest,
      output_config: { effort: "high" },
      system: opts.system,
      // With skills the code-execution tool is declared for them, so web search runs without its own
      // built-in code filtering (the 20260209 version) to keep a single execution environment.
      tools: [
        opts.skills?.length
          ? { type: "web_search_20250305", name: "web_search", max_uses: opts.maxSearches }
          : { type: "web_search_20260209", name: "web_search", max_uses: opts.maxSearches },
        ...skillTools,
      ],
      messages,
    });
    if (opts.onSearch) {
      const onSearch = opts.onSearch;
      stream.on("contentBlock", (block) => {
        if (block.type === "server_tool_use" && block.name === "web_search") {
          const query = (block.input as { query?: unknown } | null)?.query;
          onSearch(typeof query === "string" ? query : "");
        }
      });
    }
    const message = await stream.finalMessage();
    containerId = message.container?.id ?? containerId;
    addUsage(opts.usage, message.usage);

    if (message.stop_reason === "refusal") throw new AiStepError("Claude tento prieskum odmietol.");
    if (message.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: message.content });
      continue;
    }
    // Earlier paused turns may hold part of the written findings.
    const earlier = messages
      .filter((m) => m.role === "assistant")
      .map((m) => textOf(m.content as Anthropic.Beta.BetaContentBlock[]))
      .join("\n");
    return `${earlier}\n${textOf(message.content)}`.trim();
  }
  throw new AiStepError("Prieskum na webe sa nedokončil.");
}

/**
 * Turns free text into data matching a Zod schema using structured outputs. Streamed, because a
 * batch of up to 30 leads plus thinking needs a large max_tokens.
 */
export async function extract<T extends z.ZodType>(opts: {
  system: string;
  prompt: string;
  schema: T;
  usage: Usage;
  /** Agent Skills to load (see skills.ts); empty or missing = none. */
  skills?: Skills;
}): Promise<z.infer<T>> {
  try {
    return await extractOnce(opts);
  } catch (err) {
    if (!skillsRejected(err, opts.skills)) throw err;
    await recordSkillError(err);
    return extractOnce({ ...opts, skills: undefined });
  }
}

async function extractOnce<T extends z.ZodType>(opts: {
  system: string;
  prompt: string;
  schema: T;
  usage: Usage;
  skills?: Skills;
}): Promise<z.infer<T>> {
  // Sent without the helper's parse() so the stream does not throw on a cut-off answer
  // before the stop reason can be checked; the answer is parsed below instead.
  const { parse, ...format } = betaZodOutputFormat(opts.schema);
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: opts.prompt }];
  let containerId: string | null = null;
  let message: Anthropic.Beta.BetaMessage | null = null;
  // Without skills this is one request; with skills Claude first reads them in the container,
  // which can pause the turn, so paused turns are resumed in the same container.
  for (let attempt = 0; attempt < 6; attempt++) {
    const { tools, ...skillRest } = skillFields(opts.skills, containerId);
    const stream = anthropic().beta.messages.stream({
      model: MODEL,
      max_tokens: 64000,
      ...FALLBACK,
      ...skillRest,
      ...(tools.length ? { tools } : {}),
      output_config: { effort: "medium", format },
      system: opts.system,
      messages,
    });
    message = await stream.finalMessage();
    addUsage(opts.usage, message.usage);
    containerId = message.container?.id ?? containerId;
    if (message.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: message.content });
  }
  if (!message) throw new AiStepError("Claude nevrátil odpoveď.");
  if (message.stop_reason === "pause_turn") throw new AiStepError("Claude nedokončil odpoveď (príliš veľa krokov so skills).");
  if (message.stop_reason === "refusal") throw new AiStepError("Claude túto požiadavku odmietol.");
  if (message.stop_reason === "max_tokens") throw new AiStepError("Odpoveď Claude bola príliš dlhá a nie je úplná.");
  // The answer is the text after the last tool step (skills are read with tools first). After a
  // mid-stream fallback the answer continues in a second text block, so join them.
  const lastTool = message.content.findLastIndex((b) => b.type !== "text" && b.type !== "thinking" && b.type !== "redacted_thinking");
  const text = message.content
    .slice(lastTool + 1)
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  if (!text) throw new AiStepError(`Claude nevrátil odpoveď (${message.stop_reason}).`);
  return parse(text) as z.infer<T>;
}
