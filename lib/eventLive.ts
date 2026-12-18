// IS THIS EVENT LIVE? — one answer, for what a screen shows, what the Pass treats as "here", what an alert rings for and
// what a sale or an order is filed under (2026-12-16, DUO rule 44; docs/incidents/2026-11-20-stale-live-event.md).
//
// `events.is_live` is a switch a person throws (admin_set_event_live, 0024) and has to remember to throw back. Production
// had "C.O.R.E. Strong Pilates" (2026-11-20, one day) switched on for 26 days. The switch says what someone did; whether
// the event is live at an instant also needs its calendar. THE RULE — the same words as public.event_live_at (0482):
//
//   An event is live at instant t when ALL of:
//     1. it is switched on (is_live);
//     2. it has a day — an UNDATED event is never live: with no day there is no window, and a switch with no window would
//        take every sale until someone noticed (the incident, unbounded). It is drawn "No date set" and offers End event;
//     3. t is at or after its AUTHORIZED START: its day at its start time, Eastern (America/New_York — the business's clock,
//        lib/dates etToday). A start time that doesn't read as a clock ("Noon", blank) starts the day at 00:00. Clocks read:
//        "10", "10:30", "6pm", "6:30 PM", "18:30" — H or H:MM, an optional am/pm, nothing else (eventClock below; SQL
//        public.event_clock says the same);
//     4. t is before the END of its last day: midnight Eastern after day + plan_days − 1. (end_time is not a cut-off: a
//        line still being served at 9:10 for an 8:00 close is the event's.)
//   Several qualify (one switch at a time is 0024's unique index, but the rule does not lean on it): the one that started
//   LATEST wins, then the greatest id — "the event you most recently opened", deterministic, the same in SQL.
//   A business's sale is filed only under an event of THAT business (eventForSale's tenant); an event with no business is
//   nobody's.
//   A SALE MADE WHILE LIVE, HEARD OF AFTER END EVENT (the 0482 review, 2026-12-17): a late webhook for a sale made inside
//   the window and before the switch went off (events.live_ended_at, 0482's trigger) is still the event's — as it would
//   have been had the webhook come in time — for SALE_GRACE_MS after it went off (eventTakesSale).
//   What a screen shows is unchanged: off is off.
//
// Pure — no imports beyond the date spine. The SQL twin is supabase/migrations/0482; scripts/db.eventwindow.test.mjs runs
// both over the same cases and fails if they ever disagree.
import { addDays, etToday, etWallMs } from "./dates";

