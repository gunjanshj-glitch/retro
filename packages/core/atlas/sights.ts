/**
 * Attractions the master catalogue lists as places, and the hubs it names after one of them.
 *
 * One source for every reader of the master's place names: the catalogue build (which keeps sights out of
 * `places`) and the destination content (whose groups and map pins come from the same names). Which places
 * are sights, and their hub, lives in content/dmc/transfers.json -> excursionPlaces.
 */
import { excursionPlaceIds } from "./engine/dmc";

/**
 * A hub the master names after one of its own attractions. Singapore's only stay in the master is "Sentosa
 * Island" (an island resort beside the city), with the city's sights listed around it; the rate card and the
 * destination file both cover Singapore city-wide. Keyed by place id, which stays as it was.
 */
export const HUB_NAMES: Record<string, string> = {
  "sentosa-island": "Singapore",
};

/** The id a master place name resolves to: lower case, accents dropped, words joined by hyphens. */
export function placeSlug(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, "-");
}

const SIGHTS = new Set(excursionPlaceIds());

/** True for an attraction listed by name as a place (Universal Studios, Vatican City). */
export function isSightName(name: string): boolean {
  return SIGHTS.has(placeSlug(name));
}

/** The name a traveller sees for a master place name: the hub's real name where the master names it after a sight. */
export function stayName(name: string): string {
  return HUB_NAMES[placeSlug(name)] ?? name;
}
