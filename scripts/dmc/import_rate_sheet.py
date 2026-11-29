"""
Imports the agency's DMC rate sheet (input_files/DMC_Rate_Sheet.xlsx) into
content/dmc/tours/ratesheet.json.

Run:  python3 -I scripts/dmc/import_rate_sheet.py
Needs openpyxl. Re-run whenever the agency sends an updated sheet; the output
is committed, so the web build never needs Python.

Reading rules (documented in docs/PRD-quotation-engine.md, "Rate sheet"):
- The INR columns are used as given (each sheet states its own exchange rate).
- A sheet has two price columns (e.g. "PP for 2-3 PAX" and "PP for 4 PAX onwards").
  They are not consistent across sheets: in Thailand the 2-3 column is usually the
  cheaper seat-in-coach price and the 4+ column a private-transfer price; in Dubai
  and Kuala Lumpur the 2-pax column is the dearer one. So the LOWER of the two is
  taken as the shared (SIC) per-person price and the HIGHER as the private (PVT)
  per-person price for a party of four. With only one figure, PVT = SIC x 1.25.
- Rows whose ID has _T_ are transfers, _P_ are multi-day packages: transfers feed
  content/dmc/transfers.json by hand, packages are not tours and are skipped.
"""
import json, re, sys
from pathlib import Path
import openpyxl

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "input_files" / "DMC_Rate_Sheet.xlsx"
OUT = ROOT / "content" / "dmc" / "tours" / "ratesheet.json"

SHEET_PLACE = {
    "Bangkok.MD": "bangkok", "Dubai.MD": "dubai", "Kuala Lumpur.MD": "kuala-lumpur",
    "Langkawi.MD": "langkawi", "Pattaya.MD": "pattaya", "Phuket.MD": "phuket",
    "Krabi.MD": "krabi", "KohSamui.MD": "koh-samui", "Singapore.MD": "sentosa-island",
    "Seychelles.MD": "mahe-island", "Russia.MD": "moscow",
}

def num(v):
    if v is None: return None
    if isinstance(v, (int, float)): return float(v)
    s = str(v).replace(",", "").strip()
    try: return float(s)
    except ValueError: return None

def hours_for(name):
    n = name.lower()
    if re.search(r"half day", n): return 4
    if re.search(r"1 hr|\(1 hour|15 min|30 min|40 min|60 min|12 min|17 min|skywalk|tower|sky deck|cable car|skyhelix|helix|wings of time|art in paradise|trick|ripley|mini siam|aquari|museum|frost|floating market \(entry|limo", n): return 2.5
    if re.search(r"show|cabaret|cruise|night tour|night safari|night market|dinner|la perle|alcazar|colosseum|fantasea|carnival|niramit|simon|sunset", n): return 3
    if re.search(r"full day|island|phi phi|james bond|safari park|dream world|genting|universal|aquaventure|water park|wild wadi|parks & resorts|img world|rafting|elephant|jungle|praslin|digue|cousin|curieuse|aride|coco|star city|army|nong nooch|ang ?thong|safari adventure|kayak", n): return 8
    return 4

def tags_for(name):
    n = name.lower(); t = []
    if re.search(r"temple|city tour|heritage|chinatown|old town|museum|merdeka|kampung|souk|creek|palace|monastery|petergof|sergiev|jerusalem", n): t.append("culture")
    if re.search(r"island|beach|boat|snorkel|marine|coral|phi phi|bond|cruise|glass bottom|reef|kayak|sunset", n): t.append("beach")
    if re.search(r"safari|zoo|aquari|theme park|water park|universal|legoland|dream world|dolphin|sea life|madame|wild wadi|aquaventure|img|bird park|siam amazing|tiger|ski|snow|frost|trick|ripley|art in paradise|gardens", n): t.append("family")
    if re.search(r"rafting|atv|zipline|hanuman|quad|dune|desert|helicopter|mig|elbrus|army|ski", n): t.append("adventure")
    if re.search(r"dinner|cruise|sunset|la perle|show|cabaret|alcazar|limo", n): t.append("evening")
    if re.search(r"dinner cruise|sunset|helicopter|limo|la perle", n): t.append("romantic")
    if re.search(r"mall|shopping|duty-free|bukit bintang|bangsar", n): t.append("shopping")
    return t or ["sightseeing"]

# Items that are a day's centrepiece for a first-time visitor, best first, per place.
MUST_DO = {
    "bangkok": ["city tour", "safari park", "dinner cruise", "floating market", "skywalk", "dream world", "sea life"],
    "pattaya": ["coral island", "alcazar", "nong nooch garden with show + lunch", "sanctuary", "city tour"],
    "phuket": ["phi phi island tour by speed boat", "james bond island tour by big boat", "city tour + big buddha", "fantasea show (normal seat) with dinner", "simon"],
    "krabi": ["4 islands tour by speed boat", "phi phi", "hong islands tour by speed boat", "krabi city tour", "7 islands"],
    "koh-samui": ["ang thong", "safari adventure"],
    "dubai": ["desert safari", "downtown dubai", "marina", "palm jumeirah", "dubai frame", "aquaventure", "miracle"],
    "kuala-lumpur": ["genting highlands with batu", "kl city tour", "evening kul", "genting skyworlds"],
    "langkawi": ["cable car", "mangrove", "sunset dinner cruise", "pantai cenang", "wildlife"],
    "sentosa-island": ["evening city night tour", "sentosa with sea aquarium", "gardens by the bay", "universal", "night safari", "wings of time", "cable car", "jurong"],
    "mahe-island": ["full day bus tour mahe with lunch", "praslin / la digue", "glass bottom", "sunset cruise"],
    "praslin-island": ["vallee de mai / anse lazio", "curieuse / st pierre - full day", "la digue island tour"],
    "la-digue-island": ["half day tour of la digue"],
    "moscow": [],
    "st-petersburg": [],
}
# Never planned automatically: niche or very expensive; offered as add-ons only.
NO_AUTO = re.compile(r"space exploration|army visit|mig fighter|helicopter|limo|elbrus|ski dubai – snow premium|premium|cheetah", re.I)

