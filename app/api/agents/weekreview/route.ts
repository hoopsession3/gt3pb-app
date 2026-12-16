import { NextResponse } from "next/server";
import { adminFromRequest, callerClient, tenantFromRequest, userFromRequest } from "@/lib/apiAuth";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isFoundingTenant } from "@/lib/tenantScope";
import { moneyRound } from "@/lib/money";
import { addDays, etToday } from "@/lib/dates";
import { daysBetween } from "@/lib/dayWords";
import { salesReport } from "@/lib/salesReport";
import { dayStartIso, isQuietGoal, rhythmWeek } from "@/lib/rhythm";
import { route } from "@/lib/apiRoute";

export const runtime = "nodejs";
export const maxDuration = 60;

/* eslint-disable @typescript-eslint/no-explicit-any */
// WEEKLY OPERATING REVIEW (2026-08-02 exec-rhythm P1) — the missing review step of the
// plan → execute → REVIEW → adjust loop, assembled on demand. DETERMINISTIC on purpose: every
// number and list below is read straight from the tables (the 0208 digest's revenue formula,
// the Command Board's task/incident reads, the goal tracker, the decision ledger) — no model in
// the loop, so the review can never hallucinate a number and never fails on a missing API key.
//
// The review lands as a MEETING NOTE (source 'review') — the continuation-ready record from
// 0262 — so the retro is captured with "＋ Add to this note" addenda, discussion happens on the
// note's own thread, and follow-ups ride ✦ Suggest onto the ONE task spine. One review per week
// (dedupe on source+met_on window): a second tap opens the existing one.

// THE BUSINESS DAY, NOT UTC'S (2026-10-12). `day` was `d.toISOString().slice(0, 10)`: from 8pm Eastern in summer
// (7pm in winter) today was tomorrow, so a review assembled that evening was dated tomorrow, its week started a day
// late, and its "Nd to" counted from the wrong day. Every day here is the Eastern business day (lib/dates.etToday),
// and the week is lib/rhythm's — the seven business days ending today, cut at Eastern midnight — the week the
// strategy session, the transcript and the card on Plan count too.
const nice = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

// THE WEEK'S REVENUE, AS MONEY COUNTS IT (R39 — the fresh audit's API11-07). This summed four tables itself, one read
// each (PostgREST stops at 1,000 rows), a failed read as $0, and without the walk-ups, the shop, the reserves or a
// refund. The review's week is lib/rhythm's — the seven business days ending today — which is report_sales(7) (0420) to
// the day, and the week before is the fourteen less the seven (as Home reads it). Asked as the owner or admin running the
// review (lib/salesReport): its own is_admin() and its own business decide. Unread, it says so, never $0.

