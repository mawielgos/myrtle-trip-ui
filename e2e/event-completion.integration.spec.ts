import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { RoundScorecardSummary, ScorecardDetail } from "../src/types/round";
import type { RoundEventsResultResponse } from "../src/types/roundEvent";
import type { RoundCorrectionLog } from "../src/types/roundCorrection";

// Integration test uses the real API and PostgreSQL. Refuse to write unless
// STS is running against the dedicated E2E database.
test.beforeEach(async ({ request }) => {
  const response = await request.get("/api/e2e/identity");
  expect(response.ok(), "Start the backend using the e2e profile on port 8081").toBeTruthy();
  expect(await response.json()).toEqual({ profile: "e2e", database: "myrtle_trip_e2e_test" });
});

test("complete and lock event, allow authorized corrections, and restore the lock after exiting correction mode", async ({ page, request }) => {
  // Create an isolated scratch event, then exercise the completed-event lifecycle.
  test.setTimeout(120_000);
  const token = randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();
  const eventName = `Playwright Completion ${token}`;
  const courseName = `Playwright Course ${token}`;
  const lastName = `Complete${token}`;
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
  await page.getByLabel("Event Code").fill(`COMPLETE_${token}`);
  await page.getByLabel("Event Start Date").fill("2027-09-01");
  await page.getByLabel("Event End Date").fill("2027-09-05");
  await page.getByLabel("Number of Rounds").fill("1");
  await page.getByRole("checkbox", { name: /Scratch \/ no handicaps/ }).check();
  await page.getByLabel("Search Players").fill(lastName);
  const playerRow = page.getByRole("row").filter({ hasText: lastName });
  await expect(playerRow).toHaveCount(1);
  await playerRow.getByRole("checkbox").check();
  const [createdEvent] = await Promise.all([
    page.waitForResponse(response =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/api/trips",
      { timeout: 30_000 },
    ),
    page.getByRole("button", { name: "Save Event", exact: true }).click(),
  ]);
  expect(createdEvent.ok(), await createdEvent.text()).toBeTruthy();
  const tripId = Number(await createdEvent.json());
  expect(tripId).toBeGreaterThan(0);
  await expect(page).toHaveURL(new RegExp(`/trips/${tripId}$`), { timeout: 15_000 });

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

  const scores = [4, 5, 3, 7, 4, 4, 5, 4, 4, 5, 4, 4, 3, 4, 6, 4, 5, 4]; // 79, AGS 78
  const corrected = scores.map((score, index) => index === 3 ? 4 : score); // 76, AGS 76
  const tripPath = `/trips/${tripId}`;
  const resultsPath = `/rounds/${round.roundId}/results`;
  const correctionPath = `/api/rounds/${round.roundId}/corrections`;

  const readTrip = async () => {
    const response = await request.get(`/api/trips/${tripId}`);
    expect(response.ok(), await response.text()).toBeTruthy();
    return await response.json();
  };
  const expectEventState = async (status: string, correctionMode: boolean, finalized: boolean) => {
    expect(await readTrip()).toMatchObject({ tripId, status, correctionMode });
    const response = await request.get(`/api/rounds/${round.roundId}/status`);
    expect(response.ok(), await response.text()).toBeTruthy();
    expect(await response.json()).toMatchObject({
      roundId: round.roundId, finalized, tripStatus: status, tripCorrectionMode: correctionMode,
      tripLocked: status === "COMPLETE" && !correctionMode,
    });
  };
  const expectSavedScores = async (expected: number[]) => {
    const detail = await readScorecard();
    const total = expected.reduce((sum, score) => sum + score, 0);
    expect(detail).toMatchObject({
      playerId, scorecardId, grossScore: total, netScore: total,
      adjustedGrossScore: expected.reduce((sum, score) => sum + Math.min(6, score), 0),
    });
    expect(detail.holes.map(hole => hole.strokes)).toEqual(expected);
  };
  const expectResult = async (total: number) => {
    const response = await request.get(`/api/round-events/round/${round.roundId}/results`);
    expect(response.ok(), await response.text()).toBeTruthy();
    const results = await response.json() as RoundEventsResultResponse;
    const event = results.events.find(item => item.resultKind === "INDIVIDUAL");
    expect(event?.individualResults).toEqual([{
      playerId, playerName, rank: 1, grossTotal: total, netTotal: total,
    }]);
  };
  const readAudit = async () => {
    const response = await request.get(correctionPath);
    expect(response.ok(), await response.text()).toBeTruthy();
    return await response.json() as RoundCorrectionLog[];
  };
  const expectLockedCorrectionRejected = async (attempted: number[]) => {
    const response = await request.put(correctionPath, {
      data: { playerCorrections: [{ playerId, holes: attempted }], refreshHandicaps: false },
    });
    expect(response.status(), await response.text()).toBe(409);
    expect((await response.json()).error).toContain("Trip is complete. Enable correction mode");
  };
  const expectGroupsLocked = async () => {
    const before = await readGroups();
    // Submit the existing, valid assignment to isolate the lock guard.
    const response = await request.put(`/api/rounds/${round.roundId}/groups`, {
      data: { assignments: [{ scorecardId, playerId, groupNumber: 1, seatOrder: 1 }] },
    });
    expect(response.status(), await response.text()).toBe(409);
    expect((await response.json()).error).toContain("Trip is complete");
    expect(await readGroups()).toEqual(before);
  };
  const openEvent = async () => {
    await page.goto(tripPath);
    await expect(page.getByRole("heading", { name: new RegExp(eventName) })).toBeVisible();
  };
  const scoreInputs = page.locator("tr.scorecard-player-row").filter({ hasText: playerName })
    .locator("input.scorecard-score-input");
  const expectScoreInputs = async (expected: number[], readOnly: boolean) => {
    await expect(scoreInputs).toHaveCount(18);
    for (let index = 0; index < 18; index++) {
      await expect(scoreInputs.nth(index)).toHaveValue(String(expected[index]));
      if (readOnly) await expect(scoreInputs.nth(index)).toBeDisabled();
      else await expect(scoreInputs.nth(index)).toBeEnabled();
    }
  };
  const openLockedScores = async (expected: number[]) => {
    await page.goto(resultsPath);
    await expect(page.getByRole("heading", { name: "Round Results", exact: true })).toBeVisible();
    await expect(page.getByText("Finalized", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit Corrections", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "View Scores", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/rounds/${round.roundId}/scoring$`));
    await expectScoreInputs(expected, true);
    await expect(page.getByRole("button", { name: "Save Corrections", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Save Scores", exact: true })).toHaveCount(0);
  };

  // Before finalization, neither completing the event nor enabling corrections is permitted.
  await expectEventState("IN_PROGRESS", false, false);
  const prematureComplete = await request.post(`/api/trips/${tripId}/complete`);
  expect(prematureComplete.status(), await prematureComplete.text()).toBe(409);
  expect((await prematureComplete.json()).error).toContain("all rounds are finalized");
  const prematureMode = await request.post(`/api/trips/${tripId}/correction-mode/enable`);
  expect(prematureMode.status(), await prematureMode.text()).toBe(409);
  expect((await prematureMode.json()).error).toContain("only be enabled after the trip is complete");
  await openEvent();
  await expect(page.getByRole("button", { name: "Complete Event", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Enter Correction Mode", exact: true })).toHaveCount(0);
  await expectEventState("IN_PROGRESS", false, false);

  // Scoring/finalization already have dedicated integration coverage. Use the
  // real API to establish the finalized-round prerequisite for this lifecycle test.
  const save = await request.put(`/api/rounds/${round.roundId}/scores/bulk`, {
    data: { scorecards: [{ playerId, holes: scores }] },
  });
  expect(save.ok(), await save.text()).toBeTruthy();
  const finalize = await request.post(`/api/rounds/${round.roundId}/finalize`);
  expect(finalize.ok(), await finalize.text()).toBeTruthy();
  await expectSavedScores(scores);
  await expectEventState("IN_PROGRESS", false, true);

  // Completing the final round does not automatically complete the event.
  // Use the explicit Event Detail command and confirmation dialog.
  await openEvent();
  await page.getByRole("button", { name: "Complete Event", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: "Complete Event" });
  await expect(confirm).toBeVisible();
  const [completed] = await Promise.all([
    page.waitForResponse(response =>
      new URL(response.url()).pathname === `/api/trips/${tripId}/complete` &&
      response.request().method() === "POST"),
    confirm.getByRole("button", { name: "Complete Event", exact: true }).click(),
  ]);
  expect(completed.ok(), await completed.text()).toBeTruthy();
  await expect(page.getByText("Event Complete — Locked", { exact: true })).toBeVisible();
  await expectEventState("COMPLETE", false, true);
  await page.reload();
  await expect(page.getByText("Event Complete — Locked", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Enter Correction Mode", exact: true })).toBeEnabled();
  await expectLockedCorrectionRejected(corrected);
  await expectGroupsLocked();
  await expectSavedScores(scores);
  await expectResult(79);
  expect(await readAudit()).toHaveLength(0);
  await openLockedScores(scores);

  // Enable Correction Mode through Event Detail, and verify it survives reload.
  await page.getByRole("button", { name: "Event Detail", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/trips/${tripId}$`));
  await page.getByRole("button", { name: "Enter Correction Mode", exact: true }).click();
  await expect(page.getByText("Correction mode enabled.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Exit Correction Mode", exact: true })).toBeVisible();
  await expectEventState("COMPLETE", true, true);
  await page.reload();
  await expect(page.getByRole("button", { name: "Exit Correction Mode", exact: true })).toBeVisible();
  // Correction Mode permits score and tee corrections, not structural group edits.
  await expectGroupsLocked();

  await page.goto(resultsPath);
  await page.getByRole("button", { name: "Edit Corrections", exact: true }).click();
  await expectScoreInputs(scores, false);
  const saveCorrection = page.getByRole("button", { name: "Save Corrections", exact: true }).first();
  await expect(saveCorrection).toBeDisabled();
  await scoreInputs.nth(3).fill("4");
  await expect(saveCorrection).toBeEnabled();
  const [changed] = await Promise.all([
    page.waitForResponse(response =>
      new URL(response.url()).pathname === correctionPath &&
      response.request().method() === "PUT"),
    saveCorrection.click(),
  ]);
  expect(changed.ok(), await changed.text()).toBeTruthy();
  await expect(page.getByText("Corrections saved.", { exact: true })).toBeVisible();
  await expectSavedScores(corrected);
  await expectResult(76);
  await expectEventState("COMPLETE", true, true);
  const audit = await readAudit();
  expect(audit.some(log => log.playerId === playerId && log.correctionType === "SCORE_CHANGE" &&
    log.previousValue?.includes("grossScore=79") && log.newValue?.includes("grossScore=76"))).toBe(true);

  // Close Correction Mode and confirm the original lock is restored by UI and API.
  await page.getByRole("button", { name: "Event Detail", exact: true }).click();
  await page.getByRole("button", { name: "Exit Correction Mode", exact: true }).click();
  await expect(page.getByText("Event Complete — Locked", { exact: true })).toBeVisible();
  await expectEventState("COMPLETE", false, true);
  await page.reload();
  await expect(page.getByText("Event Complete — Locked", { exact: true })).toBeVisible();
  await expectLockedCorrectionRejected(scores);
  await expectSavedScores(corrected);
  await expectResult(76);
  expect(await readAudit()).toEqual(audit);
  await openLockedScores(corrected);
  await expectEventState("COMPLETE", false, true);
});
