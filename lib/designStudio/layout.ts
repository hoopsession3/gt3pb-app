// THE STORE'S ROOM AS A DESIGN, AND BACK (2026-12-16). Pure. The studio doesn't draw rooms of its own: a design starts
// from one of The store's rooms (lib/vision Layout), and is drawn by The store's own plan and 3D views, through this
// adapter. A room's things keep their ids, kinds, places and sizes; a design's rotation is any angle, but The store
// draws quarter turns, so the drawing shows the nearest one.
import { kindOf, type Item, type Layout } from "../vision";
import { eyeOf, homeCamera } from "../vision3d";
import { DESIGN_SCHEMA, ID, emptyDoc, type Camera, type DesignDoc, type DesignObject } from "./model";

const shortId = (id: string, i: number) => { const s = id.toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40); return ID.test(s) ? s : `o${i}`; };
/** The default views of a room: its corner, the entrance (the door, if there is one) and from above. */
export function defaultCameras(l: Pick<Layout, "width_in" | "depth_in" | "items">): Camera[] {
  const W = l.width_in, D = l.depth_in, door = l.items.find((i) => i.kind === "door");
  const r = (x: number) => Math.round(x * 10) / 10, home = homeCamera({ width_in: W, depth_in: D }), e = eyeOf(home);   // The store's own corner view
  return [
    { id: "corner", label: "Corner", eye: { x_in: r(e[0]), y_in: r(e[2]), z_in: r(e[1]) }, target: { x_in: r(home.target[0]), y_in: r(home.target[2]), z_in: r(home.target[1]) } },
    { id: "entrance", label: "Entrance", eye: { x_in: door?.x_in ?? W / 2, y_in: door ? Math.min(D, door.y_in + 12) : D, z_in: 64 }, target: { x_in: W / 2, y_in: D / 3, z_in: 42 } },
    { id: "above", label: "From above", eye: { x_in: W / 2, y_in: D * 0.62, z_in: Math.max(W, D) * 1.2 }, target: { x_in: W / 2, y_in: D / 2, z_in: 0 } },
  ];
}
/** A design document made from one of The store's rooms (its things, a default sign and the default views). */
export function fromLayout(l: Layout, name = l.name): DesignDoc {
  const doc = emptyDoc({ name: l.name.slice(0, 160), width_in: l.width_in, depth_in: l.depth_in, ceiling_in: l.ceiling_in, measured: !/^illustrative/i.test(l.name) }, name.slice(0, 160));
  const seen = new Set<string>();
  doc.objects = l.items.map((it, i): DesignObject => {
    let id = shortId(it.id, i); while (seen.has(id)) id = `${id.slice(0, 36)}${i}`; seen.add(id);
    return { id, kind: it.kind, label: it.label, x_in: it.x_in, y_in: it.y_in, rot_deg: it.rot, w_in: it.w_in, d_in: it.d_in, h_in: Math.min(it.h_in, l.ceiling_in), material: null, library_ref: it.library_id ?? null };
  });
  doc.cameras = defaultCameras(l); doc.activeCamera = "corner";
  doc.signs = [{ id: "main", surface: "back_wall", text: "GT3 PERFORMANCE BAR", tagline: "Clean fuel. Every day.", lines: null }];
  if (l.items.some((i) => i.kind === "menu_board")) doc.signs.push({ id: "menu", surface: "menu_board", text: "MENU", tagline: null, lines: ["RISE · cold brew", "Nitro on tap", "Bone broth"] });
  return { ...doc, schema: DESIGN_SCHEMA };
}
const quarter = (deg: number) => (((Math.round(deg / 90) * 90) % 360) + 360) % 360 as Item["rot"];
/** The design drawn as a Store room, for The store's PlanView and Store3D. */
export function toLayout(doc: DesignDoc, id: string): Layout {
  return {
    id, name: doc.name, width_in: doc.room.width_in, depth_in: doc.room.depth_in, ceiling_in: doc.room.ceiling_in, notes: null,
    items: doc.objects.map((o, i): Item => ({ id: o.id, kind: o.kind, label: o.label, x_in: o.x_in, y_in: o.y_in, rot: quarter(o.rot_deg), w_in: o.w_in, d_in: o.d_in, h_in: o.h_in, why: kindOf(o.kind).why || null, pillars: kindOf(o.kind).pillars, sort: i, library_id: o.library_ref })),
  };
}
/** A new object of a catalog kind, placed at a point (its id unique in the design). */
export function newObject(doc: DesignDoc, kind: string, at: { x: number; y: number }): DesignObject {
  const k = kindOf(kind); let n = 1; const base = kind.slice(0, 34);
  while (doc.objects.some((o) => o.id === `${base}_${n}`)) n++;
  const w = Math.min(k.w, doc.room.width_in), d = Math.min(k.d, doc.room.depth_in);
  return { id: `${base}_${n}`, kind, label: null, x_in: Math.min(doc.room.width_in - w / 2, Math.max(w / 2, at.x)), y_in: Math.min(doc.room.depth_in - d / 2, Math.max(d / 2, at.y)), rot_deg: 0, w_in: w, d_in: d, h_in: Math.min(k.h, doc.room.ceiling_in), material: null, library_ref: null };
}
/** The materials the studio offers (ids, as the design keeps them). */
export const MATERIALS = [
  { id: "white_oak", name: "White oak" }, { id: "walnut", name: "Walnut" }, { id: "honed_concrete", name: "Honed concrete" },
  { id: "terrazzo", name: "Terrazzo" }, { id: "brushed_brass", name: "Brushed brass" }, { id: "matte_black", name: "Matte black steel" },
  { id: "cream_plaster", name: "Cream lime plaster" }, { id: "stainless", name: "Stainless steel" }, { id: "cork", name: "Cork" },
] as const;
export const materialName = (id: string | null) => (id ? MATERIALS.find((m) => m.id === id)?.name ?? id.replace(/[_-]/g, " ") : "Not chosen");
