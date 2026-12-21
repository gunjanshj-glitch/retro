/**
 * Spelling fixes for place and country names as travellers see them.
 *
 * The catalogue data now uses the standard spellings, but text saved before
 * the correction (trip requests, quote snapshots, cached catalogue files)
 * still carries the old ones ("Hungery", "Linchestine"). This keeps that
 * older text reading correctly, and shows "Czech" as "Czechia".
 */
const FIXES: Record<string, string> = {
  Hungery: "Hungary",
  Linchestine: "Liechtenstein",
  Kyrgisthan: "Kyrgyzstan",
  Phillipines: "Philippines",
  Seol: "Seoul",
  Masaimara: "Maasai Mara",
  Scandinivia: "Scandinavia",
  Czech: "Czechia",
  // The catalogue's "Nile" is the Aswan-Luxor river cruise, a stay on board, not the river.
  Nile: "Nile Cruise",
};

export function displayName(name: string): string {
  return FIXES[name.trim()] ?? name;
}

// "Czech" stays as written inside sentences ("Czech Republic", "Czech cuisine");
// only the bare country name is renamed.
const IN_TEXT = Object.keys(FIXES).filter((k) => k !== "Czech" && k !== "Nile");
const WORDS = new RegExp(`\\b(${IN_TEXT.join("|")})\\b`, "g");

/** The same fixes applied to whole words inside running text (taglines, place lists). */
export function fixSpelling(text: string): string {
  return text.replace(WORDS, (w) => FIXES[w] ?? w);
}

// ---------------------------------------------------------------------------
// Outing titles
// ---------------------------------------------------------------------------

/** Kept in capitals when an all-caps outing name is re-cased. Words with no vowel (CBD, MG, SK) are kept too. */
const ACRONYMS = new Set(["UNESCO", "ISKCON", "WWII", "IIT", "HPTDC", "DMZ", "VDNH", "MCG", "CST", "KRS", "JBR", "GDR", "TV", "NH2", "D1", "D2", "D56", "II", "III", "IV", "VI", "UAE", "USA", "UK", "ATV", "UTV", "BBQ", "IMAX"]);
const SMALL = new Set(["and", "of", "the", "to", "at", "in", "on", "by", "for", "a", "an", "or", "with", "via", "from", "de", "la", "le", "du", "des", "del", "di", "da"]);

function caseWord(word: string, first: boolean): string {
  if (!/\p{Lu}/u.test(word)) return word;
  if (/^\d+\p{Lu}+$/u.test(word) && !ACRONYMS.has(word)) return word.toLowerCase(); // 40KM → 40km, 130TH → 130th
  if (ACRONYMS.has(word) || (word.length > 1 && !/[AEIOUYÁÉÍÓÚÀÈÌÒÙÂÊÎÔÛÄËÏÖÜÅØÆŒ]/u.test(word))) return word;
  const lower = word.toLowerCase();
  if (!first && SMALL.has(lower)) return lower;
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/**
 * An outing's name as shown to people. Most destination files write cluster names in capitals ("MUNNAR TOWN CORE",
 * "TEA GARDENS / ESTATE BELT"); those are re-cased ("Munnar Town Core", "Tea Gardens / Estate Belt"). A name that
 * already has lower-case letters is the author's choice and is left alone. The raw name stays in the data, where
 * matching rules read it.
 */
export function outingTitle(name: string): string {
  if (/\p{Ll}/u.test(name) || !/\p{Lu}{2}/u.test(name)) return fixSpelling(name);
  let first = true;
  const out = name.replace(/[\p{L}\p{N}]+(?:['’]\p{L}+)?/gu, (token) => {
    const [base, poss] = token.split(/(?=['’])/);
    const cased = caseWord(base, first) + (poss ? poss.toLowerCase() : "");
    first = false;
    return cased;
  });
  return fixSpelling(out);
}

/**
 * A destination file's area name as a customer reads it: the internal suffix dropped and capitals re-cased
 * ("WASKADUWA BEACH CORE" → "Waskaduwa Beach", "CASTLE AND MONASTERY QUARTER" → "Castle and Monastery Quarter").
 * The engine names every area outing with this, so the quote, emails and the phone's place screen agree.
 */
export function readableAreaName(name: string): string {
  return outingTitle(name.replace(/\s+(CORE|ZONE|CLUSTER)\s*$/i, "").trim());
}
