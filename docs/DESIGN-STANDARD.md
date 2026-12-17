# GT3PB Design Standard

The bar, raised after each audit. Every wave ships against this; anything below it is a bug.
"No piecemeal" is the whole document in two words: build projections of one config, not parallel
copies of an idea.

## System architecture

1. **Two axes, never mixed.** Time (Today: My Day · Now — what needs me, cross-lane) and domain
   (work streams: Service · Events · Production · Brand · Business). A surface belongs to exactly
   one axis.
2. **Atoms and roll-ups.** Categories (stop, brew, drop, …) and sections (one page = one job) are
   atoms. `work_streams` is the ONLY roll-up: it drives the nav bar, the calendar's lane filter,
   the org chart's ownership cards, and (next) alert escalation. Never hand-roll a second grouping.
3. **Config over code.** Anything a tenant should reshape (lanes, labels, colors, icons, sections)
   lives in a table, with a typed client fallback (`DEFAULT_*`) so surfaces render before the
   table answers. Personal preference (nav pins) layers on top, per profile — tenant defines the
   menu, the human picks their plate.
4. **Pages own one job.** When a section accretes a second lane's work, split a dedicated page
   into the owning lane (Brew and Garage left Plan/Prep for Production; Goals joined Business).
   Growth = add a page to a lane, never a tab to a pile.
5. **One spine per concept.** Dates: `lib/dates.ts` (localToday for crew-facing, etDayKey for
   commerce keys) — never `toISOString().slice(0,10)`. Alerts: INSERT into `alerts` is the whole
   delivery contract (0157 trigger fans out; never invoke push directly). Plumbing:
   `useRealtimeTable`, `authedFetch`, `uploadToBucket`, `roleOf`/`isLeadership` — no forks.

## Database

