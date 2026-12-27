import { expect, test, type APIRequestContext, type APIResponse, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { RoundReadinessResponse, RoundScorecardSummary, ScorecardDetail, RoundScrambleScoreResponse } from "../src/types/round";
import type { RoundEventType, RoundEventsResultResponse } from "../src/types/roundEvent";
import type { PublishedEvent } from "../src/api/participantPortalApi";
import type { PrizeRecalculationResponse, PrizeSchedule } from "../src/types/trip";

// Independent events and players for each case; all writes go to the guarded E2E database.
test.beforeEach(async ({ request }) => {
  test.setTimeout(120_000);
  const response = await request.get("/api/e2e/identity");
  expect(response.ok(), "Start the backend using the e2e profile on port 8081").toBeTruthy();
  expect(await response.json()).toEqual({ profile: "e2e", database: "myrtle_trip_e2e_test" });
});

type TeamFormat = {
  eventType: RoundEventType;
  format: string;
  name: string;
  teamSize: number;
};

type Team = { roundTeamId: number; teamNumber: number; teamName: string; players: { playerId: number; playerOrder: number }[] };
type Group = { groupId: number; groupNumber: number; teeTime: string | null; startingHole: number | null; players: { playerId: number; seatOrder: number }[] };
type ExpectedTeam = { total: number; placement: number; holes: number[]; points: number };

const teamNames = ["E2E Team A", "E2E Team B"];
const filled = (score: number, count = 18) => Array<number>(count).fill(score);
const sum = (scores: number[]) => scores.reduce((total, score) => total + score, 0);

async function ok(response: APIResponse) {
  expect(response.ok(), `${response.status()} ${response.url()} ${await response.text()}`).toBeTruthy();
  return response;
}

async function createTeamRound(request: APIRequestContext, format: TeamFormat, shortTeam = false, assignTeams = true, entryFee = 0, individualGross = false) {
  const token = randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();
  const playerIds: number[] = [];
  const playerCount = format.teamSize * 2 - (shortTeam ? 1 : 0);
  for (let i = 0; i < playerCount; i++) {
    const created = await ok(await request.post("/api/players", {
      data: {
        firstName: "Playwright", lastName: `Team${token}${i + 1}`,
        displayName: `Playwright Team${token}${i + 1}`, active: true, gender: "M",
      },
    }));
    const playerId = (await created.json()).playerId as number;
    expect(playerId).toBeGreaterThan(0);
    playerIds.push(playerId);
  }
  expect(new Set(playerIds).size).toBe(playerCount);

  const course = await ok(await request.post("/api/admin/courses", {
    data: {
      legacyCourseNumber: null, courseName: `Playwright Team Course ${token}`,
      location: "E2E Test", addressLine1: "", addressLine2: "", city: "", state: "",
      postalCode: "", phoneNumber: "", websiteUrl: "", active: true,
    },
  }));
  const courseId = (await course.json()).courseId as number;
  const tee = await ok(await request.post(`/api/admin/courses/${courseId}/tees`, {
    data: {
      teeName: "E2E White", effectiveDate: null, retiredDate: null,
      courseRating: 72, slope: 125, parTotal: 72, yardageTotal: 6200, active: true,
    },
  }));
  const teeId = (await tee.json()).teeId as number;
  await ok(await request.put(`/api/admin/courses/tees/${teeId}/holes`, {
    data: Array.from({ length: 18 }, (_, i) => ({
      holeNumber: i + 1, par: 4, handicap: i + 1, yardage: i < 10 ? 345 : 344,
      womenPar: null, womenHandicap: null,
    })),
  }));

  const createdTrip = await ok(await request.post("/api/trips", {
    data: {
      name: `Playwright ${format.name} ${token}`, tripYear: 2027, tripCode: `TEAM_${token}`,
      entryFee, tripStartDate: "2027-09-01", tripEndDate: "2027-09-02",
      plannedRoundCount: 1, handicapsEnabled: false, playerIds,
    },
  }));
  const tripId = await createdTrip.json() as number;
  expect(tripId).toBeGreaterThan(0);

  await ok(await request.put(`/api/trips/${tripId}/planned-rounds`, {
    data: { rounds: [{
      roundNumber: 1, roundDate: "2027-09-02", courseId, defaultTeeId: teeId,
      format: format.format, includeInFourDayStandings: false,
      scrambleTeamSize: format.eventType === "TEAM_SCRAMBLE" ? format.teamSize : null,
      events: [
        { eventType: format.eventType, eventName: format.name, eventOrder: 1, teamSize: format.teamSize, handicapPercent: 100 },
        ...(individualGross ? [{ eventType: "INDIVIDUAL_LOW_GROSS", eventName: "Low Gross", eventOrder: 2, teamSize: null, handicapPercent: 100 }] : []),
      ],
    }] },
  }));
  await ok(await request.post(`/api/trips/${tripId}/initialize`));
  const rounds = await (await ok(await request.get(`/api/trips/${tripId}/rounds`))).json() as { roundId: number; roundNumber: number }[];
  expect(rounds).toHaveLength(1);
  const roundId = rounds[0].roundId;
  expect(roundId).toBeGreaterThan(0);
  const roundPath = `/api/rounds/${roundId}`;

  const rawCards = await (await ok(await request.get(`${roundPath}/scorecards`))).json() as RoundScorecardSummary[];
  expect(rawCards).toHaveLength(playerCount);
  // Preserve the deliberate team/player order instead of relying on repository ordering.
  const cards = playerIds.map(playerId => {
    const card = rawCards.find(c => c.playerId === playerId);
    expect(card).toBeDefined();
    expect(card!.scorecardId).toBeGreaterThan(0);
    return card!;
  });
  const teamCards = [cards.slice(0, format.teamSize), cards.slice(format.teamSize)];
  const assignment = { teams: teamCards.map((members, teamIndex) => ({
    teamNumber: teamIndex + 1, teamName: teamNames[teamIndex],
    players: members.map((card, playerIndex) => ({
      playerId: card.playerId, scorecardId: card.scorecardId,
      playerOrder: playerIndex + 1, roundTeeId: card.roundTeeId,
    })),
  })) };

  const readTeams = async () => {
    const teams = await (await ok(await request.get(`${roundPath}/teams`))).json() as Team[];
    return teams.sort((a, b) => a.teamNumber - b.teamNumber);
  };
  const readGroups = async () => {
    const result = await (await ok(await request.get(`${roundPath}/groups`))).json() as { groups: Group[] };
    return result.groups.sort((a, b) => a.groupNumber - b.groupNumber);
  };
  const readiness = async () => await (await ok(await request.get(`${roundPath}/readiness`))).json() as RoundReadinessResponse;

  if (!assignTeams) {
    const teams = await readTeams();
    expect(teams).toHaveLength(0);
    return { request, tripId, roundId, roundPath, cards, teams, format, readTeams, readGroups, readiness };
  }

  await ok(await request.put(`${roundPath}/teams`, { data: assignment }));
  const teams = await readTeams();
  expect(teams).toHaveLength(2);
  for (const [index, team] of teams.entries()) {
    expect(team.roundTeamId).toBeGreaterThan(0);
    expect(team).toMatchObject({
      teamNumber: index + 1, teamName: teamNames[index],
      players: teamCards[index].map((card, playerIndex) => ({
        playerId: card.playerId, playerOrder: playerIndex + 1,
      })),
    });
  }

  const expectedGroups = format.teamSize === 2 ? [playerIds] :
    teamCards.map(members => members.map(card => card.playerId));
  // 2-Man Low Net creates adjacent paired teams in one tee-sheet group but
  // readiness also requires tee-time logistics. Two-player scrambles use
  // an explicit tee-sheet group, as their teams need not be foursomes.
  if (format.eventType === "TEAM_TWO_MAN_LOW_NET") {
    const auto = await readGroups();
    expect(auto.map(group => group.players.map(player => player.playerId))).toEqual(expectedGroups);
    expect(await readiness()).toMatchObject({ groupsReady: false, readyForScoring: false });
  }

  if (format.teamSize < 4) {
    await ok(await request.put(`${roundPath}/groups`, { data: {
      assignments: expectedGroups.flatMap((members, groupIndex) => members.map((playerId, index) => {
        const card = cards.find(value => value.playerId === playerId)!;
        return {
          playerId, scorecardId: card.scorecardId, roundTeeId: card.roundTeeId,
          groupNumber: groupIndex + 1, seatOrder: index + 1,
        };
      })),
      groupTeeTimes: expectedGroups.map((_, index) => ({
        groupNumber: index + 1, teeTime: index === 0 ? "08:00:00" : "08:10:00", startingHole: 1,
      })),
    } }));
  }
  const groups = await readGroups();
  expect(groups.map(group => group.players.map(player => player.playerId))).toEqual(expectedGroups);
  if (format.teamSize === 2) {
    expect(groups[0].teeTime).toMatch(/^08:00/);
    expect(groups[0].startingHole).toBe(1);
  }

  if (!shortTeam) {
    const current = await readiness();
    expect(current, JSON.stringify(current.blockingIssues)).toMatchObject({
      teamsReady: true, groupsReady: true, readyForScoring: true, readyForFinalization: false,
    });
  }
  return { request, tripId, roundId, roundPath, cards, teams, format, readTeams, readGroups, readiness };
}
type TeamFixture = Awaited<ReturnType<typeof createTeamRound>>;

const prizeKey = (f: TeamFixture) => `ROUND_NUMBER_1_EVENT_${f.format.eventType}`;
const prizePath = (f: TeamFixture) => `/api/trips/${f.tripId}/prizes`;

async function configureTeamPrizes(f: TeamFixture, payouts: number[]) {
  const schedules = await (await ok(await f.request.get(prizePath(f)))).json() as PrizeSchedule[];
  const team = schedules.find(schedule => schedule.gameKey === prizeKey(f));
  expect(team).toMatchObject({ resultScope: "TEAM", payoutUnit: "PLAYER" });
  const schedule = {
    gameKey: prizeKey(f), gameName: team!.gameName, resultScope: "TEAM", payoutUnit: "PLAYER",
    payouts: payouts.map((amountPerPlayer, index) => ({ finishingPlace: index + 1, amountPerPlayer })),
  };
  const saved = await (await ok(await f.request.put(prizePath(f), { data: { schedules: [schedule] } }))).json() as PrizeSchedule[];
  expect(saved.find(row => row.gameKey === prizeKey(f))).toMatchObject(schedule);
}

async function readTeamWinnings(f: TeamFixture) {
  return await (await ok(await f.request.get(`${prizePath(f)}/winnings`))).json() as PrizeRecalculationResponse;
}

// The API exposes exact earning rows; its aggregate cash-distribution totals
// intentionally truncate to whole dollars and are not the cent-level oracle.
async function expectTeamPrizes(f: TeamFixture, ranks: number[], amountsInCents: number[][]) {
  const result = await readTeamWinnings(f);
  const expected = f.teams.flatMap((team, i) => [...team.players]
    .sort((a, b) => a.playerId - b.playerId)
    .map((player, j) => ({
      playerId: player.playerId, sourceName: team.teamName, sourceRank: ranks[i],
      cents: amountsInCents[i][j],
    }))).sort((a, b) => a.playerId - b.playerId);
  expect(result.tripId).toBe(f.tripId);
  expect(result.winnings).toHaveLength(expected.length);
  for (const row of result.winnings) {
    expect(row).toMatchObject({ gameKey: prizeKey(f), roundId: f.roundId, roundNumber: 1 });
    expect(row.winningId).toBeGreaterThan(0);
  }
  const actual = result.winnings.map(row => ({
    playerId: row.playerId!, sourceName: row.sourceName!, sourceRank: row.sourceRank!,
    cents: Math.round(row.amount * 100),
  })).sort((a, b) => a.playerId - b.playerId);
  expect(actual).toEqual(expected);
  expect(sum(actual.map(row => row.cents))).toBe(sum(amountsInCents.flat()));
}

async function saveIndividualScores(f: TeamFixture, scores: (number | null)[][]) {
  await ok(await f.request.put(`${f.roundPath}/scores/bulk`, {
    data: { scorecards: f.cards.map((card, index) => ({ playerId: card.playerId, holes: scores[index] })) },
  }));
}

async function expectPlayerScores(f: TeamFixture, scores: (number | null)[][]) {
  for (const [index, card] of f.cards.entries()) {
    const persisted = await (await ok(await f.request.get(`/api/scorecards/${card.scorecardId}`))).json() as ScorecardDetail;
    expect(persisted).toMatchObject({
      scorecardId: card.scorecardId, playerId: card.playerId, courseHandicap: 0, playingHandicap: 0,
    });
    expect(persisted.holes.map(hole => ({
      holeNumber: hole.holeNumber, strokes: hole.strokes ?? null, netStrokes: hole.netStrokes ?? null,
    }))).toEqual(scores[index].map((strokes, i) => ({ holeNumber: i + 1, strokes, netStrokes: strokes })));
  }
}

async function finalize(f: TeamFixture) {
  const ready = await f.readiness();
  expect(ready, JSON.stringify(ready.blockingIssues)).toMatchObject({ readyForFinalization: true, missingScoreCount: 0 });
  await ok(await f.request.post(`${f.roundPath}/finalize`));
  expect(await f.readiness()).toMatchObject({ finalized: true, scoreEntryComplete: true, readyForFinalization: false });
}

async function expectTeamResults(page: Page, f: TeamFixture, expected: ExpectedTeam[]) {
  const result = await (await ok(await f.request.get(`/api/round-events/round/${f.roundId}/results`))).json() as RoundEventsResultResponse;
  const event = result.events.find(row => row.eventType === f.format.eventType);
  expect(event).toMatchObject({ eventName: f.format.name, resultKind: "TEAM" });
  expect(event!.teamResults).toHaveLength(2);
  for (const [index, team] of f.teams.entries()) {
    const target = expected[index];
    const actual = event!.teamResults.find(value => value.teamId === team.roundTeamId);
    expect(actual).toMatchObject({
      teamId: team.roundTeamId, teamName: team.teamName, placement: target.placement,
      totalGross: target.total, totalNet: target.total, totalPoints: target.points,
    });
    expect(actual!.holeResults.map(hole => ({
      holeNumber: hole.holeNumber, grossScore: hole.grossScore, netScore: hole.netScore,
    }))).toEqual(target.holes.map((score, i) => ({ holeNumber: i + 1, grossScore: score, netScore: score })));
  }

  const winners = f.teams.filter((_, i) => expected[i].placement === 1).map(team => team.teamName);
  const snapshot = result.snapshotRows.find(row => row.eventType === f.format.eventType);
  expect(snapshot).toMatchObject({
    resultKind: "TEAM", rank: 1, tied: winners.length > 1,
    winningTotal: expected.find(team => team.placement === 1)!.total,
  });
  expect([...snapshot!.winnerNames!].sort()).toEqual([...winners].sort());

  await page.goto(`/rounds/${f.roundId}/results`);
  await page.reload();
  const section = page.locator(".round-results-event-result-block").filter({
    has: page.getByRole("heading", { name: f.format.name, exact: true }),
  });
  await expect(section).toHaveCount(1);
  await expect(section.locator("tbody tr")).toHaveCount(2);
  const tiedPlaces = expected[0].placement === expected[1].placement;
  await expect(section.locator("tbody tr td:first-child")).toHaveText(
    [...expected].sort((a, b) => a.placement - b.placement).map(result =>
      tiedPlaces ? `T${result.placement}` : String(result.placement)),
  );
  for (const [index, team] of f.teams.entries()) {
    const row = section.locator("tbody tr").filter({ hasText: team.teamName });
    const tied = expected[0].placement === expected[1].placement;
    await expect(row.locator("td").nth(0)).toHaveText(tied ? `T${expected[index].placement}` : String(expected[index].placement));
    await expect(row.locator("td").nth(2)).toHaveText(String(expected[index].total));
  }
}

// Score values rotate among actual team members every hole, so implementations
// that accidentally use the first N players rather than the best N will fail.
const strokeCases: Array<TeamFormat & { first: number[]; second: number[] }> = [
  { eventType: "TEAM_TWO_MAN_LOW_NET", format: "TWO_MAN_LOW_NET", name: "2-Man Low Net", teamSize: 2,
    first: filled(3), second: filled(4) },
  { eventType: "TEAM_TWO_LOW_NET", format: "THREE_LOW_NET", name: "4-Man 2-Low Net", teamSize: 4,
    first: filled(7), second: filled(9) },
  { eventType: "TEAM_THREE_LOW_NET", format: "THREE_LOW_NET", name: "Three Low Net", teamSize: 4,
    first: filled(12), second: filled(15) },
  { eventType: "TEAM_MIDDLE_MAN", format: "MIDDLE_MAN", name: "Middle Man", teamSize: 4,
    first: filled(9), second: filled(11) },
  { eventType: "TEAM_ONE_TWO_THREE", format: "ONE_TWO_THREE", name: "One-Two-Three", teamSize: 4,
    first: Array.from({ length: 18 }, (_, i) => [3, 7, 12][i % 3]),
    second: Array.from({ length: 18 }, (_, i) => [4, 9, 15][i % 3]) },
];

for (const format of strokeCases) {
  test(`${format.name}: persist separately assigned teams, complete scores and calculated results`, async ({ page, request }) => {
    const f = await createTeamRound(request, format, false, true, 100);
    await configureTeamPrizes(f, [75, 50]);
    const scores = f.cards.map((_, index) => Array.from({ length: 18 }, (_, h) => {
      const team = Math.floor(index / format.teamSize);
      return 3 + team + ((index % format.teamSize + h) % format.teamSize);
    }));
    if (format.eventType === "TEAM_TWO_MAN_LOW_NET") {
      // Even if a teammate supplies enough scores for its best-ball result,
      // every active golfer still must complete their own scorecard.
      const partial = scores.map((holes, i) => holes.map((score, h) => i === 0 && h === 17 ? null : score));
      await saveIndividualScores(f, partial);
      expect(await f.readiness()).toMatchObject({ readyForFinalization: false, missingScoreCount: 1 });
      const rejected = await request.post(`${f.roundPath}/finalize`);
      expect(rejected.status(), await rejected.text()).toBe(409);
    }
    await saveIndividualScores(f, scores);
    await expectPlayerScores(f, scores);
    expect((await readTeamWinnings(f)).winnings).toEqual([]);
    await finalize(f);
    await expectTeamResults(page, f, [
      { total: sum(format.first), placement: 1, holes: format.first, points: 18 },
      { total: sum(format.second), placement: 2, holes: format.second, points: 0 },
    ]);
    await expectTeamPrizes(f, [1, 2], [filled(7500, format.teamSize), filled(5000, format.teamSize)]);
  });
}

test("2-Man Low Net: drag golfers through the team holding area and persist the swapped partners", async ({ page, request }) => {
  const f = await createTeamRound(request, {
    eventType: "TEAM_TWO_MAN_LOW_NET", format: "TWO_MAN_LOW_NET", name: "2-Man Low Net", teamSize: 2,
  });
  const ids = f.cards.map(card => card.playerId);
  const expected = [[ids[0], ids[3]], [ids[2], ids[1]]];
  // Keep both team cards and the holding strip in view throughout the native
  // desktop drag, even after the holding area expands to contain two golfers.
  await page.setViewportSize({ width: 1440, height: 1200 });
  await page.goto(`/rounds/${f.roundId}/teams`);
  const firstTeam = page.getByRole("article", { name: teamNames[0], exact: true });
  const secondTeam = page.getByRole("article", { name: teamNames[1], exact: true });
  const hold = page.getByRole("heading", { name: "Unassigned Players" }).locator("xpath=ancestor::section[1]");
  const golfer = (id: number) => page.getByTestId(`team-player-${id}`);
  const handle = (id: number) => golfer(id).getByTitle("Drag golfer", { exact: true });

  await expect(firstTeam.getByTestId(`team-player-${ids[1]}`)).toBeVisible();
  // Full teams cannot accept another player directly. Use the holding area
  // for both players before filling the two available team spots.
  const holdDrop = hold.getByTestId("team-hold-drop");
  // A stepped pointer movement gives Chromium actual dragover events as
  // the pointer passes into the destination rather than a single jump.
  await handle(ids[1]).dragTo(holdDrop, { steps: 20 });
  await expect(hold.getByTestId(`team-player-${ids[1]}`)).toBeVisible();
  await handle(ids[3]).dragTo(holdDrop, { steps: 20 });
  await expect(hold.getByTestId(`team-player-${ids[3]}`)).toBeVisible();
  await handle(ids[3]).dragTo(firstTeam.getByText("Drop golfer here", { exact: true }), { steps: 20 });
  await expect(firstTeam.getByTestId(`team-player-${ids[3]}`)).toBeVisible();
  await handle(ids[1]).dragTo(secondTeam.getByText("Drop golfer here", { exact: true }), { steps: 20 });
  await expect(secondTeam.getByTestId(`team-player-${ids[1]}`)).toBeVisible();

  const [saved] = await Promise.all([
    page.waitForResponse(response => response.request().method() === "PUT" &&
      new URL(response.url()).pathname === `${f.roundPath}/teams`),
    page.getByRole("button", { name: "Save Assignments", exact: true }).first().click(),
  ]);
  expect(saved.ok(), await saved.text()).toBeTruthy();
  await expect(page.getByRole("button", { name: "Saved", exact: true }).first()).toBeDisabled();
  const verifyPersisted = async () => {
    const teams = await f.readTeams();
    expect(teams.map(team => team.players.map(player => player.playerId))).toEqual(expected);
    expect(teams.map(team => team.players.map(player => player.playerOrder))).toEqual([[1, 2], [1, 2]]);
    // A setup status refresh also reads/synchronizes groups. Overlap it
    // with several tee-sheet reads to reproduce the original stale-row race.
    const [first, second, third] = await Promise.all([
      f.readGroups(), f.readGroups(), f.readGroups(),
      request.get(`${f.roundPath}/setup-status`).then(ok),
    ]);
    for (const snapshot of [first, second, third]) {
      expect(snapshot.flatMap(group => group.players.map(player => player.playerId))).toEqual(expected.flat());
      expect(snapshot).toEqual(first);
      expect(snapshot[0].teeTime).toMatch(/^08:00/);
      expect(snapshot[0].startingHole).toBe(1);
      expect(snapshot[0].groupId).toBeGreaterThan(0);
    }
    return first;
  };
  const savedGroups = await verifyPersisted();
  await page.reload();
  await expect(firstTeam.getByTestId(`team-player-${ids[3]}`)).toBeVisible();
  await expect(secondTeam.getByTestId(`team-player-${ids[1]}`)).toBeVisible();
  expect(await verifyPersisted()).toEqual(savedGroups);
});

test("4-Man One-Two-Three: start with empty group slots before any teams exist", async ({ page, request }) => {
  const f = await createTeamRound(request, {
    eventType: "TEAM_ONE_TWO_THREE", format: "ONE_TWO_THREE", name: "One-Two-Three", teamSize: 4,
  }, false, false);
  const ids = f.cards.map(card => card.playerId);
  const expected = [ids.slice(0, 4), ids.slice(4)];
  await page.setViewportSize({ width: 1440, height: 1200 });
  await page.goto(`/rounds/${f.roundId}/groups`);
  const firstGroup = page.getByRole("article", { name: "Group 1", exact: true });
  const secondGroup = page.getByRole("article", { name: "Group 2", exact: true });
  const golfer = (id: number) => page.getByTestId(`group-player-${id}`);
  const hold = page.getByRole("heading", { name: "Unassigned Players" }).locator("xpath=ancestor::section[1]");
  await expect(firstGroup.getByText("Drop golfer here")).toHaveCount(4);
  await expect(secondGroup.getByText("Drop golfer here")).toHaveCount(4);
  await expect(hold.getByRole("button", { name: /^(No-Show|Withdraw)$/ })).toHaveCount(0);
  const availability = page.locator("details.gem-round-availability");
  await expect(availability).toBeVisible();
  await expect(availability).not.toHaveAttribute("open", "");
  await availability.getByText("Round Availability", { exact: true }).click();
  await expect(availability.getByRole("button", { name: "No-Show", exact: true }).first()).toBeEnabled();
  await expect(availability.getByRole("button", { name: "Withdraw", exact: true }).first()).toBeEnabled();
  await availability.getByText("Round Availability", { exact: true }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.getByRole("button", { name: "Suggest Groups", exact: true })).toBeEnabled();
  expect(await f.readTeams()).toHaveLength(0);

  await golfer(ids[0]).getByTitle("Drag golfer", { exact: true })
    .dragTo(firstGroup.getByText("Drop golfer here").first(), { steps: 20 });
  await expect(firstGroup.getByTestId(`group-player-${ids[0]}`)).toBeVisible();
  for (let i = 1; i < ids.length; i++) {
    await hold.getByTestId(`group-player-${ids[i]}`).getByRole("combobox", { name: "Move to group" })
      .selectOption(i < 4 ? "1" : "2");
  }
  await page.getByLabel("First tee time", { exact: true }).fill("12:45");
  await page.getByRole("button", { name: "Generate Tee Times", exact: true }).click();
  const [saved] = await Promise.all([
    page.waitForResponse(response => response.request().method() === "PUT" &&
      new URL(response.url()).pathname === `${f.roundPath}/groups`),
    page.getByRole("button", { name: "Save Groups", exact: true }).first().click(),
  ]);
  expect(saved.ok(), await saved.text()).toBeTruthy();
  await expect(page.getByText("All changes saved", { exact: true })).toBeVisible();
  const groups = await f.readGroups();
  expect(groups.map(group => group.players.map(player => player.playerId))).toEqual(expected);
  expect(groups.map(group => group.teeTime?.slice(0, 5))).toEqual(["12:45", "12:55"]);
  const teams = await f.readTeams();
  expect(teams.map(team => team.players.map(player => player.playerId))).toEqual(expected);
  expect(await f.readiness()).toMatchObject({ groupsReady: true, teamsReady: true, readyForScoring: true });
  await page.reload();
  await expect(firstGroup.getByTestId(`group-player-${ids[0]}`)).toBeVisible();
  await expect(secondGroup.getByTestId(`group-player-${ids[7]}`)).toBeVisible();
  await expect(page.getByText("All changes saved", { exact: true })).toBeVisible();
});

test("4-Man One-Two-Three: drag golfers between groups and persist competition teams and tee sheet", async ({ page, request }) => {
  const f = await createTeamRound(request, {
    eventType: "TEAM_ONE_TWO_THREE", format: "ONE_TWO_THREE", name: "One-Two-Three", teamSize: 4,
  });
  const ids = f.cards.map(card => card.playerId);
  const expected = [[ids[0], ids[1], ids[2], ids[7]], [ids[4], ids[5], ids[6], ids[3]]];
  await page.goto(`/rounds/${f.roundId}/groups`);
  const firstGroup = page.getByRole("article", { name: "Group 1", exact: true });
  const secondGroup = page.getByRole("article", { name: "Group 2", exact: true });
  const hold = page.getByRole("heading", { name: "Unassigned Players" }).locator("xpath=ancestor::section[1]");
  const golfer = (id: number) => page.getByTestId(`group-player-${id}`);
  const handle = (id: number) => golfer(id).getByTitle("Drag golfer", { exact: true });

  // Save logistics with the swap, as on a previously organized tee sheet.
  await firstGroup.locator('input[type="time"]').fill("11:00");
  await secondGroup.locator('input[type="time"]').fill("11:10");
  await handle(ids[3]).dragTo(hold);
  await expect(hold.getByTestId(`group-player-${ids[3]}`)).toBeVisible();
  await handle(ids[7]).dragTo(firstGroup.getByText("Drop golfer here").first());
  await expect(firstGroup.getByTestId(`group-player-${ids[7]}`)).toBeVisible();
  await handle(ids[3]).dragTo(secondGroup.getByText("Drop golfer here").first());
  await expect(secondGroup.getByTestId(`group-player-${ids[3]}`)).toBeVisible();

  const [saved] = await Promise.all([
    page.waitForResponse(response => response.request().method() === "PUT" &&
      new URL(response.url()).pathname === `${f.roundPath}/groups`),
    page.getByRole("button", { name: "Save Groups", exact: true }).first().click(),
  ]);
  expect(saved.ok(), await saved.text()).toBeTruthy();
  await expect(page.getByText("All changes saved", { exact: true })).toBeVisible();

  const verifyPersisted = async () => {
    const groups = await f.readGroups();
    expect(groups.map(group => group.players.map(player => player.playerId))).toEqual(expected);
    expect(groups.map(group => group.players.map(player => player.seatOrder))).toEqual([[1, 2, 3, 4], [1, 2, 3, 4]]);
    expect(groups.map(group => group.teeTime?.slice(0, 5))).toEqual(["11:00", "11:10"]);
    const teams = await f.readTeams();
    expect(teams.map(team => team.roundTeamId)).toEqual(f.teams.map(team => team.roundTeamId));
    expect(teams.map(team => team.teamName)).toEqual(teamNames);
    expect(teams.map(team => team.players.map(player => player.playerId))).toEqual(expected);
  };
  await verifyPersisted();
  await page.reload();
  await expect(firstGroup.getByTestId(`group-player-${ids[7]}`)).toBeVisible();
  await expect(secondGroup.getByTestId(`group-player-${ids[3]}`)).toBeVisible();
  await expect(page.getByLabel("First tee time", { exact: true })).toHaveValue("11:00");
  await expect(page.getByLabel("Interval (min)", { exact: true })).toHaveValue("10");
  await expect(page.getByLabel("Groups off #10", { exact: true })).toHaveValue("0");
  await expect(page.getByText("All changes saved", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Tee Sheet", exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "Tee Sheet" })).toBeVisible();
  const cards = page.locator(".tee-sheet-card");
  for (const [index, members] of expected.entries()) {
    await expect(cards.nth(index).locator("tbody tr td:first-child")).toHaveText(
      members.map(id => f.cards.find(card => card.playerId === id)!.playerName),
    );
  }
  await verifyPersisted();
});

const scramble = (size: number): TeamFormat => ({
  eventType: "TEAM_SCRAMBLE", format: "TEAM_SCRAMBLE", name: `${size}-Man Scramble`, teamSize: size,
});
async function readScramble(f: TeamFixture): Promise<RoundScrambleScoreResponse> {
  return await (await ok(await f.request.get(`${f.roundPath}/scramble-scores`))).json();
}
async function saveScramble(f: TeamFixture, entryMode: "TOTAL" | "HOLES", values: (number | number[])[]) {
  await ok(await f.request.put(`${f.roundPath}/scramble-scores`, {
    data: { entryMode, teams: values.map((value, index) => ({
      roundTeamId: f.teams[index].roundTeamId,
      ...(entryMode === "TOTAL" ? { totalScore: value } : { holes: value }),
    })) },
  }));
}
const scrambleResult = (total: number, placement: number, holes: number[] = []): ExpectedTeam =>
  ({ total, placement, holes, points: 0 });

test("2-Man Scramble: total-only scoring, incomplete finalization guard and corrected winner", async ({ page, request }) => {
  const f = await createTeamRound(request, scramble(2));
  await saveScramble(f, "TOTAL", [68]);
  expect(await f.readiness()).toMatchObject({ readyForFinalization: false, missingScoreCount: 1 });
  const rejected = await request.post(`${f.roundPath}/finalize`);
  expect(rejected.status(), await rejected.text()).toBe(409);
  await saveScramble(f, "TOTAL", [68, 70]);
  const saved = await readScramble(f);
  expect(saved.entryMode).toBe("TOTAL");
  expect(saved.teams.map(t => t.totalScore)).toEqual([68, 70]);
  expect(saved.teams.every(t => t.holes?.length === 18 && t.holes.every(hole => hole == null))).toBe(true);
  await finalize(f);
  await expectTeamResults(page, f, [scrambleResult(68, 1), scrambleResult(70, 2)]);

  await ok(await request.post(`/api/trips/${f.tripId}/complete`));
  const locked = await request.put(`${f.roundPath}/scramble-scores`, { data: {
    entryMode: "TOTAL", teams: [{ roundTeamId: f.teams[0].roundTeamId, totalScore: 73 }],
  } });
  expect(locked.status(), await locked.text()).toBe(409);
  await ok(await request.post(`/api/trips/${f.tripId}/correction-mode/enable`));
  const modeChange = await request.put(`${f.roundPath}/scramble-scores`, { data: {
    entryMode: "HOLES", teams: [{ roundTeamId: f.teams[0].roundTeamId, holes: filled(4) }],
  } });
  expect(modeChange.status(), await modeChange.text()).toBe(409);
  expect((await readScramble(f)).teams.map(t => t.totalScore)).toEqual([68, 70]);
  await saveScramble(f, "TOTAL", [73, 70]);
  await ok(await request.post(`/api/trips/${f.tripId}/correction-mode/disable`));
  expect((await readScramble(f)).teams.map(t => t.totalScore)).toEqual([73, 70]);
  await expectTeamResults(page, f, [scrambleResult(73, 2), scrambleResult(70, 1)]);
});

test("3-Man Scramble: switching from hole scores to total scores clears the previous entry mode", async ({ page, request }) => {
  const f = await createTeamRound(request, scramble(3));
  const a = filled(4);
  const b = [...filled(3, 3), ...filled(4, 15)];
  await saveScramble(f, "TOTAL", [68, 70]);
  const originalTotals = await readScramble(f);
  const partialHoleSwitch = await request.put(`${f.roundPath}/scramble-scores`, { data: {
    entryMode: "HOLES", teams: [{ roundTeamId: f.teams[0].roundTeamId, holes: a }],
  } });
  expect(partialHoleSwitch.status(), await partialHoleSwitch.text()).toBe(409);
  expect(await readScramble(f)).toEqual(originalTotals);

  await saveScramble(f, "HOLES", [a, b]);
  const holes = await readScramble(f);
  expect(holes.entryMode).toBe("HOLES");
  expect(holes.teams.map(t => t.holes)).toEqual([a, b]);
  expect(holes.teams.map(t => t.totalScore ?? null)).toEqual([null, null]);
  const partialTotalSwitch = await request.put(`${f.roundPath}/scramble-scores`, { data: {
    entryMode: "TOTAL", teams: [{ roundTeamId: f.teams[0].roundTeamId, totalScore: 66 }],
  } });
  expect(partialTotalSwitch.status(), await partialTotalSwitch.text()).toBe(409);
  expect(await readScramble(f)).toEqual(holes);

  await saveScramble(f, "TOTAL", [66, 69]);
  const totals = await readScramble(f);
  expect(totals.entryMode).toBe("TOTAL");
  expect(totals.teams.map(t => t.totalScore)).toEqual([66, 69]);
  expect(totals.teams.every(t => t.holes?.length === 18 && t.holes.every(h => h == null))).toBe(true);
  await finalize(f);
  await expectTeamResults(page, f, [scrambleResult(66, 1), scrambleResult(69, 2)]);
});

for (const size of [2, 3]) {
  test(`${size}-Man Scramble: hole-by-hole finalization, exact tied prizes and locked correction`, async ({ page, request }) => {
    const f = await createTeamRound(request, scramble(size), false, true, 100);
    await configureTeamPrizes(f, [75.01, 50]);
    const a = [...filled(3, 4), ...filled(4, 14)];
    const b = [...filled(4, 14), ...filled(3, 4)];

    // A completely unscored team can be omitted on the initial mode switch.
    await saveScramble(f, "HOLES", [a]);
    const partial = await readScramble(f);
    expect(partial.entryMode).toBe("HOLES");
    expect(partial.teams.map(team => team.holes)).toEqual([a, Array(18).fill(null)]);
    expect(await f.readiness()).toMatchObject({ readyForFinalization: false, missingScoreCount: 1 });
    const rejected = await request.post(`${f.roundPath}/finalize`);
    expect(rejected.status(), await rejected.text()).toBe(409);
    expect((await readTeamWinnings(f)).winnings).toEqual([]);

    // Incremental save in the same mode must retain the first team's 18 holes.
    const saveOne = (teamIndex: number, holes: number[]) =>
      request.put(`${f.roundPath}/scramble-scores`, { data: {
        entryMode: "HOLES", teams: [{ roundTeamId: f.teams[teamIndex].roundTeamId, holes }],
      } });
    await ok(await saveOne(1, b));
    const both = await readScramble(f);
    expect(both.teams.map(team => team.holes)).toEqual([a, b]);
    expect(both.teams.map(team => team.totalScore ?? null)).toEqual([null, null]);
    expect((await readTeamWinnings(f)).winnings).toEqual([]);
    await finalize(f);
    await expectTeamResults(page, f, [scrambleResult(68, 1, a), scrambleResult(68, 1, b)]);

    // $125.01 in occupied places per player divided between two tied teams.
    // Deterministic cent allocation uses sorted team identity, then player ID.
    const extras = [Math.ceil(size / 2), Math.floor(size / 2)];
    await expectTeamPrizes(f, [1, 1], extras.map(count =>
      Array.from({ length: size }, (_, i) => i < count ? 6251 : 6250)));

    await ok(await request.post(`/api/trips/${f.tripId}/complete`));
    const locked = await saveOne(0, filled(4));
    expect(locked.status(), await locked.text()).toBe(409);
    expect(await readScramble(f)).toEqual(both);
    await ok(await request.post(`/api/trips/${f.tripId}/correction-mode/enable`));
    const changedMode = await request.put(`${f.roundPath}/scramble-scores`, { data: {
      entryMode: "TOTAL", teams: f.teams.map(team => ({ roundTeamId: team.roundTeamId, totalScore: 68 })),
    } });
    expect(changedMode.status(), await changedMode.text()).toBe(409);
    const invalid = await saveOne(0, [...a.slice(0, 17), 0]);
    expect(invalid.status(), await invalid.text()).toBe(400);
    expect(await readScramble(f)).toEqual(both);

    // A real hole-score correction changes the winner and automatic payout,
    // without changing the other team's scores or unlocking the event.
    const corrected = filled(4);
    await ok(await saveOne(0, corrected));
    await ok(await request.post(`/api/trips/${f.tripId}/correction-mode/disable`));
    expect((await readScramble(f)).teams.map(team => team.holes)).toEqual([corrected, b]);
    await expectTeamResults(page, f, [scrambleResult(72, 2, corrected), scrambleResult(68, 1, b)]);
    await expectTeamPrizes(f, [2, 1], [filled(5000, size), filled(7501, size)]);
    expect(await f.readiness()).toMatchObject({ finalized: true, readyForFinalization: false });
    const relocked = await saveOne(1, a);
    expect(relocked.status(), await relocked.text()).toBe(409);
    for (const golfer of f.cards) {
      const card = await (await ok(await request.get(`/api/scorecards/${golfer.scorecardId}`))).json() as ScorecardDetail;
      expect(card.holes.every(hole => hole.strokes == null && hole.netStrokes == null)).toBe(true);
      expect(card.grossScore ?? null).toBeNull();
      expect(card.netScore ?? null).toBeNull();
    }
  });
}

test("4-Man Scramble: all 18 team holes persist and sum into tied gross standings", async ({ page, request, browser }) => {
  const f = await createTeamRound(request, scramble(4));
  // Both teams finish at 68, but their hole-by-hole scores differ.
  const a = [...filled(3, 4), ...filled(4, 14)];
  const b = [...filled(4, 14), ...filled(3, 4)];
  const invalid = await request.put(`${f.roundPath}/scramble-scores`, { data: {
    entryMode: "HOLES", teams: [{ roundTeamId: f.teams[0].roundTeamId, holes: a.slice(0, 17) }],
  } });
  expect(invalid.status(), await invalid.text()).toBe(400);
  await saveScramble(f, "HOLES", [a, b]);
  const saved = await readScramble(f);
  expect(saved.entryMode).toBe("HOLES");
  expect(saved.teams.map(t => t.totalScore ?? null)).toEqual([null, null]);
  expect(saved.teams.map(t => t.holes)).toEqual([a, b]);
  // Teams have auto-created groups, but no event tee-time logistics. The
  // public snapshot must include their tee sheet without exposing draft results.
  const originalGroups = await f.readGroups();
  expect(originalGroups.every(group => group.teeTime == null)).toBeTruthy();
  const publishPath = `/api/trips/${f.tripId}/participant-portal/publish`;
  const settings = await (await ok(await request.post(publishPath))).json();
  expect(settings.accessToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const readPublished = async () => await (await ok(await request.get("/api/participant/event", {
    headers: { "X-Event-Access-Token": settings.accessToken },
  }))).json() as PublishedEvent;
  const draft = (await readPublished()).content!.roundDetails[0];
  expect(draft).toMatchObject({ roundNumber: 1, finalized: false, results: [], winnings: [] });
  expect(draft.groups.map(group => ({ groupNumber: group.groupNumber, teeTime: group.teeTime,
    startingHole: group.startingHole, players: group.players.map(player => player.name) }))).toEqual(
    originalGroups.map(group => ({ groupNumber: group.groupNumber, teeTime: null,
      startingHole: group.startingHole ?? null,
      players: group.players.map(member => f.cards.find(card => card.playerId === member.playerId)!.playerName) })),
  );

  await finalize(f);
  await expectTeamResults(page, f, [scrambleResult(68, 1, a), scrambleResult(68, 1, b)]);
  await ok(await request.post(`/api/trips/${f.tripId}/complete`));
  const savedGroups = await f.readGroups();
  const savedScores = await readScramble(f);
  // The round and event are locked; publishing does not require reopening
  // the round, filling in fictitious times, or replacing the existing link.
  const republished = await (await ok(await request.post(publishPath))).json();
  expect(republished.accessToken).toBe(settings.accessToken);
  const complete = (await readPublished()).content!.roundDetails[0];
  expect(complete.finalized).toBeTruthy();
  expect(complete.groups).toEqual(draft.groups);
  expect(complete.results[0]).toMatchObject({ scoreLabel: "Gross" });
  expect(complete.results[0].rows.map(row => row.total)).toEqual([68, 68]);
  expect(await f.readGroups()).toEqual(savedGroups);
  expect(await readScramble(f)).toEqual(savedScores);
  expect(await f.readiness()).toMatchObject({ finalized: true, readyForFinalization: false });

  const participant = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const viewer = await participant.newPage();
    await viewer.goto(new URL(`/participant#${settings.accessToken}`, page.url()).href);
    await viewer.getByRole("button", { name: "Tee Sheet", exact: true }).click();
    await expect(viewer.getByLabel("Tee sheet round")).toHaveValue("1");
    for (const group of draft.groups) {
      const card = viewer.locator(".gem-participant-group").filter({
        has: viewer.getByRole("table", { name: `Group ${group.groupNumber} golfers`, exact: true }),
      });
      await expect(card).toContainText("Tee time not recorded");
      for (const player of group.players) await expect(card).toContainText(player.name);
    }
    await expect(viewer.getByText(/NaN|Hole null|Hole undefined/)).toHaveCount(0);
    expect(await viewer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  } finally { await participant.close(); }
});

test("4-Man 2-Low Net: withdrawal after nine holes uses remaining teammates and valid finalized restoration", async ({ page, request }) => {
  const f = await createTeamRound(request, strokeCases[1]);
  const wd = f.cards[0];
  const participationPath = `/api/scorecards/${wd.scorecardId}/participation`;
  const complete = [3, 4, 5, 6, 4, 5, 6, 7].map(score => filled(score));
  await ok(await request.patch(participationPath, { data: { participationStatus: "WITHDRAWN", withdrawalHoleNumber: 9 } }));
  const partial = complete.map((holes, i) => holes.map((score, h) => i === 0 && h >= 9 ? null : score));
  await saveIndividualScores(f, partial);
  await expectPlayerScores(f, partial);
  const withdrawn = await (await ok(await request.get(`/api/scorecards/${wd.scorecardId}`))).json();
  expect(withdrawn).toMatchObject({ participationStatus: "WITHDRAWN", withdrawalHoleNumber: 9, grossScore: 27 });
  await finalize(f);
  await expectTeamResults(page, f, [
    { total: 144, placement: 1, holes: [...filled(7, 9), ...filled(9, 9)], points: 9 },
    { total: 162, placement: 2, holes: filled(9), points: 0 },
  ]);
  const invalid = await request.patch(participationPath, { data: { participationStatus: "ACTIVE" } });
  expect(invalid.status(), await invalid.text()).toBe(409);
  const stillWithdrawn = await (await ok(await request.get(`/api/scorecards/${wd.scorecardId}`))).json();
  expect(stillWithdrawn).toMatchObject({ participationStatus: "WITHDRAWN", withdrawalHoleNumber: 9 });
  await ok(await request.put(`${f.roundPath}/corrections`, { data: {
    participationCorrections: [{ scorecardId: wd.scorecardId, participationStatus: "ACTIVE" }],
    playerCorrections: [{ playerId: wd.playerId, holes: complete[0] }], refreshHandicaps: false,
  } }));
  await expectPlayerScores(f, complete);
  await expectTeamResults(page, f, [
    { total: 126, placement: 1, holes: filled(7), points: 18 },
    { total: 162, placement: 2, holes: filled(9), points: 0 },
  ]);
});

test("Middle Man: withdrawal after eleven holes uses team-only net par", async ({ page, request }) => {
  const f = await createTeamRound(request, strokeCases[3]);
  const wd = f.cards[2];
  const complete = [3, 4, 5, 6, 4, 5, 6, 7].map(score => filled(score));
  const partial = complete.map((holes, i) => holes.map((score, h) => i === 2 && h >= 11 ? null : score));
  await ok(await request.patch(`/api/scorecards/${wd.scorecardId}/participation`, {
    data: { participationStatus: "WITHDRAWN", withdrawalHoleNumber: 11 },
  }));
  await saveIndividualScores(f, partial);
  await expectPlayerScores(f, partial);
  await finalize(f);
  await expectTeamResults(page, f, [
    { total: 155, placement: 1, holes: [...filled(9, 11), ...filled(8, 7)], points: 18 },
    { total: 198, placement: 2, holes: filled(11), points: 0 },
  ]);
  await expect(page.locator(".score-grid-table").getByText("4*", { exact: true })).toHaveCount(7);
  await expect(page.locator(".score-grid-table").getByText(/Net par for team scoring only/)).toBeVisible();
  await expectPlayerScores(f, partial);
  const card = await (await ok(await request.get(`/api/scorecards/${wd.scorecardId}`))).json();
  expect(card).toMatchObject({ participationStatus: "WITHDRAWN", withdrawalHoleNumber: 11, grossScore: 55 });
});

test("Middle Man short team: no-show, ghost validation, team-only scoring and finalization", async ({ page, request }) => {
  const f = await createTeamRound(request, strokeCases[3], false, true, 100, true);
  const exceptionPath = `${f.roundPath}/team-exceptions`;
  const donor = f.cards[0];
  const absent = f.cards[7];
  const ghostRequest = () => ({ roundTeamId: f.teams[1].roundTeamId,
    exceptionType: "GHOST_PLAYER", ghostPlayerId: donor.playerId, active: true });
  const readExceptions = async () => (await (await ok(await request.get(exceptionPath))).json()).exceptions;

  // A ghost cannot be a fifth golfer on a full team.
  const full = await request.post(exceptionPath, { data: ghostRequest() });
  expect(full.status(), await full.text()).toBe(400);
  expect(await readExceptions()).toEqual([]);

  // Record a real pre-round no-show and save the remaining competition teams.
  await ok(await request.patch(`${f.roundPath}/team-assignment/scorecards/${absent.scorecardId}/participation`, {
    data: { participationStatus: "NO_SHOW" },
  }));
  const assignment = { teams: [f.cards.slice(0, 4), f.cards.slice(4, 7)].map((members, i) => ({
    teamNumber: i + 1, teamName: teamNames[i],
    players: members.map((card, j) => ({ playerId: card.playerId, scorecardId: card.scorecardId,
      playerOrder: j + 1, roundTeeId: card.roundTeeId })),
  })) };
  await ok(await request.put(`${f.roundPath}/teams`, { data: assignment }));
  f.teams = await f.readTeams();
  expect(f.teams.map(team => team.players.length)).toEqual([4, 3]);
  expect(await f.readiness()).toMatchObject({ groupsReady: true, teamsReady: false, readyForScoring: false });

  for (const invalid of [
    { ...ghostRequest(), ghostPlayerId: f.cards[4].playerId },
    { ...ghostRequest(), ghostPlayerId: absent.playerId },
    { ...ghostRequest(), exceptionType: "EXTRA_SHOT_ROTATION" },
  ]) {
    const rejected = await request.post(exceptionPath, { data: invalid });
    expect(rejected.status(), await rejected.text()).toBe(400);
  }
  expect(await readExceptions()).toEqual([]);
  const saved = await (await ok(await request.post(exceptionPath, { data: ghostRequest() }))).json();
  expect(saved).toMatchObject({ ...ghostRequest(), ghostSourceTeamId: f.teams[0].roundTeamId });
  expect(await f.readiness()).toMatchObject({ teamsReady: true, readyForScoring: true });

  // Resaving the same teams recreates IDs but preserves the valid exception.
  await ok(await request.put(`${f.roundPath}/teams`, { data: assignment }));
  f.teams = await f.readTeams();
  const preserved = await readExceptions();
  expect(preserved).toHaveLength(1);
  expect(preserved[0]).toMatchObject({ ...ghostRequest(), ghostSourceTeamId: f.teams[0].roundTeamId });
  expect(await f.readiness()).toMatchObject({ teamsReady: true, readyForScoring: true });

  // A previously selected ghost marked unavailable cannot satisfy readiness.
  const participationPath = `/api/scorecards/${donor.scorecardId}/participation`;
  await ok(await request.patch(participationPath, { data: { participationStatus: "NO_SHOW" } }));
  const invalidGhost = await f.readiness();
  expect(invalidGhost).toMatchObject({ teamsReady: false, readyForScoring: false });
  expect(invalidGhost.blockingIssues.join(" ")).toContain("saved short-team exception is no longer valid");
  await ok(await request.patch(participationPath, { data: { participationStatus: "ACTIVE" } }));
  expect(await f.readiness()).toMatchObject({ teamsReady: true, readyForScoring: true });

  await configureTeamPrizes(f, [75, 50]);
  // Team A middle values 7+8; Team B middle values 4 (borrowed)+5.
  const scores = [4, 7, 8, 9, 3, 5, 6].map(score => filled(score));
  const allScores: (number | null)[][] = [...scores, Array(18).fill(null)];
  await saveIndividualScores(f, allScores);
  await expectPlayerScores({ ...f, cards: f.cards.slice(0, 7) }, scores);

  // The API must not permit finalization of all completed actual cards
  // when the required ghost exception is removed.
  await ok(await request.delete(`${exceptionPath}/${preserved[0].id}`));
  const cannotFinalize = await request.post(`${f.roundPath}/finalize`);
  expect(cannotFinalize.status(), await cannotFinalize.text()).toBe(409);
  expect(await f.readiness()).toMatchObject({ finalized: false, scoreEntryComplete: true, readyForFinalization: false });
  expect((await readTeamWinnings(f)).winnings).toEqual([]);
  const restored = await (await ok(await request.post(exceptionPath, { data: ghostRequest() }))).json();

  await finalize(f);
  await expectTeamResults(page, f, [
    { total: 270, placement: 2, holes: filled(15), points: 0 },
    { total: 162, placement: 1, holes: filled(9), points: 18 },
  ]);
  const results = await (await ok(await request.get(`/api/round-events/round/${f.roundId}/results`))).json() as RoundEventsResultResponse;
  const net = results.events.find(event => event.eventType === "TEAM_MIDDLE_MAN")!;
  const short = net.teamResults.find(team => team.teamId === f.teams[1].roundTeamId)!;
  for (const hole of short.holeResults) {
    expect(hole.countedPlayerIds).toContain(donor.playerId);
  }
  const ranked = results.events.find(event => event.eventType === "INDIVIDUAL_LOW_GROSS")!
    .individualResults.filter(player => player.rank != null);
  expect(ranked.map(player => player.playerId).sort((a, b) => a - b))
    .toEqual(f.cards.slice(0, 7).map(card => card.playerId).sort((a, b) => a - b));
  expect(ranked.find(result => result.playerId === donor.playerId)).toMatchObject({ rank: 2, grossTotal: 72 });
  await expectTeamPrizes(f, [2, 1], [filled(5000, 4), filled(7500, 3)]);
  await expect(page.locator(".score-grid-table").getByText("Ghost Player", { exact: true })).toHaveCount(1);
  const noShow = await (await ok(await request.get(`/api/scorecards/${absent.scorecardId}`))).json() as ScorecardDetail;
  expect(noShow).toMatchObject({ participationStatus: "NO_SHOW" });
  expect(noShow.grossScore).toBeNull();
  expect((await f.readTeams()).map(team => team.players.length)).toEqual([4, 3]);
  const locked = await request.delete(`${exceptionPath}/${restored.id}`);
  expect(locked.status(), await locked.text()).toBe(409);
});

test("4-Man Scramble short team: require and persist the extra-shot rotation exception", async ({ page, request }) => {
  const f = await createTeamRound(request, scramble(4), true);
  const before = await f.readiness();
  expect(before).toMatchObject({ teamsReady: false, groupsReady: true, readyForScoring: false });
  const exceptionPath = `${f.roundPath}/team-exceptions`;
  const data = { roundTeamId: f.teams[1].roundTeamId, exceptionType: "EXTRA_SHOT_ROTATION", active: true };
  const exception = await (await ok(await request.post(exceptionPath, { data }))).json();
  expect(exception).toMatchObject(data);
  expect(exception.rotationPattern).toBeTruthy();
  const read = await (await ok(await request.get(exceptionPath))).json();
  expect(read.exceptions).toHaveLength(1);
  expect(read.exceptions[0]).toMatchObject({ id: exception.id, ...data });
  expect(await f.readiness()).toMatchObject({ teamsReady: true, groupsReady: true, readyForScoring: true });
  await ok(await request.delete(`${exceptionPath}/${exception.id}`));
  expect(await f.readiness()).toMatchObject({ teamsReady: false, readyForScoring: false });
  const restored = await (await ok(await request.post(exceptionPath, { data }))).json();
  expect(await f.readiness()).toMatchObject({ teamsReady: true, readyForScoring: true });
  await saveScramble(f, "TOTAL", [70, 69]);
  await finalize(f);
  for (const rejected of [
    await request.post(exceptionPath, { data: { ...data, id: restored.id, rotationPattern: "Changed after finalization" } }),
    await request.post(exceptionPath, { data }),
    await request.delete(`${exceptionPath}/${restored.id}`),
  ]) {
    expect(rejected.status(), await rejected.text()).toBe(409);
  }
  expect(await (await ok(await request.get(exceptionPath))).json()).toMatchObject({ exceptions: [restored] });
  await expectTeamResults(page, f, [scrambleResult(70, 2), scrambleResult(69, 1)]);
});

test("reset unscored scramble with a saved team exception, preserve planning and restart cleanly", async ({ page, request }) => {
  const f = await createTeamRound(request, scramble(4), true);
  const tripPath = `/api/trips/${f.tripId}`;
  const exceptionPath = `${f.roundPath}/team-exceptions`;
  const data = { roundTeamId: f.teams[1].roundTeamId, exceptionType: "EXTRA_SHOT_ROTATION", active: true };
  const previousException = await (await ok(await request.post(exceptionPath, { data }))).json() as { id: number };
  await ok(await request.delete(`${exceptionPath}/${previousException.id}`));
  // Reset must remove inactive exception records as well as the active replacement.
  const activeException = await (await ok(await request.post(exceptionPath, { data }))).json() as { id: number };
  expect(activeException.id).not.toBe(previousException.id);
  expect(await f.readiness()).toMatchObject({ teamsReady: true, readyForScoring: true });
  const planned = await (await ok(await request.get(`${tripPath}/planned-rounds`))).json();
  const playerIds = async () => {
    const roster = await (await ok(await request.get(`${tripPath}/players`))).json() as { playerId: number }[];
    return roster.map(p => p.playerId).sort((a, b) => a - b);
  };
  const beforePlayers = await playerIds();

  await page.goto(`/trips/${f.tripId}`);
  await page.getByRole("button", { name: "Reset Start", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Reset Event Start" });
  await expect(dialog).toBeVisible();
  const [resetResponse] = await Promise.all([
    page.waitForResponse(response =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === `${tripPath}/reset-start`,
    ),
    dialog.getByRole("button", { name: "Reset Event", exact: true }).click(),
  ]);
  expect(resetResponse.ok(), `Reset start returned ${resetResponse.status()}: ${await resetResponse.text()}`).toBeTruthy();
  await expect(page.getByText("Event start reset. You can update planning values and start the event again.", { exact: true })).toBeVisible({ timeout: 15_000 });
  expect(await (await ok(await request.get(tripPath))).json()).toMatchObject({ status: "PLANNING", initialized: false });
  expect(await (await ok(await request.get(`${tripPath}/rounds`))).json()).toEqual([]);
  expect(await (await ok(await request.get(`${tripPath}/planned-rounds`))).json()).toEqual(planned);
  expect(await playerIds()).toEqual(beforePlayers);

  await page.reload();
  await expect(page.getByRole("button", { name: "Start Event", exact: true })).toBeEnabled();
  await ok(await request.post(`${tripPath}/initialize`));
  const restarted = await (await ok(await request.get(`${tripPath}/rounds`))).json() as { roundId: number }[];
  expect(restarted).toHaveLength(1);
  expect(restarted[0].roundId).not.toBe(f.roundId);
  const newRoundPath = `/api/rounds/${restarted[0].roundId}`;
  const cards = await (await ok(await request.get(`${newRoundPath}/scorecards`))).json() as RoundScorecardSummary[];
  expect(cards.map(c => c.playerId).sort((a, b) => a - b)).toEqual(beforePlayers);
  expect(cards.every(c => c.grossScore == null && c.netScore == null)).toBeTruthy();
  expect(await (await ok(await request.get(`${newRoundPath}/team-exceptions`))).json()).toMatchObject({ exceptions: [] });
});

test("partially scored scramble cannot be reset or deleted and retains its saved teams and scores", async ({ page, request }) => {
  const f = await createTeamRound(request, scramble(2));
  const tripPath = `/api/trips/${f.tripId}`;
  await saveScramble(f, "TOTAL", [71]);
  const before = await readScramble(f);
  const teams = await f.readTeams();
  const groups = await f.readGroups();

  const reset = await request.post(`${tripPath}/reset-start`);
  expect(reset.status(), await reset.text()).toBe(409);
  expect(await reset.json()).toMatchObject({ error: "Cannot reset trip start after scoring has begun." });
  const deletion = await request.delete(tripPath);
  expect(deletion.status(), await deletion.text()).toBe(409);
  expect(await deletion.json()).toMatchObject({ error: "Only trips with no started rounds can be deleted." });

  expect(await (await ok(await request.get(tripPath))).json()).toMatchObject({ status: "IN_PROGRESS", initialized: true });
  expect(await readScramble(f)).toEqual(before);
  expect(await f.readTeams()).toEqual(teams);
  expect(await f.readGroups()).toEqual(groups);
  await saveScramble(f, "TOTAL", [71, 73]);
  await finalize(f);
  await expectTeamResults(page, f, [scrambleResult(71, 1), scrambleResult(73, 2)]);
});

test("archive and restore a completed event without altering finalized results or unlocking scores", async ({ page, request }) => {
  const f = await createTeamRound(request, scramble(2));
  const tripPath = `/api/trips/${f.tripId}`;
  await saveScramble(f, "TOTAL", [68, 72]);
  await finalize(f);
  await ok(await request.post(`${tripPath}/complete`));
  const before = await readScramble(f);
  const eventListItem = async (includeArchived = false) => {
    const list = await (await ok(await request.get(`/api/trips?includeArchived=${includeArchived}`))).json() as { tripId: number }[];
    return list.find(t => t.tripId === f.tripId);
  };
  expect(await eventListItem()).toMatchObject({ status: "COMPLETE", archived: false, canDelete: false, canArchive: true, canRestore: false });
  await ok(await request.post(`${tripPath}/archive`));
  expect(await eventListItem()).toBeUndefined();
  expect(await eventListItem(true)).toMatchObject({ status: "COMPLETE", archived: true, canDelete: false, canArchive: false, canRestore: true });
  expect(await (await ok(await request.get(tripPath))).json()).toMatchObject({ status: "COMPLETE", archived: true });
  expect(await readScramble(f)).toEqual(before);

  await ok(await request.post(`${tripPath}/restore`));
  expect(await eventListItem()).toMatchObject({ status: "COMPLETE", archived: false, canDelete: false, canArchive: true, canRestore: false });
  expect(await readScramble(f)).toEqual(before);
  const locked = await request.put(`${f.roundPath}/scramble-scores`, { data: {
    entryMode: "TOTAL", teams: [{ roundTeamId: f.teams[0].roundTeamId, totalScore: 65 }],
  } });
  expect(locked.status(), await locked.text()).toBe(409);
  expect(await readScramble(f)).toEqual(before);
  await expectTeamResults(page, f, [scrambleResult(68, 1), scrambleResult(72, 2)]);
});

// Use a touch-only phone context, then resize the same context to ensure the
// scorecard's layout can change without duplicating or losing any score inputs.
test.describe("Responsive touch workflows", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  async function expectNoPageOverflow(page: Page) {
    await expect.poll(() => page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth
    )).toBeLessThanOrEqual(1);
  }

  test("2-Man Low Net: touch controls swap team partners and persist", async ({ page, request }) => {
    const f = await createTeamRound(request, {
      eventType: "TEAM_TWO_MAN_LOW_NET", format: "TWO_MAN_LOW_NET", name: "2-Man Low Net", teamSize: 2,
    });
    const ids = f.cards.map(card => card.playerId);
    await page.goto(`/rounds/${f.roundId}/teams`);
    const firstTeam = page.getByRole("article", { name: teamNames[0], exact: true });
    const secondTeam = page.getByRole("article", { name: teamNames[1], exact: true });
    const golfer = (id: number) => page.getByTestId(`team-player-${id}`);
    const hold = page.getByRole("heading", { name: "Unassigned Players" }).locator("xpath=ancestor::section[1]");
    await expect(firstTeam).toBeVisible();
    await expect(golfer(ids[1]).getByTitle("Drag golfer")).toHaveCount(0);
    await expectNoPageOverflow(page);
    await golfer(ids[1]).getByRole("button", { name: "Remove", exact: true }).tap();
    await expect(hold.getByTestId(`team-player-${ids[1]}`)).toBeVisible();
    await golfer(ids[3]).getByRole("button", { name: "Remove", exact: true }).tap();
    await expect(hold.getByTestId(`team-player-${ids[3]}`)).toBeVisible();
    await golfer(ids[3]).getByRole("combobox", { name: /^Assign / }).selectOption(String(f.teams[0].roundTeamId));
    await expect(firstTeam.getByTestId(`team-player-${ids[3]}`)).toBeVisible();
    await golfer(ids[1]).getByRole("combobox", { name: /^Assign / }).selectOption(String(f.teams[1].roundTeamId));
    await expect(secondTeam.getByTestId(`team-player-${ids[1]}`)).toBeVisible();
    const [saved] = await Promise.all([
      page.waitForResponse(response => response.request().method() === "PUT" &&
        new URL(response.url()).pathname === `${f.roundPath}/teams`),
      page.getByRole("button", { name: "Save Assignments", exact: true }).first().tap(),
    ]);
    expect(saved.ok(), await saved.text()).toBeTruthy();
    await expect(page.getByRole("button", { name: "Saved", exact: true }).first()).toBeDisabled();
    const expected = [[ids[0], ids[3]], [ids[2], ids[1]]];
    expect((await f.readTeams()).map(team => team.players.map(player => player.playerId))).toEqual(expected);
    expect((await f.readGroups()).flatMap(group => group.players.map(player => player.playerId))).toEqual(expected.flat());
    await page.reload();
    await expect(firstTeam.getByTestId(`team-player-${ids[3]}`)).toBeVisible();
    await expect(secondTeam.getByTestId(`team-player-${ids[1]}`)).toBeVisible();
    await page.setViewportSize({ width: 820, height: 1180 });
    await expectNoPageOverflow(page);
  });

  test("4-Man One-Two-Three: touch group assignment, scoring layouts and group-filtered scores persist", async ({ page, request }) => {
    test.setTimeout(60_000);
    const f = await createTeamRound(request, {
      eventType: "TEAM_ONE_TWO_THREE", format: "ONE_TWO_THREE", name: "One-Two-Three", teamSize: 4,
    });
    const ids = f.cards.map(card => card.playerId);
    const expected = [[ids[0], ids[1], ids[2], ids[7]], [ids[4], ids[5], ids[6], ids[3]]];
    await page.goto(`/rounds/${f.roundId}/groups`);
    const firstGroup = page.getByRole("article", { name: "Group 1", exact: true });
    const secondGroup = page.getByRole("article", { name: "Group 2", exact: true });
    const golfer = (id: number) => page.getByTestId(`group-player-${id}`);
    const hold = page.getByRole("heading", { name: "Unassigned Players" }).locator("xpath=ancestor::section[1]");
    await expect(firstGroup).toBeVisible();
    await expect(golfer(ids[3]).getByTitle("Drag golfer")).toHaveCount(0);
    await expectNoPageOverflow(page);
    await firstGroup.locator('input[type="time"]').fill("11:00");
    await secondGroup.locator('input[type="time"]').fill("11:10");
    await golfer(ids[3]).getByRole("button", { name: "Hold", exact: true }).tap();
    await expect(hold.getByTestId(`group-player-${ids[3]}`)).toBeVisible();
    await golfer(ids[7]).getByRole("combobox", { name: "Move to group" }).selectOption("1");
    await expect(firstGroup.getByTestId(`group-player-${ids[7]}`)).toBeVisible();
    await golfer(ids[3]).getByRole("combobox", { name: "Move to group" }).selectOption("2");
    await expect(secondGroup.getByTestId(`group-player-${ids[3]}`)).toBeVisible();
    const [groupSave] = await Promise.all([
      page.waitForResponse(response => response.request().method() === "PUT" &&
        new URL(response.url()).pathname === `${f.roundPath}/groups`),
      page.getByRole("button", { name: "Save Groups", exact: true }).first().tap(),
    ]);
    expect(groupSave.ok(), await groupSave.text()).toBeTruthy();
    await expect(page.getByText("All changes saved", { exact: true })).toBeVisible();
    expect((await f.readGroups()).map(group => group.players.map(player => player.playerId))).toEqual(expected);
    expect((await f.readTeams()).map(team => team.players.map(player => player.playerId))).toEqual(expected);
    await page.reload();
    await expect(firstGroup.getByTestId(`group-player-${ids[7]}`)).toBeVisible();
    await expect(secondGroup.getByTestId(`group-player-${ids[3]}`)).toBeVisible();
    await page.getByRole("button", { name: "Tee Sheet", exact: true }).first().tap();
    await expect(page.getByRole("heading", { name: "Tee Sheet" })).toBeVisible();
    const teeSheet = page.locator(".tee-sheet-card");
    for (const [index, members] of expected.entries()) {
      await expect(teeSheet.nth(index).locator("tbody tr td:first-child")).toHaveText(
        members.map(id => f.cards.find(card => card.playerId === id)!.playerName),
      );
    }
    await expectNoPageOverflow(page);

    await page.goto(`/rounds/${f.roundId}/scoring`);
    const table = page.locator(".scorecard-grid--players");
    const row = page.locator(`#gem-player-score-${f.cards[0].scorecardId}`);
    await expect(row).toBeVisible();
    await expect(table.locator("thead")).toBeHidden();
    await expect(row).toHaveCSS("display", "grid");
    await expect(row.locator(".scorecard-score-input")).toHaveCount(18);
    await expect(row.locator(".scorecard-score-input").first()).toHaveCSS("min-height", "44px");
    await expectNoPageOverflow(page);
    const cards = table.locator("tbody .scorecard-player-row");
    const secondGroupRow = page.locator(`#gem-player-score-${f.cards[4].scorecardId}`);
    const groupSelect = page.getByRole("combobox", { name: "Scoring group", exact: true });
    const layoutSelect = page.getByRole("combobox", { name: "Scoring layout", exact: true });
    await expect(cards).toHaveCount(4);
    await expect(groupSelect.locator("option:checked")).toHaveText("Group 1 (4)");
    await expect(page.locator(`#gem-player-score-${f.cards[7].scorecardId}`)).toBeVisible();
    await expect(secondGroupRow).toHaveCount(0);
    // Rotate while still using the automatic layout.
    await page.setViewportSize({ width: 790, height: 1264 });
    await expect(layoutSelect).toHaveValue("scorecards");
    await expect(cards).toHaveCount(4);
    await page.setViewportSize({ width: 1264, height: 790 });
    await expect(layoutSelect).toHaveValue("grid");
    await expect(row).toHaveCSS("display", "table-row");
    await expect(table.locator("thead")).toBeVisible();
    await expect(cards).toHaveCount(8);
    await expectNoPageOverflow(page);
    // Enter scores in the landscape grid, then switch to scorecards.
    for (let h = 1; h <= 2; h++) {
      await row.getByLabel(`${f.cards[0].playerName}, hole ${h}`, { exact: true }).fill(String(h + 3));
    }
    await page.setViewportSize({ width: 790, height: 1264 });
    await expect(row).toHaveCSS("display", "grid");
    await expect(row.getByLabel(`${f.cards[0].playerName}, hole 2`, { exact: true })).toHaveValue("5");
    await page.setViewportSize({ width: 1264, height: 790 });
    await expect(row).toHaveCSS("display", "table-row");
    await layoutSelect.selectOption("scorecards");
    await expect(row).toHaveCSS("display", "grid");
    await expect(cards).toHaveCount(4);
    await expect(row.getByLabel(`${f.cards[0].playerName}, hole 2`, { exact: true })).toHaveValue("5");
    await groupSelect.selectOption({ label: "Group 2 (4)" });
    await expect(row).toHaveCount(0);
    await expect(secondGroupRow).toBeVisible();
    await expect(page.locator(`#gem-player-score-${f.cards[3].scorecardId}`)).toBeVisible();
    await secondGroupRow.getByLabel(`${f.cards[4].playerName}, hole 1`, { exact: true }).fill("6");
    await groupSelect.selectOption("all");
    await expect(cards).toHaveCount(8);
    await groupSelect.selectOption({ label: "Group 1 (4)" });
    await expect(row.getByLabel(`${f.cards[0].playerName}, hole 2`, { exact: true })).toHaveValue("5");
    await layoutSelect.selectOption("grid");
    await expect(row).toHaveCSS("display", "table-row");
    await expect(secondGroupRow.getByLabel(`${f.cards[4].playerName}, hole 1`, { exact: true })).toHaveValue("6");
    await layoutSelect.selectOption("scorecards");
    await expect(groupSelect.locator("option:checked")).toHaveText("Group 1 (4)");
    await expect(secondGroupRow).toHaveCount(0);
    // Saving while group 2 is hidden must still save its score.
    const [scoreSave] = await Promise.all([
      page.waitForResponse(response => response.request().method() === "PUT" &&
        new URL(response.url()).pathname === `${f.roundPath}/scores/bulk`),
      page.locator(".gem-mobile-score-jump").getByRole("button", { name: "Save Scores", exact: true }).tap(),
    ]);
    expect(scoreSave.ok(), await scoreSave.text()).toBeTruthy();
    await expect(page.getByText("Scores saved.", { exact: true })).toBeVisible();
    await expect(layoutSelect).toHaveValue("scorecards");
    await expect(groupSelect.locator("option:checked")).toHaveText("Group 1 (4)");
    await expect.poll(async () => {
      const persisted = await (await ok(await request.get(`/api/scorecards/${f.cards[0].scorecardId}`))).json() as ScorecardDetail;
      const other = await (await ok(await request.get(`/api/scorecards/${f.cards[4].scorecardId}`))).json() as ScorecardDetail;
      return [...persisted.holes.slice(0, 2).map(hole => hole.strokes), other.holes[0].strokes];
    }).toEqual([4, 5, 6]);
    await page.reload();
    await expect(layoutSelect).toHaveValue("grid");
    await expect(row.getByLabel(`${f.cards[0].playerName}, hole 2`, { exact: true })).toHaveValue("5");
    await expect(secondGroupRow.getByLabel(`${f.cards[4].playerName}, hole 1`, { exact: true })).toHaveValue("6");
    await page.setViewportSize({ width: 790, height: 1264 });
    await expect(layoutSelect).toHaveValue("scorecards");
    await expect(cards).toHaveCount(4);
    await expectNoPageOverflow(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(table.locator("thead")).toBeVisible();
    await expect(row).toHaveCSS("display", "table-row");
    await expect(cards).toHaveCount(8);
    await expect(layoutSelect).toHaveCount(0);
    await expect(row.getByLabel(`${f.cards[0].playerName}, hole 1`, { exact: true })).toHaveValue("4");
    await expect(row.locator(".scorecard-score-input")).toHaveCount(18);
  });

  test("4-Man Scramble: mobile hole score entry persists and retains the desktop grid", async ({ page, request }) => {
    const f = await createTeamRound(request, scramble(4));
    // Start in a saved hole-by-hole mode with two complete teams.
    await saveScramble(f, "HOLES", [filled(4), filled(5)]);
    await page.goto(`/rounds/${f.roundId}/scoring`);
    const row = page.locator(`#gem-team-score-${f.teams[0].roundTeamId}`);
    await expect(row).toHaveCSS("display", "grid");
    await expect(row.locator(".scorecard-score-input")).toHaveCount(18);
    await expectNoPageOverflow(page);
    const teamSelect = page.getByRole("combobox", { name: "Scoring team", exact: true });
    const secondTeamRow = page.locator(`#gem-team-score-${f.teams[1].roundTeamId}`);
    await expect(secondTeamRow).toHaveCount(0);
    await teamSelect.selectOption({ label: teamNames[1] });
    await expect(secondTeamRow).toBeVisible();
    await secondTeamRow.getByLabel(`${teamNames[1]}, hole 18`, { exact: true }).fill("4");
    await teamSelect.selectOption({ label: teamNames[0] });
    await expect(secondTeamRow).toHaveCount(0);
    await row.getByLabel(`${teamNames[0]}, hole 18`, { exact: true }).fill("3");
    const [saved] = await Promise.all([
      page.waitForResponse(response => response.request().method() === "PUT" &&
        new URL(response.url()).pathname === `${f.roundPath}/scramble-scores`),
      page.locator(".gem-mobile-score-jump").getByRole("button", { name: "Save Scores", exact: true }).tap(),
    ]);
    expect(saved.ok(), await saved.text()).toBeTruthy();
    expect((await readScramble(f)).teams.find(team => team.roundTeamId === f.teams[0].roundTeamId)?.holes).toEqual([...filled(4, 17), 3]);
    expect((await readScramble(f)).teams.find(team => team.roundTeamId === f.teams[1].roundTeamId)?.holes).toEqual([...filled(5, 17), 4]);
    await page.reload();
    await expect(row.getByLabel(`${teamNames[0]}, hole 18`, { exact: true })).toHaveValue("3");
    await page.setViewportSize({ width: 1264, height: 790 });
    await expect(row).toHaveCSS("display", "table-row");
    await expect(secondTeamRow.getByLabel(`${teamNames[1]}, hole 18`, { exact: true })).toHaveValue("4");
    await expectNoPageOverflow(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(row).toHaveCSS("display", "table-row");
    await expect(row.locator(".scorecard-score-input")).toHaveCount(18);
  });
});
