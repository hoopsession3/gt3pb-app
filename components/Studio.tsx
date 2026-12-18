"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "./AuthProvider";
import { supabase } from "@/lib/supabase";
import { authedFetch } from "@/lib/authedFetch";
import { useRealtimeTable } from "@/lib/realtime";
import { useAsyncData } from "@/lib/useAsyncData";
import { uploadToBucket } from "@/lib/uploads";
import { raiseAlertClient } from "@/lib/clientAlerts";
import { GTM_PLAY_NAMES } from "@/lib/strategy";
import { useOperatorSection } from "@/components/OperatorNav";
import Sheet, { CloseButton } from "@/components/Sheet";
import { usePagerLevel } from "@/components/SwipePager";
import Icon from "@/components/Icon";
import { InfoRow } from "@/components/kit";
import { wrote } from "@/lib/wrote";
import { useAppStable } from "./AppProvider";

type CLink = { id: string; event_id: string | null; stop_id: string | null; play_key: string | null };
import BrandCalendar from "./BrandCalendar";
import BrandKit from "./BrandKit";
import RoadFlyer from "./RoadFlyer";
import LetterFlyer from "./LetterFlyer";
import EmptyState from "./EmptyState";
import { lintCaption } from "@/lib/captionLint";
import { isBlank } from "@/lib/formGuard";
import { clickable } from "@/lib/a11y";
import { goPlanTab } from "@/lib/planNav";
import { useConfirm } from "@/components/ConfirmSheet";
import { canOf } from "@/lib/roles";
import GoLine from "@/components/GoLine";
import Button from "./Button";
import Said from "./Said";
import { rovingKeys, rovingTab } from "./roving";
import { segTabId, tabPanel } from "./controls";
import { useLatestRead } from "@/lib/useLatestRead";
import type { TablesInsert } from "@/lib/database.types";
import { plainFailure, failureWords } from "@/lib/failureWords";
import { feedMoves, movedFeed, placeWords, type FeedMove } from "@/lib/feedOrder";
import LongPress from "./LongPress";
import { announce } from "./Announcer";

// STUDIO — the collaborative marketing studio. Her money-maker, his taste → built around
// collaboration: real-time co-editing (Supabase Realtime presence + broadcast), real version
// history, scheduling, titles, status/approval, and a suave on-brand caption engine.
/* eslint-disable @typescript-eslint/no-explicit-any */

type Media = { url: string; type: string; focal?: { x: number; y: number } };
// The nine spots a focal point can be set to without a pointer: thirds of the frame, named as a person would say them.
const FOCAL_SPOTS: readonly (readonly [number, number, string])[] = [
  [15, 15, "top left"], [50, 15, "top"], [85, 15, "top right"],
  [15, 50, "left"], [50, 50, "center"], [85, 50, "right"],
  [15, 85, "bottom left"], [50, 85, "bottom"], [85, 85, "bottom right"],
];   // where each sits is app/tailwind.css focal-spot's, by its data-x and data-y
type Item = {
  id: string; kind: string; channel: string; title: string; hook: string | null; caption: string | null;
  hashtags: string[]; status: string; review_note: string | null; scheduled_for: string | null; campaign?: string | null;
  updated_at: string; updated_by: string | null; event_id?: string | null; created_by?: string | null;
  canva_design_id?: string | null; canva_edit_url?: string | null; export_url?: string | null; published_url?: string | null;
  media_url?: string | null; media_type?: string | null; media?: Media[] | null; grid_sort?: number | null;
};
type Version = { id: string; title: string | null; hook: string | null; caption: string | null; hashtags: string[] | null; status: string | null; label: string | null; edited_by: string | null; created_at: string };

// Brand's views, in the order its row shows them — and the order a sideways swipe turns through them.
type StudioView = "calendar" | "board" | "grid" | "flyer" | "letter" | "brand";
const STUDIO_VIEWS: readonly { key: StudioView; label: string }[] = [
  { key: "board", label: "Board" }, { key: "calendar", label: "Calendar" }, { key: "grid", label: "Grid" },
  { key: "flyer", label: "Flyer" }, { key: "letter", label: "Letter" }, { key: "brand", label: "Kit" },
];
// cls is the grid dot's (.ig-tag); tone is the status tag's (the kit's .k-tag). The dot's names are its own: as
// .st-review it took the strategy desk's review box too, and an "In review" dot drew 33px wide (2026-10-09).
const STATUS: Record<string, { label: string; cls: string; tone: string }> = {
  draft: { label: "Draft", cls: "ig-draft", tone: "" }, review: { label: "In review", cls: "ig-review", tone: " gold" },
  changes: { label: "Changes", cls: "ig-changes", tone: " crit" }, approved: { label: "Approved", cls: "ig-approved", tone: " ok" },
  scheduled: { label: "Scheduled", cls: "ig-scheduled", tone: " blue" }, published: { label: "Published", cls: "ig-published", tone: " ok" },
};
const KINDS = ["post", "carousel", "reel", "story", "caption", "email", "menu_card", "promo", "blog"];
// Format → the real frame aspect ratio + label, so the mockup matches what posts on the platform.
const FORMATS: Record<string, { ratio: string; label: string }> = {
  post: { ratio: "4 / 5", label: "Post · 4:5" }, carousel: { ratio: "4 / 5", label: "Carousel · 4:5" },
  reel: { ratio: "9 / 16", label: "Reel · 9:16" }, story: { ratio: "9 / 16", label: "Story · 9:16" },
  menu_card: { ratio: "1 / 1", label: "1:1" }, promo: { ratio: "1 / 1", label: "1:1" },
};
const fmtFor = (kind: string) => FORMATS[kind] ?? { ratio: "1 / 1", label: "1:1" };
const CHANNELS = ["instagram", "tiktok", "site", "email", "print", "other"];
const fmtDate = (s: string | null) => s ? new Date(s).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
// rough best-time windows by channel (engagement-rule-of-thumb; tune with real analytics later)
const bestTime = (channel: string) => channel === "tiktok"
  ? "Tue–Thu, 6–10am or 7–11pm — TikTok skews early + late."
  : channel === "email" ? "Tue/Thu mornings, 9–11am."
  : "Tue–Fri, 11am–1pm or 7–9pm ET — IG lunch + evening windows.";

