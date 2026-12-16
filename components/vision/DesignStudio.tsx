"use client";

import "./studio.css";
import "./designStudio.css";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { authedFetch } from "@/lib/authedFetch";
import { useAsyncData } from "@/lib/useAsyncData";
import { failureOr } from "@/lib/failureWords";
import { useAppStable } from "@/components/AppProvider";
import { useConfirm } from "@/components/ConfirmSheet";
import { Segmented } from "@/components/controls";
import Said from "@/components/Said";
import { haptic } from "@/lib/haptics";
import { CATALOG, allowedKind, kindOf, type Layout } from "@/lib/vision";
import type { Plan } from "@/lib/visionPlans";
import { TOO_BIG, shrinkPicture } from "@/lib/shrinkPicture";
import { applyOps, contentHash, type DesignDoc, type Op, type OpError, type Provenance, type RefRole } from "@/lib/designStudio/model";
import * as H from "@/lib/designStudio/history";
import { parseInstruction } from "@/lib/designStudio/interpret";
import { diffDocs, lineage, restoreStep } from "@/lib/designStudio/revisions";
import { PROVENANCE_SHORT, PROVENANCE_WORD, ROLE_PROVENANCE, ROLE_WORD, referenceProblems } from "@/lib/designStudio/references";
import { approvalNotes, approvalProblems, publicationState, publishProblems } from "@/lib/designStudio/publish";
import { MATERIALS, fromLayout, materialName, newObject, toLayout } from "@/lib/designStudio/layout";
import * as S from "@/lib/designStudio/store";
import PlanView from "./PlanView";
import Store3D from "./Store3D";
import SignOverlay from "./SignOverlay";
import CompareSlider, { type Side } from "./CompareSlider";

// THE DESIGN STUDIO (2026-12-16) — owners and admins, under The store. A design starts from one of The store's rooms and
// is drawn by The store's own plan and 3D views; what it adds is the RECORD: saved, versioned revisions (save, duplicate,
// restore, compare), references with their provenance (a customer's photo, a floor plan), signs and menu text as words
// over the picture, pictures made from a revision (marked outdated once the design moves on), undo and redo, and the way
// out — approve one revision, publish its picture to its plan, and a Deal Room link shows it once that link is reviewed
// and republished (0472/0478). Plain-words edits run on the deterministic rules; the rest go to the governed door,
// which is paused until the AI gateway is connected. Records: 0481 (held) — until it is applied the studio says so.
type View = "plan" | "3d" | "compare";
type PanelKey = "edit" | "signs" | "refs" | "revisions" | "publish";
const short = (h: string | null | undefined) => (h ? h.slice(0, 8) : "—");
const when = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); };
const said = (errors: readonly OpError[]) => errors[0]?.reason ?? "That change can't be made.";

