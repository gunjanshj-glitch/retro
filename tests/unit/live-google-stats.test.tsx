import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

describe("LiveGoogleStats", () => {
  it("paints the build-time figures, then swaps in the live ones", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ available: true, rating: 4.8, total: 120 }))),
    );
    const { LiveGoogleStats } = await import("@/lib/live-google-reviews");
    render(<LiveGoogleStats variant="footer" initial={{ rating: "4.9", total: 77 }} />);
    expect(screen.getByText("4.9 ★ from 77 Google reviews")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("4.8 ★ from 120 Google reviews")).toBeTruthy());
    vi.unstubAllGlobals();
  });

  it("shows nothing, not made-up figures, when Google has no data", async () => {
    vi.resetModules();
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ available: false })));
    vi.stubGlobal("fetch", fetchMock);
    const { LiveGoogleStats, WhenGoogleStats } = await import("@/lib/live-google-reviews");
    const { container } = render(
      <WhenGoogleStats initial={null}>
        <span>Google rating</span>
        <LiveGoogleStats variant="footer" initial={null} />
      </WhenGoogleStats>,
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(container.textContent).toBe("");
    vi.unstubAllGlobals();
  });
});
