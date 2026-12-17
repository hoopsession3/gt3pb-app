// TODO(gateway-ops review, 2026-12-17 — MEDIUM, scope): this client calls Anthropic directly from ~32 routes (the public
// concierge among them), outside AI_SPEND_PAUSED and outside the 0483 spend ledger; it is metered after the fact in
// ai_usage (0190) only. The approved $5 evaluation covers the AI gateway path alone; this is a separate, existing budget.
// To do (its own reviewed change): route these calls through lib/aiGateway's chatJson with a reservation, or put them
// behind the same kill switch and a ledger cap. Tracked in the ops note (ai-gateway-ops.md, "Out of scope").
// Server-only Anthropic client. Calls the Messages API (optionally with tool use).
// ANTHROPIC_API_KEY is a server secret set on the host — NEVER import this into client code.
// The browser never talks to Anthropic directly; it calls our API routes, which call this.

import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { limitsFit } from "@/lib/rateLimit";
import { SEARCH_CENTS, costCents } from "@/lib/aiPricing";

export const MODELS = {
  sonnet: "claude-sonnet-4-6",            // internal agents (recap, readiness) — quality/cost balance
  haiku: "claude-haiku-4-5-20251001",     // high-volume / public concierge
} as const;

/* eslint-disable @typescript-eslint/no-explicit-any */
export type ToolDef = { name: string; description: string; input_schema: Record<string, unknown> };
export type ClaudeMsg = { role: "user" | "assistant"; content: any };

export interface ClaudeResult {
  text: string;
  toolUses: { name: string; input: any }[];
  stop_reason: string | null;
  content: any[]; // raw content blocks — needed to resume a server-tool pause_turn
  // token usage (cost visibility / logging). cache_* split out so the meter can show what caching saved.
  usage?: { input_tokens: number; output_tokens: number; cache_write_tokens: number; cache_read_tokens: number; searches: number; fetches: number };
}

// Fire-and-forget cost log — one row per call into ai_usage (0190). Best-effort: never blocks or throws,
// so metering can't break an agent. Cost is priced HERE (at log time) from lib/aiPricing.
function logUsage(agent: string, model: string, u: { input_tokens: number; output_tokens: number; cache_write_tokens: number; cache_read_tokens: number; searches: number; fetches: number }): void {
  if (!supabaseAdmin) return;
  try {
    void supabaseAdmin.from("ai_usage").insert({
      agent, model,
      input_tokens: u.input_tokens, output_tokens: u.output_tokens,
      cache_write_tokens: u.cache_write_tokens, cache_read_tokens: u.cache_read_tokens,
      // IMS6 A2 (0462): web searches are billed per search ($10 per 1,000), fetches only as tokens — both counted.
      searches: u.searches, fetches: u.fetches,
      cost_cents: costCents(model, u) + u.searches * SEARCH_CENTS,
    }).then(({ error }) => { if (error) console.warn(`ai usage: not metered — ${error.message}`); }, () => {}); // never surfaces to the crew; said in the server's log (R12b)
  } catch { /* best-effort */ }
}

