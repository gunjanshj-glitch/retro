# PRD: Retro Holidays quotation and pricing engine (DMC model)

Status: implemented in this release (engine, data, planner UI). Owner: product. Last updated 29 Nov 2026.

## 1. Problem

The planner produced quotations that agents and customers did not trust ("a school project"). A review of the engine and of real quotes found the causes in this order of impact:

| # | Defect | Evidence (Thailand 10N package, couple, 3★, land only) |
|---|---|---|
| 1 | A private sightseeing car was billed **every active day**, on top of tours that already include hotel pickup | ₹39,920 for the car, 32.5% of the quote, more than the hotels |
| 2 | Transfer rates came from a placeholder workbook ("Replace with contracted rate") and were then **inflated by calibration factors** fitted to brochure totals | Dubai airport sedan ₹9,876 × 1.5 = ₹14,814 (DMC rate ≈ ₹3,000); SE Asia transfers × 1.378 while hotels × 0.689 |
| 3 | "Sightseeing" was **geographic areas from the destination files**, fuzzy-matched to rate codes, not bookable tours | "Chaweng & Central Entertainment ₹509"; malls and business districts as days; "Nana Plaza night zone · Soi Cowboy" in a romantic couple's day 2 |
| 4 | Routing defects | Phuket → Singapore "bus, 4 hours, ₹5,750"; Pattaya → Samui by train to BKK then flight then shared van |
| 5 | Trip length from slow-travel guide figures | 15 nights recommended for Bangkok + Phuket + Singapore (DMCs sell 7-8) |
| 6 | Attractions modelled as destinations | Universal Studios, Gardens by the Bay, Batu Caves, Ross Island each got a hotel night |
| 7 | Options screen: ~18 flat decisions, no notion of a package level | See §6 |

## 2. Goal and non-goals

**Goal.** Every quote reads and prices like one from an experienced Indian DMC or travel agent: named tours, net rates, realistic nights and routing, a clear inclusions/exclusions summary, at DMC (B2B net + agency margin) levels, not retail.

