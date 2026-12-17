// VISUAL QA for the App Store set — every check here fails the run (capture.mjs), so a set that repeats its screen,
// cuts a row in half, shows a mostly empty phone, or cannot be read at App Store size never reaches upload.mjs.
//
//   fitInPage      (runs in the app's page) scrolls the screen to its configured target, then nudges it until no
//                  field, button, picture or line of text is cut by the status bar, the tab bar or the screen's edge;
//                  returns the words a person can see and what (if anything) is still cut.
//   redundancy     a caption may not repeat what the screen already says: no shared run of three words, nor the whole
//                  headline, in the visible text.
//   emptyRatio     how much of the phone's visible region is flat colour (bands with no detail).
//   checkFrame     the composed canvas: caption sizes at thumbnail scale, at most two lines each, nothing overflowing,
//                  the caption clear of the device.
//   checkSet       across the set: the device and the caption sit at the same place on every canvas, unique headlines.
//   contactSheets  the set side by side at App Store thumbnail size and at full size, written every run for a person.
import sharp from "sharp";

const norm = (s) => String(s).toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
const words = (s) => norm(s).split(" ").filter(Boolean);

/** Shared runs of `n` words between a caption and the screen's visible text (and the whole line, if it is there). */
export function redundancy(caption, screenText, n = 3) {
  const cw = words(caption), screen = ` ${norm(screenText)} `;
  const hits = new Set();
  if (cw.length >= 2 && screen.includes(` ${cw.join(" ")} `)) hits.add(cw.join(" "));
  for (let i = 0; i + n <= cw.length; i++) {
    const run = cw.slice(i, i + n).join(" ");
    if (screen.includes(` ${run} `)) hits.add(run);
  }
  return [...hits];
}

/** Customer details on a screen must be made up: every email at example.com (or .test), every phone number 555-01xx. */
export function fictional(text) {
  const errs = [];
  for (const m of String(text).matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) {
    if (!/@(?:[a-z0-9-]+\.)*example\.com$|\.test$/i.test(m[0])) errs.push(`a real-looking email on screen: ${m[0]}`);
  }
  for (const m of String(text).matchAll(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g)) {
    const digits = m[0].replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
    if (!/^\d{3}55501\d{2}$/.test(digits)) errs.push(`a real-looking phone number on screen: ${m[0]}`);
  }
  return errs;
}

/** Share of the region's horizontal bands that are flat (no detail): 0 is busy, 1 is blank. */
export async function emptyRatio(png, { top, bottom, band = 24, flat = 6 } = {}) {
  const img = sharp(png);
  const { width, height } = await img.metadata();
  const y0 = Math.max(0, Math.round(top ?? 0)), y1 = Math.min(height, Math.round(bottom ?? height));
  const { data, info } = await img.extract({ left: 0, top: y0, width, height: y1 - y0 }).removeAlpha().greyscale().raw().toBuffer({ resolveWithObject: true });
  let bands = 0, empty = 0;
  for (let y = 0; y + band <= info.height; y += band) {
    let sum = 0, sq = 0, n = 0;
    for (let yy = y; yy < y + band; yy += 2) for (let x = 0; x < info.width; x += 2) { const v = data[yy * info.width + x]; sum += v; sq += v * v; n++; }
    const mean = sum / n, sd = Math.sqrt(Math.max(0, sq / n - mean * mean));
    bands++; if (sd < flat) empty++;
  }
  return bands ? empty / bands : 1;
}

/**
 * In the page (handed to page.evaluate — the app's CSP has no 'unsafe-eval', so this is a function, never source).
 * scope: the open sheet if there is one, else the page. Lines: the status bar's foot (the safe-area top), and the tab
 * bar's top (or, under a sheet, the home indicator's top). Atomic things — a control, a picture, an element holding
 * its own words — may not straddle a line or the edge of the box that scrolls them.
 */
