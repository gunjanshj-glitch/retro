import * as LocalAuthentication from "expo-local-authentication";
import * as ScreenCapture from "expo-screen-capture";
import { useCallback, useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { AppState, Platform, StyleSheet, View } from "react-native";
import { useAuth } from "@/features/auth/AuthProvider";
import { Button, Text } from "@/ui";
import { useTheme } from "@/theme";
import { initialLock, nextLock, unlockMethod, type UnlockMethod } from "./lock";

const CAPTURE_KEY = "retro-staff";

/**
 * Staff protection (docs/mobile/07, doc 09 G17), on for a staff session only:
 * - screenshots and screen recording blocked (Android FLAG_SECURE also blanks the app in Recents);
 * - the iOS app switcher shows a blur instead of the last screen;
 * - re-lock after 2 minutes away and on a restored launch, opened with Face ID / fingerprint or the phone's passcode.
 * A traveller's session sees none of this.
 */
export function StaffGuard({ children }: { children: ReactNode }) {
  const { ready, isStaff, signOut } = useAuth();
  const [lock, dispatch] = useReducer(nextLock, initialLock);
  const restored = useRef(false);
  const staffRef = useRef(isStaff);
  staffRef.current = isStaff;

  // The session the app launched with: a staff one starts locked.
  useEffect(() => {
    if (!ready || restored.current) return;
    restored.current = true;
    dispatch({ type: "restored", isStaff });
  }, [ready, isStaff]);

  // Signing out drops the lock; a traveller is never locked.
  useEffect(() => {
    if (ready && !isStaff) dispatch({ type: "signed-out" });
  }, [ready, isStaff]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "background") dispatch({ type: "background", at: Date.now() });
      else if (state === "active") dispatch({ type: "foreground", at: Date.now(), isStaff: staffRef.current });
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!isStaff) return;
    void ScreenCapture.preventScreenCaptureAsync(CAPTURE_KEY).catch(() => {});
    if (Platform.OS === "ios") void ScreenCapture.enableAppSwitcherProtectionAsync(0.9).catch(() => {});
    return () => {
      void ScreenCapture.allowScreenCaptureAsync(CAPTURE_KEY).catch(() => {});
      if (Platform.OS === "ios") void ScreenCapture.disableAppSwitcherProtectionAsync().catch(() => {});
    };
  }, [isStaff]);

  return (
    <View style={{ flex: 1 }}>
      {children}
      {lock.locked && isStaff ? <LockScreen onUnlocked={() => dispatch({ type: "unlocked" })} onSignOut={signOut} /> : null}
    </View>
  );
}

function LockScreen({ onUnlocked, onSignOut }: { onUnlocked: () => void; onSignOut: () => Promise<void> }) {
  const c = useTheme();
  const [method, setMethod] = useState<UnlockMethod | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const unlock = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await LocalAuthentication.authenticateAsync({ promptMessage: "Unlock Retro staff", cancelLabel: "Cancel", disableDeviceFallback: false });
      if (r.success) onUnlocked();
      else if (r.error !== "user_cancel" && r.error !== "system_cancel" && r.error !== "app_cancel") setError("That did not work. Try again, or sign out.");
    } catch {
      setError("This phone could not check who you are. Try again, or sign out.");
    } finally {
      setBusy(false);
    }
  }, [onUnlocked]);

  // Ask straight away; the button is there for a cancelled or failed prompt.
  useEffect(() => {
    let live = true;
    void LocalAuthentication.getEnrolledLevelAsync()
      .then((level) => unlockMethod(level))
      .catch((): UnlockMethod => "none")
      .then((m) => {
        if (!live) return;
        setMethod(m);
        if (m !== "none") void unlock();
      });
    return () => {
      live = false;
    };
  }, [unlock]);

  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: c.bg, justifyContent: "center", padding: 28, gap: 14 }]} accessibilityViewIsModal>
      <Text variant="heading">Staff mode is locked</Text>
      {method === "none" ? (
        <Text dim>
          This phone has no screen lock, so it cannot check that it is you. Set a passcode or fingerprint in the phone&apos;s settings, or sign out and
          sign in again.
        </Text>
      ) : (
        <Text dim>Travellers&apos; details are on this screen. Unlock with {method === "passcode" ? "your phone's passcode" : "Face ID, your fingerprint or the phone's passcode"}.</Text>
      )}
      {error ? <Text color={c.danger}>{error}</Text> : null}
      {method && method !== "none" ? <Button label="Unlock" onPress={() => void unlock()} busy={busy} /> : null}
      <Button label="Sign out" kind="secondary" onPress={() => void onSignOut()} />
    </View>
  );
}
