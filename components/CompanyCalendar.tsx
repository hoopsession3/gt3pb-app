"use client";

import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { authedFetch } from "@/lib/authedFetch";
import { useRealtimeTable } from "@/lib/realtime";
import { useAsyncData } from "@/lib/useAsyncData";
import AsyncSection from "./AsyncSection";
import { useStuck } from "./useStuck";
import EmptyState from "./EmptyState";
import { CAL_CAT as CAT } from "@/lib/calendarTokens";
import { brewStartOverdue, BATCH_OVER_IN } from "@/lib/brewMath";
import { etToday, fmt12, timeRange, sortTime, byClock, dayWithDate, etDayKey, etClockHm, etInstantIso } from "@/lib/dates";
import { goPlanTab, type PlanTab } from "@/lib/planNav";
import { scrollToAnchor } from "@/lib/anchors";
import { useWorkStreams } from "@/lib/streams";
import { useAuth, roleOf } from "@/components/AuthProvider";
import { useRecord } from "./RecordSheet";
import { useConfirm } from "./ConfirmSheet";
import { prepHandoffKey, prepHandoffValue, stageLabel, placeBesideTitle } from "@/lib/eventRecord";
import { useOperatorSection } from "./OperatorNav";
import { edited, isBlank } from "@/lib/formGuard";
import VenuePick from "./VenuePickLazy";
import type { VenueFill } from "@/lib/venues";
import { etDayBoundsISO } from "@/lib/calendarMath";
import { createTodo, updateTask, deleteTask } from "@/lib/tasks";
import FieldOpSheet from "./FieldOpSheet";
import Sheet, { CloseButton, LeaveButton, useSheetDoor } from "@/components/Sheet";
import Icon from "@/components/Icon";
import { Segmented, tabPanel } from "@/components/controls";
import { SectionHeader } from "@/components/kit";
import { useOutlookStatus, outlookLine } from "./OutlookConnect";
import GoLine from "./GoLine";
import Button from "./Button";
import { wrote } from "@/lib/wrote";
import { useAppStable } from "./AppProvider";
import { useClientValue } from "@/lib/clientPage";
import { useLatestRead } from "@/lib/useLatestRead";
import { anyTable } from "@/lib/dbTypes";
import Said from "@/components/Said";
import { plainFailure } from "@/lib/failureWords";
import { eventIsLiveNow } from "@/lib/eventLive";

// COMPANY CALENDAR — one pane for everything dated: truck events, admin/ops work, scheduled content
// (from Studio), and free-standing to-dos. Category-colored, filterable, click-through to source.
// Views: List · Week · Month · Quarter · Year. Owner can sync with Outlook here once it is connected
// (connecting is in Settings › Integrations since 2026-10-06, the settings round).
// Fetch state via useAsyncData — a failed load is a real error now, not a silently stale calendar.
/* eslint-disable @typescript-eslint/no-explicit-any */

type Ev = { id: string; title: string | null; day: string; day_label: string | null; is_live: boolean | null; category: string | null; plan_days: number | null; stage: string | null; published_at: string | null; start_time: string | null; end_time: string | null; location_text: string | null };
type Content = { id: string; title: string; scheduled_for: string | null; status: string };
type Todo = { id: string; title: string; category: string; due_on: string | null; done: boolean; event_id: string | null; meeting_note_id: string | null };
type PrepTask = { id: string; label: string; due_at: string | null; event_id: string | null; stop_id: string | null; meeting_note_id: string | null; goal_id: string | null };