def seychelles_place(name):
    n = name.lower()
    if "from praslin" in n or "vallee de mai" in n or ("min 2 pax" in n and "la digue island tour" not in n): return "praslin-island"
    if "la digue island tour" in n: return "praslin-island"
    if "tour of la digue" in n: return "la-digue-island"
    return "mahe-island"

def russia_place(name):
    n = name.lower()
    return "st-petersburg" if re.search(r"petersburg|petergof|kronshtadt", n) else "moscow"

def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:60]

def main():
    wb = openpyxl.load_workbook(SRC, data_only=True)
    places = {}
    seen_ids = set()
    for ws in wb.worksheets:
        place_default = SHEET_PLACE.get(ws.title)
        if not place_default: continue
        rows = list(ws.iter_rows(values_only=True))
        if not rows: continue
        header = [str(h or "") for h in rows[0]]
        inr_cols = [i for i, h in enumerate(header) if h.strip().upper() == "INR"]
        for r in rows[1:]:
            if not r or not r[0] or not r[1]: continue
            name = re.sub(r"\s+", " ", str(r[0])).strip()
            code = str(r[1]).strip()
            if "_P_" in code or "_T_" in code: continue
            if name.lower().startswith("package"): continue
            prices = [num(r[i]) for i in inr_cols if i < len(r)]
            prices = [p for p in prices if p and p > 0]
            if not prices: continue
            note = str(r[len(header)-1] or "") if len(r) >= len(header) else ""
            place = place_default
            if ws.title == "Seychelles.MD": place = seychelles_place(name)
            if ws.title == "Russia.MD": place = russia_place(name)
            # Koh Samui lists Ang Thong twice at 65 and 38 USD; the dearer is taken to be the speedboat trip.
            if place == "koh-samui" and "angthong" in code.lower() and max(prices) > 5000:
                name = "Ang Thong National Marine Park by speedboat with lunch"
            elif place == "koh-samui" and "angthong" in code.lower():
                name = "Ang Thong National Marine Park by big boat with lunch"
            clean = re.sub(r"\s*\*\*.*$", "", name)
            clean = re.sub(r"\s*\((Adult|Transfer|Per)[^)]*\)", "", clean)
            clean = re.sub(r"\s*\(RM [^)]*\)", "", clean).strip()
            sic = min(prices); pvt = max(prices) if len(prices) > 1 and max(prices) > min(prices) else round(sic * 1.25)
            child = None
            m = re.search(r"Child \(2-11 yrs\): EUR (\d+)", note)
            if m: child = int(m.group(1)) * 100
            m = re.search(r"Child: RM (\d+)", name)
            if m: child = int(m.group(1)) * 24
            tid = f"{place}:{slug(clean)}"
            if tid in seen_ids: tid += "-2"
            seen_ids.add(tid)
            low = clean.lower()
            rank = 50
            for i, key in enumerate(MUST_DO.get(place, [])):
                if key in low: rank = i + 1; break
            includes_transfer = not re.search(r"ticket only|only trf|entry ticket", low) or "transfer" in low
            ops = None
            m = re.search(r"Operates on ([A-Za-z ,&]+)", name)
            if m: ops = m.group(1).strip()
            # "Transfer (RM 350)" rows in Kuala Lumpur are one vehicle for 2-4 people, not a per-person price.
            vehicle = None
            mv = re.search(r"Transfer \(RM (\d+)\)", name)
            if mv and "+ Tickets" not in name:
                vehicle = int(mv.group(1)) * 24
            tour = {
                "id": tid, "name": clean, "hours": hours_for(clean), "tags": tags_for(clean),
                "basis": "SIC" if includes_transfer else "TKT",
                "sicPpInr": round(sic), "pvtPpInr": round(pvt),
                **({"childPpInr": child} if child else {}),
                **({"vehicleInr": vehicle, "sicPpInr": 0, "pvtPpInr": 0, "basis": "PVT"} if vehicle else {}),
                "rank": rank, **({"autoPlan": False} if NO_AUTO.search(clean) else {}),
                **({"operates": ops} if ops else {}),
                "sourceCode": code, "source": "ratesheet",
            }
            places.setdefault(place, []).append(tour)
    for p in places.values(): p.sort(key=lambda t: (t["rank"], t["sicPpInr"]))
    out = {"_about": "Generated by scripts/dmc/import_rate_sheet.py from input_files/DMC_Rate_Sheet.xlsx (agency DMC rate sheet). Do not hand-edit: change the sheet or the script and re-run. Prices are agency net cost per person in INR.",
           "places": {k: {"tours": v} for k, v in sorted(places.items())}}
    OUT.write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n")
    print(f"wrote {OUT.relative_to(ROOT)}: " + ", ".join(f"{k} {len(v)}" for k, v in sorted(places.items())))

main()
