"use client";

import Link from "next/link";
import { SectionHeader } from "@/components/kit";
import { searchOf, type VisionTab } from "@/lib/visionNav";

// THE VISION, FROM THE BUSINESS LANE (2026-12-16). The vision (/vision — docs/CAPABILITIES.md: the roadmap, the plans,
// the 3D Design Room, the Deal Room's links, the library) was reachable from one button on Command and nowhere in
// Business, where the deals it serves are made. This is its door in the lane: the vision itself, and one tap to each
// tab the owner reaches for — by the vision's own addresses (lib/visionNav searchOf, the parser VisionApp reads on
// arrival), so a door and a shared link land the same way, on the web and in the iPhone app's static export alike.
//
// Role gates are the vision's: Links and Library are editors' tabs (VisionApp EDIT_TABS) — not offered to a reader,
// whom the vision would send back to the roadmap anyway.
export const VISION_DOORS: readonly { tab: VisionTab; label: string; editOnly?: boolean }[] = [
  { tab: "roadmap", label: "Roadmap" },
  { tab: "plans", label: "Plans" },
  { tab: "store", label: "The store" },
  { tab: "library", label: "Library", editOnly: true },
  { tab: "links", label: "Links", editOnly: true },
];

export const visionHref = (tab: VisionTab) => `/vision${searchOf({ tab })}`;

export default function VisionDoors({ canEdit }: { canEdit: boolean }) {
  const doors = VISION_DOORS.filter((d) => canEdit || !d.editOnly);
  return (
    <nav aria-label="The vision" className="mb-4" data-vision-doors>
      <SectionHeader label="The vision" annotation="roadmap · plans · the store in 3D" right={<Link href="/vision" className="btn-ter">Open ›</Link>} />
      <div className="k-chips">
        {doors.map((d) => (
          <Link key={d.tab} href={visionHref(d.tab)} className="k-chip" data-vision-door={d.tab}>
            {d.label}{d.tab === "links" ? <span className="sr-only"> — the Deal Room</span> : null}
          </Link>
        ))}
      </div>
    </nav>
  );
}