// <video preload="metadata"> with no `poster` shows blank/white (especially iOS Safari) until played —
// metadata-only preload doesn't decode a paintable frame. Seeking to a small offset once metadata is
// known forces the browser to decode and paint that frame, giving every video tile a real thumbnail.
function VideoThumb({ src }: { src: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  return (
    <video ref={ref} className="ig-vid" src={src} muted playsInline preload="metadata"
      onLoadedMetadata={() => { const v = ref.current; if (v) v.currentTime = Math.min(0.15, v.duration > 0 ? v.duration / 2 : 0.15); }} />
  );
}

export default function Studio() {
  const { setSection } = useOperatorSection();
  const { toast } = useAppStable();
  const goCompanyCal = () => goPlanTab("calendar", { setSection });
  const { user, profile } = useAuth();
  // The door to the one copy editor is drawn only for those Settings shows it to: an owner or an
  // admin. An event manager keeps the brand kit here (2026-10-06, the settings round).
  const canCopy = canOf(profile).admin;
  const me = useMemo(() => ({ id: user?.id ?? "anon", name: profile?.display_name || user?.email?.split("@")[0] || "Crew" }), [user?.id, profile?.display_name, user?.email]);
  const [filter, setFilter] = useState<string>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const dragId = useRef<string | null>(null);
  // Grid-preview covers that failed to load (expired/broken URL) — background-image fails silently with
  // no error event, so a broken cover used to render as a blank tile with only a status dot on it,
  // nothing telling the crew it needed a re-add. Tracked so a broken cover falls back to the same
  // "tap to add a photo" placeholder a genuinely-empty piece gets.
  const [brokenCovers, setBrokenCovers] = useState<Set<string>>(new Set());
  const [view, setView] = useState<StudioView>(() => {
    const v = typeof window !== "undefined" ? localStorage.getItem("gt3-studio-view") : null;
    // ONE NAME, AND THE WORK FIRST (2026-10-10, the crew round). It was "Brand" in More, "Studio" over the page and
    // "Brand" again on the brand kit's tab, and it opened on a second calendar — Plan is the calendar. The section
    // is Brand, the kit is the Kit, and a first visit opens on the board of pieces in progress.
    return v === "calendar" || v === "brand" || v === "grid" || v === "flyer" || v === "letter" ? v : "board";
  });

  // Swallowed error → [] → a studio that says you have written nothing. Everything below filters
  // this one list, so the calendar, the board, the grid and every count derive from it: one failed
  // read emptied the whole surface at once and called it "no content".
  const loader = useCallback(async (): Promise<Item[]> => {
    if (!supabase) return [];
    const { data, error } = await supabase.from("content_items").select("*").order("updated_at", { ascending: false }).limit(100);
    if (error) throw new Error(error.message);
    return (data as Item[]) ?? [];
  }, []);
  const board = useAsyncData(loader, []);
  const load = board.reload;
  // Dragging a tile reorders the feed before the writes land. useAsyncData owns the list now, so
  // the optimistic order lives here as an explicit overlay rather than as a setState on the data —
  // same instant feel, and the server's answer still wins the moment it arrives.
  const [dragOrder, setDragOrder] = useState<string[] | null>(null);
  const items = useMemo(() => {
    const base = board.data ?? [];
    if (!dragOrder) return base;
    return base.map((it) => { const i = dragOrder.indexOf(it.id); return i >= 0 ? { ...it, grid_sort: i } : it; });
  }, [board.data, dragOrder]);
  // Live board across users.
  useRealtimeTable("content_items", load);

  const create = async (scheduledISO?: string, eventId?: string | null) => {
    if (!supabase) return;
    const { data } = await supabase.from("content_items").insert({ title: "", created_by: me.id, updated_by: me.id, scheduled_for: scheduledISO ?? null, event_id: eventId ?? null }).select("id").single();
    if (data?.id) { await load(); setOpenId(data.id); }
  };
  const pickView = (v: StudioView) => { setView(v); if (typeof window !== "undefined") localStorage.setItem("gt3-studio-view", v); };
  // The views are pages: a sideways swipe on the studio turns to the next one (components/SwipePager),
  // in the order the row shows them; past the last, on to the lane's next section.
  usePagerLevel({ keys: STUDIO_VIEWS.map((x) => x.key), current: view, go: (k) => pickView(k as StudioView), depth: 1 });

  const shown = filter === "all" ? items : items.filter((i) => i.status === filter);
  // feed order: manual grid_sort first, then newest by date — drag tiles, or press one, to plan the feed
  const feed = [...shown].sort((a, b) => (a.grid_sort ?? 1e9) - (b.grid_sort ?? 1e9) || (b.scheduled_for || b.updated_at).localeCompare(a.scheduled_for || a.updated_at));
  const feedIds = feed.map((f) => f.id);
  const reorderFeed = async (orderedIds: string[]): Promise<boolean> => {
    if (!supabase) return false;
    setDragOrder(orderedIds);
    // The feed's order is the database's once every tile's place is (R12b, F4): a refused one was dropped unread, and
    // the grid snapped back on the next read with nothing said.
    const answers = await Promise.all(orderedIds.map((idv, i) => supabase!.from("content_items").update({ grid_sort: i }).eq("id", idv)));
    const refused = answers.find((a) => a.error);
    if (refused) wrote(refused, toast, "Couldn't keep the feed's new order");
    await load();
    setDragOrder(null);
    return !refused;
  };
  // A piece moved without a drag (R35 — UX11-09): from its tile's long-press menu or from the piece itself, and said.
  const moveTile = async (idv: string, to: FeedMove) => {
    const next = movedFeed(feedIds, idv, to);
    if (next && (await reorderFeed(next))) announce(`Moved to ${placeWords(next, idv)}`);
  };
  const moveIn = (idv: string) => feedMoves(feedIds, idv).map((m) => ({ key: m.key, label: m.label, run: () => { void moveTile(idv, m.key); } }));
  if (openId) {
    const place = feedIds.includes(openId) ? { words: placeWords(feedIds, openId), moves: moveIn(openId) } : null;
    return <StudioEditor id={openId} me={me} place={place} onClose={() => { setOpenId(null); load(); }} />;
  }
  const onDropTile = (targetId: string) => {
    const from = dragId.current; dragId.current = null;
    if (!from || from === targetId) return;
    const ids = feed.map((f) => f.id);
    const fi = ids.indexOf(from), ti = ids.indexOf(targetId);
    if (fi < 0 || ti < 0) return;
    ids.splice(ti, 0, ids.splice(fi, 1)[0]);
    reorderFeed(ids);
  };
  return (
    <div className="adm-sec">
      {board.status === "error" && (
        <Said as="p" className="load-failed">
          Couldn&apos;t load the studio — this is not &ldquo;no content&rdquo;. Nothing here has been lost.{" "}
          <button type="button" className="btn-ter" onClick={() => load()}>Try again</button>
        </Said>
      )}
      <div className="studio-top">
        {/* Six views: chips that wrap, so every one is in sight on a phone (a segmented control of six scrolled two
            of them out of view). They are pages — a swipe turns them — so the row is a tab list. */}
        <div className="flex flex-wrap gap-x-2 gap-y-4 min-w-0" role="tablist" aria-label="View" onKeyDown={(e) => rovingKeys(e, STUDIO_VIEWS.length, STUDIO_VIEWS.findIndex((x) => x.key === view), (i) => pickView(STUDIO_VIEWS[i].key))}>
          {STUDIO_VIEWS.map((x, i) => (
            <button key={x.key} type="button" role="tab" aria-selected={view === x.key} id={segTabId("studio-view", x.key)} aria-controls="studio-view" tabIndex={rovingTab(i, STUDIO_VIEWS.findIndex((v) => v.key === view))} className={`k-chip sm${view === x.key ? " on" : ""}`} onClick={() => pickView(x.key)}>{x.label}</button>
          ))}
        </div>
        {view !== "brand" && view !== "flyer" && view !== "letter" && <button type="button" className="btn-pri btn-sm shrink-0" onClick={() => create()}><Icon name="sparkles" /> New piece</button>}
      </div>

      {/* The view the tabs show (R12 — the 10/10 audit, F7: a tab panel). */}
      <div {...tabPanel("studio-view", view)}>
      {view === "flyer" ? (
        <RoadFlyer />
      ) : view === "letter" ? (
        <LetterFlyer />
      ) : view === "brand" ? (
        <>
          <BrandKit canEdit />
          {/* SiteCopyEditor no longer mounts here (2026-07-30 audit): Settings › "Copy & wording"
              declares itself the one home for every guest-facing line ("so nothing is duplicated
              or piecemeal") — yet this tab mounted the identical full editor. One editor, one
              home; this is the door.
              ONE LINE, ONE JUMP (2026-10-06, the settings round). The door was a sentence and a
              button that wrote the panel's open flag and scrolled on its own 120ms timer — the third
              copy of the jump that lib/anchors exists to be the only one of. It is the same one-line
              link every old spot keeps now (components/GoLine), and it opens the panel the same way
              every other jump does. Settings shows the copy editor to an owner or an admin, so they
              are the ones who get the line. */}
          {canCopy && <GoLine to="settings" anchor="set-copy">Copy</GoLine>}
        </>
      ) : view === "calendar" ? (
        <>
          <div className="cal-xlink">
            <span className="cal-xlink-t">This is your <b>content</b> calendar — scheduled posts &amp; shoots.</span>
            <button type="button" className="cal-xlink-go" onClick={goCompanyCal}>See everything on the Company calendar <Icon name="arrowRight" /></button>
          </div>
          <BrandCalendar onOpen={setOpenId} onCreate={(iso, evId) => create(iso, evId)} />
        </>
      ) : view === "grid" ? (
        <>
          <div className="subnav" role="group" aria-label="Filter">
            {["all", ...Object.keys(STATUS)].map((k) => (
              <button key={k} type="button" className={`k-chip sm${filter === k ? " on" : ""}`} aria-pressed={filter === k} onClick={() => setFilter(k)}>{k === "all" ? "All" : STATUS[k].label}</button>
            ))}
          </div>
          <div className="ig-note">Instagram feed preview — drag a tile, or press and hold one, to plan the feed; tap to open.</div>
          {shown.length === 0 ? (
            <EmptyState title="No pieces yet" sub="Add a design (export the PNG from Canva) and it shows in the grid." />
          ) : (
            <div className="ig-grid">
              {feed.map((it) => {
                // cover = first item of the media array (source of truth), else the synced cover, else the Canva export
                const cover = (Array.isArray(it.media) && it.media[0]) || (it.media_url ? { url: it.media_url, type: it.media_type || "image" } : null);
                const rawImg = cover && cover.type !== "video" ? cover.url : (it.export_url || null);
                const vid = cover && cover.type === "video" ? cover.url : null;
                // background-image fails silently on a broken/expired URL — a real <img> + onError lets a
                // broken cover fall back to the same placeholder an empty piece gets, instead of a blank tile.
                const img = rawImg && !brokenCovers.has(it.id) ? rawImg : null;
                return (
                  <LongPress key={it.id} title={it.title || "Untitled"} items={[{ key: "open", label: "Open", run: () => setOpenId(it.id) }, ...moveIn(it.id)]}>
                  {(press) => (
                  <button type="button" {...press.bind} className="ig-cell pressable" onClick={() => setOpenId(it.id)}
                    draggable onDragStart={() => { dragId.current = it.id; }} onDragOver={(e) => e.preventDefault()} onDrop={() => onDropTile(it.id)}
                    aria-label={`${it.title || "Untitled"}, ${placeWords(feedIds, it.id)} in the feed`}>
                    {img && (
                      <img className="ig-img" src={img} alt=""
                        style={(cover && "focal" in cover && cover.focal) ? { objectPosition: `${cover.focal.x}% ${cover.focal.y}%` } : undefined}
                        onError={() => setBrokenCovers((s) => (s.has(it.id) ? s : new Set(s).add(it.id)))} />
                    )}
                    {vid && <VideoThumb src={vid} />}
                    {!img && !vid && <span className="ig-ph"><b>{it.title || "Untitled"}</b><span>tap to add a photo</span></span>}
                    {vid && <span className="ig-reel">▶</span>}
                    {(it.media?.length ?? 0) > 1 && <span className="ig-multi">▦</span>}
                    {(img || vid) && it.status !== "published" && (
                      <span className={`ig-tag ${STATUS[it.status]?.cls ?? ""}`} role="img" aria-label={STATUS[it.status]?.label ?? it.status} title={STATUS[it.status]?.label ?? it.status} />
                    )}
                  </button>
                  )}
                  </LongPress>
                );
              })}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="subnav" role="group" aria-label="Filter">
            {["all", ...Object.keys(STATUS)].map((k) => (
              <button key={k} type="button" className={`k-chip sm${filter === k ? " on" : ""}`} aria-pressed={filter === k} onClick={() => setFilter(k)}>
                {k === "all" ? "All" : STATUS[k].label}
              </button>
            ))}
          </div>
          {shown.length === 0 ? (
            <EmptyState title="No pieces yet" sub="Start one — draft a caption with the engine, collaborate in real time, schedule it." />
          ) : (
            <div className="studio-grid">
              {shown.map((it) => (
                <button key={it.id} type="button" className="studio-card" onClick={() => setOpenId(it.id)}>
                  <div className="studio-card-h">
                    <span className={`k-tag${STATUS[it.status]?.tone ?? ""}`}>{STATUS[it.status]?.label ?? it.status}</span>
                    <span className="studio-card-ch">{it.channel}</span>
                  </div>
                  <div className="studio-card-t">{it.title || "Untitled"}</div>
                  {it.campaign && <span className="k-tag gold mt-1.5">{it.campaign}</span>}
                  {it.caption && <div className="studio-card-c">{it.caption}</div>}
                  <div className="studio-card-f">{it.scheduled_for ? <><Icon name="calendar" /> {fmtDate(it.scheduled_for)}</> : `Edited ${fmtDate(it.updated_at)}`}</div>
                </button>
              ))}
            </div>
          )}
        </>
      )}
      </div>
    </div>
  );
}

function StudioEditor({ id, me, place, onClose }: { id: string; me: { id: string; name: string }; place: { words: string; moves: { key: string; label: string; run: () => void }[] } | null; onClose: () => void }) {
  const { toast } = useAppStable();
  const confirm = useConfirm();
  const [item, setItem] = useState<Item | null>(null);
  const [title, setTitle] = useState(""); const [hook, setHook] = useState(""); const [caption, setCaption] = useState("");
  const [campaign, setCampaign] = useState(""); const [campaigns, setCampaigns] = useState<string[]>([]);
  const [tags, setTags] = useState(""); const [status, setStatus] = useState("draft");
  const [titleErr, setTitleErr] = useState(false);   // set when a blank-title piece is blocked from advancing
  const [sched, setSched] = useState(""); const [note, setNote] = useState("");
  const [eventId, setEventId] = useState<string>(""); const [evs, setEvs] = useState<{ id: string; title: string | null; day: string | null; day_label: string | null }[]>([]);
  const [stopId, setStopId] = useState<string>(""); const [stops, setStops] = useState<{ id: string; name: string | null; starts_at: string | null; when_label: string | null }[]>([]);
  const [links, setLinks] = useState<CLink[]>([]); // many-to-many: events + stops + plays (0169)
  const [peers, setPeers] = useState<{ id: string; name: string }[]>([]);
  const [savedAt, setSavedAt] = useState<string>("");
  // A save that did not land says so where "Saved" stood (R12b, F4): it read "Saved 3:41 PM" over a refused write.
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  const [showVers, setShowVers] = useState(false);
  const [itemFailed, setItemFailed] = useState(false); // read failed ≠ still loading
  // caption engine
  const [brief, setBrief] = useState(""); const [drafting, setDrafting] = useState(false);
  const [options, setOptions] = useState<any[]>([]);
  const [draftErr, setDraftErr] = useState<string | null>(null);  // why no options came back (0325 sweep)
  // Canva + Webflow muscle
  const [pub, setPub] = useState<{ edit: string | null; png: string | null; live: string | null }>({ edit: null, png: null, live: null });
  const [pubBusy, setPubBusy] = useState(""); const [pubErr, setPubErr] = useState("");
  const [campBusy, setCampBusy] = useState(false);
  const [rep, setRep] = useState<any | null>(null); const [repBusy, setRepBusy] = useState(false);
  const [libOpen, setLibOpen] = useState(false); const [lib, setLib] = useState<Media[]>([]);
  const [kitOpen, setKitOpen] = useState(false);
  const [mediaList, setMediaList] = useState<Media[]>([]);
  const [active, setActive] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [aiFilled, setAiFilled] = useState(false); // title/hook/tags were just proposed by studio-photo — clears on first manual edit
  const fileRef = useRef<HTMLInputElement>(null);
  const chRef = useRef<any>(null);
  const saveTimer = useRef<any>(null);
  // Live identity for the realtime channel — read inside the subscribe effect so identity churn
  // (auth/profile refresh, co-editor join, dev HMR) never re-keys the studio-${id} socket.
  const meRef = useRef(me); useEffect(() => { meRef.current = me; }, [me]);

  // "No versions yet" on a failed read reads as "this piece has never been edited", on the one
  // panel whose entire job is to prove otherwise.
  const [versFailed, setVersFailed] = useState(false);
  const readVersions = useLatestRead();   // read, then set — the newest read's answer only (R17, lib/useLatestRead)
  const loadVersions = useCallback(() => readVersions(async () => (supabase
    ? await supabase.from("content_versions").select("*").eq("content_id", id).order("created_at", { ascending: false }).limit(40)
    : null), (r) => {
    if (!r) return;
    if (r.error) { setVersFailed(true); return; }
    setVersFailed(false);
    setVersions((r.data as Version[]) ?? []);
  }), [readVersions, id]);

  // Load the piece + its versions when the editor opens (or the piece changes).
  useEffect(() => {
    if (!supabase) return;
    let cancelled = false;
    supabase.from("content_items").select("campaign").not("campaign", "is", null).then(({ data, error }) => { if (!error) setCampaigns([...new Set(((data as { campaign: string }[]) ?? []).map((r) => r.campaign).filter(Boolean))]); });
    supabase.from("content_items").select("*").eq("id", id).single().then(({ data, error }) => {
      // A failed read used to fall through this guard and leave `item` null — and the render below
      // treats null as "still loading", so the editor sat on "Loading…" forever with no way out.
      // A hang is a worse lie than an empty state: it never even claims to have finished.
      if (cancelled) return;
      if (error || !data) { setItemFailed(true); return; }
      setItemFailed(false);
      const it = data as Item;
      setItem(it); setTitle(it.title || ""); setHook(it.hook || ""); setCaption(it.caption || "");
      setTags((it.hashtags || []).join(", ")); setStatus(it.status); setNote(it.review_note || ""); setCampaign(it.campaign || "");
      setSched(it.scheduled_for ? new Date(it.scheduled_for).toISOString().slice(0, 16) : "");
      setPub({ edit: it.canva_edit_url ?? null, png: it.export_url ?? null, live: it.published_url ?? null });
      const ml = Array.isArray((it as any).media) && (it as any).media.length
        ? ((it as any).media as { url: string; type: string }[])
        : (it.media_url ? [{ url: it.media_url, type: it.media_type || "image" }] : []);
      setMediaList(ml); setActive(0);
      setEventId(it.event_id ?? "");
      setStopId((it as any).stop_id ?? "");
    });
    supabase.from("content_links").select("id, event_id, stop_id, play_key").eq("content_id", id)
      .then(({ data }) => { if (!cancelled) setLinks((data as CLink[]) ?? []); });
    loadVersions();
    return () => { cancelled = true; };
  }, [id, loadVersions]);

  // Real-time co-editing: presence (who's here) + broadcast (live field patches). Subscribes EXACTLY
  // once per piece (deps [id]); identity is read from meRef.current so churn never re-keys the socket.
  // A PRIVATE room (R22, 0428 — the 10/10 audit, security F12): only whoever can read the piece may join it, hear it or
  // type into it. As a public channel anyone with the app's public key and the piece's id could do all three.
  //
  // ITS NAME IS ITS RULE, SO A LEAVING ROOM IS WAITED FOR (R35 — the fresh audit's FE11-10): the room must be called
  // studio-<piece> (0428 admits whoever can read the piece by that name), and a client hands back the channel already
  // under a name until its leave is answered — so a piece closed and opened again within that round trip joined the
  // leaving room, heard nothing and showed no one, in silence. A room of the same name still here is let go first.
  useEffect(() => {
    if (!supabase) return;
    const sb = supabase;
    let live = true;
    let joined: ReturnType<typeof sb.channel> | null = null;
    const topic = `realtime:studio-${id}`;
    void (async () => {
      for (const prior of sb.getChannels().filter((c) => c.topic === topic)) await sb.removeChannel(prior).catch(() => {});
      if (!live) return;
      joined = join();
    })();
    return () => { live = false; if (joined) void sb.removeChannel(joined); chRef.current = null; };
    function join() {
    const ch = sb.channel(`studio-${id}`, { config: { private: true, presence: { key: meRef.current.id } } });
    ch.on("presence", { event: "sync" }, () => {
      const state = ch.presenceState() as any;
      const list = Object.values(state).flat().map((p: any) => ({ id: p.id, name: p.name }));
      setPeers(list.filter((p: any) => p.id !== meRef.current.id));
    });
    ch.on("broadcast", { event: "patch" }, ({ payload }: any) => {
      if (payload.by === meRef.current.id) return;
      if (payload.field === "title") setTitle(payload.value);
      else if (payload.field === "hook") setHook(payload.value);
      else if (payload.field === "caption") setCaption(payload.value);
      else if (payload.field === "tags") setTags(payload.value);
    });
    ch.subscribe(async (st: string) => { if (st === "SUBSCRIBED") await ch.track({ id: meRef.current.id, name: meRef.current.name }); });
    chRef.current = ch;
    return ch;
    }
  }, [id]);

  // Events for the relational link (upcoming + a little past).
  useEffect(() => {
    if (!supabase) return;
    const since = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
    // Link pickers: a failed read leaves them EMPTY rather than pretending the business has no
    // events or stops. Keeping the previous list is the honest fallback for a picker.
    supabase.from("events").select("id, title, day, day_label").is("archived_at", null).gte("day", since).order("day").limit(60).then(({ data, error }) => { if (!error) setEvs(data ?? []); });
    supabase.from("stops").select("id, name, starts_at, when_label").is("archived_at", null).order("starts_at", { ascending: false }).limit(60).then(({ data, error }) => { if (!error) setStops((data as any) ?? []); });
  }, []);

  const persist = useCallback(async (patch: Record<string, any>) => {
    if (!supabase) return;
    const { error } = await supabase.from("content_items").update({ ...patch, updated_by: me.id }).eq("id", id);
    if (error) { setSaveErr(plainFailure(error) ?? "try again"); return; }
    setSaveErr(null);
    setSavedAt(new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
  }, [id, me.id]);

  // Save the media array + keep the single cover columns (media_url/type) in sync for the grid.
  const saveMedia = async (list: Media[]) => {
    setMediaList(list);
    await persist({ media: list, media_url: list[0]?.url ?? null, media_type: list[0]?.type ?? null });
  };
  // Attach post media — one or many photos/videos (carousel). Uploads to the public 'content' bucket.
  const uploadMedia = async (files: FileList) => {
    if (!supabase || !files.length) return;
    const wasEmpty = mediaList.length === 0;
    setUploading(true);
    const added: { url: string; type: string }[] = [];
    let firstImageMime = "";
    for (const file of Array.from(files)) {
      const res = await uploadToBucket({ bucket: "content", file, prefix: id });
      if ("error" in res) { setPubErr(failureWords(res.error, "Upload failed")); continue; }
      const type = file.type.startsWith("video") ? "video" : "image";
      added.push({ url: res.url, type });
      if (type === "image" && !firstImageMime) firstImageMime = file.type;
    }
    if (added.length) await saveMedia([...mediaList, ...added]);
    setUploading(false);
    // The first photo dropped on a brand-new, still-untitled piece gets read and proposes a
    // title/hook/tags (Smart Intake's pattern, scoped to Studio — see app/api/agents/studio-photo).
    // Only fires once per piece: a later photo added to an existing carousel, or a piece that
    // already has a title, is left alone.
    const firstImg = added.find((m) => m.type === "image");
    if (wasEmpty && firstImg && firstImageMime && isBlank(title)) void classifyPhoto(firstImg.url, firstImageMime);
  };

  // Best-effort proposal — never blocks or fails the upload, which has already succeeded by the time
  // this runs. Only fills fields that are still blank (checked against this closure's title/hook/tags,
  // captured at upload time — a user typing a title in the ~1-2s the classify call is in flight is an
  // accepted, narrow race, not worth a ref for how rarely it'll actually collide).
  const classifyPhoto = async (url: string, mime: string) => {
    try {
      const r = await authedFetch("/api/agents/studio-photo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url, mime, channel: item?.channel }) });
      const j = await r.json();
      if (!j.ok || !j.proposal) return;
      const { title: t, hook: h, tags: tg } = j.proposal;
      let filled = false;
      if (isBlank(title) && t) { edit("title", t); filled = true; }
      if (isBlank(hook) && h) { edit("hook", h); filled = true; }
      if (isBlank(tags) && Array.isArray(tg) && tg.length) { edit("tags", tg.join(", ")); filled = true; }
      if (filled) setAiFilled(true);
    } catch { /* the photo's already attached either way */ }
  };
  const removeMedia = async (i: number) => {
    const list = mediaList.filter((_, j) => j !== i);
    setActive((a) => Math.max(0, Math.min(a, list.length - 1)));
    await saveMedia(list);
  };
  const makeCover = async (i: number) => { const list = [...mediaList]; const [m] = list.splice(i, 1); await saveMedia([m, ...list]); setActive(0); };
  // Tap the mockup to set the focal point — where the crop centers — so one photo frames right in
  // every format (4:5 post, 9:16 reel/story) without re-cropping.
  const setFocalAt = async (x: number, y: number) => {
    const list = mediaList.map((m, j) => (j === active ? { ...m, focal: { x, y } } : m));
    await saveMedia(list);
  };
  const setFocal = async (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.round(Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100)));
    const y = Math.round(Math.max(0, Math.min(100, ((e.clientY - r.top) / r.height) * 100)));
    await setFocalAt(x, y);
  };
  const focalPos = (m: Media | null) => (m?.focal ? `${m.focal.x}% ${m.focal.y}%` : "center");

  // local edit → broadcast immediately + debounced autosave
  const edit = (field: "title" | "hook" | "caption" | "tags", value: string) => {
    if (field === "title") setTitle(value); else if (field === "hook") setHook(value);
    else if (field === "caption") setCaption(value); else setTags(value);
    chRef.current?.send({ type: "broadcast", event: "patch", payload: { by: me.id, field, value } });
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      const patch: any = {};
      if (field === "tags") patch.hashtags = value.split(",").map((s) => s.trim()).filter(Boolean);
      else patch[field] = value;
      persist(patch);
    }, 1100);
  };

  const snapshot = async (label: string) => {
    if (!supabase) return;
    const { error } = await supabase.from("content_versions").insert({
      content_id: id, title, hook, caption, status, label,
      hashtags: tags.split(",").map((s) => s.trim()).filter(Boolean), edited_by: me.id,
    });
    if (error) setSaveErr(`the version wasn't kept — ${plainFailure(error)}`);
    loadVersions();
  };

  const saveVersion = async () => {
    await persist({ title, hook, caption, hashtags: tags.split(",").map((s) => s.trim()).filter(Boolean) });
    await snapshot("edited");
  };

  const setStage = async (next: string, extra: Record<string, any> = {}, label?: string) => {
    // A piece can't move past draft without a title — no more "Untitled" going out for review/approval.
    if (next !== "draft" && next !== "changes" && isBlank(title)) { setTitleErr(true); return; }
    setStatus(next);
    await persist({ status: next, ...extra });
    await snapshot(label ?? next);
    // approval notifications (→ alerts spine → in-app inbox + web push)
    const t = (title || "Untitled").slice(0, 80);
    if (next === "review") {
      await raiseAlertClient({ severity: "important", category: "content", title: `Content ready for review — ${t}`, body: `${me.name} submitted "${t}" for approval.`, link: `/crew?post=${id}` });
    } else if (next === "approved" && item?.created_by && item.created_by !== me.id) {
      await raiseAlertClient({ severity: "fyi", category: "content", kind: "content_approved", subjectId: item.id, title: `✅ Approved — ${t}`, body: `${me.name} approved "${t}". Ready to schedule/publish.`, link: "/crew", targetUserId: item.created_by });
    } else if (next === "changes" && item?.created_by && item.created_by !== me.id) {
      await raiseAlertClient({ severity: "important", category: "content", title: `✏️ Changes requested — ${t}`, body: extra.review_note ? String(extra.review_note) : `${me.name} requested changes on "${t}".`, link: "/crew", targetUserId: item.created_by });
    }
  };

  const schedule = async () => {
    if (!sched) return;
    await setStage("scheduled", { scheduled_for: new Date(sched).toISOString() }, "scheduled");
  };

  const requestChanges = async () => {
    await persist({ review_note: note });
    await setStage("changes", { review_note: note }, "changes");
  };

  const restore = async (v: Version) => {
    setTitle(v.title || ""); setHook(v.hook || ""); setCaption(v.caption || ""); setTags((v.hashtags || []).join(", "));
    chRef.current?.send({ type: "broadcast", event: "patch", payload: { by: me.id, field: "caption", value: v.caption || "" } });
    await persist({ title: v.title, hook: v.hook, caption: v.caption, hashtags: v.hashtags || [] });
    await snapshot("restored");
  };

  const draft = async () => {
    if (!supabase || drafting || !brief.trim()) return;
    setDrafting(true); setOptions([]); setDraftErr(null);
    // Both failure paths said the same thing as success-with-nothing: the spinner stopped, the
    // options list stayed empty, and you were left to guess whether the model had no ideas or the
    // request never landed. The route ALREADY returns { ok:false, error } — nothing read it.
    try {
      const r = await authedFetch("/api/agents/caption", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ brief, kind: item?.kind, channel: item?.channel }) });
      const j = await r.json();
      if (j.ok) setOptions(j.options ?? []);
      else setDraftErr(String(j.error ?? "the writer didn't answer").slice(0, 160));
    } catch (e) { setDraftErr(e instanceof Error ? plainFailure(e) : "the request didn't land"); }
    setDrafting(false);
  };

  const callStudio = async (path: string, body: any) => {
    const r = await authedFetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return r.json();
  };
  const makeCanva = async () => {
    if (!supabase || pubBusy) return;
    setPubBusy("design"); setPubErr("");
    const j = await callStudio("/api/studio/canva", { content_id: id, action: "design" });
    if (j.ok) { setPub((p) => ({ ...p, edit: j.canva_edit_url })); if (j.canva_edit_url) window.open(j.canva_edit_url, "_blank"); }
    else setPubErr(String(j.error ?? "").includes("not configured") ? "Canva isn't connected yet (token + brand template needed)." : `Canva: ${plainFailure(j.error)}`);
    setPubBusy("");
  };
  const exportCanva = async () => {
    if (!supabase || pubBusy) return;
    setPubBusy("export"); setPubErr("");
    const j = await callStudio("/api/studio/canva", { content_id: id, action: "export" });
    if (j.ok) setPub((p) => ({ ...p, png: j.export_url })); else setPubErr(`Export: ${plainFailure(j.error)}`);
    setPubBusy("");
  };
  const unpublishSite = async () => {
    if (!supabase || pubBusy) return;
    if (!(await confirm({ title: "Take this off the live GT3 site?", body: "The design stays in Webflow as a draft.", confirmLabel: "Take it off" }))) return;
    setPubBusy("unpublish"); setPubErr("");
    const j = await callStudio("/api/studio/publish", { content_id: id, action: "unpublish" });
    if (j.ok) { setPub((p) => ({ ...p, live: null })); setStatus("approved"); loadVersions(); }
    else setPubErr(`Unpublish: ${plainFailure(j.error)}`);
    setPubBusy("");
  };

  const publish = async () => {
    if (!supabase || pubBusy) return;
    if (!(await confirm({ title: "Publish this to the live GT3 site?", confirmLabel: "Publish" }))) return;
    setPubBusy("publish"); setPubErr("");
    const j = await callStudio("/api/studio/publish", { content_id: id });
    if (j.ok) { setPub((p) => ({ ...p, live: j.published_url })); setStatus("published"); loadVersions(); }
    else setPubErr(String(j.error ?? "").includes("not configured") ? "Webflow isn't connected yet (token + site/collection needed)." : `Publish: ${plainFailure(j.error)}`);
    setPubBusy("");
  };

  // A plain function, not a hook (R14): named use… it read as one, and the hooks rule called it a hook inside a callback.
  const takeOption = (o: any) => {
    const t = o.title || title, h = o.hook || "", cap = o.caption || "", tags = (o.hashtags || []).join(", ");
    setTitle(t); setHook(h); setCaption(cap); setTags(tags);
    chRef.current?.send({ type: "broadcast", event: "patch", payload: { by: me.id, field: "caption", value: cap } });
    persist({ title: t, hook: h, caption: cap, hashtags: (o.hashtags || []) });
    setOptions([]); setBrief("");
  };

  const setMeta = async (field: "kind" | "channel", value: string) => {
    setItem((it) => it ? { ...it, [field]: value } : it);
    await persist({ [field]: value });
  };

  // ── Relational helpers: when a piece is tied to an event, plan the campaign around it ──
  const linkedEv = useMemo(() => evs.find((e) => e.id === eventId), [evs, eventId]);
  const linkedStop = useMemo(() => stops.find((s) => s.id === stopId), [stops, stopId]);
  const stopWhen = (s: { starts_at: string | null; when_label: string | null }) => s.when_label || (s.starts_at ? new Date(s.starts_at).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }) : "");
  const scheduleRel = async (offsetDays: number) => {
    if (!linkedEv?.day) return;
    const [y, m, d] = linkedEv.day.split("-").map(Number);
    const dt = new Date(y, m - 1, d + offsetDays, 9, 0);
    setSched(dt.toISOString().slice(0, 16));
    await persist({ scheduled_for: dt.toISOString() });
  };
  const briefFromEvent = () => {
    if (!linkedEv) return;
    setBrief(`Promote ${linkedEv.title || "our event"}${linkedEv.day_label ? ` (${linkedEv.day_label})` : ""}. Education-first — lead with the why, sell by talking less.`);
  };
  const genCampaign = async () => {
    if (!supabase || !eventId || campBusy) return;
    if (!(await confirm({ title: "Generate a teaser, a day-of and a recap for this event?", body: "Three drafts will be added to the calendar.", confirmLabel: "Generate" }))) return;
    setCampBusy(true); setPubErr("");
    try {
      const r = await authedFetch("/api/agents/campaign", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ event_id: eventId, channel: item?.channel }) });
      const j = await r.json();
      if (j.ok) onClose(); // back to the calendar to see the arc laid out
      else setPubErr(String(j.error ?? "").includes("ANTHROPIC") ? "AI isn't switched on yet — add the API key." : `Campaign: ${plainFailure(j.error)}`);
    } catch { setPubErr("Couldn't reach the campaign agent."); }
    setCampBusy(false);
  };

  // Repurpose this caption into Story / Reel script / email / site blurb.
  const doRepurpose = async () => {
    if (!supabase || repBusy) return;
    setRepBusy(true); setPubErr("");
    try {
      const r = await authedFetch("/api/agents/repurpose", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content_id: id, caption, title }) });
      const j = await r.json();
      if (j.ok) setRep(j); else setPubErr(`Repurpose: ${plainFailure(j.error)}`);
    } catch { setPubErr("Couldn't reach the repurpose agent."); }
    setRepBusy(false);
  };
  const spinOff = async (kind: string, cap: string) => {
    if (!supabase) return;
    const { data } = await supabase.from("content_items").insert({ title: `${title || "Untitled"} · ${kind}`, kind, caption: cap, created_by: me.id, updated_by: me.id, event_id: eventId || null }).select("id").single();
    if (data?.id) onClose();
  };
  const copyText = (t: string) => { try { navigator.clipboard?.writeText(t); } catch { /* */ } };
  // Media library — every photo/video already uploaded across pieces, to reuse without re-uploading.
  const openLibrary = async () => {
    if (!supabase) return;
    setLibOpen(true);
    const { data } = await supabase.from("content_items").select("media, media_url, media_type").limit(200);
    const seen = new Set<string>(); const all: Media[] = [];
    for (const row of (data as any[]) ?? []) {
      const arr: Media[] = Array.isArray(row.media) && row.media.length ? row.media : (row.media_url ? [{ url: row.media_url, type: row.media_type || "image" }] : []);
      for (const m of arr) { if (m?.url && !seen.has(m.url)) { seen.add(m.url); all.push({ url: m.url, type: m.type || "image" }); } }
    }
    setLib(all);
  };
  const addFromLibrary = async (m: Media) => { await saveMedia([...mediaList, { url: m.url, type: m.type }]); setLibOpen(false); };

  if (!item && itemFailed) return (
    <div className="adm-sec">
      <Said as="p" className="load-failed">
        Couldn&apos;t open this piece. It hasn&apos;t been changed — the read failed.{" "}
        <button type="button" className="btn-ter" onClick={onClose}>Back to the studio</button>
      </Said>
    </div>
  );
  if (!item) return <div className="adm-sec"><div className="oa-empty">Loading…</div></div>;
  const cur = mediaList[active] || mediaList[0] || null;
  const lint = lintCaption(caption);
  const isVertical = item.kind === "reel" || item.kind === "story";

  return (
    <div className="adm-sec">
      <div className="studio-top">
        <button type="button" className="studio-back" onClick={onClose}>‹ Studio</button>
        <div className="studio-presence">
          <span className={`k-tag${STATUS[status]?.tone ?? ""}`}>{STATUS[status]?.label ?? status}</span>
          {peers.map((p) => <span key={p.id} className="studio-peer" title={`${p.name} is here`}>{p.name.slice(0, 1).toUpperCase()}</span>)}
          {saveErr ? <Said as="span" className="studio-saved text-red-hover" assertive>Not saved — {saveErr}</Said> : savedAt && <span className="studio-saved">Saved {savedAt}</span>}
        </div>
      </div>

      <div className="studio-meta">
        <select aria-label="Kind" className="insp-in" value={item.kind} onChange={(e) => setMeta("kind", e.target.value)}>{KINDS.map((k) => <option key={k} value={k}>{k}</option>)}</select>
        <select aria-label="Channel" className="insp-in" value={item.channel} onChange={(e) => setMeta("channel", e.target.value)}>{CHANNELS.map((c) => <option key={c} value={c}>{c}</option>)}</select>
        <input aria-label="Campaign or theme" className="insp-in" list="studio-campaigns" value={campaign} onChange={(e) => setCampaign(e.target.value)} onBlur={() => { const v = campaign.trim() || null; if (v !== (item.campaign ?? null)) persist({ campaign: v }); }} placeholder="Campaign / theme" maxLength={60} />
        <datalist id="studio-campaigns">{campaigns.map((c) => <option key={c} value={c} />)}</datalist>
        {/* Additive links (0169): one piece can promote an event, run at a stop, AND serve a play —
            each link is a taxonomy edge for reporting. The FIRST event/stop also fills the legacy
            primary columns so the calendar + campaign flows keep working unchanged. */}
        <select aria-label="Link to an event, a stop or a play" className="insp-in" value="" onChange={async (e) => {
          const v = e.target.value; if (!v || !supabase) return;
          const row: TablesInsert<"content_links"> = { content_id: id };
          if (v.startsWith("e:")) row.event_id = v.slice(2);
          else if (v.startsWith("s:")) row.stop_id = v.slice(2);
          else if (v.startsWith("p:")) row.play_key = v.slice(2);
          const { data, error } = await supabase.from("content_links").insert(row).select("id, event_id, stop_id, play_key").single();
          // A link that didn't take says so (R35): a refused insert — already linked, or not the person's to link — went in silence.
          if (error) { toast(failureWords(error, "Couldn't link it"), "error"); return; }
          setLinks((p) => [...p, data as CLink]);
          if (row.event_id && !eventId) { setEventId(row.event_id); persist({ event_id: row.event_id }); }
          if (row.stop_id && !stopId) { setStopId(row.stop_id); persist({ stop_id: row.stop_id }); }
        }} title="Link this piece to events, truck stops, or strategy plays">
          <option value="">🔗 ＋ Link to…</option>
          {evs.length > 0 && <optgroup label="Events">{evs.map((ev) => <option key={ev.id} value={`e:${ev.id}`}>🎪 {ev.day_label || ev.day || ""} · {ev.title || "Event"}</option>)}</optgroup>}
          {stops.length > 0 && <optgroup label="Truck stops">{stops.map((s) => <option key={s.id} value={`s:${s.id}`}>🚚 {stopWhen(s)} · {s.name || "Stop"}</option>)}</optgroup>}
          <optgroup label="Strategy plays">{GTM_PLAY_NAMES.map((n) => <option key={n} value={`p:${n}`}>🎯 {n}</option>)}</optgroup>
        </select>
      </div>

      {links.length > 0 && (
        <div className="studio-links">
          {links.map((l) => {
            const label = l.event_id ? `${evs.find((e2) => e2.id === l.event_id)?.title ?? "Event"}`
              : l.stop_id ? `${stops.find((s2) => s2.id === l.stop_id)?.name ?? "Stop"}`
              : `${l.play_key}`;
            return (
              <span key={l.id} className="studio-link-chip"><Icon name={l.event_id ? "event" : l.stop_id ? "truck" : "target"} /> {label}
                <button type="button" aria-label={`Unlink ${label}`} onClick={async () => {
                  if (!supabase) return;
                  setLinks((p) => p.filter((x) => x.id !== l.id));
                  const { error } = await supabase.from("content_links").delete().eq("id", l.id);
                  if (error) { setLinks((p) => [...p, l]); setSaveErr(`couldn't unlink ${label} — ${plainFailure(error)}`); return; }
                  if (l.event_id && l.event_id === eventId) { setEventId(""); persist({ event_id: null }); }
                  if (l.stop_id && l.stop_id === stopId) { setStopId(""); persist({ stop_id: null }); }
                }}><Icon name="close" /></button>
              </span>
            );
          })}
        </div>
      )}

      {linkedStop && (
        <div className="studio-rel">
          <span className="studio-rel-l"><Icon name="truck" /> Tied to <b>{linkedStop.name || "Truck stop"}</b>{stopWhen(linkedStop) ? ` · ${stopWhen(linkedStop)}` : ""}</span>
        </div>
      )}

      {linkedEv && (
        <div className="studio-rel">
          <span className="studio-rel-l"><Icon name="link" /> Tied to <b>{linkedEv.title || "Event"}</b>{linkedEv.day_label ? ` · ${linkedEv.day_label}` : ""}</span>
          <div className="studio-rel-chips">
            <span className="studio-rel-cap">Schedule:</span>
            <button type="button" onClick={() => scheduleRel(-7)}>−1 wk</button>
            <button type="button" onClick={() => scheduleRel(-3)}>Teaser −3d</button>
            <button type="button" onClick={() => scheduleRel(-1)}>Day before</button>
            <button type="button" onClick={() => scheduleRel(0)}>Day of</button>
            <button type="button" onClick={() => scheduleRel(1)}>Recap +1d</button>
            <button type="button" className="rel-draft" onClick={briefFromEvent}><Icon name="sparkles" /> Draft from event</button>
            <button type="button" className="rel-camp" onClick={genCampaign} disabled={campBusy}>{campBusy ? "Building…" : <><Icon name="sparkles" /> Generate campaign</>}</button>
          </div>
        </div>
      )}

      {/* Post media + a real, format-accurate mockup (post 4:5 · reel/story 9:16 · carousel slides) */}
      <div className="studio-media">
        <div className="studio-media-fmt">{fmtFor(item.kind).label}{mediaList.length > 1 ? ` · ${mediaList.length} slides` : ""}<Button type="button" kind="quiet" className="ml-auto" onClick={openLibrary}>Library</Button></div>
        {mediaList.length === 0 ? (
          <button type="button" className="btn-sec btn-wide" onClick={() => fileRef.current?.click()} disabled={uploading}>{uploading ? "Uploading…" : <><Icon name="plus" /> Add photos, video or a reel</>}</button>
        ) : (
          <div className="studio-sim">
            <div className="studio-sim-head"><span className="studio-sim-av" />gt3performancebar<span className="studio-sim-dots">•••</span></div>
            <div className="studio-mockup" style={{ aspectRatio: fmtFor(item.kind).ratio }}>
            {cur?.type === "video"
              ? <video className="studio-mockup-m" src={cur.url} controls playsInline />
              : cur && <div className="studio-mockup-m" style={{ backgroundImage: `url(${cur.url})`, backgroundPosition: focalPos(cur) }} role="img" aria-label="Preview" onClick={setFocal} title="Tap to set the focal point (where the crop centers)">
                  {cur.focal && <span className="studio-focal" style={{ left: `${cur.focal.x}%`, top: `${cur.focal.y}%` }} aria-hidden />}
                </div>}
            {/* THE FOCAL POINT WITHOUT A POINTER (R19 — the 10/10 audit, accessibility F15). A tap anywhere on the picture still
                sets it there; nine named spots set it from a keyboard or VoiceOver — each shown only while it has focus, and
                never in a finger's way (they take no pointer). With none set the crop centers, and "center" is the one chosen.
                One choice of nine, so a radio group (R19 review): one Tab stop — the chosen spot — arrows move among them,
                Space or Enter sets one (the focal point is saved: passing over a spot doesn't). */}
            {cur && cur.type !== "video" && (() => {
              const at = FOCAL_SPOTS.findIndex(([x, y]) => Math.abs((cur.focal?.x ?? 50) - x) <= 17 && Math.abs((cur.focal?.y ?? 50) - y) <= 17);
              return (
                <div className="absolute inset-0 pointer-events-none" role="radiogroup" aria-label="Focal point — where the crop centers"
                  onKeyDown={(e) => rovingKeys(e, FOCAL_SPOTS.length, at)}>
                  {FOCAL_SPOTS.map(([x, y, name], i) => (
                    <button key={name} type="button" role="radio" className="focal-spot" data-x={x} data-y={y} aria-label={`Focus ${name}`}
                      aria-checked={i === at} tabIndex={rovingTab(i, at)} onClick={() => void setFocalAt(x, y)} />
                  ))}
                </div>
              );
            })()}
            {isVertical && <><span className="sim-safe top" /><span className="sim-safe bottom" /><span className="sim-safe right" /></>}
            {mediaList.length > 1 && <div className="studio-dots">{mediaList.map((_, i) => <span key={i} className={i === active ? "on" : ""} />)}</div>}
            {mediaList.length > 1 && active > 0 && <button type="button" className="k-icon-btn sm glass studio-nav prev" onClick={() => setActive((a) => a - 1)} aria-label="Previous"><Icon name="chevronLeft" /></button>}
            {mediaList.length > 1 && active < mediaList.length - 1 && <button type="button" className="k-icon-btn sm glass studio-nav next" onClick={() => setActive((a) => a + 1)} aria-label="Next"><Icon name="chevronRight" /></button>}
            </div>
            {!isVertical && (
              <>
                <div className="studio-sim-actions"><span>♡</span><span><Icon name="chat" /></span><span>➤</span><span className="bm">🔖</span></div>
                {caption && <div className="studio-sim-cap"><b>gt3performancebar</b> {caption.slice(0, 125)}{caption.length > 125 && <span className="more"> … more</span>}</div>}
              </>
            )}
          </div>
        )}
        {mediaList.length > 0 && (
          <div className="studio-thumbs">
            {mediaList.map((m, i) => (
              <button type="button" key={i} className={`studio-thumb${i === active ? " on" : ""}`} onClick={() => setActive(i)} style={m.type !== "video" ? { backgroundImage: `url(${m.url})` } : undefined} aria-label={`Slide ${i + 1}`}>
                {m.type === "video" && <video src={m.url} muted playsInline preload="metadata" />}
                {i === 0 && <span className="studio-thumb-cover">Cover</span>}
                <span className="studio-thumb-x" {...clickable(() => removeMedia(i))} onClick={(e) => { e.stopPropagation(); removeMedia(i); }} aria-label="Remove"><Icon name="close" /></span>
                {i !== 0 && <span className="studio-thumb-cv" {...clickable(() => makeCover(i))} onClick={(e) => { e.stopPropagation(); makeCover(i); }} aria-label="Make cover"><Icon name="star" /></span>}
              </button>
            ))}
            <button type="button" className="studio-thumb add" onClick={() => fileRef.current?.click()} disabled={uploading} aria-label="Add more">{uploading ? "…" : "＋"}</button>
          </div>
        )}
        <input ref={fileRef} type="file" accept="image/*,video/*" multiple hidden onChange={(e) => { if (e.target.files?.length) uploadMedia(e.target.files); e.target.value = ""; }} />
      </div>

      {libOpen && (
        <Sheet open onClose={() => setLibOpen(false)} label="Media library" header={<div style={{ display: "flex", alignItems: "center" }}><b style={{ fontFamily: "var(--sans)", fontSize: 15 }}>Media library</b><CloseButton onClick={() => setLibOpen(false)} /></div>}>
              {lib.length === 0 ? <EmptyState title="No media yet" sub="Uploads from any piece show here to reuse." /> : (
                <div className="lib-grid">
                  {lib.map((m, i) => (
                    <button type="button" key={i} className="lib-cell" onClick={() => addFromLibrary(m)} style={m.type !== "video" ? { backgroundImage: `url(${m.url})` } : undefined} aria-label="Add this media">
                      {m.type === "video" && <video src={m.url} muted playsInline preload="metadata" />}
                      {m.type === "video" && <span className="ig-reel">▶</span>}
                    </button>
                  ))}
                </div>
              )}
        </Sheet>
      )}

      {kitOpen && (
        <Sheet open onClose={() => setKitOpen(false)} label="Post kit" header={<div style={{ display: "flex", alignItems: "center" }}><b style={{ fontFamily: "var(--sans)", fontSize: 15 }}><Icon name="package" /> Post kit</b><CloseButton onClick={() => setKitOpen(false)} /></div>}>
              <div className="kit-row"><span className="kit-h">Caption</span><button className="btn-ter" onClick={() => copyText(caption)}>Copy</button></div>
              <div className="kit-box" style={{ whiteSpace: "pre-wrap" }}>{caption || "—"}</div>
              {tags.trim() && <><div className="kit-row"><span className="kit-h">Hashtags</span><button className="btn-ter" onClick={() => copyText(tags.split(",").map((t) => `#${t.trim()}`).join(" "))}>Copy</button></div><div className="kit-box">{tags.split(",").map((t) => `#${t.trim()}`).join(" ")}</div></>}
              {mediaList.length > 0 && <><div className="kit-row"><span className="kit-h">Media ({mediaList.length})</span></div><div className="kit-media">{mediaList.map((m, i) => <a key={i} className="kit-dl" href={m.url} download target="_blank" rel="noreferrer">{m.type === "video" ? "Video" : "Photo"} {i + 1}</a>)}</div></>}
              <div className="kit-row"><span className="kit-h">Best time to post</span></div>
              <div className="kit-box">{bestTime(item.channel)}</div>
              <div className="pnl-note" style={{ marginTop: 8 }}>Copy the caption, download the media, post in {item.channel}. (Auto-publish needs a connected business account.)</div>
        </Sheet>
      )}

      <input aria-label="Title" aria-invalid={titleErr ? true : undefined} aria-describedby={titleErr ? "studio-title-err" : undefined} className={`studio-title${titleErr ? " err" : ""}`} value={title} onChange={(e) => { edit("title", e.target.value); if (titleErr) setTitleErr(false); if (aiFilled) setAiFilled(false); }} placeholder="Title — name it before it goes for review" />
      {titleErr && <Said assertive className="studio-title-hint" id="studio-title-err">Give this piece a title first.</Said>}
      {aiFilled && !titleErr && <div className="studio-ai-hint">✨ AI read the photo and filled this in — edit anytime.</div>}
      <input aria-label="Hook" className="studio-hook" value={hook} onChange={(e) => { edit("hook", e.target.value); if (aiFilled) setAiFilled(false); }} placeholder="Hook — the scroll-stopping first line" />
      <textarea aria-label="Caption" className="studio-caption" value={caption} onChange={(e) => edit("caption", e.target.value)} rows={7} placeholder="Caption…" />
      {lint.length > 0 && (
        <div className="studio-lint">
          {lint.map((f, i) => <div key={i} className={`studio-lint-row ${f.level}`}><span className="studio-lint-tag">{f.tag}</span>{f.msg}</div>)}
        </div>
      )}
      <input aria-label="Hashtags" className="studio-tags" value={tags} onChange={(e) => { edit("tags", e.target.value); if (aiFilled) setAiFilled(false); }} placeholder="hashtags, comma, separated" />

      {/* Caption engine */}
      <div className="studio-engine">
        <div className="insp-lbl"><Icon name="sparkles" /> Caption engine</div>
        <div className="oa-input">
          <input aria-label="Brief" value={brief} onChange={(e) => setBrief(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") draft(); }} placeholder="Brief — e.g. 'promote Saturday market; lead with why no oxalates'" />
          <button type="button" className="btn-pri" onClick={draft} disabled={drafting || !brief.trim()}>{drafting ? "Drafting…" : "Draft"}</button>
          {draftErr && <Said className="oa-err" assertive>Couldn&apos;t draft that — {draftErr}</Said>}
        </div>
        {options.map((o, i) => (
          <div key={i} className="studio-opt">
            <div className="studio-opt-t">{o.hook}</div>
            <div className="studio-opt-c">{o.caption}</div>
            {o.hashtags?.length ? <div className="studio-opt-h">{o.hashtags.map((h: string) => `#${h}`).join(" ")}</div> : null}
            <button type="button" className="insp-yes" onClick={() => takeOption(o)}>Use this</button>
          </div>
        ))}
        <button type="button" className="btn-sec mt-1.5" onClick={doRepurpose} disabled={repBusy || !caption.trim()}>{repBusy ? "Repurposing…" : "Repurpose — Story · Reel · Email · Site"}</button>
      </div>

      {rep && (
        <div className="studio-rep">
          <div className="insp-lbl">Repurposed <button type="button" className="studio-rep-x" aria-label="Dismiss the repurposed drafts" onClick={() => setRep(null)}><Icon name="close" /></button></div>
          <div className="studio-rep-card"><div className="studio-rep-h">Story<span><button onClick={() => copyText(rep.story)}>Copy</button><button onClick={() => spinOff("story", rep.story)}>Spin off</button></span></div><p>{rep.story}</p></div>
          <div className="studio-rep-card"><div className="studio-rep-h">Reel script<span><button onClick={() => copyText(`${rep.reel_script.hook}\n${(rep.reel_script.beats || []).join("\n")}\n${rep.reel_script.cta}`)}>Copy</button><button onClick={() => spinOff("reel", `${rep.reel_script.hook}\n\n${(rep.reel_script.beats || []).join("\n")}\n\n${rep.reel_script.cta}`)}>Spin off</button></span></div><p><b>Hook:</b> {rep.reel_script.hook}</p><ol className="studio-rep-beats">{(rep.reel_script.beats || []).map((b: string, i: number) => <li key={i}>{b}</li>)}</ol><p><b>CTA:</b> {rep.reel_script.cta}</p></div>
          <div className="studio-rep-card"><div className="studio-rep-h">Email<span><button onClick={() => copyText(`${rep.email.subject}\n\n${rep.email.body}`)}>Copy</button></span></div><p><b>{rep.email.subject}</b></p><p style={{ whiteSpace: "pre-wrap" }}>{rep.email.body}</p></div>
          <div className="studio-rep-card"><div className="studio-rep-h">Site blurb<span><button onClick={() => copyText(rep.site_blurb)}>Copy</button></span></div><p>{rep.site_blurb}</p></div>
        </div>
      )}

      {/* Schedule + workflow */}
      <div className="studio-sched">
        <input aria-label="When it posts" type="datetime-local" className="insp-in" value={sched} onChange={(e) => setSched(e.target.value)} />
        <button type="button" className="btn-sec btn-sm" onClick={schedule} disabled={!sched}>Schedule</button>
      </div>

      {/* Its place in the feed, moved without a drag (R35 — UX11-09): the same moves as its tile's long-press menu. */}
      {place && place.moves.length > 0 && (
        <div className="studio-sched" role="group" aria-label="Place in the feed">
          <span className="text-subhead text-cream-muted">In the feed: {place.words}</span>
          {place.moves.map((m) => <button key={m.key} type="button" className="btn-ter btn-sm" onClick={m.run}>{m.label}</button>)}
        </div>
      )}

      <div className="studio-actions">
        <button type="button" className="btn-sec btn-sm" onClick={saveVersion}><Icon name="check" /> Save version</button>
        {status === "draft" && <button type="button" className="btn-sec btn-sm" onClick={() => setStage("review", {}, "submitted")} disabled={isBlank(title)}>Submit for review</button>}
        {(status === "review" || status === "changes") && <button type="button" className="btn-sec btn-sm" onClick={() => setStage("approved", { approved_by: me.id }, "approved")} disabled={isBlank(title)}>Approve</button>}
        {status === "review" && (
          <span className="studio-changes">
            <input aria-label="What to change" value={note} onChange={(e) => setNote(e.target.value)} placeholder="What to change…" />
            <button type="button" className="btn-sec btn-sm" onClick={requestChanges} disabled={!note.trim()}>Request changes</button>
          </span>
        )}
        {(status === "approved" || status === "scheduled") && <button type="button" className="btn-sec btn-sm" onClick={() => setStage("published", {}, "published")}>Mark published</button>}
        {status === "scheduled" && <button type="button" className="btn-ter" onClick={() => setStage("approved", { scheduled_for: null }, "unscheduled")}>↩ Unschedule</button>}
        {status === "published" && <button type="button" className="btn-ter" onClick={() => setStage("approved", {}, "unpublished")}>↩ Unpublish</button>}
        <button type="button" className="btn-sec btn-sm" onClick={() => setKitOpen(true)}><Icon name="package" /> Post kit</button>
        <button type="button" className="btn-ter" onClick={() => setShowVers((s) => !s)}>History ({versions.length})</button>
        <button type="button" className="btn-del" onClick={async () => { if (supabase && (await confirm({ title: "Delete this piece?", body: "This can't be undone.", confirmLabel: "Delete", danger: true }))) { const { error } = await supabase.from("content_items").delete().eq("id", id); if (error) { setSaveErr(`not deleted — ${plainFailure(error)}`); return; } onClose(); } }}>Delete</button>
      </div>
      {status === "changes" && item.review_note && <p className="insp-foot">Requested: {item.review_note}</p>}

      {(status === "approved" || status === "scheduled" || status === "published") && (
        <div className="studio-pub">
          <div className="insp-lbl">Design &amp; publish</div>
          <div className="studio-pub-row">
            <button type="button" className="btn-sec btn-sm" onClick={makeCanva} disabled={!!pubBusy}>{pubBusy === "design" ? "Opening…" : "Make in Canva"}</button>
            {pub.edit && <a className="btn-ter" href={pub.edit} target="_blank" rel="noreferrer">Open design <Icon name="externalLink" /></a>}
            {pub.edit && <button type="button" className="btn-sec btn-sm" onClick={exportCanva} disabled={!!pubBusy}>{pubBusy === "export" ? "Exporting…" : "Export PNG"}</button>}
            {pub.png && <a className="btn-ter" href={pub.png} target="_blank" rel="noreferrer">View graphic <Icon name="externalLink" /></a>}
          </div>
          <div className="studio-pub-row">
            {/* The one true .btn-pri on this screen: this is the button that actually ships the
                piece externally (Webflow publish, outward-facing) — see app/api/studio/publish.
                Everything else that can feel "primary" (Submit for review / Approve / Mark
                published) is a same-tier .btn-sec below; only one commit-to-the-world action gets
                the heavy red treatment. It's the first child of this flex-wrap row so going
                full-width doesn't orphan a sibling — Live/Take off site cleanly wrap under it. */}
            <button type="button" className="btn-pri btn-wide" onClick={publish} disabled={!!pubBusy}>{pubBusy === "publish" ? "Publishing…" : "Publish to site"}</button>
            {pub.live && <a className="btn-ter" href={pub.live.startsWith("http") ? pub.live : undefined} target="_blank" rel="noreferrer">Live <Icon name="externalLink" /> {pub.live.startsWith("http") ? "" : `(${pub.live})`}</a>}
            {pub.live && <button type="button" className="btn-ter" onClick={unpublishSite} disabled={!!pubBusy}>{pubBusy === "unpublish" ? "Removing…" : "↩ Take off site"}</button>}
          </div>
          {pubErr && <p className="insp-foot">{pubErr}</p>}
        </div>
      )}

      {showVers && (
        <div className="studio-vers k-rows">
          {/* A history that couldn't be read says so (R35 — FE11-11): it said "No versions yet" — there is nothing to restore —
              to an editor on a bad signal whose piece has yesterday's caption in it. */}
          {versFailed && versions.length === 0 ? (
            <EmptyState role="alert" title="Couldn't load the history" sub="This is not “no versions” — the read didn't answer."
              action={<button type="button" className="btn-ter" onClick={() => loadVersions()}>Try again</button>} />
          ) : versions.length === 0 ? <EmptyState title="No versions yet" sub="Save version to checkpoint." /> : versions.map((v) => (
            <InfoRow
              key={v.id}
              name={v.label}
              meta={fmtDate(v.created_at)}
              sub={v.caption ? v.caption.slice(0, 60) : undefined}
              trailing={<button type="button" className="insp-no" onClick={() => restore(v)}>Restore</button>}
            />
          ))}
        </div>
      )}
    </div>
  );
}
