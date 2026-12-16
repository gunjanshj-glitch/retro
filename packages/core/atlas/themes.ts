/**
 * What kind of trip is it? — the vocabulary of the "I want to explore" planner.
 *
 * A travel agent does not ask "which of eight styles?". They ask who is going and
 * what the trip is *for*: a pilgrimage, a retreat to switch the mind off, a safari,
 * a beach, snow. Those are the questions this file answers for all 654 places.
 *
 * Two kinds of theme, because the destination files carry two kinds of knowledge:
 *
 *  - **Scored** themes (family, romance, culture, food…) read the 0–100 suitability
 *    scores compiled from each destination file, blended with a floor from the
 *    agent's own shortlists below, so a famous place never sinks because its file
 *    was thin.
 *  - **Shortlist** themes (pilgrimage, wellness, wildlife, beach, mountains,
 *    offbeat) cannot be read from a score at all — no number says Haridwar is a
 *    pilgrimage and Hurghada is not. These come only from the shortlists, and a
 *    place on no shortlist scores low rather than being guessed at. That is what
 *    keeps St Petersburg out of a pilgrimage search.
 *
 * Every id below is checked against the compiled catalogue by
 * `tests/unit/trip-themes.test.ts`, so a renamed place fails the build, not the page.
 */
import type { CoreBundle, PlaceSummary, TripStyle } from "./schema";

export type ThemeId =
  | "family" | "romance" | "honeymoon" | "friends" | "easy" | "budget"
  | "adventure" | "culture" | "pilgrimage" | "wellness" | "wildlife" | "beach"
  | "mountains" | "food" | "city" | "offbeat" | "luxury";

export type ThemeGroup = "who" | "what";

export type TripTheme = {
  id: ThemeId;
  label: string;
  /** One line, shown under the label on larger screens. */
  hint: string;
  group: ThemeGroup;
  /** The engine trip style this theme plans as (hotel category, pace, nights). */
  style: TripStyle;
  /** `scored` themes read styleScores; `shortlist` themes read only the shortlists. */
  kind: "scored" | "shortlist";
  /** For scored themes: styleScores keys and how much each counts. */
  keys?: Record<string, number>;
};

export const THEMES: TripTheme[] = [
  { id: "family", label: "Family fun", hint: "Kids, parents, grandparents — all ages", group: "who", style: "family", kind: "scored", keys: { family: 1, "family with young children": 0.5 } },
  { id: "romance", label: "Romance", hint: "A getaway for two", group: "who", style: "romantic", kind: "scored", keys: { romantic: 1, honeymoon: 0.4 } },
  { id: "honeymoon", label: "Honeymoon", hint: "Just married — make it unforgettable", group: "who", style: "honeymoon", kind: "scored", keys: { honeymoon: 1, romantic: 0.6, luxury: 0.2 } },
  { id: "friends", label: "Friends & nightlife", hint: "Parties, bars and big-group fun", group: "who", style: "adventure", kind: "scored", keys: { nightlife: 1, adventure: 0.4, food: 0.3 } },
  { id: "easy", label: "Easy & relaxed", hint: "Gentle pace for seniors and parents", group: "who", style: "family", kind: "scored", keys: { "senior travelers": 1, accessibility: 0.7, relaxation: 0.4 } },
  { id: "budget", label: "Great value", hint: "Most trip for the money", group: "who", style: "budget", kind: "scored", keys: { budget: 1 } },
  { id: "pilgrimage", label: "Pilgrimage", hint: "Temples, tirths and sacred journeys", group: "what", style: "pilgrimage", kind: "shortlist" },
  { id: "wellness", label: "Wellness & healing", hint: "Yoga, Ayurveda, silence, a mental reset", group: "what", style: "wellness", kind: "shortlist" },
  { id: "adventure", label: "Adventure", hint: "Treks, rafting, diving, big skies", group: "what", style: "adventure", kind: "scored", keys: { adventure: 1, nature: 0.4 } },
  { id: "wildlife", label: "Wildlife & safari", hint: "Tigers, big five, birds and jungle lodges", group: "what", style: "wildlife", kind: "shortlist" },
  { id: "beach", label: "Beaches & islands", hint: "Sand, sea and slow days", group: "what", style: "beach", kind: "shortlist" },
  { id: "mountains", label: "Mountains & snow", hint: "Hill stations, valleys, snowfall, scenic drives", group: "what", style: "adventure", kind: "shortlist" },
  { id: "culture", label: "Culture & heritage", hint: "Palaces, forts, old towns, museums", group: "what", style: "culture", kind: "scored", keys: { culture: 1, history: 1 } },
  { id: "food", label: "Food trails", hint: "Eat your way through a place", group: "what", style: "culture", kind: "scored", keys: { food: 1 } },
  { id: "city", label: "City breaks & shopping", hint: "Skylines, malls and street life", group: "what", style: "culture", kind: "scored", keys: { shopping: 1, nightlife: 0.3, food: 0.3 } },
  { id: "offbeat", label: "Offbeat & hidden", hint: "Quiet corners few itineraries reach", group: "what", style: "adventure", kind: "shortlist" },
  { id: "luxury", label: "Luxury", hint: "Five-star everything", group: "what", style: "luxury", kind: "scored", keys: { luxury: 1 } },
];