export async function fitInPage({ scrollTo = null, offset = 24, maxShift = 320, step = 2, insetTop, insetBottom }) {
  const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const dialog = [...document.querySelectorAll('[role="dialog"]')].find((d) => d.getBoundingClientRect().height > 0) ?? null;
  const scope = dialog ?? document.body;
  const painted = (el) => { for (let e = el; e && e !== document.documentElement; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false; } return true; };
  const scrolls = (e) => { const oy = getComputedStyle(e).overflowY; return (oy === "auto" || oy === "scroll") && e.scrollHeight > e.clientHeight + 1; };
  const scrollerOf = (el) => { for (let e = el; e && e !== document.documentElement; e = e.parentElement) if (scrolls(e)) return e; return null; };
  const pinnedOutside = (el) => { for (let e = el; e && e !== scope && e !== document.documentElement; e = e.parentElement) { const p = getComputedStyle(e).position; if (p === "fixed" || p === "sticky") return true; } return false; };
  const atomic = (el) => /^(INPUT|TEXTAREA|SELECT|BUTTON|IMG|VIDEO|CANVAS)$/.test(el.tagName) || el.getAttribute("role") === "button"
    || (el.tagName === "svg" && el.getBoundingClientRect().width >= 12)
    || [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
    || boxed(el);
  const GLASS = 16;   // px under a glass bar that must be clear
  function inkBox(el) {
    const box = el.getBoundingClientRect();
    if (/^(INPUT|TEXTAREA|SELECT|BUTTON|IMG|VIDEO|CANVAS)$/.test(el.tagName) || el.getAttribute("role") === "button" || el.tagName === "svg" || boxed(el)) return box;
    let t = Infinity, b = -Infinity;
    for (const n of el.childNodes) {
      if (n.nodeType !== 3 || !n.textContent.trim()) continue;
      const rg = document.createRange(); rg.selectNodeContents(n);
      for (const q of rg.getClientRects()) { if (q.height > 0) { t = Math.min(t, q.top); b = Math.max(b, q.bottom); } }
    }
    return Number.isFinite(t) ? { top: t, bottom: b, width: box.width, height: b - t, left: box.left } : box;
  }
  // A drawn box — a card, a field's frame — smaller than half the screen: a sliver of its edge is a cut too.
  function boxed(el) {
    const cs = getComputedStyle(el), r = el.getBoundingClientRect();
    if (r.height > window.innerHeight * 0.5) return false;
    const side = (w, st, c) => parseFloat(w) >= 1 && st !== "none" && !/rgba\([^)]*,\s*0\)|transparent/.test(c);
    return side(cs.borderTopWidth, cs.borderTopStyle, cs.borderTopColor) && side(cs.borderBottomWidth, cs.borderBottomStyle, cs.borderBottomColor);
  }
  const nav = [...document.querySelectorAll(".nav")].find((n) => painted(n) && n.getBoundingClientRect().height > 0);
  // The top line: the status bar's foot, or the foot of a bar pinned under it (a compact title bar, sticky chips) —
  // read again at every scroll position, since such a bar can appear once the screen has scrolled.
  const pinnedSelf = (el) => { for (let e = el; e && e !== document.documentElement; e = e.parentElement) { const p = getComputedStyle(e).position; if (p === "fixed" || p === "sticky") return true; } return false; };
  const topLine = () => {
    if (dialog) return insetTop;
    let t = insetTop;
    for (const el of document.body.querySelectorAll("*")) {
      if (el.closest(".native-bar") || el.closest(".nav")) continue;
      if (!pinnedSelf(el)) continue;   // a bar held at the top: fixed or sticky itself, or drawn inside one
      const r = el.getBoundingClientRect();
      if (!painted(el) || r.height < 8 || r.height > 220 || r.width < window.innerWidth * 0.8 || r.top > insetTop + 4 || r.bottom <= insetTop) continue;
      t = Math.max(t, r.bottom);
    }
    return t;
  };
  let top = insetTop;
  const bottom = dialog ? window.innerHeight - insetBottom : (nav ? nav.getBoundingClientRect().top : window.innerHeight - insetBottom);
  const findTarget = () => {
    if (!scrollTo) return null;
    if (scrollTo.selector) return scope.querySelector(scrollTo.selector);
    const want = scrollTo.text.toLowerCase();
    return [...scope.querySelectorAll("*")].find((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().toLowerCase().startsWith(want))) ?? null;
  };
  const target = findTarget();
  if (scrollTo && !target) return { error: `scroll target ${JSON.stringify(scrollTo)} is not on the screen` };
  const scroller = (target && scrollerOf(target)) || (dialog ? scrollerOf(dialog.querySelector("*") ?? dialog) ?? dialog : document.getElementById("body"));
  const inspect = () => {
    top = Math.max(topLine(), scroller && !dialog ? scroller.getBoundingClientRect().top : 0);
    const clipBox = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    const lines = [top, bottom, Math.max(top, clipBox.top), Math.min(bottom, clipBox.bottom)];
    const cut = [], text = [];
    for (const el of document.body.querySelectorAll("*")) {
      if (!atomic(el) || !painted(el) || el.closest(".native-bar")) continue;
      // Words are measured by their lines of glyphs, not their box: a link's tap area can pass under a bar while its words
      // stay whole. Controls, pictures and drawn boxes by their box.
      const r = inkBox(el);
      const pinned = pinnedSelf(el);
      if (r.width < 1 || r.height < 1 || r.top >= bottom || r.bottom <= (pinned ? insetTop : top > insetTop + 1 ? Math.max(insetTop, top - GLASS) : top)) continue;   // hidden under a bar
      const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(" ").trim();
      if (own) text.push(own);
      if (el.placeholder && !el.value) text.push(el.placeholder);   // shown only while the field is empty
      if ((el.tagName === "INPUT" || el.tagName === "TEXTAREA") && el.value) text.push(el.value);
      if (!scope.contains(el) || pinnedOutside(el) || el.closest(".nav")) continue;
      const sc = scrollerOf(el);
      const box = sc ? sc.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
      if (r.bottom <= box.top || r.top >= box.bottom) continue;               // scrolled out of its own box
      // Under a bar held at the top (a title bar's glass shows what passes beneath it), the band just above its foot
      // must be clear too: a label ghosting through the glass reads as cut.
      const ghost = top > insetTop + 1 && r.bottom > top - GLASS && r.top < top + 1 && r.bottom > insetTop;
      for (const line of ghost ? [top] : lines) {
        if (ghost || (r.top < line - 1 && r.bottom > line + 1)) { cut.push({ el: `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.split(" ")[0] : ""}`, text: (own || el.placeholder || "").slice(0, 40), top: Math.round(r.top), bottom: Math.round(r.bottom), line: Math.round(line) }); break; }
      }
    }
    return { cut, text: text.join(" · ") };
  };
  let base = scroller ? scroller.scrollTop : 0;
  if (target && scroller) {
    // Twice: the first move can bring in a pinned bar that moves the top line.
    // The screen may put its own scroll back once (a restored position) — set it until it holds.
    for (let i = 0; i < 6; i++) {
      inspect();
      const want = Math.max(0, Math.round(scroller.scrollTop + target.getBoundingClientRect().top - (Math.max(top, scroller.getBoundingClientRect().top) + offset)));
      if (Math.abs(want - scroller.scrollTop) <= 1 && i > 0) break;
      scroller.scrollTop = want;
      await frame(); await new Promise((r) => setTimeout(r, 250));
    }
    base = scroller.scrollTop;
  }
  const max = scroller ? scroller.scrollHeight - scroller.clientHeight : 0;
  const tried = new Set();
  let first = null;
  for (let d = 0; d <= maxShift; d += step) {
    for (const dy of d ? [d, -d] : [0]) {
      const y = Math.round(Math.min(max, Math.max(0, base + dy)));
      if (tried.has(y)) continue;
      tried.add(y);
      if (scroller) { scroller.scrollTop = y; await frame(); }
      const got = inspect();
      first ??= { ...got, top };
      (window.__fitLog ||= []).push(`${y}: ${got.cut.map((c) => `${c.el}"${c.text.slice(0, 12)}"${c.top}-${c.bottom}@${c.line}`).join(" ")}`);
      if (!got.cut.length) return { ...got, scrollTop: y, shifted: y - Math.round(base), top, bottom, sheet: !!dialog, scroller: scroller ? `${scroller.tagName.toLowerCase()}#${scroller.id}` : null, targetTop: target ? Math.round(target.getBoundingClientRect().top) : null, atTarget: { scrollTop: Math.round(base), top: Math.round(first.top ?? top), cut: first.cut.slice(0, 4) } };
      if (!scroller) return { ...got, scrollTop: 0, top, bottom, sheet: !!dialog };
    }
  }
  return { ...first, scrollTop: null, top, bottom, sheet: !!dialog };
}