export type LiveEventLike = {
  id?: string | null; is_live?: boolean | null; day?: string | null; plan_days?: number | null;
  start_time?: string | null; tenant_id?: string | null; live_ended_at?: string | null;
};
export type LiveState = "off" | "live" | "early" | "ended" | "undated";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
// Any run of the whitespace JavaScript's \s knows is one space, then ASCII digits only — the SQL twin (0482 event_clock)
// spells the same class out, so "\t10", "6:30\u202fPM" (Safari's narrow no-break space) read the same in both.
const WS = /[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+/g;
const CLOCK = /^([0-9]{1,2})(?::([0-9]{2}))? ?([ap]m)?$/i;

/** A start time as "HH:MM" (24h), or null when it doesn't read as a clock. "10" → 10:00, "6pm" → 18:00, "12am" → 00:00. */
export function eventClock(v?: string | null): string | null {
  const m = CLOCK.exec((v ?? "").replace(WS, " ").trim());
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] == null ? 0 : Number(m[2]);
  const ap = m[3]?.toLowerCase();
  if (ap && (h < 1 || h > 12)) return null;
  if (ap === "pm" && h < 12) h += 12;
  if (ap === "am" && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

/** The event's last day (YYYY-MM-DD): its day plus plan_days − 1. Null when it has no usable day. */
export function eventLastDay(e: Pick<LiveEventLike, "day" | "plan_days">): string | null {
  const day = e.day ? e.day.slice(0, 10) : null;
  if (!day || !DAY.test(day)) return null;
  const n = Math.max(1, Math.floor(Number(e.plan_days ?? 1)) || 1);
  return n === 1 ? day : addDays(day, n - 1);
}

/** The window an event may be live in, as instants: [opens, closes). Null when it has no day. */
export function eventWindow(e: LiveEventLike): { opensMs: number; closesMs: number } | null {
  const last = eventLastDay(e);
  if (!last || !e.day) return null;
  return { opensMs: etWallMs(e.day.slice(0, 10), eventClock(e.start_time) ?? "00:00"), closesMs: etWallMs(addDays(last, 1), "00:00") };
}

/** Where a switched-on event stands at an instant: live, early (before its authorized start), ended (past its last day)
 *  or undated — and "off" when it isn't switched on. */
export function eventLiveState(e: LiveEventLike | null | undefined, atMs: number = Date.now()): LiveState {
  if (!e?.is_live) return "off";
  const w = eventWindow(e);
  if (!w) return "undated";
  if (atMs < w.opensMs) return "early";
  if (atMs >= w.closesMs) return "ended";
  return "live";
}

/** Live at the instant (now, by default): the one question every screen, the Pass and the webhook ask. */
export function eventIsLiveNow(e: LiveEventLike | null | undefined, atMs: number = Date.now()): boolean {
  return eventLiveState(e, atMs) === "live";
}

/** Switched on but its window is gone or never was (ended, or undated): never drawn live, attracts nothing, offers End
 *  event. (Early — switched on before its start — is not left on: it is waiting.) */
export function eventIsStaleLive(e: LiveEventLike | null | undefined, atMs: number = Date.now()): boolean {
  const s = eventLiveState(e, atMs);
  return s === "ended" || s === "undated";
}

/** How long after End event a late webhook for a sale made before it is still filed under the event (0482's interval). */
export const SALE_GRACE_MS = 72 * 3_600_000;

/** May a sale made at `atMs` be filed under this event, asked at `nowMs`? Inside its window, and switched on now — or
 *  switched off after `atMs` (live_ended_at) no more than SALE_GRACE_MS before `nowMs`.
 *  SQL public.event_takes_sale says the same. */
export function eventTakesSale(e: LiveEventLike | null | undefined, atMs: number, nowMs: number = Date.now()): boolean {
  if (!e) return false;
  const ended = e.live_ended_at ? Date.parse(e.live_ended_at) : NaN;
  const late = !e.is_live && Number.isFinite(ended) && atMs < ended && nowMs - ended <= SALE_GRACE_MS;
  return (!!e.is_live || late) && eventLiveState({ ...e, is_live: true }, atMs) === "live";
}

/** Which event a sale made at `atMs` by business `tenant` (the founding one when not given) is filed under — or null. Same
 *  rule and tiebreak as SQL public.event_for_sale (0482): eventTakesSale, of exactly that business (an event with no
 *  business is never chosen); the latest start, then the greatest id. */
export function eventForSale<T extends LiveEventLike>(events: readonly T[], atMs: number, tenant?: string | null, nowMs: number = Date.now()): T | null {
  const t = tenant || FOUNDING_TENANT;
  const ok = events.filter((e) => !!e.tenant_id && e.tenant_id === t && eventTakesSale(e, atMs, nowMs));
  // ids compare as their lower-case text, which orders uuids as Postgres does (bytewise) — "order by id desc" in SQL.
  const id = (x: T) => String(x.id ?? "").toLowerCase();
  ok.sort((a, b) => (eventWindow(b)!.opensMs - eventWindow(a)!.opensMs) || (id(a) < id(b) ? 1 : id(a) > id(b) ? -1 : 0));
  return ok[0] ?? null;
}

/** "Ended Nov 20" / "No date set" — the words a switch left on shows where "Live" used to be. */
export function eventEndedWords(e: Pick<LiveEventLike, "day" | "plan_days">): string {
  const last = eventLastDay(e);
  if (!last) return "No date set";
  const d = new Date(`${last}T12:00:00Z`);
  return `Ended ${d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`;
}

/** "Opens at 10:00" — a switched-on event before its authorized start says when its sales begin to count. */
export function eventOpensWords(e: Pick<LiveEventLike, "start_time">): string {
  const c = eventClock(e.start_time);
  if (!c) return "Opens at the start of its day";
  const [h, m] = c.split(":").map(Number);
  return `Opens at ${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** The founding business (0040) — the one Square account's. A sale is filed only under an event of the business it was
 *  made for; with one Square account that is this one (0480 keeps the same identity for it). */
export const FOUNDING_TENANT = "00000000-0000-0000-0000-000000000001";

/** When a Square payment was MADE: its own created_at (Square signs it), never when the webhook reached us — a retry can
 *  arrive hours later. A time in the future (a skewed clock) is now; no time at all is now. ISO, for the RPC. */
export function squarePaidAt(p: { created_at?: unknown } | null | undefined, nowMs: number = Date.now()): string {
  const t = typeof p?.created_at === "string" ? Date.parse(p.created_at) : NaN;
  return new Date(Number.isFinite(t) && t <= nowMs ? t : nowMs).toISOString();
}

/** A PostgREST answer meaning "that function isn't in this database" — 0482 not applied yet (PGRST202), or Postgres's own
 *  undefined-function (42883). Anything else is a real failure, never a reason to fall back. */
export function isMissingFunction(e: { code?: string | null; message?: string | null } | null | undefined): boolean {
  return !!e && (e.code === "PGRST202" || e.code === "42883");
}

/** The business's day — re-exported so a caller that needs "today" for words reads the same clock. */
export const eventToday = etToday;
