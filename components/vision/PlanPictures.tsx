"use client";
// A PLAN'S PICTURES (0478) — owners and admins add what a partner should see: a concept (an interpretation, not the actual
// place), a photo of the actual space (with the owner's permission), or a render of the studio's design. Each says which
// it is, on the link too. A picture reaches a link only when the link is reviewed and published again (0472); deleting one
// takes it off at once.
import { useCallback, useState } from "react";
import { useAsyncData } from "@/lib/useAsyncData";
import { supabase } from "@/lib/supabase";
import { IMAGE_KIND_WORD, type PlanImage } from "@/lib/visionPlans";
import { failureOr } from "@/lib/failureWords";

// arrives-with: 0478 — until it is applied the read says "Pictures arrive with database change 0478." and an add or remove fails in
// plain words; the panel is an owner's, inside a plan's editor, and nothing else depends on it.
const TOO_BIG = "That picture is too large even when shrunk — try a smaller one.";

const LABEL: Record<PlanImage["kind"], string> = {
  concept: "Conceptual interpretation — not the actual space, not measured",
  photo: "Photograph of the actual space, used with permission",
  render: "Rendered from the studio design — illustrative until measured",
};
const MAX = 880_000;   // under 0478's 900 KB cap

/** The file, resized to at most 1800px on its long side, as a WebP data: URL under the database's 900 KB limit. */
async function shrink(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  for (const [edge, q] of [[1800, 0.82], [1500, 0.78], [1200, 0.74], [1000, 0.7], [800, 0.66]] as const) {
    const s = Math.min(1, edge / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas"); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    const url = c.toDataURL("image/webp", q);
    if (url.startsWith("data:image/webp") && url.length <= MAX) return url;
    const jpg = c.toDataURL("image/jpeg", q);
    if (jpg.length <= MAX) return jpg;
  }
  throw new Error(TOO_BIG);
}

export default function PlanPictures({ planId }: { planId: string }) {
  const [err, setErr] = useState<string | null>(null);
  const [kind, setKind] = useState<PlanImage["kind"]>("concept");
  const [caption, setCaption] = useState("");
  const [busy, setBusy] = useState(false);
  const read = useCallback(async (): Promise<{ rows: (PlanImage & { sort: number })[]; note: string | null }> => {
    if (!supabase) return { rows: [], note: "Pictures can't be reached right now." };
    const { data, error } = await supabase.from("vision_plan_images").select("id, kind, caption, label, data_url, sort").eq("plan_id", planId).order("sort").order("created_at");
    if (error) return { rows: [], note: /vision_plan_images|does not exist|schema cache/i.test(error.message) ? "Pictures arrive with database change 0478." : failureOr(error, "Pictures couldn't be loaded just now.") };
    return { rows: (data ?? []).map((r) => ({ id: String(r.id), kind: r.kind as PlanImage["kind"], caption: r.caption, label: r.label, src: r.data_url, sort: r.sort })), note: null };
  }, [planId]);
  const state = useAsyncData(read, [read]);
  const rows = state.data?.rows ?? null;
  const load = state.reload;
  const shownErr = err ?? state.data?.note ?? (state.status === "error" ? "Pictures couldn't be loaded just now." : null);

  const add = async (file: File | undefined) => {
    if (!file || !supabase) return;
    setBusy(true); setErr(null);
    try {
      const data_url = await shrink(file);
      const { error } = await supabase.from("vision_plan_images").insert({ plan_id: planId, kind, caption: caption.trim() || null, label: LABEL[kind], data_url, sort: (rows?.length ?? 0) });
      if (error) { setErr(failureOr(error, "Couldn't add that picture.")); setBusy(false); return; }
      setCaption("");
    } catch (e) { setErr(e instanceof Error && e.message === TOO_BIG ? TOO_BIG : "Couldn't read that picture — try a JPEG, PNG or WebP."); setBusy(false); return; }
    setBusy(false);
    await load();
  };
  const remove = async (id: string) => {
    if (!supabase) return;
    const { error } = await supabase.from("vision_plan_images").delete().eq("id", id);
    if (error) setErr(failureOr(error, "Couldn't remove that picture.")); else await load();
  };

  return (
    <details className="vz-card" open={!!rows?.length}>
      <summary className="font-sans font-bold text-subhead cursor-pointer py-2">Pictures · {rows?.length ?? "…"}</summary>
      <p className="vz-card-s">What a partner sees for this option. Each picture says what it is. A link shows a new picture after you review and publish the link again.</p>
      {shownErr && <p className="vz-card-s" role="alert">{shownErr}</p>}
      <div className="flex flex-wrap gap-3">
        {(rows ?? []).map((r) => (
          <figure key={r.id} className="vp-pp-fig m-0 flex flex-col gap-1">
            {/* eslint-disable-next-line @next/next/no-img-element -- the picture as stored (data: URL) */}
            <img src={r.src} alt={r.caption ?? ""} className="vp-pp-img" />
            <figcaption className="vz-card-s"><b>{IMAGE_KIND_WORD[r.kind]}</b>{r.caption ? ` · ${r.caption}` : ""}</figcaption>
            <button type="button" className="btn-ter btn-sm self-start" onClick={() => void remove(r.id)}>Remove</button>
          </figure>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-2 mt-2">
        <label className="prod-f"><span>What it is</span>
          <select value={kind} onChange={(e) => setKind(e.target.value as PlanImage["kind"])}>
            <option value="concept">A concept (an interpretation)</option>
            <option value="photo">A photo of the actual space</option>
            <option value="render">A render of the studio design</option>
          </select>
        </label>
        <label className="prod-f vp-pp-cap"><span>Caption</span><input value={caption} maxLength={200} onChange={(e) => setCaption(e.target.value)} placeholder="e.g. Arriving from the courts" /></label>
        <label className="btn-sec btn-sm" aria-disabled={busy}>{busy ? "Adding…" : "Add a picture"}
          <input type="file" accept="image/*" hidden disabled={busy} onChange={(e) => { void add(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
      </div>
      <p className="vz-card-s">Label shown with it: {LABEL[kind]}</p>
    </details>
  );
}
