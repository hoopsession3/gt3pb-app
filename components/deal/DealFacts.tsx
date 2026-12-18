"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { useAppStable } from "@/components/AppProvider";
import { useConfirm } from "@/components/ConfirmSheet";
import Icon from "@/components/Icon";
import { failureWords } from "@/lib/failureWords";
import { localToday } from "@/lib/dates";
import { FACT_KINDS, FACT_WORD, PROVENANCES, PROVENANCE_WORD, PROVENANCE_TAG, TOPICS, TOPIC_WORD, factsOf, isDocUrl, type Fact, type FactKind, type Provenance, type Topic } from "@/lib/dealFacts";
import type { Deal } from "@/lib/dealRead";
import MeetingImport from "./MeetingImport";
import { createEventTask } from "@/lib/tasks";
import { useCrew, crewLabel } from "@/components/useCrew";

// WHAT THE DEAL KNOWS (0485): contacts, requirements, open questions, decisions, dependencies, next actions, documents
// and proposed offerings — each with how far it can be trusted (customer-confirmed, GT3 assumption, proposed term,
// unresolved dependency) and the topic it touches — and the meetings they came from, with their tasks. The one primary
// action is the meeting import: paste the notes, review what was read, save.
const blank = () => ({ kind: "requirement" as FactKind, title: "", provenance: "assumption" as Provenance, topic: "" as Topic | "", url: "", offering_id: "", due_on: "", role: "", email: "", phone: "" });

