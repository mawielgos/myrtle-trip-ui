import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { RoundScorecardSummary, ScorecardDetail } from "../src/types/round";
import type { TournamentStandings } from "../src/types/trip";

// Integration test uses the real API and PostgreSQL. Refuse to write unless
// STS is running against the dedicated E2E database.
test.beforeEach(async ({ request }) => {
  const response = await request.get("/api/e2e/identity");
  expect(response.ok(), "Start the backend using the e2e profile on port 8081").toBeTruthy();
  expect(await response.json()).toEqual({ profile: "e2e", database: "myrtle_trip_e2e_test" });
});

test("recalculate two-round tournament standings after correcting an earlier finalized round", async ({ page, request }) => {
  // Two scratch golfers compete in both Low Net and Low Gross over two rounds.
  test.setTimeout(120_000);
  const token = randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();
  const eventName = `Playwright Tournament ${token}`;
  const courseName = `Playwright Course ${token}`;
  const lastName = `Multi${token}`;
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
  await page.getByLabel("Event Code").fill(`MULTI_${token}`);
  await page.getByLabel("Event Start Date").fill("2027-09-01");
  await page.getByLabel("Event End Date").fill("2027-09-05");
  await page.getByLabel("Number of Rounds").fill("2");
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

  // Use the real setup/score APIs for fixtures; existing integration tests
  // already cover the round setup, groups and scoring screens.
  const planned = await request.put(`/api/trips/${tripId}/planned-rounds`, {
    data: { rounds: [1, 2].map(roundNumber => ({
      roundNumber, roundDate: `2027-09-0${roundNumber + 1}`,
      courseId, defaultTeeId: teeId, format: "STROKE_PLAY",
      includeInFourDayStandings: false,
      events: [{ eventType: "INDIVIDUAL_LOW_NET", eventName: "Low Net", eventOrder: 1, handicapPercent: 100 }],
    })) },
  });
  expect(planned.ok(), await planned.text()).toBeTruthy();
  const plannedRounds = await planned.json() as Array<{ plannedRoundId: number; roundNumber: number }>;
  expect(plannedRounds.map(round => round.roundNumber)).toEqual([1, 2]);

  const tournament = await request.put(`/api/trips/${tripId}/tournament`, {
    data: {
      enabled: true, name: "E2E Two-Round Tournament", standingsLabel: "E2E Tournament Standings",
      lowNetEnabled: true, lowGrossEnabled: true, lowNetName: "E2E Low Net", lowGrossName: "E2E Low Gross",
      includedPlannedRoundIds: plannedRounds.map(round => round.plannedRoundId),
    },
  });
  expect(tournament.ok(), await tournament.text()).toBeTruthy();
  expect(await tournament.json()).toMatchObject({
    enabled: true, lowNetEnabled: true, lowGrossEnabled: true,
    rounds: plannedRounds.map(round => ({ plannedRoundId: round.plannedRoundId, configured: true, included: true })),
  });

  await page.goto(`/trips/${tripId}`);
  const startButton = page.getByRole("button", { name: "Start Event", exact: true });
  await expect(startButton).toBeEnabled();
  await startButton.click();
  await expect(page.getByText("Event started successfully.")).toBeVisible();

  const readRounds = async () => {
    const response = await request.get(`/api/trips/${tripId}/rounds`);
    expect(response.ok(), await response.text()).toBeTruthy();
    const listed = await response.json() as Array<{ roundId: number; roundNumber: number }>;
    // Snapshot only stable identity fields; grouping/finalization state changes during the test.
    return listed.map(({ roundId, roundNumber }) => ({ roundId, roundNumber }));
  };
  await expect.poll(async () => (await readRounds()).length).toBe(2);
  const rounds = (await readRounds()).sort((a, b) => a.roundNumber - b.roundNumber);
  expect(rounds.map(round => round.roundNumber)).toEqual([1, 2]);
  const [firstRound, secondRound] = rounds;

  const cardIds = new Map<number, number[]>();
  const scorecardsFor = async (roundId: number) => {
    const response = await request.get(`/api/rounds/${roundId}/scorecards`);
    expect(response.ok(), await response.text()).toBeTruthy();
    const cards = await response.json() as RoundScorecardSummary[];
    expect(cards).toHaveLength(2);
    return playerIds.map((playerId, index) => {
      const card = cards.find(item => item.playerId === playerId);
      expect(card).toMatchObject({ playerId, playerName: playerNames[index] });
      expect(card!.scorecardId).toBeGreaterThan(0);
      return card!;
    });
  };

  const expectCard = async (roundId: number, index: number, scores: number[]) => {
    const id = cardIds.get(roundId)![index];
    const response = await request.get(`/api/scorecards/${id}`);
    expect(response.ok(), await response.text()).toBeTruthy();
    const card = await response.json() as ScorecardDetail;
    const total = scores.reduce((sum, score) => sum + score, 0);
    expect(card).toMatchObject({
      scorecardId: id, playerId: playerIds[index],
      courseHandicap: 0, playingHandicap: 0, grossScore: total, netScore: total,
      adjustedGrossScore: scores.reduce((sum, score) => sum + Math.min(score, 6), 0),
    });
    expect(card.holes.map(hole => ({
      holeNumber: hole.holeNumber, strokes: hole.strokes,
      netStrokes: hole.netStrokes, adjustedStrokes: hole.adjustedStrokes,
    }))).toEqual(scores.map((score, i) => ({
      holeNumber: i + 1, strokes: score, netStrokes: score, adjustedStrokes: Math.min(score, 6),
    })));
  };

  const playRound = async (roundId: number, scores: number[][]) => {
    const cards = await scorecardsFor(roundId);
    cardIds.set(roundId, cards.map(card => card.scorecardId));
    const grouped = await request.put(`/api/rounds/${roundId}/groups`, {
      data: { assignments: cards.map((card, index) => ({
        scorecardId: card.scorecardId, playerId: card.playerId,
        groupNumber: 1, seatOrder: index + 1, roundTeeId: card.roundTeeId,
      })) },
    });
    expect(grouped.ok(), await grouped.text()).toBeTruthy();

    const readiness = async () => {
      const response = await request.get(`/api/rounds/${roundId}/readiness`);
      expect(response.ok(), await response.text()).toBeTruthy();
      return await response.json();
    };
    expect(await readiness()).toMatchObject({ readyForScoring: true, readyForFinalization: false });

    const saved = await request.put(`/api/rounds/${roundId}/scores/bulk`, {
      data: { scorecards: playerIds.map((playerId, index) => ({ playerId, holes: scores[index] })) },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
    for (const [index, holes] of scores.entries()) {
      await expectCard(roundId, index, holes);
    }
    expect(await readiness()).toMatchObject({ readyForFinalization: true, missingScoreCount: 0 });
    const finalized = await request.post(`/api/rounds/${roundId}/finalize`);
    expect(finalized.ok(), await finalized.text()).toBeTruthy();
    expect(await readiness()).toMatchObject({ finalized: true, scoreEntryComplete: true });
  };

  // Initially B wins by one stroke. Correcting A's hole 4 from 7 to 4
  // reverses the tournament winner without changing either player's round 2.
  const a = [4, 5, 3, 7, 4, 4, 5, 4, 4, 5, 4, 4, 3, 4, 6, 4, 5, 4]; // 79
  const b = [5, 5, 5, 5, 5, 5, ...Array<number>(12).fill(4)]; // 78
  const second = Array<number>(18).fill(4); // 72
  const correctedA = a.map((score, i) => i === 3 ? 4 : score); // 76
  const competitions = ["LOW_NET", "LOW_GROSS"] as const;

  const expectStandings = async (roundScores: number[][], final: boolean, order: number[]) => {
    const completedRounds = roundScores[0].length;
    for (const competition of competitions) {
      const response = await request.get(`/api/trips/${tripId}/tournament-standings?competition=${competition}`);
      expect(response.ok(), await response.text()).toBeTruthy();
      const standings = await response.json() as TournamentStandings;
      expect(standings).toMatchObject({
        tripId, competitionType: competition, requiredRounds: 2, completedRounds,
        leaderboardFinal: final, leaderboardParTotal: completedRounds * 72,
      });
      expect(standings.roundLabels).toHaveLength(completedRounds);
      expect(standings.rows.map(row => row.playerId)).toEqual(order.map(index => playerIds[index]));
      for (const [place, index] of order.entries()) {
        const total = roundScores[index].reduce((sum, score) => sum + score, 0);
        expect(standings.rows[place]).toMatchObject({
          playerId: playerIds[index], playerName: playerNames[index], position: place + 1,
          totalScore: total, totalToPar: total - completedRounds * 72,
          completedRounds, tournamentComplete: final,
          rounds: roundScores[index].map((score, i) => ({
            roundId: rounds[i].roundId, roundNumber: i + 1, score, toPar: score - 72,
          })),
        });
      }
    }
  };

  const expectVisibleStandings = async (roundScores: number[][], order: number[]) => {
    for (const competition of competitions) {
      await page.goto(`/trips/${tripId}/tournament-standings?competition=${competition}`);
      await page.reload();
      const table = page.locator(".tournament-standings-print-table");
      await expect(table.getByRole("columnheader", { name: competition === "LOW_GROSS" ? "Gross" : "Net", exact: true })).toHaveCount(2);
      const rows = table.locator("tbody tr");
      await expect(rows).toHaveCount(2);
      for (const [place, index] of order.entries()) {
        const cells = rows.nth(place).locator("td");
        const [r1, r2] = roundScores[index];
        await expect(cells.nth(0)).toHaveText(String(place + 1));
        await expect(cells.nth(1)).toHaveText(playerNames[index]);
        await expect(cells.nth(2)).toHaveText(String(r1));
        await expect(cells.nth(4)).toHaveText(String(r2));
        await expect(cells.nth(6)).toHaveText(String(r1 + r2));
      }
    }
  };

  await playRound(firstRound.roundId, [a, b]);
  await expectStandings([[79], [78]], false, [1, 0]);

  await playRound(secondRound.roundId, [second, second]);
  await expectStandings([[79, 72], [78, 72]], true, [1, 0]);
  await expectVisibleStandings([[79, 72], [78, 72]], [1, 0]);

  const completed = await request.post(`/api/trips/${tripId}/complete`);
  expect(completed.ok(), await completed.text()).toBeTruthy();
  const enabled = await request.post(`/api/trips/${tripId}/correction-mode/enable`);
  expect(enabled.ok(), await enabled.text()).toBeTruthy();
  const corrected = await request.put(`/api/rounds/${firstRound.roundId}/corrections`, {
    data: { playerCorrections: [{ playerId: playerIds[0], holes: correctedA }], refreshHandicaps: false },
  });
  expect(corrected.ok(), await corrected.text()).toBeTruthy();
  const disabled = await request.post(`/api/trips/${tripId}/correction-mode/disable`);
  expect(disabled.ok(), await disabled.text()).toBeTruthy();

  // Fresh reads verify correction persistence, unaffected scores, and the
  // completed-event lock on both rounds after closing correction mode.
  expect((await readRounds()).sort((a, b) => a.roundNumber - b.roundNumber)).toEqual(rounds);
  for (const round of rounds) {
    const status = await request.get(`/api/rounds/${round.roundId}/status`);
    expect(status.ok(), await status.text()).toBeTruthy();
    expect(await status.json()).toMatchObject({ finalized: true, tripStatus: "COMPLETE", tripLocked: true });
  }
  await expectCard(firstRound.roundId, 0, correctedA);
  await expectCard(firstRound.roundId, 1, b);
  await expectCard(secondRound.roundId, 0, second);
  await expectCard(secondRound.roundId, 1, second);
  await expectStandings([[76, 72], [78, 72]], true, [0, 1]);
  await expectVisibleStandings([[76, 72], [78, 72]], [0, 1]);
});