export const THEME_BY_ID = new Map(THEMES.map((t) => [t.id, t]));

/** Shortlist floors: how strongly an agent would recommend the place for the theme. */
const TIER_SCORE = { top: 96, good: 82, nice: 66 } as const;
type Tiers = { top?: string[]; good?: string[]; nice?: string[] };

// ---------------------------------------------------------------------------
// The agent's shortlists, by place id
// ---------------------------------------------------------------------------

const SHORTLISTS: Record<ThemeId, Tiers> = {
  pilgrimage: {
    top: [
      "varanasi", "ayodhya", "haridwar", "amritsar", "katra-vaishno-devi", "rameswaram", "puri", "ujjain", "madurai",
      "kanyakumari", "nashik", "ajmer-and-pushkar", "omkareshwar", "deoghar", "anandpur-sahib", "amarnath",
      "panjtarni", "adi-kailash", "om-parvat", "lake-mansarovar", "darchen", "dirapuk", "zuthulphuk", "nainital",
      "rome", "bodh-gaya", "gaya", "kurukshetra",
    ],
    good: [
      "nabadwip", "vaishali", "rajgir", "nalanda", "udaipur-tripura-sundari-temple", "unakoti",
      "kathmandu", "kandy", "dambulla", "trivandrum", "thekkady", "guwahati", "kolkata", "kolhapur",
      "bhubaneswar", "sanchi", "mcleod-ganj", "dharamshala", "tawang", "leh", "dharchula", "pithoragarh",
      "valley-of-flowers", "chopta-valley", "mount-abu", "thimphu", "paro", "punakha", "madaba", "meteora",
      "kuala-lumpur", "angkor-wat", "yogyakarta", "gangtok", "pelling", "namchi", "udaipur",
    ],
    nice: [
      "kaza", "tabo", "hanle", "sarahan", "kinnaur-and-kalpa", "majuli", "nuwaraeliya", "cochin", "mysuru",
      "warangal", "kolhapur", "nagpur", "chittorgarh", "srinagar", "bolpur", "nainital", "almora", "darjeeling",
      "phunotsiling", "bali", "amman", "istanbul", "athens", "chhatrapati-sambhajinagar", "jaisalmer",
    ],
  },
  wellness: {
    top: [
      "haridwar", "trivandrum", "alleppey", "cochin", "coorg", "mysuru", "dharamshala", "mcleod-ganj", "pelling",
      "binsar", "kausani", "almora", "ranikhet", "pokhara", "bali", "koh-samui", "dead-sea", "reykjavik", "heviz",
      "karlovy-vary", "bentota",
    ],
    good: [
      "munnar", "thekkady", "kasol", "chopta-valley", "nainital", "auli", "kodaikanal", "ooty", "cameron-highlands",
      "langkawi", "phuket", "krabi", "maafushi", "hithadoo", "naifaru", "addu-city", "mahe-island", "praslin-island",
      "la-digue-island", "port-louis", "budapest", "bath", "pamukkale", "thimphu", "paro", "punakha", "gyalshing",
      "namchi", "lachen-and-lachung", "majuli", "kandy", "bentota", "mirissa", "nuwaraeliya", "tso-moriri", "hanle",
      "sumur", "pangong-lake", "lolab-valley", "daksum", "aharbal", "yusmarg", "kinnaur-and-kalpa", "sangla",
      "sarahan", "narkanda", "jispa", "chandratal", "valley-of-flowers", "havelock-island", "neil-island",
      "kavaratti", "agatti", "bangaram", "kadmat", "minicoy", "pachmarhi",
    ],
    nice: [
      "kathmandu", "sapa", "mangan", "gangtok", "shimla", "manali", "sonmarg", "shillong", "dambulla", "bolpur",
      "sentosa-island", "ghandruk", "losar", "tabo", "kaza", "hunder", "gurez-valley", "bangus-valley", "gulmarg",
      "pahalgam", "srinagar",
    ],
  },
  wildlife: {
    top: [
      "keibul-lamjao-national-park",
      "ranthambore", "corbett", "kaziranga", "bandhavgarh-and-kanha", "manas-national-park", "sundarbans",
      "masaimara", "amboseli-national-park", "pilanesberg", "chitwan", "yale", "bornea-island", "alipurduar",
      "thekkady",
    ],
    good: [
      "loktak-lake", "diglipur", "sepahijala",
      "bharatpur", "bhitarkanika", "similipal", "satkosia", "lake-naivasha", "sumatra", "cairns",
      "knysna", "oudtshoorn", "siliguri", "jabalpur", "nagpur", "pachmarhi", "bhalukpong", "tezpur", "majuli", "kaza",
      "hanle", "tso-moriri", "lofoten", "troms", "akureyri",
    ],
    nice: [
      "coorg", "mysuru", "ooty", "bhopal", "raipur", "jagdalpur", "kota", "jaisalmer", "bhuj", "dhordo", "rajkot",
      "haridwar", "ranikhet", "nainital", "bomdila", "tawang", "darjeeling", "cooch-behar", "daringbadi", "kuldiha",
      "hurghada", "cape-town", "abisko", "kiruna", "jokulsarlon", "scottish-highlands", "cliffs-of-moher", "langkawi",
      "cameron-highlands", "jawa", "hunder", "sumur", "gurez-valley", "guwahati",
    ],
  },
  beach: {
    top: [
      "north-goa", "south-goa", "havelock-island", "neil-island", "kavaratti", "agatti", "bangaram", "kadmat", "male",
      "maafushi", "hithadoo", "naifaru", "addu-city", "bali", "phuket", "krabi", "koh-samui", "langkawi", "boracay",
      "el-nido", "phu-quoc", "mahe-island", "praslin-island", "la-digue-island", "mirissa", "bentota",
      "mykonos", "santorini", "corfu", "zakynthos", "ibiza", "mallorca", "capri", "positano", "amalfi", "taormina",
      "lagos", "albufeira", "antalya", "hurghada", "gold-coast", "cairns", "sentosa-island", "sihanoukville", "nice",
      "cannes",
    ],
    good: [
      "kalpeni", "diglipur", "digha", "mandarmani",
      "panaji", "port-blair", "minicoy", "pattaya", "penang", "cebu", "bohol", "puerto-princesa", "nathrang",
      "danang", "port-louis", "nadi", "sigatoka", "crete-heraklion", "tenerife", "gran-canaria", "malaga", "marbella",
      "monaco", "sicily", "sorrento", "cinque-terre", "faro", "cascais", "funchal", "ras-al-khaimah", "sur", "sydney",
      "trivandrum", "puri", "visakhapatnam", "dubai",
    ],
    nice: [
      "andrott", "chetlat", "kiltan",
      "colombo", "suva", "lautoka", "port-louis", "valencia", "sharjah", "muscat", "kanyakumari", "cochin",
      "alleppey", "mumbai", "rameswaram", "sumatra", "busan", "bornea-island", "ponta-delgada", "bari", "naples",
    ],
  },
  mountains: {
    top: [
      "dzukou-valley",
      "gulmarg", "sonmarg", "pahalgam", "leh", "pangong-lake", "manali", "shimla", "auli", "darjeeling", "gangtok",
      "lachen-and-lachung", "tawang", "kaza", "munnar", "valley-of-flowers", "munsiyari", "pokhara", "paro",
      "punakha", "zermatt", "interlaken", "lauterbrunnen", "grindelwald", "engelberg", "st-moritz", "innsbruck",
      "zell-am-see", "kitzbuhel", "hallstatt", "grossglockner", "chamonix", "flam", "geiranger", "rovaniemi",
      "saariselka", "levi", "abisko", "kiruna", "gudauri", "zakopane", "scottish-highlands", "mt-fuji", "queenstown",
      "sapa", "nuwaraeliya",
    ],
    good: [
      "phawngpui-blue-mountain", "pfutsero", "ukhrul", "mago", "jang", "shirui-kashong", "hmuifang", "tamenglong",
      "srinagar", "hunder", "kullu", "dharamshala", "kasol", "nainital", "pelling", "dirang", "bomdila", "chandratal",
      "kinnaur-and-kalpa", "sangla", "narkanda", "jispa", "ooty", "kodaikanal", "coorg", "chopta-valley", "binsar",
      "kausani", "ranikhet", "yusmarg", "gurez-valley", "aharbal", "lolab-valley", "daksum", "bangus-valley",
      "shillong", "cherrapunji", "ghandruk", "syabrubesi", "thimphu", "lucerne", "montreux", "lake-como",
      "golden-circle", "vik", "jokulsarlon", "akureyri", "sn-fellsnes-peninsula", "bergen", "lofoten", "alesund",
      "ivalo", "murmansk", "teriberka", "kirovsk", "lovozero", "almaty", "charwak-lake", "cameron-highlands",
      "gabala", "sheki", "salzburg", "rotorua",
    ],
    nice: [
      "kohima", "reiek", "shergaon", "khonoma", "morni-hills",
      "losar", "tabo", "mcleod-ganj", "almora", "mawsynram", "geneva", "zurich", "bern", "reykjavik", "tbilisi",
      "bishkek", "shamakhi", "kathmandu", "kandy", "mangan", "gyalshing", "namchi", "sumur", "hanle", "tso-moriri",
    ],
  },
  offbeat: {
    top: [
      "dzukou-valley", "longwa", "khonoma", "shirui-kashong", "phawngpui-blue-mountain", "tamenglong", "kiphire", "mon", "tuensang", "ukhrul", "mago", "jang", "chetlat", "kiltan", "kalpeni", "andrott", "diglipur",
      "hanle", "sumur", "tso-moriri", "gurez-valley", "bangus-valley", "lolab-valley", "aharbal", "yusmarg",
      "chandratal", "losar", "sangla", "kinnaur-and-kalpa", "jispa", "mawsynram", "jowai", "dirang", "bomdila",
      "majuli", "munsiyari", "dharchula", "pithoragarh", "binsar", "kausani", "chopta-valley", "lachen-and-lachung",
      "mangan", "bhitarkanika", "satkosia", "daringbadi", "similipal", "kuldiha", "bangaram", "kadmat", "minicoy",
      "mandu", "omkareshwar", "pachmarhi", "dhordo", "cesky-krumlov", "matera", "gori", "sheki", "shamakhi",
      "charwak-lake", "luang-prabang", "ghandruk", "phunotsiling", "wahiba-sands", "nizwa-and-misfah-village",
    ],
    good: [
      "unakoti", "sepahijala", "kailashahar", "neermahal-melaghar", "morni-hills", "touphema", "pfutsero", "wokha", "zunheboto", "phek", "peren", "longleng", "shilloi-lake", "mokokchung", "loktak-lake", "keibul-lamjao-national-park", "jiribam", "churachandpur", "moirang", "champhai", "hmuifang", "reiek", "serchhip", "tam-dil-lake", "vantawng-falls", "lunglei", "shergaon", "senapati", "chandel", "sadu-chiru-waterfall",
      "tabo", "hurling", "sarahan", "narkanda", "tawang", "gyalshing", "namchi", "pelling", "daksum", "hunder",
      "kargil", "bhalukpong", "tezpur", "sivasagar", "neil-island", "agatti", "kavaratti", "chittorgarh", "bhuj",
      "madaba", "giethoorn", "rothenburg-ob-der-tauber", "hallstatt", "ronda", "mont-saint-michel", "colmar", "vik",
      "teriberka", "lofoten", "eger", "kutna-hora", "gabala", "bishkek", "vang-vieng", "syabrubesi", "sapa",
      "wachau-valley", "cinque-terre", "clervaux", "vianden", "echternach", "torun",
    ],
    nice: [
      "thoubal", "bishnupur", "kangpokpi", "dimapur", "vaishali",
      "bikaner", "kota", "jaisalmer", "kolhapur", "warangal", "bolpur", "bankura", "purulia", "malda", "murshidabad",
      "lublin",
    ],
  },
  // --- scored themes: the shortlist is a *floor*, lifting famous places whose file is thin -----------------------
  adventure: {
    top: [
      "dzukou-valley",
      "leh", "pangong-lake", "kaza", "manali", "auli", "valley-of-flowers", "chopta-valley", "munsiyari",
      "adi-kailash", "om-parvat", "havelock-island", "agatti", "interlaken", "lauterbrunnen", "zermatt", "chamonix",
      "queenstown", "pokhara", "syabrubesi", "gudauri", "cairns", "gold-coast", "krabi", "el-nido", "bali", "sapa",
      "mt-fuji", "vik", "jokulsarlon", "lofoten", "wahiba-sands", "cappadocia",
    ],
    good: [
      "phawngpui-blue-mountain", "shirui-kashong", "tamenglong", "diglipur", "kalpeni", "kiphire",
      "gulmarg", "sonmarg", "kasol", "dharamshala", "mcleod-ganj", "kullu", "jispa", "chandratal", "hunder", "kargil",
      "tso-moriri", "tawang", "dirang", "lachen-and-lachung", "pelling", "darjeeling", "panjtarni", "amarnath",
      "neil-island", "kavaratti", "haridwar", "cherrapunji", "ghandruk", "grindelwald", "innsbruck", "kitzbuhel",
      "engelberg", "grossglockner", "zakynthos", "puerto-princesa", "cebu", "maafushi", "rotorua", "almaty", "petra",
      "dubai", "phuket", "reykjavik", "golden-circle", "scottish-highlands",
    ],
    nice: [
      "mago", "jang", "reiek",
      "shimla", "nainital", "binsar", "ranikhet", "bomdila", "engelberg", "boracay", "bohol", "langkawi",
      "amboseli-national-park",
    ],
  },
  family: {
    top: ["sentosa-island", "dubai", "abu-dhabi", "gold-coast", "interlaken", "kuala-lumpur", "phuket", "bali"],
    good: [
      "hong-kong", "macau", "tokyo", "paris", "amsterdam", "vienna", "munich", "lucerne", "interlaken", "engelberg",
      "sydney", "melbourne", "colombo", "kandy", "bangkok", "pattaya", "danang", "phu-quoc", "port-louis",
    ],
  },
  romance: {
    top: [
      "paris", "venice", "santorini", "lake-como", "positano", "amalfi", "capri", "bruges", "salzburg", "prague",
      "vienna", "florence", "udaipur", "bali", "male", "mahe-island", "praslin-island", "la-digue-island", "dubai",
    ],
    good: [
      "lucerne", "interlaken", "zermatt", "montreux", "cinque-terre", "sorrento", "nice", "cannes", "monaco",
      "budapest", "cesky-krumlov", "hallstatt", "kyoto", "srinagar", "shimla", "manali", "ooty", "munnar", "alleppey",
      "coorg", "jaisalmer", "jaipur", "krabi", "koh-samui", "langkawi", "mykonos", "rome", "barcelona", "seville",
      "granada", "lisbon", "porto", "edinburg", "rovaniemi", "reykjavik",
    ],
  },
  honeymoon: {
    top: [
      "santorini", "male", "maafushi", "mahe-island", "praslin-island", "la-digue-island", "bali", "paris", "venice",
      "positano", "capri", "lake-como", "interlaken", "zermatt", "udaipur", "havelock-island", "bangaram",
      "kavaratti", "port-louis", "koh-samui", "phuket", "krabi", "dubai",
    ],
    good: [
      "lucerne", "montreux", "amalfi", "cinque-terre", "nice", "cannes", "monaco", "mykonos", "ibiza", "salzburg",
      "hallstatt", "prague", "vienna", "budapest", "bruges", "srinagar", "gulmarg", "manali", "shimla", "ooty",
      "munnar", "alleppey", "coorg", "jaisalmer", "jaipur", "north-goa", "south-goa", "langkawi", "boracay",
      "el-nido", "phu-quoc", "nadi", "sydney", "queenstown", "rovaniemi", "reykjavik", "kyoto",
    ],
  },
  friends: {
    top: [
      "north-goa", "south-goa", "pattaya", "phuket", "bangkok", "ibiza", "mykonos", "barcelona", "berlin", "prague",
      "amsterdam", "budapest", "macau", "hong-kong", "dubai", "sentosa-island", "bali", "kuala-lumpur",
    ],
    good: [
      "manali", "kasol", "leh", "krabi", "koh-samui", "boracay", "cebu", "hochiminh", "danang", "istanbul", "lisbon",
      "porto", "madrid", "vienna", "london", "dublin", "edinburg", "cologne", "munich", "hamburg", "rome", "milan",
      "cairns", "gold-coast", "sydney", "melbourne", "tokyo", "seol", "busan", "male", "maafushi", "marbella",
      "mallorca",
    ],
  },
  easy: {
    top: [
      "lucerne", "interlaken", "vienna", "salzburg", "prague", "budapest", "paris", "amsterdam", "dubai", "abu-dhabi",
      "kuala-lumpur", "colombo", "kandy", "bali", "udaipur", "jaipur", "agra", "cochin", "munnar", "alleppey",
      "mysuru", "ooty", "shimla", "srinagar", "dharamshala",
    ],
    good: [
      "thimphu", "paro", "punakha", "kathmandu", "pokhara", "bangkok", "pattaya", "phuket", "hong-kong", "tokyo",
      "kyoto", "london", "edinburg", "rome", "florence", "venice", "athens", "santorini", "istanbul", "cappadocia",
      "amman", "petra", "muscat", "cairo", "luxor", "cape-town", "port-louis", "coorg", "kodaikanal", "gangtok",
      "darjeeling", "manali", "nainital",
    ],
  },
  budget: { top: ["bangkok", "pattaya", "phuket", "ha-noi", "hochiminh", "danang", "kuala-lumpur", "penang", "bali", "kathmandu", "pokhara", "colombo", "kandy", "tbilisi", "baku", "almaty", "bishkek", "samarkand", "tashkent", "budapest", "prague", "krakow", "warsaw", "istanbul"], good: ["batumi", "sheki", "luang-prabang", "vientiane", "phnom-penh", "angkor-wat", "cebu", "manila", "amman", "cairo", "luxor", "thimphu", "paro", "north-goa", "south-goa", "leh", "manali", "gangtok"] },
  culture: {
    top: [
      "rome", "florence", "venice", "athens", "istanbul", "cairo", "luxor", "petra", "kyoto", "beijing", "xian",
      "agra", "jaipur", "jodhpur", "udaipur", "jaisalmer", "varanasi", "khajuraho", "angkor-wat", "samarkand",
      "vienna", "prague", "paris", "london", "st-petersburg", "moscow", "krakow", "seville", "granada", "cordoba",
      "madurai", "mysuru", "bhubaneswar", "gwalior", "bikaner", "chittorgarh",
    ],
    good: [
      "howrah", "nalanda", "rajgir", "bodh-gaya", "patna", "kurukshetra", "panipat", "old-delhi", "new-delhi", "agartala", "unakoti", "kohima", "khonoma", "longwa", "mon", "imphal", "aizawl", "moirang", "chandannagore", "nabadwip", "mokokchung", "bishnupur",
      "lucknow", "hyderabad", "amritsar", "ajmer-and-pushkar", "mandu", "sanchi", "mumbai", "kolkata", "ahmedabad",
      "kutna-hora", "cesky-krumlov", "budapest", "lisbon", "porto", "toledo", "siena", "pisa", "naples", "bologna",
      "verona", "heidelberg", "dresden", "bruges", "ghent", "edinburg", "oxford", "cambridge", "bath", "york",
      "tbilisi", "baku", "yogyakarta", "luang-prabang", "hiroshima-and-nagasaki", "nara-and-nagoya", "gyeongju",
      "jeonju",
    ],
  },
  food: {
    top: [
      "bologna", "naples", "florence", "milan", "rome", "san-sebastian", "barcelona", "lyon", "paris", "tokyo",
      "osaka", "kyoto", "bangkok", "ha-noi", "hochiminh", "penang", "istanbul", "tbilisi", "lucknow", "amritsar",
      "hyderabad", "kolkata", "mumbai", "jaipur", "madurai", "cochin", "seol",
    ],
    good: [
      "agra", "ahmedabad", "indore", "varanasi", "chandigarh", "udaipur", "mysuru", "bengaluru", "panaji",
      "north-goa", "hong-kong", "macau", "kuala-lumpur", "bali", "danang", "sicily", "palermo", "seville", "lisbon",
      "porto", "valencia", "malaga", "bordeaux", "avignon", "marseille", "brussels", "bruges", "vienna", "budapest",
      "baku", "amman", "dubai", "busan", "jeonju", "beijing", "shanghai", "xian",
    ],
  },
  city: {
    top: [
      "dubai", "hong-kong", "macau", "bangkok", "kuala-lumpur", "tokyo", "seol", "shanghai", "beijing", "istanbul",
      "london", "paris", "milan", "abu-dhabi", "sydney", "melbourne", "moscow", "st-petersburg", "berlin",
      "amsterdam", "barcelona", "madrid", "rome", "vienna", "mumbai",
    ],
    good: [
      "sentosa-island", "pattaya", "penang", "osaka", "busan", "frankfurt", "munich", "hamburg", "cologne",
      "dusseldorf", "brussels", "antwerp", "prague", "budapest", "warsaw", "lisbon", "porto", "valencia", "malaga",
      "venice", "florence", "athens", "muscat", "cairo", "cape-town", "johannesburg", "nairobi", "auckland",
      "brisbane", "gold-coast", "kolkata", "bengaluru", "hyderabad", "chandigarh", "ahmedabad",
    ],
  },
  luxury: {
    top: [
      "dubai", "abu-dhabi", "monaco", "cannes", "st-moritz", "zermatt", "male", "mahe-island", "praslin-island",
      "santorini", "mykonos", "capri", "positano", "lake-como", "paris", "udaipur", "jaipur", "hong-kong", "tokyo",
    ],
    good: [
      "nice", "venice", "florence", "rome", "milan", "lucerne", "interlaken", "montreux", "geneva", "ibiza",
      "marbella", "mallorca", "bali", "phuket", "koh-samui", "maafushi", "ras-al-khaimah", "sharjah", "muscat",
      "cape-town", "sydney", "queenstown", "jodhpur", "jaisalmer", "ranthambore", "kaziranga", "masaimara",
    ],
  },
};

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

