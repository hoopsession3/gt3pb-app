"use client";

import { useEffect, useState } from "react";
import { authedFetch } from "@/lib/authedFetch";

// SETTINGS › AI › AI CONNECTION — read-only. Whether GT3's automated check could reach the AI gateway as this deployment
// (its own workload identity), and when it last ran (app/api/ai-gateway/last; the probe runs with the half-hourly
// production check, lib/aiGatewayProbe). Yes or no and a time — nothing to press, no balance, no token.
type Last = { checked: boolean; pass: boolean | null; at: string | null; stale: boolean };

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export default function AiConnection() {
  const [last, setLast] = useState<Last | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const r = await authedFetch("/api/ai-gateway/last");
        const b = (await r.json()) as Partial<Last> & { ok?: boolean };
        if (!live) return;
        if (!r.ok || b.ok !== true) { setFailed(true); return; }
        setLast({ checked: b.checked === true, pass: typeof b.pass === "boolean" ? b.pass : null, at: typeof b.at === "string" ? b.at : null, stale: b.stale === true });
      } catch { if (live) setFailed(true); }
    })();
    return () => { live = false; };
  }, []);

  const words = failed ? "Couldn't read the last check — try again later."
    : !last ? "Checking…"
    : !last.checked || !last.at ? "Not checked yet. The automated check runs every half hour once it is live."
    : `${last.pass ? "Connected" : "Not connected"} — checked automatically ${when(last.at)}${last.stale ? " (overdue: no check in two hours)" : ""}.`;
  const tag = !last || failed || !last.checked ? null : last.stale ? "Overdue" : last.pass ? "Yes" : "No";
  return (
    <div className="pay-row">
      <div className="pay-row-l">
        <div className="pay-row-t">AI gateway, as this app</div>
        <div className="pay-row-s" aria-live="polite">{words}</div>
      </div>
      {tag && <span className={`k-tag${tag === "Yes" ? " ok" : ""}`}>{tag}</span>}
    </div>
  );
}
