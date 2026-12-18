"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { authedFetch } from "@/lib/authedFetch";
import { useRealtimeTable } from "@/lib/realtime";
import { useAuth, roleOf } from "@/components/AuthProvider";
import { useAppStable } from "@/components/AppProvider";
import { SectionHeader } from "@/components/kit";
import { computeLoadout, towChecks, towChecklist, computeSpace, rigToBox, type TrailerProfile, type Loadout, type SpaceRig, type SpacePlan, type AssetDim } from "@/lib/loadout";
import { localToday } from "@/lib/dates";
import { useAsyncData } from "@/lib/useAsyncData";
import AsyncSection from "./AsyncSection";
import Icon from "@/components/Icon";
import { errorMessage } from "@/lib/errorMessage";
import Button from "./Button";
import { wrote } from "@/lib/wrote";
import { useChanged } from "@/lib/useChanged";
import { failureWords } from "@/lib/failureWords";
import { eventIsLiveNow } from "@/lib/eventLive";

// What the load-out agent and the vehicle lookup answer (R16: typed, not any) — read as the screens below read them.
type LoadPlan = { summary?: string; zones?: { zone: string; items?: string[]; note?: string }[]; at_risk?: { item: string; issue?: string; fix: string }[]; stacking?: string[]; load_order?: string[] };
type VehicleSpec = { resolved: string; tow_capacity_lb: number; seat_config: string; usable_cuft: number; cargo_cuft_all_seats_up: number; cargo_cuft_all_seats_down: number; note?: string };

const fmt = (n: number | null | undefined) => (n ?? 0).toLocaleString();
const ZONE_LABEL: Record<string, string> = { nose: "Nose (front)", axle: "Over axle", tail: "Tail (rear)" };

// Load-Out & Tow Plan — reads the trailer profile (0037) + the live event's pack
// items, then shows weight distribution, tow-rating checks, and a tow/tire checklist.
// `lockTo` embeds the load-out inside an event/stop's prep hub, scoped to that owner (no picker).
// Fetch state via useAsyncData — before, a failed trailer_profile fetch left `tp` null and the WHOLE
// component silently rendered nothing (not even an empty state) — now a failed load is a real error.
type EvRow = { id: string; title: string; is_live?: boolean; day?: string | null; plan_days?: number | null; start_time?: string | null };
type StopRow = { id: string; name: string; starts_at?: string | null };
type Board = { tp: TrailerProfile | null; assets: AssetDim[]; events: EvRow[]; stops: StopRow[] };

