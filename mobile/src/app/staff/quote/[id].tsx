/**
 * The staff quote editor (docs/mobile/07, S3): change the trip and re-price it on the phone, pin a price, add charges,
 * discounts and optional extras, take a deposit, switch lines of the price split off, then send the revision. The
 * draft saves itself three seconds after the last change and is locked against a colleague's newer save.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, ScrollView, Switch, View } from "react-native";
import { COMPONENT_LABEL } from "@retro/core/quote-pricing";
import type { QuoteAdjustments } from "@retro/core/quote-pricing";
import type { QuoteRequest } from "@retro/core/atlas/engine/types";
import { ApiError } from "@retro/api-client";
import { QuoteView } from "@/features/planner/QuoteStep";
import { Pick, Section, Stepper, Toggle } from "@/features/planner/controls";
import { useQuote } from "@/features/planner/useQuote";
import { finalPrice, newLineId, quoteBody, sendProblems, startingAdjustments, startingRequest, startingValidity, toggleLine } from "@/features/staff/editor";
import { api } from "@/lib/api";
import { messageOf } from "@/lib/errors";
import { inr, timeAgo } from "@/lib/format";
import { space, useTheme } from "@/theme";
import { Button, Card, Chip, ChipRow, ErrorBox, Field, Loading, Row, Screen, Text } from "@/ui";

type Tab = "trip" | "pricing" | "split" | "send";
type Saved = { state: "idle" | "saving" | "saved" | "error"; at?: string; message?: string };
type Conflict = { savedBy: string | null; updatedAt: string | null };

const amount = (text: string): number | null => {
  const n = Number(text.replace(/[^\d.-]/g, ""));
  return text.trim() && Number.isFinite(n) && n !== 0 ? Math.round(n) : null;
};

export default function StaffQuoteEditor() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useTheme();
  const qc = useQueryClient();
  const detail = useQuery({ queryKey: ["staff-request", id], queryFn: () => api.staff.request(id) });

  const [request, setRequest] = useState<QuoteRequest | null>(null);
  const [adj, setAdj] = useState<QuoteAdjustments>({ fixedPackageInr: null, lines: [], depositInr: null });
  const [validUntil, setValidUntil] = useState("");
  const [note, setNote] = useState("");
  const [tab, setTab] = useState<Tab>("trip");
  const [saved, setSaved] = useState<Saved>({ state: "idle" });
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const base = useRef<string | null>(null);
  const touched = useRef(false);
  const sendKey = useRef<string | null>(null);

  // Start once from the working copy (draft or last sent), or the traveller's own request.
  const start = (d: NonNullable<typeof detail.data>) => {
    setRequest(startingRequest(d));
    setAdj(startingAdjustments(d));
    setValidUntil(startingValidity(d));
    setNote(d.workingCopy?.note ?? "");
    base.current = d.workingCopy?.kind === "draft" ? d.workingCopy.updatedAt : null;
    touched.current = false;
    setConflict(null);
  };
  useEffect(() => {
    if (detail.data && !request) start(detail.data);
    // Only the first load seeds the editor; later refetches must not overwrite edits in progress.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail.data]);

  const { quote, pending, error: priceError } = useQuote(request ?? ({ placeIds: [] } as unknown as QuoteRequest), Boolean(request?.placeIds.length));
  const price = quote ? finalPrice(quote, adj) : null;
  const problems = useMemo(() => sendProblems(quote, adj, validUntil), [quote, adj, validUntil]);

  const edit = <T,>(set: (v: T) => void) => (v: T) => { touched.current = true; set(v); };
  const patch = (p: Partial<QuoteRequest>) => { touched.current = true; setRequest((r) => (r ? { ...r, ...p } : r)); };

  // Autosave: three seconds after the last change, once the trip has been re-priced.
  const save = async (stamp: string | null) => {
    if (!request || !quote) return;
    setSaved({ state: "saving" });
    try {
      const r = await api.staff.saveDraft(id, quoteBody(request, quote, adj, validUntil, note, stamp));
      base.current = r.savedAt;
      setConflict(null);
      setSaved({ state: "saved", at: r.savedAt });
    } catch (e) {
      if (e instanceof ApiError && e.code === "DRAFT_CHANGED") {
        const d = (e.details as { draft?: { savedBy?: string; updatedAt?: string } } | null)?.draft;
        setConflict({ savedBy: d?.savedBy ?? null, updatedAt: d?.updatedAt ?? null });
        setSaved({ state: "error", message: "A colleague saved a newer draft." });
      } else setSaved({ state: "error", message: messageOf(e) });
    }
  };
  useEffect(() => {
    if (!touched.current || !quote || pending || conflict || sending) return;
    const t = setTimeout(() => void save(base.current), 3000);
    return () => clearTimeout(t);
    // quote changes when the request does; the other inputs are the edits themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quote, adj, validUntil, note, pending, conflict, sending]);

  const send = () => {
    if (!request || !quote || problems.length) return;
    Alert.alert(
      `Send ${inr(price!.totalInr)} to ${detail.data?.contact.name ?? "the traveller"}?`,
      `${price!.dueNowInr < price!.totalInr ? `${inr(price!.dueNowInr)} due now. ` : ""}Open until ${validUntil}. They will be emailed and notified.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Send quote",
          onPress: async () => {
            setSending(true);
            setSendError(null);
            // One key for this send, reused if the network drops and it is tapped again; never two revisions.
            const key = (sendKey.current ??= api.key());
            try {
              await api.staff.send(id, quoteBody(request, quote, adj, validUntil, note, base.current), key);
              sendKey.current = null;
              void qc.invalidateQueries({ queryKey: ["staff-request", id] });
              void qc.invalidateQueries({ queryKey: ["staff-requests"] });
              router.back();
            } catch (e) {
              if (e instanceof ApiError && e.code === "DRAFT_CHANGED") {
                const d = (e.details as { draft?: { savedBy?: string; updatedAt?: string } } | null)?.draft;
                setConflict({ savedBy: d?.savedBy ?? null, updatedAt: d?.updatedAt ?? null });
                sendKey.current = null;
              }
              setSendError(messageOf(e));
            } finally {
              setSending(false);
            }
          },
        },
      ],
    );
  };

  if (detail.isLoading || (detail.data && !request)) return <Loading />;
  if (detail.error || !detail.data || !request) return <Screen><ErrorBox message={messageOf(detail.error)} onRetry={() => void detail.refetch()} /></Screen>;

  const header = (
    <View style={{ padding: space.lg, paddingBottom: space.sm, gap: space.sm, borderBottomWidth: 1, borderColor: c.border }}>
      <Row between>
        <View style={{ flex: 1 }}>
          <Text variant="label" dim>Engine {quote ? inr(Math.round(quote.totals.total)) : "…"} → Final</Text>
          <Text variant="heading" accessibilityLabel={`Final price ${price ? inr(price.totalInr) : "being calculated"}`}>{price ? inr(price.totalInr) : "Pricing…"}</Text>
        </View>
        <Text variant="small" dim>
          {saved.state === "saving" ? "Saving…" : saved.state === "saved" && saved.at ? `Draft saved ${timeAgo(saved.at)}` : saved.state === "error" ? "Not saved" : touched.current ? "Unsaved changes" : ""}
        </Text>
      </Row>
      <ChipRow>
        {(["trip", "pricing", "split", "send"] as const).map((t) => (
          <Chip key={t} label={{ trip: "Trip", pricing: "Pricing", split: "Price split", send: problems.length ? `Send (${problems.length})` : "Send" }[t]} selected={tab === t} onPress={() => setTab(t)} />
        ))}
      </ChipRow>
      {conflict ? (
        <Card>
          <Text color={c.danger}>{conflict.savedBy ?? "A colleague"} saved a newer draft{conflict.updatedAt ? ` ${timeAgo(conflict.updatedAt)}` : ""}.</Text>
          <Row>
            <Button label="Load theirs" kind="secondary" onPress={() => { void detail.refetch().then((r) => r.data && start(r.data)); }} />
            <Button label="Keep mine" kind="danger" onPress={() => { const stamp = conflict.updatedAt; setConflict(null); void save(stamp); }} />
          </Row>
        </Card>
      ) : null}
      {saved.state === "error" && !conflict && saved.message ? <ErrorBox message={saved.message} onRetry={() => void save(base.current)} /> : null}
      {priceError ? <ErrorBox message={priceError} /> : null}
    </View>
  );

  const tripControls = (
    <Card>
      <Section title="Trip">
        <Stepper label="Nights" value={request.nights} min={Math.max(1, request.placeIds.length)} max={30} onChange={(n) => patch({ nights: n, nightOverrides: {} })} />
        <Stepper label="Adults" value={request.adults} min={1} max={20} onChange={(n) => patch({ adults: n })} />
        <Pick options={(["3 Star", "4 Star", "5 Star", "Luxury 5 Star"] as const).map((v) => ({ value: v, label: v }))} value={request.hotelStar} onChange={(v) => patch({ hotelStar: v })} />
        <Pick options={[{ value: "relaxed", label: "Relaxed" }, { value: "balanced", label: "Balanced" }, { value: "packed", label: "Packed" }]} value={request.pace} onChange={(v) => patch({ pace: v as QuoteRequest["pace"] })} />
        <Pick options={[{ value: "breakfast", label: "Breakfast" }, { value: "half-board", label: "Half board" }, { value: "full-board", label: "Full board" }]} value={request.mealPlan} onChange={(v) => patch({ mealPlan: v as QuoteRequest["mealPlan"] })} />
        <Toggle label="Flights" hint="Return airfare from the traveller's city" value={request.includeFlight} onChange={(v) => patch({ includeFlight: v })} />
        <Toggle label="Visa" value={request.includeVisa} onChange={(v) => patch({ includeVisa: v })} />
        <Toggle label="Travel insurance" value={request.includeInsurance} onChange={(v) => patch({ includeInsurance: v })} />
      </Section>
    </Card>
  );

  const pricing = (
    <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.lg, paddingBottom: 140 }} keyboardShouldPersistTaps="handled">
      <Field
        label={`Package price (blank = engine's ${quote ? inr(Math.round(quote.totals.total)) : "…"})`}
        keyboardType="number-pad"
        defaultValue={adj.fixedPackageInr ? String(adj.fixedPackageInr) : ""}
        onChangeText={(t) => edit(setAdj)({ ...adj, fixedPackageInr: amount(t) && amount(t)! > 0 ? amount(t) : null })}
      />
      <Section title="Extra lines" hint="A charge, a discount (negative), or an optional extra the traveller can tick">
        {adj.lines.map((line, i) => {
          const set = (p: Partial<typeof line>) => edit(setAdj)({ ...adj, lines: adj.lines.map((l, j) => (j === i ? { ...l, ...p } : l)) });
          return (
            <Card key={line.id}>
              <Field label="Description" defaultValue={line.label} onChangeText={(t) => set({ label: t })} maxLength={120} />
              <Field label="Amount (₹, negative for a discount)" keyboardType="numbers-and-punctuation" defaultValue={line.amountInr ? String(line.amountInr) : ""} onChangeText={(t) => set({ amountInr: amount(t) ?? 0 })} />
              <Row between>
                <Text>Optional extra</Text>
                <Switch value={line.optional} onValueChange={(v) => set({ optional: v })} accessibilityLabel={`${line.label || "Line"} is optional`} />
              </Row>
              <Button label="Remove line" kind="secondary" onPress={() => edit(setAdj)({ ...adj, lines: adj.lines.filter((_, j) => j !== i) })} />
            </Card>
          );
        })}
        <Button label="Add a line" kind="secondary" disabled={adj.lines.length >= 25} onPress={() => edit(setAdj)({ ...adj, lines: [...adj.lines, { id: newLineId(), label: "", amountInr: 0, optional: false }] })} />
      </Section>
      <Field label="Deposit due now (₹, blank = full amount)" keyboardType="number-pad" defaultValue={adj.depositInr ? String(adj.depositInr) : ""} onChangeText={(t) => edit(setAdj)({ ...adj, depositInr: amount(t) && amount(t)! > 0 ? amount(t) : null })} />
      <Field label="Open until (YYYY-MM-DD)" value={validUntil} onChangeText={edit(setValidUntil)} autoCapitalize="none" maxLength={10} />
      <Field label="Note to the traveller" value={note} onChangeText={edit(setNote)} multiline maxLength={1500} />
    </ScrollView>
  );

  const groups = new Map<string, NonNullable<typeof quote>["lineItems"]>();
  for (const l of quote?.lineItems ?? []) groups.set(l.component, [...(groups.get(l.component) ?? []), l]);
  const off = new Set(request.excludedLineKeys);
  const split = (
    <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.lg, paddingBottom: 140 }}>
      <Text variant="small" dim>Only you see this. Switch a line off and the engine total drops; the traveller sees the total only.</Text>
      {[...groups.entries()].map(([component, lines]) => (
        <Card key={component}>
          <Text variant="label" dim>{COMPONENT_LABEL[component] ?? component}</Text>
          {lines.map((l) => (
            <Row key={l.key} between>
              <View style={{ flex: 1 }}>
                <Text style={{ textDecorationLine: off.has(l.key) ? "line-through" : "none" }}>{l.label}</Text>
                <Text variant="small" dim>{l.detail}</Text>
              </View>
              <Text style={{ fontVariant: ["tabular-nums"] }}>{inr(Math.round(l.totalInr))}</Text>
              <Switch value={!off.has(l.key)} disabled={l.locked} onValueChange={() => { touched.current = true; setRequest((r) => (r ? toggleLine(r, l.key) : r)); }} accessibilityLabel={`Include ${l.label}`} />
            </Row>
          ))}
          {off.size ? null : null}
        </Card>
      ))}
    </ScrollView>
  );

  const sendTab = (
    <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.lg, paddingBottom: 140 }}>
      {price ? (
        <Card>
          <Row between><Text>Package</Text><Text>{inr(price.packageInr)}</Text></Row>
          {price.adjustmentsInr ? <Row between><Text>Extra lines</Text><Text>{inr(price.adjustmentsInr)}</Text></Row> : null}
          <Row between><Text style={{ fontWeight: "700" }}>Total</Text><Text style={{ fontWeight: "700" }}>{inr(price.totalInr)}</Text></Row>
          {price.dueNowInr < price.totalInr ? <Row between><Text dim>Due now (deposit)</Text><Text dim>{inr(price.dueNowInr)}</Text></Row> : null}
          {adj.lines.filter((l) => l.optional).map((l) => <Text key={l.id} variant="small" dim>Optional: {l.label} +{inr(l.amountInr)}</Text>)}
          <Text variant="small" dim>Open until {validUntil || "…"}</Text>
        </Card>
      ) : null}
      {problems.map((p) => <ErrorBox key={p} message={p} />)}
      {sendError ? <ErrorBox message={sendError} /> : null}
      <Button label={sending ? "Sending…" : "Send quote to traveller"} disabled={Boolean(problems.length) || sending || Boolean(conflict) || pending} busy={sending} onPress={send} />
    </ScrollView>
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {header}
      {tab === "trip" ? (quote ? <QuoteView quote={quote} pending={pending} request={request} patch={patch} header={false} before={tripControls} /> : <ScrollView contentContainerStyle={{ padding: space.lg }}>{tripControls}<Loading /></ScrollView>) : null}
      {tab === "pricing" ? pricing : null}
      {tab === "split" ? split : null}
      {tab === "send" ? sendTab : null}
    </View>
  );
}
