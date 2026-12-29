import { expect, test } from "@playwright/test";
import type { PublishedEvent } from "../src/api/participantPortalApi";

const event: PublishedEvent = {
  eventName: "Spring Golf Trip",
  startDate: "2027-04-20",
  endDate: "2027-04-23",
  publishedAt: "2027-04-23T18:00:00Z",
  rounds: [],
  content: {
    roundDetails: [],
    standings: [{
      name: "4-Round Low Net",
      scoreLabel: "Net",
      completedRounds: 4,
      requiredRounds: 4,
      finalLeaderboard: true,
      rows: [
        { name: "Longfirstname Longlastname Jr.", position: 1, total: 290, toPar: 4,
          completedRounds: 4, winnings: 100, rounds: [70, 79, 68, 73].map((score, i) => ({ roundNumber: i + 1, score })) },
        { name: "Second Golfer", position: 2, total: 292, toPar: 6,
          completedRounds: 4, winnings: 72.5, rounds: [75, 79, 67, 71].map((score, i) => ({ roundNumber: i + 1, score })) },
      ],
    }],
  },
};

test("participant standings fit a phone with optional round scores and retain desktop detail", async ({ page }) => {
  await page.route("**/api/runtime", route => route.fulfill({ json: { mode: "offline" } }));
  await page.route("**/api/participant/event", route => route.fulfill({ json: event }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/participant#${"A".repeat(43)}`);
  await page.getByRole("button", { name: "Standings" }).click();
  const region = page.getByRole("region", { name: "4-Round Low Net leaderboard" });
  const show = page.getByRole("button", { name: "Show round scores" });
  const hide = page.getByRole("button", { name: "Hide round scores" });

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(region.getByRole("columnheader")).toHaveCount(5);
    await expect(show).toHaveAttribute("aria-expanded", "false");
    await expect(region.getByText("$100.00")).toBeVisible();
    // Check the scroll region itself as well as the page, so a clipped
    // winnings column cannot pass merely because overflow is contained.
    expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
    await show.click();
    await expect(hide).toHaveAttribute("aria-expanded", "true");
    await expect(region.getByRole("columnheader")).toHaveCount(9);
    await expect(region.getByRole("columnheader", { name: "Rd 4" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
    await hide.click();
    await expect(region.getByRole("columnheader")).toHaveCount(5);
    expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
  }

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(show).toBeHidden();
  await expect(region.getByRole("columnheader")).toHaveCount(9);
  await expect(region.getByRole("columnheader", { name: "Rd 4" })).toBeVisible();
  expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
});
