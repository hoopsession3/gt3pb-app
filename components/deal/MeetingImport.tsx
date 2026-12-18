"use client";

import { useMemo, useState } from "react";
import Sheet from "@/components/Sheet";
import { supabase } from "@/lib/supabase";
import { useAppStable } from "@/components/AppProvider";
import { useAuth } from "@/components/AuthProvider";
import { failureWords } from "@/lib/failureWords";
import { localToday } from "@/lib/dates";
import { createEventTasks } from "@/lib/tasks";
import { parseMeetingNotes, reviewCounts, type ItemKind, type ParsedItem } from "@/lib/meetingParse";
import { FACT_WORD, PROVENANCES, PROVENANCE_WORD, TOPICS, TOPIC_WORD, type FactKind, type Provenance, type Topic } from "@/lib/dealFacts";
import type { Deal } from "@/lib/dealRead";
import { useCrew } from "@/components/useCrew";

// MEETING INTELLIGENCE (0485): paste the notes → the deterministic reader (lib/meetingParse) proposes items → you review
// each one (keep it or not, what it is, how far it's known, its topic) → save. Saving writes the meeting (the house's
// meeting_notes, on this opportunity, the pasted text as its body), each fact (deal_facts, naming the meeting), and each
// task into the house's task engine (event_tasks, owned by the meeting — lib/tasks). Nothing is saved before the review.
// A model reading free prose is the paid path: it stays behind the governed inference gateway, and spend is paused.
const KIND_WORD: Record<ItemKind, string> = { ...Object.fromEntries(Object.entries(FACT_WORD).map(([k, v]) => [k, v.one])) as Record<FactKind, string>, task: "Task", note: "Just a note" };
const KINDS: ItemKind[] = ["task", "next_action", "question", "decision", "requirement", "dependency", "contact", "document", "note"];
type Row = ParsedItem & { keep: boolean };

