# Add-ons for single-stop trips: day trips and filling free days — Design Spec

**Date:** 2026-12-20
**Status:** Decisions accepted 2026-12-20 (Q2 and Q5 revised after measuring). Step 1 built.
**Bug it answers:** "When a single destination is chosen, the add-on tours / activities do not appear."

---

## 1. What is actually wrong

The UI does not hide add-ons on single-stop trips. The engine makes none.

`planDays` (`packages/core/atlas/engine/dayplan.ts`) offers as add-ons only the outings that **did not fit** into
the days. Most places have only 2–4 outings in their destination file, so on a single-stop trip every one of them
fits and the list is empty. The "Add an outing" tile (`QuotationView.tsx`, `fineTune`) only shows when that list
is non-empty, so it disappears. On a multi-stop trip each stop gets fewer days, outings are left over, and add-ons
appear. That is why it looks like a single-destination bug.

Measured across all 677 places, single-stop trip, couple, balanced pace:

| Nights | Trips with **no** add-ons | …of which also have **free days** | Free days in those trips |
| --- | --- | --- | --- |
| 3 | 461 (68%) | 149 | 149 |
| 4 | 540 (80%) | 374 | 523 |
| 5 | 566 (84%) | 479 | 1,002 |

**The add-on list being empty is the smaller problem.** At 4 nights and up, most of these trips have empty days
and nothing to fill them with. Today the traveller sees "Free day at leisure" and a warning saying "shorten the
stay or pick a more packed pace". The quote tells the customer to buy less.

### Where more add-ons could come from

| Source | Covers | Verdict |
| --- | --- | --- |
| Leftover outings at the stop (today) | Only when the stop is short of days | Keep. It is the reason this bug exists. |
| DMC tours (`content/dmc/tours`) | 48 of 677 places (9 of 271 in India) | Already counted as outings where they exist. Too thin to fix this. |
| **Day trips to nearby catalogue places**, using *their* outings | 426 places with a neighbour within a 2 h drive; 479 within 2 h 30 | **Proposed.** It is how an agent sells a long stay: Patna → Vaishali, Nalanda, Rajgir. |
| More outings written into each destination file | Everything, eventually | The right long-term fix, but it is data work across hundreds of files. Runs in parallel (§9). |
| "Add a stop" (`companionsFor`, already in the map picker) | Everywhere | Reuse it as the fallback when nothing above exists. |

### A risk found while measuring: drive times in hills

Drive time from straight-line distance (`driveMinutesFor`) is badly wrong in mountains. It puts Munnar →
Kodaikanal at 86 min and Leh → Hunder at 83 min; by road both are roughly 4–5 h. Day trips must not use it
unadjusted, or we will sell day trips that cannot be done. §4.2 deals with this, and it is the first thing to build.

---

## 2. Goals and non-goals

**Goals**
1. A single-stop trip with spare time always gets something to add, when the catalogue has something real nearby.
2. A free day shows the traveller how to fill it, in one tap, right where they see the empty day.
3. Every day trip offered can actually be done in a day: drive both ways plus sightseeing stays within the 10 h
   daily cap (`dayPlanning.maxSightseeingHoursPerDay`).
4. Price is shown before adding, car included, and the quote stays deterministic.

**Non-goals**
- Auto-adding paid outings without the traveller choosing them (see open question Q1).
- Crossing borders, or day trips by flight or ferry.
- Writing new outings for destinations. That is the data track in §9.

---

## 3. User stories

1. *Traveller, Patna 4 nights:* "My plan has a free day. Show me what I can do with it." → The free day card offers
   "Day trip to Vaishali · 1 h 20 m each way · +₹X pp". One tap puts it on that day.
2. *Traveller, all days already full:* "What else is there?" → The "Add an outing" sheet lists day trips. Picking
   one on a full day says "no room on day 3: add a night or pick another day", as add-ons already do today.
3. *Agent in admin:* "Why is Vaishali priced like that?" → The breakdown shows the outing fee and the day's car
   separately, both marked estimated until the agency gives rates.
4. *Traveller in Munnar:* is **not** offered Kodaikanal as a day trip.

---

## 4. Feature design

### 4.1 Which places count as a day trip from a stop ("host")

A neighbour **N** is offered from host **H** when all of these hold:

| Rule | Why |
| --- | --- |
| Same country, and the same island (or both on the mainland) | No borders, no ferries |
| N has a destination file with at least one outing | Something to do when you get there |
| N is not already a stop on this trip | They will see it anyway |
| H's own outings don't already name N (Patna's "EXTENSIONS" includes "Vaishali (extension)") | No duplicate offer |
| One-way drive ≤ **150 min** confirmed / **105 min** estimated (90 / 63 with children under 6 or a relaxed pace; 180 / 126 on a packed pace) | Under 5 h on the road there and back, with a margin where the time is only an estimate |
| 2 × drive + the outing's hours ≤ 10 h | The existing daily sightseeing cap |

At most **3 day trips per stop**, closest first. Ties go to places in our packages.

The outing used at N is the best one that fits the time left: N's highest-ranked outing whose hours are
≤ 10 − 2 × drive. If only a full-day outing exists and it doesn't fit, a shortened half-day visit is used, the same
way `planDays` already shortens visits. The card says "short visit".

### 4.2 Drive time a day trip can trust (build first)

*Revised after review (step 1 built: `packages/core/atlas/engine/daytrips.ts`, `content/day-trips.json`).*

Measuring showed the drive estimate is unsafe on its own. 968 of the 1,136 road times in `routes.json` are
straight-line estimates, not the agency's (`durationSource: "estimated"`). They run fast on plains roads and are hours
out in the hills: Leh → Hunder reads 149 min; it crosses Khardung La. So, in order of trust:

1. **The agency's word** (`content/day-trips.json → pairs`): a confirmed time, or `deny` to never offer the pair.
2. **A road time from the rate workbook** (`durationSource: "workbook"`). It exists for only 16 candidate pairs.
3. **Hill country with neither of the above: not offered.** The hill profile was tried and still passes
   Munnar → Kodaikanal (about 148 min estimated) and Leh → Hunder (about 129 min), so no estimate is trusted there.
   Hill country means a place, state or country listed in `content/day-trips.json`. The existing `hillStates` in
   `transport-patch.json` misses Kerala and Tamil Nadu hill stations, Darjeeling and Kashmir. The
   `HILL_STATION` tag in the destination files is unusable (Patna carries it).
4. **Otherwise the straight-line estimate, held to 70% of the limit** (`ESTIMATE_SAFETY`): 105 min at a
   balanced pace rather than 150.

These lists apply **to day trips only**. The global road model and `isHillPlace` are deliberately left alone,
because they set transfer and arrival times in every existing quote. Making those more accurate is a separate
change that needs its own review.

Coverage under these rules (measured): 376 places have at least one day trip (479 under the first draft); 60
hill-country places have none until the agency confirms times.

Acceptance: a fixed test table of real pairs: Patna–Vaishali ✓, Patna–Nalanda ✓, Rajgir–Nalanda ✓,
North Goa–Panaji ✓, Dubai–Sharjah ✓, Munnar–Kodaikanal ✗, Leh–Hunder ✗, Munnar–Cochin ✗ (about 4 h).

### 4.3 Price

`outing price at N` (the existing per-person activity rate, `priceLookup` for N rather than H)
\+ `car for the day` = `estimateCarTrip` for the round-trip road distance, one driving day, split per person.

- If the trip already has a day-rate car (`roadFirst`), charge only the extra distance, not a second car.
- Both lines are flagged `source: "estimated"` until the agency rates them, the same as other estimated rates. They
  then show in `npm run gaps` and the rate review workbook.
- On the card: one figure, "+₹X pp incl. car". Breakdown sheet: two lines, "Vaishali day trip: sightseeing" and
  "Vaishali day trip: car & driver".

### 4.4 Engine changes

- **IDs.** A day trip is a cluster with id `daytrip:{hostId}:{neighbourClusterId}`. It reuses the existing
  `pinnedClusterIds` and `clusterDays` request fields, so no request schema change is needed and saved quotes keep
  working.
- **`index.ts`** builds the day-trip candidates for each stay from `core` (coordinates, routes) and the neighbour
  bundles, and passes them to `planDays` as each stay's `notChosen` list. They are **never auto-planned**. They
  only go on a day when pinned, so they appear in `suggestions` exactly like leftovers. The UI already knows how
  to show these and pin them to a day.
- **`planDays`.** A pinned day trip may only go on a full day (not arrival, departure or transfer days). It takes
  the whole day (`2 × drive + outing ≤ cap`) and adds a note: "Day trip to Vaishali: about 1 h 20 m each way, back
  in Patna for the night." The hotel stays at the host.
- **New `Suggestion.kind`:** `"outing" | "day-trip"`, plus `dayTrip: { placeId, placeName, driveMinutes }`, so the
  UI can group and label them.
- **Free-day warning.** When day trips exist: "1 free day in Patna. Fill it with a day trip below, or shorten the
  stay."
- Still pure and deterministic: the same request and data give the same quote.

### 4.5 Loading neighbour data in the browser

`use-quotation.ts` already loads extra bundles after the first quote (`extraSlugs`). Day trips reuse that pattern:
work out candidate neighbours from `core` (cheap, no fetch), then load **at most 3 bundles per stop**. Median
bundle is 15 KB (90th percentile 48 KB), so a single-stop trip costs about 45–150 KB more, loaded after the first
quote is already on screen. The first quote shows without day trips and they appear a moment later. The tile must
not flicker: show it once the load finishes.

---

## 5. UI / UX

### 5.1 Fine-tune tile: "Add an outing"

- Shown when there are leftovers **or** day trips. Subtitle names what is inside:
  "2 day trips from Patna · 1 more outing".
- With nothing to add and free days in the plan, the tile is **not** hidden. It reads "Nothing more to add in Patna"
  with the subtitle "Add a nearby stop instead" and opens the existing "add a stop" suggestions (`companionsFor`).
- With nothing to add and no free days, it stays hidden, as today.

### 5.2 The "Add an outing" sheet, in groups

```
Add an outing
Pick a day for any of these and the plan makes room if it can
─────────────────────────────────────────────────────────────
MORE IN PATNA                                   (leftovers, as today)
┌───────────────────────────────────────────────────────────┐
│ [photo]  Ancient Patna                      +₹189 pp      │
│          4h · Kumhrar · Agam Kuan · Buddha Smriti Park     │
│          [Add to day… ▾]                                  │
└───────────────────────────────────────────────────────────┘

DAY TRIPS FROM PATNA                            (new)
┌───────────────────────────────────────────────────────────┐
│ [photo]  Vaishali                           +₹2,140 pp    │
│          Day trip · 1h 20m each way · car included        │
│          Ashokan Pillar · Buddha Relic Stupa · Museum…     │
│          [Day 3 · free ▾]  ← free days listed first       │
│          ✓ Fills your free day 3                          │
└───────────────────────────────────────────────────────────┘
```

- Day picker: only full days at that stop. Free days first, marked "· free". Arrival and departure days are not
  listed.
- The badge "Fills your free day N" shows only when a free day exists. It is the main reason to tap.
- After adding: the card shows "On day 3 · Remove" in place of the picker. The price bar updates, as it does today.

### 5.3 Day by day

- **Free day card** (today it is red: "Free day"): add a secondary button "Fill with a day trip". It opens the
  sheet scrolled to the day-trip group with that day already chosen. If the stop has no day trips, the button
  reads "Add a nearby stop".
- **Day strip tile** (`daysPreview`): a placed day trip shows the status "Day trip · Vaishali".
- **Open plan, day row:** a day trip shows like any outing, titled "Day trip to Vaishali", with its note (drive
  each way, back for the night) and the full list of sights. It can be switched off like other outings.

### 5.4 Map

The journey map draws a placed day trip as a thin dashed line out and back from the host, with N's pin shown
smaller than a stop's pin. That makes clear it is not an overnight stop.

### 5.5 Copy rules

- Always "day trip", never "excursion" or "extension". Always state the drive time each way. Always say
  "back in {host} for the night".
- Prices are per person and say "car included".

### 5.6 Accessibility

- Groups are headings (`h4`). The badge is text, not colour only.
- The "Fill with a day trip" button names its day: `aria-label="Fill day 3 with a day trip"`.

---

## 6. Edge cases

| Case | Behaviour |
| --- | --- |
| A trip with no free days | Day trips still listed. Adding one to a full day gives the existing "no room yet" message. |
| A neighbour that is a later stop on the trip | Not offered. |
| The same neighbour near two stops | Offered once, from the stop with the shorter drive. |
| Island stops (Andaman, Bali) | Same-island neighbours only. |
| Packed pace | Max drive 180 min, so more offers. |
| Children under 6 or a relaxed pace | Max drive 90 min. |
| Night arrival on day 1, departure on the last day | Neither day is offered. |
| Neighbour's only outing is out of season | Not offered (existing `inSeason` check). |
| Request saved before this release | Loads unchanged. Day-trip IDs are just unused. |

---

## 7. Testing

- **Unit, drive times (§4.2):** the fixed pair table, as acceptance.
- **Unit, eligibility (§4.1):** same-country, island, duplicate-of-own-outing, already-a-stop, and cap cases.
- **Unit, planDays:** a pinned day trip lands on a full day, never on arrival or departure. It takes the whole day.
  The note names the drive. The hotel stays at the host.
- **Unit, pricing:** outing plus car; only the extra distance with `roadFirst`; both lines estimated.
- **Coverage script** (like `npm run rule-coverage`): re-run the table in §1. Target: free days on single-stop
  trips with nothing to add fall from 374 to under 120 at 4 nights.
- **Component:** sheet groups, the free-day button opening the sheet with the day chosen, and the tile empty state.
- **E2E (Playwright):** Patna 4 nights → fill the free day with Vaishali → the price rises and day 3 reads "Day trip
  · Vaishali".

---

## 8. Build order

| Step | What | Size |
| --- | --- | --- |
| 1 | Trustworthy drive times: `content/day-trips.json` (hill lists + pair overrides), pair table tests: **done** | S |
| 2 | Day-trip candidates and pricing in the engine; `planDays` placement; `PlannedActivity.dayTrip`: **done** | M |
| 3 | Load neighbour bundles in the browser (reuse `extraSlugs`) and on the phone: **done** | S |
| 4 | UI: tile, grouped sheet, free-day button, day-strip status: **done** | M |
| 5 | Map dashed line; free-day warning wording: **done** | S |
| 6 | Coverage script (`npm run daytrip-coverage`) and E2E (`tests/e2e/day-trips.spec.ts`): **done** | S |

Steps 1–3 can ship behind the existing behaviour: with no UI change, day trips simply appear in the current
add-on sheet. That is a usable first release on its own.

---

### Measured after step 2

Single-stop trips, couple, balanced pace, every neighbour's file loaded:

| Nights | No add-ons at all: before → after | Free days and nothing to add: before → after |
| --- | --- | --- |
| 3 | 461 → 252 | 149 → 60 |
| 4 | 540 → 308 | 374 → **194** |
| 5 | 566 → 324 | 479 → 268 |

255 places now offer at least one day trip. The 4-night target in §7 (under 120) is **missed**. The stricter drive
rules from the review (no hill country on estimates, 105 min cap) and the rule against duplicating a stop's own
outings account for the gap. The fastest way to close it is the agency confirming hill-country drive times in
`content/day-trips.json` (60 places) and the data track below. Published package prices are unchanged
(`npm run calibrate` output identical), since a day trip is only ever planned when pinned.

Bihar, the reported case: Patna, Rajgir and Vaishali offer no day trips because their own files already
send the traveller to each other (Patna's "Nalanda and Rajgir", "Extensions"; Rajgir's "Nalanda day trip").
Patna's "Extensions" outing puts Kesariya, Bodh Gaya and Vaishali in one 8-hour day, which can't be done. That
outing should be split in the destination file.

### Step 3 notes

- Website (`lib/atlas/use-quotation.ts`): the neighbours' files are fetched after the first quote, which never
  waits for them; the trip re-prices when they arrive. `dayTripsReady` tells the UI when the list is complete, so
  step 4 can avoid saying "nothing more to add" too early. Checked in a real browser: a 5-night Panaji trip fetches
  North Goa and South Goa, offers both, and a day trip pinned to a free day fills it.
- Phone (`mobile/src/features/planner/useQuote.ts`): neighbours are read from the on-device catalogue with the
  stops. **Caveat:** `content/day-trips.json` is compiled into the app; it is not synced with the catalogue the way
  `quote-policy.json` is. The agency's drive-time corrections reach phones only with an app release. Fix: add it to
  the runtime-synced files (`runtime-policy.ts`).

### Step 4 notes

Built as in §5.1–5.3 and checked in a browser (desktop and iPhone 13), with two simplifications:

- The "Fills your free day N" badge became the card's main button, **Fill free day N**, so there is one thing to
  tap instead of a badge plus a picker. With no free day, the card shows only the day picker.
- The engine now says what each day is (`PlannedDay.dayKind`), so the day pickers list only whole days. Before,
  they offered arrival and departure days, which the engine then refused.

A day trip's photo is the photo of the outing it is built on (Fort Aguada for North Goa), or else the place's
own. The map line (§5.4) is step 5.

### Step 5 notes

- The map draws each added day trip as a dashed loop out from its stop and back, with a small pin and "Day trip ·
  North Goa"; the screen-reader label and the reduced-motion caption name it too. It is not part of the animated
  route, which is unchanged.
- **Not to scale.** At true scale 454 of 567 day-trip pins (80%) would sit under their stop's own pin (North Goa is
  15 km from Panaji; the map never zooms in closer than a few hundred km). Each pin keeps its real direction but is
  pushed out to a readable distance, and turned aside if another day trip from the same stop points the same way.
  It can land slightly off the coast (North Goa does). The drive time on the card is the real measure.