6. **Tenant-first at creation** (0158's lesson): every new table gets the founding-tenant default
   on `tenant_id`, the `stamp_tenant` trigger, and the restrictive `tenant isolation` policy IN
   its creation migration — never left for a later loop to discover.
7. **Numbered migrations only**, idempotent (guards on drops, `on conflict do nothing` seeds,
   condition-gated updates so tenant customization is never clobbered). Every migration ends with
   a `-- verify:` footer of scalar-subquery checks, and gets run after applying.
8. **RLS is the API.** Client reads go through policies (`is_staff`/`is_admin` helpers); writes
   that matter are server-only or RPC. A new client surface that reads zero rows is a policy bug
   until proven otherwise — check restrictive policies AND together.

## UI

9. **One grammar per pattern.** Popouts: the canonical `<Sheet>`. Expanders: rotating `.ev-chev`
   + a hint or count in the collapsed state — nothing expandable may look static. Calendars: the
   shared tokens, the same day sheet, the same drag-to-reschedule everywhere.
10. **Honest data or no data.** A number that can't vary (Signal Score ~9/10 by construction) is
    decoration — replace it with a question the operator actually asks (coverage, serve-by,
    stock). Empty states say what will fill them.
11. **Both themes, checked.** Dark shell + crew-day both pass contrast (the crawler's thresholds:
    4.5 body / 3.0 large). New panel text sets its own color — never inherit across a background
    change (the `.liveinst` lesson).
12. **Grep before naming.** New CSS class families get a collision grep first (the `.rail` lesson
    — FloatRail owned it; calendar lanes became `.wsrail-*`).
13. **Copy is plain and gentle.** Say what happens ("Pin up to 4 to your bar — unpin anything, it
    stays here"), never poetic, never jargon-as-drama.

## Process

14. **Design first, then build.** Name the axis, the owner lane, the one job, and where the data
    lives — before code. If a feature has no lane, the lane model is wrong or the feature is.
15. **Gate everything:** `if npm run build; then npm run smoke; fi`, apply + verify migrations on
    prod, verify the built app in the signed-in preview (DOM checks over screenshots for facts),
    then push. Report failures plainly.
16. **Audits raise this bar.** Every audit finding that generalizes becomes a line here, and the
    fix sweeps ALL instances — never just the reported one.

## Locked 2026-07-10 — the day of the great consolidation (rules 17–24; do not go back)

17. **One writer per outcome, one editor per identity, one glance screen.** Delivery outcomes are
    written ONLY in /driver. A stop/event's identity + lifecycle is edited ONLY in its prep hub
    (Route and the calendar deep-link to it — `gt3-prep-open` + `setSection("prep")`). My Day is
    THE start-of-shift glance: needs-you, flags with threads, tasks, note capture. Any surface
    that duplicates one of these jobs is a bug, not a convenience.
18. **Relations over boolean columns** (0173's lesson): if a fact is "which X" and an X table
    exists, model the join (`event_menu_items`), never per-X flag columns. A new product/deal/play
    must appear everywhere by INSERT, not by migration.
19. **The comments table is THE thread engine** (strategy_key or one XOR id); event_tasks is THE
    task engine (one-owner XOR + origin attribution); alerts are THE ping spine (INSERT is the
    whole contract — 0157 fans out). New collaboration features compose these, never fork them.
20. **Visibility is RLS, never UI.** Note tiers (private/team/collab) are policies; comments
    inherit their subject's visibility via RESTRICTIVE policies. Hiding a button is not security.
21. **The motion voice.** Two easing tokens (`--ease`, `--ease-enter`) + `--spring` for sheets —
    no new cubic-beziers. Three shadow tokens per theme. Arrivals stagger (seatIn), sheets exit
    the way they entered (the canonical Sheet owns gesture exits), state that matters settles
    (paid flag) or breathes (LIVE dot) — nothing else moves uninvited. Reduced-motion always wins.
22. **Brand moments are locked assets.** The pour-fill "3" (mask over /public/brand/3-outline.svg,
    never redrawn), the green checkered flag under paid confirmations, haptic("live") on go-live,
    haptic("paid") on a live paid-flip (lib/haptics owns the feels). New moments come from the brand
    kit, not from invention.
23. **Money state is a flag, not a whisper**: stripe + solid chip (green paid / gold due / dim
    done) with `data-`driven copy — never hardcoded "paid". Customer-facing prices show the number
    the CUSTOMER will actually pay first (bring-back vs new-glass defaults by session).
24. **Co-work protocol.** Concurrent sessions each own disjoint files; migration numbers are
    claimed against MAIN AND open branches before writing; branches merge main INTO themselves and
    re-gate before landing; every session's tree must be committed-or-clean before handoff.

## Locked 2026-10-06 — the settings round

25. **A switch has one home: Settings.** Anything that changes how a feature works — a payment
    switch, a dial, a picker's list, a connection, a phone's own preference — lives in Settings
    (`lib/settingsLayout` lists it, behind the gate it had), and the screen it used to sit on keeps
    one `GoLine` to it. No floating button for a setting (the moon went; Appearance has Auto).
26. **Settings reads like a phone's.** Each section is one grouped list of closed rows: a title, a
    line saying what is inside, and the value where it is one fact (`lib/settingsGlance`) — a value
    nobody could read says "Couldn't read", never a guess. A switch you flip without reading first
    is a row you flip in place. Settings returns to its list; a deep link still opens its row.
27. **A closed panel says what it holds.** Anywhere a `<Panel>` is closed at rest it carries a `sub`
    line; a blind header is the accordion wall (the design ratchet counts them, and may only fall).

## Locked 2026-10-13 — the redesign rounds and the customer audit (rules 28–40)

28. **Apple's sizes, not ours.** Ten type steps — 11, 12, 13, 15, 16, 17, 20, 22, 28, 34 — and no
    other size (the type round folded 1,119). 44 pt is the smallest tap, 49 pt the tab bar, and a
    field is 16 px on a 44 pt row so an iPhone never zooms into it (css.audit ONE FIELD).
29. **One kit per primitive.** Four kinds of button in two sizes (`components/Button`), one chip,
    one tag, one count, one segmented control, one switch. A recipe outside the kit, or a link
    dressed as a button, is debt the css.audit counts at zero.
30. **The phone column first.** Customer screens are a phone column at every width. Only the
    console and /office spread to the desk (1024 wide, landscape), and `Columns` keep the phone's
    reading order (lib/surfaces `DESK_QUERY`, one spelling in three places).
31. **Nothing moves after paint.** Fixed chrome shifts 0 and a page 0.04 at most; a layout that
    waits on a read reserves its room; pages are measured after fonts and animations settle
    (design.ratchet SHIFT, verify.prod). The #258 tab-icon jump was this rule, broken.
32. **Gestures are UIKit's.** A sheet pulls down from anywhere, a tab row that switches the screen
    swipes, a row swipes to act, the left edge swipes back — numbers from `lib/gesture`, and an
    ambiguous move is a scroll. Overlays are `<Sheet>`; the gesture audit names every exception.
33. **One haptic vocabulary.** Eighteen named feels in `lib/haptics`; every error toast plays
    `error`, Pay plays `heavy`, a crossed swipe plays `threshold`. Nothing buzzes before the
    person has touched the page, and nothing else calls `navigator.vibrate`.
34. **The page leads with what is true now.** Today is an order being made, the usual one tap
    from a priced checkout, or when cup orders open and a Remind me — never a static home that
    sells while an order is in progress (R3). The state picks the lead; the rows stay quiet.
35. **One set of words per thing.** An order reads the same on Today, the bar, a toast, the ticket
    and a push (`lib/orderWords`, mirrored in the push function and pinned equal); its number is
    `#4F2A` from `orderNo` alone; a drink's words and facts are the Catalog's (`lib/drinks`).
36. **A no is a sentence, as a 4xx.** The database refuses in words with a PT-coded status (0360);
    the screen shows those words (`lib/refusal`). A refusal is never a 500, a code, or a toast
    that says only "error".
37. **A failure never looks empty.** Loading, failed and empty are three different screens
    (`useAsyncData`, `AsyncSection`); a refresh that fails keeps the last read and says so
    ("Offline — the last we heard."). The false-empty audit counts the reads that can't tell.
38. **Ask about preferences, never symptoms.** No health or medical claim (`lib/claimGuard`), no
    nutrient talk to sell a drink. The Daily Stack asks the day and caffeine, offers only what the
    truck can make now, and keeps its answers on the phone (R4).
39. **Every order is reachable.** Every order has a number and a link that shows it to whoever
    holds it — guests too — and the phone keeps the link. No customer is left with a confirmation
    that closes into nothing (R3b, 0395).
40. **Measured, not remembered.** A rule that can be counted is a ratchet — design.ratchet,
    css.audit, lint, render, false-empty, gesture, haptics, affordance, smoke — and its number may
    only fall. The commit that moves a ceiling says why, beside the number.

## Locked 2026-12-16 — DUO, the Display and Usage experience (rules 41–50)

DUO is not a separate system. It names the experience the rounds above were building toward: an app that feels
iOS-native, premium and compact, where a glance shows what is true now. It is recovered from:

- rules 21, 28–34 and 40 above;
- the pill round, redesign 5 (the desk) and the 9→10 round (a lane too long for its row);
- the device matrix in `smoke.native` and `smoke.console`;
- the layout rules in `app/tailwind.css` and `lib/surfaces`.

What follows writes it down as measures. "Compact" means nothing a person reads or taps gets smaller. What goes is
empty height: walls of cards, rows that repeat what is already on screen, and the same status said twice.

### The displays (what every screen is opened on and held to)

| Display | Points | Insets (top · bottom) | How the app lays out |
|---|---|---|---|
| iPhone SE | 375 × 667 | 20 · 0 | One column. What needs a person starts on the first screen. |
| iPhone 17 (the reference phone, App Store size 2) | 402 × 874 | 62 · 34 | One column. Every console section is measured here. |
| iPhone 17 Pro Max (App Store size 1) | 440 × 956 | 62 · 34 | One column. Same layout, more of it. |
| iPhone on its side | 874 × 402 | — | Only the vision's studio uses landscape. |
| iPad Air 11, upright | 820 × 1180 | 24 · 20 | One column, the phone's reading order. |
| iPad on its side and desktop (≥ 1024 wide, landscape — `lib/surfaces` DESK_QUERY) | 1024–1920 | — | The desk. The console and /office only: a sidebar instead of the tab bar, the screen up to 1240 wide, and `Columns` side by side in the phone's order. |

Customer screens are a phone column (`.app` up to 480) at every width (rule 30).

### Rules

41. **One scale of measures, as tokens.**
    - A console screen's title is `--t-screen`, 22pt (Title 2).
    - A metric's number is `--t-metric`, 22pt.
    - Groups sit `--sp-group` (12) apart; rows and actions within a group sit `--sp-tight` (8) apart.
    - Text keeps rule 28's ten sizes; a reader's own text size (Bold, Roomy, up to 200%) wins.
    - No class sizes a title or a number itself (css.audit ONE MEASURE).
42. **A status is said once, by the kit.**
    - Live is `LiveBadge`: the breathing green `.livedot` (rule 21) and the word.
    - A state row is `StatusRow`'s dot and its words. Its live tone is the same `.livedot`.
    - Never "LIVE" as a count, a red tag, an emoji, or a second light beside a badge that already says it (css.audit ONE LIVE).
43. **Numbers are one row.** A strip of up to four metrics is one row on a phone (`.mkpi`, auto-fit). Each tile is at most 80pt tall, with sentence-case words, and opens what it counts.
44. **One rule for "live", everywhere.**
    - An event is live at an instant when all of these hold:
      - it is switched on;
      - it has a day (an undated event is never live);
      - the instant is at or after its authorized start (its day at its start time, Eastern; a start time that isn't a clock starts the day at 00:00);
      - the instant is before midnight Eastern after its last day (day + plan_days − 1).
    - When several events qualify, the latest start wins, then the greatest id.
    - A sale or order is filed only under an event of its own business. A Square sale is filed by its own time, never by when the webhook arrives.
    - Switching an event off records when (`live_ended_at`). A sale made inside the window before that moment is still the event's for 72 hours, so a late webhook isn't lost. A screen still shows an event that is switched off as off.
    - Eastern time is worked out at the instant itself. A wall time that happens twice, or never, on a clock-change day is read as standard time, as Postgres does.
    - The rule is `lib/eventLive` in the app and `public.event_live_at` / `event_for_sale` in the database (0482). `db.eventwindow.test` runs both over the same cases.
    - The same answer decides:
      - what a screen shows;
      - what the Pass treats as "here";
      - which event a Square sale or a new order is filed under;
      - whether the Pass watchdog rings.
    - A switch left on past its window shows "Left on" (or "No date set"), offers End event, and attracts nothing. A switch thrown early shows "Waiting — opens at …".
    - No screen or route reads `is_live` as "live now" (css.audit LIVE IS DERIVED).
    - Incident: `docs/incidents/2026-11-20-stale-live-event.md`.
45. **One primary action per screen, and the screen's state chooses it.**
    - Everything else is the kit's compact secondary or quiet button, in one wrapping row.
    - A control that belongs to a group sits in the group's heading.
    - Example: an event's screen leads with its sign-off before the day, and with Complete from the day on (Approve then steps down).
    - Measured: at most one `.btn-pri` per region (a sheet, a form, a panel, a section, else the screen). The check is `scripts/fixtures/primaryActions.mjs`, run on every console section and vision visit (smoke:console) and every customer route (smoke:ui).
46. **The bars speak like iOS.**
    - The tab bar is 49pt with at most five tabs. Its words are sentence case, untracked, 11pt, and each fits its tab.
    - The title bar is 44pt under the status bar and shows once the large title has scrolled away.
    - Nothing sits under the status bar or the home indicator.
47. **Every target reaches 44 by 44 points** (Apple's Human Interface Guidelines; WCAG's 24 is a floor, not the standard). `smoke:console` fails any target under 44.
    - A target may reach past its look: the kit's compact button, segments and small chips do, and so do the word-buttons' shared reach (`app/globals.css`) and `hit-44` / `hit-y-44`.
    - Fixtures drawn to scale in the studio's room are things you move by hand, not controls. Each also has a 44pt row in the room's list.
    - A field is 16px on a 44pt row and wide enough for its longest value and its placeholder.
48. **The first screen answers the screen's question.**
    - On iPhone SE and iPhone 17, what needs a person starts above the fold.
    - Doors to other places come after it: on Money, the vision's doors sit under Do next.
    - The past goes last and is named as past. Readiness lists "Past · not closed out" after what is ahead, for events and truck stops alike.
49. **The phone's order is the desk's order.** The desk adds a second column and a sidebar. It never reorders what a phone reads, and it never shows a different set of things.
50. **Measured on the displays above.**
    - `smoke:console` runs every console section on iPhone 17 (and, with `CONSOLE_DESK_SECTIONS=1`, desktop). It measures:
      - the grammar: title, strips, tab words, one live indicator;
      - taps and clipping;
      - Readiness' stale event and Money's doors.
    - `smoke:native` runs the iPhones and iPads in the app's static export.
    - `css.audit` rule 13 holds the source.
    - Every one of these numbers may only improve.
