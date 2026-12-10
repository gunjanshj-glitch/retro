"use client";

/**
 * Photos of the outings and stops in a trip, loaded per stop from public/atlas/photos/<placeId>.json (built by
 * `npm run fetch-activity-photos`). Each is a Wikimedia thumbnail matched to the attraction within 45 km of our
 * pin for the stop, with its photographer and licence. A stop with no file simply has no photos.
 */
import { useEffect, useState } from "react";

export type TripPhoto = {
  src: string;
  title: string;
  credit: string;
  license: string;
  /** Where the photo came from; photos from the first Wikipedia-only run have none and are Wikimedia Commons. */
  source?: string;
  /** True when this is the stop's photo standing in for an outing that has none of its own. */
  fallback?: boolean;
};
type PlacePhotos = Record<string, TripPhoto>;

const cache = new Map<string, Promise<PlacePhotos>>();

function load(placeId: string): Promise<PlacePhotos> {
  let p = cache.get(placeId);
  if (!p) {
    p = fetch(`/atlas/photos/${encodeURIComponent(placeId)}.json`)
      .then((r) => (r.ok ? (r.json() as Promise<PlacePhotos>) : {}))
      .catch(() => ({}));
    cache.set(placeId, p);
  }
  return p;
}

export type PhotoLookup = {
  /** The photo for an outing, by its cluster id. */
  forCluster: (clusterId: string | null | undefined) => TripPhoto | null;
  /** The photo for a stop. */
  forPlace: (placeId: string) => TripPhoto | null;
};

export function useTripPhotos(placeIds: string[]): PhotoLookup {
  const key = [...new Set(placeIds)].sort().join(",");
  const [byPlace, setByPlace] = useState<Record<string, PlacePhotos>>({});
  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    const ids = key.split(",");
    Promise.all(ids.map((id) => load(id).then((p) => [id, p] as const))).then((pairs) => {
      if (!cancelled) setByPlace((prev) => ({ ...prev, ...Object.fromEntries(pairs) }));
    });
    return () => {
      cancelled = true;
    };
  }, [key]);

  return {
    forCluster: (clusterId) => {
      if (!clusterId) return null;
      for (const photos of Object.values(byPlace)) if (photos[clusterId]) return photos[clusterId];
      return null;
    },
    forPlace: (placeId) => byPlace[placeId]?.place ?? null,
  };
}