- The free-day warning counts properly ("1 free day", "3 free days") and says "fill it" or "fill them".

### Step 6 notes

- `npm run daytrip-coverage` prints the before/after table above (it reproduces it exactly), the places still
  left with free days and nothing to add at 4 nights (194), most-sold first, and the hill-country pairs that are
  never offered until the agency confirms the drive (269), most-sold first, with the ids to put in
  `content/day-trips.json`. Its map estimates are not drive times: the list includes Pahalgam - Panjtarni at "46
  min", which is the Amarnath trek, not a road.
- `tests/e2e/day-trips.spec.ts`: Panaji for six nights, fill a free day from the plan in one tap, then the day strip,
  the price and the map follow; and Mysuru, free days with nothing near, says so and goes back to the map. The spec
  named Patna; Patna offers no day trips (its own outings already cover the neighbours), so Panaji stands in.
  Checked that it fails when it should.

### After the build: research, Patna, phones

- **Phones** now take `content/day-trips.json` with the catalogue sync (`runtime-policy.ts`,
  `build-catalogue-manifest.ts`), so the agency's corrections no longer wait for an app release.
- **Patna:** the "Extensions" outing (Kesariya, Bodh Gaya and Vaishali in one day) is gone. Vaishali (about 2h each
  way) and Bodh Gaya (about 3h, packed pace only) are day trips, and a researched "Old Patna and the Ganga" outing
  (supplement) covers the city sights no outing had. This exposed a bug: the closest neighbours were capped before
  dropping those the stop's own outings visit, so Patna's Nalanda and Rajgir crowded out Bodh Gaya. Six candidates
  are now looked at, three offered.
