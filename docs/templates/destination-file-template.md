# DESTINATION KNOWLEDGE FILE

<!--
HOW TO USE THIS TEMPLATE

1. Copy this file to  input_files/Destination Files markdown/<Region>/<Country or State>/<Place name>.md
   The FILE NAME is how the build finds the place. Use the name exactly as it appears in
   docs/missing-destination-data.md (for example "Ajmer & Pushkar.md", "Nizwa & Misfah Village.md").
   The folder is only for your own filing; the build searches all of them.
2. Replace every <...> placeholder. Delete these HTML comments when you are done (they are ignored anyway).
3. Rebuild and check:
       npm run build-atlas
       npm run destination-gaps      # the place should drop off the "empty" list
   A file whose name matches no place is listed as an orphan in the build output.

PARSING RULES (what the build actually reads)
- Section headings are a single "#" followed by the number:  "# 6. IDEAL TRIP LENGTH". The number is what
  matters; the title can vary. Subsections use "##".
- A field is "key:" on its own line with the value on the next line, or "key: value" on one line.
- Lists are "* item" bullets. Tables are ordinary markdown tables.
- Sections marked REQUIRED drive the quotation. Sections marked OPTIONAL become agent guidance shown
  to admins and used for advisories; leaving them out does not break anything.

WHAT EACH SECTION DOES IN THE APP
- 27 Geographical clusters  -> the outings on each day. Without them every day is a red "free day".
- 6  Ideal trip length      -> the nights the planner suggests, and where the slider turns amber.
- 8  Monthly score          -> the "Great time to go / Off season" hint and the 12-month chart.
- 2  Suitability            -> the "Best for" chips (Honeymoons, Families, Couples, Adventure, Culture).
- 14 Important areas        -> which hotel zone (central / outskirts) is suggested.
- 16 First-time priority    -> which attractions are planned first.
- 17 Activities by purpose  -> the style-specific suggestions (honeymoon dinner, family park...).
- 12 and 33                 -> arrival advice and decision rules the engine reasons with.