/** The styleScores key variants the destination files use for the same idea. */
const KEY_ALIASES: Record<string, string[]> = {
  "senior travelers": ["senior travelers", "senior travellers"],
  "family with young children": ["family with young children", "young children"],
};

function readKey(scores: Record<string, number>, key: string): number | undefined {
  for (const k of KEY_ALIASES[key] ?? [key]) if (typeof scores[k] === "number") return scores[k];
  return undefined;
}

/** Weighted mean of the keys a theme reads, or null when none are present. */
function blend(scores: Record<string, number>, keys: Record<string, number>): number | null {
  let sum = 0;
  let weight = 0;
  for (const [key, w] of Object.entries(keys)) {
    const v = readKey(scores, key);
    if (v === undefined) continue;
    sum += v * w;
    weight += w;
  }
  return weight ? sum / weight : null;
}

type FloorMap = Map<ThemeId, Map<string, number>>;

/** `theme -> placeId -> floor` from the shortlists; the highest tier a place appears in wins. */
function buildFloors(): FloorMap {
  const out: FloorMap = new Map();
  for (const [theme, tiers] of Object.entries(SHORTLISTS) as [ThemeId, Tiers][]) {
    const m = new Map<string, number>();
    for (const tier of ["nice", "good", "top"] as const) {
      for (const id of tiers[tier] ?? []) m.set(id, TIER_SCORE[tier]);
    }
    out.set(theme, m);
  }
  return out;
}
const FLOORS = buildFloors();

