import type { ExpoConfig } from "expo/config";

/**
 * Build-time config. Values that depend on store accounts (bundle id, associated
 * domains, EAS project id) are read from the environment so the app builds and runs
 * in Expo Go with none of them (docs/mobile/08, Gate A).
 */
const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "https://retroholidays.in/api/v1";
// The website the catalogue, photos and policies links come from. Not always the API's origin: a preview build talks to
// the preview API Worker but reads the live site's published catalogue (read-only).
const SITE_URL = process.env.EXPO_PUBLIC_SITE_URL ?? new URL(API_URL).origin;
// The Expo project (expo.dev, slug "retro"). Not a secret: it names the project, it grants nothing.
const EAS_PROJECT_ID = process.env.EAS_PROJECT_ID ?? "5aa670ad-93df-40a3-9241-c3d7ffc0f90f";

const config: ExpoConfig = {
  name: "Retro Holidays",
  slug: "retro",
  scheme: "retro",
  version: "1.0.0",
  // Over-the-air updates only reach builds of the same app version, so a JS update can never meet native code it was not built for.
  runtimeVersion: { policy: "appVersion" },
  orientation: "portrait",
  userInterfaceStyle: "automatic",
  icon: "./assets/images/icon.png",
  ios: {
    supportsTablet: false,
    bundleIdentifier: process.env.IOS_BUNDLE_ID ?? "in.retroholidays.app",
    // No encryption beyond HTTPS: answers the export-compliance question on every TestFlight upload.
    config: { usesNonExemptEncryption: false },
    // The Sign in with Apple entitlement; the button only shows once the backend has APPLE_BUNDLE_ID (Gate A).
    usesAppleSignIn: true,
  },
  android: {
    package: process.env.ANDROID_PACKAGE ?? "in.retroholidays.app",
    // Pulled in by libraries for features the app does not use; Play reviews "draw over other apps" closely, and the
    // Data safety form (docs/mobile/10) declares notifications as the only permission.
    blockedPermissions: [
      "android.permission.SYSTEM_ALERT_WINDOW",
      "android.permission.READ_EXTERNAL_STORAGE",
      "android.permission.WRITE_EXTERNAL_STORAGE",
    ],
    adaptiveIcon: {
      backgroundColor: "#0e1411",
      foregroundImage: "./assets/images/android-icon-foreground.png",
      backgroundImage: "./assets/images/android-icon-background.png",
      monochromeImage: "./assets/images/android-icon-monochrome.png",
    },
  },
  plugins: [
    "expo-router",
    "expo-secure-store",
    "expo-apple-authentication",
    ["expo-local-authentication", { faceIDPermission: "Retro uses Face ID to unlock staff mode, so only you can see travellers' details." }],
    ["expo-splash-screen", { backgroundColor: "#0e1411", image: "./assets/images/splash-icon.png", imageWidth: 120 }],
    ["expo-notifications", { color: "#c9a24a" }],
  ],
  experiments: { typedRoutes: true, reactCompiler: true },
  extra: {
    apiUrl: API_URL,
    siteUrl: SITE_URL,
    whatsapp: "916290855027",
    eas: { projectId: EAS_PROJECT_ID },
  },
};

export default config;