/** In the composed canvas's page: where the caption and the device are, how big the words are, how many lines. */
export function measureFrame() {
  const box = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; };
  const lines = (el) => { const cs = getComputedStyle(el); return Math.round(el.getBoundingClientRect().height / parseFloat(cs.lineHeight)); };
  const h1 = document.querySelector("h1"), p = document.querySelector("p.sub"), dev = document.querySelector(".device"), mark = document.querySelector(".mark");
  return {
    h1: { ...box(h1), size: parseFloat(getComputedStyle(h1).fontSize), lines: lines(h1), overflow: h1.scrollWidth > h1.clientWidth + 1 },
    sub: { ...box(p), size: parseFloat(getComputedStyle(p).fontSize), lines: lines(p), overflow: p.scrollWidth > p.clientWidth + 1 },
    device: box(dev), mark: box(mark), screen: box(document.querySelector(".screen")),
    subInk: (() => { const cs = getComputedStyle(p); const m = cs.color.match(/[\d.]+/g).map(Number); return { r: m[0], g: m[1], b: m[2], alpha: (m[3] ?? 1) * parseFloat(cs.opacity), weight: Number(cs.fontWeight) }; })(),
    width: window.innerWidth, height: window.innerHeight,
  };
}

/** One canvas: readable at App Store thumbnail size, two lines at most, nothing overflowing, the caption clear of the device. */
export function checkFrame(m, q) {
  const scale = q.thumbWidth / m.width, errs = [];
  if (m.h1.size * scale < q.minThumbHeadlinePx) errs.push(`headline ${m.h1.size}px is ${(m.h1.size * scale).toFixed(1)}px at a ${q.thumbWidth}px thumbnail (min ${q.minThumbHeadlinePx})`);
  if (m.sub.size * scale < q.minThumbSublinePx) errs.push(`supporting line ${m.sub.size}px is ${(m.sub.size * scale).toFixed(1)}px at a ${q.thumbWidth}px thumbnail (min ${q.minThumbSublinePx})`);
  // Contrast of the supporting line on the black ground, as drawn (its colour × its opacity), WCAG's ratio.
  const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const a = m.subInk.alpha, L = 0.2126 * lin(m.subInk.r * a) + 0.7152 * lin(m.subInk.g * a) + 0.0722 * lin(m.subInk.b * a);
  const contrast = (L + 0.05) / 0.05;
  if (contrast < q.minSublineContrast) errs.push(`supporting line contrast ${contrast.toFixed(1)}:1 on black (min ${q.minSublineContrast}:1)`);
  if (m.subInk.weight < q.minSublineWeight) errs.push(`supporting line weight ${m.subInk.weight} (min ${q.minSublineWeight})`);
  const ratio = m.screen.w / m.screen.h;
  if (Math.abs(ratio - q.phoneAspect) > 0.002) errs.push(`the phone's screen is ${m.screen.w} × ${m.screen.h}, not the iPhone's proportions`);
  for (const k of ["h1", "sub"]) { const l = m[k].x, rr = m.width - (m[k].x + m[k].w); if (Math.abs(l - rr) > 2) errs.push(`${k} is off-centre (${l} / ${rr})`); }
  if (m.h1.lines > 2) errs.push(`headline runs to ${m.h1.lines} lines`);
  if (m.sub.lines > 2) errs.push(`supporting line runs to ${m.sub.lines} lines`);
  if (m.h1.overflow || m.sub.overflow) errs.push("caption overflows its box");
  if (m.sub.y + m.sub.h > m.device.y - q.minGap) errs.push(`caption ends ${m.device.y - (m.sub.y + m.sub.h)}px above the device (min ${q.minGap})`);
  const left = m.device.x, right = m.width - (m.device.x + m.device.w);
  if (Math.abs(left - right) > 2) errs.push(`device off-centre (${left} / ${right})`);
  if (m.device.y + m.device.h > m.height) errs.push("device runs off the canvas");
  return errs;
}