/** Every place id any shortlist mentions, for the catalogue-integrity test. */
export function shortlistedIds(): string[] {
  return [...new Set(Object.values(SHORTLISTS).flatMap((t) => [...(t.top ?? []), ...(t.good ?? []), ...(t.nice ?? [])]))];
}

/** Per-theme shortlist floor for a place, or null if it is on none. */
export function shortlistFloor(theme: ThemeId, placeId: string): number | null {
  return FLOORS.get(theme)?.get(placeId) ?? null;
}

/**
 * Many places (every Swiss and German city, most of France) have a destination file with no suitability table, so
 * their own scores are empty. Rather than score them as a flat 50 — which ranks Zurich below a Kenyan lodge on
 * every theme — they borrow the average of their country's scored places, then their region's.
 */
export type ScoreContext = {
  scoresFor(placeId: string): Record<string, number> | null;
};

const contexts = new WeakMap<CoreBundle, ScoreContext>();

export function scoreContext(core: CoreBundle): ScoreContext {
  const hit = contexts.get(core);
  if (hit) return hit;

  const summaryById = new Map<string, PlaceSummary>(core.placeSummaries.map((s) => [s.placeId, s]));
  const countryOf = new Map(core.places.map((p) => [p.id, p.countryId]));
  const regionOfCountry = new Map(core.countries.map((c) => [c.id, c.regionId]));

  const mean = (rows: Record<string, number>[]): Record<string, number> => {
    const sums: Record<string, { s: number; n: number }> = {};
    for (const row of rows) {
      for (const [k, v] of Object.entries(row)) {
        const e = (sums[k] ??= { s: 0, n: 0 });
        e.s += v;
        e.n += 1;
      }
    }
    return Object.fromEntries(Object.entries(sums).map(([k, { s, n }]) => [k, s / n]));
  };

  const byCountry = new Map<string, Record<string, number>[]>();
  const byRegion = new Map<string, Record<string, number>[]>();
  for (const s of core.placeSummaries) {
    if (!Object.keys(s.styleScores).length) continue;
    const country = countryOf.get(s.placeId);
    if (!country) continue;
    (byCountry.get(country) ?? byCountry.set(country, []).get(country)!).push(s.styleScores);
    const region = regionOfCountry.get(country);
    if (region) (byRegion.get(region) ?? byRegion.set(region, []).get(region)!).push(s.styleScores);
  }
  const countryMean = new Map([...byCountry].map(([k, rows]) => [k, mean(rows)]));
  const regionMean = new Map([...byRegion].map(([k, rows]) => [k, mean(rows)]));

  const ctx: ScoreContext = {
    scoresFor(placeId) {
      const own = summaryById.get(placeId)?.styleScores;
      if (own && Object.keys(own).length) return own;
      const country = countryOf.get(placeId);
      const fromCountry = country ? countryMean.get(country) : undefined;
      if (fromCountry) return fromCountry;
      const region = country ? regionOfCountry.get(country) : undefined;
      return (region && regionMean.get(region)) || null;
    },
  };
  contexts.set(core, ctx);
  return ctx;
}

