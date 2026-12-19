import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { RoundScorecardSummary, ScorecardDetail } from "../src/types/round";

// Integration test uses the real API and PostgreSQL. Refuse to write unless
// STS is running against the dedicated E2E database.
test.beforeEach(async ({ request }) => {
  const response = await request.get("/api/e2e/identity");
  expect(response.ok(), "Start the backend using the e2e profile on port 8081").toBeTruthy();
  expect(await response.json()).toEqual({ profile: "e2e", database: "myrtle_trip_e2e_test" });
});

test("save partial and complete round scores with persistent hole scores and calculated totals", async ({ page, request }) => {
  // The test creates its own event, course, player and group, then saves scores twice.
  test.setTimeout(120_000);
  const token = randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();
  const eventName = `Playwright Scoring ${token}`;
  const courseName = `Playwright Course ${token}`;
  const lastName = `Scores${token}`;
  const playerName = `Playwright ${lastName}`;

  await page.goto("/admin/players/new");
  await expect(page.getByRole("heading", { name: "Add Player" })).toBeVisible();
  await page.getByText("First Name", { exact: true }).locator("..").locator("input").fill("Playwright");
  await page.getByText("Last Name", { exact: true }).locator("..").locator("input").fill(lastName);
  await page.getByRole("button", { name: "Save Player" }).click();
  await expect(page).toHaveURL(/\/admin\/players\/\d+$/);
  const playerId = Number(new URL(page.url()).pathname.split("/").at(-1));

  // Ensure this test is independent of course master data in a fresh database.
  // Fixture creation uses actual admin API endpoints, not mocks or direct SQL.
  const courseResponse = await request.post("/api/admin/courses", {
    data: {
      legacyCourseNumber: null, courseName, location: "E2E Test",
      addressLine1: "", addressLine2: "", city: "", state: "",
      postalCode: "", phoneNumber: "", websiteUrl: "", active: true,
    },
  });
  expect(courseResponse.ok(), await courseResponse.text()).toBeTruthy();
  const courseId = (await courseResponse.json()).courseId as number;
  expect(courseId).toBeGreaterThan(0);

  const teeResponse = await request.post(`/api/admin/courses/${courseId}/tees`, {
    data: {
      teeName: "E2E White", effectiveDate: null, retiredDate: null,
      // Equal course rating and par ensures zero course and playing handicap in this scratch test.
      courseRating: 72.0, slope: 125, parTotal: 72, yardageTotal: 6200, active: true,
    },
  });
  expect(teeResponse.ok(), await teeResponse.text()).toBeTruthy();
  const teeId = (await teeResponse.json()).teeId as number;
  expect(teeId).toBeGreaterThan(0);

  // The planning UI only offers men's tees with a complete 18-hole setup.
  // A newly created tee has zero holes and is intentionally excluded.
  const holesResponse = await request.put(`/api/admin/courses/tees/${teeId}/holes`, {
    data: Array.from({ length: 18 }, (_, index) => ({
      holeNumber: index + 1,
      par: 4,
      handicap: index + 1,
      yardage: index < 10 ? 345 : 344,
      womenPar: null,
      womenHandicap: null,
    })),
  });
  expect(holesResponse.ok(), await holesResponse.text()).toBeTruthy();
  expect((await holesResponse.json()).length).toBe(18);

  const eligibleTeesResponse = await request.get(`/api/courses/${courseId}/tees`);
  expect(eligibleTeesResponse.ok()).toBeTruthy();
  const eligibleTees = await eligibleTeesResponse.json() as Array<{
    courseTeeId: number; holeCount: number;
  }>;
  expect(eligibleTees.find((tee) => tee.courseTeeId === teeId)?.holeCount).toBe(18);

  await page.goto("/trips/new");
  await expect(page.getByRole("heading", { name: "Create Event" })).toBeVisible();
  await page.getByLabel("Event Name").fill(eventName);
  await page.getByLabel("Event Code").fill(`SCORE_${token}`);
  await page.getByLabel("Event Start Date").fill("2027-09-01");
  await page.getByLabel("Event End Date").fill("2027-09-05");
  await page.getByLabel("Number of Rounds").fill("1");
  await page.getByRole("checkbox", { name: /Scratch \/ no handicaps/ }).check();
  await page.getByLabel("Search Players").fill(lastName);
  const playerRow = page.getByRole("row").filter({ hasText: lastName });
  await expect(playerRow).toHaveCount(1);
  await playerRow.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Save Event", exact: true }).click();
  await expect(page).toHaveURL(/\/trips\/\d+$/);
  const tripId = Number(new URL(page.url()).pathname.split("/").at(-1));

  await page.goto(`/trips/${tripId}/planned-rounds`);
  await expect(page.getByRole("heading", { name: "Planned Rounds" })).toBeVisible();
  // A newly created event normally provides one blank planned round.
  // Account for a configuration where no blank round is provisioned yet.
  if ((await page.getByLabel("Date", { exact: true }).count()) === 0) {
    await page.getByRole("button", { name: "Add Round" }).first().click();
  }
  await page.getByLabel("Date", { exact: true }).first().fill("2027-09-02");
  // The Date field is inside the expanded round editor, so it is already open.
  // Do not click Round 1 here: that toggles the accordion CLOSED.
  // Identify the course select by its placeholder option to avoid an ambiguous
  // accessible label (the accordion summary also contains "Course").
  const courseSelect = page.locator('select:has(option:text-is("Select course"))').first();
  await expect(courseSelect).toBeVisible();
  await expect(courseSelect.locator(`option[value="${courseId}"]`)).toHaveCount(1);
  await courseSelect.selectOption(String(courseId));
  const teeSelect = page.getByLabel("Men's Default Tee").first();
  await expect(teeSelect.locator(`option[value="${teeId}"]`)).toHaveCount(1);
  await teeSelect.selectOption(String(teeId));
  const gameSelect = page.locator('select:has(option:text-is("Select game"))').first();
  await expect(gameSelect).toBeVisible();
  await expect(gameSelect.locator('option[value="STROKE_PLAY"]')).toHaveCount(1);
  await gameSelect.selectOption("STROKE_PLAY");
  await page.getByRole("button", { name: "Save Planned Rounds" }).first().click();
  await expect(page.getByText(/Planned rounds saved/)).toBeVisible();

  const readRounds = async () => {
    const response = await request.get(`/api/trips/${tripId}/planned-rounds`);
    expect(response.ok()).toBeTruthy();
    return (await response.json()) as Array<{
      roundDate: string; courseId: number; defaultTeeId: number; format: string;
    }>;
  };
  await expect.poll(async () => (await readRounds()).length).toBe(1);
  expect((await readRounds())[0]).toMatchObject({
    roundDate: "2027-09-02", courseId, defaultTeeId: teeId, format: "STROKE_PLAY",
  });

  // A complete planned round plus one active event player should make this
  // scratch event eligible to start. Start through the UI, not via the API.
  await page.goto(`/trips/${tripId}`);
  const startButton = page.getByRole("button", { name: "Start Event", exact: true });
  await expect(startButton).toBeVisible();
  await startButton.click();
  await expect(page.getByText("Event started successfully.")).toBeVisible();

  const getRounds = async () => {
    const response = await request.get(`/api/trips/${tripId}/rounds`);
    expect(response.ok(), await response.text()).toBeTruthy();
    return await response.json() as Array<{ roundId: number; roundNumber: number }>;
  };
  await expect.poll(async () => (await getRounds()).length).toBe(1);
  const [round] = await getRounds();
  expect(round.roundId).toBeGreaterThan(0);

  // Round setup status is the same read model powering the Round Groups UI.
  const getRoundPlayers = async () => {
    const response = await request.get(`/api/rounds/${round.roundId}/setup-status`);
    expect(response.ok(), await response.text()).toBeTruthy();
    const status = await response.json() as { round: { players: Array<{ playerId: number; playerName: string }> } };
    return status.round.players;
  };
  await expect.poll(async () => (await getRoundPlayers()).some(p => p.playerId === playerId)).toBe(true);

  await page.goto(`/rounds/${round.roundId}/groups`);
  await expect(page.getByRole("heading", { name: "Round Groups" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Unassigned Players" })).toBeVisible();
  await expect(page.getByText(playerName).first()).toBeVisible();
  // Use the per-player assignment button in the Unassigned Players section.
  // The button is only rendered after the backend returns the round groups.
  const unassignedHeading = page.getByRole("heading", { name: "Unassigned Players" });
  await expect(unassignedHeading).toBeVisible();
  const unassignedSection = unassignedHeading.locator("xpath=ancestor::section[1]");
  const playerRowInUnassigned = unassignedSection.getByRole("row").filter({ hasText: playerName });
  await expect(playerRowInUnassigned).toHaveCount(1);
  await playerRowInUnassigned.getByRole("button", { name: "Group 1", exact: true }).click();
  await expect(page.getByRole("button", { name: "Save Groups", exact: true }).first()).toBeEnabled();
  await page.getByRole("button", { name: "Save Groups", exact: true }).first().click();
  // The success banner is not a reliable persistence assertion across UI refreshes.
  // Confirm the actual round-group read model below instead.

  // Check the persisted group read-model, rather than only React component state.
  const readGroups = async () => {
    const response = await request.get(`/api/rounds/${round.roundId}/groups`);
    expect(response.ok(), await response.text()).toBeTruthy();
    return await response.json() as {
      groups: Array<{ groupNumber: number; players: Array<{ playerId: number }> }>;
    };
  };
  await expect.poll(async () =>
    (await readGroups()).groups.some(group =>
      group.groupNumber === 1 && group.players.some(player => player.playerId === playerId)
    )
  ).toBe(true);

  await page.reload();
  await expect(page.getByRole("heading", { name: "Round Groups" })).toBeVisible();
  await expect(unassignedSection.getByRole("row").filter({ hasText: playerName })).toHaveCount(0);
  await expect(page.getByText(playerName).first()).toBeVisible();
  expect((await readGroups()).groups.some(group =>
    group.groupNumber === 1 && group.players.some(player => player.playerId === playerId)
  )).toBe(true);

  // Follow the normal workflow from the saved group assignment to scoring.
  await page.getByRole("button", { name: "Continue to Scoring", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/rounds/${round.roundId}/scoring$`));
  await expect(page.getByRole("heading", { name: "Round Scoring", exact: true })).toBeVisible();

  const readinessResponse = await request.get(`/api/rounds/${round.roundId}/readiness`);
  expect(readinessResponse.ok(), await readinessResponse.text()).toBeTruthy();
  const readiness = await readinessResponse.json();
  expect(readiness, JSON.stringify(readiness.blockingIssues)).toMatchObject({
    readyForScoring: true,
    readyForFinalization: false,
  });

  // Identify the exact scorecard without relying on database IDs or existing data.
  const scorecardsResponse = await request.get(`/api/rounds/${round.roundId}/scorecards`);
  expect(scorecardsResponse.ok(), await scorecardsResponse.text()).toBeTruthy();
  const scorecards = await scorecardsResponse.json() as RoundScorecardSummary[];
  expect(scorecards).toHaveLength(1);
  expect(scorecards[0]).toMatchObject({ playerId, playerName });
  const scorecardId = scorecards[0].scorecardId;
  expect(scorecardId).toBeGreaterThan(0);

  const readScorecard = async (): Promise<ScorecardDetail> => {
    const response = await request.get(`/api/scorecards/${scorecardId}`);
    expect(response.ok(), await response.text()).toBeTruthy();
    return await response.json() as ScorecardDetail;
  };

  const scoreRow = page.locator("tr.scorecard-player-row").filter({ hasText: playerName });
  const scoreInputs = scoreRow.locator("input.scorecard-score-input");
  const summaries = scoreRow.locator(".scorecard-summary-cell");
  const playerStatus = scoreRow.locator(".scorecard-player-status");
  // The scoring page renders equivalent top and bottom action panels.
  const saveButton = page.getByRole("button", { name: "Save Scores", exact: true }).first();
  const finalizeButton = page.getByRole("button", { name: "Finalize Round", exact: true }).first();

  await expect(scoreRow).toHaveCount(1);
  await expect(scoreInputs).toHaveCount(18);
  await expect(playerStatus).toHaveText("0/18");
  await expect(saveButton).toBeDisabled();
  await expect(finalizeButton).toBeDisabled();

  const initialScorecard = await readScorecard();
  expect(initialScorecard).toMatchObject({
    playerId, courseHandicap: 0, playingHandicap: 0,
    grossScore: null, adjustedGrossScore: null, netScore: null,
  });
  expect(initialScorecard.holes.map(hole => ({
    holeNumber: hole.holeNumber, par: hole.par, strokes: hole.strokes,
  }))).toEqual(Array.from({ length: 18 }, (_, index) => ({
    holeNumber: index + 1, par: 4, strokes: null,
  })));

  const frontNine = [4, 5, 3, 7, 4, 4, 5, 4, 4]; // OUT 40; posting 39
  const backNine = [5, 4, 4, 3, 4, 6, 4, 5, 4];  // IN 39
  const fullRound = [...frontNine, ...backNine]; // gross/net 79; adjusted gross 78
  const partialRound: Array<number | null> = [...frontNine, ...Array(9).fill(null)];

  const expectInputs = async (scores: Array<number | null>) => {
    await expect(scoreInputs).toHaveCount(18);
    for (let index = 0; index < scores.length; index++) {
      const value = scores[index] == null ? "" : String(scores[index]);
      await expect(scoreInputs.nth(index)).toHaveValue(value);
    }
  };

  const expectPersistedScorecard = async (
    scores: Array<number | null>, gross: number, adjustedGross: number,
  ) => {
    const saved = await readScorecard();
    expect(saved).toMatchObject({
      scorecardId, playerId, courseHandicap: 0, playingHandicap: 0,
      grossScore: gross, adjustedGrossScore: adjustedGross, netScore: gross,
    });
    // All holes are par four; zero handicap means one score of 7 is capped at
    // 6 for posting only. Raw scores and net strokes must be unchanged.
    expect(saved.holes.map(hole => ({
      holeNumber: hole.holeNumber,
      strokes: hole.strokes,
      netStrokes: hole.netStrokes,
      adjustedStrokes: hole.adjustedStrokes,
    }))).toEqual(scores.map((score, index) => ({
      holeNumber: index + 1,
      strokes: score,
      netStrokes: score,
      adjustedStrokes: score == null ? null : Math.min(score, 6),
    })));
  };

  const saveScores = async () => {
    await expect(saveButton).toBeEnabled();
    const [response] = await Promise.all([
      page.waitForResponse(response =>
        new URL(response.url()).pathname === `/api/rounds/${round.roundId}/scores/bulk` &&
        response.request().method() === "PUT",
      ),
      saveButton.click(),
    ]);
    expect(response.ok(), await response.text()).toBeTruthy();
    await expect(page.getByText("Scores saved.", { exact: true })).toBeVisible();
    await expect(saveButton).toBeDisabled();
  };

  // Save a partial scorecard first. The front-nine total updates as scores
  // are entered, and the missing back-nine inputs remain empty.
  for (let index = 0; index < frontNine.length; index++) {
    await scoreInputs.nth(index).fill(String(frontNine[index]));
  }
  await expectInputs(partialRound);
  await expect(playerStatus).toHaveText("9/18");
  await expect(summaries).toHaveCount(5); // OUT, IN, TOTAL, Post, Net
  await expect(summaries.nth(0)).toHaveText("40");
  await expect(summaries.nth(1)).toHaveText("");
  await expect(summaries.nth(2)).toHaveText("40");
  await expect(finalizeButton).toBeDisabled();

  await saveScores();
  await expectPersistedScorecard(partialRound, 40, 39);

  await page.reload();
  await expect(page.getByRole("heading", { name: "Round Scoring", exact: true })).toBeVisible();
  await expectInputs(partialRound);
  await expect(playerStatus).toHaveText("9/18");
  await expect(summaries).toHaveText(["40", "", "40", "", "40"]);
  await expect(saveButton).toBeDisabled();
  // The UI must not permit finalization of an incomplete active scorecard.
  // The direct API finalization guard is intentionally a separate pass.
  await expect(finalizeButton).toBeDisabled();

  // Complete the scorecard without re-entering the already-persisted scores.
  for (let index = 0; index < backNine.length; index++) {
    await scoreInputs.nth(index + 9).fill(String(backNine[index]));
  }
  await expectInputs(fullRound);
  await expect(playerStatus).toHaveText("Complete");
  await expect(summaries.nth(0)).toHaveText("40");
  await expect(summaries.nth(1)).toHaveText("39");
  await expect(summaries.nth(2)).toHaveText("79");
  await expect(summaries.nth(3)).toHaveText("78");

  await saveScores();
  await expectPersistedScorecard(fullRound, 79, 78);

  await page.reload();
  await expect(page.getByRole("heading", { name: "Round Scoring", exact: true })).toBeVisible();
  await expectInputs(fullRound);
  await expect(playerStatus).toHaveText("Complete");
  await expect(summaries).toHaveText(["40", "39", "79", "78", "79"]);
  await expect(saveButton).toBeDisabled();
  await expect(finalizeButton).toBeEnabled();

  // Verify that successful score saving is not itself round finalization.
  const roundStatusResponse = await request.get(`/api/rounds/${round.roundId}/status`);
  expect(roundStatusResponse.ok(), await roundStatusResponse.text()).toBeTruthy();
  expect(await roundStatusResponse.json()).toMatchObject({
    roundId: round.roundId,
    finalized: false,
  });
});