export default function TrailerLoadout({ lockTo }: { lockTo?: { kind: "event" | "stop"; id: string } } = {}) {
  const { profile } = useAuth();
  const { toast } = useAppStable();
  const isOwner = roleOf(profile) === "owner";
  const [labels, setLabels] = useState<string[]>([]);
  const [rig, setRig] = useState<SpaceRig>("trailer");
  const [sel, setSel] = useState<string | null>(null);
  const [plan, setPlan] = useState<LoadPlan | null>(null);
  const [planning, setPlanning] = useState(false);
  const [edit, setEdit] = useState(false);
  const [form, setForm] = useState<Partial<TrailerProfile>>({});
  const [veh, setVeh] = useState<{ q: string; pax: number; busy: boolean; spec: VehicleSpec | null }>({ q: "", pax: 2, busy: false, spec: null });

  const loader = useCallback(async (): Promise<Board> => {
    if (!supabase) return { tp: null, assets: [], events: [], stops: [] };
    const [t, a] = await Promise.all([
      supabase.from("trailer_profile").select("*").eq("id", 1).maybeSingle(),
      supabase.from("assets").select("name, len_in, width_in, height_in").not("len_in", "is", null),
    ]);
    if (t.error) throw new Error(t.error.message);
    if (a.error) throw new Error(a.error.message);
    const tp = (t.data as TrailerProfile) ?? null;
    const assets = (a.data as AssetDim[]) ?? [];
    if (lockTo) return { tp, assets, events: [], stops: [] };
    // Real events + truck stops (not archived test data); follow the live event, else the next
    // upcoming across both, else the first thing on the books — the loadout works for either owner.
    const [e, s] = await Promise.all([
      supabase.from("events").select("id,title,is_live,day,plan_days,start_time,sort").is("archived_at", null).order("day", { ascending: true, nullsFirst: false }).order("sort"),
      supabase.from("stops").select("id,name,starts_at,sort").is("archived_at", null).order("starts_at", { ascending: true, nullsFirst: false }).order("sort"),
    ]);
    if (e.error) throw new Error(e.error.message);
    if (s.error) throw new Error(s.error.message);
    return { tp, assets, events: (e.data as EvRow[]) ?? [], stops: (s.data as StopRow[]) ?? [] };
  }, [lockTo?.kind, lockTo?.id]);
  const board = useAsyncData(loader, [lockTo?.kind, lockTo?.id]);
  const { reload } = board;
  const assets = board.data?.assets ?? [];
  const events = board.data?.events ?? [];
  const stops = board.data?.stops ?? [];

  // Embedded in a hub → scope to that one owner, no picker. Otherwise resolve a default target
  // once the board loads: keep the current pick if it's still valid, else live event, else next
  // upcoming, else the first thing on the books.
  // During render (R17, lib/useChanged): the hub's owner, or — as each load lands — the pick kept if still on the books,
  // else the default. It was an effect, a render after the board, with the old pick drawn first.
  const lockKey = lockTo ? `${lockTo.kind === "stop" ? "s" : "e"}:${lockTo.id}` : null;
  const boardNew = useChanged(board.data);
  if (lockKey !== null) {
    if (sel !== lockKey) setSel(lockKey);
  } else if (boardNew && board.data) {
    const today = localToday(); // crew-facing "upcoming" — the operator's wall-clock day
    const kept = sel && (events.some((e) => `e:${e.id}` === sel) || stops.some((s) => `s:${s.id}` === sel)); // keep pick
    const live = events.find((e) => eventIsLiveNow(e));
    const up = events.find((e) => e.day && e.day >= today);
    const next = kept ? sel : live ? `e:${live.id}` : up ? `e:${up.id}` : events[0] ? `e:${events[0].id}` : stops[0] ? `s:${stops[0].id}` : null;
    if (next !== sel) setSel(next);
  }

  const targets = useMemo(() => lockTo ? [] : [
    // Grouped, not prefixed (DUO 2026-12-16): an emoji before every name cut a long event's off on an iPhone SE.
    ...events.map((e) => ({ key: `e:${e.id}`, label: e.title, group: "Events" })),
    ...stops.map((s) => ({ key: `s:${s.id}`, label: s.name, group: "Stops" })),
  ], [events, stops, lockTo]);

  // Pack labels + rig for the SELECTED event/stop drive the loadout weight + space. Separate,
  // sel-scoped fetch — left as its own concern (a miss here degrades to an empty pack list, not a
  // vanished page), same as the original.
  // A new target: its plan is cleared and, with no target, its pack list — during render (R17, lib/useChanged); the
  // reads are the effect's, and an answer for a target since left is dropped (`live`).
  if (useChanged(sel)) { setPlan(null); if (!sel) setLabels([]); }
  useEffect(() => {
    if (!supabase || !sel) return;
    let live = true;
    const [t, id] = sel.split(":");
    const col = t === "s" ? "stop_id" : "event_id";
    // Same rule as the on-hand ledger: an empty pack list on a failed read is read as "nothing to
    // pack" by the person loading the trailer.
    supabase.from("event_tasks").select("label,kind").eq(col, id).then(({ data, error }) => {
      if (error || !live) return;
      setLabels(((data as { label: string; kind: string }[]) ?? []).filter((x) => x.kind === "pack").map((x) => x.label));
    });
    supabase.from(t === "s" ? "stops" : "events").select("rig").eq("id", id).maybeSingle().then(({ data }) => {
      if (live) setRig(rigToBox((data as { rig: string | null } | null)?.rig));
    });
    return () => { live = false; };
  }, [sel]);

  useRealtimeTable(["trailer_profile", "event_tasks", "stops"], reload);

  const runPlan = async () => {
    if (!supabase || !sel || planning) return;
    setPlanning(true);
    try {
      const [t, id] = sel.split(":");
      const r = await authedFetch("/api/agents/spaceplan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(t === "s" ? { stop_id: id } : { event_id: id }),
      });
      const j = await r.json();
      if (!j.ok) { toast(j.error || "Couldn't plan the space", "error"); return; }
      setPlan(j);
    } catch (e) {
      toast(errorMessage(e, 160), "error");
    } finally { setPlanning(false); }
  };

  const saveProfile = async () => {
    if (!supabase) return;
    const { error } = await supabase.from("trailer_profile").update({ ...form, updated_at: new Date().toISOString() }).eq("id", 1);
    if (error) { toast(failureWords(error, "Couldn't save"), "error"); return; }
    toast("Trailer profile saved"); setEdit(false); setForm({}); reload();
  };
  // Vehicle-spec agent: look up the cargo bay + tow rating for a make/model, sized to the passenger
  // load, and apply it straight to the profile (least friction — no copy/paste of numbers).
  const lookupVehicle = async () => {
    if (!supabase || !veh.q.trim() || veh.busy) return;
    setVeh((v) => ({ ...v, busy: true }));
    try {
      const r = await authedFetch("/api/agents/vehiclespec", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vehicle: veh.q.trim(), passengers: veh.pax }),
      });
      const j = await r.json();
      if (!j.ok) { toast(j.error || "Couldn't look that up", "error"); setVeh((v) => ({ ...v, busy: false })); return; }
      // "Applied" only when the profile took it (R12b, F4): the load-out kept measuring the old vehicle under the message.
      const applied = await supabase.from("trailer_profile").update({
        veh_cargo_len_in: j.bay_len_in, veh_cargo_width_in: j.bay_width_in, veh_cargo_height_in: j.bay_height_in, veh_usable_pct: 85,
        tow_rating_lb: Math.round(j.tow_capacity_lb), tow_vehicle: j.resolved, updated_at: new Date().toISOString(),
      }).eq("id", 1);
      if (!wrote(applied, toast, `Found ${j.resolved}, but couldn't apply it`)) { setVeh((v) => ({ ...v, busy: false })); return; }
      setVeh((v) => ({ ...v, busy: false, spec: j }));
      toast(`${j.resolved}: ~${j.usable_cuft} cu ft for ${j.passengers} riders — applied`);
      reload();
    } catch (e) { toast(errorMessage(e, 160), "error"); setVeh((v) => ({ ...v, busy: false })); }
  };

  return (
    <AsyncSection state={board} isEmpty={(data) => data.tp === null} emptyTitle="No trailer profile yet" emptySub="Set one up to see weight and space checks." errorTitle="Couldn't load the load-out">
      {(data) => {
        const tp = data.tp;
        if (!tp) return null;
        const lo: Loadout = computeLoadout(labels, tp);
        const checks = towChecks(lo, tp);
        const zoneLb = (z: string) => lo.items.filter((i) => i.zone === z).reduce((s, i) => s + i.lb, 0);
        const space: SpacePlan = computeSpace(labels, tp, rig, assets);
        const numField = (k: keyof TrailerProfile, label: string) => (
          <label className="tl-f"><span>{label}</span>
            <input type="number" defaultValue={tp[k] as number ?? ""} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value === "" ? null : Number(e.target.value) }))} />
          </label>
        );

        return (
          <div className="adm-sec tl">
            <SectionHeader label="Load-out & tow plan" />
            {!lockTo && targets.length > 0 && (
              <select className="tl-evsel" value={sel ?? ""} onChange={(e) => setSel(e.target.value || null)} aria-label="Event or stop for this load-out">
                {(["Events", "Stops"] as const).map((g) => targets.some((t) => t.group === g) && (
                  <optgroup key={g} label={g}>{targets.filter((t) => t.group === g).map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</optgroup>
                ))}
              </select>
            )}

            <div className="tl-prof">
              <div className="tl-prof-main">
                <b>{tp.name}</b>
                <span>{tp.maker} · {tp.size_label} · GVWR {fmt(tp.gvwr_lb)} lb · {tp.tire_psi} PSI</span>
                <span>Tows with {tp.tow_vehicle}</span>
              </div>
              {isOwner && <button className="btn-ter shrink-0" onClick={() => { setForm({}); setEdit((e) => !e); }}>{edit ? "Close" : "Tune"}</button>}
            </div>

            {edit && isOwner && (
              <div className="tl-editform">
                {numField("gvwr_lb", "GVWR (lb)")}
                {numField("empty_lb", "Empty (lb)")}
                {numField("cargo_cap_lb", "Cargo cap (lb)")}
                {numField("tire_psi", "Tire PSI")}
                {numField("tow_rating_lb", "Tow rating (lb)")}
                {numField("tongue_limit_lb", "Tongue limit (lb)")}
                <label className="tl-f wide"><span>Tow vehicle</span>
                  <input type="text" defaultValue={tp.tow_vehicle ?? ""} onChange={(e) => setForm((f) => ({ ...f, tow_vehicle: e.target.value }))} /></label>
                <div className="tl-f wide" style={{ fontFamily: "var(--mono)", fontSize: 11, letterSpacing: 1, textTransform: "uppercase", color: "var(--bronze)", paddingTop: 4 }}>Trailer interior (in)</div>
                {numField("interior_len_in", "Length (in)")}
                {numField("interior_width_in", "Width (in)")}
                {numField("interior_height_in", "Height (in)")}
                {numField("usable_pct", "Usable %")}
                <div className="tl-f wide" style={{ fontFamily: "var(--mono)", fontSize: 11, letterSpacing: 1, textTransform: "uppercase", color: "var(--bronze)", paddingTop: 4 }}>Vehicle cargo bay (in)</div>
                <div className="tl-vlook">
                  <input aria-label="Vehicle — year, make and model" className="tl-vlook-q" type="text" value={veh.q} onChange={(e) => setVeh((v) => ({ ...v, q: e.target.value }))} placeholder="Year make model — e.g. 2026 Honda Pilot" onKeyDown={(e) => e.key === "Enter" && lookupVehicle()} />
                  <select className="tl-vlook-pax" value={veh.pax} onChange={(e) => setVeh((v) => ({ ...v, pax: Number(e.target.value) }))} aria-label="Passengers riding">
                    {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => <option key={n} value={n}>{n} {n === 1 ? "rider" : "riders"}</option>)}
                  </select>
                  <Button kind="secondary" compact onClick={lookupVehicle} disabled={veh.busy || !veh.q.trim()}>{veh.busy ? "…" : <><Icon name="sparkles" /> Look up & fit</>}</Button>
                </div>
                {veh.spec && (
                  <div className="tl-vspec">
                    <b>{veh.spec.resolved}</b> · est. tow {Number(veh.spec.tow_capacity_lb).toLocaleString()} lb
                    <div>{veh.spec.seat_config} <Icon name="arrowRight" /> <b>~{veh.spec.usable_cuft} cu ft</b> usable (seats-up {veh.spec.cargo_cuft_all_seats_up} · down {veh.spec.cargo_cuft_all_seats_down})</div>
                    {veh.spec.note && <div className="tl-bar-note">{veh.spec.note}</div>}
                    <div className="tl-bar-note">Expert estimate — applied to the cargo bay below; tune if you’ve measured it.</div>
                  </div>
                )}
                {numField("veh_cargo_len_in", "Length (in)")}
                {numField("veh_cargo_width_in", "Width (in)")}
                {numField("veh_cargo_height_in", "Height (in)")}
                {numField("veh_usable_pct", "Usable %")}
                <Button kind="primary" wide className="col-span-full" onClick={saveProfile}>Save trailer profile</Button>
              </div>
            )}

            <div className="tl-checks">
              {checks.map((c) => {
                const pct = Math.min(100, Math.round((c.used / c.limit) * 100));
                return (
                  <div key={c.label} className={`tl-bar ${c.level}`}>
                    <div className="tl-bar-top"><span>{c.label}</span><b>{fmt(c.used)} / {fmt(c.limit)} lb</b></div>
                    <div className="tl-bar-track"><div className="tl-bar-fill" style={{ width: `${pct}%` }} /></div>
                    <div className="tl-bar-note">{c.used <= c.limit ? `${fmt(c.limit - c.used)} lb headroom` : `${fmt(c.used - c.limit)} lb OVER — redistribute or leave gear`}</div>
                  </div>
                );
              })}
            </div>

            {/* SPACE — does it physically fit the chosen rig (trailer vs vehicle), updated live with the pack list */}
            <div className="tl-space">
              <div className="tl-space-h">
                <span>Space · {rig === "vehicle" ? `${tp.tow_vehicle || "Vehicle"} cargo` : tp.name}</span>
                {labels.length > 0 && <Button kind="quiet" onClick={runPlan} disabled={planning}>{planning ? "Planning…" : <><Icon name="sparkles" /> Plan the space</>}</Button>}
              </div>
              {!space.hasDims ? (
                <div className="tl-hint">{isOwner ? "Tap “Tune” and add the rig’s interior dimensions to see how much fits." : "Interior dimensions not set yet."}</div>
              ) : (
                <>
                  {([["Volume", space.usedCuft, space.usableCuft, "cu ft", space.cuftLevel], ["Floor", space.usedSqft, space.usableSqft, "sq ft", space.sqftLevel]] as const).map(([lab, used, limit, unit, lvl]) => {
                    const pct = Math.min(100, Math.round((used / (limit || 1)) * 100));
                    return (
                      <div key={lab} className={`tl-bar ${lvl}`}>
                        <div className="tl-bar-top"><span>{lab}</span><b>{used} / {limit} {unit}</b></div>
                        <div className="tl-bar-track"><div className="tl-bar-fill" style={{ width: `${pct}%` }} /></div>
                        <div className="tl-bar-note">{used <= limit ? `${Math.round((limit - used) * 10) / 10} ${unit} free` : `${Math.round((used - limit) * 10) / 10} ${unit} OVER — nest, stack, or leave gear`}</div>
                      </div>
                    );
                  })}
                  {space.items.length > 0 && (
                    <div className="tl-zone-items" style={{ marginTop: 8 }}>
                      {space.items.map((i) => <span key={i.label} className={`tl-chip${i.src === "measured" ? " measured" : ""}`} title={i.src === "measured" ? `Measured from asset: ${i.asset}` : "Estimated footprint"}>{i.label} · {i.cuft}cf</span>)}
                    </div>
                  )}
                </>
              )}
              {plan && (
                <div className="tl-plan">
                  {plan.summary && <div className="tl-plan-sum">{plan.summary}</div>}
                  {Array.isArray(plan.zones) && plan.zones.map((z, i) => (
                    <div key={i} className="tl-plan-zone">
                      <div className="tl-plan-zh">{z.zone}</div>
                      <div className="tl-zone-items">{(z.items ?? []).map((it: string) => <span key={it} className="tl-chip">{it}</span>)}</div>
                      {z.note && <div className="tl-bar-note">{z.note}</div>}
                    </div>
                  ))}
                  {Array.isArray(plan.at_risk) && plan.at_risk.length > 0 && (
                    <div className="tl-plan-risk">
                      <div className="tl-plan-zh">At risk</div>
                      {plan.at_risk.map((a, i) => <div key={i} className="tl-bar-note"><b>{a.item}</b> — {a.issue ? `${a.issue} · ` : ""}{a.fix}</div>)}
                    </div>
                  )}
                  {Array.isArray(plan.stacking) && plan.stacking.length > 0 && (
                    <div className="tl-plan-zone"><div className="tl-plan-zh">Claw back space</div><ul className="tl-plan-ul">{plan.stacking.map((s: string, i: number) => <li key={i}>{s}</li>)}</ul></div>
                  )}
                  {Array.isArray(plan.load_order) && plan.load_order.length > 0 && (
                    <div className="tl-plan-zone"><div className="tl-plan-zh">Load order (last in = first out)</div><ol className="tl-plan-ol">{plan.load_order.map((s: string, i: number) => <li key={i}>{s}</li>)}</ol></div>
                  )}
                </div>
              )}
            </div>

            <LoadMap lo={lo} />

            {labels.length === 0 ? (
              <div className="tl-hint">Generate the pack list (above) to map where each item rides.</div>
            ) : (
              <div className="tl-zones">
                {(["nose", "axle", "tail"] as const).map((z) => (
                  <div key={z} className="tl-zone">
                    <div className="tl-zone-h">{ZONE_LABEL[z]} · {fmt(zoneLb(z))} lb</div>
                    <div className="tl-zone-items">
                      {lo.items.filter((i) => i.zone === z).map((i) => <span key={i.label} className="tl-chip">{i.label} · {i.lb}</span>)}
                      {!lo.items.some((i) => i.zone === z) && <span className="tl-chip empty">—</span>}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="tl-ck">
              <div className="tl-ck-h">Tow &amp; tire check — before every roll</div>
              {towChecklist(tp).map((s, i) => (
                <label key={i} className="tl-ck-item min-h-11"><input type="checkbox" /><span>{s}</span></label>
              ))}
            </div>
          </div>
        );
      }}
    </AsyncSection>
  );
}

function LoadMap({ lo }: { lo: Loadout }) {
  const gx = (pct: number) => 70 + (Math.min(pct, 20) / 20) * 250; // tongue gauge: 0..20% → x 70..320
  const mark = gx(lo.tonguePct);
  const inRange = lo.tonguePct >= 10 && lo.tonguePct <= 15;
  return (
    <svg viewBox="0 0 340 196" width="100%" className="tl-map" role="img" aria-label="Trailer load map showing weight by zone">
      <circle cx="16" cy="78" r="5" fill="#a97c3f" />
      <polygon points="21,78 70,58 70,98" fill="#241a12" stroke="#a97c3f" strokeWidth="1" />
      <rect x="70" y="42" width="250" height="72" rx="6" fill="#120e0a" stroke="#3a3027" strokeWidth="1" />
      <line x1="150" y1="46" x2="150" y2="110" stroke="#2a2219" strokeDasharray="3 3" />
      <line x1="236" y1="46" x2="236" y2="110" stroke="#2a2219" strokeDasharray="3 3" />
      <rect x="200" y="37" width="20" height="6" rx="2" fill="#a97c3f" />
      <rect x="200" y="113" width="20" height="6" rx="2" fill="#a97c3f" />
      <text x="110" y="34" textAnchor="middle" style={{ fill: "var(--cream-m)", fontFamily: "var(--mono)", fontSize: 11, letterSpacing: 0.3 }}>NOSE</text>
      <text x="193" y="34" textAnchor="middle" style={{ fill: "var(--cream-m)", fontFamily: "var(--mono)", fontSize: 11, letterSpacing: 0.3 }}>OVER AXLE</text>
      <text x="278" y="34" textAnchor="middle" style={{ fill: "var(--cream-m)", fontFamily: "var(--mono)", fontSize: 11, letterSpacing: 0.3 }}>TAIL</text>
      <text x="110" y="82" textAnchor="middle" style={{ fill: "#f5f1e8", fontFamily: "var(--sans)", fontSize: 13, fontWeight: 600 }}>{lo.items.filter(i => i.zone === "nose").reduce((s, i) => s + i.lb, 0)}</text>
      <text x="193" y="82" textAnchor="middle" style={{ fill: "#f5f1e8", fontFamily: "var(--sans)", fontSize: 13, fontWeight: 600 }}>{lo.items.filter(i => i.zone === "axle").reduce((s, i) => s + i.lb, 0)}</text>
      <text x="278" y="82" textAnchor="middle" style={{ fill: "#f5f1e8", fontFamily: "var(--sans)", fontSize: 13, fontWeight: 600 }}>{lo.items.filter(i => i.zone === "tail").reduce((s, i) => s + i.lb, 0)}</text>
      <text x="110" y="98" textAnchor="middle" style={{ fill: "#9b9284", fontFamily: "var(--sans)", fontSize: 11 }}>lb</text>
      <text x="193" y="98" textAnchor="middle" style={{ fill: "#9b9284", fontFamily: "var(--sans)", fontSize: 11 }}>lb</text>
      <text x="278" y="98" textAnchor="middle" style={{ fill: "#9b9284", fontFamily: "var(--sans)", fontSize: 11 }}>lb</text>
      <rect x="70" y="156" width="250" height="8" rx="4" fill="#241a12" />
      <rect x={gx(10)} y="156" width={gx(15) - gx(10)} height="8" rx="4" fill="#2f5d4f" />
      <rect x={mark - 1.5} y="151" width="3" height="18" rx="1.5" fill={inRange ? "#c8a661" : "#b82420"} />
      <text x="70" y="146" style={{ fill: "var(--cream-m)", fontFamily: "var(--mono)", fontSize: 11 }}>TONGUE {lo.tonguePct}% · target 10–15%</text>
      <text x="320" y="182" textAnchor="end" style={{ fill: "var(--cream-m)", fontFamily: "var(--sans)", fontSize: 11 }}>≈ {lo.tongueLb} lb on the hitch</text>
    </svg>
  );
}