export default function MeetingImport({ d, onClose, onSaved }: { d: Deal; onClose: () => void; onSaved: () => void }) {
  const { toast } = useAppStable();
  const { user } = useAuth();
  const [text, setText] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [title, setTitle] = useState("");
  const [metOn, setMetOn] = useState(localToday());
  const [busy, setBusy] = useState(false);
  const crew = useCrew();
  /** "@kayla" or "(Kayla)" → the crew member whose first name it is; none when no one (or more than one) matches. */
  const ownerOf = (who: string | null): string | null => {
    if (!who) return null;
    const w = who.toLowerCase().replace(/\./g, " ").split(/\s+/)[0];
    const hits = crew.filter((c) => (c.display_name ?? "").toLowerCase().split(/\s+/)[0] === w);
    return hits.length === 1 ? hits[0].id : null;
  };
  const counts = useMemo(() => (rows ? reviewCounts(rows) : {}), [rows]);
  const saving = rows ? rows.filter((r) => r.keep && r.kind !== "note").length : 0;

  const read = () => {
    const p = parseMeetingNotes(text, { year: Number(localToday().slice(0, 4)) });
    setRows(p.items.map((i) => ({ ...i, keep: i.kind !== "note" })));
    setTitle(p.title ?? `Meeting with ${d.opp.vendor?.name ?? "the partner"}`);
    if (p.met_on) setMetOn(p.met_on);
  };
  const set = (id: string, p: Partial<Row>) => setRows((rs) => rs?.map((r) => (r.id === id ? { ...r, ...p } : r)) ?? null);

  const save = async () => {
    if (!supabase || !rows || !user) return;
    setBusy(true);
    const note = await supabase.from("meeting_notes").insert({
      title: title.trim().slice(0, 200) || "Meeting", met_on: metOn, body: text.slice(0, 20000), source: "manual", visibility: "team",
      opportunity_id: d.opp.id, vendor_id: d.opp.vendor?.id ?? null, created_by: user.id,
    }).select("id").single();
    if (note.error || !note.data) { setBusy(false); toast(failureWords(note.error, "Couldn't save the meeting"), "error"); return; }
    const noteId = (note.data as { id: string }).id;
    const kept = rows.filter((r) => r.keep && r.kind !== "note");
    const facts = kept.filter((r) => r.kind !== "task" && !(r.kind === "document" && !r.url)).map((r, i) => ({
      // Each fact is its own item's words — its line, and the lines indented under it — never the whole note.
      opportunity_id: d.opp.id, meeting_note_id: noteId, kind: r.kind as FactKind, title: r.text.slice(0, 240),
      body: r.text.length > 240 || r.detail ? [r.text, r.detail].filter(Boolean).join("\n").slice(0, 4000) : null, provenance: r.provenance, topic: r.topic,
      due_on: r.due_on, url: r.kind === "document" ? r.url : null, status: r.done ? "done" : "open", sort: d.facts.length + i,
    }));
    const tasks = kept.filter((r) => r.kind === "task");
    const [f, t] = await Promise.all([
      facts.length ? supabase.from("deal_facts").insert(facts) : Promise.resolve({ error: null }),
      // A task keeps its owner (an @name matched to the crew — or, when no one matches, said in its words) and whether it was done.
      createEventTasks(tasks.map((r, i) => ({ parent: { note: noteId }, label: `${r.text}${r.who && !ownerOf(r.who) ? ` (${r.who})` : ""}`, sort: i,
        dueISO: r.due_on ? new Date(`${r.due_on}T17:00:00`).toISOString() : null, assignee: ownerOf(r.who) }))),
    ]);
    const doneIds = t.rows.filter((_, i) => tasks[i]?.done).map((x) => x.id);
    const dn = doneIds.length ? await supabase.from("event_tasks").update({ done: true, done_at: new Date().toISOString(), done_by: user.id }).in("id", doneIds) : { error: null };
    setBusy(false);
    if (dn.error) toast(failureWords(dn.error, "Saved, but the tasks already done aren't marked done"), "error");
    if (f.error || t.error) { toast(failureWords(f.error ?? { message: t.error }, "The meeting saved, but not everything from it"), "error"); onSaved(); return; }
    toast(`Saved the meeting · ${facts.length} fact${facts.length === 1 ? "" : "s"}, ${tasks.length} task${tasks.length === 1 ? "" : "s"}`);
    onSaved();
  };

  return (
    <Sheet open onClose={onClose} label="Import meeting notes" dirty={!!text.trim() && !busy} dismissible={!busy}
      header={<b className="font-sans text-title3">{rows ? "Review what was read" : "Import meeting notes"}</b>}
      footer={rows
        ? <div className="flex flex-wrap gap-2"><button type="button" className="btn-pri grow" onClick={save} disabled={busy || saving === 0}>{busy ? "Saving…" : `Save ${saving} item${saving === 1 ? "" : "s"}`}</button><button type="button" className="btn-ter" onClick={() => setRows(null)} disabled={busy}>Back to the notes</button></div>
        : <button type="button" className="btn-pri btn-wide" onClick={read} disabled={!text.trim()}>Read the notes</button>}>
      {!rows ? (
        <div className="flex flex-col gap-2">
          <p className="vz-card-s">Paste the notes as they were typed. Headings (Decisions, Open questions, Action items, Next steps, Requirements, Dependencies, Attendees) and bullets are read; nothing is saved until you&apos;ve reviewed it.</p>
          <textarea aria-label="The meeting's notes" value={text} onChange={(e) => setText(e.target.value)} rows={12} maxLength={20000}
            placeholder={"# Walkthrough with the partner\nDate: 12/16\n\n## Decisions\n- Start with weekday mornings\n\n## Open questions\n- Who holds the health permit?\n\n## Action items\n- [ ] Send the menu draft by 12/20"} />
          <p className="vz-card-s">Reading free prose with a model is the paid path — it stays behind the governed AI gateway, and AI spend is paused.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="grid grid-cols-1 gap-2 min-[520px]:grid-cols-[1fr_auto]">
            <label className="flex flex-col gap-1 text-footnote">The meeting<input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} /></label>
            <label className="flex flex-col gap-1 text-footnote">On<input type="date" value={metOn} onChange={(e) => setMetOn(e.target.value)} /></label>
          </div>
          <p className="vz-card-s" aria-live="polite">{Object.entries(counts).map(([k, n]) => `${n} ${KIND_WORD[k as ItemKind].toLowerCase()}${n === 1 ? "" : "s"}`).join(" · ") || "Nothing kept yet"}</p>
          {rows.length === 0 && <p className="vz-card-s">Nothing read — try bullets under headings like “Decisions” or “Action items”.</p>}
          {rows.map((r) => (
            <div key={r.id} className={`vz-card${r.keep ? "" : " opacity-60"}`}>
              <label className="flex min-h-11 items-start gap-2">
                <input type="checkbox" checked={r.keep} onChange={(e) => set(r.id, { keep: e.target.checked })} aria-label={`Keep: ${r.text.slice(0, 60)}`} className="mt-1" />
                <span className="vz-card-t min-w-0">{r.text}</span>
              </label>
              <span className="vz-card-s">Line {r.line}{r.due_on ? ` · by ${r.due_on}` : ""}{r.who ? ` · ${r.who}` : ""}{r.done ? " · already done" : ""}</span>
              <div className="grid grid-cols-1 gap-1.5 min-[420px]:grid-cols-3">
                <select aria-label="What it is" value={r.kind} onChange={(e) => set(r.id, { kind: e.target.value as ItemKind })}>{KINDS.map((k) => <option key={k} value={k}>{KIND_WORD[k]}</option>)}</select>
                <select aria-label="How far it's known" value={r.provenance} onChange={(e) => set(r.id, { provenance: e.target.value as Provenance })} disabled={r.kind === "task" || r.kind === "note"}>{PROVENANCES.map((p) => <option key={p} value={p}>{PROVENANCE_WORD[p]}</option>)}</select>
                <select aria-label="Topic" value={r.topic ?? ""} onChange={(e) => set(r.id, { topic: (e.target.value || null) as Topic | null })}><option value="">No topic</option>{TOPICS.map((t) => <option key={t} value={t}>{TOPIC_WORD[t]}</option>)}</select>
              </div>
            </div>
          ))}
        </div>
      )}
    </Sheet>
  );
}
