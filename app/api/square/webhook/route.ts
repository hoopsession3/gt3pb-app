import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { SQUARE_WEBHOOK_SIGNATURE_KEY, SQUARE_WEBHOOK_URL, mapSubStatus } from "@/lib/squareServer";
import { raiseAlertOnce, refusalLasts } from "@/lib/serverAlerts";
import { moneyPlain } from "@/lib/money";
import { squareSignatureOk } from "@/lib/webhookSignature";
import { route } from "@/lib/apiRoute";
import { errorMessage } from "@/lib/errorMessage";
import { eventForSale, squarePaidAt, isMissingFunction, FOUNDING_TENANT, type LiveEventLike } from "@/lib/eventLive";

export const runtime = "nodejs"; // needs node crypto + raw body

/* eslint-disable @typescript-eslint/no-explicit-any */
// Square subscription/invoice webhook. Verifies the HMAC over the raw body BEFORE
// any DB write, then updates the read-only mirror via the service role. The mirror
// row is created by /api/subscriptions/create (which knows the user_id); this only
// updates existing rows by square_subscription_id, so forged events can't grant access.
async function post(req: Request) {
  // SQUARE_WEBHOOK_URL must be set and EXACTLY match the endpoint registered in Square,
  // because the HMAC is computed over (notificationUrl + rawBody). No req.url fallback —
  // behind a proxy that won't match and would silently reject every event.
  // SAID, NOT ONLY REFUSED (R14, 2026-10-16 — the 10/10 audit's operations pass, F15). A webhook with no key or address
  // refused every event with a bare 503, and a signature that failed — a rotated key, a changed address — refused every
  // event with a bare 401: Square retried for days and then stopped, and no one heard. Each is said in the platform's log,
  // and the crew is told once while it lasts (raiseAlertOnce: one open alert, however many events Square sends).
  if (!supabaseAdmin || !SQUARE_WEBHOOK_SIGNATURE_KEY || !SQUARE_WEBHOOK_URL) {
    const missing = [!SQUARE_WEBHOOK_SIGNATURE_KEY && "SQUARE_WEBHOOK_SIGNATURE_KEY", !SQUARE_WEBHOOK_URL && "SQUARE_WEBHOOK_URL", !supabaseAdmin && "SUPABASE_SERVICE_ROLE_KEY"].filter(Boolean).join(", ");
    console.error(`[square-webhook] not set up (${missing}) — Square's event refused`);
    if (supabaseAdmin) await raiseAlertOnce({ severity: "critical", category: "money", kind: "webhook_off", subjectId: "square",
      title: "Square's webhook isn't set up — its events are refused",
      body: `Square sent an event (a refund, a dispute, a subscription change) and it was refused: ${missing} is not set in Vercel. Set it to what Square's Webhooks page shows, then redeploy; Square retries what it sent.`, link: "/crew?s=money&a=pay" });
    return NextResponse.json({ ok: false }, { status: 503 });
  }

  const raw = await req.text();
  // lib/webhookSignature (2026-10-11): this compare counted characters and then bytes, so a forged header with one
  // non-ASCII character threw — a 500, filed as a crash and an alert — instead of the 401 a forgery gets.
  if (!squareSignatureOk(raw, req.headers.get("x-square-hmacsha256-signature"), SQUARE_WEBHOOK_SIGNATURE_KEY, SQUARE_WEBHOOK_URL)) {
    console.warn("[square-webhook] a signature didn't match — refused (a forgery, or the key or the address changed)");
    // Only what reads like Square's own event tells the crew: a stranger's post with no signature is a forgery's 401 alone.
    // And only once it lasts (R32 — API11-04: lib/serverAlerts refusalLasts) — a stranger's wrong signature is the log's.
    if (req.headers.get("x-square-hmacsha256-signature") && /"merchant_id"/.test(raw) && /"event_id"/.test(raw) && await refusalLasts("square")) {
      await raiseAlertOnce({ severity: "critical", category: "money", kind: "webhook_signature", subjectId: "square",
        title: "Square's webhook signatures aren't matching — its events are refused",
        body: "An event shaped like Square's arrived and its signature didn't match. If the webhook's signature key was rotated or its address changed in Square, set SQUARE_WEBHOOK_SIGNATURE_KEY and SQUARE_WEBHOOK_URL in Vercel to what Square's Webhooks page shows, then redeploy — until then every refund, dispute and subscription change is refused.", link: "/crew?s=money&a=pay" });
    }
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  let evt: any;
  try { evt = JSON.parse(raw); } catch { return NextResponse.json({ ok: false }, { status: 400 }); }
  const type: string = evt?.type || "";
  const eventId: string | null = typeof evt?.event_id === "string" ? evt.event_id : null;

  // INBOX (0230): insert-first, so a Square replay/retry of an already-processed event acks 200 and
  // touches nothing (no duplicate alerts, no re-mirrors). If a PRIOR attempt died mid-processing
  // (row exists, processed_at still null) we fall through and run again — every write below is
  // idempotent. An inbox hiccup must never DROP a real event, so non-duplicate errors keep going.
  if (eventId) {
    const { error: inboxErr } = await supabaseAdmin.from("webhook_events")
      .insert({ id: eventId, provider: "square", type, payload: evt });
    if (inboxErr && (inboxErr as { code?: string }).code === "23505") {
      const { data: seen } = await supabaseAdmin.from("webhook_events")
        .select("processed_at").eq("id", eventId).maybeSingle();
      if (seen?.processed_at) return NextResponse.json({ ok: true, replay: true });
    }
  }

  try {
    let err: { message?: string } | null = null;
    if (type.startsWith("subscription.")) {
      const sub = evt?.data?.object?.subscription;
      if (sub?.id) {
        const next = mapSubStatus(sub.status);
        // scoped-by: square_subscription_id carries a UNIQUE index (verified in production) and the
        // value is minted by Square, never by a caller — at most one row in the table. There is no
        // session on a webhook to read a tenant from, so this key IS the scope.
        let q = supabaseAdmin.from("subscriptions").update({
          status: next,
          current_period_end: sub.charged_through_date || null,
          updated_at: new Date().toISOString(),
        }).eq("square_subscription_id", sub.id);
        // 'canceled' is terminal (the member's intent) and 'past_due' clears only on a real
        // payment — so a stale 'subscription.updated' ACTIVE must not revive either back to active.
        // Other transitions (canceled/paused) still apply.
        if (next === "active") q = q.not("status", "in", "(canceled,past_due)");
        ({ error: err } = await q);
        // Leadership visibility on churn — a cancel shouldn't be invisible. Gated on success so a
        // failed mirror + Square retry can't double the alert (the retry re-runs this body).
        // Keyed by the subscription (R20 — the 10/10 audit, API F16): Square delivering the same event twice at once — a
        // retry before the first answer — is one line, not two.
        if (next === "canceled" && !err) await raiseAlertOnce({ severity: "important", category: "money", kind: "subscription_canceled", subjectId: String(sub.id), title: "Subscription canceled", body: "A member canceled their coffee subscription. See Subscribers." });
      }
    } else if (type === "invoice.payment_made") {
      const subId = evt?.data?.object?.invoice?.subscription_id;
      // A payment clears past_due back to active, but must never resurrect a canceled subscription.
      // scoped-by: same unique Square-issued key as above.
      if (subId) ({ error: err } = await supabaseAdmin.from("subscriptions").update({ status: "active", updated_at: new Date().toISOString() }).eq("square_subscription_id", subId).neq("status", "canceled"));
    } else if (type === "invoice.payment_failed") {
      const subId = evt?.data?.object?.invoice?.subscription_id;
      if (subId) ({ error: err } = await supabaseAdmin.from("subscriptions").update({ status: "past_due", updated_at: new Date().toISOString() }).eq("square_subscription_id", subId));
      // Producer: a failed payment is a money problem leadership should see fast — but only once:
      // gated on success so the 500-retry path can't stack duplicate criticals.
      if (!err) await raiseAlertOnce({ severity: "critical", category: "money", kind: "subscription_payment_failed", subjectId: String(subId ?? eventId ?? "square"), title: "Subscription payment failed", body: "A subscriber's card was declined — they'll lose access. Check Subscribers." });
    } else if (type.startsWith("refund.")) {
      // MONEY LEAVING (0330). Before this branch a refund issued in the Square dashboard — which is
      // where this app's own money panel sends the owner to issue one — never reached the database.
      //
      // Written to square_refunds, NOT to shop_orders.refund_amount_cents. That column has one
      // writer (0313's set_shop_order_status) and this is SQUARE's account, not the operator's; the
      // two are compared in v_shop_money_drift precisely because they can disagree. An upsert on
      // Square's own refund id is also idempotent, which `x = x + amount` would not be on the retry
      // this route deliberately performs.
      const rf = evt?.data?.object?.refund;
      if (rf?.id && rf?.payment_id) {
        const cents = Number(rf?.amount_money?.amount ?? 0) || 0;
        // scoped-by: payment_id is minted by Square and matched against the order recorded at
        // checkout. A caller cannot supply it — this request is HMAC-verified above.
        const { data: ord } = await supabaseAdmin.from("shop_orders")
          .select("id, refund_amount_cents, ship_name, email")
          .eq("payment_id", String(rf.payment_id)).maybeSingle();
        const o = ord as { id?: string; refund_amount_cents?: number | null; ship_name?: string | null; email?: string | null } | null;
        ({ error: err } = await supabaseAdmin.from("square_refunds").upsert({
          id: String(rf.id),
          payment_id: String(rf.payment_id),
          order_id: o?.id ?? null,
          amount_cents: cents,
          status: String(rf?.status ?? "UNKNOWN"),
          reason: rf?.reason ?? null,
          updated_at: new Date().toISOString(),
        }, { onConflict: "id" }));
        // Only a COMPLETED refund is money that left, and only say something when this app's own
        // record does not already cover it — a refund entered here and then confirmed by Square is
        // the workflow working, not a problem.
        //
        // ALL OF WHAT WENT BACK, NOT THIS ONE (R9, 0417): it compared this refund alone with the order's total recorded,
        // so a second $5 back in Square, after the first was recorded, said nothing — $10 out, $5 on the books. Every
        // completed refund on the payment is summed, and the alert says what is missing; a part is recorded on the order
        // now (0417), and the order stays open.
        if (!err && String(rf?.status) === "COMPLETED" && o?.id) {
          // scoped-by: payment_id is minted by Square — the same payment this order was matched on above.
          const all = await supabaseAdmin.from("square_refunds").select("amount_cents").eq("payment_id", String(rf.payment_id)).eq("status", "COMPLETED");
          const back = all.error ? cents : (all.data ?? []).reduce((n, r) => n + (Number((r as { amount_cents?: number }).amount_cents) || 0), 0);
          const recorded = o.refund_amount_cents ?? 0;
          if (recorded < back) {
            await raiseAlertOnce({
              severity: "critical", category: "money", kind: "refund_unrecorded", subjectId: o.id,
              title: "A refund was issued in Square and this app does not know",
              body: `${o.ship_name || o.email || "A customer"} has been refunded $${moneyPlain(back)} in Square, and this order records $${moneyPlain(recorded)}. Record the other $${moneyPlain(back - recorded)} on the order — Record a refund, with that amount and a reason. A part keeps the order open; all of it ends it.`,
              // The order is the Catalog's since 2026-10-15 (the shop's queue moved there from Money): the refund is marked on it.
              link: "/crew?s=catalog&a=shoporders",
            });
          }
        }
      }
    } else if (type.startsWith("dispute.")) {
      // A CHARGEBACK (0330). Nothing in this app knew disputes existed. The field that matters is
      // due_at: miss it and the dispute is lost by default, for the full amount plus the bank's fee.
      // It goes to v_obligations with every other deadline — an alert scrolls away, a deadline does
      // not — and raises one critical on top, once, while it is unacknowledged.
      const dp = evt?.data?.object?.dispute;
      const dId = dp?.dispute_id ?? dp?.id;
      const payId = dp?.disputed_payment?.payment_id ?? dp?.payment_id;
      if (dId && payId) {
        const cents = Number(dp?.amount_money?.amount ?? 0) || 0;
        // scoped-by: payment_id is Square's, matched against the order recorded at checkout.
        const { data: ord } = await supabaseAdmin.from("shop_orders")
          .select("id, ship_name, email").eq("payment_id", String(payId)).maybeSingle();
        const o = ord as { id?: string; ship_name?: string | null; email?: string | null } | null;
        ({ error: err } = await supabaseAdmin.from("square_disputes").upsert({
          id: String(dId),
          payment_id: String(payId),
          order_id: o?.id ?? null,
          amount_cents: cents,
          state: dp?.state ?? null,
          due_at: dp?.due_at ?? null,
          reason: dp?.reason ?? null,
          updated_at: new Date().toISOString(),
        }, { onConflict: "id" }));
        const decided = ["WON", "LOST", "ACCEPTED"].includes(String(dp?.state ?? ""));
        if (!err && !decided) {
          const by = dp?.due_at ? ` Evidence is due by ${String(dp.due_at).slice(0, 10)}.` : "";
          // Square's dispute id is not a uuid. Until 2026-10-04 that made the database refuse this
          // alert outright (alerts.subject_id is a uuid) and the helper swallowed the refusal, so it
          // never fired. raiseAlertOnce now turns the id into a stable uuid (lib/alertSubject).
          await raiseAlertOnce({
            severity: "critical", category: "money", kind: "chargeback_open", subjectId: String(dId),
            title: `A card dispute was opened for $${moneyPlain(cents)}`,
            body: `${o?.ship_name || o?.email || "A customer"} disputed a payment.${by} A dispute with no evidence filed is lost by default — the amount and the bank's fee both go. Respond in Square.`,
            // Money › Get paid lists every open chargeback with its evidence date (2026-10-15); the shop's queue never showed one.
            link: "/crew?s=money&a=pay",
          });
        }
      }
    } else if (type.startsWith("payment.")) {
      // Mirror completed Square sales (incl. walk-up POS that never touch the app) into
      // event_sales, scoped to the live event, so the command center HUD is real. Dedupe
      // by payment id (Square retries). Needs the "Payment" event subscribed in Square.
      const p = evt?.data?.object?.payment;
      if (p?.id && p?.status === "COMPLETED") {
        // A SALE BELONGS TO THE EVENT IT WAS MADE AT (R10b, 2026-10-16 — the 10/10 audit). This was an upsert that set
        // event_id every time — and Square tells a payment again later (a refund changes it, fees settle), so an old
        // walk-up sale moved to whatever event was live at that moment, or to none, and each event's takings moved with
        // it. The event is named once, when the sale is first written; a later word about it changes only its amount.
        const amount = p?.amount_money?.amount ?? 0;
        // THE SALE'S OWN TIME, AND THE DATABASE'S RULE (2026-12-16, docs/incidents/2026-11-20-stale-live-event.md). A sale
        // is filed under the event live WHEN IT WAS MADE — Square's created_at for the payment, not when this webhook
        // arrived (Square retries for hours) — by one rule: switched on, dated, inside its window from its authorized start
        // to the end of its last day (Eastern), of this business, the latest start winning a tie. With 0482 applied the
        // database decides (record_square_sale → event_for_sale; a BEFORE INSERT trigger holds every Square row to the same
        // rule, so no writer can file a sale differently). Before 0482, the app's twin of the rule (lib/eventLive
        // eventForSale) decides, with the same inputs — scripts/db.eventwindow.test.mjs fails if the two ever disagree.
        const paidAt = squarePaidAt(p);
        // Typed like every call (R31): lib/database.types is written from the migrations, held 0482 among them. Until 0482
        // is applied the function is missing in production, which isMissingFunction reads as "use the app's twin".
        const viaDb = await supabaseAdmin.rpc("record_square_sale", { p_payment_id: p.id, p_amount_cents: amount, p_paid_at: paidAt });
        if (!viaDb.error) err = null;
        else if (!isMissingFunction(viaDb.error)) err = viaDb.error;
        else {
          const { data: switchedOn } = await supabaseAdmin.from("events").select("id, is_live, day, plan_days, start_time, tenant_id").eq("is_live", true);
          const liveEv = eventForSale((switchedOn ?? []) as (LiveEventLike & { id: string })[], Date.parse(paidAt), FOUNDING_TENANT);
          ({ error: err } = await supabaseAdmin.from("event_sales").insert({
            square_payment_id: p.id,
            event_id: liveEv?.id ?? null,
            source: "square",
            amount_cents: amount,
          }));
          // scoped-by: square_payment_id carries a UNIQUE index (the upsert's own conflict target) and is minted by Square,
          // which signs this request — at most one row, the one written above on the payment's first word.
          if ((err as { code?: string } | null)?.code === "23505") ({ error: err } = await supabaseAdmin.from("event_sales").update({ amount_cents: amount }).eq("square_payment_id", p.id));
        }
        // An office payment link paid → auto-mark the business order + store the payment id (0221),
        // which also powers the walk-up dedupe. Best-effort: non-office payments match zero rows,
        // and a failure here must never make Square retry the whole event.
        // THE ORDER AS IT IS (R9, 2026-10-16). Only an order still owed was ever matched, so two payments went unseen:
        //   · a link paid after its order was canceled — the money is in, and a refund is owed: flagged, critical. Its
        //     payment stays on no order, so the books count it as walk-up money until it is given back (0417 takes the
        //     refund off there);
        //   · a link paid after the order was marked paid by hand — the crew is asked whether they paid twice. The payment
        //     stays on no order: Money counts it as walk-up money, and when the extra one is given back its refund comes off
        //     there (0417). Put on the order, its refund came off the office's — the order paid by hand read $0.
        if (p.order_id) {
          try {
            // scoped-by: square_order_id is minted by Square and matched against the row we created
            // when the invoice was raised. A caller cannot supply it — Square signs this request.
            const { data: bo } = await supabaseAdmin.from("business_orders")
              .select("id, company, payment_status, payment_id, canceled_at").eq("square_order_id", p.order_id).maybeSingle();
            const cents = p?.amount_money?.amount ?? 0;
            if (bo?.canceled_at) {
              // Its own flag, by the payment (R9): keyed on the order, it met the flag its cancel had raised ("marked paid —
              // settle it") and was never written — the card payment was flagged nowhere.
              await raiseAlertOnce({
                severity: "critical", category: "money", kind: "refund_needed", subjectId: `office-pay:${p.id}`,
                title: "A canceled office order was paid — refund needed",
                body: `${bo.company || "An office"} paid $${moneyPlain(cents)} through the payment link of an order that was canceled. Refund it in Square — or put the order back with them.`,
                link: "/crew?s=money&a=pay",
              });
            } else if (bo && ["pending", "invoiced", "failed"].includes(String(bo.payment_status))) {
              // Only forward transitions: never let a delayed Square retry flip a refunded order back to paid.
              // scoped-by: the row Square's own order id just matched, and only while it is still owed.
              const marked = await supabaseAdmin.from("business_orders")
                .update({ payment_status: "paid", payment_id: p.id })
                .eq("id", bo.id).in("payment_status", ["pending", "invoiced", "failed"]);
              // Paid and not marked is a thing the crew must hear (R12b, F4): the write's answer was dropped, and the order
              // went on reading owed — a reminder to chase a bill already paid. Still never a retry of the whole event.
              if (marked.error) await raiseAlertOnce({
                severity: "important", category: "money", kind: "office_paid_unmarked", subjectId: String(bo.id),
                title: "An office order was paid by its link but couldn't be marked paid",
                body: `${bo.company || "An office"} paid $${moneyPlain(cents)} through its payment link (Square payment ending ${String(p.id).slice(-6)}), but the order still reads owed. Mark it paid by hand.`,
                link: "/crew?s=money&a=pay",
              });
            } else if (bo && bo.payment_status === "paid" && bo.payment_id !== p.id) {
              await raiseAlertOnce({
                severity: "important", category: "money", kind: "office_paid_twice", subjectId: String(bo.id),
                title: "An office order already paid was paid by its link too",
                body: `${bo.company || "An office"} was already marked paid, and its payment link was just paid ($${moneyPlain(cents)}, Square payment ending ${String(p.id).slice(-6)}). If they paid twice, refund that one in Square.`,
                link: "/crew?s=money&a=pay",
              });
            }
          } catch { /* best-effort */ }
        }
      }
    }
    // Only ack once the write succeeded. On failure return 500 so Square RETRIES
    // (it retries on non-2xx) rather than silently dropping the state transition. The inbox row
    // keeps processed_at null on a failure — which is exactly what lets the retry re-run the body.
    if (err) {
      if (eventId) { try { const noted = await supabaseAdmin.from("webhook_events").update({ error: err.message || "processing failed" }).eq("id", eventId); if (noted.error) console.warn(`square webhook: ${eventId} failed, and the failure wasn't noted — ${noted.error.message}`); } catch { /* best-effort */ } }
      return NextResponse.json({ ok: false }, { status: 500 });
    }
  } catch (e) {
    // What threw is kept with the event and said in the log (R14 — F15): "processing threw" alone told nobody what to fix.
    const why = errorMessage(e, 300);
    console.error(`[square-webhook] ${eventId ?? "an event"} (${type}) threw — ${why}`);
    if (eventId) { try { const noted = await supabaseAdmin.from("webhook_events").update({ error: `processing threw: ${why}` }).eq("id", eventId); if (noted.error) console.warn(`square webhook: ${eventId} threw, and it wasn't noted — ${noted.error.message}`); } catch { /* best-effort */ } }
    return NextResponse.json({ ok: false }, { status: 500 });
  }

  if (eventId) { try { const done = await supabaseAdmin.from("webhook_events").update({ processed_at: new Date().toISOString(), error: null }).eq("id", eventId); if (done.error) console.warn(`square webhook: ${eventId} processed but not marked — ${done.error.message}`); } catch { /* best-effort */ } }
  return NextResponse.json({ ok: true });
}

export const POST = route("square/webhook", post);
