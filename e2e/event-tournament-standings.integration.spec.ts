import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { PublishedEvent } from "../src/api/participantPortalApi";
import type { RoundScorecardSummary, ScorecardDetail } from "../src/types/round";
import type { PrizeRecalculationResponse, PrizeSchedule, TournamentStandings } from "../src/types/trip";

// Integration test uses the real API and PostgreSQL. Refuse to write unless
// STS is running against the dedicated E2E database.
test.beforeEach(async ({ request }) => {
  const response = await request.get("/api/e2e/identity");
  expect(response.ok(), "Start the backend using the e2e profile on port 8081").toBeTruthy();
  expect(await response.json()).toEqual({ profile: "e2e", database: "myrtle_trip_e2e_test" });
});

test("persist round and tournament prizes through finalization, tie, winner correction and payout tracking", async ({ page, request, browser }) => {
  // Two scratch golfers compete in both Low Net and Low Gross over two rounds.
  test.setTimeout(180_000);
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
    await page.getByText("Email", { exact: true }).locator("..").locator("input").fill(`gem-${token.toLowerCase()}-${suffix.toLowerCase()}@example.invalid`);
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
  await page.getByLabel("Entry Fee").fill("150");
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

  const prizePath = `/api/trips/${tripId}/prizes`;
  const netKey = "TOURNAMENT_LOW_NET";
  const grossKey = "TOURNAMENT_LOW_GROSS";
  const firstKey = "ROUND_NUMBER_1_EVENT_INDIVIDUAL_LOW_NET";
  const secondKey = "ROUND_NUMBER_2_EVENT_INDIVIDUAL_LOW_NET";
  const configuredPayouts: Record<string, number[]> = {
    [netKey]: [100, 40], [grossKey]: [80, 20], [firstKey]: [30, 10], [secondKey]: [20],
  };
  const prizeRequest = await test.step("Configure the four independent prize schedules", async () => {
    const response = await request.get(prizePath);
    expect(response.ok(), await response.text()).toBeTruthy();
    const schedules = await response.json() as PrizeSchedule[];
    expect(schedules.map(schedule => schedule.gameKey).sort()).toEqual(Object.keys(configuredPayouts).sort());
    const data = { schedules: schedules.map(schedule => ({
      gameKey: schedule.gameKey, gameName: schedule.gameName,
      resultScope: schedule.resultScope, payoutUnit: schedule.payoutUnit,
      payouts: configuredPayouts[schedule.gameKey].map((amountPerPlayer, index) => ({
        finishingPlace: index + 1, amountPerPlayer,
      })),
    })) };
    const saved = await request.put(prizePath, { data });
    expect(saved.ok(), await saved.text()).toBeTruthy();
    const persisted = await request.get(prizePath);
    expect(persisted.ok(), await persisted.text()).toBeTruthy();
    const savedSchedules = await persisted.json() as PrizeSchedule[];
    for (const schedule of data.schedules) {
      expect(savedSchedules.find(item => item.gameKey === schedule.gameKey)).toMatchObject(schedule);
    }
    return data;
  });

  const readWinnings = async () => {
    const response = await request.get(`${prizePath}/winnings`);
    expect(response.ok(), await response.text()).toBeTruthy();
    return await response.json() as PrizeRecalculationResponse;
  };

  // Compare actual persisted rows, not just the amounts computed by the standings API.
  // The signature includes schedule, recipient, rank and amount; count also catches duplicates.
  type ExpectedPrize = [key: string, playerIndex: number, rank: number, amount: number];
  const expectWinnings = async (expected: ExpectedPrize[]) => {
    const actual = await readWinnings();
    expect(actual.tripId).toBe(tripId);
    expect(actual.winnings).toHaveLength(expected.length);
    expect(actual.winnings.map(w => [w.gameKey, w.playerId, w.sourceRank, w.amount].join(":")).sort())
      .toEqual(expected.map(([key, index, rank, amount]) => [key, playerIds[index], rank, amount].join(":")).sort());
    for (const winning of actual.winnings) {
      expect(winning.winningId).toBeGreaterThan(0);
      const roundId = winning.gameKey === firstKey ? firstRound.roundId :
        winning.gameKey === secondKey ? secondRound.roundId : null;
      expect(winning.roundId ?? null).toBe(roundId);
    }
    const totals = playerIds.map((playerId, index) => ({
      playerId, playerName: playerNames[index],
      totalAmount: expected.filter(row => row[1] === index).reduce((sum, row) => sum + row[3], 0),
    })).filter(row => row.totalAmount > 0).sort((a, b) => a.playerId - b.playerId);
    expect(actual.playerTotals.map(({ playerId, playerName, totalAmount }) =>
      ({ playerId, playerName, totalAmount })).sort((a, b) => a.playerId - b.playerId)).toEqual(totals);
    expect(actual.totalAmount).toBe(expected.reduce((sum, row) => sum + row[3], 0));
    return actual;
  };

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

  const portalPath = `/api/trips/${tripId}/participant-portal/publish`;
  let participantToken: string | undefined;
  const readPublication = async () => {
    const response = await request.get("/api/participant/event", {
      headers: { "X-Event-Access-Token": participantToken! },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    return await response.json() as PublishedEvent;
  };
  const publish = async () => {
    const response = await request.post(portalPath);
    expect(response.ok(), await response.text()).toBeTruthy();
    const settings = await response.json();
    if (participantToken) expect(settings.accessToken).toBe(participantToken);
    else participantToken = settings.accessToken;
    return readPublication();
  };
  const initialPublication = await publish();
  expect(initialPublication.content?.standings).toEqual([]);
  expect(initialPublication.content?.roundDetails.every(r => !r.finalized && !r.results.length && !r.winnings.length)).toBe(true);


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
      })), groupTeeTimes: [{ groupNumber: 1, teeTime: "11:00:00", startingHole: 1 }] },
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
    const roundNumber = rounds.find(r => r.roundId === roundId)!.roundNumber;
    const draft = await publish();
    const draftDetail = draft.content!.roundDetails.find(r => r.roundNumber === roundNumber)!;
    expect(draftDetail).toMatchObject({ finalized: false, results: [], winnings: [] });
    expect(draftDetail.groups).toMatchObject([{ groupNumber: 1, startingHole: 1,
      players: playerNames.map(name => ({ name, teeName: "E2E White", courseHandicap: 0, playingHandicap: 0 })) }]);
    expect(draftDetail.groups[0].teeTime).toMatch(/^11:00/);
    expect(draft.content!.standings.length).toBe(roundNumber === 1 ? 0 : 2);
    const finalized = await request.post(`/api/rounds/${roundId}/finalize`);
    expect(finalized.ok(), await finalized.text()).toBeTruthy();
    expect(await readiness()).toMatchObject({ finalized: true, scoreEntryComplete: true });
    // Finalization never publishes by itself.
    expect(await readPublication()).toEqual(draft);
    const updated = await publish();
    const published = updated.content!.roundDetails.find(r => r.roundNumber === roundNumber)!;
    expect(published.finalized).toBe(true);
    expect(published.results[0].rows.map(r => r.total).sort((a, b) => a! - b!))
      .toEqual(scores.map(holes => holes.reduce((sum, n) => sum + n, 0)).sort((a, b) => a - b));
    expect(published.winnings).toHaveLength(2);
    expect(updated.content!.standings).toHaveLength(2);
    for (const standing of updated.content!.standings) {
      expect(standing.completedRounds).toBe(roundNumber);
      expect(standing.finalLeaderboard).toBe(roundNumber === 2);
      expect(standing.rows.every(row => roundNumber === 2 ? row.winnings != null : row.winnings == null)).toBe(true);
    }
    expect(JSON.stringify(updated.content)).not.toMatch(/"(?:playerId|roundId|tripId|scorecardId|email|ghin|paid|accessToken)"/);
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
          money: final ? configuredPayouts[competition === "LOW_NET" ? netKey : grossKey][place] : null,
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
        const prize = configuredPayouts[competition === "LOW_NET" ? netKey : grossKey][place];
        await expect(cells.nth(8)).toHaveText(`$${prize.toFixed(2)}`);
      }
    }
  };

  const roundTwoTie: ExpectedPrize[] = [[secondKey, 0, 1, 10], [secondKey, 1, 1, 10]];
  const initialPrizes: ExpectedPrize[] = [
    [firstKey, 1, 1, 30], [firstKey, 0, 2, 10], ...roundTwoTie,
    [netKey, 1, 1, 100], [netKey, 0, 2, 40],
    [grossKey, 1, 1, 80], [grossKey, 0, 2, 20],
  ];
  const correctedPrizes: ExpectedPrize[] = [
    [firstKey, 0, 1, 30], [firstKey, 1, 2, 10], ...roundTwoTie,
    [netKey, 0, 1, 100], [netKey, 1, 2, 40],
    [grossKey, 0, 1, 80], [grossKey, 1, 2, 20],
  ];

  await test.step("Only finalized rounds are payable; unfinished tournament pays nothing", async () => {
    await expectWinnings([]);
    await playRound(firstRound.roundId, [a, b]);
    await expectStandings([[79], [78]], false, [1, 0]);
    await expectWinnings([[firstKey, 1, 1, 30], [firstKey, 0, 2, 10]]);
  });

  await test.step("Finalization persists both tournaments and round-two tied prizes", async () => {
    await playRound(secondRound.roundId, [second, second]);
    await expectStandings([[79, 72], [78, 72]], true, [1, 0]);
    await expectVisibleStandings([[79, 72], [78, 72]], [1, 0]);
    await expectWinnings(initialPrizes); // B $220, A $80
  });

  const completed = await request.post(`/api/trips/${tripId}/complete`);
  expect(completed.ok(), await completed.text()).toBeTruthy();
  const enabled = await request.post(`/api/trips/${tripId}/correction-mode/enable`);
  expect(enabled.ok(), await enabled.text()).toBeTruthy();
  await test.step("Correct to a tie and verify pooled prizes before correcting to a new winner", async () => {
    const tiedA = a.map((score, i) => i === 3 ? 6 : score); // 78
    const tied = await request.put(`/api/rounds/${firstRound.roundId}/corrections`, {
      data: { playerCorrections: [{ playerId: playerIds[0], holes: tiedA }], refreshHandicaps: false },
    });
    expect(tied.ok(), await tied.text()).toBeTruthy();
    await expectCard(firstRound.roundId, 0, tiedA);
    await expectWinnings([
      [firstKey, 0, 1, 20], [firstKey, 1, 1, 20], ...roundTwoTie,
      [netKey, 0, 1, 70], [netKey, 1, 1, 70],
      [grossKey, 0, 1, 50], [grossKey, 1, 1, 50],
    ]);
    for (const competition of competitions) {
      const response = await request.get(`/api/trips/${tripId}/tournament-standings?competition=${competition}`);
      expect(response.ok(), await response.text()).toBeTruthy();
      const standings = await response.json() as TournamentStandings;
      expect(standings.leaderboardFinal).toBe(true);
      expect(standings.rows).toHaveLength(2);
      for (const id of playerIds) {
        expect(standings.rows.find(row => row.playerId === id)).toMatchObject({
          position: 1, totalScore: 150, money: competition === "LOW_NET" ? 70 : 50,
        });
      }
    }
  });

  const beforeCorrectionPublication = await readPublication();
  const corrected = await request.put(`/api/rounds/${firstRound.roundId}/corrections`, {
    data: { playerCorrections: [{ playerId: playerIds[0], holes: correctedA }], refreshHandicaps: false },
  });
  expect(corrected.ok(), await corrected.text()).toBeTruthy();
  // Check the automatically recalculated rows BEFORE invoking the explicit recalculate endpoint.
  await expectWinnings(correctedPrizes);
  expect(await readPublication()).toEqual(beforeCorrectionPublication);
  const correctedPublication = await publish();
  const correctedResult = correctedPublication.content!.roundDetails.find(r => r.roundNumber === 1)!;
  expect(correctedResult.results[0].rows[0]).toMatchObject({ place: 1, name: playerNames[0], total: 76 });
  expect(correctedResult.winnings.find(w => w.playerName === playerNames[0])?.amount).toBe(30);
  for (const standing of correctedPublication.content!.standings) {
    expect(standing.rows[0]).toMatchObject({ name: playerNames[0], position: 1, total: 148 });
  }
  await test.step("Daily email standings use published results as of the selected date", async () => {
    // The current publication contains both rounds (including the correction to round one).
    // Preview only; no delivery attempt to any golfer.
    const preview = async (date: string) => {
      const response = await request.post(`/api/trips/${tripId}/daily-update/preview`, {
        data: { date, subject: "Historical standings test", notes: "", playerIds },
      });
      expect(response.ok(), await response.text()).toBeTruthy();
      return await response.json() as { html: string; text: string; warnings: string[] };
    };
    expect(correctedPublication).not.toHaveProperty("dailyStandings");
    expect(correctedPublication.content).not.toHaveProperty("dailyStandings");

    const before = await preview("2027-09-01");
    expect(before.text).not.toContain("Tournament standings");

    const historical = await preview("2027-09-02");
    expect(historical.warnings).toEqual([]);
    expect(historical.html).toContain("E2E Low Net");
    expect(historical.html).toContain("E2E Low Gross");
    const partial = historical.text.split("Tournament standings")[1]?.split("Tomorrow")[0];
    expect(partial).toBeDefined();
    expect(partial).toContain("Through 1 of 2 rounds");
    expect(partial).toContain(`1 | ${playerNames[0]} | 76 | +4`);
    expect(partial).toContain(`2 | ${playerNames[1]} | 78 | +6`);
    expect(partial).not.toContain("Final leaderboard");
    expect(partial).not.toContain("Won");
    expect(partial).not.toContain(" | 148 | ");
    expect(partial).not.toContain(" | 150 | ");

    const final = await preview("2027-09-03");
    expect(final.warnings).toEqual([]);
    const standings = final.text.split("Tournament standings")[1];
    expect(standings).toContain("Final leaderboard");
    expect(standings).toContain(`1 | ${playerNames[0]} | 148 | +4 | $100.00`);
    expect(standings).toContain(`1 | ${playerNames[0]} | 148 | +4 | $80.00`);
    expect(standings).toContain(`2 | ${playerNames[1]} | 150 | +6 | $40.00`);
  });
  await test.step("Repeated recalculation replaces rather than duplicates prize rows", async () => {
    for (let i = 0; i < 2; i++) {
      const recalculated = await request.post(`${prizePath}/recalculate`);
      expect(recalculated.ok(), await recalculated.text()).toBeTruthy();
      await expectWinnings(correctedPrizes);
    }
  });
  await test.step("Mid-round withdrawal excludes only that golfer from individual round and tournament prizes", async () => {
    const scorecardId = cardIds.get(secondRound.roundId)![1];
    const path = `/api/rounds/${secondRound.roundId}/corrections`;
    const withdrawal = await request.put(path, { data: {
      participationCorrections: [{ scorecardId, participationStatus: "WITHDRAWN", withdrawalHoleNumber: 9 }],
      playerCorrections: [{ playerId: playerIds[1], holes: [...second.slice(0, 9), ...Array(9).fill(null)] }],
      refreshHandicaps: false,
    } });
    expect(withdrawal.ok(), await withdrawal.text()).toBeTruthy();
    for (const competition of competitions) {
      const res = await request.get(`/api/trips/${tripId}/tournament-standings?competition=${competition}`);
      expect(res.ok(), await res.text()).toBeTruthy();
      const standings = await res.json() as TournamentStandings;
      expect(standings).toMatchObject({ leaderboardFinal: true, completedRounds: 2 });
      expect(standings.rows.find(r => r.playerId === playerIds[0])).toMatchObject({
        position: 1, totalScore: 148, tournamentComplete: true, money: competition === "LOW_NET" ? 100 : 80,
      });
      expect(standings.rows.find(r => r.playerId === playerIds[1])).toMatchObject({
        position: null, totalScore: 78, completedRounds: 1, tournamentComplete: false, money: null,
      });
    }
    await expectWinnings([[firstKey, 0, 1, 30], [firstKey, 1, 2, 10], [secondKey, 0, 1, 20],
      [netKey, 0, 1, 100], [grossKey, 0, 1, 80]]);
    const restored = await request.put(path, { data: {
      participationCorrections: [{ scorecardId, participationStatus: "ACTIVE", withdrawalHoleNumber: null }],
      playerCorrections: [{ playerId: playerIds[1], holes: second }], refreshHandicaps: false,
    } });
    expect(restored.ok(), await restored.text()).toBeTruthy();
    await expectWinnings(correctedPrizes);
  });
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

  await test.step("Published results and tee sheets are readable on a phone", async () => {
    const participant = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
      const viewer = await participant.newPage();
      await viewer.goto(new URL(`/participant#${participantToken}`, page.url()).href);
      await expect(viewer.getByRole("heading", { name: eventName })).toBeVisible();
      const nav = viewer.getByRole("navigation", { name: "Participant information" });
      await nav.getByRole("button", { name: "Tee Sheets" }).click();
      await expect(viewer.getByRole("table", { name: "Group 1 golfers" })).toContainText(playerNames[0]);
      await expect(viewer.getByText("11:00 AM · Hole 1")).toBeVisible();
      await nav.getByRole("button", { name: "Results", exact: true }).click();
      await viewer.getByLabel("Results round").selectOption("1");
      await expect(viewer.getByRole("table", { name: "Round winnings" })).toContainText("$30.00");
      await nav.getByRole("button", { name: "Standings" }).click();
      const leaderboard = viewer.getByRole("region", { name: "E2E Low Net leaderboard", exact: true });
      await expect(leaderboard).toContainText("$100.00");
      // The event has Low Net and Low Gross standings, each with its own toggle.
      const leaderboardSection = viewer.locator(".gem-participant-leaderboard").filter({ has: leaderboard });
      const showScores = leaderboardSection.getByRole("button", { name: "Show round scores", exact: true });
      await expect(showScores).toBeVisible();
      await expect(leaderboard.getByRole("columnheader", { name: "Rd 1" })).toBeHidden();
      await expect(leaderboard.getByRole("columnheader", { name: "Won" })).toBeVisible();
      expect(await leaderboard.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
      await showScores.click();
      await expect(leaderboard.getByRole("columnheader", { name: "Rd 1" })).toBeVisible();
      await expect(leaderboard.getByRole("columnheader", { name: "Rd 2" })).toBeVisible();
      await leaderboardSection.getByRole("button", { name: "Hide round scores", exact: true }).click();
      await expect(leaderboard.getByRole("columnheader", { name: "Rd 1" })).toBeHidden();
      await expect(viewer.getByText("Player Master", { exact: true })).toHaveCount(0);
      expect(await viewer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
    } finally { await participant.close(); }
  });

  await test.step("Locked event preserves persisted prize rows and rejects unauthorized changes", async () => {
    const before = await expectWinnings(correctedPrizes);
    const lockedRecalculate = await request.post(`${prizePath}/recalculate`);
    expect(lockedRecalculate.status(), await lockedRecalculate.text()).toBe(409);
    const lockedSetup = await request.put(prizePath, { data: prizeRequest });
    expect(lockedSetup.status(), await lockedSetup.text()).toBe(409);
    const after = await expectWinnings(correctedPrizes);
    expect(after.winnings.map(w => w.winningId).sort()).toEqual(before.winnings.map(w => w.winningId).sort());

    await page.goto(`/trips/${tripId}/prizes`);
    await expect(page.getByRole("button", { name: "Prize Setup Locked", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Recalculate Prize Winnings", exact: true })).toBeDisabled();
  });

  await test.step("Winning Detail displays corrected totals and persists paid/unpaid changes", async () => {
    await page.goto(`/trips/${tripId}/winning-detail`);
    const table = page.locator(".winning-detail-print-table-wrap table");
    const rowA = table.locator("tbody tr").filter({ hasText: playerNames[0] });
    const rowB = table.locator("tbody tr").filter({ hasText: playerNames[1] });
    await expect(rowA.locator("td").nth(1)).toHaveText("$220");
    await expect(rowB.locator("td").nth(1)).toHaveText("$80");
    await expect(page.getByText("Total Payout: $300", { exact: true })).toBeVisible();

    const paidA = rowA.getByRole("checkbox");
    const paidB = rowB.getByRole("checkbox");
    await expect(paidA).not.toBeChecked();
    await expect(paidB).not.toBeChecked();
    const setPaid = async (paid: boolean) => {
      const [response] = await Promise.all([
        page.waitForResponse(res => new URL(res.url()).pathname ===
          `${prizePath}/players/${playerIds[0]}/paid` && res.request().method() === "PUT"),
        paidA.setChecked(paid),
      ]);
      expect(response.ok(), await response.text()).toBeTruthy();
      const current = await expectWinnings(correctedPrizes);
      const aTotal = current.playerTotals.find(row => row.playerId === playerIds[0]);
      expect(aTotal?.paid).toBe(paid);
      if (paid) expect(aTotal?.paidAt).toBeTruthy();
      else expect(aTotal?.paidAt ?? null).toBeNull();
      expect(current.playerTotals.find(row => row.playerId === playerIds[1])?.paid).toBe(false);
      await page.reload();
      if (paid) await expect(paidA).toBeChecked();
      else await expect(paidA).not.toBeChecked();
      await expect(paidB).not.toBeChecked();
      await expect(page.getByText(`Paid: $${paid ? 220 : 0}`, { exact: true })).toBeVisible();
      await expect(page.getByText(`Unpaid: $${paid ? 80 : 300}`, { exact: true })).toBeVisible();
    };
    await setPaid(true);
    await setPaid(false);
  });
});
