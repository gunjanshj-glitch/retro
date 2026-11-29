# Quote workflow: request → final quote → payment

How a trip a traveller plans becomes a paid booking, who does what at each
step, and what you need to switch on Razorpay.

```
 Traveller                              Agency (/admin)
 ─────────                              ───────────────
 Plans a trip, sees a live estimate
 "Send for final approval"
   email + phone (optional) + note ───►  pending      email: "New quote request" + link
                                         │            (traveller also gets a confirmation email)
                                         ▼
                                         in_review    "Start preparing" / saving a draft
                                         │            Quote editor: change the trip, price,
                                         │            discounts, optional extras, deposit
                                         ▼
 ◄── email: "Your final quote is ready"  quoted       "Send final quote" → numbered revision
 Reviews itinerary + price
 ticks optional extras
        ├─ Request changes ────────────► changes_requested ──► agency sends a revision (v2…)
        ├─ Decline ───────────────────► declined
        └─ Accept ────────────────────► accepted      agency is emailed
             │
             ▼ Razorpay Checkout
           part_paid ──► paid          both get a receipt; booking confirmed
```

Exits: `expired` (the quote's validity date passed; the agency can send a fresh
one), `cancelled` (traveller withdrew), `closed` (agency closed it). The rules
live in one place, `packages/core/quote-workflow.ts`, and the Worker refuses any move not
in its transition table.

## What the traveller sees

`/my-requests` lists every request with a status badge and an "action needed"
prompt. `/my-requests/view?id=…` shows a five-stage tracker (Request sent →
Being prepared → Final quote → Payment → Confirmed), one sentence on what is
happening and what is next, the quote with its itinerary, the payments and a
timeline. Everything they can do is on that page.

## What the agency does

`/admin` → **Trip requests** is the inbox (filter: needs us / waiting on
traveller / paid / closed; search by name, email, phone, destination). Opening a
request shows the traveller's contact details (email, call and WhatsApp
shortcuts), their note, and the **quote editor**:

1. **Trip details** — the planner's own form (party, dates, hotel class, meals,
   transport…). Opens exactly as the traveller left it.
2. **Destinations** — add or remove places on the map.
3. **Itinerary & optional items** — the planner's quotation view: switch flights,
   visa and insurance on or off, choose sightseeing, move nights, change a leg's
   transport mode. Every change re-prices live.
4. **Sightseeing** — every outing at every destination with its own tick,
   whether or not the planner scheduled it. *Planner fills the days* keeps the old
   behaviour (untick one and the next-ranked place may take its time); *I choose
   the places* plans exactly the ticked places and never backfills. A ticked place
   the days cannot fit stays ticked and is flagged "No room yet".
5. **Cost, agency cut & rates** — opens with what the trip actually costs, what
   the agency keeps and what the traveller pays, per category: *your cost*,
   *agency cut* (contingency plus margin, and any extra lines) and *traveller
   sees*. The traveller's page folds the cut into each category's price; this lays
   it out openly, and a pinned package price or a published-price floor lands in the
   margin. GST is shown apart: it is not the agency's to keep. It also says how
   much of the cost rests on live, contracted, estimated or hand-set rates, and when
   rates in USD/EUR were repriced at today's exchange rate. Below that is every
   charge behind each category. Tick to charge
   for it, **type the quantity or rate** to replace the engine's figure with the
   real one (the engine's number stays visible beside it, with a Reset), or
   **add a charge** the engine has no rate for. Typed amounts are the agency's own
   cost: contingency, margin and GST are applied on top, and the category totals
   the traveller sees re-price. Edits live in the stored `QuoteRequest`
   (`lineOverrides`, `customLines`, `excludedLineKeys`), so they survive saving a
   draft and reopening it. Once any line is hand-edited the published-package
   price floor is not applied, so it cannot silently undo the edit.
6. **Pricing & terms** — pin a fixed package price, add charges or discounts,
   offer **optional extras** (tick-boxes the traveller may add), take a deposit,
   set how long the quote stays open, and write a note to the traveller.
7. **Preview** — the quote page exactly as the traveller will see it.

The send dialog shows the total against the version already sent, the cost and
agency cut, the traveller-facing category breakdown, and what was hand-edited
(internal only). The side card shows the direct cost and the agency cut, and warns,
without blocking, if the total is below cost plus GST. The Worker also refuses a
send whose own lines, cost chain and total do not add up, which is what a stale or
half-loaded editor produces.

*Save draft* stores work in progress (the traveller sees nothing). *Send final
quote* creates a numbered revision, moves the request to `quoted` and emails the
traveller. Earlier revisions are kept. Sending again after the traveller accepted
(before any payment) clears their acceptance — the confirm dialog says so.
Internal notes are never shown to the traveller.

## Estimates, final prices, and learning from the agency

**What the traveller sees is an estimate.** The planner's price is labelled "Estimated total" and
"approx. per person", with a notice under it: flights and hotels move daily, and the final price is
confirmed by the agency after review. The button is "Send for final price review". Only the quote the
agency sends (`PublicQuote`) is a price the traveller can accept and pay.

**The agency can redesign anything.** Stops (section 3), order, nights, outings between days and each
leg's transport (section 2), every catalogue outing on or off (section 5), **its own outings** the
catalogue lacks, with a price per person and a day (section 5, "Your own outings"), every rate and
quantity, added charges, a pinned package price (sections 6-7). Every change re-prices with the engine;
any figure the admin types wins over the engine.

**Every sent quote teaches the planner** (`packages/core/atlas/engine/learning.ts`). On *Send final
quote* the Worker saves a lesson (`quote_learning`, one per request, replaced by a newer revision): the
rates the admin typed over, the lines switched off, the charges added, the final package price on the
part the agency controls, and how the trip was planned (order, night split, outings, transport). The
planner fetches lessons for the chosen stops (`GET /api/learning?places=…`, no names or emails) and:

| What | How it is used |
|---|---|
| A rate the agency typed over | Next quote through that place moves to it: 75% with one decision, about 90% with three, recent decisions weigh more (180-day half-life). Per-head lines learn the rupee figure; per-vehicle lines learn the ratio, so a larger party still gets a larger vehicle |
| A line switched off | Switched off when the agency removed it on most trips that had it |
| A charge added (ferry, permit, guide) | Added, scaled to the party, on trips containing all the stops it was added for |
| The final package price | A land factor (0.7-1.5) on the agency-controlled part of trips with mostly the same stops |
| Order, nights, outings, transport | Reused for the identical set of stops, nights scaled to the trip length, unless the traveller or admin set them |

**Never learned:** flights and hotels (live prices), live rates, and lines the admin left alone (learning
from those would only teach the engine its own number). Learning is measured against the engine's own
figure, so it never compounds. In the editor, a banner says what was learned and from how many quotes;
each affected line is tagged *learned* with *Use engine rate*; *Price without learning* switches it off
for one quote. **Admin → What we've learned** lists every lesson; *Forget* deletes one (use it for a
one-off deal).

