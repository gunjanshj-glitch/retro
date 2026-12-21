import { router } from "expo-router";
import { useMemo } from "react";
import { openCatalogue } from "@/features/catalogue/data";
import { useCatalogueState } from "@/features/catalogue/CatalogueProvider";
import { regionSummaries } from "@/features/destinations/browse";
import { Card, Empty, Screen, Text } from "@/ui";

/** Every region the agency plans, from the on-device catalogue (works offline). */
export default function Regions() {
  const { local } = useCatalogueState();
  const regions = useMemo(() => (local ? regionSummaries(openCatalogue(local).core) : []), [local]);
  if (!local) return <Screen><Empty title="Destinations are loading" body="The app is still fetching its catalogue. Try again in a moment." /></Screen>;
  return (
    <Screen>
      <Text variant="title">Destinations</Text>
      <Text dim>Pick a region to see every place we plan there.</Text>
      {regions.map((r) => (
        <Card key={r.id} onPress={() => router.push({ pathname: "/region/[id]", params: { id: r.id } })}>
          <Text variant="heading">{r.name}</Text>
          <Text variant="small" dim>
            {r.places} places{r.countries > 1 ? ` in ${r.countries} countries` : ""}{r.packages ? ` · ${r.packages} package${r.packages === 1 ? "" : "s"}` : ""}
          </Text>
        </Card>
      ))}
    </Screen>
  );
}
