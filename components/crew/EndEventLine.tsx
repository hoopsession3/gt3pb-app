"use client";

import Button from "@/components/Button";
import { eventEndedWords, type LiveEventLike } from "@/lib/eventLive";

// A SWITCH LEFT ON (2026-12-16). An event whose last day has passed and whose live switch is still on is never drawn as
// live (lib/eventLive). Where its owner would have seen "Live", this says when it ended and offers to end it — the same
// RPC the green flag throws (lib/wrap setEventLive), so card sales stop filing against a weeks-old event. Nothing is
// written until the owner taps. Without `onEnd` (a crew member who can't throw the switch) it is the words alone.
export default function EndEventLine({ e, onEnd, busy = false }: { e: LiveEventLike; onEnd?: () => void; busy?: boolean }) {
  return (
    <div className="k-stale" role="status" data-stale-live>
      <span className="k-stale-t"><b>{eventEndedWords(e)}</b> · still switched on</span>
      {onEnd && <Button kind="secondary" compact onClick={onEnd} disabled={busy}>{busy ? "Ending…" : "End event"}</Button>}
    </div>
  );
}
