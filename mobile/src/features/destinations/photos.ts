import { useQuery } from "@tanstack/react-query";
import { SITE_URL } from "@/lib/env";

/** Same file the website reads: public/atlas/photos/<placeId>.json; "place" is the cover, the rest per outing. */
export type PlacePhoto = { src: string; title: string; credit: string; license: string };

export function usePlacePhotos(placeId: string | undefined) {
  return useQuery({
    queryKey: ["place-photos", placeId],
    enabled: Boolean(placeId),
    staleTime: 24 * 3600_000,
    queryFn: async (): Promise<Record<string, PlacePhoto>> => {
      const r = await fetch(`${SITE_URL}/atlas/photos/${encodeURIComponent(placeId!)}.json`);
      return r.ok ? ((await r.json()) as Record<string, PlacePhoto>) : {};
    },
  });
}

export const photoUrl = (p: PlacePhoto | undefined) => (p ? `${SITE_URL}${p.src}` : null);
