import { describe, expect, it } from "vitest";
import { LOCK_AFTER_MS, initialLock, nextLock, unlockMethod, type LockEvent } from "../../mobile/src/features/staff/lock";

const run = (events: LockEvent[]) => events.reduce(nextLock, initialLock);

describe("staff re-lock rule", () => {
  it("a restored staff session starts locked; a traveller's does not", () => {
    expect(run([{ type: "restored", isStaff: true }]).locked).toBe(true);
    expect(run([{ type: "restored", isStaff: false }]).locked).toBe(false);
  });

  it("locks after two minutes away, not before", () => {
    const base: LockEvent[] = [{ type: "restored", isStaff: false }, { type: "background", at: 1_000 }];
    expect(run([...base, { type: "foreground", at: 1_000 + LOCK_AFTER_MS - 1, isStaff: true }]).locked).toBe(false);
    expect(run([...base, { type: "foreground", at: 1_000 + LOCK_AFTER_MS, isStaff: true }]).locked).toBe(true);
  });

  it("a traveller is never locked however long away", () => {
    expect(run([{ type: "background", at: 0 }, { type: "foreground", at: 10 * LOCK_AFTER_MS, isStaff: false }]).locked).toBe(false);
  });

  it("time away counts from the first background event", () => {
    const s = run([{ type: "background", at: 0 }, { type: "background", at: LOCK_AFTER_MS - 10 }, { type: "foreground", at: LOCK_AFTER_MS, isStaff: true }]);
    expect(s.locked).toBe(true);
  });

  it("a quick switch while locked keeps it locked; unlock and sign-out open it", () => {
    const locked = run([{ type: "restored", isStaff: true }, { type: "background", at: 0 }, { type: "foreground", at: 5, isStaff: true }]);
    expect(locked.locked).toBe(true);
    expect(nextLock(locked, { type: "unlocked" }).locked).toBe(false);
    expect(nextLock(locked, { type: "signed-out" }).locked).toBe(false);
  });

  it("offers what the phone can do", () => {
    expect(unlockMethod(0)).toBe("none");
    expect(unlockMethod(1)).toBe("passcode");
    expect(unlockMethod(2)).toBe("biometric-or-passcode");
    expect(unlockMethod(3)).toBe("biometric-or-passcode");
  });
});
