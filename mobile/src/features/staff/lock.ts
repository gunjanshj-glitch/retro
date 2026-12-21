/**
 * When the staff lock closes (docs/mobile/07, G17 in doc 09). Kept free of React Native so the rule is tested.
 *
 * A staff phone holds every traveller's name, phone and trip, and can send quotes, so:
 * - after 2 minutes in the background the app asks for Face ID / fingerprint / the phone's passcode;
 * - a staff session restored at launch is locked too (a killed app has no "time away" to measure);
 * - signing in on this launch does not lock: the person just proved who they are.
 */
export const LOCK_AFTER_MS = 2 * 60_000;

export type LockEvent =
  | { type: "restored"; isStaff: boolean }
  | { type: "background"; at: number }
  | { type: "foreground"; at: number; isStaff: boolean }
  | { type: "unlocked" }
  | { type: "signed-out" };

export type LockState = { locked: boolean; backgroundedAt: number | null };

export const initialLock: LockState = { locked: false, backgroundedAt: null };

export function nextLock(s: LockState, e: LockEvent): LockState {
  switch (e.type) {
    case "restored":
      return { locked: e.isStaff, backgroundedAt: null };
    case "background":
      // A second "background" (inactive → background on iOS) keeps the first time.
      return { ...s, backgroundedAt: s.backgroundedAt ?? e.at };
    case "foreground": {
      const away = s.backgroundedAt == null ? 0 : e.at - s.backgroundedAt;
      return { locked: s.locked || (e.isStaff && away >= LOCK_AFTER_MS), backgroundedAt: null };
    }
    case "unlocked":
    case "signed-out":
      return { locked: false, backgroundedAt: null };
  }
}

/** What the lock screen offers, from what the phone can do. */
export type UnlockMethod = "biometric-or-passcode" | "passcode" | "none";

/** SecurityLevel from expo-local-authentication: 0 none, 1 passcode only, 2 weak biometric, 3 strong biometric. */
export function unlockMethod(level: number): UnlockMethod {
  if (level >= 2) return "biometric-or-passcode";
  if (level === 1) return "passcode";
  return "none";
}
