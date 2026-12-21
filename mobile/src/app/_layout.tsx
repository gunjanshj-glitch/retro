import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, useRouter } from "expo-router";
import * as Notifications from "expo-notifications";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, type ReactNode } from "react";
import { Platform, useColorScheme } from "react-native";
import * as Linking from "expo-linking";
import { AuthProvider, useAuth } from "@/features/auth/AuthProvider";
import { CatalogueGate } from "@/features/catalogue/CatalogueGate";
import { CatalogueProvider } from "@/features/catalogue/CatalogueProvider";
import { PlannerProvider } from "@/features/planner/state";
import { api, platform } from "@/lib/api";
import { APP_VERSION } from "@/lib/env";
import { routeForPush } from "@/lib/push-route";
import { Button, Empty, Screen } from "@/ui";
import { useTheme } from "@/theme";
import { StaffGuard } from "@/features/staff/StaffGuard";

SplashScreen.preventAutoHideAsync();

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 30_000 }, mutations: { retry: 0 } },
});

/** Blocks the app below the minimum version or during maintenance. Fails open: an unreachable config never locks a working app. */
function ConfigGate({ children }: { children: ReactNode }) {
  const { data } = useQuery({ queryKey: ["app-config"], queryFn: () => api.config(platform, APP_VERSION), staleTime: 5 * 60_000, retry: 0 });
  if (data?.maintenance) return <Screen><Empty title="Back shortly" body={data.maintenanceMessage ?? "We are making improvements and will be back shortly."} /></Screen>;
  if (data?.updateRequired)
    return (
      <Screen>
        <Empty title="Please update" body="This version of the app is no longer supported. Update to keep planning and paying securely." action={
          <Button
            label={Platform.OS === "android" ? "Open Google Play" : "Open the App Store"}
            onPress={() => void Linking.openURL(Platform.OS === "android" ? "https://play.google.com/store/apps/details?id=in.retroholidays.app" : "https://apps.apple.com/app/retro-holidays")}
          />
        } />
      </Screen>
    );
  return <>{children}</>;
}

/** Opens the trip or request a tapped notification is about, whether the tap launched the app or arrived while open. */
function usePushRouting(ready: boolean, isStaff: boolean) {
  const router = useRouter();
  const last = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (!ready || !last) return;
    const to = routeForPush(last.notification.request.content.data, isStaff);
    if (to) router.push(to as never);
  }, [ready, last, isStaff, router]);
}

function Shell() {
  const { ready, isStaff } = useAuth();
  usePushRouting(ready, isStaff);
  const scheme = useColorScheme();
  const c = useTheme();
  useEffect(() => { if (ready) void SplashScreen.hideAsync(); }, [ready]);
  if (!ready) return null;
  const base = scheme === "light" ? DefaultTheme : DarkTheme;
  return (
    <ThemeProvider value={{ ...base, colors: { ...base.colors, background: c.bg, card: c.bg, text: c.text, primary: c.accent } }}>
      <StatusBar style="auto" />
      <ConfigGate>
        <CatalogueGate>
        <StaffGuard>
        <Stack>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="auth" options={{ presentation: "modal", title: "Sign in" }} />
          <Stack.Screen name="chat" options={{ presentation: "modal", title: "Talk to us" }} />
          <Stack.Screen name="plan" options={{ title: "Plan a trip" }} />
          <Stack.Screen name="map" options={{ presentation: "fullScreenModal", headerShown: false }} />
          <Stack.Screen name="package/[id]" options={{ title: "" }} />
          <Stack.Screen name="trip/[id]" options={{ title: "Your trip" }} />
          <Stack.Screen name="staff/[id]" options={{ title: "Request" }} />
          <Stack.Screen name="staff/leads" options={{ title: "Leads" }} />
          <Stack.Screen name="staff/quote/[id]" options={{ title: "Quote editor" }} />
          <Stack.Screen name="policy/[slug]" options={{ title: "Policy" }} />
          <Stack.Screen name="regions" options={{ title: "Destinations" }} />
          <Stack.Screen name="region/[id]" options={{ title: "" }} />
          <Stack.Screen name="place/[id]" options={{ title: "" }} />
        </Stack>
        </StaffGuard>
        </CatalogueGate>
      </ConfigGate>
    </ThemeProvider>
  );
}

export default function RootLayout() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <CatalogueProvider>
          <PlannerProvider>
            <Shell />
          </PlannerProvider>
        </CatalogueProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
