/**
 * Browsing the catalogue by region → country (or Indian state) → place, and what a place's screen shows.
 * Pure: reads the on-device catalogue only, so it works offline and is tested against the real build.
 */
import type { CoreBundle, DestinationBundle, Package, Place } from "@retro/core/atlas/schema";
import { fixSpelling, readableAreaName } from "@retro/core/display-names";

export type RegionSummary = { id: string; name: string; places: number; countries: number; packages: number };

export function regionSummaries(core: CoreBundle): RegionSummary[] {
  const regionOf = new Map(core.countries.map((c) => [c.id, c.regionId]));
  return core.regions
    .map((r) => {
      const places = core.places.filter((p) => regionOf.get(p.countryId) === r.id);
      return {
        id: r.id,
        name: r.name,
        places: places.length,
        countries: new Set(places.map((p) => p.countryId)).size,
        packages: core.packages.filter((p) => p.regionId === r.id).length,
      };
    })
    .filter((r) => r.places > 0);
}

export type PlaceGroup = { id: string; name: string; places: Place[] };

/**
 * A region's places, grouped by country; a region of one country (India) is grouped by state instead, since a
 * single "India" heading over 200 places helps nobody. Groups and places are alphabetical.
 */
export function regionGroups(core: CoreBundle, regionId: string): PlaceGroup[] {
  const countries = core.countries.filter((c) => c.regionId === regionId);
  const countryIds = new Set(countries.map((c) => c.id));
  const places = core.places.filter((p) => countryIds.has(p.countryId));
  const byState = new Set(places.map((p) => p.countryId)).size === 1 && places.some((p) => p.stateId);
  const name = new Map<string, string>([...core.countries.map((c) => [c.id, c.name] as const), ...core.states.map((s) => [s.id, s.name] as const)]);
  const groups = new Map<string, Place[]>();
  for (const p of places) {
    const key = byState ? (p.stateId ?? p.countryId) : p.countryId;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  return [...groups.entries()]
    .map(([id, list]) => ({ id, name: fixSpelling(name.get(id) ?? id), places: list.sort((a, b) => a.name.localeCompare(b.name)) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export type PlaceProfile = {
  place: Place;
  where: string;
  summary: string | null;
  nights: { min: number | null; ideal: number | null; max: number | null };
  bestMonths: string[];
  outings: { id: string; name: string; hours: number; attractions: string[] }[];
  packages: Package[];
};

export function placeProfile(core: CoreBundle, place: Place, bundle: DestinationBundle | null): PlaceProfile {
  const country = core.countries.find((c) => c.id === place.countryId);
  const state = place.stateId ? core.states.find((s) => s.id === place.stateId) : undefined;
  const d = bundle?.destination ?? null;
  const months = (bundle?.months ?? []).filter((m) => m.overall != null).sort((a, b) => (b.overall ?? 0) - (a.overall ?? 0) || a.month - b.month);
  const top = months.length ? months[0].overall ?? 0 : 0;
  // Months within a whisker of the best, in calendar order, at most four.
  const best = months.filter((m) => (m.overall ?? 0) >= top - 0.5).slice(0, 4).sort((a, b) => a.month - b.month).map((m) => MONTHS[m.month - 1]);
  const outings = (bundle?.clusters ?? [])
    .filter((c) => !c.dayTrip)
    .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))
    .map((c) => ({ id: c.id, name: readableAreaName(c.name), hours: c.durationHours, attractions: c.attractions.map(fixSpelling) }));
  return {
    place,
    where: fixSpelling([state?.name, country?.name].filter(Boolean).join(", ")),
    summary: d?.shortDescription ?? d?.agentSummary ?? null,
    nights: { min: d?.minNights ?? null, ideal: d?.idealNights ?? null, max: d?.maxNights ?? null },
    bestMonths: best,
    outings,
    packages: core.packages.filter((p) => p.placeIds.includes(place.id)).sort((a, b) => a.priceFromInr - b.priceFromInr),
  };
}

export const hoursLabel = (h: number) => (h >= 8 ? "Full day" : h >= 6 ? "Most of a day" : h >= 4 ? "Half day" : h === 1 ? "1 hour" : `${h} hours`);
