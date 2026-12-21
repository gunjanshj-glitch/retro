import { Stack, router, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, SectionList, TextInput, View } from "react-native";
import { openCatalogue } from "@/features/catalogue/data";
import { useCatalogueState } from "@/features/catalogue/CatalogueProvider";
import { regionGroups } from "@/features/destinations/browse";
import { Empty, Text } from "@/ui";
import { radius, space, useTheme } from "@/theme";

/** A region's places, grouped by country (or by state for India), with a filter. */
export default function Region() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useTheme();
  const { local } = useCatalogueState();
  const [q, setQ] = useState("");
  const core = useMemo(() => (local ? openCatalogue(local).core : null), [local]);
  const name = core?.regions.find((r) => r.id === id)?.name ?? "Region";
  const sections = useMemo(() => {
    if (!core) return [];
    const needle = q.trim().toLowerCase().replace(/\s+/g, "");
    return regionGroups(core, id)
      .map((g) => ({
        title: g.name,
        key: g.id,
        // A group name match keeps the whole group ("Kerala" lists its places).
        data: !needle || g.name.toLowerCase().replace(/\s+/g, "").includes(needle) ? g.places : g.places.filter((p) => p.name.toLowerCase().replace(/\s+/g, "").includes(needle)),
      }))
      .filter((s) => s.data.length);
  }, [core, id, q]);

  if (!core) return <Empty title="Destinations are loading" body="Try again in a moment." />;
  return (
    <SectionList
      style={{ backgroundColor: c.bg }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: space.lg, paddingBottom: space.xxl }}
      sections={sections}
      keyExtractor={(p) => p.id}
      stickySectionHeadersEnabled={false}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={
        <View style={{ gap: space.md, marginBottom: space.md }}>
          <Stack.Screen options={{ title: name }} />
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder="Filter places or states"
            placeholderTextColor={c.textDim}
            autoCorrect={false}
            accessibilityLabel="Filter places"
            style={{ backgroundColor: c.surface, color: c.text, borderRadius: radius.md, paddingHorizontal: space.lg, paddingVertical: 12, fontSize: 16, borderColor: c.border, borderWidth: 1 }}
          />
        </View>
      }
      ListEmptyComponent={<Text dim>Nothing here matches “{q}”.</Text>}
      renderSectionHeader={({ section }) => (
        <Text variant="label" dim style={{ marginTop: space.lg, marginBottom: space.xs }}>
          {section.title} · {section.data.length}
        </Text>
      )}
      renderItem={({ item }) => (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push({ pathname: "/place/[id]", params: { id: item.id } })}
          style={({ pressed }) => ({ paddingVertical: 12, borderBottomWidth: 1, borderColor: c.border, opacity: pressed ? 0.6 : 1 })}
        >
          <Text>{item.name}</Text>
        </Pressable>
      )}
    />
  );
}
