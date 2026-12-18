# What GT3 already has: read this before planning work

This file is the map of capabilities that are **built and in production**. Read it before you plan any customer, partner, investor or opportunity work, and before proposing to build something. A capability that isn't used for a job it fits is a failure.

On 2026-12-15 a partner deck was prepared without the 3D Design Room, which had been in production since October. That miss is why this file exists. `scripts/smoke.cjs` fails if a vision tab is added without an entry here.

Maturity terms: **production** means it's live on `main` and has its own checks. **Prototype** means it's local, not released.

## Vision (`/vision`, owners and crew), the opportunity workspace

| Tab | What it is | Where | Use it for |
|---|---|---|---|
| Roadmap | Programs by Now / Next / Later, each with why, pillars and asks | `components/vision/Roadmap.tsx` | The business's direction; programs a link can show |
| Plans | Ways in (pop-up, shared space, partner menu, gym bar, kiosk, storefront…), each with phase, deal, gate, needs, waits-on, an optional money case, a room and **pictures** (0478: a concept, a photo of the space or a render, each labelled; owners and admins add them under the plan) | `components/vision/Plans.tsx`, `PlanPictures.tsx`, `lib/visionPlans.ts` | Every commercial option for a partner or site, and what it could look like |
| The store | **The 3D Design Room.** A room to scale in inches, about 30 fixture kinds, drag, rotate, resize, undo, plan / 3D / split views, a guest-flow simulation, layout checks (Evaluate), several rooms, a room per plan | `components/vision/StoreDesigner.tsx`, `Store3D.tsx` (canvas projector, block shapes), `lib/visionRoom.ts`, `lib/visionFlow.ts` | Any physical concept: a café, a pop-up, a gym bar. Name an unmeasured room "Illustrative — …" |
| Links | **The Deal Room's sharing.** A private, revocable, read-only link with chosen programs, plans, needs, rooms and money. Its publication contract (0472): the link serves the reviewed, published revision, later edits don't reach it until republished, and turning it off works at once | `components/vision/LinkStudio.tsx`, migrations 0447 / 0467 / 0472 | Anything shown outside GT3 |
| Standard | GT3's material and design standard, judged with evidence | `components/vision/*Standard*` | Whether a material or fixture meets the standard |
| Library | **The Primal Experience Library.** Everything GT3 might place in a location, with finishes, supplier, cost basis and approval status | migration 0461, `components/vision/LibraryLink.tsx` | Real fixtures and finishes for a design |
| Menu | The menu workspace | `components/vision/*Menu*` | What GT3 serves |
| Food | The food workspace | `components/vision/*Food*` | Food offering |

## The Deal Room (what a recipient sees)

- `/present#<token>` is the presenter (`components/vision/Present.tsx`): a cover, the proposition, programs, the ways in, cases, rooms in 3D with plan to scale and each fixture's reason, and asks.
- A partner's link (no money, only partnership-shaped plans; `lib/visionPartner.ts`) is told as a proposal: who GT3 is, the public menu, why it works for both, the options, rooms, and next steps.
- "See it all" (investor links only) opens a read-only roadmap, plans and store.

## Other production capabilities worth knowing

- **Pipeline** (`/crew`): opportunities by vendor type (gym, café, office…) and stage from lead to expand, with a deal catalog and threads.
- **Ask GT3** (`app/api/agents/operator`): deterministic recipe answers first, then the model (paid; paused).
- **Recipes** with versions, publish and restore (0476 / 0477).
- **Public menu** (`/menu`, `/api/menu`): the catalog's drinks, words and prices.

## The deal workspace (branch `deal-pipeline`; migration 0485 applied in production, ledger 0485, 2026-12-18)

Business → Plan → Leads → a pipeline card → **Open the deal** (`/vision/deal?o=<opportunity>`, `components/deal/*`). One screen per opportunity, owners and admins:

| Part | What it is | Where | Use it for |
|---|---|---|---|
| Stages | The pipeline's stages widened: lead → initial engagement → discovery → solution development → proposal submitted → negotiation → agreement → operational launch, then live / expand (+ lost). Old rows moved warm→engagement, sampled→discovery, pilot→launch; the database maps the old words on every write | `lib/dealStages.ts`, `components/PipelinePanel.tsx`, 0485 | Where a commercial deal stands |
| Deal | Contacts, requirements, open questions, decisions, dependencies, next actions, documents (links) and proposed offerings — each with its provenance (customer-confirmed / GT3 assumption / proposed term / unresolved) and topic; meetings (`meeting_notes`) and their tasks (`event_tasks`) | `components/deal/DealFacts.tsx`, `lib/dealFacts.ts`, `deal_facts` | What the deal stands on, and what's still open |
| Meeting import | Pasted notes → a deterministic reader (headings, bullets, checkboxes, dates, @owners, topics like permitting, food handling, commissary, POS) → a review step → saved as a meeting, its facts and its tasks. The paid model path stays behind the governed AI gateway (paused) | `lib/meetingParse.ts`, `components/deal/MeetingImport.tsx` | Turning a meeting into work |
| Models | Operating models (long-term café, recurring pop-ups, phased…; "our proposed alternative"), each **a plan of the vision's** plus its menu, staffing, hours, equipment, prep, expenses, terms and facility concept (the plan's room in The store, its pictures, a Design Studio design id); approval is an owner's | `components/deal/DealModels.tsx`, `deal_models` | The options to put to a partner |
| Offerings | The offering library — composed by reference from products, food items, subscription plans and the deal catalog; prices and costs always read from their own tables and costing | `lib/offerings.ts`, `components/deal/OfferingLibrary.tsx`, `offerings`, `offering_items` | What a model's menu is made of |
| Planner | Every model side by side with editable, provenance-labelled assumptions: startup, revenue, ingredients, labour, recurring, revenue share, contribution and margin, break-even (units a day, weeks) | `lib/dealPlanner.ts`, `components/deal/DealPlanner.tsx` | Choosing and pricing the options |
| Proposal | The approved models on the Deal Room's link under the publication contract: the customer's words, menu, hours, terms and comparison; internal costs, margins and labour only where a row or figure is marked disclosable (`lib/dealProposal.ts leaksIn` checks every preview). Publish is an owner's | `components/deal/DealProposal.tsx`, `components/vision/ProposalCards.tsx`, 0485's `vision_share_payload` | Sending a partner the proposal |

## Prototypes (not released)

- **Showroom renderer** (2026-12-15, local only): a three.js presentation renderer that dresses a studio room's own items as modelled fixtures, with materials, lighting, shadows and GT3 signage. It reads the same layout data as The store.
- **Design Studio** (2026-12-16, local only; its records are migration 0481, held): under The store, owners and admins. A design starts from one of The store's rooms and is drawn by The store's own plan and 3D views; it adds saved, versioned revisions (save, duplicate, restore, compare), references with provenance (actual / conceptual / measured, 0478's picture rules), signs and menu text as vector text over the picture, pictures made from a revision (outdated once the design changes), undo and redo, a before-and-after slider, and approval — the approved revision's picture is published as one of its plan's pictures, so it reaches a Deal Room link only under 0472/0478 (after the link is republished). Plain-words edits run on deterministic rules; anything else goes through a governed-inference door (`lib/designStudio/inference.ts`) that is paused until the AI gateway is plugged in. `components/vision/DesignStudio.tsx`, `lib/designStudio/*`, `app/api/vision/design-edit`.
