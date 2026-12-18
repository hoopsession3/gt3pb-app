// MEETING INTELLIGENCE, THE DETERMINISTIC READER (0485). Notes pasted from a meeting — headings and bullets, the way
// people actually type them — become items to review: tasks, open questions, decisions, requirements, dependencies,
// contacts and next actions, each with the topic it touches (permitting, food handling, commissary, equipment, staffing,
// POS, commercial…) and a first guess at how far it can be trusted. Nothing is saved from here: the review step decides.
//
// Same text in, same items out — no model, no network, no clock (the year for a bare "12/20" is the caller's). The paid
// path (a model reading free prose) stays behind the governed inference gateway (lib/aiGateway: spend paused,
// AI_SPEND_PAUSED); `Extractor` is the one shape both answer in, so the review step never knows which one read the notes.
import type { FactKind, Provenance, Topic } from "./dealFacts";
import { parseProse, parseSpans, proseText } from "./prose";

export type ItemKind = FactKind | "task" | "note";
export type ParsedItem = {
  /** Stable within one parse: the line it came from. */
  id: string; line: number; kind: ItemKind; text: string; topic: Topic | null; provenance: Provenance;
  due_on: string | null; who: string | null; done: boolean; url: string | null;
  /** Lines indented under the item (its own detail — never another item's, never the whole note). */
  detail: string | null;
};
export type Parsed = { title: string | null; met_on: string | null; items: ParsedItem[] };
/** Both readers answer in this shape (the deterministic one here; a governed model's, when spend is turned on). */
export type Extractor = (text: string, ctx: { year: number }) => Promise<Parsed>;
export const deterministicExtractor: Extractor = async (text, ctx) => parseMeetingNotes(text, ctx);