export default function DealFacts({ d, onSaved }: { d: Deal; onSaved: () => void }) {
  const { toast } = useAppStable();
  const confirm = useConfirm();
  const [importing, setImporting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState(blank);
  const crew = useCrew();
  const [task, setTask] = useState<{ open: boolean; label: string; due: string; who: string }>({ open: false, label: "", due: "", who: "" });
  const addTask = async () => {
    if (!task.label.trim()) return;
    // The house's task engine (lib/tasks), hung from the opportunity: no meeting needed (0485).
    const r = await createEventTask({ parent: { opportunity: d.opp.id }, label: task.label, dueISO: task.due ? new Date(`${task.due}T17:00:00`).toISOString() : null, assignee: task.who || null });
    if (r.error) { toast(failureWords({ message: r.error }, "Couldn't add the task"), "error"); return; }
    setTask({ open: false, label: "", due: "", who: "" }); toast("Task added"); onSaved();
  };
  const own = d.tasks.filter((t) => t.opportunity_id === d.opp.id);
  const patch = async (id: string, p: Partial<Fact>) => {
    if (!supabase) return;
    const { error } = await supabase.from("deal_facts").update({ ...p, updated_at: new Date().toISOString() }).eq("id", id);
    if (error) toast(failureWords(error, "Couldn't save"), "error"); else onSaved();
  };
  const remove = async (x: Fact) => {
    if (!supabase || !(await confirm({ title: `Remove “${x.title.slice(0, 60)}”?`, body: "It comes off this deal.", confirmLabel: "Remove", danger: true }))) return;
    const { error } = await supabase.from("deal_facts").delete().eq("id", x.id);
    if (error) toast(failureWords(error, "Couldn't remove"), "error"); else onSaved();
  };
  const add = async () => {
    if (!supabase || !f.title.trim()) return;
    if (f.kind === "document" && !isDocUrl(f.url)) { toast("A document needs its link (https://…)", "error"); return; }
    if (f.kind === "offering" && !f.offering_id) { toast("Pick the offering from the library", "error"); return; }
    const { error } = await supabase.from("deal_facts").insert({
      opportunity_id: d.opp.id, kind: f.kind, title: f.title.trim(), provenance: f.provenance, topic: f.topic || null,
      url: f.kind === "document" ? f.url.trim() : null, offering_id: f.kind === "offering" ? f.offering_id : null,
      due_on: f.due_on || null, role: f.kind === "contact" ? f.role.trim() || null : null,
      email: f.kind === "contact" ? f.email.trim() || null : null, phone: f.kind === "contact" ? f.phone.trim() || null : null,
      sort: d.facts.length,
    });
    if (error) { toast(failureWords(error, "Couldn't add"), "error"); return; }
    setF(blank()); setAdding(false); toast(`${FACT_WORD[f.kind].one} added`); onSaved();
  };
  const toggleTask = async (id: string, done: boolean) => {
    if (!supabase) return;
    const { error } = await supabase.from("event_tasks").update({ done, done_at: done ? new Date().toISOString() : null }).eq("id", id);
    if (error) toast(failureWords(error, "Couldn't save"), "error"); else onSaved();
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-pri" onClick={() => setImporting(true)}>Import meeting notes</button>
        <button type="button" className="btn-ter" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>{adding ? "Close" : "+ Add a fact"}</button>
        <button type="button" className="btn-ter" onClick={() => setTask((t) => ({ ...t, open: !t.open }))} aria-expanded={task.open}>{task.open ? "Close" : "+ Add a task"}</button>
      </div>
      {adding && (
        <div className="vz-insp mpanel flex flex-col gap-2 p-3.5" aria-label="Add a fact">
          <div className="grid grid-cols-1 gap-2 min-[520px]:grid-cols-2">
            <label className="flex flex-col gap-1 text-footnote">What it is
              <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as FactKind })}>{FACT_KINDS.map((k) => <option key={k} value={k}>{FACT_WORD[k].one}</option>)}</select>
            </label>
            <label className="flex flex-col gap-1 text-footnote">How far it&apos;s known
              <select value={f.provenance} onChange={(e) => setF({ ...f, provenance: e.target.value as Provenance })}>{PROVENANCES.map((p) => <option key={p} value={p}>{PROVENANCE_WORD[p]}</option>)}</select>
            </label>
            <label className="flex flex-col gap-1 text-footnote min-[520px]:col-span-2">{f.kind === "contact" ? "Name" : "In a line"}
              <input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={240} placeholder={f.kind === "contact" ? "Their name" : "What was said or decided"} />
            </label>
            <label className="flex flex-col gap-1 text-footnote">Topic
              <select value={f.topic} onChange={(e) => setF({ ...f, topic: e.target.value as Topic | "" })}><option value="">None</option>{TOPICS.map((t) => <option key={t} value={t}>{TOPIC_WORD[t]}</option>)}</select>
            </label>
            {f.kind === "document" && <label className="flex flex-col gap-1 text-footnote">Link<input value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} inputMode="url" placeholder="https://" /></label>}
            {f.kind === "offering" && (
              <label className="flex flex-col gap-1 text-footnote">Offering
                <select value={f.offering_id} onChange={(e) => setF({ ...f, offering_id: e.target.value })}><option value="">Pick one</option>{d.offerings.filter((o) => o.status !== "retired").map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
              </label>
            )}
            {(f.kind === "next_action" || f.kind === "dependency" || f.kind === "question") && <label className="flex flex-col gap-1 text-footnote">By<input type="date" value={f.due_on} min={localToday()} onChange={(e) => setF({ ...f, due_on: e.target.value })} /></label>}
            {f.kind === "contact" && (
              <>
                <label className="flex flex-col gap-1 text-footnote">Role<input value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} maxLength={120} /></label>
                <label className="flex flex-col gap-1 text-footnote">Email<input value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} inputMode="email" maxLength={200} /></label>
                <label className="flex flex-col gap-1 text-footnote">Phone<input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} inputMode="tel" maxLength={40} /></label>
              </>
            )}
          </div>
          <button type="button" className="btn-sec btn-sm self-start" onClick={add} disabled={!f.title.trim()}>Add it</button>
        </div>
      )}

      {task.open && (
        <div className="vz-insp mpanel flex flex-col gap-2 p-3.5" aria-label="Add a task">
          <label className="flex flex-col gap-1 text-footnote">The task<input value={task.label} onChange={(e) => setTask({ ...task, label: e.target.value })} maxLength={300} placeholder="Ask the health department about prep without a hood" /></label>
          <div className="grid grid-cols-1 gap-2 min-[460px]:grid-cols-2">
            <label className="flex flex-col gap-1 text-footnote">Whose
              <select value={task.who} onChange={(e) => setTask({ ...task, who: e.target.value })}><option value="">Nobody yet</option>{crew.map((c) => <option key={c.id} value={c.id}>{crewLabel(c)}</option>)}</select>
            </label>
            <label className="flex flex-col gap-1 text-footnote">By<input type="date" value={task.due} min={localToday()} onChange={(e) => setTask({ ...task, due: e.target.value })} /></label>
          </div>
          <button type="button" className="btn-sec btn-sm self-start" onClick={addTask} disabled={!task.label.trim()}>Add the task</button>
        </div>
      )}
      {own.length > 0 && (
        <section className="flex flex-col gap-1.5" aria-label="Tasks">
          <div className="vz-col-h"><b>Tasks</b><span>{own.filter((t) => !t.done).length} open</span></div>
          {own.map((t) => (
            <label key={t.id} className="flex min-h-11 items-center gap-2 text-footnote">
              <input type="checkbox" checked={t.done} onChange={(e) => void toggleTask(t.id, e.target.checked)} />
              <span className={t.done ? "line-through" : ""}>{t.label}{t.assignee ? ` · ${crewLabel(crew.find((c) => c.id === t.assignee) ?? { id: t.assignee, display_name: null, role: "" })}` : ""}{t.due_at ? ` · by ${t.due_at.slice(0, 10)}` : ""}</span>
            </label>
          ))}
        </section>
      )}

      {FACT_KINDS.map((k) => {
        const rows = factsOf(d.facts, k);
        if (!rows.length) return null;
        return (
          <section key={k} className="flex flex-col gap-1.5" aria-label={FACT_WORD[k].many}>
            <div className="vz-col-h"><b>{FACT_WORD[k].many}</b><span>{rows.filter((r) => r.status === "open").length} open</span></div>
            {rows.map((x) => (
              <div key={x.id} className={`vz-card${x.status !== "open" ? " opacity-70" : ""}`}>
                <span className="vz-card-t min-w-0 break-words">
                  {k === "document" && x.url ? <a href={x.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center break-words underline">{x.title}</a> : <div className={`min-w-0 break-words ${x.status === "done" ? "line-through" : ""}`}>{x.title}</div>}
                </span>
                <span className="vz-meta">
                  <span className={PROVENANCE_TAG[x.provenance]}>{PROVENANCE_WORD[x.provenance]}</span>
                  {x.topic && <span className="k-tag">{TOPIC_WORD[x.topic]}</span>}
                  {x.due_on && <span>by {x.due_on}</span>}
                </span>
                {k === "contact" && (x.role || x.email || x.phone) && <span className="vz-card-s">{[x.role, x.email, x.phone].filter(Boolean).join(" · ")}</span>}
                {k === "offering" && x.offering_id && <span className="vz-card-s">{d.offerings.find((o) => o.id === x.offering_id)?.name ?? "An offering"}</span>}
                <span className="flex flex-col gap-2">
                  <select aria-label={`How far “${x.title.slice(0, 40)}” is known`} value={x.provenance} onChange={(e) => void patch(x.id, { provenance: e.target.value as Provenance })} className="w-full">
                    {PROVENANCES.map((p) => <option key={p} value={p}>{PROVENANCE_WORD[p]}</option>)}
                  </select>
                  <span className="flex items-center justify-between gap-2"><button type="button" className="btn-sec btn-sm" onClick={() => void patch(x.id, { status: x.status === "open" ? "done" : "open" })}>{x.status === "open" ? (k === "question" ? "Answered" : k === "dependency" ? "Resolved" : "Done") : "Reopen"}</button>
                  <button type="button" className="k-icon-btn" onClick={() => void remove(x)} aria-label={`Remove ${x.title.slice(0, 40)}`}><Icon name="close" /></button></span>
                </span>
              </div>
            ))}
          </section>
        );
      })}

      <section className="flex flex-col gap-1.5" aria-label="Meetings">
        <div className="vz-col-h"><b>Meetings</b><span>{d.meetings.length}</span></div>
        {d.meetings.length === 0 && <p className="vz-card-s">No meetings yet — import the notes from the last one, and what was decided, asked and agreed lands here.</p>}
        {d.meetings.map((m) => {
          const tasks = d.tasks.filter((t) => t.meeting_note_id === m.id);
          return (
            <div key={m.id} className="vz-card">
              <span className="vz-card-t">{m.title}</span>
              <span className="vz-meta"><span>{new Date(`${m.met_on}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</span><span>{tasks.length} task{tasks.length === 1 ? "" : "s"}</span><span>{d.facts.filter((x) => x.meeting_note_id === m.id).length} facts</span></span>
              {m.summary && <span className="vz-card-s">{m.summary}</span>}
              {tasks.map((t) => (
                <label key={t.id} className="flex min-h-11 items-center gap-2 text-footnote">
                  <input type="checkbox" checked={t.done} onChange={(e) => void toggleTask(t.id, e.target.checked)} />
                  <span className={t.done ? "line-through" : ""}>{t.label}{t.due_at ? ` · by ${t.due_at.slice(0, 10)}` : ""}</span>
                </label>
              ))}
            </div>
          );
        })}
      </section>
      {importing && <MeetingImport d={d} onClose={() => setImporting(false)} onSaved={() => { setImporting(false); onSaved(); }} />}
    </>
  );
}
