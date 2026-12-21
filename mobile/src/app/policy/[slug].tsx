import * as Linking from "expo-linking";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { Fragment, type ReactNode } from "react";
import { Text as RNText, View } from "react-native";
import { ADDRESS, PHONE_DISPLAY, PHONE_E164, WHATSAPP_DISPLAY, whatsappLink } from "@retro/core/contact";
import { RELATED_POLICIES, parseInline, policy, type InlineNode } from "@retro/core/legal";
import { policyLinkTarget } from "@/features/legal/links";
import { SITE_URL } from "@/lib/env";
import { Button, Card, Empty, Screen, Text } from "@/ui";
import { radius, space, type as t, useTheme } from "@/theme";

function open(href: string) {
  const to = policyLinkTarget(href, SITE_URL);
  if (to.kind === "policy") router.push({ pathname: "/policy/[slug]", params: { slug: to.slug } });
  else void Linking.openURL(to.url);
}

/** A policy read on the phone, from the same words as the website (packages/core/legal). Works offline. */
export default function PolicyScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const c = useTheme();
  const doc = policy(slug);
  if (!doc) return <Screen><Empty title="Not found" body="That policy is not in this version of the app." /></Screen>;

  const nodes = (list: InlineNode[]): ReactNode[] =>
    list.map((n, i) => {
      if ("text" in n) return <Fragment key={i}>{n.text}</Fragment>;
      if ("br" in n) return <Fragment key={i}>{"\n"}</Fragment>;
      if ("bold" in n) return <RNText key={i} style={{ fontWeight: "700", color: c.text }}>{nodes(n.bold)}</RNText>;
      return (
        <RNText key={i} accessibilityRole="link" onPress={() => open(n.href)} style={{ color: c.accent, fontWeight: "600", textDecorationLine: "underline" }}>
          {nodes(n.link)}
        </RNText>
      );
    });
  const para = (src: string, key?: number) => <RNText key={key} style={[t.body, { color: c.textDim }]}>{nodes(parseInline(src))}</RNText>;
  const item = (src: string, mark: string, key: number) => (
    <View key={key} style={{ flexDirection: "row", gap: 8, paddingLeft: 4 }}>
      <RNText style={[t.body, { color: c.accent, minWidth: 16 }]}>{mark}</RNText>
      <View style={{ flex: 1 }}>{para(src)}</View>
    </View>
  );

  return (
    <Screen>
      <Stack.Screen options={{ title: doc.title }} />
      <View style={{ gap: 4 }}>
        <Text variant="title">{doc.title}</Text>
        <Text variant="small" dim>Last updated: {doc.updated}</Text>
      </View>
      {doc.blocks.map((b, i) => {
        if ("h" in b) return <Text key={i} variant="heading" style={{ marginTop: space.md }}>{b.h}</Text>;
        if ("p" in b) return para(b.p, i);
        if ("ul" in b) return <View key={i} style={{ gap: 8 }}>{b.ul.map((li, j) => item(li, "•", j))}</View>;
        if ("ol" in b) return <View key={i} style={{ gap: 8 }}>{b.ol.map((li, j) => item(li, `${j + 1}.`, j))}</View>;
        // A two-column table reads better on a phone as label → value rows.
        return (
          <View key={i} style={{ borderRadius: radius.md, borderWidth: 1, borderColor: c.border, overflow: "hidden" }}>
            <View style={{ flexDirection: "row", backgroundColor: c.surfaceHi, padding: 12, gap: 12 }}>
              {b.table.head.map((h, j) => <RNText key={j} style={[t.small, { flex: 1, fontWeight: "700", color: c.text }]}>{h}</RNText>)}
            </View>
            {b.table.rows.map((row, r) => (
              <View key={r} style={{ flexDirection: "row", padding: 12, gap: 12, borderTopWidth: r ? 1 : 0, borderColor: c.border, backgroundColor: c.surface }}>
                {row.map((cell, j) => <RNText key={j} style={[t.small, { flex: 1, color: j === 0 ? c.text : c.textDim, fontWeight: j === 0 ? "600" : "400" }]}>{nodes(parseInline(cell))}</RNText>)}
              </View>
            ))}
          </View>
        );
      })}
      {doc.related ? (
        <>
          <Card>
            <Text variant="heading">Related policies</Text>
            {RELATED_POLICIES.filter((p) => p.slug !== doc.slug).map((p) => (
              <Button key={p.slug} label={p.label} kind="secondary" onPress={() => open(`/${p.slug}`)} />
            ))}
          </Card>
          <Card>
            <Text variant="heading">Company contact details</Text>
            <Text dim>{ADDRESS}</Text>
            <Button label={`Call ${PHONE_DISPLAY}`} kind="secondary" onPress={() => void Linking.openURL(`tel:${PHONE_E164}`)} />
            <Button label={`WhatsApp ${WHATSAPP_DISPLAY}`} kind="secondary" onPress={() => void Linking.openURL(whatsappLink())} />
            <Button label="Email info@retroholidays.in" kind="secondary" onPress={() => void Linking.openURL("mailto:info@retroholidays.in")} />
          </Card>
        </>
      ) : null}
    </Screen>
  );
}