- **Researched drive times:** 181 of 269 hill pairs now have a sourced time (164) or "no road" (17) in
  `content/day-trips.json`, every one marked "web research 2026-12, agency to confirm". The top of each sourced range
  was used; route planners (Rome2Rio) ran 30-60% fast in the hills. 88 pairs found no source and stay unset (never
  offered).
- **Researched outings:** 158 outings for 77 of the 115 sold places with free days, as supplement files in
  `content/destinations-research/_supplements/` (the agency's own files are untouched; deleting a supplement undoes
  it). Six outings that were really a trip to another catalogue destination were dropped: day trips handle those.
  38 places came back empty, most because there is genuinely nothing more within an hour. One batch had no web
  search and rests on Wikipedia and district sites; its notes say so.
- **Effect** (single-stop, 4 nights, free days and nothing to add): 374 at the start, 194 after day trips, 179 with
  the drive times, **128** with the outings. Package prices barely moved: `npm run calibrate` median unchanged at
  -14.7%; Ireland, Trans Siberian and South Korea moved 1-3 points closer to their published price.

**Found, not fixed: outing durations.** 710 of 3,149 outings are read as the 4-hour default because
`durationToHours` (`scripts/etl/parse-destinations.ts`) does not understand "Full-day" (hyphen) or days ("1 day",
"1-2 days"). A fix was written and measured, then held back: free days barely moved (179 to 178) and package prices
moved further from the published ones (median -14.7% to -16.6%), because full-day outings then take a whole day and
fewer are billed. It needs a pricing decision (re-calibrate, or not) before it ships.