// A heading decides what the bullets under it are, until the next heading.
const SECTION: [RegExp, ItemKind][] = [
  [/\b(action items?|actions|to ?dos?|tasks?|follow[- ]?ups?|owners?)\b/i, "task"],
  [/\b(next steps?|next actions?)\b/i, "next_action"],
  [/\b(open questions?|questions?|unknowns?|to confirm|tbd)\b/i, "question"],
  [/\b(decisions?|decided|agreed|agreements?)\b/i, "decision"],
  [/\b(requirements?|needs|must haves?|asks|scope)\b/i, "requirement"],
  [/\b(dependenc(y|ies)|blockers?|risks?|waiting on|prereq(uisite)?s?)\b/i, "dependency"],
  [/\b(attendees|contacts?|people|who was there|present)\b/i, "contact"],
];
// What a line says about itself (checked before its section).
const INLINE: [RegExp, ItemKind][] = [
  [/^(todo|to do|action|ai|task)\s*[:\-–]/i, "task"],
  [/^\[ ?\]\s*/, "task"],
  [/^\[x\]\s*/i, "task"],
  [/^(q|question|open)\s*[:\-–]/i, "question"],
  [/^(decision|decided|agreed)\s*[:\-–]/i, "decision"],
  [/^(req|requirement|need|must)\s*[:\-–]/i, "requirement"],
  [/^(dependency|depends on|blocked by|blocker|waiting on|risk)\s*[:\-–]?/i, "dependency"],
  [/^(next|next step)\s*[:\-–]/i, "next_action"],
];
const TOPIC_WORDS: [Topic, RegExp][] = [
  ["permitting", /\b(permit(s|ting)?|licen[cs]e[sd]?|health (dept|department|inspector)|inspection|zoning|certificate of occupancy|fire marshal)\b/i],
  ["food_handling", /\b(food (handler|handling|safety)|servsafe|allergen(s)?|temperature log|hot hold|cold hold|haccp|sanit(ize|ation))\b/i],
  ["commissary", /\b(commissary|prep kitchen|shared kitchen|commercial kitchen)\b/i],
  ["pos", /\b(pos|point of sale|square|toast|clover|register|card reader|payments? (system|terminal))\b/i],
  ["staffing", /\b(staff(ing)?|barista(s)?|hire|hiring|shift(s)?|labor|labour|employee(s)?|crew|schedule[sd]? people)\b/i],
  ["equipment", /\b(equipment|espresso|grinder|fridge|refrigerat\w*|cooler|freezer|nitro|kegerator|keg(s)?|blender|oven|induction|sink|ice machine|dishwasher)\b/i],
  ["commercial", /\b(rev(enue)? ?share|rent|lease|pricing|price(s)?|contract|terms?|fee(s)?|commission|margin(s)?|minimum(s)?|invoice|deposit|split|%)\b/i],
  ["facility", /\b(space|layout|sq ?ft|square feet|counter|build[- ]?out|electrical|plumbing|venting|footprint|seating|signage)\b/i],
  ["menu", /\b(menu|drink(s)?|bowl(s)?|broth|cold brew|smoothie(s)?|grab[- ]and[- ]go|catering|subscription(s)?|pre[- ]?order(s)?)\b/i],
];
const BULLET = /^\s*(?:[-*•‣◦·]|\d{1,2}[.)]|[a-z][.)])\s+/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** A line that is a heading: markdown (#) or a bold line (**x**) — read by lib/prose, the house's one markdown parser — or a
 *  short line ending in a colon with nothing after it, a short line in capitals, or a short line naming a section. */
export function headingOf(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  const blocks = parseProse(s);
  if (blocks.length === 1 && blocks[0].kind === "h") return proseText(blocks).replace(/[:]+$/g, "").trim() || null;
  const spans = parseSpans(s.replace(/:$/, ""));
  if (spans.length === 1 && spans[0].kind === "bold") return spans[0].text.replace(/:$/, "").trim() || null;
  if (!BULLET.test(raw) && /^[^.!?]{2,60}:$/.test(s)) return s.slice(0, -1).trim();
  if (!BULLET.test(raw) && s.length <= 40 && /^[A-Z0-9 &/'-]+$/.test(s) && /[A-Z]{3}/.test(s)) return s;
  // A short plain line that names a section ("Next steps", "Notes") is one too.
  if (!BULLET.test(raw) && s.length <= 40 && !/[.!?,;]$/.test(s) && (SECTION.some(([re]) => re.test(s)) || /^(notes?|summary|agenda|discussion|background|other|misc)$/i.test(s))) return s;
  return null;
}

/** A calendar day a line names: 2026-12-20, 12/20(/2026), Dec 20(, 2026). A bare month/day takes `year`. */
export function dayIn(s: string, year: number): string | null {
  const pad = (n: number) => String(n).padStart(2, "0");
  const ok = (y: number, m: number, d: number) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 2000 && y <= 2100 ? `${y}-${pad(m)}-${pad(d)}` : null);
  const iso = /\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/.exec(s);
  if (iso) return ok(+iso[1], +iso[2], +iso[3]);
  const us = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/.exec(s);
  if (us) { const y = us[3] ? (us[3].length === 2 ? 2000 + +us[3] : +us[3]) : year; return ok(y, +us[1], +us[2]); }
  const named = new RegExp(`\\b(${MONTHS.join("|")})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(20\\d{2}))?\\b`, "i").exec(s);
  if (named) return ok(named[3] ? +named[3] : year, MONTHS.indexOf(named[1].toLowerCase().slice(0, 3)) + 1, +named[2]);
  return null;
}

export function topicOf(s: string): Topic | null {
  for (const [t, re] of TOPIC_WORDS) if (re.test(s)) return t;
  return null;
}

/** How far a line can be trusted, as a first guess the review can change. */
export function provenanceOf(kind: ItemKind, s: string): Provenance {
  if (/\b(we('d| would)? (propose|suggest|recommend|offer)|gt3 (proposes|will propose|suggests|offers)|our proposal|proposed)\b/i.test(s)) return "proposed";
  if (/\b(assum(e|ed|ing|ption)|probably|estimate[sd]?|roughly|approx(imately)?|ballpark|guess|~\s?\d)\b/i.test(s)) return "assumption";
  if (kind === "question" || kind === "dependency" || /\?\s*$/.test(s) || /\b(tbd|unknown|unclear|not sure|to confirm|pending)\b/i.test(s)) return "unresolved";
  if (kind === "decision" || kind === "requirement" || kind === "contact") return "confirmed";
  if (/\b(they (said|confirmed|want|need)|confirmed|customer (said|wants)|partner (said|wants))\b/i.test(s)) return "confirmed";
  return "assumption";
}

/** Read pasted meeting notes into items for review. */
export function parseMeetingNotes(text: string, { year }: { year: number }): Parsed {
  const lines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
  let title: string | null = null, met_on: string | null = null, section: ItemKind | null = null;
  const items: ParsedItem[] = [];
  lines.forEach((raw, i) => {
    const s = raw.trim();
    if (!s) return;
    // The meeting's own facts: "Date: …", "Meeting: …", "Title: …".
    const meta = /^(date|when|met( on)?|meeting date)\s*[:\-–]\s*(.+)$/i.exec(s);
    if (meta && !met_on) { met_on = dayIn(meta[3], year); if (met_on) return; }
    const named = /^(title|meeting|subject|re)\s*[:\-–]\s*(.+)$/i.exec(s);
    if (named && !title) { title = named[2].trim().slice(0, 140); met_on = met_on ?? dayIn(named[2], year); return; }
    const h = headingOf(raw);
    if (h) {
      const hit = SECTION.find(([re]) => re.test(h));
      section = hit ? hit[1] : null;
      if (!title && !hit) { title = h.slice(0, 140); met_on = met_on ?? dayIn(h, year); }
      return;
    }
    const bulleted = BULLET.test(raw);
    const rawBody = s.replace(BULLET, "").trim();
    // Inline markup (**bold**, _em_, `code`) read by lib/prose and kept as its words; a link's address stays in the raw line.
    let body = parseSpans(rawBody).map((x) => x.text).join("").trim();
    // An indented line under an item is that item's detail (the house format: a bold title, its description below).
    if (!bulleted && /^\s{2,}\S/.test(raw) && items.length && items[items.length - 1].line < i + 1) {
      const prev = items[items.length - 1];
      prev.detail = `${prev.detail ? `${prev.detail}\n` : ""}${body}`.slice(0, 2000);
      return;
    }
    if (!bulleted && !section) {
      // A loose line before any section is the title (when there is none yet), else a note.
      if (!title) { title = body.slice(0, 140); met_on = met_on ?? dayIn(body, year); return; }
    }
    const done = /^\[x\]/i.test(body);
    let kind: ItemKind | null = null;
    for (const [re, k] of INLINE) if (re.test(body)) { kind = k; body = body.replace(re, "").trim(); break; }
    // A line that is mostly a link is a document, whatever section it sits in.
    if (!kind && /https?:\/\/\S+/i.test(body) && body.replace(/https?:\/\/\S+/gi, "").trim().length < 80) kind = "document";
    if (!kind && section) kind = section;
    if (!kind) kind = /\?\s*$/.test(body) ? "question" : /\b(depends on|waiting on|blocked|need(s)? (a|the)? ?(permit|license|approval))\b/i.test(body) ? "dependency" : "note";
    if (!body) return;
    const who = /(?:^|\s)@([A-Za-z][\w.-]{0,30})/.exec(body)?.[1] ?? (kind === "task" ? /\(([A-Z][a-z]+(?: [A-Z][a-z]+)?)\)\s*$/.exec(body)?.[1] ?? null : null);
    const due = /\b(by|due|before|on)\s+(.{3,24})/i.exec(body);
    // An @owner is kept as the task's owner, not left in its words.
    body = body.replace(/(^|\s)@[A-Za-z][\w.-]{0,30}/g, "").replace(/\s{2,}/g, " ").trim() || body;
    items.push({
      id: `l${i + 1}`, line: i + 1, kind, text: body.slice(0, 600), topic: topicOf(body), provenance: provenanceOf(kind, body),
      due_on: kind === "task" || kind === "next_action" || kind === "dependency" ? (due ? dayIn(due[2], year) : null) ?? (kind === "dependency" ? null : dayIn(body, year)) : null,
      who, done, url: /https?:\/\/[^\s)>\]]+/i.exec(rawBody)?.[0] ?? null, detail: null,
    });
  });
  return { title, met_on, items };
}

/** The review step's counts: what saving would write, by kind (notes stay in the meeting's body). */
export function reviewCounts(items: readonly (ParsedItem & { keep?: boolean })[]): Partial<Record<ItemKind, number>> {
  const out: Partial<Record<ItemKind, number>> = {};
  for (const it of items) if (it.keep !== false && it.kind !== "note") out[it.kind] = (out[it.kind] ?? 0) + 1;
  return out;
}
