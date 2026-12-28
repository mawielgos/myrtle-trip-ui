import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { RoundScorecardSummary, ScorecardDetail } from "../src/types/round";
import type { RoundEventResultResponse, RoundEventsResultResponse } from "../src/types/roundEvent";
import type { RoundCorrectionLog } from "../src/types/roundCorrection";

// Integration test uses the real API and PostgreSQL. Refuse to write unless
// STS is running against the dedicated E2E database.
test.beforeEach(async ({ request }) => {
  const response = await request.get("/api/e2e/identity");
  expect(response.ok(), "Start the backend using the e2e profile on port 8081").toBeTruthy();
  expect(await response.json()).toEqual({ profile: "e2e", database: "myrtle_trip_e2e_test" });
});

test("reject incomplete finalized corrections and persist valid score and participation corrections", async ({ page, request }) => {
  // Two players compete in a scratch event. A single hole correction changes the winner.
  test.setTimeout(120_000);
  const token = randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();
  const eventName = `Playwright Corrections ${token}`;
  const courseName = `Playwright Course ${token}`;
  const lastName = `Correct${token}`;
  const playerNames = [`Playwright ${lastName}A`, `Playwright ${lastName}B`];

  const createPlayer = async (suffix: string) => {
    await page.goto("/admin/players/new");
    await expect(page.getByRole("heading", { name: "Add Player" })).toBeVisible();
    await page.getByText("First Name", { exact: true }).locator("..").locator("input").fill("Playwright");
    await page.getByText("Last Name", { exact: true }).locator("..").locator("input").fill(lastName + suffix);
    await page.getByRole("button", { name: "Save Player" }).click();
    await expect(page).toHaveURL(/\/admin\/players\/\d+$/);
    return Number(new URL(page.url()).pathname.split("/").at(-1));
  };
  const playerIds = [await createPlayer("A"), await createPlayer("B")];
  expect(playerIds[0]).not.toBe(playerIds[1]);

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
  await page.getByLabel("Event Code").fill(`CORRECT_${token}`);
  await page.getByLabel("Event Start Date").fill("2027-09-01");
  await page.getByLabel("Event End Date").fill("2027-09-05");
  await page.getByLabel("Number of Rounds").fill("1");
  await page.getByRole("checkbox", { name: /Scratch \/ no handicaps/ }).check();
  await page.getByLabel("Search Players").fill(lastName);
  for (const name of playerNames) {
    const playerRow = page.getByRole("row").filter({ hasText: name });
    await expect(playerRow).toHaveCount(1);
    await playerRow.getByRole("checkbox").check();
  }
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

  // A complete planned round plus two active event players should make this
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
  await expect.poll(async () => {
    const players = await getRoundPlayers();
    return playerIds.every(id => players.some(p => p.playerId === id));
  }).toBe(true);

  await page.goto(`/rounds/${round.roundId}/groups`);
  await expect(page.getByRole("heading", { name: "Round Groups" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Unassigned Players" })).toBeVisible();
  // Use the accessible Move to group selector in the Hold Area.
  const unassignedHeading = page.getByRole("heading", { name: "Unassigned Players" });
  await expect(unassignedHeading).toBeVisible();
  const unassignedSection = unassignedHeading.locator("xpath=ancestor::section[1]");
  for (const playerName of playerNames) {
    const playerRowInUnassigned = unassignedSection.getByRole("row").filter({ hasText: playerName });
    await expect(playerRowInUnassigned).toHaveCount(1);
    await playerRowInUnassigned.getByRole("combobox", { name: "Move to group", exact: true }).selectOption("1");
  }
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
      group.groupNumber === 1 && playerIds.every(id => group.players.some(player => player.playerId === id))
    )
  ).toBe(true);

  await page.reload();
  await expect(page.getByRole("heading", { name: "Round Groups" })).toBeVisible();
  for (const playerName of playerNames) {
    await expect(unassignedSection.getByRole("row").filter({ hasText: playerName })).toHaveCount(0);
    await expect(page.getByText(playerName).first()).toBeVisible();
  }
  expect((await readGroups()).groups.some(group =>
    group.groupNumber === 1 && playerIds.every(id => group.players.some(player => player.playerId === id))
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

  const scorecardsResponse = await request.get(`/api/rounds/${round.roundId}/scorecards`);
  expect(scorecardsResponse.ok(), await scorecardsResponse.text()).toBeTruthy();
  const scorecards = await scorecardsResponse.json() as RoundScorecardSummary[];
  expect(scorecards).toHaveLength(2);
  const scorecardIds = playerIds.map((playerId, index) => {
    const scorecard = scorecards.find(card => card.playerId === playerId);
    expect(scorecard).toMatchObject({ playerId, playerName: playerNames[index] });
    expect(scorecard!.scorecardId).toBeGreaterThan(0);
    return scorecard!.scorecardId;
  });

  const inputs = (index: number) =>
    page.locator("tr.scorecard-player-row").filter({ hasText: playerNames[index] })
      .locator("input.scorecard-score-input");
  const saveScores = page.getByRole("button", { name: "Save Scores", exact: true }).first();
  const finalize = page.getByRole("button", { name: "Finalize Round", exact: true }).first();
  const saveCorrections = page.getByRole("button", { name: "Save Corrections", exact: true }).first();

  // Player A starts one stroke behind player B. A single correction will reverse their order.
  const scoresA = [4, 5, 3, 7, 4, 4, 5, 4, 4, 5, 4, 4, 3, 4, 6, 4, 5, 4]; // 79 / AGS 78
  const scoresB = [5, 5, 5, 5, 5, 5, ...Array<number>(12).fill(4)]; // 78
  const correctedA = scoresA.map((score, index) => index === 3 ? 4 : score); // 76 / AGS 76

  // Verify both raw hole scores and calculated values in the database-backed read model.
  const expectScorecard = async (index: number, scores: Array<number | null>, gross: number, adjusted: number) => {
    const response = await request.get(`/api/scorecards/${scorecardIds[index]}`);
    expect(response.ok(), await response.text()).toBeTruthy();
    const detail = await response.json() as ScorecardDetail;
    expect(detail).toMatchObject({
      playerId: playerIds[index], scorecardId: scorecardIds[index],
      courseHandicap: 0, playingHandicap: 0,
      grossScore: gross, adjustedGrossScore: adjusted, netScore: gross,
    });
    expect(detail.holes.map(hole => ({
      holeNumber: hole.holeNumber,
      strokes: hole.strokes,
      adjustedStrokes: hole.adjustedStrokes,
      netStrokes: hole.netStrokes,
    }))).toEqual(scores.map((score, i) => ({
      holeNumber: i + 1, strokes: score, adjustedStrokes: score == null ? null : Math.min(score, 6), netStrokes: score,
    })));
    return detail;
  };
  const expectInputs = async (index: number, scores: number[]) => {
    await expect(inputs(index)).toHaveCount(18);
    for (let hole = 0; hole < 18; hole++) {
      await expect(inputs(index).nth(hole)).toHaveValue(String(scores[hole]));
    }
  };
  const expectFinalized = async () => {
    const response = await request.get(`/api/rounds/${round.roundId}/status`);
    expect(response.ok(), await response.text()).toBeTruthy();
    expect(await response.json()).toMatchObject({ roundId: round.roundId, finalized: true, tripLocked: false });
    const readiness = await request.get(`/api/rounds/${round.roundId}/readiness`);
    expect(readiness.ok(), await readiness.text()).toBeTruthy();
    expect(await readiness.json()).toMatchObject({
      finalized: true, scoreEntryComplete: true, readyForFinalization: false, missingScoreCount: 0,
    });
  };

  const readIndividualResults = async (): Promise<RoundEventResultResponse> => {
    const response = await request.get(`/api/round-events/round/${round.roundId}/results`);
    expect(response.ok(), await response.text()).toBeTruthy();
    const results = await response.json() as RoundEventsResultResponse;
    const event = results.events.find(item => item.resultKind === "INDIVIDUAL");
    expect(event, JSON.stringify(results.events)).toBeDefined();
    return event!;
  };
  const expectResults = async (first: number, second: number, totalA: number) => {
    const event = await readIndividualResults();
    const totals = [totalA, 78];
    const expected = [first, second].map((index, place) => ({
      playerId: playerIds[index], playerName: playerNames[index],
      rank: place + 1, grossTotal: totals[index], netTotal: totals[index], playingHandicap: 0,
    }));
    expect(event.individualResults).toEqual(expected);

    // Check the user-facing low-net standings, including the competition PH column.
    expect(event.eventType).toBe("INDIVIDUAL_LOW_NET");
    const eventTable = page.locator(".round-results-event-result-block").filter({
      has: page.getByRole("heading", { name: event.eventName, exact: true }),
    });
    await expect(eventTable).toHaveCount(1);
    const resultRows = eventTable.locator("tbody tr");
    await expect(resultRows).toHaveCount(2);
    for (let place = 0; place < 2; place++) {
      const result = expected[place];
      await expect(resultRows.nth(place).locator("td")).toHaveText([
        String(result.rank), result.playerName, String(result.grossTotal),
        String(result.grossTotal), String(result.playingHandicap), String(result.netTotal),
      ]);
    }
  };
  const openResults = async () => {
    await page.getByRole("button", { name: "Results", exact: true }).first().click();
    await expect(page).toHaveURL(new RegExp(`/rounds/${round.roundId}/results$`));
    await expect(page.getByRole("heading", { name: "Round Results", exact: true })).toBeVisible();
    await expect(page.getByText("Finalized", { exact: true })).toBeVisible();
  };
  const readAudit = async (): Promise<RoundCorrectionLog[]> => {
    const response = await request.get(`/api/rounds/${round.roundId}/corrections`);
    expect(response.ok(), await response.text()).toBeTruthy();
    return await response.json() as RoundCorrectionLog[];
  };

  for (const [index, scores] of [scoresA, scoresB].entries()) {
    await expect(inputs(index)).toHaveCount(18);
    for (let hole = 0; hole < 18; hole++) {
      await inputs(index).nth(hole).fill(String(scores[hole]));
    }
  }
  await expectInputs(0, scoresA);
  await expectInputs(1, scoresB);
  await expect(saveScores).toBeEnabled();
  const [saved] = await Promise.all([
    page.waitForResponse(response =>
      new URL(response.url()).pathname === `/api/rounds/${round.roundId}/scores/bulk` &&
      response.request().method() === "PUT",
    ),
    saveScores.click(),
  ]);
  expect(saved.ok(), await saved.text()).toBeTruthy();
  await expect(page.getByText("Scores saved.", { exact: true })).toBeVisible();
  await expectScorecard(0, scoresA, 79, 78);
  await expectScorecard(1, scoresB, 78, 78);
  await expect(finalize).toBeEnabled();
  const [finalized] = await Promise.all([
    page.waitForResponse(response =>
      new URL(response.url()).pathname === `/api/rounds/${round.roundId}/finalize` &&
      response.request().method() === "POST",
    ),
    finalize.click(),
  ]);
  expect(finalized.ok(), await finalized.text()).toBeTruthy();
  await expect(page.getByText("Round finalized.", { exact: true })).toBeVisible();
  await expectFinalized();
  await expectScorecard(0, scoresA, 79, 78);
  await expectScorecard(1, scoresB, 78, 78);
  await openResults();
  await expectResults(1, 0, 79);
  expect(await readAudit()).toHaveLength(0);

  // One valid change plus one incomplete scorecard must be rejected atomically.
  // This request deliberately bypasses the UI and updates two cards.
  const incompleteB: Array<number | null> = [...scoresB];
  incompleteB[0] = null;
  const rejected = await request.put(`/api/rounds/${round.roundId}/corrections`, {
    data: { playerCorrections: [
      { playerId: playerIds[0], holes: correctedA },
      { playerId: playerIds[1], holes: incompleteB },
    ], refreshHandicaps: false },
  });
  expect(rejected.status(), await rejected.text()).toBe(409);
  expect((await rejected.json()).error).toContain("Finalized round correction requires complete scorecards");
  await expectFinalized();
  await expectScorecard(0, scoresA, 79, 78);
  await expectScorecard(1, scoresB, 78, 78);
  expect(await readAudit()).toHaveLength(0);
  await page.reload();
  await expectResults(1, 0, 79);

  // Follow the distinct post-finalization correction workflow from Results.
  await page.getByRole("button", { name: "Edit Corrections", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/rounds/${round.roundId}/scoring$`));
  await expectInputs(0, scoresA);
  await expectInputs(1, scoresB);
  await expect(saveCorrections).toBeDisabled();
  await expect(finalize).toHaveCount(0);

  // Verify the actual UI does not silently save an erased required hole.
  await inputs(0).nth(0).fill("");
  await expect(saveCorrections).toBeEnabled();
  const [rejectedUi] = await Promise.all([
    page.waitForResponse(response =>
      new URL(response.url()).pathname === `/api/rounds/${round.roundId}/corrections` &&
      response.request().method() === "PUT",
    ),
    saveCorrections.click(),
  ]);
  expect(rejectedUi.status(), await rejectedUi.text()).toBe(409);
  await expect(page.getByText(/Finalized round correction requires complete scorecards/)).toBeVisible();
  await expect(inputs(0).nth(0)).toHaveValue("");
  await expect(saveCorrections).toBeEnabled();
  await expectScorecard(0, scoresA, 79, 78);
  await expectScorecard(1, scoresB, 78, 78);
  expect(await readAudit()).toHaveLength(0);
  await expectFinalized();

  // Repair the local draft and apply the valid hole-4 correction.
  await inputs(0).nth(0).fill(String(scoresA[0]));
  await inputs(0).nth(3).fill("4");
  await expect(saveCorrections).toBeEnabled();
  const [correction] = await Promise.all([
    page.waitForResponse(response =>
      new URL(response.url()).pathname === `/api/rounds/${round.roundId}/corrections` &&
      response.request().method() === "PUT",
    ),
    saveCorrections.click(),
  ]);
  expect(correction.ok(), await correction.text()).toBeTruthy();
  expect(await correction.json()).toMatchObject({ success: true });
  await expect(page.getByText("Corrections saved.", { exact: true })).toBeVisible();
  await expect(saveCorrections).toBeDisabled();
  await expectFinalized();
  await expectScorecard(0, correctedA, 76, 76);
  await expectScorecard(1, scoresB, 78, 78);

  // The correction audit records the original and new hole values and totals.
  const auditRecord = (await readAudit()).find(log =>
    log.correctionType === "SCORE_CHANGE" && log.playerId === playerIds[0] &&
    log.previousValue?.includes("grossScore=79") && log.newValue?.includes("grossScore=76")
  );
  expect(auditRecord).toMatchObject({
    roundId: round.roundId, playerId: playerIds[0], playerName: playerNames[0],
  });
  expect(auditRecord!.previousValue).toContain(`holes=${scoresA.join(",")}, grossScore=79, netScore=79`);
  expect(auditRecord!.newValue).toContain(`holes=${correctedA.join(",")}, grossScore=76, netScore=76`);

  // Verify the change survives reload and also changes the displayed finishing order.
  await page.reload();
  await expectInputs(0, correctedA);
  await expectInputs(1, scoresB);
  await expect(saveCorrections).toBeDisabled();
  await openResults();
  await expectResults(0, 1, 76);
  await page.reload();
  await expectResults(0, 1, 76);
  await expect(page.getByText("Finalized", { exact: true })).toBeVisible();
  await expectFinalized();

  // A player who withdraws after hole 9 may legitimately leave holes 10–18
  // empty. The same correction operation changes status and scores together.
  const withdrawnB: Array<number | null> = [...scoresB.slice(0, 9), ...Array(9).fill(null)];
  const withdraw = await request.put(`/api/rounds/${round.roundId}/corrections`, {
    data: {
      participationCorrections: [{ scorecardId: scorecardIds[1], participationStatus: "WITHDRAWN", withdrawalHoleNumber: 9 }],
      playerCorrections: [{ playerId: playerIds[1], holes: withdrawnB }],
      refreshHandicaps: false,
    },
  });
  expect(withdraw.ok(), await withdraw.text()).toBeTruthy();
  expect(await expectScorecard(1, withdrawnB, 42, 42)).toMatchObject({
    participationStatus: "WITHDRAWN", withdrawalHoleNumber: 9,
  });
  await expectFinalized();

  // The alternate participation API must not reopen the golfer's required
  // holes without the scores. Rejection must preserve the withdrawn state.
  const auditBeforeReactivation = await readAudit();
  const reactivation = await request.patch(`/api/scorecards/${scorecardIds[1]}/participation`, {
    data: { participationStatus: "ACTIVE", withdrawalHoleNumber: null },
  });
  expect(reactivation.status(), await reactivation.text()).toBe(409);
  expect((await reactivation.json()).error).toContain("Finalized round correction requires complete scorecards");
  expect(await expectScorecard(1, withdrawnB, 42, 42)).toMatchObject({
    participationStatus: "WITHDRAWN", withdrawalHoleNumber: 9,
  });
  await expectFinalized();
  expect(await readAudit()).toEqual(auditBeforeReactivation);

  // Reactivating with all 18 scores in one correction is valid.
  const restored = await request.put(`/api/rounds/${round.roundId}/corrections`, {
    data: {
      participationCorrections: [{ scorecardId: scorecardIds[1], participationStatus: "ACTIVE", withdrawalHoleNumber: null }],
      playerCorrections: [{ playerId: playerIds[1], holes: scoresB }],
      refreshHandicaps: false,
    },
  });
  expect(restored.ok(), await restored.text()).toBeTruthy();
  expect(await expectScorecard(1, scoresB, 78, 78)).toMatchObject({
    participationStatus: "ACTIVE", withdrawalHoleNumber: null,
  });
  await expectScorecard(0, correctedA, 76, 76);
  await expectFinalized();
  await page.reload();
  await expectResults(0, 1, 76);
});
