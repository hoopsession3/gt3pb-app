# Incident: an event left switched on for 26 days (2026-11-20 to 2026-12-16)

**Severity: operational.** No money and no stock were affected. A critical alert was open for 26 days.
**Status:** resolved in production on 2026-12-16 (the owner ended the event). The code fix is on branch `duo-standard`, and the database half, migration 0482, is held for the owner's authorization (`supabase/held.json`).

## What happened

"C.O.R.E. Strong Pilates" (`events.id 7115f0f5-fbac-4176-b02a-731f1e1c787c`) was dated 2026-11-20, one day long (`plan_days` 1), with no start time. On its day someone threw its live switch (`events.is_live`), and nobody threw it back. Nothing in the app or the database compared the switch with the calendar, so for 26 days:

- **Readiness** opened on the event as **LIVE**, with "0 days to go".
- **The Command panel** (EventHUD) treated it as the live event, and the task rows said "· LIVE".
- **The Pass watchdog** (0376), which runs every minute, saw "an event is live" with nobody on the Pass. It kept one critical alert, "Nobody is on the Pass", open and rewritten every five minutes.
- **The order trigger and the Square webhook** would have filed any order or card sale under the event. No order or payment arrived in those 26 days.

## Timeline (UTC)

| When | What |
|---|---|
| 2026-11-20 (day of the event) | The event is switched on. |
| 2026-11-20 15:12 | `pass_watchdog` opens the critical alert `ed0469a2-b316-4cd1-86e4-657f27a67752`, "Nobody is on the Pass". This was correct on that day. |
| 2026-11-20 15:23 | The alert escalates. |
| 2026-11-21 05:00 (00:00 ET) | The event's window ends. The switch stays on. |
| 2026-11-21 → 2026-12-16 | The alert is rewritten every five minutes (`last_seen_at` 2026-12-16 18:48). No pushes went out (`channels_sent` was empty), and nobody read or snoozed it. |
| 2026-12-16 (morning) | The owner reports that the readiness screen shows a historical event as live. |
| 2026-12-16 ~18:50 | The owner ends the event (`is_live` false, stage done). |
| 2026-12-16 18:50 | The watchdog closes its own alert (`ack_at` set, `ack_by` null). |
| 2026-12-16 | Read-only investigation of production finds nothing filed under the event after its day (below). |

## Impact

- **Money:** none. No order, Square sale (`event_sales`), refund, expense or KPI was filed under the event after its day. Production holds 0 orders since 2026-07-08 and 0 `event_sales` rows in total, and the webhook inbox was empty from 2026-11-20 on. Details are in `attribution-findings.md`.
- **Stock:** none. There were 0 `inventory_ledger` rows under the event.
- **Operations:** a critical alert was open for 26 days with no real cause. Readiness, Command and task rows showed a finished event as live.
- **Data correction:** none needed. The historical alert is **kept as it is**: it is the record of what the system said, and its `ack_at` (18:50, `ack_by` null) shows it closed itself when the switch was thrown back.

## Root cause

"Live" was a switch, not a fact. `is_live` records that a person threw the switch, and four places read it as "live now":

1. `active_event_id()`, which `stamp_order_event()` uses to file orders
2. the Square webhook
3. the Pass's "here" filter
4. `pass_watchdog()`

Nothing bounded the switch by the event's calendar: its day, its start time and its length. An undated event could stay switched on forever. Screens also each drew "live" their own way, so nothing on screen said "this is over".

## Fix

**One rule, written once in the app and once in the database, tested to give the same answers.** An event is live at an instant only when all of these hold:

- it is switched on;
- it has a day;
- the instant falls between its day at its start time and midnight after its last day (Eastern time).

The rule is `lib/eventLive.ts` in the app and `public.event_live_at` / `public.event_for_sale` in the database (migration 0482).

- **Undated:** never live.
- **Tiebreak:** when several qualify, the latest start wins, then the greatest id.
- **Business:** a sale or order is filed only under an event of its own business.
- **Square:** a payment is filed by its own time, Square's `created_at`, never by when the webhook arrives.
- **End event, then a late webhook** (added after the independent review, 2026-12-17): switching an event off records when (`events.live_ended_at`). A sale made inside the window before that moment is still filed under the event, for up to 72 hours after it was switched off. After 72 hours, the first webhook about a sale files it under no event. A repeat webhook only updates the amount of a sale already filed.
- **Clock-change days and whitespace:** the app works out Eastern time's offset at the result itself, and reads a time that happens twice or never as standard time, as Postgres does. Both the app and the database treat any whitespace in a start time as one space. Their shared test cases cover every clock-change day from 2026 to 2030.
- **An event with no business** is never chosen, in the app or in the database. An order that names an event outside its window is filed under no event.
- **Applies to:**
  - **screens:** Readiness, Command, Plan, the event record, task rows and the calendar;
  - **the Pass:** its "here" filter and its watchdog;
  - **filing:** the Square webhook and the order trigger.
- **On screen:**
  - A switch left on past its window reads "Left on · Ended Nov 20" (or "No date set" when there is no day) and offers **End event**.
  - A switch thrown before the event's start reads "Waiting — opens at 10:00 AM".
- **Checks:**
  - `css.audit` (LIVE IS DERIVED) fails any screen, route or lib that reads `is_live` as "live now".
  - `scripts/db.eventwindow.test.mjs` (PGlite) replays the bug, checks every rule above, runs the app and the database over the same cases, and applies 0480 before and after 0482.
  - The database half is migration 0482 (held). The release plan and the checks before and after it are in `0482-production-authorization.md`.

## What we'd do differently

- A switch a person must remember to throw back needs a bound, a screen that says it is past that bound, and a way to end it.
- Alerts that depend on a state, like the watchdog, should say how long that state has held, so a 26-day alert reads as wrong at a glance. This is a follow-up and isn't built yet.