/**
 * How well a place suits one theme, 0–100.
 *
 * Scored themes take the better of the agent's shortlist floor and the destination
 * file's score (slightly discounted, and more so for a place no shortlist names). Shortlist themes use the floor alone; a place on no shortlist
 * gets a faint echo of its general nature/relaxation score so it can still turn up
 * as a last resort, but never outranks a listed one.
 */
export function themeFit(core: CoreBundle, theme: TripTheme, placeId: string): number {
  const floor = shortlistFloor(theme.id, placeId);
  const scores = scoreContext(core).scoresFor(placeId);
  if (theme.kind === "shortlist") {
    if (floor !== null) return floor;
    const echo = scores ? (blend(scores, { nature: 1, relaxation: 0.5, adventure: 0.3 }) ?? 0) : 0;
    return Math.min(40, echo * 0.4);
  }
  const data = scores && theme.keys ? blend(scores, theme.keys) : null;
  const base = data ?? 50;
  // The shortlist is the agent's judgement, the score is a machine's reading of a file —
  // and the files flatter some places (Johannesburg scores 99 for culture). So a listed
  // place keeps its floor whatever its file says, while an unlisted one is discounted:
  // it can still appear, but never above a place the agent would actually recommend.
  return floor !== null ? Math.max(floor, base * 0.9) : base * 0.8;
}

