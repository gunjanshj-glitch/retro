/**
 * Catalogue endpoints: regions, places (as a list or GeoJSON), one place in detail, and packages. Only places the
 * planner can quote are listed: whole-country containers and places without coordinates are left out.
 */
import type { CoreBundle } from "@retro/core/atlas/schema";
import { containerPlaceIds } from "@retro/core/atlas/engine/bounds";
import { dayTripNeighbours, workbookRoadMinutesCached } from "@retro/core/atlas/engine/daytrips";
import { Problem } from "./http";
import type { Catalogue, Partner } from "./types";

type Place = CoreBundle["places"][number];

const MAX_LIMIT = 500;

function regionOfPlace(core: CoreBundle) {
  const regionOfCountry = new Map(core.countries.map((c) => [c.id, c.regionId]));
  return (p: Place) => regionOfCountry.get(p.countryId) ?? "";
}

/** The places a partner may see: quotable, located, and inside its allowed regions. */
export function visiblePlaces(core: CoreBundle, partner: Partner): Place[] {
  const containers = containerPlaceIds(core);
  const regionOf = regionOfPlace(core);
  return core.places.filter(
    (p) =>
      !containers.has(p.id) &&
      p.lat != null &&
      p.lon != null &&
      (!partner.allowedRegions.length || partner.allowedRegions.includes(regionOf(p))),
  );
}

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

export function placeSummary(core: CoreBundle, p: Place) {
  const country = core.countries.find((c) => c.id === p.countryId);
  const state = p.stateId ? core.states.find((s) => s.id === p.stateId) : undefined;
  const summary = core.placeSummaries.find((s) => s.placeId === p.id);
  return {
    id: p.id,
    name: p.name,
    country: country ? { id: country.id, name: country.name } : null,
    region: country?.regionId ?? null,
    state: state ? { id: state.id, name: state.name } : null,
    lat: p.lat,
    lon: p.lon,
    island: p.island ?? null,
    hasContent: p.hasContent,
    nights: summary ? { min: summary.minNights, ideal: summary.idealNights, max: summary.maxNights } : null,
    packages: core.packages.filter((k) => k.placeIds.includes(p.id)).map((k) => k.id),
  };
}

function filterPlaces(core: CoreBundle, partner: Partner, url: URL): Place[] {
  const region = url.searchParams.get("region");
  const country = url.searchParams.get("country");
  const q = url.searchParams.get("q");
  const content = url.searchParams.get("hasContent");
  const regionOf = regionOfPlace(core);
  let places = visiblePlaces(core, partner);
  if (region) places = places.filter((p) => regionOf(p) === region);
  if (country) places = places.filter((p) => p.countryId === country);
  if (content === "true") places = places.filter((p) => p.hasContent);
  if (q) {
    const needle = fold(q);
    places = places.filter((p) => fold(p.name).includes(needle));
  }
  return places.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export async function listRegions(catalogue: Catalogue, partner: Partner) {
  const core = await catalogue.core();
  const places = visiblePlaces(core, partner);
  const count = new Map<string, number>();
  for (const p of places) count.set(p.countryId, (count.get(p.countryId) ?? 0) + 1);
  const countries = core.countries.filter((c) => !c.isCluster && count.get(c.id));
  return {
    regions: core.regions
      .map((r) => ({
        id: r.id,
        name: r.name,
        countries: countries.filter((c) => c.regionId === r.id).map((c) => ({ id: c.id, name: c.name, iso3: c.iso3, places: count.get(c.id) ?? 0 })),
      }))
      .filter((r) => r.countries.length),
    catalogueVersion: core.generatedAt,
  };
}

export async function listPlaces(catalogue: Catalogue, partner: Partner, url: URL) {
  const core = await catalogue.core();
  const all = filterPlaces(core, partner, url);
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number(url.searchParams.get("limit") ?? 100) || 100));
  const cursor = url.searchParams.get("cursor");
  const offset = cursor ? Number(atob(cursor)) || 0 : 0;
  const page = all.slice(offset, offset + limit);
  const next = offset + limit < all.length ? btoa(String(offset + limit)) : null;
  return { places: page.map((p) => placeSummary(core, p)), total: all.length, nextCursor: next, catalogueVersion: core.generatedAt };
}

export async function placesGeoJson(catalogue: Catalogue, partner: Partner, url: URL) {
  const core = await catalogue.core();
  return {
    type: "FeatureCollection",
    features: filterPlaces(core, partner, url).map((p) => {
      const s = placeSummary(core, p);
      return {
        type: "Feature",
        id: p.id,
        geometry: { type: "Point", coordinates: [p.lon, p.lat] },
        properties: { id: p.id, name: p.name, country: s.country?.name ?? null, region: s.region, hasContent: p.hasContent, packages: s.packages.length },
      };
    }),
  };
}

export async function getPlace(catalogue: Catalogue, partner: Partner, id: string) {
  const core = await catalogue.core();
  const place = visiblePlaces(core, partner).find((p) => p.id === id);
  if (!place) throw new Problem(404, "place-not-found", "No such place", `"${id}" is not a place you can quote. GET /v1/places lists them.`);
  const bundle = await catalogue.destination(place.slug);
  const summary = core.placeSummaries.find((s) => s.placeId === id);
  const months = summary?.monthWeather ?? {};
  const best = Object.entries(months)
    .filter(([, score]) => Number(score) >= 75)
    .map(([m]) => Number(m))
    .sort((a, b) => a - b);
  const routes = await catalogue.routes();
  const nearby = dayTripNeighbours(core, workbookRoadMinutesCached(routes), place, {
    pace: "balanced",
    youngChildren: false,
    tripPlaceIds: new Set([id]),
  });
  return {
    ...placeSummary(core, place),
    description: bundle?.destination?.shortDescription ?? null,
    bestMonths: best,
    outings: (bundle?.clusters ?? []).map((c) => ({
      id: c.id,
      name: c.name,
      hours: c.durationHours,
      walking: c.walkingIntensity,
      sights: c.attractions,
    })),
    dayTrips: nearby.map((n) => ({ placeId: n.place.id, name: n.place.name, driveMinutes: n.drive.minutes, driveSource: n.drive.source })),
    catalogueVersion: core.generatedAt,
  };
}

export async function listPackages(catalogue: Catalogue, partner: Partner, url: URL) {
  const core = await catalogue.core();
  const region = url.searchParams.get("region");
  const allowed = (r: string) => !partner.allowedRegions.length || partner.allowedRegions.includes(r);
  return {
    packages: core.packages
      .filter((k) => allowed(k.regionId) && (!region || k.regionId === region))
      .map((k) => ({
        id: k.id,
        name: k.name,
        region: k.regionId,
        countries: k.countryIds,
        places: k.placeIds,
        nights: k.nights,
        fromPriceInr: k.priceFromInr,
        includesFlight: k.priceIncludesFlight,
      })),
    catalogueVersion: core.generatedAt,
  };
}