export default function DesignStudio({ layouts, plans, initialRoom = null }: { layouts: Layout[]; plans: Plan[]; initialRoom?: string | null }) {
  const [open, setOpen] = useState(false);
  const [roomId, setRoomId] = useState(initialRoom && layouts.some((l) => l.id === initialRoom) ? initialRoom : layouts[0]?.id ?? "");
  const room = layouts.find((l) => l.id === roomId) ?? null;
  const read = useCallback(async (): Promise<{ rows: S.DesignRow[]; note: string | null }> => {
    if (!open || !roomId) return { rows: [], note: null };
    if (!supabase) return { rows: [], note: "The studio can't be reached right now." };
    try { return { rows: await S.listDesigns(supabase, roomId), note: null }; }
    catch (e) { const m = (e as { message?: string })?.message; return { rows: [], note: S.missing(m) ? S.NOT_YET : failureOr(e as Error, "Designs couldn't be loaded just now.") }; }
  }, [open, roomId]);
  const list = useAsyncData(read, [read]);
  const [chosen, setChosen] = useState<string | null>(null);
  const rows = list.data?.rows ?? [];
  const design = rows.find((r) => r.id === chosen) ?? rows[0] ?? null;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const planFor = plans.find((p) => p.layout_id === roomId)?.id ?? null;

  const start = async () => {
    if (!supabase || !room) return;
    setBusy(true); setErr(null);
    try {
      const doc = fromLayout(room, `${room.name} — design ${rows.length + 1}`);
      const id = await S.createDesign(supabase, { name: doc.name, layoutId: room.id, planId: planFor, doc, note: "Started from The store's room" });
      setChosen(id); await list.reload();
    } catch (e) { setErr(S.missing((e as { message?: string })?.message) ? S.NOT_YET : failureOr(e as Error, "Couldn't start a design.")); }
    setBusy(false);
  };

  if (!open) {
    return (
      <section className="vz-card ds-closed" aria-label="Design studio">
        <div className="vz-card-t"><span aria-hidden>✎</span><span>Design studio</span></div>
        <p className="vz-card-s">Saved revisions of a room&apos;s design — references with their provenance, signs and menu text, before-and-after, approval, and publishing the approved picture to a plan&apos;s Deal Room link.</p>
        <button type="button" className="btn-sec self-start" onClick={() => setOpen(true)}>Open the design studio</button>
      </section>
    );
  }
  return (
    <section className="mpanel ds" aria-label="Design studio">
      <div className="ds-head">
        <div className="flex flex-col gap-1 min-w-0">
          <h2 className="ds-h">Design studio</h2>
          <p className="vz-card-s">Owners and admins. Nothing here reaches a link until a revision is approved, published to its plan, and the link is published again.</p>
        </div>
        <button type="button" className="btn-ter btn-sm" onClick={() => setOpen(false)}>Close</button>
      </div>
      <div className="ds-pick">
        <label className="prod-f"><span>Room</span>
          <select value={roomId} onChange={(e) => { setRoomId(e.target.value); setChosen(null); }}>
            {layouts.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
        {rows.length > 0 && (
          <label className="prod-f"><span>Design</span>
            <select value={design?.id ?? ""} onChange={(e) => setChosen(e.target.value)}>
              {rows.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
        )}
        <button type="button" className="btn-sec btn-sm" disabled={busy || !room} onClick={() => void start()}>{busy ? "Starting…" : "New design from this room"}</button>
      </div>
      {(err ?? list.data?.note) && <p className="vz-card-s" role="alert">{err ?? list.data?.note}</p>}
      {list.status === "loading" && !list.data && <p className="vz-card-s">Loading designs…</p>}
      {list.data && !rows.length && !list.data.note && <p className="vz-card-s">No design for this room yet — start one from the room as it stands.</p>}
      {design && <Loader key={design.id} design={design} plans={plans} onChanged={list.reload} onOpen={(id) => { setChosen(id); void list.reload(); }} />}
    </section>
  );
}

function Loader({ design, plans, onChanged, onOpen }: { design: S.DesignRow; plans: Plan[]; onChanged: () => Promise<void> | void; onOpen: (id: string) => void }) {
  const load = useCallback(async () => {
    if (!supabase) throw new Error("no client");
    return S.loadDesign(supabase, design.id);
  }, [design.id]);
  const state = useAsyncData(load, [load]);
  if (state.status === "error" && !state.data) return <p className="vz-card-s" role="alert">This design couldn&apos;t be loaded just now.</p>;
  if (!state.data) return <p className="vz-card-s">Opening the design…</p>;
  const head = state.data.revisions.find((r) => r.hash === design.head_hash) ?? null;
  if (!head) return <p className="vz-card-s" role="alert">This design has no saved revision to open.</p>;
  return <Editor design={design} data={state.data} headDoc={head.body} plans={plans} reload={async () => { await state.reload(); await onChanged(); }} onOpen={onOpen} />;
}

function Editor({ design, data, headDoc, plans, reload, onOpen }: { design: S.DesignRow; data: S.Loaded; headDoc: DesignDoc; plans: Plan[]; reload: () => Promise<void>; onOpen: (id: string) => void }) {
  const { toast } = useAppStable();
  const confirm = useConfirm();
  const [h, setH] = useState(() => H.start(headDoc));
  const doc = h.present;
  const hash = useMemo(() => contentHash(doc), [doc]);
  const dirty = hash !== design.head_hash;
  const layout = useMemo(() => toLayout(doc, design.id), [doc, design.id]);
  const [view, setView] = useState<View>("3d");
  const [panel, setPanel] = useState<PanelKey>("edit");
  const [sel, setSel] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const shot = useRef<HTMLDivElement | null>(null);
  const sb = supabase;

  /** One batch, one undo step; refused whole with the reason said. */
  const run = useCallback((ops: Op[], ok?: string) => {
    const r = applyOps(h.present, ops);
    if (!r.ok) { setMsg(said(r.errors)); return false; }
    setH((p) => H.push(p, r.doc)); if (ok) setMsg(ok);
    return true;
  }, [h.present]);
  const undo = () => setH(H.undo), redo = () => setH(H.redo);
  const fail = (e: unknown, words: string) => { const m = (e as { message?: string })?.message; setMsg((e as { code?: string })?.code === "head_moved" ? S.HEAD_MOVED : S.missing(m) ? S.NOT_YET : failureOr(e as Error, words)); haptic("error"); };
  const act = async (f: () => Promise<void>, words: string) => { if (!sb) return; setBusy(true); try { await f(); } catch (e) { fail(e, words); } setBusy(false); };

  // ── the record ──
  const [note, setNote] = useState("");
  const save = () => act(async () => { await S.saveRevision(sb!, design, doc, note.trim() || "Saved", data.revisions); setNote(""); haptic("success"); toast(`Saved — revision ${short(hash)}.`); await reload(); }, "Couldn't save the revision — your changes are still here.");
  const restore = (to: string) => act(async () => {
    const step = restoreStep(to, data.revisions, design.head_hash);
    if (!step.ok) { setMsg(step.reason); return; }
    if (dirty && !(await confirm({ title: "Restore over unsaved changes?", body: "Undo brings them back.", confirmLabel: "Restore" }))) return;
    const body = data.revisions.find((r) => r.hash === to)!.body;
    await S.restoreRevision(sb!, design.id, to, design.head_hash);
    setH((p) => H.push(p, body)); toast(`Restored revision ${short(to)} — the newer ones are kept.`); await reload();
  }, "Couldn't restore that revision.");
  const duplicate = (from: DesignDoc) => act(async () => {
    const name = `${from.name} (copy)`.slice(0, 160);
    const id = await S.createDesign(sb!, { name, layoutId: design.layout_id, planId: design.plan_id, doc: { ...from, name }, note: `Duplicated from ${design.name}` });
    toast("Duplicated — the copy is open."); onOpen(id);
  }, "Couldn't duplicate the design.");

  // ── plain words: the rules here; the rest through the governed door (paused) ──
  const [words, setWords] = useState("");
  const say = async () => {
    const text = words.trim(); if (!text) return;
    const r = parseInstruction(doc, text);
    if (!("fail" in r)) { if (!r.ops.length) setMsg(r.said.join("; ")); else if (run(r.ops, `Done: ${r.said.join("; ")}.`)) setWords(""); return; }
    if (r.understood) { setMsg(r.fail); return; }
    setBusy(true);
    try {
      const res = await authedFetch("/api/vision/design-edit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ doc, instruction: text }) }, { deadlineMs: 30_000 });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; ops?: Op[]; said?: string[]; reason?: string; paused?: boolean; error?: string };
      if (j.ok && j.ops) { if (run(j.ops, `Done: ${(j.said ?? []).join("; ")}.`)) setWords(""); }
      else setMsg(j.paused ? `The rules don't cover that, so it went to the AI — which is paused: ${j.reason ?? ""} Try a plainer edit (move, rotate, resize, remove, replace, sign, lighting, view).` : j.reason ?? j.error ?? "That couldn't be done.");
    } catch { setMsg("The studio couldn't reach the server — nothing was changed."); }
    setBusy(false);
  };

  // ── a picture of the saved revision (the 3D view, without its words) ──
  const picture = () => act(async () => {
    if (dirty) { setMsg("Save first — a picture is always of a saved revision."); return; }
    const canvas = shot.current?.querySelector("canvas");
    if (!canvas) { setMsg("Show the design in 3D to make a picture of it."); return; }
    const url = await shrinkPicture(canvas).catch((e) => { throw e instanceof Error && e.message === TOO_BIG ? e : new Error("Couldn't draw the picture."); });
    await S.addRender(sb!, design.id, design.head_hash!, doc.activeCamera, url);
    toast(`A picture of revision ${short(design.head_hash)} is kept.`); await reload();
  }, "Couldn't keep the picture.");

  const current = (rev: string) => rev === hash;
  const approval = data.approvals[0] ?? null;
  const pub = publicationState({ working: doc, approvals: data.approvals });
  const headRev = data.revisions.find((r) => r.hash === design.head_hash) ?? null;
  const toApprove = approvalProblems({ working: doc, head: headRev, renders: data.renders });
  const approvedRender = approval ? data.renders.find((r) => r.revision_hash === approval.revision_hash && r.data_url) ?? null : null;
  const toPublish = publishProblems({ approval, render: approvedRender, planId: design.plan_id });

  const docView = (d: DesignDoc, key: string) => (
    <Lit doc={d}>
      <Store3D layout={toLayout(d, key)} label={`${d.name}, in 3D`} view={d.cameras.find((c) => c.id === d.activeCamera) ?? null} />
      <SignOverlay signs={d.signs} />
    </Lit>
  );

  return (
    <div className="ds-work" onKeyDown={(e) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z" || (e.target as HTMLElement).closest("input, textarea, select")) return;
      e.preventDefault(); if (e.shiftKey) redo(); else undo();
    }}>
      <div className="ds-bar">
        <span className={`k-tag ${pub.state === "published" ? "ok" : pub.state === "approved" ? "gold" : ""}`}>{pub.state === "draft" ? "Draft" : pub.state === "approved" ? "Approved" : "Published"}</span>
        <span className="vz-card-s">{dirty ? `Unsaved changes · on revision ${short(design.head_hash)}` : `Saved · revision ${short(design.head_hash)}`}</span>
        <span className="flex-1" />
        <button type="button" className="btn-ter btn-sm" onClick={undo} disabled={!H.canUndo(h)} aria-keyshortcuts="Meta+Z">Undo</button>
        <button type="button" className="btn-ter btn-sm" onClick={redo} disabled={!H.canRedo(h)} aria-keyshortcuts="Meta+Shift+Z">Redo</button>
        <button type="button" className="btn-pri btn-sm" onClick={() => void save()} disabled={busy || !dirty}>Save revision</button>
      </div>
      {msg && <Said className="vz-card-s ds-msg">{msg}</Said>}
      <div className="ds-grid">
        <div className="ds-canvas">
          <Segmented label="Studio view" kind="choice" size="sm" value={view} onChange={setView} options={[{ key: "plan", label: "Plan" }, { key: "3d", label: "3D" }, { key: "compare", label: "Compare" }]} />
          {view === "plan" && (
            <div className="ds-pane mpanel mb-0 vz-studio">
              <PlanView layout={layout} selected={sel} bad={NONE} canEdit flow={null} onSelect={(id) => { setSel(id); if (id) setPanel("edit"); }}
                onBegin={() => setH(H.checkpoint)}
                onMove={(id, at, done) => { const r = applyOps(h.present, [{ op: "move", id, x_in: Math.round(at.x_in), y_in: Math.round(at.y_in) }]); if (r.ok) setH((p) => H.replace(p, r.doc)); if (done) setH(H.settle); }}
                onResize={(id, p) => {
                  const size: Op = { op: "resize", id, w_in: Math.round(p.w_in), d_in: Math.round(p.d_in) }, at: Op = { op: "move", id, x_in: Math.round(p.x_in), y_in: Math.round(p.y_in) };
                  const r = applyOps(h.present, [size, at]), r2 = r.ok ? r : applyOps(h.present, [at, size]);   // either order may pass through the wall
                  if (r2.ok) setH((q) => H.replace(q, r2.doc));
                }}
                onDropKind={(k, at) => { if (allowedKind(k)) run([{ op: "add", object: newObject(doc, k, at) }], `Added ${kindOf(k).name.toLowerCase()}.`); }}
                onTurn={(id) => { const o = doc.objects.find((x) => x.id === id); if (o) run([{ op: "rotate", id, rot_deg: (o.rot_deg + 90) % 360 }]); }}
                onCopy={(id) => { const o = doc.objects.find((x) => x.id === id); if (o) run([{ op: "add", object: { ...newObject(doc, o.kind, { x: o.x_in + 18, y: o.y_in + 18 }), w_in: o.w_in, d_in: o.d_in, h_in: o.h_in, rot_deg: o.rot_deg, material: o.material } }]); }}
                onRemove={(id) => run([{ op: "remove", id }], "Removed — Undo brings it back.")} onDetails={(id) => { setSel(id); setPanel("edit"); }} />
            </div>
          )}
          {view === "3d" && (
            <div ref={shot} className="ds-pane mpanel mb-0">
              <Lit doc={doc}>
                <Store3D layout={layout} selected={sel} onPick={(id) => { setSel(id); if (id) setPanel("edit"); }} tools label={`${doc.name}, in 3D — drag to turn`} view={doc.cameras.find((c) => c.id === doc.activeCamera) ?? null} />
                <SignOverlay signs={doc.signs} />
              </Lit>
            </div>
          )}
          {view === "compare" && <Compare data={data} doc={doc} docView={docView} />}
          <div className="ds-views">
            {doc.cameras.length > 0 && <Segmented label="Camera position" kind="choice" size="sm" value={doc.activeCamera ?? ""} onChange={(id) => run([{ op: "setCamera", id }])} options={doc.cameras.map((c) => ({ key: c.id, label: c.label }))} />}
            {view === "3d" && <button type="button" className="btn-sec btn-sm" disabled={busy} onClick={() => void picture()}>Make a picture of this revision</button>}
          </div>
        </div>
        <div className="ds-side">
          <Segmented label="Studio panel" kind="choice" size="sm" value={panel} onChange={setPanel} options={[{ key: "edit", label: "Edit" }, { key: "signs", label: "Signs" }, { key: "refs", label: "References" }, { key: "revisions", label: "Revisions" }, { key: "publish", label: "Publish" }]} />
          {panel === "edit" && (
            <div className="ds-panel">
              <form className="ds-say" onSubmit={(e) => { e.preventDefault(); void say(); }}>
                <label className="prod-f flex-1"><span>Say what to change</span>
                  <input value={words} maxLength={500} onChange={(e) => setWords(e.target.value)} placeholder="e.g. move the bar closer to the entrance" />
                </label>
                <button type="submit" className="btn-sec btn-sm" disabled={busy || !words.trim()}>Apply</button>
              </form>
              <Inspector doc={doc} sel={sel} run={run} onPick={setSel} />
              <Lighting doc={doc} setH={setH} />
            </div>
          )}
          {panel === "signs" && <Signs doc={doc} run={run} />}
          {panel === "refs" && <References design={design} data={data} doc={doc} run={run} reload={reload} onError={fail} />}
          {panel === "revisions" && (
            <div className="ds-panel">
              <label className="prod-f"><span>Note for the next save</span><input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="What changed, in a line" /></label>
              <ul className="ds-list">
                {[...data.revisions].reverse().map((r) => {
                  const inLine = lineage(data.revisions, design.head_hash).some((x) => x.hash === r.hash);
                  return (
                    <li key={r.hash} className="ds-row">
                      <div className="min-w-0">
                        <b className="ds-mono">{short(r.hash)}</b> <span className="vz-card-s">{r.note ?? ""} · {when(r.created_at)}</span>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {r.hash === design.head_hash && <span className="k-tag">Current</span>}
                          {data.approvals.some((a) => a.revision_hash === r.hash) && <span className="k-tag gold">Approved</span>}
                          {!inLine && <span className="k-tag">Another branch</span>}
                          {!r.ok && <span className="k-tag warn">Doesn&apos;t match its fingerprint</span>}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1 justify-end">
                        {r.hash !== design.head_hash && <button type="button" className="btn-ter btn-sm" disabled={busy || !r.ok} onClick={() => void restore(r.hash)}>Restore</button>}
                        <button type="button" className="btn-ter btn-sm" disabled={busy || !r.ok} onClick={() => void duplicate(r.body)}>Duplicate</button>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <h3 className="ds-h3">Pictures made from it</h3>
              {!data.renders.length && <p className="vz-card-s">None yet — in 3D, “Make a picture of this revision”.</p>}
              <div className="ds-thumbs">
                {data.renders.map((r) => (
                  <figure key={r.id} className="ds-thumb">
                    {/* eslint-disable-next-line @next/next/no-img-element -- the picture as stored (data: URL) */}
                    {r.data_url && <img src={r.data_url} alt={`Revision ${short(r.revision_hash)}`} className={current(r.revision_hash) ? "" : "ds-old"} />}
                    <figcaption className="vz-card-s"><span className={`k-tag ${current(r.revision_hash) ? "ok" : "warn"}`}>{current(r.revision_hash) ? "Current" : "Outdated"}</span> rev {short(r.revision_hash)}</figcaption>
                  </figure>
                ))}
              </div>
            </div>
          )}
          {panel === "publish" && (
            <div className="ds-panel">
              <label className="prod-f"><span>The plan it is for</span>
                <select value={design.plan_id ?? ""} disabled={busy} onChange={(e) => void act(async () => { await S.setPlan(sb!, design.id, e.target.value || null); await reload(); }, "Couldn't set the plan.")}>
                  <option value="">Not chosen</option>
                  {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
              {pub.says.map((s) => <p key={s} className="vz-card-s">{s}</p>)}
              <h3 className="ds-h3">Approve revision {short(design.head_hash)}</h3>
              {toApprove.map((p) => <p key={p} className="vz-card-s ds-warn-t">• {p}</p>)}
              {!toApprove.length && headRev && approvalNotes(headRev.body).map((p) => <p key={p} className="vz-card-s">Note: {p}</p>)}
              <button type="button" className="btn-sec btn-sm self-start" disabled={busy || toApprove.length > 0 || approval?.revision_hash === design.head_hash}
                onClick={() => void act(async () => { await S.approve(sb!, design.id, design.head_hash!, note.trim()); haptic("success"); toast(`Revision ${short(design.head_hash)} approved.`); await reload(); }, "Couldn't approve it.")}>
                {approval?.revision_hash === design.head_hash ? "Approved" : "Approve this revision"}</button>
              {approval && (
                <>
                  <h3 className="ds-h3">Publish revision {short(approval.revision_hash)} to its plan</h3>
                  {toPublish.map((p) => <p key={p} className="vz-card-s ds-warn-t">• {p}</p>)}
                  {/* eslint-disable-next-line @next/next/no-img-element -- the approved picture as stored */}
                  {approvedRender?.data_url && <img src={approvedRender.data_url} alt="The approved revision's picture" className="ds-pub-img" />}
                  <button type="button" className="btn-pri btn-sm self-start" disabled={busy || toPublish.length > 0 || !!approval.plan_image_id}
                    onClick={() => void act(async () => {
                      if (!(await confirm({ title: "Publish to the plan?", body: "Its picture becomes one of the plan's pictures. A link shows it only after you review and publish that link again (Links). An earlier studio picture of this design leaves every link now.", confirmLabel: "Publish" }))) return;
                      await S.publishToPlan(sb!, { approval, render: approvedRender!, doc: data.revisions.find((r) => r.hash === approval.revision_hash)!.body, planId: design.plan_id! });
                      haptic("success"); toast("Published to the plan — review and publish its link to show it."); await reload();
                    }, "Couldn't publish it.")}>
                    {approval.plan_image_id ? "Published to the plan" : "Publish to the plan"}</button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
const NONE = new Set<string>();
/** Light as a filter over the view: warmer is sepia, the level is brightness. The design keeps the numbers; the view's
 *  filter is a custom property set on the element (no style object). */
const lightFilter = (d: DesignDoc) => `sepia(${Math.max(0, Math.min(0.55, (4200 - d.lighting.warmthK) / 4000)).toFixed(2)}) brightness(${(0.55 + d.lighting.level * 0.45).toFixed(2)})`;
function Lit({ doc, children }: { doc: DesignDoc; children: React.ReactNode }) {
  const el = useRef<HTMLDivElement | null>(null);
  const f = lightFilter(doc);
  useLayoutEffect(() => { el.current?.style.setProperty("--ds-light", f); }, [f]);
  return <div ref={el} className="ds-3d">{children}</div>;
}

function Compare({ data, doc, docView }: { data: S.Loaded; doc: DesignDoc; docView: (d: DesignDoc, key: string) => React.ReactNode }) {
  type Opt = { key: string; label: string; tag?: string; doc?: DesignDoc; src?: string };
  const opts: Opt[] = [
    { key: "draft", label: "This draft", doc },
    ...[...data.revisions].reverse().filter((r) => r.ok).map((r) => ({ key: `rev:${r.hash}`, label: `Revision ${short(r.hash)}`, tag: r.note ?? undefined, doc: r.body })),
    ...data.references.map((r) => ({ key: `ref:${r.id}`, label: r.label, tag: PROVENANCE_SHORT[r.provenance], src: r.data_url })),
    ...data.renders.filter((r) => r.data_url).map((r) => ({ key: `pic:${r.id}`, label: `Picture of ${short(r.revision_hash)}`, tag: r.revision_hash === contentHash(doc) ? "current" : "outdated", src: r.data_url! })),
  ];
  const photo = data.references.find((r) => r.role === "photo");
  const prev = data.revisions.length > 1 ? `rev:${data.revisions[data.revisions.length - 2].hash}` : "draft";
  const [b, setB] = useState(photo ? `ref:${photo.id}` : prev);
  const [a, setA] = useState("draft");
  const ob = opts.find((o) => o.key === b) ?? opts[0], oa = opts.find((o) => o.key === a) ?? opts[0];
  const side = (o: Opt): Side => ({ label: o.label, tag: o.tag, node: o.doc ? docView(o.doc, o.key) : (
    // eslint-disable-next-line @next/next/no-img-element -- a reference or picture as stored (data: URL)
    <img src={o.src} alt="" className="ds-cmp-img" />) });
  const diff = ob.doc && oa.doc ? diffDocs(ob.doc, oa.doc) : null;
  return (
    <div className="ds-cmp-wrap">
      <div className="ds-pick">
        <label className="prod-f"><span>Before</span><select value={b} onChange={(e) => setB(e.target.value)}>{opts.map((o) => <option key={o.key} value={o.key}>{o.label}{o.tag ? ` · ${o.tag}` : ""}</option>)}</select></label>
        <label className="prod-f"><span>After</span><select value={a} onChange={(e) => setA(e.target.value)}>{opts.map((o) => <option key={o.key} value={o.key}>{o.label}{o.tag ? ` · ${o.tag}` : ""}</option>)}</select></label>
      </div>
      <CompareSlider before={side(ob)} after={side(oa)} />
      {diff && <div className="ds-diff">{diff.same ? <p className="vz-card-s">The two are the same design.</p> : diff.says.map((s) => <p key={s} className="vz-card-s">{s}</p>)}</div>}
    </div>
  );
}

function Inspector({ doc, sel, run, onPick }: { doc: DesignDoc; sel: string | null; run: (ops: Op[], ok?: string) => boolean; onPick: (id: string | null) => void }) {
  const o = doc.objects.find((x) => x.id === sel) ?? null;
  const [kind, setKind] = useState("two_top");
  const num = (v: string) => (v.trim() === "" ? NaN : Number(v));
  return (
    <div className="ds-insp">
      {o ? (
        <>
          <h3 className="ds-h3">{o.label || kindOf(o.kind).name}</h3>
          <div className="ds-fields" key={`${o.id}:${o.x_in}:${o.y_in}:${o.w_in}:${o.d_in}:${o.h_in}:${o.rot_deg}`}>
            {(["x_in", "y_in"] as const).map((k) => (
              <label key={k} className="prod-f"><span>{k === "x_in" ? "Across (in)" : "Back to front (in)"}</span>
                <input inputMode="decimal" defaultValue={o[k]} onBlur={(e) => { const v = num(e.target.value); if (v !== o[k]) run([{ op: "move", id: o.id, x_in: k === "x_in" ? v : o.x_in, y_in: k === "y_in" ? v : o.y_in }]); }} />
              </label>
            ))}
            {(["w_in", "d_in", "h_in"] as const).map((k) => (
              <label key={k} className="prod-f"><span>{k === "w_in" ? "Wide" : k === "d_in" ? "Deep" : "Tall"} (in)</span>
                <input inputMode="decimal" defaultValue={o[k]} onBlur={(e) => { const v = num(e.target.value); if (v !== o[k]) run([{ op: "resize", id: o.id, [k]: v }]); }} />
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            <span className="vz-card-s">Turned {o.rot_deg}°</span>
            <button type="button" className="btn-ter btn-sm" onClick={() => run([{ op: "rotate", id: o.id, rot_deg: (o.rot_deg + 345) % 360 }])}>↺ 15°</button>
            <button type="button" className="btn-ter btn-sm" onClick={() => run([{ op: "rotate", id: o.id, rot_deg: (o.rot_deg + 15) % 360 }])}>↻ 15°</button>
            <button type="button" className="btn-ter btn-sm" onClick={() => run([{ op: "rotate", id: o.id, rot_deg: (o.rot_deg + 90) % 360 }])}>↻ 90°</button>
          </div>
          <label className="prod-f"><span>Material · {materialName(o.material)}</span>
            <select value={o.material ?? ""} onChange={(e) => { if (e.target.value) run([{ op: "setMaterial", id: o.id, material: e.target.value }]); }}>
              <option value="">Choose…</option>
              {MATERIALS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
          <div className="flex gap-2">
            <button type="button" className="btn-ter btn-sm" onClick={() => onPick(null)}>Done</button>
            <button type="button" className="btn-ter btn-sm ds-danger" onClick={() => { if (run([{ op: "remove", id: o.id }], "Removed — Undo brings it back.")) onPick(null); }}>Remove</button>
          </div>
        </>
      ) : <p className="vz-card-s">Pick a thing on the plan or in 3D to move, turn, resize or finish it — or drag it on the plan.</p>}
      <div className="ds-say">
        <label className="prod-f flex-1"><span>Add a fixture</span>
          <select value={kind} onChange={(e) => setKind(e.target.value)}>{CATALOG.filter((c) => allowedKind(c.kind)).map((c) => <option key={c.kind} value={c.kind}>{c.name}</option>)}</select>
        </label>
        <button type="button" className="btn-sec btn-sm" onClick={() => { const n = newObject(doc, kind, { x: doc.room.width_in / 2, y: doc.room.depth_in / 2 }); if (run([{ op: "add", object: n }], `Added ${kindOf(kind).name.toLowerCase()} in the middle — drag it into place.`)) onPick(n.id); }}>Add</button>
      </div>
    </div>
  );
}

function Lighting({ doc, setH }: { doc: DesignDoc; setH: (f: (h: H.History) => H.History) => void }) {
  const moving = useRef(false);
  // A slide is one step: a checkpoint when it starts, the light replaced as it moves, settled when it ends.
  const begin = () => { if (!moving.current) { moving.current = true; setH(H.checkpoint); } };
  const set = (patch: { warmthK?: number; level?: number }) => {
    begin();
    setH((h) => { const r = applyOps(h.present, [{ op: "setLighting", ...patch }]); return r.ok ? H.replace(h, r.doc) : h; });
  };
  const end = () => { if (moving.current) { moving.current = false; setH(H.settle); } };
  return (
    <div className="ds-light">
      <h3 className="ds-h3">Lighting</h3>
      <label className="prod-f"><span>Warmth · {doc.lighting.warmthK} K</span>
        <input type="range" min={1800} max={6500} step={100} value={doc.lighting.warmthK} onChange={(e) => set({ warmthK: Number(e.target.value) })} onPointerDown={begin} onKeyDown={begin} onPointerUp={end} onKeyUp={end} onBlur={end} />
      </label>
      <label className="prod-f"><span>Level · {doc.lighting.level.toFixed(1)}</span>
        <input type="range" min={0} max={2} step={0.1} value={doc.lighting.level} onChange={(e) => set({ level: Math.round(Number(e.target.value) * 10) / 10 })} onPointerDown={begin} onKeyDown={begin} onPointerUp={end} onKeyUp={end} onBlur={end} />
      </label>
    </div>
  );
}

function Signs({ doc, run }: { doc: DesignDoc; run: (ops: Op[], ok?: string) => boolean }) {
  const add = (menu: boolean) => {
    let n = 1; while (doc.signs.some((s) => s.id === `${menu ? "menu" : "sign"}_${n}`)) n++;
    run([{ op: "addSign", sign: { id: `${menu ? "menu" : "sign"}_${n}`, surface: menu ? "menu_board" : "side_wall", text: menu ? "MENU" : "NEW SIGN", tagline: null, lines: menu ? ["RISE · cold brew"] : null } }]);
  };
  return (
    <div className="ds-panel">
      <p className="vz-card-s">Words are kept as text and drawn over the picture — never baked into it — so they stay editable, and a picture saved from the design carries none of them.</p>
      {doc.signs.map((s) => (
        <fieldset key={`${s.id}:${s.text}:${s.tagline}:${(s.lines ?? []).join("|")}`} className="ds-signbox">
          <legend className="ds-h3">{s.surface === "menu_board" ? "Menu board" : `Sign · ${s.surface.replace(/_/g, " ")}`}</legend>
          <label className="prod-f"><span>{s.surface === "menu_board" ? "Heading" : "Text"}</span>
            <input defaultValue={s.text} maxLength={60} onBlur={(e) => { if (e.target.value !== s.text) run([{ op: "setSign", id: s.id, text: e.target.value }]); }} /></label>
          {s.surface !== "menu_board" && <label className="prod-f"><span>Tagline</span>
            <input defaultValue={s.tagline ?? ""} maxLength={60} onBlur={(e) => { const v = e.target.value.trim() || null; if (v !== s.tagline) run([{ op: "setSign", id: s.id, tagline: v }]); }} /></label>}
          {s.surface === "menu_board" && <label className="prod-f"><span>Menu lines (one a line)</span>
            <textarea rows={Math.max(3, (s.lines ?? []).length + 1)} defaultValue={(s.lines ?? []).join("\n")} onBlur={(e) => { const v = e.target.value.split("\n").map((x) => x.trim()).filter(Boolean); if (v.join("|") !== (s.lines ?? []).join("|")) run([{ op: "setSign", id: s.id, lines: v }]); }} /></label>}
          <button type="button" className="btn-ter btn-sm self-start ds-danger" onClick={() => run([{ op: "removeSign", id: s.id }], "Sign removed — Undo brings it back.")}>Remove</button>
        </fieldset>
      ))}
      <div className="flex gap-2"><button type="button" className="btn-sec btn-sm" onClick={() => add(false)}>Add a sign</button><button type="button" className="btn-sec btn-sm" onClick={() => add(true)}>Add a menu board</button></div>
    </div>
  );
}

function References({ design, data, doc, run, reload, onError }: { design: S.DesignRow; data: S.Loaded; doc: DesignDoc; run: (ops: Op[], ok?: string) => boolean; reload: () => Promise<void>; onError: (e: unknown, w: string) => void }) {
  const [role, setRole] = useState<RefRole>("photo");
  const [prov, setProv] = useState<Provenance>("actual");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const attached = new Set(doc.references.map((r) => r.id));
  const add = async (file: File | undefined) => {
    if (!file || !supabase) return;
    setBusy(true); setProblem(null);
    try {
      const data_url = await shrinkPicture(file);
      const input = { role, provenance: prov, label: label.trim() || ROLE_WORD[role], caption: null, data_url };
      const p = referenceProblems(input, data.references.length);
      if (p.length) { setProblem(p[0]); setBusy(false); return; }
      const id = await S.addReference(supabase, design.id, input);
      run([{ op: "attachRef", ref: { id, role, provenance: prov, label: input.label.slice(0, 80) } }], "Attached — save to keep it in the revision.");
      setLabel(""); await reload();
    } catch (e) { if (e instanceof Error && e.message === TOO_BIG) setProblem(TOO_BIG); else onError(e, "Couldn't attach that picture — try a JPEG, PNG or WebP."); }
    setBusy(false);
  };
  return (
    <div className="ds-panel">
      <p className="vz-card-s">Each reference says how far it can be trusted: actual (a photo of the real space), conceptual (an interpretation) or measured (real dimensions).</p>
      <div className="ds-thumbs">
        {data.references.map((r) => (
          <figure key={r.id} className="ds-thumb">
            {/* eslint-disable-next-line @next/next/no-img-element -- the reference as stored (data: URL) */}
            <img src={r.data_url} alt={r.label} />
            <figcaption className="vz-card-s"><span className={`k-tag ${r.provenance === "actual" ? "ok" : r.provenance === "measured" ? "blue" : "gold"}`} title={PROVENANCE_WORD[r.provenance]}>{PROVENANCE_SHORT[r.provenance]}</span> {ROLE_WORD[r.role]} · {r.label}</figcaption>
            <div className="flex gap-1">
              {attached.has(r.id)
                ? <button type="button" className="btn-ter btn-sm" onClick={() => run([{ op: "detachRef", id: r.id }])}>Detach</button>
                : <button type="button" className="btn-ter btn-sm" onClick={() => run([{ op: "attachRef", ref: { id: r.id, role: r.role, provenance: r.provenance, label: r.label.slice(0, 80) } }])}>Attach</button>}
              {!attached.has(r.id) && <button type="button" className="btn-ter btn-sm ds-danger" onClick={() => void (async () => { try { await S.removeReference(supabase!, r.id); await reload(); } catch (e) { onError(e, "Couldn't remove it."); } })()}>Delete</button>}
            </div>
          </figure>
        ))}
      </div>
      <div className="ds-fields">
        <label className="prod-f"><span>What it is</span>
          <select value={role} onChange={(e) => { const r = e.target.value as RefRole; setRole(r); setProv(ROLE_PROVENANCE[r][0]); }}>
            {(Object.keys(ROLE_WORD) as RefRole[]).map((r) => <option key={r} value={r}>{ROLE_WORD[r]}</option>)}
          </select></label>
        <label className="prod-f"><span>Provenance</span>
          <select value={prov} onChange={(e) => setProv(e.target.value as Provenance)}>
            {ROLE_PROVENANCE[role].map((p) => <option key={p} value={p}>{PROVENANCE_SHORT[p]}</option>)}
          </select></label>
        <label className="prod-f"><span>Label</span><input value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} placeholder={ROLE_WORD[role]} /></label>
      </div>
      <p className="vz-card-s">{PROVENANCE_WORD[prov]}. JPEG, PNG or WebP; shrunk to under 900 KB; 64–4,096 px a side; at most 12.</p>
      {problem && <p className="vz-card-s ds-warn-t" role="alert">{problem}</p>}
      <label className="btn-sec btn-sm self-start" aria-disabled={busy}>{busy ? "Attaching…" : "Attach a picture"}
        <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={busy} onChange={(e) => { void add(e.target.files?.[0]); e.target.value = ""; }} />
      </label>
    </div>
  );
}
