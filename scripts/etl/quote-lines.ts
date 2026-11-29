/**
 * Ad-hoc diagnostic: every priced line of one published package, land only, couple, 3 Star.
 * `tsx scripts/etl/quote-lines.ts "Thailand" [adults]`. Not part of the build.
 */
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { generateQuotation, STYLE_FOR_TRAVELLER } from "@retro/core/atlas/engine";
import { QuoteRequest } from "@retro/core/atlas/engine/types";
import type { CoreBundle, DestinationBundle, Route, VisaRule } from "@retro/core/atlas/schema";
const OUT = path.join("public", "atlas");
const core = JSON.parse(readFileSync(path.join(OUT, "core.json"), "utf8")) as CoreBundle;
const routes = (JSON.parse(readFileSync(path.join(OUT, "routes.json"), "utf8")) as { routes: Route[] }).routes;
const visaRules = (JSON.parse(readFileSync(path.join(OUT, "visa.json"), "utf8")) as { rules: VisaRule[] }).rules;
const wanted = (process.argv[2] ?? "Kerala").toLowerCase();
const adults = Number(process.argv[3] ?? 2);
const pkg = core.packages.find((p) => p.name.toLowerCase().includes(wanted));
if (!pkg) throw new Error("no pkg");
const bundles = new Map<string, DestinationBundle>();
for (const id of pkg.placeIds) { const f = path.join(OUT, "destinations", `${id}.json`); if (existsSync(f)) bundles.set(id, JSON.parse(readFileSync(f, "utf8"))); }
const request = QuoteRequest.parse({ placeIds: pkg.placeIds, nights: pkg.nights, startDate: "2027-01-12", adults, childAges: [], travellerType: "couple", tripStyle: STYLE_FOR_TRAVELLER.couple, nationality: "IND", departureCity: "CCU", hotelStar: "3 Star", hotelZone: "Central", carrier: "LCC", cabin: "Economy", mealPlan: "breakfast", food: "no-preference", pace: "balanced", includeVisa: true, includeInsurance: false, includeFlight: false });
const q = generateQuotation(request, { core, routes, visaRules, bundles, ignorePackageFloor: true });
console.log(pkg.name, pkg.nights, "N  published", pkg.priceFromInr, " pp", q.totals.perPerson, " total", q.totals.total);
for (const l of q.lineItems) console.log(`${l.component.padEnd(20)} ${String(l.quantity).padStart(5)} x ${String(l.unitPriceInr).padStart(7)} = ${String(l.totalInr).padStart(8)}  ${l.source.padEnd(9)} ${l.label} | ${l.detail.slice(0,90)}`);
console.log(q.totals);
