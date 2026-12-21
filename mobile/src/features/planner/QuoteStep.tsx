import { useMemo, useState, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { allocateMarkup, COMPONENT_LABEL } from "@retro/core/quote-pricing";
import type { Quotation, QuoteRequest } from "@retro/core/atlas/engine/types";
import { formatDuration } from "@retro/core/atlas/engine/text";
import { inr, shortDate } from "@/lib/format";
import { Card, Text } from "@/ui";
import { radius, space, useTheme } from "@/theme";
import { usePlanner } from "./state";

/**
 * The priced trip: route, money, day by day, add-ons. Edits the planner's draft by default; the staff quote editor
 * passes its own request and patch so the same screen edits a traveller's quote.
 */
export function QuoteView({ quote, pending, request: given, patch: givenPatch, header = true, before }: {
  quote: Quotation;
  pending: boolean;
  request?: QuoteRequest;
  patch?: (p: Partial<QuoteRequest>) => void;
  header?: boolean;
  /** Shown first inside the scroll (the staff editor's trip controls). */
  before?: ReactNode;
}) {
  const c = useTheme();
  const planner = usePlanner();
  const request = given ?? planner.request;
  const patch = givenPatch ?? planner.patch;
  const [open, setOpen] = useState<number | null>(1);
  const nights = quote.stays.reduce((a, s) => a + s.nights, 0);

  // Contingency and the agency's margin are never shown as lines of their own: they are folded into each category (same rule as the website).
  const split = useMemo(() => {
    const hidden = quote.totals.contingency + quote.totals.agentMarkup;
    const base = new Map<string, number>();
    for (const i of quote.lineItems) base.set(i.component, (base.get(i.component) ?? 0) + i.totalInr);
    const share = allocateMarkup(base, hidden);
    return [...base.entries()].map(([k, v]) => ({ key: k, label: COMPONENT_LABEL[k] ?? k, amount: Math.round(v + (share.get(k) ?? 0)) })).sort((a, b) => b.amount - a.amount);
  }, [quote]);

  const excluded = new Set(request.excludedActivityCodes);
  const warnings = quote.warnings.filter((w) => w.audience === "traveller");
  const toggleActivity = (code: string) =>
    patch({ excludedActivityCodes: excluded.has(code) ? request.excludedActivityCodes.filter((x) => x !== code) : [...request.excludedActivityCodes, code] });
  // An add-on is pinned by its outing id, which is what the engine plans from (a day trip has no rate code of its own).
  const addSuggestion = (s: Quotation["suggestions"][number]) => {
    if (s.clusterId) patch({ pinnedClusterIds: [...new Set([...request.pinnedClusterIds, s.clusterId])] });
    else if (s.code) patch({ addedActivityCodes: [...request.addedActivityCodes, s.code] });
  };
  const outingIdeas = quote.suggestions.filter((s) => !s.dayTrip).slice(0, 5);
  const dayTripIdeas = quote.suggestions.filter((s) => s.dayTrip);
  // The route, the same for one stop or several: where the trip starts, each stop with its nights, where it ends.
  const stops = quote.stays.filter((s, i, all) => i === 0 || s.placeId !== all[i - 1].placeId);
  const way = (code: string | undefined, kind?: string) => (code ? `${kind === "rail" ? "Arrive by train" : "Arrive"} · ${code}` : null);
  const entry = quote.gateways ? way(quote.gateways.arrival.iata) : quote.portOfEntry ? way(quote.portOfEntry.code, quote.portOfEntry.kind) : null;

  return (
    <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.lg, paddingBottom: 140, opacity: pending ? 0.55 : 1 }}>
      {before}
      {header ? <View style={{ gap: space.xs }}>
        <Text variant="label" color={c.accent}>Your estimate</Text>
        <Text variant="title" accessibilityLabel={`Total ${inr(quote.totals.total)}`}>{inr(quote.totals.total)}</Text>
        <Text dim>{inr(quote.totals.perPerson)} per person · {quote.pax.total} traveller{quote.pax.total > 1 ? "s" : ""} · {nights} nights</Text>
        <Text variant="small" dim>This is an estimate from our pricing engine. Our team checks availability and confirms the final price before you pay anything.</Text>
      </View> : null}

      {warnings.map((w, i) => (
        <Card key={i}><Text variant="small" color={w.level === "warning" ? c.danger : c.textDim}>{w.message}</Text></Card>
      ))}

      <View style={{ gap: space.sm }}>
        <Text variant="heading">Your route</Text>
        <Card>
          {entry ? <Text variant="small" dim>{entry}</Text> : null}
          {stops.map((st, i) => (
            <View key={`${st.placeId}-${i}`} style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 6 }}>
              <Text>{i + 1}. {st.placeName}</Text>
              <Text dim>{st.nights} night{st.nights === 1 ? "" : "s"}</Text>
            </View>
          ))}
          <Text variant="small" dim>{stops.length === 1 ? "One stop for the whole stay" : `${stops.length} stops, in this order`} · back home to {quote.gateways?.home.code ?? request.departureCity}</Text>
        </Card>
      </View>

      <View style={{ gap: space.sm }}>
        <Text variant="heading">Where the money goes</Text>
        <Card>
          {split.map((row) => (
            <View key={row.key} style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 6 }}>
              <Text>{row.label}</Text>
              <Text style={{ fontVariant: ["tabular-nums"] }}>{inr(row.amount)}</Text>
            </View>
          ))}
          {quote.totals.salesVat > 0 ? (
            <View style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 6 }}>
              <Text dim>GST</Text>
              <Text dim style={{ fontVariant: ["tabular-nums"] }}>{inr(quote.totals.salesVat)}</Text>
            </View>
          ) : null}
        </Card>
      </View>

      <View style={{ gap: space.sm }}>
        <Text variant="heading">Day by day</Text>
        {quote.days.map((day) => {
          const isOpen = open === day.dayNumber;
          return (
            <View key={day.dayNumber} style={{ borderWidth: 1, borderColor: c.border, borderRadius: radius.md, backgroundColor: c.surface }}>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: isOpen }} onPress={() => setOpen(isOpen ? null : day.dayNumber)} style={{ padding: space.md, minHeight: 56, justifyContent: "center" }}>
                <Text style={{ fontWeight: "700" }}>Day {day.dayNumber} · {day.placeName}</Text>
                <Text variant="small" dim>{shortDate(day.date)}{day.isTransferDay ? " · travel day" : ""}{day.isFreeDay ? " · free day" : ""}</Text>
              </Pressable>
              {isOpen ? (
                <View style={{ paddingHorizontal: space.md, paddingBottom: space.md, gap: space.sm }}>
                  {day.transfer ? <Text variant="small" dim>Travel: {day.transfer.from} to {day.transfer.to}, {String(day.transfer.mode).replace(/_/g, " ")}</Text> : null}
                  {day.notes.map((n, i) => <Text key={i} variant="small" dim>{n}</Text>)}
                  {day.activities.map((a, i) => {
                    const off = a.code ? excluded.has(a.code) : false;
                    return (
                      <View key={`${a.title}-${i}`} style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
                        <View style={{ flex: 1 }}>
                          <Text style={{ textDecorationLine: off ? "line-through" : "none" }}>{a.title}</Text>
                          <Text variant="small" dim>{a.hours}h{a.pricePerPersonInr ? ` · ${inr(a.pricePerPersonInr)} pp` : ""}</Text>
                        </View>
                        {!a.locked && a.code ? (
                          <Pressable accessibilityRole="button" accessibilityLabel={`${off ? "Add" : "Remove"} ${a.title}`} onPress={() => toggleActivity(a.code!)} style={{ minHeight: 44, minWidth: 64, alignItems: "center", justifyContent: "center" }}>
                            <Text color={c.accent} style={{ fontWeight: "700" }}>{off ? "Add" : "Remove"}</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    );
                  })}
                  {day.activities.length === 0 ? <Text variant="small" dim>A free day to explore at your own pace.</Text> : null}
                </View>
              ) : null}
            </View>
          );
        })}
      </View>

      {[{ title: "You might also like", list: outingIdeas }, { title: `Day trips from ${stops[0]?.placeName ?? "your stop"}`, list: dayTripIdeas }].map((group) =>
        group.list.length ? (
          <View key={group.title} style={{ gap: space.sm }}>
            <Text variant="heading">{group.title}</Text>
            {group.list.map((s) => {
              const pinned = s.clusterId ? request.pinnedClusterIds.includes(s.clusterId) : false;
              return (
                <Card key={s.clusterId ?? s.code ?? s.title}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
                    <View style={{ flex: 1 }}>
                      <Text>{s.dayTrip ? s.dayTrip.placeName : s.title}</Text>
                      {s.dayTrip ? (
                        <Text variant="small" dim>Day trip · {formatDuration(s.dayTrip.driveMinutes)} each way · {s.dayTrip.carIncluded ? "in your car with driver" : "car & driver included"}</Text>
                      ) : null}
                      <Text variant="small" dim>+{inr(s.pricePerPersonInr)} per person{pinned ? " · requested: needs a free whole day" : ""}</Text>
                    </View>
                    {(s.clusterId || s.code) && !pinned ? (
                      <Pressable accessibilityRole="button" accessibilityLabel={`Add ${s.title}`} onPress={() => addSuggestion(s)} style={{ minHeight: 44, minWidth: 56, alignItems: "center", justifyContent: "center" }}>
                        <Text color={c.accent} style={{ fontWeight: "700" }}>Add</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </Card>
              );
            })}
          </View>
        ) : null,
      )}
    </ScrollView>
  );
}
