import json, re, sys
out_path = sys.argv[1]
# (name, hours, basis, sicPp, pvtPp or None, tags, rank, extra)
# basis: SIC = hotel pickup included (shared); TKT = entry/activity only (transport by the trip's car or the place's sightseeing transfer)
T = {
"abu-dhabi": [
 ("Abu Dhabi city tour — Sheikh Zayed Grand Mosque, Corniche, Heritage Village", 4, "SIC", 2100, 3200, ["culture"], 1, {}),
 ("Qasr Al Watan presidential palace", 2.5, "SIC", 2300, 3000, ["culture"], 2, {}),
 ("Louvre Abu Dhabi", 3, "SIC", 2600, 3400, ["culture"], 3, {}),
 ("Ferrari World Yas Island — 1-day ticket", 8, "SIC", 8200, 9600, ["family","adventure"], 4, {}),
 ("Warner Bros. World Abu Dhabi — 1-day ticket", 8, "SIC", 8200, 9600, ["family"], 5, {}),
 ("Evening desert safari with BBQ dinner (from Abu Dhabi)", 3, "SIC", 2600, 3600, ["adventure","evening"], 6, {}),
],
"dubai": [
 ("Dubai half-day city tour — Creek, abra ride, Gold & Spice Souks, Al Fahidi, Jumeirah Mosque", 4, "SIC", 1400, 2600, ["culture","shopping"], 2, {}),
 ("Dhow cruise dinner — Dubai Marina", 3, "SIC", 2100, 2900, ["evening","romantic"], 3, {}),
 ("Abu Dhabi day trip from Dubai — Grand Mosque, Ferrari World photo stop, Corniche", 8, "SIC", 3300, 5200, ["culture"], 7, {}),
 ("Dubai Frame", 2.5, "SIC", 1500, 2200, ["culture","family"], 8, {}),
 ("Museum of the Future", 2.5, "SIC", 3300, 4100, ["culture","family"], 9, {}),
],
"sentosa-island": [
 ("Singapore half-day city tour — Merlion Park, Chinatown, Little India, Orchard Road", 4, "SIC", 2300, 3300, ["culture"], 1, {}),
 ("Marina Bay Sands SkyPark Observation Deck", 2.5, "SIC", 3100, 3800, ["romantic","family"], 6, {}),
 ("River Wonders (river safari)", 3, "SIC", 3600, 4300, ["family"], 7, {}),
],
"penang": [
 ("George Town heritage tour — Clan jetties, Khoo Kongsi, street art", 4, "SIC", 1700, 2600, ["culture"], 1, {}),
 ("Penang Hill funicular & Kek Lok Si Temple", 4, "SIC", 2200, 3100, ["culture","family"], 2, {}),
 ("ESCAPE Penang adventure park", 8, "SIC", 3300, 4100, ["family","adventure"], 3, {}),
],
"cameron-highlands": [
 ("Cameron Highlands tour — BOH tea plantation, strawberry farm, Mossy Forest", 8, "SIC", 2600, 3600, ["nature"], 1, {}),
],
"bali": [
 ("Kintamani & Ubud — Tegallalang rice terraces, Monkey Forest, Tirta Empul, Batur volcano view", 8, "SIC", 2600, 3600, ["culture","nature"], 1, {}),
 ("Tanah Lot sunset temple tour", 4, "SIC", 1500, 2100, ["culture","romantic"], 2, {}),
 ("Uluwatu Temple, Kecak fire dance & Jimbaran seafood dinner", 5, "SIC", 3200, 4200, ["culture","evening","romantic"], 3, {}),
 ("Nusa Penida west island tour — Kelingking, Broken Beach, Crystal Bay, with lunch", 8, "SIC", 4200, 5500, ["beach"], 4, {}),
 ("Bedugul — Ulun Danu Beratan temple, Handara gate, Jatiluwih rice fields", 8, "SIC", 2700, 3700, ["culture","nature"], 5, {}),
 ("Tanjung Benoa water sports — banana boat, parasailing, jet ski", 3, "SIC", 2800, 3300, ["adventure","beach"], 6, {}),
 ("Ayung river white-water rafting with lunch", 5, "SIC", 2900, 3500, ["adventure"], 7, {}),
 ("Mount Batur sunrise trek with breakfast", 8, "SIC", 3300, 4300, ["adventure"], 8, {"autoPlan": False}),
],
"ha-noi": [
 ("Hanoi city tour — Ho Chi Minh Mausoleum, One Pillar Pagoda, Temple of Literature, Hoan Kiem Lake, Old Quarter", 8, "SIC", 2100, 3300, ["culture"], 1, {}),
 ("Thang Long water puppet show", 2.5, "SIC", 900, 1300, ["culture","evening","family"], 2, {}),
 ("Ninh Binh — Hoa Lu, Trang An boat ride, Mua Cave, with lunch", 8, "SIC", 3300, 4800, ["nature","culture"], 3, {}),
],
"ha-long-bay": [
 ("Ha Long Bay day cruise with lunch — Sung Sot Cave, Titop Island, kayaking", 6, "SIC", 2800, 4200, ["beach","nature"], 1, {}),
 ("Lan Ha Bay & Cat Ba cruise with lunch", 8, "SIC", 3400, 4800, ["beach","nature"], 2, {}),
],
"danang": [
 ("Ba Na Hills & Golden Bridge with buffet lunch", 8, "SIC", 4300, 5600, ["family","nature"], 1, {}),
 ("Hoi An ancient town evening walk & lantern boat", 4, "SIC", 1800, 2700, ["culture","romantic","evening"], 2, {}),
 ("Marble Mountains & Son Tra peninsula (Lady Buddha)", 4, "SIC", 1300, 2200, ["culture"], 3, {}),
 ("My Son Sanctuary half-day", 4, "SIC", 2300, 3200, ["culture"], 4, {}),
],
"hochiminh": [
 ("Ho Chi Minh City tour — Reunification Palace, Notre-Dame, Central Post Office, War Remnants Museum, Ben Thanh", 4, "SIC", 1600, 2600, ["culture"], 1, {}),
 ("Cu Chi Tunnels half-day", 4, "SIC", 1800, 2800, ["culture","adventure"], 2, {}),
 ("Mekong Delta full day — My Tho & Ben Tre, sampan ride, with lunch", 8, "SIC", 2600, 4000, ["nature","culture"], 3, {}),
 ("Saigon river dinner cruise", 3, "SIC", 2300, 2900, ["evening","romantic"], 4, {}),
],
"mekong-delta": [
 ("Mekong floating market & sampan ride", 4, "SIC", 1600, 2500, ["culture","nature"], 1, {}),
],
"phu-quoc": [
 ("South islands snorkelling tour by canoe with lunch", 8, "SIC", 2300, 3300, ["beach"], 1, {}),
 ("VinWonders & Vinpearl Safari combo", 8, "SIC", 6200, 7200, ["family"], 2, {}),
 ("Hon Thom cable car & Sun World Aquatopia", 6, "SIC", 3800, 4600, ["family","adventure"], 3, {}),
 ("Sunset Town & Kiss Bridge evening", 3, "SIC", 900, 1500, ["romantic","evening"], 4, {}),
],
"nathrang": [
 ("Nha Trang four-island boat tour with lunch", 8, "SIC", 1600, 2600, ["beach"], 1, {}),
 ("VinWonders Nha Trang 1-day ticket", 8, "SIC", 5800, 6600, ["family"], 2, {}),
],
"sapa": [
 ("Cat Cat & Lao Chai village trek", 4, "SIC", 1800, 2600, ["nature","culture"], 1, {}),
 ("Fansipan cable car & Muong Hoa valley", 6, "SIC", 4200, 5000, ["nature"], 2, {}),
],
"dambulla": [
 ("Sigiriya Rock Fortress", 4, "TKT", 3400, None, ["culture"], 1, {}),
 ("Dambulla Cave Temple", 2.5, "TKT", 1000, None, ["culture"], 2, {}),
 ("Minneriya / Kaudulla elephant jeep safari", 4, "TKT", 4200, None, ["nature","family"], 3, {}),
],
"kandy": [
 ("Temple of the Sacred Tooth Relic", 2.5, "TKT", 1000, None, ["culture"], 1, {}),
 ("Kandyan cultural dance show", 2.5, "TKT", 650, None, ["culture","evening"], 2, {}),
 ("Royal Botanical Gardens, Peradeniya", 2.5, "TKT", 900, None, ["nature"], 3, {}),
 ("Pinnawala Elephant Orphanage", 2.5, "TKT", 2600, None, ["family","nature"], 4, {}),
],
"nuwaraeliya": [
 ("Tea plantation & factory visit with tasting", 2.5, "TKT", 300, None, ["nature"], 1, {}),
 ("Gregory Lake, Victoria Park & Little England town walk", 2.5, "TKT", 250, None, ["nature"], 2, {}),
 ("Horton Plains & World's End hike", 8, "TKT", 3200, None, ["nature","adventure"], 3, {}),
],
"bentota": [
 ("Madu River boat safari", 2.5, "TKT", 1500, None, ["nature"], 1, {}),
 ("Kosgoda turtle hatchery", 2.5, "TKT", 450, None, ["family","nature"], 2, {}),
 ("Bentota water sports", 2.5, "TKT", 2500, None, ["adventure","beach"], 3, {}),
],
"colombo": [
 ("Colombo city tour — Gangaramaya Temple, Galle Face, Independence Square, Pettah", 4, "TKT", 400, None, ["culture","shopping"], 1, {}),
],
"mirissa": [
 ("Whale & dolphin watching (Nov–Apr)", 4, "TKT", 5500, None, ["nature"], 1, {}),
 ("Galle Fort walk", 2.5, "TKT", 0, None, ["culture"], 2, {}),
],
"yale": [
 ("Yala National Park jeep safari (half day)", 4, "TKT", 5500, None, ["nature","family"], 1, {}),
],
"male": [
 ("Sandbank picnic & snorkelling trip", 4, "SIC", 3500, 4500, ["beach"], 1, {}),
 ("Sunset dolphin cruise", 3, "SIC", 3800, 4800, ["romantic","evening"], 2, {}),
 ("Malé city tour — Islamic Centre, fish market, Sultan Park", 2.5, "SIC", 1200, 2000, ["culture"], 3, {}),
],
"maafushi": [
 ("Turtle & reef snorkelling with sandbank visit", 4, "SIC", 3000, 4000, ["beach"], 1, {}),
 ("Sunset dolphin cruise", 3, "SIC", 3000, 4000, ["romantic","evening"], 2, {}),
],
"port-louis": [
 ("Ile aux Cerfs full day — speedboat, GRSE waterfall, BBQ lunch", 8, "SIC", 4600, 6800, ["beach"], 1, {}),
 ("South tour — Chamarel Seven Coloured Earth, Grand Bassin, Trou aux Cerfs, Black River Gorges", 8, "SIC", 3800, 5800, ["nature","culture"], 2, {}),
 ("North tour — Port Louis, Caudan Waterfront, Pamplemousses Garden, Fort Adelaide", 8, "SIC", 3300, 5200, ["culture","shopping"], 3, {}),
 ("Catamaran cruise to Gabriel Island with BBQ lunch", 8, "SIC", 6500, 7800, ["beach","romantic"], 4, {}),
 ("Swim with dolphins at Tamarin Bay", 4, "SIC", 4500, 5800, ["nature","adventure"], 5, {}),
 ("Undersea walk", 2.5, "SIC", 6000, 7000, ["adventure"], 6, {}),
],
"moscow": [
 ("Moscow city tour — Red Square, St Basil's, GUM, Moscow Metro stations, Sparrow Hills", 8, "SIC", 6500, 9500, ["culture"], 1, {}),
 ("Kremlin cathedrals & Armoury Chamber", 4, "SIC", 5800, 7800, ["culture"], 2, {}),
 ("Moscow River cruise", 3, "SIC", 2400, 3200, ["romantic","evening"], 3, {}),
 ("Russian folk show or Moscow Circus", 3, "SIC", 4000, 5200, ["culture","evening","family"], 4, {}),
],
"st-petersburg": [
 ("St Petersburg city tour & Peter and Paul Fortress", 4, "SIC", 5000, 7200, ["culture"], 1, {}),
 ("Hermitage Museum guided visit", 4, "SIC", 5500, 7200, ["culture"], 2, {}),
 ("Peterhof Grand Palace & fountain park", 8, "SIC", 7500, 10200, ["culture","family"], 3, {}),
 ("Catherine Palace & Amber Room, Pushkin", 6, "SIC", 7000, 9500, ["culture"], 4, {}),
 ("Neva river & canals boat trip", 2.5, "SIC", 2200, 3000, ["romantic","evening"], 5, {}),
],
"istanbul": [
 ("Istanbul old city full day — Hagia Sophia, Blue Mosque, Hippodrome, Topkapi Palace, Grand Bazaar", 8, "SIC", 6000, 9000, ["culture","shopping"], 1, {}),
 ("Bosphorus cruise & Spice Bazaar", 4, "SIC", 3000, 4600, ["culture","romantic"], 2, {}),
 ("Turkish night dinner show", 3, "SIC", 4500, 5500, ["evening","culture"], 3, {}),
 ("Galata Tower & Istiklal Street", 2.5, "SIC", 2500, 3600, ["culture","shopping"], 4, {}),
 ("Princes' Islands day cruise", 8, "SIC", 4000, 5800, ["beach","nature"], 5, {}),
],
"cappadocia": [
 ("Red tour — Goreme Open Air Museum, Uchisar Castle, Pasabag, Avanos pottery", 8, "SIC", 4300, 6500, ["culture","nature"], 1, {}),
 ("Green tour — Derinkuyu underground city, Ihlara Valley walk, Selime Monastery, with lunch", 8, "SIC", 4500, 6800, ["culture","nature"], 2, {}),
 ("Hot-air balloon flight at sunrise (standard basket)", 3, "SIC", 17000, 19000, ["romantic","adventure"], 3, {"autoPlan": False}),
 ("Sunset ATV tour", 2.5, "SIC", 3800, 4600, ["adventure"], 4, {}),
],
"hong-kong": [
 ("Hong Kong island tour — Victoria Peak tram, Aberdeen, Repulse Bay, Stanley Market", 4, "SIC", 3800, 5600, ["culture","shopping"], 1, {}),
 ("Hong Kong Disneyland 1-day ticket", 8, "SIC", 7800, 9200, ["family"], 2, {}),
 ("Lantau — Ngong Ping 360 cable car & Big Buddha", 8, "SIC", 5200, 7000, ["culture","nature"], 3, {}),
 ("Ocean Park 1-day ticket", 8, "SIC", 5600, 6800, ["family"], 4, {}),
 ("Symphony of Lights harbour cruise", 2.5, "SIC", 2400, 3200, ["romantic","evening"], 5, {}),
],
"macau": [
 ("Macau city tour — Ruins of St Paul's, Senado Square, A-Ma Temple, Macau Tower", 4, "SIC", 3200, 4800, ["culture"], 1, {}),
 ("The Venetian & Cotai Strip gondola ride", 2.5, "SIC", 1300, 2200, ["romantic","shopping"], 2, {}),
],
"port-blair": [
 ("Cellular Jail & Light and Sound Show", 4, "TKT", 330, None, ["culture"], 1, {}),
 ("Ross Island & North Bay coral island by boat", 8, "TKT", 1500, None, ["beach","culture"], 2, {}),
 ("Chidiya Tapu & Munda Pahar sunset", 4, "TKT", 100, None, ["nature","romantic"], 3, {}),
 ("Samudrika Naval Marine Museum & Anthropological Museum", 2.5, "TKT", 200, None, ["culture","family"], 4, {}),
 ("Corbyn's Cove beach", 2.5, "TKT", 0, None, ["beach"], 5, {}),
],
"baratang-island": [
 ("Baratang day trip — limestone caves, mud volcano & mangrove creek by speedboat (jeep convoy permit)", 10, "TKT", 1400, None, ["nature","adventure"], 1, {}),
],
"havelock-island": [
 ("Radhanagar Beach sunset", 4, "TKT", 0, None, ["beach","romantic"], 1, {}),
 ("Elephant Beach snorkelling by boat", 4, "TKT", 1500, None, ["beach","adventure"], 2, {}),
 ("Kalapathar Beach", 2.5, "TKT", 0, None, ["beach"], 3, {}),
 ("Try scuba dive (shore dive with instructor)", 4, "TKT", 4500, None, ["adventure","beach"], 6, {"autoPlan": False}),
],
"neil-island": [
 ("Natural Bridge at Laxmanpur & sunset point", 2.5, "TKT", 0, None, ["nature"], 1, {}),
 ("Bharatpur Beach glass-bottom boat ride", 2.5, "TKT", 800, None, ["beach","family"], 2, {}),
 ("Sitapur Beach sunrise", 2.5, "TKT", 0, None, ["beach","romantic"], 3, {}),
],
"agatti": [
 ("Agatti lagoon snorkelling", 2.5, "TKT", 1500, None, ["beach"], 1, {}),
 ("Glass-bottom boat ride over the reef", 2.5, "TKT", 600, None, ["beach","family"], 2, {}),
 ("Day trip by boat to Bangaram & Thinnakara islands", 8, "TKT", 3500, None, ["beach"], 3, {}),
 ("Kayaking in the lagoon", 2.5, "TKT", 500, None, ["adventure","beach"], 4, {}),
],
"kavaratti": [
 ("Ujra Mosque & Marine Aquarium", 2.5, "TKT", 50, None, ["culture","family"], 1, {}),
 ("Glass-bottom boat & snorkelling", 2.5, "TKT", 1000, None, ["beach"], 2, {}),
 ("Kayaking & lagoon water sports", 2.5, "TKT", 600, None, ["adventure","beach"], 3, {}),
],
"bangaram": [
 ("Bangaram lagoon snorkelling & island walk", 4, "TKT", 1500, None, ["beach"], 1, {}),
],
"kadmat": [
 ("Kadmat water sports centre — snorkelling & kayaking", 4, "TKT", 1500, None, ["beach","adventure"], 1, {}),
],
"minicoy": [
 ("Minicoy lighthouse & village walk", 2.5, "TKT", 100, None, ["culture"], 1, {}),
 ("Lagoon snorkelling", 2.5, "TKT", 1000, None, ["beach"], 2, {}),
],
"bankura": [
 ("Bishnupur terracotta temples — Rasmancha, Shyam Rai, Jor Bangla, Madan Mohan (with local guide)", 4, "TKT", 325, None, ["culture"], 1, {}),
 ("Mukutmanipur dam & Kangsabati reservoir boating", 4, "TKT", 150, None, ["nature"], 2, {}),
 ("Panchmura terracotta village & Baluchari weaving", 2.5, "TKT", 0, None, ["culture","shopping"], 3, {}),
 ("Susunia Hill & rock inscription", 2.5, "TKT", 0, None, ["nature"], 4, {}),
],
}
def slug(s): return re.sub(r"[^a-z0-9]+","-",s.lower()).strip("-")[:60]
places = {}
for place, rows in T.items():
    tours = []
    for (name, hours, basis, sic, pvt, tags, rank, extra) in rows:
        if "sunset" in name.lower() and hours <= 5 and "evening" not in tags: tags = tags + ["evening"]
        t = {"id": f"{place}:{slug(name)}", "name": name, "hours": hours, "tags": tags, "basis": basis,
             "sicPpInr": sic, "pvtPpInr": pvt if pvt is not None else sic, "rank": rank, **extra, "source": "research"}
        tours.append(t)
    places[place] = {"tours": tours}
json.dump({"_about": "Researched DMC net rates (agency cost, INR per adult, Nov 2026) for destinations the agency rate sheet does not cover yet. Basis SIC = shared tour with hotel pickup; TKT = entry or activity only, the vehicle is the trip's own (daily car in India and Sri Lanka). Estimates from published B2B rate sheets and supplier listings, set to what an Indian DMC pays, not retail. Replace any row with a supplier rate by adding it to input_files/DMC_Rate_Sheet.xlsx: a rate-sheet tour with the same place wins over these.", "places": places}, open(out_path,"w"), indent=1, ensure_ascii=False)
print(sum(len(v["tours"]) for v in places.values()), "tours in", len(places), "places")