// A one-line caption leaves one line's room; anything more is a caption out of step with the rest.
const config_gapSpread = (frames) => Math.max(...frames.map((f) => f.h1.h / Math.max(1, f.h1.lines))) + 4;

/** The set: the device, the mark and the headline's top at the same place on every canvas; no headline twice. */
export function checkSet(frames, captions) {
  const errs = [];
  const same = (k) => frames.length < 2 || new Set(frames.map((f) => JSON.stringify(f[k]))).size === 1;
  if (!same("device")) errs.push(`the device moves between screens: ${frames.map((f) => JSON.stringify(f.device)).join(" ")}`);
  if (!same("mark")) errs.push("the brand mark moves between screens");
  if (!same("screen")) errs.push("the phone's screen differs in size or place between screens");
  if (frames.length > 1 && new Set(frames.map((f) => `${f.h1.x}/${f.h1.w}/${f.sub.x}/${f.sub.w}/${f.h1.size}/${f.sub.size}`)).size !== 1) errs.push("caption margins or sizes differ between screens");
  const gaps = frames.map((f) => f.device.y - (f.sub.y + f.sub.h));
  if (frames.length > 1 && Math.max(...gaps) - Math.min(...gaps) > config_gapSpread(frames)) errs.push(`the space between caption and device varies too much (${gaps.join(", ")}px)`);
  if (frames.length > 1 && new Set(frames.map((f) => f.h1.y)).size !== 1) errs.push("the headline starts at different heights");
  const hs = captions.map((c) => norm(c.headline));
  if (new Set(hs).size !== hs.length) errs.push("the same headline twice");
  for (let i = 0; i < captions.length; i++) for (let j = 0; j < captions.length; j++) {
    if (i !== j && redundancy(captions[i].headline, `${captions[j].headline} ${captions[j].subline}`).length) errs.push(`"${captions[i].headline}" repeats another screen's caption`);
  }
  return [...new Set(errs)];
}

/** The set side by side: at App Store thumbnail width (what a person scrolling the store sees) and at full size. */
export async function contactSheets(pngs, { thumbWidth = 230, gap = 24, background = "#1c1b17" } = {}) {
  const sheet = async (w) => {
    const tiles = await Promise.all(pngs.map((p) => sharp(p).resize({ width: w }).png().toBuffer({ resolveWithObject: true })));
    const h = Math.max(...tiles.map((t) => t.info.height));
    const W = gap + tiles.length * (w + gap), H = h + 2 * gap;
    return sharp({ create: { width: W, height: H, channels: 3, background } })
      .composite(tiles.map((t, i) => ({ input: t.data, left: gap + i * (w + gap), top: gap })))
      .png().toBuffer();
  };
  const full = await sharp(pngs[0]).metadata();
  return { thumb: await sheet(thumbWidth), full: await sheet(full.width) };
}