async function post(req: Request) {
  // AN OWNER'S OR ADMIN'S TO WRITE (R32 — the audit's API11-03): the database keeps the week's revenue (the digest's, API F5) to owners and admins (RLS:
  // is_admin()); this door asked only "on the crew?" and wrote with the server's key past every policy. Asked as the
  // database asks it now — the screen offers it to owners and admins only.
  if (!(await adminFromRequest(req))) return NextResponse.json({ ok: false, error: "Only an owner or admin can run the week's review." }, { status: 403 });
  // R-002: the service role bypasses RLS, so every read below has to name its own tenant. Without
  // this the route reads the whole table — harmless while one tenant exists, a cross-tenant read the
  // day a second one does, which is precisely what 0305's guard is holding the door shut against.
  const tenant = await tenantFromRequest(req);
  if (!tenant) return NextResponse.json({ ok: false, error: "no tenant on this session" }, { status: 401 });
  if (!supabaseAdmin) return NextResponse.json({ ok: false }, { status: 503 });
  const caller = await userFromRequest(req);

  const today = etToday();
  const wk = rhythmWeek(today);
  // THE TASK COUNTS NAME THE BUSINESS (2026-10-12). They were read from all_tasks — a view (0210, 0237) with no
  // tenant_id column over event_tasks and todos, so under the service role every business's tasks were counted.
  // They are read from the two tables it unions, each by the caller's tenant, and summed; and an event task is due
  // on its Eastern day (the view cast due_at to a UTC date).
  const todayAt = dayStartIso(today), dueByAt = dayStartIso(addDays(wk.ahead7, 1));
  const taskCount = async (...reads: PromiseLike<{ count: number | null }>[]) => (await Promise.all(reads)).reduce((s, r) => s + (r.count ?? 0), 0);

  // One review per week — a second tap opens the standing one instead of forking the record.
  const { data: existing } = await supabaseAdmin.from("meeting_notes").select("id, title").eq("tenant_id", tenant)
    .eq("source", "review").gte("met_on", wk.from).limit(1).maybeSingle();
  if (existing) return NextResponse.json({ ok: true, note_id: existing.id, title: existing.title, existing: true });

  const [revThis, revPrior, goalsQ, initsQ, milesQ, eventsQ, incOpenQ, incFixedQ, decQ, overdue, dueNext, doneCt, portQ, actsQ] = await Promise.all([
    salesReport(callerClient(req), 7),
    salesReport(callerClient(req), 14),
    supabaseAdmin.from("goals").select("title, unit, target_value, current_value, updated_at, checkin_status").eq("tenant_id", tenant).eq("status", "active"),
    supabaseAdmin.from("initiatives").select("id, title, emoji, target_date").eq("tenant_id", tenant).neq("status", "done"),
    supabaseAdmin.from("initiative_milestones").select("initiative_id, title, due_on, done, done_at").eq("tenant_id", tenant),
    supabaseAdmin.from("events").select("title, day").eq("tenant_id", tenant).is("archived_at", null).gte("day", wk.from).lte("day", wk.ahead14),
    supabaseAdmin.from("incident_log").select("problem, severity").eq("tenant_id", tenant).eq("resolved", false),
    supabaseAdmin.from("incident_log").select("id", { count: "exact", head: true }).eq("tenant_id", tenant).eq("resolved", true).gte("created_at", wk.fromAt),
    supabaseAdmin.from("strategy_decisions").select("key, decision").eq("tenant_id", tenant).gte("created_at", wk.fromAt),
    taskCount(   // overdue right now
      supabaseAdmin.from("event_tasks").select("id", { count: "exact", head: true }).eq("tenant_id", tenant).eq("done", false).lt("due_at", todayAt),
      supabaseAdmin.from("todos").select("id", { count: "exact", head: true }).eq("tenant_id", tenant).eq("done", false).lt("due_on", today)),
    taskCount(   // due today and the seven days after
      supabaseAdmin.from("event_tasks").select("id", { count: "exact", head: true }).eq("tenant_id", tenant).eq("done", false).gte("due_at", todayAt).lt("due_at", dueByAt),
      supabaseAdmin.from("todos").select("id", { count: "exact", head: true }).eq("tenant_id", tenant).eq("done", false).gte("due_on", today).lte("due_on", wk.ahead7)),
    taskCount(   // finished this week
      supabaseAdmin.from("event_tasks").select("id", { count: "exact", head: true }).eq("tenant_id", tenant).eq("done", true).gte("done_at", wk.fromAt),
      supabaseAdmin.from("todos").select("id", { count: "exact", head: true }).eq("tenant_id", tenant).eq("done", true).gte("done_at", wk.fromAt)),
    // os_workstreams has no tenant_id column (0264): the portfolio registry is the founding business's (0480), so it is
    // read only for the founding business's review — another business's review has no portfolio section until it is
    // re-keyed per business. scoped-by: isFoundingTenant(tenant)
    isFoundingTenant(tenant)
      ? supabaseAdmin.from("os_workstreams").select("name, owner, status, health, next_action, blocker, last_audited").order("sort")
      : Promise.resolve({ data: [] as any[], error: null }),
    // Activation ledger (0268) — soft: absent table (pre-migration) degrades to no section.
    supabaseAdmin.from("account_activities").select("opportunity_id, on_date, cost_cents, revenue_cents").eq("tenant_id", tenant),
  ]);

  const goals = (goalsQ.data ?? []) as any[];
  // Quiet is lib/rhythm's one rule — the agenda, the card and a goal's own card say it the same way (2026-10-12).
  const moved = goals.filter((g) => g.updated_at && !isQuietGoal(g.updated_at, today));
  const quiet = goals.filter((g) => isQuietGoal(g.updated_at, today) && g.checkin_status !== "at_risk");
  const atRisk = goals.filter((g) => g.checkin_status === "at_risk");
  const inits = (initsQ.data ?? []) as any[];
  const miles = (milesQ.data ?? []) as any[];
  const ran = ((eventsQ.data ?? []) as any[]).filter((e) => e.day < today);
  const coming = ((eventsQ.data ?? []) as any[]).filter((e) => e.day >= today);
  const blockers = ((incOpenQ.data ?? []) as any[]).filter((i) => i.severity === "blocker");
  const decisions = (decQ.data ?? []) as any[];

  const thisCents = revThis?.revenueCents ?? null;
  const priorCents = revThis && revPrior ? revPrior.revenueCents - revThis.revenueCents : null;
  const delta = thisCents !== null && priorCents !== null && priorCents > 0 ? Math.round(((thisCents - priorCents) / priorCents) * 100) : null;
  const gLine = (g: any) => `**${g.title}** — ${Number(g.current_value).toLocaleString()} / ${Number(g.target_value).toLocaleString()}${g.unit ? ` ${g.unit}` : ""}`;
  const initLine = (i: any) => {
    const mine = miles.filter((m) => m.initiative_id === i.id);
    const hit = mine.filter((m) => m.done && m.done_at && m.done_at >= wk.fromAt).map((m) => m.title);
    const next = mine.filter((m) => !m.done).sort((a, b) => (a.due_on ?? "9999").localeCompare(b.due_on ?? "9999"))[0];
    const dl = i.target_date ? ` · ${daysBetween(today, i.target_date)}d to ${nice(i.target_date)}` : "";
    return `${i.emoji ? `${i.emoji} ` : ""}**${i.title}**${dl}${hit.length ? ` · hit this week: ${hit.join(", ")}` : ""}${next ? ` · next: ${next.title}${next.due_on ? ` (${nice(next.due_on)})` : ""}` : ""}`;
  };

  // The Monday audit writes the agenda (0264): the portfolio table + sub-8 streams named with
  // their blockers. Absent registry (pre-0264 environments) degrades to no section.
  const port = ((portQ?.data ?? []) as any[]);
  const portActive = port.filter((w) => w.status !== "parked");
  const portMean = portActive.length ? (portActive.reduce((s: number, w: any) => s + w.health, 0) / portActive.length) : null;
  const sub8 = portActive.filter((w) => w.health < 8);
  const wsLine = (w: any) => `- **${w.health}** · ${w.name} (${w.owner})${w.status === "blocked" ? " · BLOCKED" : ""} — ${w.next_action ?? "no next action"}${w.blocker ? ` · ⚠ ${w.blocker}` : ""}`;

  // Activation economics (0268 · Playbook §05): capital deployed vs the ~$6.0K Phase-1 plan, and
  // this week's spend. GP-recovered narrates at the §05 conservative margin; the per-account rail
  // on the pipeline card carries the precise live figure.
  const acts = ((actsQ?.data ?? []) as any[]);
  const spendAll = acts.reduce((s, a) => s + (a.cost_cents ?? 0), 0);
  const spendWk = acts.filter((a) => a.on_date >= wk.from).reduce((s, a) => s + (a.cost_cents ?? 0), 0);
  const actRevAll = acts.reduce((s, a) => s + (a.revenue_cents ?? 0), 0);
  const actLine = spendAll > 0
    ? `- **Activation capital:** ${moneyRound(spendAll)} deployed of the ~$6.0K Phase-1 plan${spendWk > 0 ? ` (${moneyRound(spendWk)} this week)` : ""} · activation revenue ${moneyRound(actRevAll)} — per-account payback lives on the pipeline cards`
    : acts.length > 0 ? `- **Activation capital:** activities logged, no spend recorded yet — add cost to touches so uplift math can run` : ``;

  const focus: string[] = [];
  for (const w of sub8.slice(0, 2)) focus.push(`**${w.name}** (${w.health}/10): ${w.blocker ?? w.next_action ?? "name the next action"}`);
  for (const g of atRisk.slice(0, 2)) focus.push(`Get **${g.title}** back on track — it's flagged at risk.`);
  if (blockers.length) focus.push(`Clear the blocker: ${blockers[0].problem}`);
  if (overdue > 0) focus.push(`Work the overdue list down — ${overdue} task${overdue === 1 ? "" : "s"} past due.`);
  if (!focus.length && quiet.length) focus.push(`Move **${quiet[0].title}** — it's been quiet a week.`);
  if (!focus.length) focus.push("Nothing is on fire. Spend the week on the biggest initiative.");

  const md = [
    `## The week that was`,
    thisCents === null ? `- **Revenue (7d):** couldn't be read just now — open Money for it.`
      : `- **Revenue (7d):** ${moneyRound(thisCents)}${delta !== null && priorCents !== null ? ` — ${delta >= 0 ? "up" : "down"} ${Math.abs(delta)}% vs the week before (${moneyRound(priorCents)})` : priorCents === 0 && thisCents === 0 ? " — pre-revenue week" : ""}`,
    `- **Tasks:** ${doneCt} finished · ${overdue} overdue right now`,
    ran.length ? `- **Events run:** ${ran.map((e) => `${e.title} (${nice(e.day)})`).join(" · ")}` : `- **Events run:** none this week`,
    `- **Incidents:** ${blockers.length ? blockers.map((b) => b.problem).join(" · ") : "no open blockers"}${(incFixedQ.count ?? 0) > 0 ? ` · ${incFixedQ.count} resolved this week` : ""}`,
    decisions.length ? `- **Decisions logged:** ${decisions.map((d) => `${d.key} — ${d.decision}`).join(" · ")}` : `- **Decisions logged:** none — if calls were made this week, they belong in the ledger`,
    actLine,
    ``,
    port.length ? `## Portfolio — the Monday audit${portMean !== null ? ` · mean ${portMean.toFixed(1)}` : ""}\n${port.map(wsLine).join("\n")}${sub8.length ? `\n\nBelow green: ${sub8.map((w) => `**${w.name}**`).join(" · ")} — the audit just wrote this week's agenda.` : "\n\nAll streams green or amber — rare air."}\n` : ``,
    `## Goals`,
    moved.length ? `Moved this week:\n${moved.map((g) => `- ${gLine(g)}`).join("\n")}` : `- No goal moved this week.`,
    quiet.length ? `\nQuiet for a week 💤:\n${quiet.map((g) => `- ${gLine(g)}`).join("\n")}` : ``,
    atRisk.length ? `\nAt risk 🔴:\n${atRisk.map((g) => `- ${gLine(g)}`).join("\n")}` : ``,
    ``,
    inits.length ? `## Initiatives\n${inits.map((i) => `- ${initLine(i)}`).join("\n")}\n` : ``,
    `## The week ahead`,
    coming.length ? `- **Events:** ${coming.map((e) => `${e.title} (${nice(e.day)})`).join(" · ")}` : `- **Events:** nothing on the calendar in the next two weeks — worth fixing in itself`,
    `- **Tasks due next 7 days:** ${dueNext}`,
    ``,
    `## Retro — keep · change · start · learned`,
    `Tap **＋ Add to this note** and leave yours — the additions are the retro record:`,
    `- **Keep:** what worked this week`,
    `- **Change:** what we do differently`,
    `- **Start:** what we begin`,
    `- **Learned:** market signal worth keeping — it feeds pitch scripts, pricing, and the risk register`,
    ``,
    `## Proposed focus`,
    focus.map((f, i) => `${i + 1}. ${f}`).join("\n"),
  ].join("\n").replace(/\n{3,}/g, "\n\n");

  const title = `Weekly Operating Review · ${nice(today)}`;
  // Named, as the strategy session's is (2026-10-12): under the service role 0134's stamp_tenant() has no caller to
  // read and files the note under the founding tenant, where the one-review-a-week check above would never find it.
  const { data: note, error } = await supabaseAdmin.from("meeting_notes").insert({
    tenant_id: tenant, title, met_on: today, source: "review", visibility: "team",
    summary: md, created_by: caller?.id ?? null,
  }).select("id").single();
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, note_id: (note as any).id, title, existing: false });
}

export const POST = route("agents/weekreview", post);