/** Mean fit across the chosen themes, so "pilgrimage + beach" favours places that are both. */
export function combinedFit(core: CoreBundle, themes: TripTheme[], placeId: string): number {
  if (!themes.length) return 50;
  return themes.reduce((sum, t) => sum + themeFit(core, t, placeId), 0) / themes.length;
}

/** Which of the chosen themes a place genuinely suits (so a card can say why). */
export function matchedThemes(core: CoreBundle, themes: TripTheme[], placeId: string): TripTheme[] {
  return themes.filter((t) => themeFit(core, t, placeId) >= (t.kind === "shortlist" ? TIER_SCORE.nice : 78));
}

// ---------------------------------------------------------------------------
// Season
// ---------------------------------------------------------------------------

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export type Season = {
  /** The place's own desirability score for the month, 0–100, or null if its file has none. */
  score: number | null;
  /** Plain-language verdict, or null when there is nothing to say. */
  verdict: "peak" | "good" | "shoulder" | "poor" | null;
  /** "Oct–Mar"; the months it is at its best, or null. */
  best: string | null;
};

/** Contiguous runs of the months within a few points of the place's best, as "Oct–Mar". */
export function bestMonths(overall: Record<string, number>): string | null {
  const vals = Array.from({ length: 12 }, (_, i) => overall[String(i + 1)]);
  if (vals.some((v) => typeof v !== "number")) return null;
  const top = Math.max(...(vals as number[]));
  const good = vals.map((v) => (v as number) >= top - 6);
  if (good.every(Boolean)) return "Year round";
  // Start the scan at a month that is not "good", so a run that wraps the year end (Oct–Mar) stays one run.
  const start = good.findIndex((g) => !g);
  const runs: [number, number][] = [];
  let cur: [number, number] | null = null;
  for (let step = 1; step <= 12; step++) {
    const i = (start + step) % 12;
    if (good[i]) {
      if (cur) cur[1] = i;
      else cur = [i, i];
    } else if (cur) {
      runs.push(cur);
      cur = null;
    }
  }
  if (cur) runs.push(cur);
  const longest = runs.sort((a, b) => ((b[1] - b[0] + 12) % 12) - ((a[1] - a[0] + 12) % 12))[0];
  if (!longest) return null;
  return longest[0] === longest[1] ? MONTH_SHORT[longest[0]] : `${MONTH_SHORT[longest[0]]}–${MONTH_SHORT[longest[1]]}`;
}

export function seasonFor(summary: PlaceSummary | undefined, month: number): Season {
  const overall = summary?.monthOverall ?? {};
  const score = typeof overall[String(month)] === "number" ? overall[String(month)] : null;
  if (score === null) return { score: null, verdict: null, best: null };
  const verdict = score >= 82 ? "peak" : score >= 68 ? "good" : score >= 52 ? "shoulder" : "poor";
  return { score, verdict, best: bestMonths(overall) };
}
