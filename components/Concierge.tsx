"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Sheet from "./Sheet";
import Prose from "./Prose";
import Gt3Mark from "./Gt3Mark";
import Icon from "./Icon";
import { apiUrl } from "@/lib/native";
import { GUEST_CHAT, aiWho, consentKey } from "@/lib/aiDisclosure";


// GUEST CONCIERGE — a friendly floating host on the customer app. Answers menu/visit/booking/
// membership questions by calling the public /api/concierge route (grounded + claim-safe). No login.
// Built on the canonical Sheet (was its own hand-rolled scrim/panel/scroll-body before — same visual
// contract, just duplicated by hand instead of shared, which is exactly what Sheet exists to prevent).

type Msg = { role: "user" | "assistant"; content: string };
const GREETING = "Hey — I'm the GT3 concierge. Ask me what's good to order, where the truck is, or how to book us for an event.";
const AI_OK = consentKey(GUEST_CHAT);
const readAiOk = () => { try { return localStorage.getItem(AI_OK) === "1"; } catch { return false; } };
const onAiOk = (cb: () => void) => { window.addEventListener("storage", cb); return () => window.removeEventListener("storage", cb); };
const CHIPS = ["What should I get before a workout?", "Where's the truck right now?", "Book the truck for my event", "How does membership work?"];

/** The concierge's conversation, in the house sheet. Its own state: the rail's tab (in the frame) and the
 *  header's Ask us (on a phone, components/HelpSheets) each hold one, and only one of them is ever on screen. */
export function ConciergeChat({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [msgs, setMsgs] = useState<Msg[]>([{ role: "assistant", content: GREETING }]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  // APPLE 5.1.2(i) (third-party AI): before anything typed here leaves the phone, the guest is told it goes to Anthropic
  // and says yes — once, remembered on this device (a cleared or blocked store asks again; never assumed).
  const stored = useSyncExternalStore(onAiOk, readAiOk, () => false);   // false on the server and before hydration
  const [agreedNow, setAgreedNow] = useState(false);
  const agreed = stored || agreedNow;
  const agree = () => { try { localStorage.setItem(AI_OK, "1"); } catch { /* asked again next time */ } setAgreedNow(true); };
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight; }, [msgs, busy, open]);

  const send = async (text: string) => {
    const q = text.trim();
    if (!q || busy || !agreed) return;
    const next = [...msgs, { role: "user" as const, content: q }];
    setMsgs(next); setInput(""); setBusy(true);
    try {
      const r = await fetch(apiUrl("/api/concierge"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: next.map((m) => ({ role: m.role, content: m.content })) }) });
      const j = await r.json();
      setMsgs((p) => [...p, { role: "assistant", content: j.ok ? j.reply : (j.error || "Sorry — I couldn't answer that just now. Try the menu or booking page.") }]);
    } catch {
      setMsgs((p) => [...p, { role: "assistant", content: "I'm having trouble connecting. Please try again in a moment." }]);
    }
    setBusy(false);
  };

  return (
    <Sheet open={open} onClose={onClose} labelledBy="concierge-title" bodyRef={bodyRef} className="conc-sheet"
      header={
        <div className="conc-head">
          <div className="conc-head-l"><span className="conc-badge"><Gt3Mark tone="cream" /></span><div><div className="conc-title" id="concierge-title">Concierge</div></div></div>
          <button type="button" className="conc-x hit-44" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
      }
      footer={
        <>
          {!agreed && (
            <div className="conc-foot" role="note">
              <p className="m-0"><b>Before you ask:</b> this chat is answered by {aiWho(GUEST_CHAT)}. What you type is sent to {GUEST_CHAT.maker} to write the answer, and GT3 keeps the conversation to check its answers. Please don&apos;t type card numbers, passwords or health details. <a href="/privacy">Privacy</a></p>
              <button type="button" className="btn-pri btn-sm mt-2" onClick={agree}>OK, continue</button>
            </div>
          )}
          <form className="conc-inbar" onSubmit={(e) => { e.preventDefault(); send(input); }}>
            <input className="conc-in" disabled={!agreed} enterKeyHint="send" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Type a question…" aria-label="Message" maxLength={500} />
            <button type="submit" className="k-icon-btn pri" disabled={busy || !agreed || !input.trim()} aria-label="Send">↑</button>
          </form>
          <div className="conc-foot">Answers come from our menu &amp; schedule. For allergies or medical questions, ask the crew at the window.</div>
        </>
      }>
      {/* The assistant's markdown goes through the ONE renderer (lib/prose + components/Prose).
          This file used to carry its own rich(): bold and internal links, no lists, no steps —
          the same job as the crew side's, implemented once here and not at all there. Its link
          rule was the good part and moved into lib/prose as isInternalHref, tested. */}
      {/* Read out as they come (R7b): a reply landed in silence for VoiceOver — the log is there before it fills. */}
      <div role="log" aria-live="polite" aria-label="Conversation">
        {msgs.map((m, i) => m.role === "assistant"
          ? <Prose key={i} text={m.content} className={`conc-msg ${m.role}`} />
          : <div key={i} className={`conc-msg ${m.role}`}>{m.content}</div>)}
        {busy && <><span className="sr-only">Writing a reply…</span><div className="conc-msg assistant conc-typing" aria-hidden="true"><span /><span /><span /></div></>}
      </div>
      {msgs.length === 1 && (
        <div className="conc-chips">
          {CHIPS.map((c) => <button key={c} type="button" className="k-chip whitespace-normal text-left" onClick={() => send(c)}>{c}</button>)}
        </div>
      )}
    </Sheet>
  );
}

/** The rail's tab, in the frame (desktop, iPad). */
export default function Concierge() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={`conc-fab${open ? " hide" : ""}`} onClick={() => setOpen(true)} aria-label="Ask the GT3 concierge">
        {/* The real brand "3" (public/brand/gt3-3.png, the same pixel-exact glyph Gt3Mark uses) — not
            an emoji standing in for it. */}
        <img className="conc-fab-i" src="/brand/gt3-3-glyph.png" width={181} height={240} alt="" aria-hidden="true" /><span className="rail-txt"><b>Ask us</b><i>menu · hours · booking</i></span>
      </button>
      <ConciergeChat open={open} onClose={() => setOpen(false)} />
    </>
  );
}
