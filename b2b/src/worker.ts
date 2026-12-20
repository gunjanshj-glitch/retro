/**
 * The B2B API Worker (atlas-b2b). Wires the app to D1 and to the catalogue the consumer site already serves as
 * static assets, so a catalogue rebuild reaches partners without a B2B deploy. See b2b/docs/DESIGN.md.
 */
import type { CoreBundle, DestinationBundle, Route, VisaRule } from "@retro/core/atlas/schema";
import { createApp } from "./app";
import { D1Store } from "./d1-store";
import type { Catalogue } from "./types";

export type Env = {
  DB: D1Database;
  /** Where the compiled catalogue is served, e.g. https://retroholidays.in (its /atlas/... files). */
  ATLAS_ORIGIN: string;
  /** Optional: the consumer site's Worker over a service binding, used instead of the public origin. */
  ATLAS?: Fetcher;
  ENVIRONMENT?: string;
};

const TTL_MS = 60 * 60 * 1000;

/** Catalogue files, kept per isolate for an hour. */
function remoteCatalogue(env: Env): Catalogue {
  const memo = new Map<string, { at: number; value: Promise<unknown> }>();
  const get = <T,>(path: string): Promise<T> => {
    const hit = memo.get(path);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value as Promise<T>;
    const url = `${env.ATLAS_ORIGIN.replace(/\/$/, "")}/atlas/${path}`;
    const value = (env.ATLAS ? env.ATLAS.fetch(url) : fetch(url)).then(async (r) => {
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`catalogue ${path}: HTTP ${r.status}`);
      return r.json();
    });
    value.catch(() => memo.delete(path));
    memo.set(path, { at: Date.now(), value });
    return value as Promise<T>;
  };
  return {
    core: () => get<CoreBundle>("core.json"),
    routes: () => get<{ routes: Route[] }>("routes.json").then((r) => r.routes),
    visaRules: () => get<{ rules: VisaRule[] }>("visa.json").then((r) => r.rules),
    destination: (slug) => get<DestinationBundle | null>(`destinations/${encodeURIComponent(slug)}.json`),
  };
}

let app: ReturnType<typeof createApp> | null = null;

const worker = {
  fetch(request: Request, env: Env): Promise<Response> {
    app ??= createApp({ store: new D1Store(env.DB), catalogue: remoteCatalogue(env) });
    return app(request);
  },
};

export default worker;