// Transient API failures (rate limit, overloaded, 5xx, network blips) shouldn't surface to the
// crew mid-shift. Retry these with exponential backoff before giving up.
const RETRYABLE = new Set([429, 500, 502, 503, 529]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function anthropicEnabled() {
  return !!process.env.ANTHROPIC_API_KEY;
}

export async function callClaude(opts: {
  model: string;
  system?: string;
  messages: ClaudeMsg[];
  tools?: ToolDef[];
  tool_choice?: { type: "auto" | "any" | "tool"; name?: string };
  maxTokens?: number;
  temperature?: number;
  label?: string; // which copilot this call belongs to — attributes the cost in ai_usage (0190)
  /** How many tries (default 3). A caller holding a spend limit sends 1 and reserves each try itself (lib/researchBudget). */
  attempts?: number;
  /** Mark the system prompt as a cache breakpoint (default true). */
  cache?: boolean;
}): Promise<ClaudeResult> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("ANTHROPIC_API_KEY not set");
  // Central AI throttle (F3) — every copilot funnels through here, so ONE guard covers all ~27 AI
  // routes instead of 27 per-route hacks. A per-copilot cap plus a global ceiling on the durable
  // Postgres limiter (rate_limit_hit, 0154), so a leaked/shared staff token or a runaway client can't
  // burn the AI budget. Fails OPEN if the limiter is unreachable — a limiter blip mustn't take AI down.
  // The copilot's own cap is asked before the ceiling (lib/rateLimit, R10): one copilot past its forty never spends the
  // three hundred every copilot shares.
  if (supabaseAdmin) {
    let overCap = false;
    try {
      overCap = !(await limitsFit(supabaseAdmin, [
        { bucket: `ai:${opts.label ?? "misc"}`, windowMs: 60_000, max: 40 },
        { bucket: "ai:all", windowMs: 60_000, max: 300 },
      ]));
    } catch { overCap = false; }
    if (overCap) throw new Error("AI is busy — too many requests this minute. Try again in a moment.");
  }
  // PROMPT CACHING — the system prompt carries the big, identical-across-calls prefix (static
  // knowledge + owner corrections + recipe facts). Marking it as an ephemeral cache breakpoint tells
  // the API to reuse it: the whole tools+system prefix bills at ~10% on a cache hit instead of full
  // input rate. For grounded agents that's the single biggest cost cut. Short prompts under the min
  // cacheable size are simply not cached (no error), so this is always safe to send.
  const systemBlocks = opts.system
    ? [opts.cache === false ? { type: "text", text: opts.system } : { type: "text", text: opts.system, cache_control: { type: "ephemeral" } }]
    : undefined;
  const body = JSON.stringify({
    model: opts.model,
    max_tokens: opts.maxTokens ?? 1024,
    temperature: opts.temperature ?? 0.2,
    system: systemBlocks,
    messages: opts.messages,
    tools: opts.tools,
    tool_choice: opts.tool_choice,
  });

  // Budget the whole call UNDER the route's maxDuration (60s) so callClaude always returns a clean
  // error itself — if instead a single attempt ran to 60s, the platform would kill the function first
  // (504/HTML), and the browser would throw the cryptic "string did not match the expected pattern".
  const TOTAL_BUDGET = 52_000;   // total wall-clock ceiling for all attempts (under maxDuration 60)
  const ATTEMPT_MS = 45_000;     // per-attempt timeout — heavy grounded calls (eventprep) need the room
  const started = Date.now();
  let lastErr: unknown = null;
  const tries = Math.max(1, Math.min(3, opts.attempts ?? 3));
  for (let attempt = 0; attempt < tries; attempt++) {
    const elapsed = Date.now() - started;
    if (elapsed > TOTAL_BUDGET - 2000) break; // no budget for another attempt
    if (attempt > 0) await sleep(Math.min(400 * attempt, 1000));
    const ctrl = new AbortController();
    const perAttempt = Math.min(ATTEMPT_MS, TOTAL_BUDGET - (Date.now() - started));
    const timer = setTimeout(() => ctrl.abort(), perAttempt);
    try {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body, signal: ctrl.signal,
      });
      if (!res.ok) {
        const detail = (await res.text()).slice(0, 500);
        // retry only fast, transient HTTP errors — and only if there's budget for another attempt
        if (RETRYABLE.has(res.status) && attempt < tries - 1 && Date.now() - started < TOTAL_BUDGET - ATTEMPT_MS) { lastErr = new Error(`Anthropic ${res.status}: ${detail}`); continue; }
        throw new Error(`Anthropic ${res.status}: ${detail}`);
      }
      const data = await res.json();
      const blocks: any[] = data.content ?? [];
      const u = data.usage ?? {};
      const usage = {
        input_tokens: u.input_tokens ?? 0,
        output_tokens: u.output_tokens ?? 0,
        cache_write_tokens: u.cache_creation_input_tokens ?? 0,
        cache_read_tokens: u.cache_read_input_tokens ?? 0,
        searches: u.server_tool_use?.web_search_requests ?? 0,
        fetches: u.server_tool_use?.web_fetch_requests ?? 0,
      };
      console.log(`[claude] ${opts.model} ${Date.now() - started}ms in=${usage.input_tokens} out=${usage.output_tokens} cache(w=${usage.cache_write_tokens} r=${usage.cache_read_tokens}) stop=${data.stop_reason ?? "?"}${attempt ? ` retries=${attempt}` : ""}`);
      logUsage(opts.label ?? "unknown", opts.model, usage);
      return {
        text: blocks.filter((b) => b.type === "text").map((b) => b.text).join(""),
        toolUses: blocks.filter((b) => b.type === "tool_use").map((b) => ({ name: b.name, input: b.input })),
        stop_reason: data.stop_reason ?? null,
        content: blocks,
        usage,
      };
    } catch (e: any) {
      lastErr = e;
      // A timeout (abort) means the API is slow — retrying would blow the function budget, so give up
      // with a clean error the route can return as JSON. Only quick NETWORK blips get a retry.
      if (e?.name === "AbortError") throw new Error("Anthropic request timed out");
      const isNet = !(typeof e?.message === "string" && e.message.startsWith("Anthropic "));
      if (isNet && attempt < tries - 1 && Date.now() - started < TOTAL_BUDGET - ATTEMPT_MS) continue;
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Anthropic request failed");
}
