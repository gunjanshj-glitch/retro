import { Image } from "expo-image";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { useMemo } from "react";
import { View } from "react-native";
import { openCatalogue } from "@/features/catalogue/data";
import { useCatalogueState } from "@/features/catalogue/CatalogueProvider";
import { hoursLabel, placeProfile } from "@/features/destinations/browse";
import { photoUrl, usePlacePhotos } from "@/features/destinations/photos";
import { usePlanner } from "@/features/planner/state";
import { inr } from "@/lib/format";
import { Button, Card, Empty, Screen, Text } from "@/ui";
import { radius, space, useTheme } from "@/theme";

/** One place: what it is, when to go, how long to stay, what there is to do, and the packages that visit it. */
export default function PlaceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useTheme();
  const { local } = useCatalogueState();
  const { request, setPlaces } = usePlanner();
  const profile = useMemo(() => {
    if (!local) return null;
    const cat = openCatalogue(local);
    const place = cat.core.places.find((p) => p.id === id);
    return place ? placeProfile(cat.core, place, cat.destination(place.id)) : null;
  }, [local, id]);
  const { data: photos } = usePlacePhotos(profile?.place.id);

  if (!profile) return <Screen><Empty title="Place not found" body="It may have been removed from the catalogue." /></Screen>;
  const { place, where, summary, nights, bestMonths, outings, packages } = profile;
  const inTrip = request.placeIds.includes(place.id);
  const cover = photoUrl(photos?.place);

  return (
    <Screen pad={false}>
      <Stack.Screen options={{ title: place.name }} />
      {cover ? <Image source={{ uri: cover }} style={{ height: 220, width: "100%" }} contentFit="cover" transition={150} accessibilityLabel={photos?.place.title ?? place.name} /> : null}
      <View style={{ paddingHorizontal: space.lg, gap: space.lg }}>
        <View style={{ gap: 4, marginTop: cover ? 0 : space.lg }}>
          <Text variant="title">{place.name}</Text>
          {where ? <Text dim>{where}</Text> : null}
          {cover && photos?.place.credit ? <Text variant="small" dim>Photo: {photos.place.credit} · {photos.place.license}</Text> : null}
        </View>
        {summary ? <Text>{summary}</Text> : null}

        <Card>
          {nights.ideal ? <Text>Stay about <Text style={{ fontWeight: "700" }}>{nights.ideal} night{nights.ideal === 1 ? "" : "s"}</Text>{nights.min && nights.max && nights.min !== nights.max ? ` (${nights.min}–${nights.max})` : ""}</Text> : null}
          {bestMonths.length ? <Text>Best in <Text style={{ fontWeight: "700" }}>{bestMonths.join(", ")}</Text></Text> : null}
          <Button
            label={inTrip ? "In your trip · open planner" : "Add to my trip"}
            onPress={() => {
              if (!inTrip) setPlaces((cur) => [...cur, place.id]);
              router.push("/plan");
            }}
          />
          {request.placeIds.length && !inTrip ? <Text variant="small" dim>Your trip already has {request.placeIds.length} stop{request.placeIds.length === 1 ? "" : "s"}; this adds one more.</Text> : null}
        </Card>

        {outings.length ? (
          <View style={{ gap: space.sm }}>
            <Text variant="heading">Things to do</Text>
            {outings.map((o) => {
              const img = photoUrl(photos?.[o.id]);
              return (
                <Card key={o.id} style={{ padding: 0, overflow: "hidden" }}>
                  {img ? <Image source={{ uri: img }} style={{ height: 120, width: "100%" }} contentFit="cover" transition={150} accessibilityLabel={photos?.[o.id]?.title ?? o.name} /> : null}
                  <View style={{ padding: space.lg, gap: 4 }}>
                    <Text style={{ fontWeight: "700" }}>{o.name}</Text>
                    <Text variant="small" color={c.accent}>{hoursLabel(o.hours)}</Text>
                    {o.attractions.length ? <Text variant="small" dim>{o.attractions.join(" · ")}</Text> : null}
                  </View>
                </Card>
              );
            })}
          </View>
        ) : null}

        {packages.length ? (
          <View style={{ gap: space.sm }}>
            <Text variant="heading">Packages that visit {place.name}</Text>
            {packages.map((p) => (
              <Card key={p.id} onPress={() => router.push({ pathname: "/package/[id]", params: { id: p.id } })}>
                <Text style={{ fontWeight: "700" }}>{p.name}</Text>
                <Text variant="small" dim>{p.nights} nights</Text>
                <Text variant="small" color={c.accent}>from {inr(p.priceFromInr)} per person{p.priceIncludesFlight ? "" : " · flights extra"}</Text>
              </Card>
            ))}
          </View>
        ) : null}
        <View style={{ height: radius.lg }} />
      </View>
    </Screen>
  );
}
