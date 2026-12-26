import { expect, test, type APIResponse } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { partialRoundGhinPaste } from "../src/pages/ghinScorePasteFixtures";

async function ok(response: APIResponse) {
  expect(response.ok(), `${response.status()} ${response.url()} ${await response.text()}`).toBeTruthy();
  return response;
}

// Keep this regression separate from event-handicap-history.integration.spec.ts
// so it can be installed independently of scoring changes.
test("GHIN paste retains a 14-hole partial score and its official differential", async ({ page, request }) => {
  test.setTimeout(120_000);
  expect(await (await ok(await request.get("/api/e2e/identity"))).json()).toEqual({
    profile: "e2e", database: "myrtle_trip_e2e_test",
  });
  const token = randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();
  const name = `Playwright Partial${token}`;
  const player = await (await ok(await request.post("/api/players", { data: {
    firstName: "Playwright", lastName: `Partial${token}`, displayName: name,
    active: true, gender: "M", handicapMethod: "GHIN",
  } }))).json();
  const playerId = player.playerId as number;
  expect(playerId).toBeGreaterThan(0);
  const tripId = await (await ok(await request.post("/api/trips", { data: {
    name: `Playwright Partial History ${token}`, tripYear: 2027, tripCode: `PARTIAL_${token}`,
    entryFee: 0, tripStartDate: "2027-09-01", tripEndDate: "2027-09-02",
    plannedRoundCount: 1, handicapsEnabled: true, handicapMethod: "GHIN_HISTORY",
    playerIds: [playerId],
  } }))).json() as number;
  expect(tripId).toBeGreaterThan(0);
  const historyPath = `/api/trips/${tripId}/manual-score-history`;
  const readHistory = async () => await (await ok(await request.get(historyPath))).json() as {
    playerId: number; postingOrder: number; grossScore: number; holesPlayed: number;
    differential: number; scoreType: string;
  }[];

  await page.goto(`/trips/${tripId}/manual-score-history`);
  const panel = page.getByRole("region", { name: "Paste GHIN Scores" });
  const select = panel.getByLabel("Golfer");
  await expect(select.getByRole("option", { name })).toBeAttached();
  await select.selectOption(String(playerId));
  await panel.getByLabel("GHIN Revision Scores").fill(partialRoundGhinPaste);
  await panel.getByRole("button", { name: "Preview Scores" }).click();
  const rows = panel.getByRole("table", { name: "GHIN score preview" }).getByRole("row");
  await expect(rows).toHaveCount(21);
  await expect(rows.nth(20).getByRole("cell")).toHaveText([
    "20", "06/2026", "—", "79", "H", "68.9", "129", "-", "29.0", "14",
  ]);
  expect(await readHistory()).toHaveLength(0);
  await panel.getByRole("button", { name: "Commit GHIN Scores" }).click();
  await expect(panel.getByRole("status")).toHaveText(`20 GHIN scores committed for ${name}.`);
  const persisted = await readHistory();
  expect(persisted).toHaveLength(20);
  const partial = persisted.find(row => row.postingOrder === 20);
  expect(partial).toMatchObject({
    playerId, grossScore: 79, holesPlayed: 14, scoreType: "H",
    adjustedGrossScore: 79, differential: 29.0, scoreDate: "2026-06-01",
    courseRating: 68.9, slope: 129, includedInMyrtleCalc: true,
  });
  expect(persisted.find(row => row.postingOrder === 6)).toMatchObject({
    grossScore: 47, holesPlayed: 9, scoreType: "N", differential: 23.7,
  });

  await page.reload();
  await select.selectOption(String(playerId));
  await expect(panel.getByText("20 committed scores", { exact: true })).toBeVisible();
  expect(await readHistory()).toEqual(persisted);
  const card = await (await ok(await request.get(
    `/api/trips/${tripId}/handicap-cards/players/${playerId}?asOfDate=2027-09-01`
  ))).json();
  expect(card).toMatchObject({ tripIndex: 21.8, eligibleScoreCount: 20, windowScoreCount: 20, usedScoreCount: 8 });
  expect(card.scores).toEqual(expect.arrayContaining([expect.objectContaining({
    postingOrder: 20, holesPlayed: 14, grossScore: 79, differential: 29,
    manualDifferentialRequired: false, eligibleForWindow: true, usedInIndex: false,
  })]));
});
