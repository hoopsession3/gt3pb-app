"use client";

import dynamic from "next/dynamic";
import { useAuth } from "@/components/AuthProvider";
import SignIn from "@/components/SignIn";
import PourFill from "@/components/PourFill";
import AccountPill from "@/components/AccountPill";
import { Masthead } from "@/components/kit";
import { staffAccess } from "@/lib/access";
import { canOf, roleOf } from "@/lib/roles";

// A DEAL (0485) — one opportunity from the pipeline (Business → Plan → Leads → a card → Open the deal), worked in one
// place: what it knows (facts with provenance, meetings, tasks), its operating models (each a plan of the vision's), the
// offering library, the planner, and the proposal its customer's link will carry. It lives under the vision — the
// opportunity workspace — so it gets the HQ bar and the desk there. Owners and admins work it (the tables are theirs);
// publishing stays an owner's. Loaded only once the screen knows it's the crew's.
const DealApp = dynamic(() => import("@/components/deal/DealApp"), { ssr: false });

export default function DealPage() {
  const { ready, user, profile, enabled, profileStatus } = useAuth();
  if (!enabled) return null;
  const access = staffAccess(!!user, profileStatus, profile);
  return (
    <section className="screen" id="s-deal">
      <Masthead eyebrow="A deal" right={<AccountPill />} />
      {!ready ? (
        <div className="driver-empty"><PourFill label="Opening the deal…" /></div>
      ) : !user ? (
        <div className="driver-empty"><SignIn context={{ title: "The deal, and what's next.", sub: "Sign in with your crew account to open it." }} /></div>
      ) : access === "wait" || access === "failed" ? (
        <div className="driver-empty">Checking your access…</div>
      ) : access !== "allow" || !canOf(profile).admin ? (
        <div className="driver-empty">A deal is worked by an owner or an admin — ask one to share what you need.</div>
      ) : (
        <DealApp isOwner={roleOf(profile) === "owner"} />
      )}
    </section>
  );
}