## 9. Separate data track (not code)

About 200 places will still have nothing nearby (Jaipur, Bangkok, Bali have no catalogue neighbour within a day's
drive). Only more outings fix those. That means more `GEOGRAPHICAL CLUSTERS` in their destination files, or DMC
tours in `content/dmc/tours`. The coverage script in §7 can list the places with free days and no add-ons, ranked
by how often they are sold, so the agency writes the most valuable ones first.

---

## 10. Open questions for the product owner

| # | Question | Decision |
| --- | --- | --- |
| Q1 | Should free days be **filled automatically** with the top day trip, or only offered? | **Decided:** offer only. Adding money to a quote without asking erodes trust. The one-tap button does most of the work. |
| Q2 | Longest one-way drive for a day trip? | **Decided, revised:** 150 min on a confirmed time (90 relaxed or small children, 180 packed); 70% of that on an estimate (105 / 63 / 126). Hill country only on a confirmed time. |
| Q3 | Show the car inside the day-trip price, or as a separate line on the card? | **Decided:** inside ("car included") on the card; split in the breakdown. |
| Q4 | Offer day trips on multi-stop trips too? | **Decided:** yes, under the same rules; they only appear when a stop has full days. |
| Q5 | Who maintains `content/day-trips.json`? | **Decided, revised:** the agency. No longer optional: hill-country day trips (60 places) only appear once the agency confirms their drive times there. |