**Non-goals (this release).** Live inventory booking; named-hotel selection; fixed-departure group tours (Russia's Moscow-St Petersburg packages from the rate sheet are not yet sold as products); the mobile app (it embeds the engine and needs a new build).

**Success measures.**
- No land line (transfers + sightseeing transport) above 10% of a land quote for a standard couple trip. *Now: 3-5% on Thailand.*
- Every planned outing at a catalogued stop is a named, bookable product. *Now: 100% at the 50 catalogued stops (295 tours).*
- At the cheapest configuration, no published package is quoted above +25% of its "from" price without a known structural reason. *Now: 3, each explained in §8.*
- A traveller can get a full quote by answering 4 questions. *Now: who, when, package level, destinations/flights.*

## 3. Users

| User | Needs |
|---|---|
| Traveller (B2C, mostly Kolkata, Indian passport) | A believable price fast; understands "what's included"; can upgrade |
| Agency sales staff | Defensible numbers; can override any line; can see what is an estimate |
| Agency owner | Margins that hold; floors that protect published packages |

## 4. Pricing model (the DMC engine)

```
quote = Σ hotel (net room-night × season)            not calibrated when from content/dmc/hotels.json
      + airport transfers  SIC per seat | PVT per vehicle (sedan / van / minibus / coach by party size)
      + tours              SIC seat price | PVT price for 4 × (1.2 for 2-3 pax, 1.8 for 1) | per-vehicle rate ÷ pax
      + sightseeing transport  only for outings no tour price covers (ticket-only entries, stops without a catalogue):
                               PVT half day (≤5 h) 2× / full day 3.5× airport sedan; SIC: city day transport per person
      + intercity          agency transfer (shared or private) where listed; otherwise the route table
      + daily car          India, Sri Lanka, Nepal, Bhutan: one chauffeured vehicle per day covers all road movement
      + meals, visa, permits/levies, insurance, city tax, flights (live where available)
      + margin by category (hotel 10%, transport 20%; agency policy) + GST 5% (not on airfare, which is billed at the fare on sale)
floor: a quote covering a published package is never below its "from" price, scaled by nights
```

### 4.1 Service basis
`transferBasis`: `auto` (default) | `SIC` | `PVT`. Auto follows DMC practice: shared for 3-4★ couples and small families; private at 5★/Luxury, on honeymoon and luxury trips, and for 5+ travellers (one van costs less than five seats).

### 4.2 Tours and the day plan
- A stop with a catalogue is planned from its tours (rank 1 = the must-do), nudged by trip style tags (family, romantic, culture, adventure).
- One daytime tour a day (two on a packed pace), never next to a full-day trip; at most one evening show/cruise a day and about one per three nights at a stop; nothing on the departure day; on a transfer day a show only if nothing else is planned.
- Variants are booked once per trip: Phi Phi by speedboat or big boat, or from Krabi or Phuket; the best-ranked stop keeps it.
- Add-on-only items (helicopters, MiG flight, Cappadocia balloon, scuba) are never auto-planned; they appear under "you could also add".
- Stops without a catalogue keep the destination-file areas, minus red-light zones (unless the traveller states a nightlife interest), with shopping-only areas demoted and internal codes ("… CORE") cleaned for display.

### 4.3 Nights
`content/dmc/nights.json` gives [min, typical, max] per stop for 114 stops. The recommendation is the sum of typical nights × the traveller-profile factor; the allocator splits within the ranges. Minimums are capped at 2 so they never squeeze out a chosen stop.

### 4.4 Attraction-places
16 catalogue places that are one attraction beside a hub (Universal Studios, Gardens by the Bay, Night Safari, Marina Bay Sands, River Safari → Singapore; Batu Caves → Kuala Lumpur; Vallée de Mai, Anse Lazio → Praslin; Ile aux Cerfs, Chamarel, South islands → Mauritius; Ross Island, Baratang → Port Blair; Byzantium → Istanbul; Kok Tobe → Almaty; Mekong Delta → Ho Chi Minh City) become their hub plus a pinned tour. They add no nights.

### 4.5 Routing rules added
- Country-level ground options are re-timed from real distance (no "4-hour" 1,500 km bus).
- Island trips end at the port city (Port Blair > Havelock > Neil > Port Blair).
- The leg card shows exactly what the bill charges; a traveller's pinned mode is honoured.

### 4.6 Calibration policy
Airport-transfer, local-transport and intercity factors were removed from every scope except India. DMC lines (hotels from the DMC table, tours, transfers) are never calibrated. The calibration loop remains for the old card's hotels and activity prices only. **Do not run `calibrate --write` to close the gap to brochure prices**: that is how transfers got inflated.

## 5. Data

| File | Content | Source |
|---|---|---|
| `input_files/DMC_Rate_Sheet.xlsx` → `content/dmc/tours/ratesheet.json` | 166 tours: Bangkok, Pattaya, Phuket, Krabi, Koh Samui, Dubai, Kuala Lumpur, Langkawi, Singapore, Seychelles (Mahé, Praslin, La Digue), Moscow, St Petersburg | Agency sheet, `npm run import-dmc` |
| `content/dmc/tours/research.json` | 129 tours at 40 stops: Abu Dhabi, Bali, Penang, Cameron Highlands, Vietnam (7 stops), Sri Lanka (7), Maldives, Mauritius, Moscow/St Petersburg city tours, Istanbul, Cappadocia, Hong Kong, Macau, Andaman (4), Lakshadweep (5), Bankura | Researched B2B net (Nov 2026), `scripts/dmc/research_catalogue.py` |
| `content/dmc/transfers.json` | Airport SIC/PVT for all 53 countries + city overrides; disposal factors; 9 agency intercity transfers; 16 attraction-places | `scripts/dmc/transfer_tables.py` |
| `content/dmc/hotels.json` | Net room-night by category for 21 countries/cities | Research; Mauritius derived from the sheet's packages |
| `content/dmc/nights.json` | Standard nights for 114 stops | Agent practice |
| `content/quote-policy.json` | Daily car for Sri Lanka/Nepal/Bhutan; island day-rate factors (Andaman 0.62, Lakshadweep 0.35); Bhutan SDF ₹1,200 pppn | Research |

**Reading the rate sheet.** The two price columns are not consistent across sheets (Thailand's 2-3 pax column is usually the cheaper SIC price; Dubai's 2-pax column is the dearer one), so the lower figure is the shared price and the higher the private price for four. Kuala Lumpur rows marked "Transfer (RM …)" are per vehicle. Koh Samui lists Ang Thong twice (USD 65 and 38); the dearer is taken as the speedboat trip. Russia `_P_` rows are packages and are not imported as tours. **Please confirm these readings.**

Every DMC line carries `source`: `workbook` for the agency sheet, `estimated` for researched rates, so the admin can see which figures still need a supplier rate.

## 6. UX

### 6.1 Options screen: four decisions, everything else defaulted
1. **Who and how many** (traveller type; adults; children with ages for families)
2. **When** (date; nights slider with the DMC recommendation)
3. **Package level**: Value (3★, shared, breakfast) · **Comfort** (4★ centre, recommended basis, breakfast; default) · Premium (5★, private) · Luxury (Luxury 5★, private, half board)
4. **Destinations and flights** (land only by default, as the published prices are; one tick adds flights from the chosen city)

"Customise your package" (collapsed, with a one-line summary of the current defaults) holds hotel category and location, tours and transfers basis, meals, trip style, pace, rooms, transport preference, diet, carrier, cabin, passport, visa and insurance. Changing any of them shows the level as "Customised".

### 6.2 Quotation page
New "Your package at a glance" block directly under the price: hotels with nights and "or similar" category; **Included**; **Not included**; price basis ("per person on twin sharing, including GST; rates held 7 days, subject to availability; peak-date surcharges may apply"). Day plans show tour titles with their highlights; leg cards show the agency transfer that is billed.

### 6.3 Next UX steps (not built)
- Show the four package levels with a live "from ₹X pp" each (four engine runs; about 50 ms each in the browser).
- Hide the route board and per-leg mode chooser behind "Advanced" for travellers; keep them for staff.
- A printable/PDF quotation with the agency letterhead and named hotels.

## 7. Acceptance criteria (automated, `tests/unit/dmc.test.ts`)
Tours, not areas; each excursion once; one daytime tour a day and no tour on departure day; add-ons never auto-planned; tours billed at net, uncalibrated; no sightseeing car on tour days; SIC per seat and PVT per vehicle; Thailand land transport under 8% of direct cost; agency Bangkok-Pattaya transfer used; basis rules; Universal Studios folds into Singapore; attraction-places add no nights; Bangkok + Phuket + Singapore recommends 7-9 nights; Samarkand in Uzbekistan; red-light zones filtered; readable area names; no 4-hour Phuket-Singapore bus; Bhutan SDF billed; leg card equals the bill.

## 8. Calibration after this release (cheapest configuration, land only)

0 packages TOO HIGH (was 1), 3 HIGH, 7 OK, 67 under. Median about −17%. Where we are high, the cause is structural, not a rate:
- **Bhutan +49%**: published ₹35,000 is very likely a group price; now includes the mandatory SDF (₹8,400 pp for 7 nights).
- **Sri Lanka +36%**: the package lists 9 stops in 7 nights; the engine must give each a night.
- **Kailash +38%**: Tibet guide/operator charge is the agency's group-of-15 figure applied to a couple.

**Far under, to verify first (Question D in MISSING_INFORMATION.md):** Russia (−43 to −50%), UAE (−42%), Hong Kong & Macau (−43%), Vietnam (−41%), United Kingdom (−37%), Indonesia (−35%), Lakshadweep (−46%, ship and permits missing). Either the researched net rates are low or the brochure includes items the engine does not model.

## 9. Risks
| Risk | Mitigation |
|---|---|
| Researched rates drift from supplier rates | Each is tagged `estimated`; the admin can override any line; the rate sheet re-imports in one command |
| Custom quotes undercut published packages | Package floor stays on for any quote covering ≥80% of a package |
| SIC tours have minimum numbers or fixed days | `operates` carried from the sheet; shown to staff; enforce in a later release |
| Mobile app shows old prices | Needs a new EAS build (see MISSING_INFORMATION C) |

## 10. Estimates, admin redesign and learning (added 29 Nov 2026)

- **The planner price is an estimate**, labelled as such everywhere the traveller sees it; the agency's sent quote is the price.
- **The admin can redesign the whole trip**: stops, order, nights, legs, every outing on or off, its own outings the catalogue lacks, every rate and quantity, added charges, a pinned price. The engine re-optimises after each change; the admin's figures always win.
- **Learning from the agency** (`learning.ts`, table `quote_learning`, `GET /api/learning`): each sent quote saves the rates typed over, lines removed, charges added, final price on the controllable part and the trip plan; the next quote for the same or an overlapping trip moves towards them. Flights, hotels and live rates are never learned; only explicit agency decisions are; learning never compounds; every learned line can be ignored, and lessons can be deleted. Details in [quote-workflow.md](./quote-workflow.md).
- **Risk:** with few quotes, one unusual deal can steer the next. Mitigations: 75% weight for a single decision, recency half-life of 180 days, land factor capped at 0.7-1.5, the admin sees and can undo every learned change, and *Forget* removes a lesson.

## 10a. Planner experience (added 29 Nov 2026)

- **Step 1, destinations.** As soon as places are picked, the usual trip length for them is shown.
- **Step 2, four questions.** Who's going, when and how long, how you like to travel, flights. The engine runs on the rate card as the traveller decides (no live search per slider move):
  - The nights slider is painted green (a normal length), amber (longer than most trips here) and red (days with nothing planned). The red zone starts where the stops run out of outings at the chosen pace, worked out by planning the trip at its longest.
  - Any free day turns the slider and the bottom bar red, names the stop, and offers "Shorten to N nights" and "Plan fuller days".
  - The date shows whether it is a good month (from the destination files' month scores) and the best months.
  - "Best for" chips come from the stops' style scores.
  - A sticky bar shows nights, stops, outings planned, free days and a rough per-person figure.
- **Step 3, the quotation.**
  - On a laptop, the controls (basics, route, nights per stop, legs, extras) are on the left. The trip is on the right, held in view: live total, journey map, day by day, breakdown on demand, send.
  - On a phone the same parts stack, with the price fixed to the bottom of the screen.
  - The journey map animates the route in order: the flight from home, then each leg by its own mode (plane, car, train, coach, boat). It re-draws whenever the route or a leg changes, and is a still map under reduced motion.
  - The total counts to its new value and flashes the change (+₹ / −₹).
  - Stops with free days are outlined in red, in the nights controls and on the day cards.
- **Photos.** Each outing and stop has a Wikimedia photo.
  - Matching: CirrusSearch `nearcoord:` restricts the search to articles within 45 km of our pin, and only freely licensed lead images are used.
  - Storage: we store the URL with the photographer and licence (`content/activity-photos.json`, split per stop into `public/atlas/photos/` by `npm run build-trip-photos`, part of the build) rather than about 60 MB of files.
  - Display: shown as a thumbnail with a larger hover/tap card that carries the credit. Stops get a banner on their first day.
  - Refresh with `npm run fetch-activity-photos`.
  - Trade-off: visitors' browsers fetch from Wikimedia. If that is unacceptable, the same manifest can drive a download-and-self-host step.

## 11. Open items
Missing destinations from the agency's list (Goa North/South file, Meghalaya villages, Mt Abu, Pune, Nagpur/Pench/Bhopal/Indore, Sikkim villages and Gyalshing, Sumoor/Hunder, Bomdila, Kullu, Binsar) are to be supplied by the agency; the DMC layer prices them from country rates until then. Hotel rates for Europe, Japan and Korea still come from the old card plus calibration.