PRICES ARE SEPARATE
This file says WHAT to do. What it COSTS comes from either
  (a) a sheet for the place in input_files/DMC_Rate_Sheet.xlsx (your supplier's net rates; preferred), or
  (b) tours in content/dmc/tours/research.json (see the example at the end of this file).
With neither, each outing is charged its price_per_person_inr from section 27, or failing that the country's
typical ticket price, and marked "estimated".
Check a file before building:  npx tsx scripts/etl/check-destination-file.ts "<path to file>.md"
-->

# <PLACE NAME>, <COUNTRY>

destination_id: <PLACE>_<IATA OR SHORT CODE>
destination_name: <Place name>
country: <Country>
continent: <Asia / Europe / Africa / Oceania / ...>
region: <South Asia / South East Asia / Middle East / ...>

destination_type:
* <HERITAGE_DESTINATION>
* <BEACH_DESTINATION>
* <WILDLIFE_DESTINATION>

currency: <Indian Rupee (INR)>

timezone: <Indian Standard Time (IST)>

---

# 1. DESTINATION SUMMARY

<!-- REQUIRED. Two or three paragraphs each. The summary is what the traveller reads about the stop. -->

short_description:

<What the place is and why people go, in plain words.>

travel_agent_summary:

<Who it suits, what a first-timer must not miss, and how to pace it for families, couples and seniors.>

---

# 2. DESTINATION SUITABILITY

<!-- REQUIRED. Scores 0-100. Keep the category names exactly as written: the app reads them by name.
     The top three of Honeymoon, Family, Romantic, Adventure and Culture become the "Best for" chips. -->

| Category | Score | Notes |
| --- | ---: | --- |
| Family | <0-100> | <why> |
| Family with young children | <0-100> | <why> |
| Honeymoon | <0-100> | <why> |
| Romantic | <0-100> | <why> |
| Luxury | <0-100> | <why> |
| Budget | <0-100> | <why> |
| Adventure | <0-100> | <why> |
| Culture | <0-100> | <why> |
| History | <0-100> | <why> |
| Food | <0-100> | <why> |
| Shopping | <0-100> | <why> |
| Nightlife | <0-100> | <why> |
| Relaxation | <0-100> | <why> |
| Nature | <0-100> | <why> |
| Photography | <0-100> | <why> |
| Solo travel | <0-100> | <why> |
| Senior travelers | <0-100> | <why> |
| First-time travelers | <0-100> | <why> |
| Repeat travelers | <0-100> | <why> |
| Accessibility | <0-100> | <why> |

---

# 3. BEST FOR

* <LAKE_PALACES_AND_HERITAGE_HOTELS>
* <SUNSET_BOAT_RIDES>

---

# 4. NOT IDEAL FOR

* <BEACH_HOLIDAYS>
* <NIGHTLIFE_FOCUSED_TRAVEL>

---

# 5. BEST TRIP PURPOSES

primary_purposes:

* <HERITAGE_CITY_BREAK>
* <HONEYMOON>

secondary_purposes:

* <FOOD_AND_MARKETS>

---

# 6. IDEAL TRIP LENGTH

<!-- REQUIRED. Whole numbers or a range like 3–4. The planner suggests ideal_nights and turns the slider
     amber beyond the maximum. Be honest: if two nights cover it, say 2, or travellers get empty days. -->

minimum_nights:

<1>

ideal_nights:

<2–3>

maximum_recommended_nights_for_first_visit:

<4>

---

# 7. SEASONALITY

<!-- OPTIONAL. Free text per season (## Spring, ## Summer, ## Autumn, ## Winter). -->

---

# 8. MONTHLY DESTINATION SCORE

<!-- REQUIRED. All twelve months, full English names. Scores 0-100, higher is better for the traveller:
     a high Crowd score means FEW crowds, a high Price score means GOOD VALUE. Overall is your judgement
     (usually close to the average). -->

| Month | Weather | Crowd | Price | Overall | Recommendation |
| --- | ---: | ---: | ---: | ---: | --- |
| January | <0-100> | <0-100> | <0-100> | <0-100> | <one line> |
| February | | | | | |
| March | | | | | |
| April | | | | | |
| May | | | | | |
| June | | | | | |
| July | | | | | |
| August | | | | | |
| September | | | | | |
| October | | | | | |
| November | | | | | |
| December | | | | | |

---

# 9. BUDGET POSITIONING

Overall cost level:

<LOW / MEDIUM / HIGH, or a range such as LOW → MEDIUM_HIGH>

---

# 11. ARRIVAL INFORMATION

<!-- REQUIRED. Include the IATA code in brackets; the airport transfer is planned from it. -->

Primary airport:

<Airport name> (IATA: <XXX>)

---

# 12. ARRIVAL TRANSFER LOGIC

<!-- OPTIONAL but used by the engine. One subsection per audience. -->

## Family

<How a family should get from the airport or station to the hotel.>

## Honeymoon

<...>

## Senior

<...>

---

# 13. GETTING AROUND

Primary modes:

* <PRIVATE_CARS>
* <AUTO_RICKSHAWS>
* <WALKING>

---

# 14. IMPORTANT AREAS

<!-- REQUIRED for hotel zone choice. One "##" per area people stay in. -->

## <OLD CITY / LAKE PICHOLA>

best_for:

* <FIRST_TIME_VISITORS>

price_level:

<MEDIUM → HIGH>

transport_convenience:

<0-100>

advantages:

* <Walk to the main sights>

disadvantages:

* <Narrow lanes, limited parking>

recommended_for:

* <Couples>

---

# 15. MAJOR ATTRACTIONS

<!-- OPTIONAL. One code per line, PLACE_A_NAME. If your rate sheet uses the same codes, outings and prices
     join exactly; otherwise they join by name. -->

<PLACE>_A_<CITY_PALACE>

<PLACE>_A_<LAKE_PICHOLA_BOAT_RIDE>

---

# 16. FIRST-TIME VISITOR PRIORITY

<!-- REQUIRED. What gets planned first. Use these three band headings. -->

Priority 90–100:

* <CITY_PALACE>
* <LAKE_PICHOLA_SUNSET_BOAT>

Priority 75–89:

* <JAGDISH_TEMPLE>

Optional based on interests:

* <COOKING_CLASS>

---

# 17. ACTIVITIES BY PURPOSE

<!-- REQUIRED. Use these subsection names: Family, Honeymoon, Romantic, Luxury, Budget, Culture,
     Adventure, Pilgrimage. Any you leave out are simply not offered for that style. -->

## Family

* <...>

## Honeymoon

* <...>

## Culture

* <...>

---

# 18. FAMILY TRAVEL
# 19. HONEYMOON TRAVEL
# 20. LUXURY TRAVEL
# 21. ADVENTURE
# 22. SENIOR TRAVEL
# 23. ACCESSIBILITY
# 24. FOOD
# 25. SHOPPING
# 26. NIGHTLIFE

<!-- OPTIONAL. Free text, kept as agent guidance. Give each its own heading and body, or delete them. -->

---

# 27. GEOGRAPHICAL CLUSTERS

<!-- REQUIRED. THE MOST IMPORTANT SECTION: each cluster is one outing on the day plan.
     - Sights in one cluster must be close enough to see together.
     - "attractions:" with at least one bullet is mandatory, or the cluster is skipped.
     - recommended_duration: "Half day" (4h), "Full day" (8h), "2-3 hours", or "<n> hours".
     - walking_intensity: LOW, LOW_MEDIUM, MEDIUM, MEDIUM_HIGH or HIGH (filters outings for seniors).
     - price_per_person_inr: OPTIONAL. What the outing costs one adult in INR: entry tickets, boats, cable cars,
       safari jeep share, local guide. NOT the car and driver (the quote adds the trip's car itself). Used only
       until a supplier sheet for the place exists; the quote marks it as an estimate.
     - How many: roughly one full-day or two half-day clusters for every night up to the maximum in
       section 6. Fewer than that and the planner warns of free days before the maximum. -->

## CLUSTER 1 — <CITY PALACE AND OLD CITY>

type:

<HALF DAY / HERITAGE>

attractions:

* <City Palace>
* <Jagdish Temple>
* <Bagore Ki Haveli>

recommended_duration:

Half day

walking_intensity:

LOW_MEDIUM

price_per_person_inr:

<900>

<One line on when to go and why.>

---

## CLUSTER 2 — <LAKE PICHOLA SUNSET>

attractions:

* <Lake Pichola boat ride>
* <Jag Mandir>

recommended_duration:

2-3 hours

walking_intensity:

LOW

---

# 28. SAMPLE ITINERARY PATTERNS
# 32. TRAVEL AGENT INSIGHTS
# 35. FINAL TRAVEL AGENT VERDICT

<!-- OPTIONAL. Free text, kept as agent guidance. -->

---

# 33. DESTINATION DECISION RULES

<!-- OPTIONAL but used by the engine. Repeat the IF / THEN / Reason block, separated by "---". -->

IF:

trip_length <= 2 nights

THEN:

prioritize_<CITY_PALACE> + <LAKE_PICHOLA_SUNSET>

Reason:

<Why.>

---

# END

<!--
PRICES FOR THE OUTINGS (if you have no supplier sheet yet)

Add the place to content/dmc/tours/research.json under "places", keyed by the place id from
docs/missing-destination-data.md (lower-case, hyphens: "ajmer-and-pushkar"). Net agency cost in INR per adult.

  "udaipur": {
    "tours": [
      {
        "id": "udaipur:city-palace-and-old-city",
        "name": "City Palace and old city — City Palace, Jagdish Temple, Bagore Ki Haveli",
        "hours": 4,
        "tags": ["culture"],
        "basis": "TKT",          // SIC = shared tour with pickup, PVT = private, TKT = entry only (uses the trip's car)
        "sicPpInr": 900,
        "pvtPpInr": 900,
        "rank": 1,               // 1 is planned first; 900 means "add-on only, never auto-planned"
        "source": "research"
      }
    ]
  }

When a place has tours here, they are planned alongside (or instead of) the section 27 clusters.
-->