Apply the migration before deploying: `npm run cf:d1:migrate` (adds `quote_learning`, migration 0009).

## Money

* The browser never decides a price. At acceptance the Worker recomputes the
  total from the stored revision and the extras ticked (`priceQuote` in
  `packages/core/quote-pricing.ts`), and it computes every payment amount itself.
* A **deposit** (optional, set per quote) is charged first; the balance is a
  second Razorpay order after the first payment settles.
* Contingency and agency margin are never shown: the traveller receives a
  `PublicQuote` (category breakdown, itinerary, extras), not the engine payload.

## Switching on Razorpay

Until the three secrets are set, everything works except the pay button:
accepting still records the acceptance and emails the agency, and the page tells
the traveller that payment details will follow.

1. **Razorpay Dashboard → Settings → API Keys** → generate a key. Use *Test mode*
   keys first.
2. **Settings → Payment Capture** → set to **automatic** (the Worker settles on
   capture and does not capture manually).
3. **Settings → Webhooks → Add**
   * URL: `https://retroholidays.in/api/webhooks/razorpay`
   * Secret: any long random string (this becomes `RAZORPAY_WEBHOOK_SECRET`)
   * Events: `payment.captured`, `order.paid`, `payment.failed`
4. Set the secrets on the API Worker (from `workers/api`):

   ```bash
   npx wrangler secret put RAZORPAY_KEY_ID
   npx wrangler secret put RAZORPAY_KEY_SECRET
   npx wrangler secret put RAZORPAY_WEBHOOK_SECRET
   ```

   (add `--env preview` for the preview Worker, with test keys).
5. Apply the migration: `npm run cf:d1:migrate`.

The webhook is what settles a payment if the traveller closes the tab after
paying; the browser callback and the webhook can both arrive, in any order,
and the request still settles exactly once.

### Going live

Switch the Dashboard to Live mode, generate live keys, re-create the webhook in
live mode (it has its own secret), and replace the three secrets. Razorpay needs
KYC completed for live payments. International cards, if you want them, are a
Dashboard setting and Razorpay may need to enable them for your account.

## Data

Migration `0006_quote_workflow.sql` adds contact and acceptance columns to
`quotation_request`, and the tables `quote_revision`, `request_event` and
`payment`. Statuses `approved` / `rejected` from before the workflow were
unreachable from the UI and are mapped to `closed`.

## Endpoints

Traveller (signed in, owner only — another account's id is a 404):

| Method | Path | |
| --- | --- | --- |
| POST | `/api/requests` | submit (contact, optional phone, note) |
| GET | `/api/requests`, `/api/requests/:id` | list / detail with timeline, quote, payments |
| POST | `/api/requests/:id/accept` | `{revisionId, optionIds, agreed}` |
| POST | `/api/requests/:id/changes` · `/decline` · `/cancel` | |
| POST | `/api/requests/:id/pay` | create/reuse a Razorpay order |
| POST | `/api/requests/:id/pay/verify` | verify Checkout's signature, settle |
| POST | `/api/webhooks/razorpay` | Razorpay → Worker, signature-verified |

Admin (404 to everyone else; see `admin.ts` for who counts as admin):

| Method | Path | |
| --- | --- | --- |
| GET | `/api/admin/requests`, `/api/admin/requests/:id` | inbox / full detail |
| POST | `/api/admin/requests/:id/review` · `/draft` · `/send` · `/note` · `/close` | |