const FILTERS = ["all", ...Object.keys(CAT)];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MON3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const longDate = (d: Date) => `${WEEKDAY[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;
const pad = (n: number) => String(n).padStart(2, "0");
const key = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDaysKey = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return key(d); };
const VIEW_KEY = "gt3-company-cal-view";
type View = "list" | "board" | "cards" | "week" | "month" | "quarter" | "year";
// board/cards are "from today" views — no month cursor, one shared window
const FLOW_VIEWS: View[] = ["list", "board", "cards"];
const VLABEL: Record<View, string> = { list: "Agenda", board: "Board", cards: "Cards", week: "Week", month: "Month", quarter: "Quarter", year: "Year" };

type Stop = { id: string; name: string; location_text: string | null; starts_at: string | null; ends_at: string | null; status: string | null };
type Brew = { id: string; recipe_name: string | null; batch_gal: number | null; status: string; brew_date: string | null; ready_at: string | null; latest_start_at: string | null };
type Goal = { id: string; title: string; due_date: string | null; status: string; horizon: string };
// The sales/relationship rhythm (2026-08-01, Ryan: "opportunities and meetings for prospects and
// pipelines should roll up to the one business calendar"). Read-only rollups like brew/drop —
// the rows live on Plan › Leads (leads + pipeline) and Notes (meetings).
type Lead = { id: string; name: string | null; event_date: string; status: string };
type Opp = { id: string; stage: string; next_step: string | null; next_step_at: string; vendors: { name: string } | null };
type Meeting = { id: string; title: string | null; met_on: string };
// `meta` is the second line of a chip — when, where, and what state it is in. It was already being
// computed for events, goals, leads and pipeline moves and rendered by NOTHING: a field with four
// writers and no reader, which is why an agenda row said "Wine Express Saturday" and not that it
// runs 11:00am-2:00pm at Wine Express, with both facts already in the row the query returned.
// `at` is the 24h sort key, so a day reads in the order it happens.
// WHAT A DAY'S BUTTON SAYS (R12 — the 10/10 audit, F15). A month cell was a button holding a button, named "16 Add 3":
// no month, no weekday, and its kinds were coloured dots only. It says the date in words, how many things are on it and
// of what kinds, and the warn ring's reason — the words DayView opens with.
function dayWords(d: Date, items: { cat: string; kind: string }[], warn: boolean, today: boolean): string {
  const kinds = [...new Set(items.map((it) => CAT[it.cat]?.label).filter(Boolean))];
  const what = items.length === 0 ? "nothing on it" : `${items.length} ${items.length === 1 ? "thing" : "things"}: ${kinds.join(", ")}`;
  const heads = !warn ? "" : items.some((i) => i.kind === "event") && items.some((i) => i.kind === "stop")
    ? " — heads up: an event and a truck stop share it" : " — heads up: a brew is past its latest start";
  return `${longDate(d)}${today ? ", today" : ""} — ${what}${heads}`;
}

type Item = { id: string; title: string; cat: string; kind: "event" | "content" | "todo" | "stop" | "task" | "brew" | "drop" | "delivery" | "goal" | "lead" | "pipe" | "meeting"; done?: boolean; warn?: boolean; meta?: string; at?: string | null; go: () => void; toggle?: () => void };
// EVERY single-row kind opens + edits in place now (2026-08-01, Ryan: "every item on the calendar
// can be opened and edited right on screen, pop out screen, same standard as all others"). The one
// exception: drop/delivery chips are AGGREGATES of many customer orders — there's no single row to
// edit, so they keep their tap-through to Live Ops / Driver where those orders are actually worked.
// ("task" was excluded while CalEdit had no task branch — it has a real one now, via lib/tasks.)
type EditKind = "event" | "content" | "todo" | "stop" | "task" | "brew" | "goal" | "lead" | "pipe" | "meeting";
const isEditable = (k: Item["kind"]): k is EditKind => k in SRC;
// drag-to-reschedule: every editable kind whose date is a plan (not a record) — meetings are
// history (met_on documents what happened), so they edit but don't drag; aggregates stay put.
const DRAG = new Set<Item["kind"]>(["event", "stop", "content", "todo", "task", "brew", "goal", "lead", "pipe"]);

// Everything the calendar fetches, in one shape — combined behind useAsyncData so a failed query is a
// real error state (AsyncSection) instead of the old try/catch that quietly kept the last-known board.
type Board = {
  events: Ev[]; content: Content[]; todos: Todo[]; stops: Stop[]; prepTasks: PrepTask[]; brews: Brew[];
  drops: { drop_date: string; size: number }[]; dels: { delivery_date: string }[]; biz: { delivery_date: string; gallons: number }[];
  backlogT: Todo[]; backlogC: Content[]; goals: Goal[]; leads: Lead[]; opps: Opp[]; meets: Meeting[];
};
const EMPTY_BOARD: Board = { events: [], content: [], todos: [], stops: [], prepTasks: [], brews: [], drops: [], dels: [], biz: [], backlogT: [], backlogC: [], goals: [], leads: [], opps: [], meets: [] };

function gridMonth(cursor: Date): Date[] { const s = new Date(cursor.getFullYear(), cursor.getMonth(), 1); s.setDate(1 - s.getDay()); return Array.from({ length: 42 }, (_, i) => { const d = new Date(s); d.setDate(s.getDate() + i); return d; }); }
function gridWeek(cursor: Date): Date[] { const s = new Date(cursor); s.setDate(cursor.getDate() - cursor.getDay()); return Array.from({ length: 7 }, (_, i) => { const d = new Date(s); d.setDate(s.getDate() + i); return d; }); }
const qStart = (cursor: Date) => Math.floor(cursor.getMonth() / 3) * 3;

// readOnly (2026-08-01): crew roles open this exact calendar from their own Plan tab — same data,
// same views, zero write affordances (no add / edit / drag / check / tidy). The shared schedule is
// the team's anchor; My Day stays each person's actionable lens on it.
// A calendar chip: one thing on a day, tapped to open it in place (CalEdit, FieldOpSheet) or to go to its own surface.
// Two lines when there is a second thing worth saying, one when there is not — the sub line is never an empty row holding
// space. All three callers (Agenda, Week, Board) are full-width rows; the month grid renders coloured marks, not chips.
// A COMPONENT OF THE MODULE (R13 — the 10/10 audit's performance pass, F13): written inside the calendar, it was a new
// type each render, so every chip was unmounted and mounted again on each reload — focus lost, and the chip being dragged
// taken out of the page mid-drag by the dragover that sets the drop target.
// THE DONE MARK IS ITS OWN CONTROL (R12 — the 10/10 audit, F15). It was a <span onClick> inside the chip's button: no
// name, no key, nothing a screen reader could reach (a button's insides are not controls), and the chip never said
// done. It is a checkbox laid over the mark's place, beside the chip, and the chip says done when it is.
function CalChip({ it, onOpen, readOnly, dragRef }: { it: Item; onOpen?: () => void; readOnly: boolean; dragRef: { current: { kind: EditKind; id: string } | null } }) {
  const check = it.kind === "todo" && it.toggle;
  const chip = (
    <button type="button" draggable={!readOnly && DRAG.has(it.kind)} className={`cc-chip${it.done ? " done" : ""}${it.meta ? " two" : ""}`} style={{ borderLeftColor: CAT[it.cat]?.color }}
      onDragStart={() => { if (!readOnly && DRAG.has(it.kind) && isEditable(it.kind)) dragRef.current = { kind: it.kind, id: it.id }; }}
      onClick={(e) => { e.stopPropagation(); if (onOpen && !readOnly && isEditable(it.kind)) onOpen(); else it.go(); }}
      title={`${CAT[it.cat]?.label}: ${it.title}${it.meta ? ` — ${it.meta}` : ""}`}>
      {check && <span className="cc-check" aria-hidden="true">{it.done ? <Icon name="check" /> : <Icon name="dotOutline" />}</span>}
      <span className="cc-dot" style={{ background: CAT[it.cat]?.color }} />
      <span className="cc-bd">
        <span className="cc-title">{it.title}</span>
        {it.meta && <span className="cc-sub">{it.meta}</span>}
        <span className="sr-only">{`, ${CAT[it.cat]?.label ?? it.kind}${it.done ? ", done" : ""}`}</span>
      </span>
    </button>
  );
  if (!check) return chip;
  return (
    <span className="cc-chip-wrap">
      {chip}
      <button type="button" role="checkbox" aria-checked={!!it.done} aria-label={`Done: ${it.title}`} className="cc-check-btn" onClick={(e) => { e.stopPropagation(); it.toggle?.(); }} />
    </span>
  );
}

export default function CompanyCalendar({ readOnly = false }: { readOnly?: boolean } = {}) {
  const { setSection } = useOperatorSection();
  const { toast } = useAppStable();
  const { openRecord } = useRecord();
  const { profile } = useAuth();
  const role = roleOf(profile);
  const isOwner = role === "owner";
  // Sales stays leadership work (Ryan's explicit call, 0254): leads + pipeline roll up only for
  // roles that can open Plan › Leads — crew calendars simply don't fetch them.
  const canSales = isOwner || role === "admin" || role === "event_manager";
  const now = new Date();
  const todayKey = key(now);
  // THE BAR IS PAINTED ONLY WHILE IT IS STUCK (2026-10-01, one box per level). At rest it is part
  // of the page; an always-opaque var(--bg) fill painted a lighter rectangle on the gradient page
  // — one more box, and the first thing under the CALENDAR heading. It gets its fill the moment it
  // has stuck (components/useStuck, 2026-10-14: read against its own top — the sentinel that told
  // it before was late by the status bar, and by the title bar under it, on an iPhone).
  const [stickyRef, stuck] = useStuck<HTMLDivElement>();
  // Default is LIST, not the month grid — on a phone the 30-day grid is a wall of tiny cells that
  // shows almost no data (owner call, 2026-07-09: "we lose sight… it's small and shows not much").
  // List reads like an agenda: dense, dated, actionable. A chosen view still persists.
  const [view, setView] = useState<View>(() => { if (typeof window !== "undefined") { const v = localStorage.getItem(VIEW_KEY) as View; if (v && v in VLABEL) return v; } return "list"; });
  const setV = (v: View) => { setView(v); if (typeof window !== "undefined") localStorage.setItem(VIEW_KEY, v); };
  const [cursor, setCursor] = useState(() => new Date(now.getFullYear(), now.getMonth(), now.getDate())); // always open on today (right week AND month)
  const setCur = (d: Date) => setCursor(d);
  const [filter, setFilter] = useState<string>("all");
  const [filterSheet, setFilterSheet] = useState(false); // categories live behind one quiet chip
  const [addDay, setAddDay] = useState<string | null>(null);
  const [dayOpen, setDayOpen] = useState<string | null>(null); // a date → show that day's detail
  const [edit, setEdit] = useState<{ kind: EditKind; id: string } | null>(null); // Cards/Rails edit in place
  const [stale, setStale] = useState(0); // overdue, unpublished, not-yet-tidied content
  const [tidying, setTidying] = useState(false);
  const dragId = useRef<{ kind: EditKind; id: string } | null>(null);
  const [over, setOver] = useState<string | null>(null);

  // The date window to load + render, by view.
  const range = useMemo(() => {
    if (view === "board" || view === "cards") {
      const s = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 14);
      const e = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 60);
      return { start: s, end: e };
    }
    if (view === "week") { const w = gridWeek(cursor); return { start: w[0], end: w[6] }; }
    if (view === "list") { const s = new Date(cursor.getFullYear(), cursor.getMonth(), 1); const e = new Date(s); e.setMonth(e.getMonth() + 3); e.setDate(0); return { start: s, end: e }; }
    if (view === "quarter") { const q = qStart(cursor); const s = new Date(cursor.getFullYear(), q, 1); const e = new Date(cursor.getFullYear(), q + 3, 0); return { start: s, end: e }; }
    if (view === "year") return { start: new Date(cursor.getFullYear(), 0, 1), end: new Date(cursor.getFullYear(), 11, 31) };
    const g = gridMonth(cursor); return { start: g[0], end: g[41] };
  }, [view, cursor]);

  const loader = useCallback(async (): Promise<Board> => {
    if (!supabase) return EMPTY_BOARD;
    const to = key(range.end);
    const eFrom = (() => { const d = new Date(range.start); d.setDate(d.getDate() - 31); return key(d); })(); // catch multi-day spillover
    const from = key(range.start);
    // Shared UTC-bounding math (lib/calendarMath) — date columns keep the local key strings.
    const { fromISO, toISO } = etDayBoundsISO(range.start, range.end);   // the days drawn, on the business's clock (R33)
    const none = Promise.resolve({ data: [], error: null });   // role-gated source → empty, never an error
    const [e, c, t, s, pt, bb, dr, dv, bt, bc, bo, gl, bk, op, mn] = await Promise.all([
      supabase.from("events").select("id, title, day, day_label, is_live, category, plan_days, stage, published_at, start_time, end_time, location_text").is("archived_at", null).gte("day", eFrom).lte("day", to),
      supabase.from("content_items").select("id, title, scheduled_for, status").is("archived_at", null).not("scheduled_for", "is", null).gte("scheduled_for", fromISO).lt("scheduled_for", toISO),
      supabase.from("todos").select("id, title, category, due_on, done, event_id, meeting_note_id").not("due_on", "is", null).gte("due_on", from).lte("due_on", to),
      supabase.from("stops").select("id, name, location_text, starts_at, ends_at, status").is("archived_at", null).not("starts_at", "is", null).neq("status", "done").gte("starts_at", fromISO).lt("starts_at", toISO),
      supabase.from("event_tasks").select("id, label, due_at, event_id, stop_id, meeting_note_id, goal_id").eq("done", false).eq("kind", "task").not("due_at", "is", null).gte("due_at", fromISO).lt("due_at", toISO),
      supabase.from("brew_batches").select("id, recipe_name, batch_gal, status, brew_date, ready_at, latest_start_at").not("status", "in", BATCH_OVER_IN).not("brew_date", "is", null).gte("brew_date", from).lte("brew_date", to),
      supabase.from("drop_orders").select("drop_date, size").is("canceled_at", null).gte("drop_date", from).lte("drop_date", to),
      supabase.from("delivery_orders").select("delivery_date").is("canceled_at", null).gte("delivery_date", from).lte("delivery_date", to),
      supabase.from("todos").select("id, title, category, due_on, done, event_id, meeting_note_id").is("due_on", null).eq("done", false).limit(30),
      supabase.from("content_items").select("id, title, scheduled_for, status").is("archived_at", null).is("scheduled_for", null).neq("status", "published").limit(30),
      supabase.from("business_orders").select("delivery_date, gallons").is("canceled_at", null).gte("delivery_date", from).lte("delivery_date", to),
      supabase.from("goals").select("id, title, due_date, status, horizon").not("due_date", "is", null).neq("status", "archived").gte("due_date", from).lte("due_date", to),
      // The sales/relationship rhythm (2026-08-01): live leads by their event date, pipeline
      // opportunities by their next-step date (won/lost are history, not schedule), meetings by
      // met_on (RLS already scopes private notes to their author).
      canSales ? supabase.from("booking_requests").select("id, name, event_date, status").in("status", ["new", "contacted"]).not("event_date", "is", null).gte("event_date", from).lte("event_date", to) : none,
      canSales ? supabase.from("opportunities").select("id, stage, next_step, next_step_at, vendors(name)").not("next_step_at", "is", null).neq("stage", "lost").gte("next_step_at", fromISO).lt("next_step_at", toISO) : none,
      supabase.from("meeting_notes").select("id, title, met_on").is("archived_at", null).gte("met_on", from).lte("met_on", to),
    ]);
    const firstErr = [e, c, t, s, pt, bb, dr, dv, bt, bc, bo, gl, bk, op, mn].find((x) => x.error)?.error;
    if (firstErr) throw new Error(firstErr.message);
    return {
      events: (e.data as Ev[]) ?? [], content: (c.data as Content[]) ?? [], todos: (t.data as Todo[]) ?? [], stops: (s.data as Stop[]) ?? [], prepTasks: (pt.data as PrepTask[]) ?? [],
      brews: (bb.data as Brew[]) ?? [], drops: (dr.data as { drop_date: string; size: number }[]) ?? [], dels: (dv.data as { delivery_date: string }[]) ?? [], biz: (bo.data as { delivery_date: string; gallons: number }[]) ?? [],
      backlogT: (bt.data as Todo[]) ?? [], backlogC: (bc.data as Content[]) ?? [], goals: (gl.data as Goal[]) ?? [],
      leads: (bk.data as Lead[]) ?? [], opps: (op.data as unknown as Opp[]) ?? [], meets: (mn.data as Meeting[]) ?? [],
    };
  }, [range, canSales]);
  const board = useAsyncData(loader, [range]);
  const { reload } = board;
  useRealtimeTable(["todos", "content_items", "events", "stops", "event_tasks", "brew_batches", "drop_orders", "delivery_orders", "goals", "booking_requests", "opportunities", "meeting_notes"], reload);
  const events = board.data?.events ?? [];
  const content = board.data?.content ?? [];
  const todos = board.data?.todos ?? [];
  const stops = board.data?.stops ?? [];
  const prepTasks = board.data?.prepTasks ?? [];
  const brews = board.data?.brews ?? [];
  const drops = board.data?.drops ?? [];
  const dels = board.data?.dels ?? [];
  const biz = board.data?.biz ?? [];
  const backlogT = board.data?.backlogT ?? [];
  const backlogC = board.data?.backlogC ?? [];
  const goals = board.data?.goals ?? [];
  const leads = board.data?.leads ?? [];
  const opps = board.data?.opps ?? [];
  const meets = board.data?.meets ?? [];

  const readStale = useLatestRead();   // read, then set — the newest read's answer only (R17, lib/useLatestRead)
  const loadStale = useCallback(() => readStale(async () => (supabase ? { data: (await supabase.rpc("stale_content_count")).data as unknown } : null),
    (r) => { if (r) setStale(typeof r.data === "number" ? r.data : 0); }), [readStale]);
  useEffect(() => { loadStale(); }, [loadStale]);
  const tidy = async () => {
    if (!supabase || tidying) return;
    setTidying(true);
    const { data } = await supabase.rpc("tidy_stale_content", { grace_days: 0 }); // owner tapped Tidy → file all overdue now
    setTidying(false); await reload(); await loadStale();
    return data;
  };
  // Tapping an EVENT now opens the event record (0314) rather than teleporting to the prep hub: it
  // has an address, so the calendar keeps its place, the back button works, and the day you were
  // looking at is still there when you close it. The prep checklist is one tap from inside it.
  //
  // Both now open their record (0314, 0315), so the symmetry is back and it is the good kind: the
  // calendar keeps its place, the back button works, and the prep checklist is one tap inside.
  const openEventPrep = (eventId: string) => openRecord("event", eventId);
  const openStopPrep = (stopId: string) => openRecord("stop", stopId);
  const openPlanTab = (tab: PlanTab, anchor?: string) => goPlanTab(tab, { setSection, anchor });
  const toggleTodo = async (t: Todo) => {
    if (!supabase || readOnly) return;
    wrote(await updateTask("todo", t.id, { done: !t.done }), toast, t.done ? "Couldn't reopen the to-do" : "Couldn't check the to-do off");   // ONE write path (lib/tasks)
    reload();
  };
  // Drag-to-reschedule for every editable kind — same rule as CalEdit's onDate: plain-date columns
  // take the day key, timestamp columns keep their existing time-of-day.
  const reschedule = async (kind: EditKind, id: string, dayKey: string) => {
    if (!supabase || readOnly) return;
    const cfg = SRC[kind];
    let val: string = dayKey;
    if (cfg.dateIsTimestamp) {
      const prev = kind === "stop" ? stops.find((x) => x.id === id)?.starts_at
        : kind === "content" ? content.find((x) => x.id === id)?.scheduled_for
        : kind === "task" ? prepTasks.find((x) => x.id === id)?.due_at
        : kind === "pipe" ? opps.find((x) => x.id === id)?.next_step_at
        : null;
      const old = prev ? new Date(prev) : null;
      const hh = old ? etClockHm(old) : cfg.defTime;
      val = etInstantIso(dayKey, hh);   // moved to that day at its Eastern time, on any phone (R33)
    }
    // A move that did not take is said, and the calendar reads again where it really is (R12b, F4).
    if (kind === "task") { const r = await updateTask("event", id, { dueISO: val }); if (r.error) toast(`Couldn't move it — ${plainFailure(r.error)}`, "error"); }   // ONE write path (lib/tasks)
    else wrote(await anyTable(supabase, cfg.table).update({ [cfg.dateCol]: val }).eq("id", id), toast, "Couldn't move it");
    reload();
  };
  const unschedule = async (kind: EditKind, id: string) => {
    if (!supabase || readOnly || (kind !== "todo" && kind !== "content")) return;
    wrote(await anyTable(supabase, SRC[kind].table).update({ [SRC[kind].dateCol]: null }).eq("id", id), toast, "Couldn't take it off the calendar");
    reload();
  };
  // Business-rhythm rollups deep-link to the lane page that owns them.
  const openBrew = () => setSection("brew");
  const openNow = () => setSection("now");
  // Today's delivery run opens the driver's own page through the router (R30): a route of its own, which reads nothing
  // from its address once as it loads, so a page load there was only slower.
  const router = useRouter();
  const openDriver = () => router.push("/driver");

  const streams = useWorkStreams();
  const laneFilter = filter.startsWith("lane:") ? streams.find((s) => s.key === filter.slice(5)) : null;
  const pass = (cat: string) => filter === "all" || filter === cat || Boolean(laneFilter?.categories.includes(cat));
  const byDayRaw = useMemo(() => {
    const m: Record<string, Item[]> = {};
    // Read-only mode: EVERY tap opens the day sheet instead of the item's own surface. Crew roles
    // don't hold prep/studio/command, so per-item go() targets would bounce them to My Day (the
    // section fallback) — the exact "doesn't flow" failure the alerts round killed. The day sheet
    // always answers "what is this?" without teleporting anyone. toggle is stripped so no check
    // control renders anywhere downstream.
    const push = (k: string, it: Item) => { (m[k] ||= []).push(readOnly ? { ...it, go: () => setDayOpen(k), toggle: undefined } : it); };
    for (const e of events) {
      const cat = e.category && CAT[e.category] ? e.category : "event";
      if (!e.day || !pass(cat)) continue;
      const span = Math.max(1, e.plan_days ?? 1);
      for (let di = 0; di < span; di++) {
        const base = e.title || e.day_label || "Event";
        // The stage in lib/eventRecord's words — the ones the record sheet and Needs sorting use ("In prep").
        const stageMeta = eventIsLiveNow(e) ? stageLabel("live") : (e.stage ? stageLabel(e.stage) : "");
        // Publish marker (0270): a real event category that isn't published reads "hidden" so a glance
        // at the month shows exactly what guests can't see. Ops/admin categories aren't guest-facing
        // at all, so they carry no marker.
        const guestFacing = (e.category ?? "event") === "event";
        // When it runs and where, ahead of what state it is in — the two things somebody scanning
        // an agenda is actually after. Times go through fmt12 so an event's "6:00PM" and a stop's
        // "6:00pm" on the row beneath it cannot read differently; that has drifted three times.
        const evWhen = [fmt12(e.start_time), fmt12(e.end_time)].filter(Boolean).join("\u2013");
        // The venue only when the title does not already say it (lib/eventRecord.placeBesideTitle).
        const meta = [evWhen, placeBesideTitle(e.title, e.location_text), stageMeta, guestFacing && !e.published_at ? "hidden" : ""]
          .filter(Boolean).join(" · ");
        push(addDaysKey(e.day, di), { id: e.id, title: span > 1 ? `${base} · D${di + 1}` : base, cat, kind: "event", meta, at: sortTime(e.start_time), go: () => openEventPrep(e.id) });
      }
    }
    // A stop carries starts_at, ends_at and location_text, and the agenda showed none of them —
    // "Wine Express Saturday" with no hint that it is 11:00am-2:00pm. location_text was already in
    // the select and thrown away; ends_at was the one field that had to be added. Status only shows
    // when it is NOT the ordinary "upcoming", so the common case stays quiet.
    // A dated instant goes on its Eastern day (R33 — FE11-06), where its time is said: the agenda already says it in Eastern.
    for (const s of stops) if (s.starts_at && pass("stop")) push(etDayKey(new Date(s.starts_at)), {
      id: s.id, title: s.name, cat: "stop", kind: "stop",
      meta: [timeRange(s.starts_at, s.ends_at), s.location_text?.trim(),
             s.status && s.status !== "upcoming" ? s.status : ""].filter(Boolean).join(" · "),
      at: sortTime(s.starts_at),
      go: () => openStopPrep(s.id),
    });
    for (const c of content) if (c.scheduled_for && pass("content")) push(etDayKey(new Date(c.scheduled_for)), { id: c.id, title: c.title || "Content", cat: "content", kind: "content", go: () => setSection("studio") });
    for (const t of todos) if (t.due_on && pass(t.category)) push(t.due_on, { id: t.id, title: t.title, cat: CAT[t.category] ? t.category : "ops", kind: "todo", done: t.done, go: () => { if (t.event_id) openEventPrep(t.event_id); else if (t.meeting_note_id) setSection("plan"); }, toggle: () => toggleTodo(t) });
    // Goals render ON Command since the 2026-07-29 merge — jump there and land on the #goals block. Since 2026-10-12
    // that is a row that opens the goals as their own screen (components/CommandFold): the jump opens it, as a link to
    // a panel does (lib/anchors) — a bare scroll stopped on the closed row.
    const goGoals = () => { setSection("command"); scrollToAnchor("goals"); };
    for (const t of prepTasks) if (t.due_at && pass("task")) push(etDayKey(new Date(t.due_at)), { id: t.id, title: t.label, cat: "task", kind: "task", go: () => { if (t.event_id) openEventPrep(t.event_id); else if (t.stop_id) openStopPrep(t.stop_id); else if (t.meeting_note_id) setSection("notes"); else if (t.goal_id) goGoals(); } });
    for (const g of goals) if (g.due_date && pass("goal")) push(g.due_date, { id: g.id, title: g.title, cat: "goal", kind: "goal", meta: g.status === "hit" ? "Hit" : g.horizon, go: goGoals });
    // The sales/relationship rhythm (2026-08-01) — read-only rollups; the rows live on Plan › Leads
    // and Notes, so go() jumps to the sibling tab (openPlanTab) rather than editing here.
    for (const l of leads) if (l.event_date && pass("lead")) push(l.event_date, { id: l.id, title: `Lead · ${l.name || "Booking request"}`, cat: "lead", kind: "lead", meta: l.status === "new" ? "New" : "Contacted", go: () => openPlanTab("leads") });
    for (const o of opps) if (o.next_step_at && pass("pipe")) push(etDayKey(new Date(o.next_step_at)), { id: o.id, title: `Pipeline · ${o.vendors?.name ?? "Account"}`, cat: "pipe", kind: "pipe", meta: o.next_step || (o.stage ? o.stage[0].toUpperCase() + o.stage.slice(1) : ""), go: () => openPlanTab("leads", "pipeline-board") });
    for (const mt of meets) if (mt.met_on && pass("meeting")) push(mt.met_on, { id: mt.id, title: `Meeting · ${mt.title || "Notes"}`, cat: "meeting", kind: "meeting", go: () => setSection("notes") });
    if (pass("brew")) for (const b of brews) if (b.brew_date) push(b.brew_date, { id: b.id, title: `Brew · ${b.recipe_name || "Batch"} ${Number(b.batch_gal ?? 1)} gal`, cat: "brew", kind: "brew", warn: brewStartOverdue(b), go: openBrew });
    if (pass("drop")) {
      const agg: Record<string, number> = {};
      for (const d of drops) agg[d.drop_date] = (agg[d.drop_date] || 0) + 1;
      for (const [dk, n] of Object.entries(agg)) push(dk, { id: `drop-${dk}`, title: `Drop · ${n} pack${n === 1 ? "" : "s"}`, cat: "drop", kind: "drop", go: openNow });
    }
    if (pass("delivery")) {
      const agg: Record<string, number> = {};
      for (const d of dels) agg[d.delivery_date] = (agg[d.delivery_date] || 0) + 1;
      for (const [dk, n] of Object.entries(agg)) push(dk, { id: `del-${dk}`, title: `Delivery run · ${n} porch${n === 1 ? "" : "es"}`, cat: "delivery", kind: "delivery", go: dk === etToday() ? openDriver : openNow });
    }
    if (pass("delivery")) {
      const agg: Record<string, number> = {};
      for (const b of biz) agg[b.delivery_date] = (agg[b.delivery_date] || 0) + Math.round(b.gallons || 0);
      for (const [dk, g] of Object.entries(agg)) push(dk, { id: `office-${dk}`, title: `Office route · ${g} gal`, cat: "delivery", kind: "delivery", go: openNow });
    }
    // A day reads in the order it happens. Until now each day came out in the order the fifteen
    // queries above happened to run — every event, then every stop, then content, then to-dos — so
    // an 11:00am stop could sit under a 3:30pm one and the agenda was a list, not a schedule.
    // Undated items keep their existing relative order and follow the timed ones, because "sometime
    // Saturday" belongs after "Saturday at 2" rather than at midnight.
    return m;
  }, [events, content, todos, stops, prepTasks, brews, drops, dels, biz, goals, leads, opps, meets, filter, streams, readOnly]);

  // Ordering is its OWN memo, deliberately, and the reason is measurable rather than stylistic.
  // Doing it inside the builder above — in place, or by reassigning, or by returning a fresh map —
  // all three make the React compiler give up on memoizing the flat/spine chain that hangs off this
  // value ("Compilation Skipped: Existing memoization could not be preserved"): 266 lint problems
  // before, 267 after, every time. Re-memoizing the entire schedule spine on every render is a real
  // cost for putting a day in order. Kept separate, the builder compiles exactly as it did and this
  // stays a small pure pass over its output.
  const byDay = useMemo(() => {
    const ordered: Record<string, Item[]> = {};
    for (const [k, list] of Object.entries(byDayRaw)) ordered[k] = list.slice().sort(byClock);
    return ordered;
  }, [byDayRaw]);

  // Flat date-sorted spine for Board / Cards / Rails.
  const flat = useMemo(() => {
    const out: { k: string; it: Item }[] = [];
    for (const [k, its] of Object.entries(byDay)) for (const it of its) out.push({ k, it });
    out.sort((a, b) => a.k.localeCompare(b.k));
    return out;
  }, [byDay]);
  // The SWIPE SPINE (2026-08-01): every editable item, date-sorted. One pop-out editor walks it —
  // ‹ › buttons, arrow keys, or a horizontal swipe move to the previous/next item without closing,
  // so the owner can flick through the whole schedule editing as she goes.
  const spine = useMemo(() => flat.filter(({ it }) => isEditable(it.kind)), [flat]);
  const [selIdx, setSelIdx] = useState<number | null>(null);
  const openItem = (it: Item, k?: string) => {
    if (readOnly || !isEditable(it.kind)) return;
    const exact = spine.findIndex((e) => e.it.kind === it.kind && e.it.id === it.id && (!k || e.k === k));
    const any = exact >= 0 ? exact : spine.findIndex((e) => e.it.kind === it.kind && e.it.id === it.id);
    if (any >= 0) setSelIdx(any);
    else setEdit({ kind: it.kind, id: it.id });   // off-spine (backlog) → single editor, no swipe
  };
  const moveSel = (d: number) => setSelIdx((i) => { if (i == null) return i; const n = i + d; return n < 0 || n >= spine.length ? i : n; });
  const backlogItems = useMemo(() => {
    const out: Item[] = [];
    for (const t of backlogT) if (pass(CAT[t.category] ? t.category : "ops")) out.push({ id: t.id, title: t.title, cat: CAT[t.category] ? t.category : "ops", kind: "todo", done: t.done, go: () => { if (t.event_id) openEventPrep(t.event_id); }, toggle: () => toggleTodo(t) });
    for (const c of backlogC) if (pass("content")) out.push({ id: c.id, title: c.title || "Content", cat: "content", kind: "content", go: () => setSection("studio") });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backlogT, backlogC, filter]);

  // Conflict signal — an event and a truck stop landing on the same day, or a brew past its
  // latest start. The day gets a warn ring; DayView says it in one line.
  const warnDays = useMemo(() => {
    const s = new Set<string>();
    for (const [k, its] of Object.entries(byDay)) {
      const kinds = new Set(its.map((i) => i.kind));
      if ((kinds.has("event") && kinds.has("stop")) || its.some((i) => i.warn)) s.add(k);
    }
    return s;
  }, [byDay]);

  // header label + navigation step by view
  const nav = (dir: number) => {
    const d = new Date(cursor);
    if (view === "week") d.setDate(d.getDate() + dir * 7);
    else if (view === "quarter") d.setMonth(d.getMonth() + dir * 3);
    else if (view === "year") d.setFullYear(d.getFullYear() + dir);
    else d.setMonth(d.getMonth() + dir);
    setCur(d);
  };
  const label = (() => {
    if (view === "week") { const w = gridWeek(cursor); return `${MON3[w[0].getMonth()]} ${w[0].getDate()} – ${w[6].getMonth() !== w[0].getMonth() ? `${MON3[w[6].getMonth()]} ` : ""}${w[6].getDate()}`; }
    if (view === "quarter") return `Q${Math.floor(cursor.getMonth() / 3) + 1} ${cursor.getFullYear()}`;
    if (view === "year") return `${cursor.getFullYear()}`;
    if (view === "list") return "Agenda";
    if (view === "board") return "Flow";
    if (view === "cards") return "Up next";
    return `${MONTHS[cursor.getMonth()]} ${cursor.getFullYear()}`;
  })();

  const VIEWS: View[] = ["list", "board", "cards", "week", "month", "quarter", "year"];
  // ON A PHONE, THREE VIEWS AND A "MORE" (2026-10-02, Ryan: "do all 6"). Seven pills scrolled off
  // the right edge of a 390px screen and clipped at "Qua…" in his screenshot. Agenda, Week and
  // Month are the ones a phone uses; Board, Cards, Quarter and Year wait behind More. Whatever view
  // is ACTIVE is always shown, so a saved "board" view does not come back as an unlabelled strip.
  // Desktop keeps all seven; the width check is the same breakpoint the stylesheet uses for the rail.
  const PHONE_VIEWS: View[] = ["list", "week", "month"];
  const [phone, setPhone] = useState(false);
  const [moreViews, setMoreViews] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(max-width: 640px)");
    const apply = () => setPhone(mq.matches);
    apply(); mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);
  const shownViews = !phone || moreViews ? VIEWS : VIEWS.filter((v) => PHONE_VIEWS.includes(v) || v === view);
  // A chip's tap opens the pop-out editor in place (the "same standard as all others" rule) — teleporting to another
  // section on a bare tap is reserved for the aggregates (drop/delivery) that have no single row to edit; each editor
  // still carries a jump link to its full surface. The chip is CalChip, above.
  return (
    <AsyncSection state={board} isEmpty={() => false} errorTitle="Couldn't load the calendar" emptyTitle="Nothing here yet">
      {() => (
    <div className="adm-sec cal">
      {/* "Company calendar" eyebrow cut (2026-07-16, decrowd): a bespoke banner over the header was
          repetition. Since 2026-10-10 Plan has no "Calendar" tab — Plan is the calendar — so this
          header is the one place that names it; the tap-to-edit hint is first-run orientation copy
          (not stated anywhere above), so it stays as its own line. */}
      <SectionHeader label="Calendar" />
      <div className="cal-titlesub">{readOnly ? "everything dated — the whole company, one pane" : "everything dated — tap anything to edit · swipe ‹ › to walk it"}</div>
      {!readOnly && stale > 0 && (
        <div className="cal-nudge">
          <span><b>{stale}</b> post{stale === 1 ? "" : "s"} went past their date unpublished.</span>
          <button type="button" onClick={tidy} disabled={tidying}>{tidying ? "Tidying…" : "Tidy up"}</button>
        </div>
      )}
      {/* Under the title bar while it shows (components/TitleBar, data-compact): the month row steps down under it. */}
      <div ref={stickyRef} className={`cal-sticky${stuck ? " is-stuck" : ""} [.app:has([data-tbar][data-compact])_&]:top-[calc(env(safe-area-inset-top,0px)+44px)]! [.app:has(>.bcast):has([data-tbar][data-compact])_&]:top-11! [html[data-hold-bcast]_.app:has(>.hold-slot[data-hold=bcast]):has([data-tbar][data-compact])_&]:top-11!`}>
        <div className="cal-bar">
          <div className="cal-nav">
            {!FLOW_VIEWS.includes(view) && <button type="button" className="k-icon-btn" onClick={() => nav(-1)} aria-label="Previous"><Icon name="chevronLeft" /></button>}
            <span className="cal-month">{label}</span>
            {!FLOW_VIEWS.includes(view) && <button type="button" className="k-icon-btn" onClick={() => nav(1)} aria-label="Next"><Icon name="chevronRight" /></button>}
          </div>
          <button type="button" className="btn-sec btn-sm" onClick={() => setCur(new Date(now.getFullYear(), now.getMonth(), now.getDate()))}>Today</button>
        </div>
        <div className="cal-views">
          {/* the views are one switch, as Calendar's Day · Week · Month · Year is (the kit's segmented control) */}
          <Segmented label="Calendar view" className="min-w-0" panelId="cal-pane" value={view} onChange={setV} options={shownViews.map((v) => ({ key: v, label: VLABEL[v] }))} />
          {phone && <button type="button" className="btn-ter" aria-expanded={moreViews} onClick={() => setMoreViews((m) => !m)}>{moreViews ? "Fewer" : "More"}</button>}
          <Button type="button" kind="secondary" compact className="ml-auto" onClick={() => setFilterSheet(true)} aria-haspopup="dialog">
            {filter === "all" ? "Filter" : laneFilter ? <><span className="cc-dot" style={{ background: laneFilter.color }} />{laneFilter.label}</> : <><span className="cc-dot" style={{ background: CAT[filter].color }} />{CAT[filter].label}</>}
          </Button>
        </div>
        {filterSheet && (
          <Sheet open onClose={() => setFilterSheet(false)} label="Calendar filters" header={<div style={{ display: "flex", alignItems: "center" }}><div className="prep-sheet-h">Show on the calendar</div></div>}>
            <div className="k-chips">
              <button type="button" className={`k-chip${filter === "all" ? " on" : ""}`} aria-pressed={filter === "all"} onClick={() => { setFilter("all"); setFilterSheet(false); }}>Everything</button>
            </div>
            <div className="dv-sub mt-4 mb-2">By lane</div>
            <div className="k-chips">
              {streams.map((s) => (
                <button key={s.key} type="button" className={`k-chip${filter === `lane:${s.key}` ? " on" : ""}`} aria-pressed={filter === `lane:${s.key}`} onClick={() => { setFilter(`lane:${s.key}`); setFilterSheet(false); }}>
                  <span className="cc-dot" style={{ background: s.color }} />{s.label}
                </button>
              ))}
            </div>
            <div className="dv-sub mt-4 mb-2">By category</div>
            <div className="k-chips">
              {/* lead/pipe never have rows for non-sales roles (loader gates them) — hide the dead chips */}
              {FILTERS.filter((f) => f !== "all" && (canSales || (f !== "lead" && f !== "pipe"))).map((f) => (
                <button key={f} type="button" className={`k-chip${filter === f ? " on" : ""}`} aria-pressed={filter === f} onClick={() => { setFilter(f); setFilterSheet(false); }}>
                  {`${CAT[f].icon} ${CAT[f].label}`}
                </button>
              ))}
            </div>
          </Sheet>
        )}
        {(view === "month" || view === "week") && <div className="cal-dow">{DOW.map((d) => <div key={d} className="cal-dow-c">{d}</div>)}</div>}
      </div>

      {/* ── MONTH ── */}
      {view === "month" && (
        <div className="cal-grid" {...tabPanel("cal-pane", view)}>
          {gridMonth(cursor).map((d) => {
            const k = key(d); const items = byDay[k] || []; const dim = d.getMonth() !== cursor.getMonth();
            return (
              <div key={k} className={`cal-cell${dim ? " dim" : ""}${k === todayKey ? " today" : ""}${over === k ? " over" : ""}${warnDays.has(k) ? " heat" : ""}`}
                onDragOver={(e) => { e.preventDefault(); setOver(k); }} onDragLeave={() => setOver((o) => o === k ? null : o)} onDrop={() => { setOver(null); const dg = dragId.current; dragId.current = null; if (dg) reschedule(dg.kind, dg.id, k); }}>
                <button type="button" className="cal-open" onClick={() => setDayOpen(k)} aria-label={dayWords(d, items, warnDays.has(k), k === todayKey)} />
                <div className="cal-cell-h"><span className="cal-date" aria-hidden="true">{d.getDate()}</span>{!readOnly && <button type="button" className="cal-add hit-44" onClick={(e) => { e.stopPropagation(); setAddDay(k); }} aria-label={`Add on ${longDate(d)}`}>+</button>}</div>
                <div className="cal-marks" aria-hidden="true">
                  {[...new Set(items.map((it) => it.cat))].slice(0, 4).map((c) => <span key={c} className="cal-mark" style={{ background: CAT[c]?.color }} />)}
                  {items.length > 0 && <span className="cal-mark-n">{items.length}</span>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── WEEK ── */}
      {view === "week" && (
        <div className="cal-week" {...tabPanel("cal-pane", view)}>
          {gridWeek(cursor).map((d) => {
            const k = key(d); const items = byDay[k] || [];
            return (
              <div key={k} className={`cal-wrow${k === todayKey ? " today" : ""}${over === k ? " over" : ""}${warnDays.has(k) ? " heat" : ""}`}
                onDragOver={(e) => { e.preventDefault(); setOver(k); }} onDragLeave={() => setOver((o) => o === k ? null : o)} onDrop={() => { setOver(null); const dg = dragId.current; dragId.current = null; if (dg) reschedule(dg.kind, dg.id, k); }}>
                <div className="cal-wday"><button type="button" className="cal-open" onClick={() => setDayOpen(k)} aria-label={dayWords(d, items, warnDays.has(k), k === todayKey)} /><b aria-hidden="true">{DOW[d.getDay()]}</b><span aria-hidden="true">{d.getDate()}</span>{!readOnly && <button type="button" className="cal-add hit-44 wk" onClick={(e) => { e.stopPropagation(); setAddDay(k); }} aria-label={`Add on ${longDate(d)}`}>+</button>}</div>
                <div className="cal-witems">{items.length === 0 ? <span className="cal-wnone">—</span> : items.map((it) => <CalChip readOnly={readOnly} dragRef={dragId} key={`${it.kind}-${it.id}`} it={it} onOpen={() => openItem(it, k)} />)}</div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── LIST / AGENDA ── */}
      {view === "list" && (() => {
        const out: { d: Date; items: Item[] }[] = [];
        for (let dt = new Date(range.start); dt <= range.end; dt.setDate(dt.getDate() + 1)) { const k = key(dt); if (byDay[k]?.length) out.push({ d: new Date(dt), items: byDay[k] }); }
        return (
          <div className="cal-list" {...tabPanel("cal-pane", view)}>
            {out.length === 0 ? <EmptyState title="Nothing scheduled" sub="Nothing in the next three months." /> : out.map(({ d, items }) => {
              const k = key(d);
              return (
                <div key={k} className={`cal-lrow${k === todayKey ? " today" : ""}`}>
                  <div className="cal-ldate"><b>{d.getDate()}</b><span>{DOW[d.getDay()]}</span><span className="cal-lmon">{MON3[d.getMonth()]}</span></div>
                  <div className="cal-litems">{items.map((it) => <CalChip readOnly={readOnly} dragRef={dragId} key={`${it.kind}-${it.id}`} it={it} onOpen={() => openItem(it, k)} />)}</div>
                </div>
              );
            })}
          </div>
        );
      })()}

      {/* ── BOARD — flow kanban by time bucket; drag a card between columns to reschedule ── */}
      {view === "board" && (() => {
        const wk = addDaysKey(todayKey, 7), nx = addDaysKey(todayKey, 14);
        const buckets: Record<string, { k: string; it: Item }[]> = { overdue: [], today: [], week: [], next: [], later: [] };
        for (const { k, it } of flat) {
          if (k < todayKey) { if (!(it.kind === "todo" && it.done)) buckets.overdue.push({ k, it }); }
          else if (k === todayKey) buckets.today.push({ k, it });
          else if (k <= wk) buckets.week.push({ k, it });
          else if (k <= nx) buckets.next.push({ k, it });
          else buckets.later.push({ k, it });
        }
        const fmtK = (k: string) => { const d = new Date(`${k}T00:00:00`); return `${DOW[d.getDay()]} ${MON3[d.getMonth()]} ${d.getDate()}`; };
        const cols: { id: string; label: string; drop: string | null; sub?: string }[] = [
          { id: "overdue", label: "Overdue", drop: null },
          { id: "today", label: "Today", drop: todayKey },
          { id: "week", label: "This week", drop: addDaysKey(todayKey, 1), sub: `drop here → ${fmtK(addDaysKey(todayKey, 1))}` },
          { id: "next", label: "Next week", drop: addDaysKey(todayKey, 8), sub: `drop here → ${fmtK(addDaysKey(todayKey, 8))}` },
          { id: "later", label: "Later", drop: addDaysKey(todayKey, 21), sub: `drop here → ${fmtK(addDaysKey(todayKey, 21))}` },
          { id: "backlog", label: "Unscheduled", drop: "unschedule", sub: "drop a to-do or post here to park it" },
        ];
        // read-only: parked-work management is a manager surface, and "drop here →" hints would lie
        const showCols = readOnly ? cols.filter((c) => c.id !== "backlog").map((c) => ({ ...c, sub: undefined })) : cols;
        return (
          <div className="cal-board" {...tabPanel("cal-pane", view)}>
            {showCols.map((col) => {
              const rows = col.id === "backlog" ? backlogItems.map((it) => ({ k: "", it })) : buckets[col.id];
              return (
                <div key={col.id} className={`bd-col${over === `bd-${col.id}` ? " over" : ""}`}
                  onDragOver={col.drop ? (e) => { e.preventDefault(); setOver(`bd-${col.id}`); } : undefined}
                  onDragLeave={col.drop ? () => setOver((o) => o === `bd-${col.id}` ? null : o) : undefined}
                  onDrop={col.drop ? () => { setOver(null); const dg = dragId.current; dragId.current = null; if (!dg) return; if (col.drop === "unschedule") unschedule(dg.kind, dg.id); else reschedule(dg.kind, dg.id, col.drop!); } : undefined}>
                  <div className="bd-h"><b>{col.label}</b><span className="bd-n">{rows.length}</span></div>
                  {col.sub && <div className="bd-sub">{col.sub}</div>}
                  {rows.length === 0 ? <div className="bd-empty">{col.id === "overdue" ? "nothing slipped" : "clear"}</div> : rows.map(({ k, it }) => (
                    <div key={`${it.kind}-${it.id}-${k}`} className="bd-card">
                      {k && <span className="bd-date">{fmtK(k)}{it.warn ? <> <Icon name="warning" /></> : ""}</span>}
                      <CalChip readOnly={readOnly} dragRef={dragId} it={it} onOpen={() => openItem(it, k || undefined)} />
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        );
      })()}

      {/* ── CARDS — the next two months as detail cards; tap a card to edit in place ── */}
      {view === "cards" && (() => {
        const overdue = flat.filter(({ k, it }) => k < todayKey && !(it.kind === "todo" && it.done));
        const up = flat.filter(({ k }) => k >= todayKey);
        const card = ({ k, it }: { k: string; it: Item }) => {
          const d = new Date(`${k}T00:00:00`);
          return (
            <div key={`${it.kind}-${it.id}-${k}`} className={`calcard${it.done ? " done" : ""}${it.warn ? " warn" : ""}`} style={{ borderLeftColor: CAT[it.cat]?.color }}>
              <div className="calcard-d"><b>{d.getDate()}</b><span>{DOW[d.getDay()]}</span><span>{MON3[d.getMonth()]}</span></div>
              <button type="button" className="calcard-m" onClick={() => { if (!readOnly && isEditable(it.kind)) openItem(it, k); else it.go(); }}>
                <b>{it.title}</b>
                <span>{CAT[it.cat]?.label}{it.meta ? ` · ${it.meta}` : ""}{it.warn ? " · past latest start" : ""}{k === todayKey ? " · today" : ""}</span>
              </button>
              {it.kind === "todo" && it.toggle
                ? <button type="button" className="dv-go" role="checkbox" aria-checked={!!it.done} aria-label={`Done: ${it.title}`} title="Mark done" onClick={() => it.toggle?.()}>{it.done ? <Icon name="check" /> : <Icon name="dotOutline" />}</button>
                : <button type="button" className="dv-go" aria-label={`Open ${it.title}`} title="Open" onClick={() => it.go()}><Icon name="externalLink" /></button>}
            </div>
          );
        };
        return (
          <div className="cal-cards" {...tabPanel("cal-pane", view)}>
            {overdue.length > 0 && <><div className="dv-sub" style={{ marginTop: 12 }}>Overdue · {overdue.length}</div>{overdue.map(card)}</>}
            <div className="dv-sub" style={{ marginTop: 12 }}>Up next</div>
            {up.length === 0 ? <EmptyState title="Nothing coming up" sub="Nothing in the next two months." /> : up.map(card)}
          </div>
        );
      })()}

      {/* ── QUARTER / YEAR (mini-months, tap to open) ── */}
      {(view === "quarter" || view === "year") && (
        <div className={`cal-multi ${view}`} {...tabPanel("cal-pane", view)}>
          {(view === "quarter" ? [0, 1, 2].map((i) => new Date(cursor.getFullYear(), qStart(cursor) + i, 1)) : Array.from({ length: 12 }, (_, i) => new Date(cursor.getFullYear(), i, 1))).map((mDate) => (
            <MiniMonth key={key(mDate)} mDate={mDate} byDay={byDay} todayKey={todayKey} onOpen={() => { setCur(new Date(mDate.getFullYear(), mDate.getMonth(), 1)); setV("month"); }} />
          ))}
        </div>
      )}

      {/* Owner only, and only once there is something to press (OutlookBar says when). A manager's
          line here — "Outlook two-way sync is managed by the owner." — went with the owner's
          not-configured card (2026-10-05): both described a sync that does not exist yet. */}
      {isOwner && <OutlookBar onSynced={reload} />}

      {edit && (edit.kind === "event" || edit.kind === "stop"
        ? <FieldOpSheet kind={edit.kind} id={edit.id} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} onChanged={reload}
            onOpenPrep={() => { try { localStorage.setItem(prepHandoffKey, prepHandoffValue(edit.kind === "stop" ? "stop" : "event", edit.id)); } catch { /* ignore */ } setSection("prep"); setEdit(null); }} />
        : <CalEdit kind={edit.kind} id={edit.id} events={events} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />)}
      {/* THE walkable editor (2026-08-01): one pop-out over the date-sorted spine — ‹ › / arrows /
          swipe move between items with the editor staying open. key= remounts per item so each
          fetch is fresh. Moving on with typed changes unsaved asks first (2026-10-05): the swipe is
          the sheet's own (Sheet `page`), and the ‹ › pill rides inside the sheet so it leaves by the
          same door — it used to listen to the whole screen, so a sideways swipe anywhere, on a chip
          strip or across a field, walked away from an edit and threw it out without a word. */}
      {selIdx != null && spine[selIdx] && (() => {
        const it = spine[selIdx].it;
        const close = () => setSelIdx(null);
        const saved = () => { setSelIdx(null); reload(); };
        const day = new Date(`${spine[selIdx].k}T00:00:00`);
        const walk = { prev: selIdx > 0 ? () => moveSel(-1) : undefined, next: selIdx < spine.length - 1 ? () => moveSel(1) : undefined };
        const walker = spine.length > 1 ? <SwipeNav i={selIdx} n={spine.length} label={`${DOW[day.getDay()]} ${MON3[day.getMonth()]} ${day.getDate()}`} onMove={moveSel} /> : null;
        return it.kind === "event" || it.kind === "stop"
          ? <FieldOpSheet key={`${it.kind}-${it.id}`} kind={it.kind} id={it.id} onClose={close} onSaved={saved} onChanged={reload} page={walk} walker={walker}
              onOpenPrep={() => { try { localStorage.setItem(prepHandoffKey, prepHandoffValue(it.kind === "stop" ? "stop" : "event", it.id)); } catch { /* ignore */ } setSection("prep"); close(); }} />
          : <CalEdit key={`${it.kind}-${it.id}`} kind={it.kind as EditKind} id={it.id} events={events} onClose={close} onSaved={saved} page={walk} walker={walker} />;
      })()}
      {dayOpen && <DayView dayKey={dayOpen} items={byDay[dayOpen] || []} events={events} readOnly={readOnly} onClose={() => setDayOpen(null)} onAdd={() => { const k = dayOpen; setDayOpen(null); setAddDay(k); }} onSaved={reload}
        onEdit={readOnly ? undefined : (it) => { const k = dayOpen; setDayOpen(null); openItem(it, k ?? undefined); }} />}
      {addDay && <AddSheet day={addDay} events={events} onClose={() => setAddDay(null)} onDone={() => { setAddDay(null); reload(); }} setSection={setSection} />}
    </div>
      )}
    </AsyncSection>
  );
}

// Floating ‹ › pill + arrow keys while the walkable editor is open. Portaled to .app (the same host
// Sheet uses) so it joins the root stacking context ABOVE the sheet scrim (z 80 — see the Sheet portal
// note); rendered inside .body it would trap under the nav on iOS. Arrow keys are ignored while typing
// in a field. Rendered INSIDE the editor's sheet (its `walker`), so every move goes through the sheet's
// door: typed changes unsaved ask before the walk throws them away. The swipe is the sheet's own now.
function SwipeNav({ i, n, label, onMove }: { i: number; n: number; label: string; onMove: (d: number) => void }) {
  // The portal's host, read once this is the browser (R17, lib/clientPage) — null on the server and while hydrating.
  const host = useClientValue(() => document.querySelector<HTMLElement>(".app") ?? document.body, null);
  const door = useSheetDoor();
  const move = useEffectEvent((d: number) => (door ? door(() => onMove(d)) : onMove(d)));
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.key === "ArrowLeft") move(-1);
      else if (e.key === "ArrowRight") move(1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  if (!host) return null;
  return createPortal(
    <div className="cal-swipenav" role="group" aria-label="Walk the calendar">
      <button type="button" className="k-icon-btn pri" onClick={() => (door ? door(() => onMove(-1)) : onMove(-1))} disabled={i === 0} aria-label="Previous item"><Icon name="chevronLeft" /></button>
      <span>{label} · {i + 1}/{n}</span>
      <button type="button" className="k-icon-btn pri" onClick={() => (door ? door(() => onMove(1)) : onMove(1))} disabled={i === n - 1} aria-label="Next item"><Icon name="chevronRight" /></button>
    </div>,
    host,
  );
}

// One day, expanded. Tap ANY card — event, truck stop, ops/admin to-do, or content — to EDIT it
// right here. Every edit saves straight back to its source row, so it relates back everywhere that
// row appears (Prep, Studio, My Tasks). The "↗" opens its full prep / run-of-show / studio. Archived
// events show here (and only here) so a removed event is still reachable by opening its day.
function DayView({ dayKey, items, events, readOnly = false, onClose, onAdd, onSaved, onEdit }: { dayKey: string; items: Item[]; events: Ev[]; readOnly?: boolean; onClose: () => void; onAdd: () => void; onSaved: () => void; onEdit?: (it: Item) => void }) {
  const { openRecord } = useRecord();
  const { setSection } = useOperatorSection();
  const [archived, setArchived] = useState<{ id: string; title: string | null; day_label: string | null }[]>([]);
  const [edit, setEdit] = useState<{ kind: EditKind; id: string } | null>(null);
  useEffect(() => {
    if (!supabase) return;
    // Keep the previous list rather than assert this day has nothing archived on it.
    supabase.from("events").select("id, title, day_label").not("archived_at", "is", null).eq("day", dayKey).then(({ data, error }) => { if (!error) setArchived((data as any[]) ?? []); });
  }, [dayKey]);
  const d = new Date(`${dayKey}T00:00:00`);
  const heading = d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const sub: Record<Item["kind"], string> = { event: "event", stop: "on-the-ground op", todo: "to-do", content: "content", task: "task due", brew: "brew day", drop: "pack pickup", delivery: "delivery run", goal: "goal", lead: "booking request", pipe: "pipeline next step", meeting: "meeting" };
  const goTitle: Record<Item["kind"], string> = { event: "Open full prep", stop: "Open full prep", todo: "Open its hub", content: "Open in Brand", task: "Open its hub", brew: "Open Production", drop: "Open Live Ops", delivery: "Open Live Ops", goal: "Open Goals", lead: "Open Leads", pipe: "Open the pipeline", meeting: "Open in Notes" };
  const clash = items.some((i) => i.kind === "event") && items.some((i) => i.kind === "stop");
  const brewLate = items.some((i) => i.warn);
  return (
    <>
    <Sheet open onClose={onClose} label="Calendar day" header={<div style={{ display: "flex", alignItems: "center" }}><b style={{ fontFamily: "var(--sans)", fontSize: 15 }}>{heading}</b><CloseButton onClick={onClose} /></div>}>
          {items.length === 0 && archived.length === 0 && <EmptyState title="Nothing scheduled this day" sub="Tap Add to put something here." />}
          {clash && <div className="dv-heads">Heads up: event + truck stop share this day.</div>}
          {brewLate && <div className="dv-heads">Heads up: a brew here is past its latest start.</div>}
          <div className="dv-list">
            {items.map((it) => readOnly ? (
              // crew read-only: the day sheet IS the destination for most rows — no edit affordances.
              // An event or a stop is the exception (2026-10-04): a server tapping "Greenville Fit
              // Fest" here ended on a row that did nothing. It opens the record now, which shows what
              // the crew needs (where, the brief, the checklist) and offers only the writes their
              // role may make (lib/roles canOf).
              <div key={`${it.kind}-${it.id}`} className={`dv-row${it.done ? " done" : ""}`} style={{ ["--c" as string]: CAT[it.cat]?.color }}>
                <span className="dv-dot" style={{ background: CAT[it.cat]?.color }} />
                {(it.kind === "event" || it.kind === "stop") ? (
                  <button type="button" className="dv-main dv-tap" onClick={() => openRecord(it.kind as "event" | "stop", it.id)}>
                    <b>{it.title}</b><span>{CAT[it.cat]?.label}{it.meta ? ` · ${it.meta}` : ` · ${sub[it.kind]}`}{it.warn ? " · past latest start" : ""}</span>
                  </button>
                ) : (
                  <span className="dv-main"><b>{it.title}</b><span>{CAT[it.cat]?.label}{it.meta ? ` · ${it.meta}` : ` · ${sub[it.kind]}`}{it.warn ? " · past latest start" : ""}</span></span>
                )}
              </div>
            ) : !isEditable(it.kind) ? (
              // read-only rollup (brew / drop / delivery) — the rows live on their own surface; tap through
              <div key={`${it.kind}-${it.id}`} className="dv-row" style={{ ["--c" as string]: CAT[it.cat]?.color }}>
                <span className="dv-dot" style={{ background: CAT[it.cat]?.color }} />
                <button type="button" className="dv-main dv-tap" onClick={() => { it.go(); onClose(); }}>
                  <b>{it.title}</b><span>{CAT[it.cat]?.label} · {sub[it.kind]}{it.warn ? " · past latest start" : ""} · tap to open</span>
                </button>
              </div>
            ) : (
              <div key={`${it.kind}-${it.id}`} className={`dv-row${it.done ? " done" : ""}`} style={{ ["--c" as string]: CAT[it.cat]?.color }}>
                <span className="dv-dot" style={{ background: CAT[it.cat]?.color }} />
                {/* every editable kind edits in place — tap the card to open its editor (the
                    walkable one when the calendar provides onEdit; local fallback otherwise) */}
                <button type="button" className="dv-main dv-tap" onClick={() => { if (onEdit) onEdit(it); else setEdit({ kind: it.kind as EditKind, id: it.id }); }}>
                  <b>{it.title}</b><span>{CAT[it.cat]?.label}{it.meta ? ` · ${it.meta}` : ` · ${sub[it.kind]}`} · tap to edit</span>
                </button>
                {it.kind === "todo"
                  ? <button type="button" className="dv-go" title="Mark done" onClick={() => it.toggle?.()}>{it.done ? <Icon name="check" /> : <Icon name="dotOutline" />}</button>
                  : <button type="button" className="dv-go" title={goTitle[it.kind]} onClick={() => { it.go(); onClose(); }}><Icon name="externalLink" /></button>}
              </div>
            ))}
            {archived.length > 0 && (
              <>
                <div className="dv-sub">Removed (archived)</div>
                {archived.map((a) => (
                  <div key={a.id} className="dv-row arch"><span className="dv-dot" style={{ background: "#9a8f7c" }} /><span className="dv-main"><b>{a.title || a.day_label || "Event"}</b><span>archived — no longer on the calendar</span></span></div>
                ))}
              </>
            )}
          </div>
          {!readOnly && <div className="prod-actions" style={{ marginTop: 14 }}><span /><button type="button" className="btn-pri" onClick={onAdd}>+ Add to this day</button></div>}
    </Sheet>
    {edit && (edit.kind === "event" || edit.kind === "stop"
      ? <FieldOpSheet kind={edit.kind} id={edit.id} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); onSaved(); }} onChanged={onSaved}
          onOpenPrep={() => { try { localStorage.setItem(prepHandoffKey, prepHandoffValue(edit.kind === "stop" ? "stop" : "event", edit.id)); } catch { /* ignore */ } setSection("prep"); setEdit(null); onClose(); }} />
      : <CalEdit kind={edit.kind} id={edit.id} events={events} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); onSaved(); }} />)}
    </>
  );
}

// Polymorphic in-place editor for ANY calendar card. It dispatches on `kind` to read + write the one
// source row that backs the chip — events / stops / todos / content_items — so the calendar is a true
// command surface over the database, not a copy. The "Link to event" control on to-dos and content
// writes the foreign key that relates those rows back to an event. Reachable wherever the item shows.
const SRC: Record<EditKind, { table: string; nameCol: string; dateCol: string; dateIsTimestamp: boolean; defTime: string; noun: string }> = {
  event:   { table: "events",           nameCol: "title",       dateCol: "day",           dateIsTimestamp: false, defTime: "11:00", noun: "event" },
  stop:    { table: "stops",            nameCol: "name",        dateCol: "starts_at",     dateIsTimestamp: true,  defTime: "11:00", noun: "truck stop" },
  todo:    { table: "todos",            nameCol: "title",       dateCol: "due_on",        dateIsTimestamp: false, defTime: "09:00", noun: "to-do" },
  content: { table: "content_items",    nameCol: "title",       dateCol: "scheduled_for", dateIsTimestamp: true,  defTime: "09:00", noun: "content" },
  task:    { table: "event_tasks",      nameCol: "label",       dateCol: "due_at",        dateIsTimestamp: true,  defTime: "23:59", noun: "task" },
  // 2026-08-01 (every-item-edits round). Name+date edit in place; lifecycle stays on each row's own
  // surface (brew status transitions carry side-effect fields, goal hit/missed lives on Goals) —
  // the editor's jump link takes you there in one tap.
  brew:    { table: "brew_batches",     nameCol: "recipe_name", dateCol: "brew_date",     dateIsTimestamp: false, defTime: "09:00", noun: "brew" },
  goal:    { table: "goals",            nameCol: "title",       dateCol: "due_date",      dateIsTimestamp: false, defTime: "09:00", noun: "goal" },
  lead:    { table: "booking_requests", nameCol: "name",        dateCol: "event_date",    dateIsTimestamp: false, defTime: "09:00", noun: "lead" },
  pipe:    { table: "opportunities",    nameCol: "next_step",   dateCol: "next_step_at",  dateIsTimestamp: true,  defTime: "09:00", noun: "pipeline step" },
  meeting: { table: "meeting_notes",    nameCol: "title",       dateCol: "met_on",        dateIsTimestamp: false, defTime: "09:00", noun: "meeting" },
};
// Stage/status vocabularies mirrored from each kind's own surface (PipelinePanel STAGES, Bookings
// STATUSES) so the calendar's quick editor and the full surface can never offer different words.
const PIPE_STAGES: { key: string; label: string }[] = [
  { key: "lead", label: "Lead" }, { key: "warm", label: "Warm" }, { key: "sampled", label: "Sampled" },
  { key: "pilot", label: "Pilot" }, { key: "live", label: "Live" }, { key: "expand", label: "Expand" }, { key: "lost", label: "Lost" },
];
const LEAD_STATUSES = ["new", "contacted", "booked", "declined"] as const;
// What CalEdit's Save writes, across its kinds — the fields whose change is unsaved. A key a kind does
// not have reads as blank both ways and never counts.
const CAL_SAVES = ["title", "label", "recipe_name", "name", "next_step", "due_on", "scheduled_for", "due_at", "brew_date", "due_date", "event_date", "next_step_at", "met_on",
  "category", "event_id", "status", "batch_gal", "stage", "done"] as const;

function CalEdit({ kind, id, events, onClose, onSaved, page, walker }: {
  kind: EditKind; id: string; events: Ev[]; onClose: () => void; onSaved: () => void;
  /** The calendar's walk (see the walkable editor above). */
  page?: { prev?: () => void; next?: () => void };
  walker?: ReactNode;
}) {
  const confirm = useConfirm();
  const { toast } = useAppStable();
  // events + stops route to FieldOpSheet (the one quick editor) before reaching here — CalEdit
  // handles every other kind: todo / content / task / brew / goal / lead / pipe / meeting.
  const cfg = SRC[kind];
  const { setSection } = useOperatorSection();
  const [f, setF] = useState<any | null>(null);
  // The row as loaded: what "unsaved" is measured against (lib/formGuard edited).
  const [loaded, setLoaded] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
  const sel = kind === "todo" ? "title, due_on, category, event_id, done"
    : kind === "content" ? "title, scheduled_for, status, event_id"
    : kind === "task" ? "label, due_at, done, event_id, stop_id, meeting_note_id, goal_id"
    : kind === "brew" ? "recipe_name, brew_date, batch_gal, status"
    : kind === "goal" ? "title, due_date, status, horizon"
    : kind === "lead" ? "name, event_date, status"
    : kind === "pipe" ? "next_step, next_step_at, stage, vendors(name)"
    : "title, met_on";   // meeting
  // `data ?? {}` made f TRUTHY on a failed read, so the `if (!f)` guard below passed and the form
  // rendered with every field blank. save() then wrote those blanks — name, date, status, event
  // link — over a row that was fine. A read failure must never become a write. f stays null.
  const [loadFailed, setLoadFailed] = useState(false);
  useEffect(() => {
    if (!supabase) return;
    anyTable(supabase, cfg.table).select(sel).eq("id", id).maybeSingle().then(({ data, error }) => {
      if (error) { setLoadFailed(true); setF(null); return; }
      setLoadFailed(false); setF(data ?? {}); setLoaded(data ?? {});
    });
  }, [cfg.table, sel, id]);
  const set = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }));
  const localDate = (iso: string) => etDayKey(new Date(iso));   // its Eastern day (R33 — FE11-06)
  // a date input <-> the source column, preserving the existing time-of-day on timestamp columns
  const dateVal = !f ? "" : cfg.dateIsTimestamp ? (f[cfg.dateCol] ? localDate(f[cfg.dateCol]) : "") : (f[cfg.dateCol] || "");
  const onDate = (v: string) => {
    if (!cfg.dateIsTimestamp) { set(cfg.dateCol, v || null); return; }
    if (!v) { set(cfg.dateCol, null); return; }
    const old = f[cfg.dateCol] ? new Date(f[cfg.dateCol]) : null;
    const hh = old ? etClockHm(old) : cfg.defTime;
    set(cfg.dateCol, etInstantIso(v, hh));
  };
  // pipe's "name" is the next step (an account with no next step yet is a valid row), and brew /
  // lead / meeting names are nullable in their own tables — blank saves null there, so a date-only
  // edit on an unnamed row is never blocked. The task/todo/content/goal engines require real names.
  const nameRequired = kind === "todo" || kind === "content" || kind === "task" || kind === "goal";
  const save = async () => {
    if (!supabase || !f || loadFailed) return;   // never save a form built from a read that failed
    if (nameRequired && isBlank(f[cfg.nameCol])) return;   // require a real name — no generic-placeholder fallback
    setSaving(true);
    const name = (f[cfg.nameCol] || "").trim();
    if (kind === "task") {
      // ONE write path (lib/tasks) — done carries done_at/done_by bookkeeping a raw update would miss
      const r = await updateTask("event", id, { title: name, dueISO: f.due_at || null, done: !!f.done });
      if (r.error) { toast(`Couldn't save the task — ${plainFailure(r.error)}`, "error"); setSaving(false); return; }
    } else {
      const patch: any = { [cfg.nameCol]: name || null, [cfg.dateCol]: f[cfg.dateCol] || null };
      if (kind === "todo") { patch.category = f.category || "ops"; patch.event_id = f.event_id || null; }
      else if (kind === "content") { patch.status = f.status || "scheduled"; patch.event_id = f.event_id || null; }
      else if (kind === "brew") patch.batch_gal = Math.max(1, Number(f.batch_gal) || 1);
      else if (kind === "lead") patch.status = f.status || "new";
      else if (kind === "pipe") patch.stage = f.stage || "lead";
      if (kind === "meeting" && !patch.met_on) delete patch.met_on;   // met_on is NOT NULL — clearing keeps the old date
      // The editor closes on a save that landed (R12b, F4): it closed on a refusal too, the change gone without a word.
      if (!wrote(await anyTable(supabase, cfg.table).update(patch).eq("id", id), toast, "Couldn't save it")) { setSaving(false); return; }
    }
    setSaving(false); onSaved();
  };
  // "Remove" — only where the calendar is the right authority: delete a to-do, unschedule content.
  // Everything else (brews, goals, leads, pipeline, meetings, tasks) has its own lifecycle on its
  // own surface — the jump link below is the door; a delete button here would be a foot-gun.
  const removable = kind === "todo" || kind === "content";
  const remove = async () => {
    if (!supabase || !removable) return;
    if (!(await confirm(kind === "content"
      ? { title: "Unschedule this from the calendar?", body: "It stays in Brand.", confirmLabel: "Unschedule" }
      : { title: "Delete this to-do?", confirmLabel: "Delete", danger: true }))) return;
    setSaving(true);
    if (kind === "todo") { const r = await deleteTask("todo", id); if (r.error) { toast(`Couldn't delete the to-do — ${plainFailure(r.error)}`, "error"); setSaving(false); return; } }   // ONE write path (lib/tasks)
    else if (!wrote(await supabase.from("content_items").update({ scheduled_for: null }).eq("id", id), toast, "Couldn't unschedule it")) { setSaving(false); return; }
    setSaving(false); onSaved();
  };
  if (!f) return null;
  const linkable = kind === "todo" || kind === "content";
  // The interoperability door: every kind's editor carries a one-tap jump to its full surface.
  const jump = (() => {
    const close = onClose;
    const goGoals = () => { setSection("command"); scrollToAnchor("goals"); close(); };
    // Was `prep(key)` with the key spelled at each call site — which is how line 578 came to write
    // "event:<id>" while 567 and 698 wrote a bare id, in this same file. Takes the pair now.
    const prep = (k: "event" | "stop", id: string) => { try { localStorage.setItem(prepHandoffKey, prepHandoffValue(k, id)); } catch { /* ignore */ } setSection("prep"); close(); };
    if (kind === "content") return { label: "Open full editor in Brand", go: () => { setSection("studio"); close(); } };
    if (kind === "brew") return { label: "Open in Production", go: () => { setSection("brew"); close(); } };
    if (kind === "goal") return { label: "Open Goals", go: goGoals };
    if (kind === "lead") return { label: "Open Leads", go: () => { goPlanTab("leads", { setSection }); close(); } };
    if (kind === "pipe") return { label: "Open the pipeline board", go: () => { goPlanTab("leads", { setSection, anchor: "pipeline-board" }); close(); } };
    if (kind === "meeting") return { label: "Open in Notes", go: () => { setSection("notes"); close(); } };
    if (kind === "task") {
      if (f.event_id) return { label: "Open its event prep", go: () => prep("event", String(f.event_id)) };
      if (f.stop_id) return { label: "Open its stop prep", go: () => prep("stop", String(f.stop_id)) };
      if (f.meeting_note_id) return { label: "Open in Notes", go: () => { setSection("notes"); close(); } };
      if (f.goal_id) return { label: "Open Goals", go: goGoals };
    }
    return null;
  })();
  return (
    <>
    <Sheet open onClose={onClose} className="dp-form" label="Edit calendar item" dirty={edited(f, loaded, CAL_SAVES)} page={page} header={<div style={{ display: "flex", alignItems: "center" }}><b style={{ fontFamily: "var(--sans)", fontSize: 15 }}>{`Edit ${cfg.noun}`}</b><CloseButton onClick={onClose} /></div>}>
          {kind === "pipe" && f.vendors?.name && <div className="dv-sub" style={{ marginBottom: 6 }}>Account · {f.vendors.name}</div>}
          <input aria-label={kind === "pipe" ? "Next step" : `${cfg.noun[0].toUpperCase() + cfg.noun.slice(1)} name`} className="note-in" value={f[cfg.nameCol] ?? ""} onChange={(e) => set(cfg.nameCol, e.target.value)} placeholder={kind === "pipe" ? "Next step — e.g. send the proposal" : `${cfg.noun[0].toUpperCase() + cfg.noun.slice(1)} name`} autoFocus />
          <div className="prod-grid" style={{ marginTop: 10 }}>
            <label className="prod-f"><span>{kind === "pipe" ? "Next step by" : kind === "meeting" ? "Met on" : kind === "task" ? "Due" : "Date"}</span><input type="date" value={dateVal} onChange={(e) => onDate(e.target.value)} /></label>
            {kind === "todo" && (
              <label className="prod-f"><span>Category</span>
                <select value={f.category ?? "ops"} onChange={(e) => set("category", e.target.value)}>
                  <option value="admin">Admin</option><option value="ops">Ops</option><option value="event">Events</option><option value="content">Content</option>
                </select>
              </label>
            )}
            {kind === "content" && (
              <label className="prod-f"><span>Status</span>
                <select value={f.status ?? "scheduled"} onChange={(e) => set("status", e.target.value)}>
                  <option value="draft">Draft</option><option value="review">In review</option><option value="changes">Changes</option><option value="approved">Approved</option><option value="scheduled">Scheduled</option><option value="published">Published</option>
                </select>
              </label>
            )}
            {kind === "lead" && (
              <label className="prod-f"><span>Status</span>
                <select value={f.status ?? "new"} onChange={(e) => set("status", e.target.value)}>
                  {LEAD_STATUSES.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
                </select>
              </label>
            )}
            {kind === "pipe" && (
              <label className="prod-f"><span>Stage</span>
                <select value={f.stage ?? "lead"} onChange={(e) => set("stage", e.target.value)}>
                  {PIPE_STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                </select>
              </label>
            )}
            {kind === "brew" && (
              <label className="prod-f"><span>Gallons</span>
                <input type="number" min={1} step={1} value={f.batch_gal ?? 1} onChange={(e) => set("batch_gal", e.target.value)} />
              </label>
            )}
            {kind === "task" && (
              <label className="prod-f"><span>Done</span>
                <select value={f.done ? "1" : "0"} onChange={(e) => set("done", e.target.value === "1")}>
                  <option value="0">Open</option><option value="1">Done</option>
                </select>
              </label>
            )}
          </div>
          {linkable && (
            <label className="prod-f" style={{ marginTop: 8 }}><span>Link to event</span>
              <select value={f.event_id ?? ""} onChange={(e) => set("event_id", e.target.value || null)}>
                <option value="">None</option>
                {events.map((ev) => <option key={ev.id} value={ev.id}>{ev.title || ev.day_label || "Event"}</option>)}
              </select>
            </label>
          )}
          {jump && <LeaveButton className="btn-ter mt-2.5" onClick={jump.go}>{jump.label} <Icon name="externalLink" /></LeaveButton>}
          <div className="prod-actions" style={{ marginTop: 14, justifyContent: "space-between" }}>
            {removable ? <button type="button" className="note-arch" onClick={remove} disabled={saving}>{kind === "content" ? "Unschedule" : "Delete"}</button> : <span />}
            <div style={{ display: "flex", gap: 8 }}>
              <LeaveButton className="note-arch" onClick={onClose}>Cancel</LeaveButton>
              <button type="button" className="btn-pri" onClick={save} disabled={saving || (nameRequired && isBlank(f[cfg.nameCol]))}>{saving ? "Saving…" : "Save"}</button>
            </div>
          </div>
    {walker}
    </Sheet>
    </>
  );
}

function MiniMonth({ mDate, byDay, todayKey, onOpen }: { mDate: Date; byDay: Record<string, Item[]>; todayKey: string; onOpen: () => void }) {
  const days = gridMonth(mDate);
  return (
    <button type="button" className="mini-m" onClick={onOpen}
      aria-label={(() => { const n = days.filter((d) => d.getMonth() === mDate.getMonth()).reduce((s, d) => s + (byDay[key(d)]?.length ?? 0), 0); return `${MONTHS[mDate.getMonth()]} — ${n === 0 ? "nothing on it" : `${n} ${n === 1 ? "thing" : "things"}`}`; })()}>
      <div className="mini-h" aria-hidden="true">{MONTHS[mDate.getMonth()]}</div>
      <div className="mini-grid" aria-hidden="true">
        {days.map((d) => {
          const k = key(d); const items = byDay[k] || []; const dim = d.getMonth() !== mDate.getMonth();
          const cats = Array.from(new Set(items.map((i) => i.cat))).slice(0, 3);
          return (
            <div key={k} className={`mini-d${dim ? " dim" : ""}${k === todayKey ? " today" : ""}`}>
              <span>{d.getDate()}</span>
              {items.length > 0 && <span className="mini-dots">{cats.map((c) => <i key={c} style={{ background: CAT[c]?.color }} />)}</span>}
            </div>
          );
        })}
      </div>
    </button>
  );
}

// Owner-only Outlook sync control.
// SYNC STAYS, CONNECTING MOVED (2026-10-06, the settings round). Connect and Disconnect change how
// the calendar works, so they live in Settings › Integrations › Outlook (components/OutlookConnect),
// which reads the same status. What stays here is what you do to this calendar — Sync now — and one
// line to where Outlook is connected. Microsoft's consent screen sends the browser back to that panel.
function OutlookBar({ onSynced }: { onSynced: () => void }) {
  const status = useOutlookStatus();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const sync = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await authedFetch("/api/outlook/sync", { method: "POST" });
      const j = await r.json();
      setMsg(j.ok ? `Synced — ${j.note}.` : (j.error || "Sync failed."));
      if (j.ok) { onSynced(); status.reload(); }
    } catch { setMsg("Couldn't reach the server — try again."); }
    setBusy(false);
  };

  // NOT CONFIGURED SHOWS NOTHING HERE (2026-10-05). It was a card, then (2026-10-01) a quiet line
  // with a NOT CONFIGURED badge, under every calendar the owner opened — and Ryan's screenshot of
  // the agenda still ended on it: a status he cannot change, about a developer's task, between the
  // calendar and the rest of the screen. Settings › Integrations is that status's one home and still
  // says it ("needs the one-time Microsoft app setup"). The bar comes back the moment it has
  // something to press: the line to Connect, once the server is set up; Sync now, once connected.
  const st = status.data;
  if (!st || !st.configured) return null;
  return (
    <div className="ol-bar">
      <div className="ol-top"><span className="ol-i"><Icon name="calendar" /></span><b>Outlook sync</b>
        {st.connected ? <span className="k-tag ok ml-auto">Connected</span> : <span className="k-tag ml-auto">Not connected</span>}
      </div>
      {st.connected && (
        <>
          <div className="ol-note">{outlookLine(st)}</div>
          <div className="ol-acts">
            <Button type="button" kind="secondary" compact onClick={sync} disabled={busy}>{busy ? "Syncing…" : "Sync now"}</Button>
          </div>
        </>
      )}
      {msg && <Said className="ol-msg">{msg}</Said>}
      <GoLine to="settings" anchor="set-outlook">Outlook</GoLine>
    </div>
  );
}

function AddSheet({ day, events, onClose, onDone }: { day: string; events: Ev[]; onClose: () => void; onDone: () => void; setSection: (s: any) => void }) {
  const [kind, setKind] = useState<"todo" | "event" | "stop">("todo");
  const [title, setTitle] = useState(""); const [cat, setCat] = useState("ops"); const [eventId, setEventId] = useState(""); const [where, setWhere] = useState("");
  // THE PLACE IS PICKED (2026-10-05, the form audit, part 4 — components/VenuePick). A stop's
  // "Where" was matched against the vendor book on Add: the same name linked, a look-alike asked, and
  // anything else went into the book as a pending vendor — words became a vendor because Add was
  // pressed. An event here had no place at all. Both pick the venue now, and the stop takes the
  // venue's address and pin with it; a place not in the book is added from the pick, by name.
  const [venueId, setVenueId] = useState<string | null>(null);
  const [address, setAddress] = useState("");
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const onVenue = (fill: VenueFill) => {
    setVenueId(fill.text.vendor_id);
    if (fill.text.name !== undefined) setTitle(fill.text.name);
    if (fill.text.location_text !== undefined) setWhere(fill.text.location_text);
    if (fill.text.address !== undefined) setAddress(fill.text.address);
    if (fill.pin !== undefined) setPin(fill.pin);
  };
  const save = async () => {
    if (!supabase || !title.trim() || busy) return;
    setBusy(true); setErr(null);
    const { data: { user } } = await supabase.auth.getUser();
    let error: string | null = null;
    if (kind === "todo") error = (await createTodo({ title: title.trim(), category: cat, dueOn: day, eventId: eventId || null, createdBy: user?.id ?? null })).error ?? null;   // ONE write path (lib/tasks)
    // local wall-clock 11am — a fixed -04:00 offset lands at 10am all winter
    else if (kind === "stop") {
      const r = await supabase.from("stops").insert({ name: title.trim(), location_text: where.trim() || null, address: address.trim() || null, lat: pin?.lat ?? null, lng: pin?.lng ?? null,
        starts_at: new Date(`${day}T11:00:00`).toISOString(), status: "upcoming", sort: 0, vendor_id: venueId });
      error = r.error ? plainFailure(r.error) : null;
    }
    else {
      const r = await supabase.from("events").insert({ title: title.trim(), day, category: cat === "content" ? "event" : cat, location_text: where.trim() || null, vendor_id: venueId });
      error = r.error ? plainFailure(r.error) : null;
    }
    setBusy(false);
    // A refused add stays open with what was typed, and says why — it used to close as if it had worked.
    if (error) { setErr(`Couldn't add it — ${plainFailure(error)}`); return; }
    onDone();
  };
  return (
    // The day said in words under the kinds, not as "2026-09-27" squeezed beside them: at phone width
    // the three tabs broke over two lines each ("To-" / "do") to make room for it.
    <Sheet open onClose={onClose} label="Add to the calendar" dirty={!!(title.trim() || where.trim() || address.trim() || venueId)} header={<div className="flex items-center gap-2"><Segmented label="What to add" kind="choice" value={kind} onChange={setKind} options={[{ key: "todo", label: "To-do" }, { key: "stop", label: <><Icon name="truck" /> Truck stop</> }, { key: "event", label: "Event" }]} /><CloseButton onClick={onClose} /></div>}>
          <div className="dp-hint" style={{ marginTop: 0, marginBottom: 8 }}>{`For ${dayWithDate(day) || day}`}</div>
          <input className="note-in" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kind === "todo" ? "What needs doing?" : kind === "stop" ? "Stop name — e.g. Saturday Market" : "Event name"} aria-label={kind === "todo" ? "What needs doing" : kind === "stop" ? "Stop name" : "Event name"} autoFocus />
          {kind !== "todo" && (
            <>
              <VenuePick kind={kind} source="the calendar quick-add" onChange={onVenue} style={{ marginTop: 10 }}
                rec={{ vendor_id: venueId, name: title, location_text: where, address, lat: pin?.lat ?? null, lng: pin?.lng ?? null }} />
              <label className="prod-f" style={{ marginTop: 10 }}><span>Where</span><input value={where} onChange={(e) => setWhere(e.target.value)} placeholder="A place name — or an address" /></label>
            </>
          )}
          {kind === "stop" ? (
            <div className="dp-hint" style={{ marginTop: 8 }}>Lands on this day&apos;s route at 11am (edit the time later).{venueId ? "" : " Add the address in the stop's editor to pin it on the map."}</div>
          ) : (
            <div className="prod-grid" style={{ marginTop: 10 }}>
              <label className="prod-f"><span>Category</span>
                <select value={cat} onChange={(e) => setCat(e.target.value)}>
                  <option value="admin">Admin</option><option value="ops">Ops</option><option value="event">Events</option>{kind === "todo" && <option value="content">Content</option>}
                </select>
              </label>
              {kind === "todo" && (
                <label className="prod-f"><span>Link to event (optional)</span>
                  <select value={eventId} onChange={(e) => setEventId(e.target.value)}><option value="">None</option>{events.map((ev) => <option key={ev.id} value={ev.id}>{ev.title || ev.day_label}</option>)}</select>
                </label>
              )}
            </div>
          )}
          {err && <p className="lp-ask" role="alert" style={{ marginTop: 10 }}>{err}</p>}
          <div className="prod-actions" style={{ marginTop: 14 }}>
            <LeaveButton className="note-arch" onClick={onClose}>Cancel</LeaveButton>
            <button type="button" className="btn-pri" onClick={() => save()} disabled={!title.trim() || busy}>{busy ? "Adding…" : "Add"}</button>
          </div>
    </Sheet>
  );
}
