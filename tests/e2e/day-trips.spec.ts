import { test, expect, type Page } from "@playwright/test";

/**
 * Day trips, end to end (spec: docs/superpowers/specs/2026-12-20-single-stop-addons-day-trips.md §7): a
 * single-stop trip with free days offers day trips to nearby places, one tap fills a free day, the price follows,
 * and the map draws it. The atlas, the engine and the UI are the real thing; nothing is mocked.
 */

/** Panaji alone for six nights: free days, and North and South Goa within a short drive. */
const PLAN = "/plan?places=panaji&step=quote";

const price = async (page: Page) =>
  Number((await page.getByTestId("live-price").first().innerText()).replace(/[^\d]/g, ""));

test("a free day is filled with a day trip in one tap, and the price and map follow", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(PLAN);

  // The nearby places load after the first quote, then the tile names what they bring.
  const tile = page.getByRole("button", { name: /Add an outing/ });
  await expect(tile).toContainText(/day trips? from Panaji/, { timeout: 90_000 });
  await expect(page.getByTestId("live-price").first()).toBeVisible();
  const before = await price(page);

  // From a free day in the plan, straight to the day trips with that day first.
  await page.getByRole("button", { name: "Open plan" }).click();
  const fill = page.getByRole("button", { name: /Fill day \d+ with a day trip/ }).first();
  const day = Number((await fill.getAttribute("aria-label"))!.match(/day (\d+)/)![1]);
  await fill.click();

  const card = page.getByTestId("day-trip-north-goa");
  await expect(card).toContainText("each way");
  // Only whole days are offered: never the arrival day or the flight home.
  const options = await card.getByRole("combobox").locator("option").allInnerTexts();
  expect(options.some((o) => /^Day 1 /.test(o))).toBe(false);
  await card.getByRole("button", { name: `Fill free day ${day}` }).click();
  await page.keyboard.press("Escape");

  // The day says what it is, the price went up by the day trip, and the map draws it.
  await expect(page.getByTestId("days-preview")).toContainText("Day trip · North Goa");
  await expect.poll(() => price(page)).toBeGreaterThan(before);
  await expect(page.getByTestId("journey-map").getByTestId("map-day-trip")).toHaveCount(1);
  await expect(page.getByTestId("journey-map").getByRole("img")).toHaveAttribute("aria-label", /Day trip to North Goa/);
});

test("a stop with free days and nothing nearby says so, and offers another stop", async ({ page }) => {
  await page.goto("/plan?places=mysuru&step=quote");
  const tile = page.getByRole("button", { name: /Nothing more to add in Mysuru/ });
  await expect(tile).toBeVisible({ timeout: 90_000 });
  await tile.click();
  // Back on the map, to pick a stop.
  await expect(page.getByTestId("place-search")).toBeVisible();
});
