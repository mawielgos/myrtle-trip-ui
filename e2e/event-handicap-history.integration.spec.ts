import { detailedGhinPaste, lookupGhinPaste } from "../src/pages/ghinScorePasteFixtures";
import { expect, test, type APIRequestContext, type APIResponse, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { RoundScorecardSummary, ScorecardDetail } from "../src/types/round";
import type { RoundEventsResultResponse } from "../src/types/roundEvent";
import type { PrizeRecalculationResponse, PrizeSchedule, TournamentStandings } from "../src/types/trip";
import type { PublishedEvent } from "../src/api/participantPortalApi";
import type { StrokesPerDayResponse } from "../src/types/strokes";

test.beforeEach(async ({ request }) => {
  test.setTimeout(120_000);
  const response = await request.get("/api/e2e/identity");
  expect(response.ok(), "Start the backend using the e2e profile on port 8081").toBeTruthy();
  expect(await response.json()).toEqual({ profile: "e2e", database: "myrtle_trip_e2e_test" });
});

async function ok(response: APIResponse) {
  expect(response.ok(), `${response.status()} ${response.url()} ${await response.text()}`).toBeTruthy();
  return response;
}

const filled = (score: number) => Array<number>(18).fill(score);
type Method = "FROZEN_GHIN_INDEX" | "GHIN_HISTORY" | "GHIN_PLUS_DB_SCORE_HISTORY";
type History = {
  scoreHistoryEntryId: number; playerId: number; courseName: string; postingOrder: number;
  scoreDate: string; grossScore: number; adjustedGrossScore: number; differential: number;
};
type PriorScore = {
  sourceTripId: number; sourceRoundNumber: number; playerId: number;
  sourceScoreHistoryEntryId: number; grossScore: number; adjustedGrossScore: number;
  differential: number; courseRating: number; slope: number;
};

async function setup(request: APIRequestContext, options: {
  indexes?: (number | null)[]; method?: Method; roundCount?: number; alternateTee?: boolean; rejectMissingIndex?: boolean;
  playerHandicapMethod?: string; dbHistoryWindowSize?: number; dbHistoryCountingScores?: number;
  genders?: ("M" | "F")[]; womenDefaultTee?: "shared" | "separate"; entryFee?: number;
  scratch?: boolean; defaultRating?: number; separateAllowances?: boolean;
} = {}) {
  const token = randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();
  const indexes = options.indexes ?? [10];
  const method = options.method ?? "FROZEN_GHIN_INDEX";
  const players: { id: number; name: string }[] = [];
  for (const [i] of indexes.entries()) {
    const name = `Playwright Hcp${token}${i + 1}`;
    const p = await (await ok(await request.post("/api/players", { data: {
      firstName: "Playwright", lastName: `Hcp${token}${i + 1}`, displayName: name,
      active: true, gender: options.genders?.[i] ?? "M", handicapMethod: options.playerHandicapMethod ?? (options.method === "GHIN_PLUS_DB_SCORE_HISTORY" ? "GHIN" : undefined),
    } }))).json();
    expect(p.playerId).toBeGreaterThan(0);
    players.push({ id: p.playerId, name });
  }
  const course = await (await ok(await request.post("/api/admin/courses", { data: {
    legacyCourseNumber: null, courseName: `Playwright Handicap Course ${token}`,
    location: "E2E Test", addressLine1: "", addressLine2: "", city: "", state: "",
    postalCode: "", phoneNumber: "", websiteUrl: "", active: true,
  } }))).json();
  const courseId = course.courseId as number;
  async function createTee(teeName: string, courseRating: number, womenRated = false) {
    const tee = await (await ok(await request.post(`/api/admin/courses/${courseId}/tees`, { data: {
      teeName, effectiveDate: null, retiredDate: null, courseRating, slope: 113,
      parTotal: 72, yardageTotal: 6200, active: true,
      ...(womenRated ? { womenCourseRating: 76, womenSlope: 113, womenParTotal: 73 } : {}),
    } }))).json();
    const teeId = tee.teeId as number;
    await ok(await request.put(`/api/admin/courses/tees/${teeId}/holes`, { data:
      Array.from({ length: 18 }, (_, i) => ({
        holeNumber: i + 1, par: 4, handicap: i + 1, yardage: i < 10 ? 345 : 344,
        womenPar: womenRated ? (i === 17 ? 5 : 4) : null,
        womenHandicap: womenRated ? 18 - i : null,
      })),
    }));
    return teeId;
  }
  const teeId = await createTee("E2E White", options.defaultRating ?? 72, options.womenDefaultTee === "shared");
  const womenTeeId = options.womenDefaultTee === "shared" ? teeId
    : options.womenDefaultTee === "separate" ? await createTee("E2E Red", 70, true) : undefined;
  const alternateTeeId = options.alternateTee ? await createTee("E2E Blue", 74) : undefined;
  const playerIds = players.map(p => p.id);
  const frozenHandicapIndexesByPlayerId = Object.fromEntries(players.flatMap((p, i) =>
    indexes[i] == null || method !== "FROZEN_GHIN_INDEX" ? [] : [[p.id, indexes[i]]]));
  const roundCount = options.roundCount ?? 1;
  const tripData = {
    name: `Playwright Handicap ${token}`, tripYear: 2027, tripCode: `HCP_${token}`,
    entryFee: options.entryFee ?? 0, tripStartDate: "2027-09-01", tripEndDate: `2027-09-0${roundCount + 1}`,
    plannedRoundCount: roundCount, handicapsEnabled: !options.scratch, handicapMethod: method, playerIds,
    frozenHandicapIndexesByPlayerId,
    dbHistoryWindowSize: options.dbHistoryWindowSize, dbHistoryCountingScores: options.dbHistoryCountingScores,
  };
  if (options.rejectMissingIndex) {
    const rejected = await request.post("/api/trips", { data: { ...tripData, frozenHandicapIndexesByPlayerId: {} } });
    expect(rejected.ok(), "Missing frozen index must prevent event creation").toBeFalsy();
  }
  const tripId = await (await ok(await request.post("/api/trips", { data: tripData }))).json() as number;
  expect(tripId).toBeGreaterThan(0);
  const tripPath = `/api/trips/${tripId}`;
  await ok(await request.put(`${tripPath}/planned-rounds`, { data: { rounds:
    Array.from({ length: roundCount }, (_, i) => ({
      roundNumber: i + 1, roundDate: `2027-09-0${i + 2}`, courseId, defaultTeeId: teeId, womenDefaultTeeId: womenTeeId,
      format: options.separateAllowances ? "TWO_MAN_LOW_NET" : "STROKE_PLAY", includeInFourDayStandings: false,
      events: options.separateAllowances ? [
        { eventType: "TEAM_TWO_MAN_LOW_NET", eventName: "2-Man Low Net", eventOrder: 1, teamSize: 2, handicapPercent: 90 },
        { eventType: "INDIVIDUAL_LOW_NET", eventName: "Low Net", eventOrder: 2, handicapPercent: 100 },
      ] : [{ eventType: "INDIVIDUAL_LOW_NET", eventName: "Low Net", eventOrder: 1, handicapPercent: 100 }],
    })),
  } }));
  const historyPath = `${tripPath}/manual-score-history`;
  const readHistory = async () => await (await ok(await request.get(historyPath))).json() as History[];
  const readiness = async () => await (await ok(await request.get(`${tripPath}/workflow-readiness`))).json();

  async function start() {
    await ok(await request.post(`${tripPath}/initialize`));
    const list = await (await ok(await request.get(`${tripPath}/rounds`))).json() as { roundId: number; roundNumber: number }[];
    expect(list).toHaveLength(roundCount);
    return list.sort((a, b) => a.roundNumber - b.roundNumber).map(r => r.roundId);
  }
  async function priorScores() {
    // An independent planning event reads persisted history, not the source scorecards.
    const probe = await (await ok(await request.post("/api/trips", { data: {
      name: `Playwright History Probe ${token}`, tripYear: 2028, tripCode: `PROBE_${token}`,
      entryFee: 0, tripStartDate: "2028-09-01", tripEndDate: "2028-09-02",
      plannedRoundCount: 1, handicapsEnabled: false, playerIds,
    } }))).json() as number;
    return async () => {
      const rows = await (await ok(await request.get(`/api/trips/${probe}/manual-score-history/importable-db-scores`))).json() as PriorScore[];
      return rows.filter(row => row.sourceTripId === tripId);
    };
  }
  return { request, tripId, tripPath, players, teeId, womenTeeId, alternateTeeId, historyPath, readHistory, readiness, start, priorScores, createTee };
}
type Fixture = Awaited<ReturnType<typeof setup>>;

async function assign(f: Fixture, roundId: number, createTeams = false) {
  const path = `/api/rounds/${roundId}`;
  const rawCards = await (await ok(await f.request.get(`${path}/scorecards`))).json() as RoundScorecardSummary[];
  expect(rawCards).toHaveLength(f.players.length);
  const cards = f.players.map(p => {
    const card = rawCards.find(c => c.playerId === p.id);
    expect(card).toBeDefined();
    expect(card!.scorecardId).toBeGreaterThan(0);
    return card!;
  });
  if (createTeams) {
    await ok(await f.request.put(`${path}/teams`, { data: {
      teams: [cards.slice(0, 2), cards.slice(2)].map((members, teamIndex) => ({
        teamNumber: teamIndex + 1, teamName: teamIndex === 0 ? "Team A" : "Team B",
        players: members.map((card, playerIndex) => ({
          playerId: card.playerId, scorecardId: card.scorecardId,
          playerOrder: playerIndex + 1, roundTeeId: card.roundTeeId,
        })),
      })),
    } }));
  }
  await ok(await f.request.put(`${path}/groups`, { data: {
    assignments: cards.map((c, i) => ({
      playerId: c.playerId, scorecardId: c.scorecardId, roundTeeId: c.roundTeeId,
      groupNumber: 1, seatOrder: i + 1,
    })),
    groupTeeTimes: [{ groupNumber: 1, teeTime: "08:00:00", startingHole: 1 }],
  } }));
  const read = async (i = 0) => await (await ok(await f.request.get(`/api/scorecards/${cards[i].scorecardId}`))).json() as ScorecardDetail;
  const save = async (...scores: (number | null)[][]) => {
    await ok(await f.request.put(`${path}/scores/bulk`, { data: {
      scorecards: cards.map((c, i) => ({ playerId: c.playerId, holes: scores[i] })),
    } }));
  };
  const finalize = async () => {
    const ready = await (await ok(await f.request.get(`${path}/readiness`))).json();
    expect(ready, JSON.stringify(ready)).toMatchObject({ readyForFinalization: true, missingScoreCount: 0 });
    await ok(await f.request.post(`${path}/finalize`));
  };
  const correct = async (data: object) =>
    ok(await f.request.put(`${path}/corrections`, { data: { refreshHandicaps: false, ...data } }));
  return { roundId, path, cards, read, save, finalize, correct };
}
type Round = Awaited<ReturnType<typeof assign>>;

async function showNetResult(page: Page, f: Fixture, round: Round, gross: number, net: number, playerIndex = 0) {
  const result = await (await ok(await f.request.get(`/api/round-events/round/${round.roundId}/results`))).json() as RoundEventsResultResponse;
  const event = result.events.find(e => e.eventType === "INDIVIDUAL_LOW_NET");
  expect(event).toBeDefined();
  expect(event!.individualResults.find(r => r.playerId === f.players[playerIndex].id)).toMatchObject({
    grossTotal: gross, netTotal: net,
  });
  await page.goto(`/rounds/${round.roundId}/results`);
  await page.reload();
  const block = page.locator(".round-results-event-result-block").filter({
    has: page.getByRole("heading", { name: "Low Net", exact: true }),
  });
  const row = block.locator("tbody tr").filter({ hasText: f.players[playerIndex].name });
  await expect(row).toHaveCount(1);
  await expect(row.locator("td").nth(3)).toHaveText(String(gross));
  await expect(row.locator("td").last()).toHaveText(String(net));
}

function historyInput(f: Fixture, grossScore: number, scoreDate: string, courseName: string, postingOrder: number) {
  return { playerId: f.players[0].id, scoreDate, courseName, courseRating: 72, slope: 113,
    grossScore, holesPlayed: 18, postingOrder, includedInMyrtleCalc: true };
}

async function seedHistory(f: Fixture, extraSameDay = false) {
  // Six pre-round differentials; the two lowest (10 and 12) average 11.
  const entries = [10, 12, 14, 16, 18, 20].map((d, i) =>
    historyInput(f, 72 + d, `2027-08-${20 - i}`, `History Course ${i + 1}`, i + 1));
  if (extraSameDay) entries.unshift(historyInput(f, 72, "2027-09-02", "Same day score", 1));
  // Give ordering a unique value even when inserting the same-day row.
  await ok(await f.request.post(`${f.historyPath}/bulk`, { data: entries.map((e, i) => ({ ...e, postingOrder: i + 1 })) }));
}

test("frozen index is required at creation and a revised valid index drives round scores", async ({ page, request }) => {
  const f = await setup(request, { indexes: [8], rejectMissingIndex: true });
  const rejected = await request.put(`${f.tripPath}/players/${f.players[0].id}/frozen-index`, { data: { frozenHandicapIndex: 55 } });
  expect(rejected.ok(), "An invalid frozen index must be rejected").toBeFalsy();
  await ok(await request.put(`${f.tripPath}/players/${f.players[0].id}/frozen-index`, { data: { frozenHandicapIndex: null } }));
  expect(await f.readiness()).toMatchObject({ handicapIndexesReady: false, canStartTrip: false });
  expect((await request.post(`${f.tripPath}/initialize`)).ok()).toBeFalsy();
  await ok(await request.put(`${f.tripPath}/players/${f.players[0].id}/frozen-index`, { data: { frozenHandicapIndex: 10 } }));
  expect(await f.readiness()).toMatchObject({ handicapIndexesReady: true, canStartTrip: true });
  await page.goto(`/trips/${f.tripId}`);
  await expect(page.getByRole("button", { name: "Start Event", exact: true })).toBeEnabled();
  const [roundId] = await f.start();
  const r = await assign(f, roundId);
  await r.save(filled(5));
  expect(await r.read()).toMatchObject({ tripIndex: 10, courseHandicap: 10, playingHandicap: 10, grossScore: 90, netScore: 80 });
  expect((await r.read()).holes.map(h => h.netStrokes)).toEqual([...Array(10).fill(4), ...Array(8).fill(5)]);
  await r.finalize();
  await showNetResult(page, f, r, 90, 80);
});

test("20 handicap allocates two strokes on hardest holes and caps adjusted gross independently", async ({ page, request }) => {
  const f = await setup(request, { indexes: [20] });
  const [id] = await f.start();
  const r = await assign(f, id);
  const scores = filled(5);
  scores[0] = 10; scores[1] = 10; scores[2] = 10;
  await r.save(scores);
  const card = await r.read();
  expect(card).toMatchObject({ courseHandicap: 20, playingHandicap: 20, grossScore: 105, netScore: 85, adjustedGrossScore: 98 });
  expect(card.holes.map(h => h.netStrokes)).toEqual([8, 8, 9, ...Array(15).fill(4)]);
  expect(card.holes.map(h => h.adjustedStrokes)).toEqual([8, 8, 7, ...Array(15).fill(5)]);
  await r.finalize();
  await showNetResult(page, f, r, 105, 85);
  const history = await f.priorScores();
  expect(await history()).toMatchObject([{ grossScore: 105, adjustedGrossScore: 98, differential: 26 }]);
});

test("scratch event has no tee rating adjustment on scorecards or Daily Handicaps", async ({ request, page }) => {
  // Rating 74 and 72 par would otherwise add two strokes to a zero index.
  const f = await setup(request, { indexes: [0], scratch: true, defaultRating: 74, alternateTee: true });
  const [id] = await f.start();
  const r = await assign(f, id);
  const selected = await r.read();
  expect(selected).toMatchObject({ courseHandicap: 0, playingHandicap: 0 });

  const daily = await (await ok(await request.get(`${f.tripPath}/strokes-per-day`))).json() as StrokesPerDayResponse;
  const day = daily.players.find(p => p.playerId === f.players[0].id)!.rounds[0];
  expect(day).toMatchObject({ tripIndex: 0, selectedCourseHandicap: 0, selectedPlayingHandicap: 0, standardCourseHandicap: 0 });
  expect(day.eligibleTeeOptions.length).toBeGreaterThan(1);
  for (const option of day.eligibleTeeOptions) {
    expect(option).toMatchObject({ courseHandicap: 0, playingHandicap: 0 });
  }

  await r.save(filled(4));
  expect(await r.read()).toMatchObject({ courseHandicap: 0, playingHandicap: 0, grossScore: 72, netScore: 72 });
  await r.finalize();
  await showNetResult(page, f, r, 72, 72);
});

test("plus index gives strokes back on highest indexes, including adjusted-score caps", async ({ page, request }) => {
  const f = await setup(request, { indexes: [-2] });
  const [id] = await f.start();
  const r = await assign(f, id);
  const scores = filled(4);
  scores[16] = 7; scores[17] = 7;
  await r.save(scores);
  const card = await r.read();
  expect(card).toMatchObject({ tripIndex: -2, courseHandicap: -2, playingHandicap: -2, grossScore: 78, netScore: 80, adjustedGrossScore: 74 });
  expect(card.holes.map(h => h.netStrokes)).toEqual([...Array(16).fill(4), 8, 8]);
  expect(card.holes.map(h => h.adjustedStrokes)).toEqual([...Array(16).fill(4), 5, 5]);
  await page.goto(`/rounds/${id}/scoring`);
  await expect(page.locator(".scorecard-player-row").filter({ hasText: f.players[0].name })
    .locator('td[data-label="Post"]')).toHaveText("74");
  await r.finalize();
  await showNetResult(page, f, r, 78, 80);
});

test("alternate tee correction recalculates handicaps, results and the existing history record", async ({ page, request }) => {
  const f = await setup(request, { indexes: [10], alternateTee: true });
  const [id] = await f.start();
  const r = await assign(f, id);
  const assignment = await (await ok(await request.get(`${r.path}/team-assignment`))).json() as {
    teeOptions: { sourceCourseTeeId: number; roundTeeId: number }[];
  };
  const alternate = assignment.teeOptions.find(t => t.sourceCourseTeeId === f.alternateTeeId);
  expect(alternate).toBeDefined();
  await r.save(filled(5));
  await r.finalize();
  const history = await f.priorScores();
  const before = await history();
  expect(before).toMatchObject([{ courseRating: 72, slope: 113, differential: 18 }]);
  await r.correct({ teeCorrections: [{ scorecardId: r.cards[0].scorecardId, roundTeeId: alternate!.roundTeeId }] });
  expect(await r.read()).toMatchObject({ roundTeeId: alternate!.roundTeeId, courseHandicap: 12, playingHandicap: 12, grossScore: 90, netScore: 78 });
  expect(await history()).toMatchObject([{ sourceScoreHistoryEntryId: before[0].sourceScoreHistoryEntryId, courseRating: 74, slope: 113, differential: 16 }]);
  await showNetResult(page, f, r, 90, 78);
});

test("manual score history creates, updates, reorders and deletes persisted entries", async ({ page, request }) => {
  const f = await setup(request, { indexes: [null], method: "GHIN_HISTORY" });
  const a = await (await ok(await request.post(f.historyPath, { data: historyInput(f, 80, "2027-08-05", "History Alpha", 1) }))).json() as History;
  const b = await (await ok(await request.post(f.historyPath, { data: historyInput(f, 82, "2027-08-06", "History Beta", 1) }))).json() as History;
  expect(await f.readHistory()).toMatchObject([
    { scoreHistoryEntryId: b.scoreHistoryEntryId, postingOrder: 1, differential: 10 },
    { scoreHistoryEntryId: a.scoreHistoryEntryId, postingOrder: 2, differential: 8 },
  ]);
  await ok(await request.put(`${f.historyPath}/${a.scoreHistoryEntryId}`, { data: {
    ...historyInput(f, 85, "2027-08-05", "History Alpha Revised", 2), adjustedGrossScore: 81,
  } }));
  expect((await f.readHistory())[1]).toMatchObject({ grossScore: 85, adjustedGrossScore: 81, differential: 9 });
  await ok(await request.delete(`${f.historyPath}/${b.scoreHistoryEntryId}`));
  expect(await f.readHistory()).toMatchObject([{ scoreHistoryEntryId: a.scoreHistoryEntryId, postingOrder: 1, adjustedGrossScore: 81, differential: 9 }]);
  await page.goto(`/trips/${f.tripId}/manual-score-history`);
  await page.reload();
  const committedTable = page.getByRole("table").filter({
    has: page.getByRole("checkbox", { name: "Select all committed score history entries" }),
  });
  // Loading the score history collapses each player group in a React effect.
  // Wait for that collapse to finish before expanding the group for inspection.
  const collapsedGroup = committedTable.getByRole("row").filter({
    hasText: f.players[0].name,
  }).getByRole("button", { name: "+", exact: true });
  await expect(collapsedGroup).toBeVisible();
  await collapsedGroup.click();
  const row = committedTable.getByRole("row").filter({
    has: page.getByRole("cell", { name: "History Alpha Revised", exact: true }),
  });
  await expect(row).toHaveCount(1);
  const cells = row.getByRole("cell");
  await expect(cells).toHaveCount(12);
  await expect(cells.nth(5)).toHaveText("81");
  await expect(cells.nth(8)).toHaveText("9.0");
  await expect(committedTable.getByRole("cell", { name: "History Beta", exact: true })).toHaveCount(0);
});

test("historical GHIN index excludes same-day scores from the round handicap", async ({ page, request }) => {
  const f = await setup(request, { indexes: [null], method: "GHIN_HISTORY" });
  expect(await f.readiness()).toMatchObject({ handicapIndexesReady: false, canStartTrip: false });
  expect((await request.post(`${f.tripPath}/initialize`)).ok()).toBeFalsy();
  await seedHistory(f, true);
  const [id] = await f.start();
  const r = await assign(f, id);
  await r.save(filled(5));
  expect(await r.read()).toMatchObject({ tripIndex: 11, courseHandicap: 11, playingHandicap: 11, netScore: 79 });
  await r.finalize();
  await showNetResult(page, f, r, 90, 79);
});

test("earlier finalized score correction changes a later history-based handicap without changing its gross strokes", async ({ page, request }) => {
  const f = await setup(request, { indexes: [null], method: "GHIN_PLUS_DB_SCORE_HISTORY", roundCount: 2 });
  await seedHistory(f);
  const [firstId, secondId] = await f.start();
  const first = await assign(f, firstId);
  await first.save([...Array(6).fill(5), ...Array(12).fill(4)]);
  expect(await first.read()).toMatchObject({ courseHandicap: 11, grossScore: 78, netScore: 67 });
  await first.finalize();
  const second = await assign(f, secondId);
  await ok(await request.post(`${second.path}/refresh-handicaps`));
  await second.save(filled(5));
  expect(await second.read()).toMatchObject({ courseHandicap: 8, playingHandicap: 8, grossScore: 90, netScore: 82 });
  await second.finalize();
  await first.correct({ playerCorrections: [{ playerId: f.players[0].id, holes: filled(4) }] });
  expect(await first.read()).toMatchObject({ courseHandicap: 11, grossScore: 72, netScore: 61 });
  const later = await second.read();
  expect(later).toMatchObject({ tripIndex: 5, courseHandicap: 5, playingHandicap: 5, grossScore: 90, netScore: 85 });
  expect(later.holes.map(h => h.strokes)).toEqual(filled(5));
  await showNetResult(page, f, second, 90, 85);
});

test("historical tee snapshots survive Course Master changes and repeated finalized corrections", async ({ page, request }) => {
  const f = await setup(request, {
    indexes: [null], method: "GHIN_PLUS_DB_SCORE_HISTORY", roundCount: 3, alternateTee: true,
  });
  await seedHistory(f);
  const [firstId, secondId, thirdId] = await f.start();
  const first = await assign(f, firstId);
  await first.save([...Array(6).fill(5), ...Array(12).fill(4)]);
  await first.finalize();
  const second = await assign(f, secondId);
  await second.save(filled(5));
  await second.finalize();
  const laterBefore = await second.read();
  expect(laterBefore).toMatchObject({ tripIndex: 8, courseHandicap: 8, playingHandicap: 8, grossScore: 90, netScore: 82 });

  type TeeSnapshot = {
    roundTeeId: number; sourceCourseTeeId: number; teeName: string;
    menCourseRating: number; menSlope: number; menParTotal: number;
  };
  const snapshots = async (id: number) => {
    const result = await (await ok(await request.get(`/api/rounds/${id}/team-assignment`))).json() as {
      teeOptions: TeeSnapshot[];
    };
    return result.teeOptions.map(t => ({
      roundTeeId: t.roundTeeId, sourceCourseTeeId: t.sourceCourseTeeId, teeName: t.teeName,
      menCourseRating: t.menCourseRating, menSlope: t.menSlope, menParTotal: t.menParTotal,
    })).sort((a, b) => a.roundTeeId - b.roundTeeId);
  };
  const firstTees = await snapshots(firstId);
  const secondTees = await snapshots(secondId);
  const white = secondTees.find(t => t.sourceCourseTeeId === f.teeId)!;
  const blue = secondTees.find(t => t.sourceCourseTeeId === f.alternateTeeId)!;
  expect(white).toMatchObject({ teeName: "E2E White", menCourseRating: 72, menSlope: 113, menParTotal: 72 });
  expect(blue).toMatchObject({ teeName: "E2E Blue", menCourseRating: 74, menSlope: 113, menParTotal: 72 });
  const history = await f.priorScores();
  const before = await history();
  const laterHistory = () => history().then(rows => rows.find(row => row.sourceRoundNumber === 2));
  const priorSecond = before.find(row => row.sourceRoundNumber === 2)!;
  expect(priorSecond).toMatchObject({ courseRating: 72, slope: 113, differential: 18 });

  // Completely independent Course Master changes made after both rounds were finalized.
  for (const [id, name] of [[f.teeId, "Updated White"], [f.alternateTeeId!, "Updated Blue"]] as const) {
    await ok(await request.put(`/api/admin/courses/tees/${id}`, { data: {
      teeName: name, effectiveDate: null, retiredDate: null, courseRating: 76, slope: 130,
      parTotal: 72, yardageTotal: 6200, active: true,
    } }));
    await ok(await request.put(`/api/admin/courses/tees/${id}/holes`, { data:
      Array.from({ length: 18 }, (_, i) => ({
        holeNumber: i + 1, par: i === 0 ? 5 : i === 1 ? 3 : 4, handicap: 18 - i,
        yardage: i < 10 ? 345 : 344, womenPar: null, womenHandicap: null,
      })),
    }));
  }
  const newTee = await f.createTee("New Tee After Play", 73);
  // Historical reads don't create tee snapshots from new master data; open planning still can.
  expect(await snapshots(firstId)).toEqual(firstTees);
  expect(await snapshots(secondId)).toEqual(secondTees);
  expect((await snapshots(thirdId)).some(t => t.sourceCourseTeeId === newTee)).toBe(true);
  expect(await second.read()).toEqual(laterBefore);
  expect(await laterHistory()).toEqual(priorSecond);

  // Explicit index refresh and score correction update both finalized rounds using their frozen tees.
  await first.correct({ refreshHandicaps: true, playerCorrections: [{ playerId: f.players[0].id, holes: filled(4) }] });
  expect(await first.read()).toMatchObject({ tripIndex: 11, courseHandicap: 11, playingHandicap: 11, grossScore: 72, netScore: 61 });
  const later = await second.read();
  expect(later).toMatchObject({ tripIndex: 5, courseHandicap: 5, playingHandicap: 5, grossScore: 90, netScore: 85 });
  expect(later.holes.map(h => [h.strokes, h.par, h.handicap])).toEqual(
    laterBefore.holes.map(h => [h.strokes, h.par, h.handicap]));
  expect(later.holes.map(h => h.netStrokes)).toEqual([...Array(5).fill(4), ...Array(13).fill(5)]);
  expect(await laterHistory()).toEqual(priorSecond);
  expect(await snapshots(firstId)).toEqual(firstTees);
  expect(await snapshots(secondId)).toEqual(secondTees);

  // Selecting an alternate historical tee still works, but must use its original rating and slope.
  await second.correct({ teeCorrections: [{ scorecardId: second.cards[0].scorecardId, roundTeeId: blue.roundTeeId }] });
  const corrected = await second.read();
  expect(corrected).toMatchObject({ roundTeeId: blue.roundTeeId, courseHandicap: 7, playingHandicap: 7, grossScore: 90, netScore: 83 });
  expect(await laterHistory()).toMatchObject({
    sourceScoreHistoryEntryId: priorSecond.sourceScoreHistoryEntryId,
    courseRating: 74, slope: 113, differential: 16,
  });
  await second.correct({ refreshHandicaps: true });
  expect(await second.read()).toEqual(corrected);
  expect(await snapshots(secondId)).toEqual(secondTees);
  expect(await laterHistory()).toMatchObject({ courseRating: 74, slope: 113, differential: 16 });

  const rounds = await (await ok(await request.get(`${f.tripPath}/rounds`))).json() as {
    roundId: number; finalized: boolean;
  }[];
  expect(rounds.find(r => r.roundId === firstId)?.finalized).toBe(true);
  expect(rounds.find(r => r.roundId === secondId)?.finalized).toBe(true);
  expect(rounds.find(r => r.roundId === thirdId)?.finalized).toBe(false);
  await showNetResult(page, f, second, 90, 83);
});

test("finalization and correction refresh every later unscored handicap without changing started or finalized rounds", async ({ request }) => {
  const f = await setup(request, { indexes: [null], method: "GHIN_PLUS_DB_SCORE_HISTORY", roundCount: 3 });
  await seedHistory(f);
  const [firstId, secondId, thirdId] = await f.start();
  const first = await assign(f, firstId);
  // Save tomorrow's groups BEFORE the first round is finalized; the third round remains ungrouped.
  const second = await assign(f, secondId);
  const thirdCards = await (await ok(await request.get(`/api/rounds/${thirdId}/scorecards`))).json() as RoundScorecardSummary[];
  expect(thirdCards).toHaveLength(1);
  const readThird = async () => await (await ok(await request.get(
    `/api/scorecards/${thirdCards[0].scorecardId}`
  ))).json() as ScorecardDetail;
  expect(await second.read()).toMatchObject({ courseHandicap: 11, playingHandicap: 11 });
  expect(await readThird()).toMatchObject({ courseHandicap: 11, playingHandicap: 11 });

  await first.save([...Array(6).fill(5), ...Array(12).fill(4)]);
  await first.finalize();
  const finalized = await first.read();
  expect(finalized).toMatchObject({ tripIndex: 11, courseHandicap: 11, playingHandicap: 11, grossScore: 78, netScore: 67 });
  // No group save, tee edit or manual Refresh Handicaps after finalization.
  expect(await second.read()).toMatchObject({ tripIndex: 8, courseHandicap: 8, playingHandicap: 8, grossScore: null });
  expect(await readThird()).toMatchObject({ tripIndex: 8, courseHandicap: 8, playingHandicap: 8, grossScore: null });
  expect(await first.read()).toEqual(finalized);

  await second.save(filled(5));
  const started = await second.read();
  expect(started).toMatchObject({ courseHandicap: 8, playingHandicap: 8, grossScore: 90, netScore: 82 });
  await first.correct({ playerCorrections: [{ playerId: f.players[0].id, holes: filled(4) }] });
  const corrected = await first.read();
  expect(corrected).toMatchObject({ courseHandicap: 11, grossScore: 72, netScore: 61 });
  expect(await readThird()).toMatchObject({ tripIndex: 5, courseHandicap: 5, playingHandicap: 5, grossScore: null });
  const after = await second.read();
  // The live index can change, but automatic propagation must not rewrite a started card.
  expect(after).toMatchObject({ tripIndex: 5, courseHandicap: 8, playingHandicap: 8, grossScore: 90, netScore: 82 });
  expect(after.holes).toEqual(started.holes);

  await ok(await request.post(`${f.tripPath}/participant-portal/publish`));
  expect(await first.read()).toEqual(corrected);
  expect(await second.read()).toEqual(after);
  expect(await readThird()).toMatchObject({ tripIndex: 5, courseHandicap: 5, playingHandicap: 5, grossScore: null });
});

test("configured DB history uses the same rolling window in handicap cards and scoring", async ({ request }) => {
  const f = await setup(request, {
    indexes: [null], method: "GHIN_PLUS_DB_SCORE_HISTORY", roundCount: 2,
    playerHandicapMethod: "DB_SCORE_HISTORY", dbHistoryWindowSize: 5, dbHistoryCountingScores: 3,
  });
  await seedHistory(f);
  const saved = await (await ok(await request.get(f.tripPath))).json();
  expect(saved).toMatchObject({ dbHistoryWindowSize: 5, dbHistoryCountingScores: 3 });
  const card = async (date: string) => await (await ok(await request.get(
    `${f.tripPath}/handicap-cards/players/${f.players[0].id}?asOfDate=${date}`
  ))).json();
  expect(await card("2027-09-02")).toMatchObject({ tripIndex: 12, windowScoreCount: 5, usedScoreCount: 3 });
  const [firstId, secondId] = await f.start();
  const first = await assign(f, firstId);
  await first.save([...Array(6).fill(5), ...Array(12).fill(4)]);
  expect(await first.read()).toMatchObject({ tripIndex: 12, courseHandicap: 12, grossScore: 78, netScore: 66 });
  await first.finalize();
  expect(await card("2027-09-02")).toMatchObject({ tripIndex: 12, pendingTripIndex: 9.3 });
  expect(await card("2027-09-03")).toMatchObject({ tripIndex: 9.3, windowScoreCount: 5, usedScoreCount: 3 });
  const second = await assign(f, secondId);
  await ok(await request.post(`${second.path}/refresh-handicaps`));
  await second.save(filled(5));
  expect(await second.read()).toMatchObject({ tripIndex: 9.3, courseHandicap: 9, playingHandicap: 9, netScore: 81 });
});

test("finalized mid-round withdrawal requires an official differential; restoration replaces the history entry", async ({ page, request }) => {
  const f = await setup(request, { indexes: [10, 8] });
  const [id] = await f.start();
  const r = await assign(f, id);
  await r.save(filled(5), filled(4));
  await r.finalize();
  const history = await f.priorScores();
  const before = await history();
  expect(before).toHaveLength(2);
  const other = before.find(h => h.playerId === f.players[0].id);
  expect(other).toBeDefined();
  const scorecardId = r.cards[1].scorecardId;
  await r.correct({
    participationCorrections: [{ scorecardId, participationStatus: "WITHDRAWN", withdrawalHoleNumber: 9 }],
    playerCorrections: [{ playerId: f.players[1].id, holes: [...Array(9).fill(4), ...Array(9).fill(null)] }],
  });
  expect(await history()).toMatchObject([{ playerId: f.players[0].id, sourceScoreHistoryEntryId: other!.sourceScoreHistoryEntryId }]);
  expect(await r.read(1)).toMatchObject({ participationStatus: "WITHDRAWN", withdrawalHoleNumber: 9, grossScore: 36 });
  const results = await (await ok(await request.get(`/api/round-events/round/${id}/results`))).json() as RoundEventsResultResponse;
  const individuals = results.events.find(e => e.eventType === "INDIVIDUAL_LOW_NET")!.individualResults;
  expect(individuals.find(p => p.playerId === f.players[1].id)).toMatchObject({ rank: null, grossTotal: null, netTotal: null });
  expect(individuals.find(p => p.playerId === f.players[0].id)).toMatchObject({ rank: 1 });
  const fixes = await (await ok(await request.get(`${f.tripPath}/ghin-fixes`))).json();
  expect(fixes).toHaveLength(1);
  expect(fixes[0]).toMatchObject({ playerId: f.players[1].id, holesPlayed: 9, differential: null, manualDifferentialRequired: true });
  await ok(await request.put(`${f.tripPath}/ghin-fixes/${fixes[0].scoreHistoryEntryId}`, { data: {
    differential: 8.4, partialRoundSignature: fixes[0].partialRoundSignature,
  } }));
  expect((await (await ok(await request.get(`${f.tripPath}/ghin-fixes`))).json())).toHaveLength(0);
  const partialHistory = await history();
  expect(partialHistory.find(h => h.playerId === f.players[1].id)).toMatchObject({ grossScore: 36, differential: 8.4 });
  await r.correct({
    participationCorrections: [{ scorecardId, participationStatus: "ACTIVE", withdrawalHoleNumber: null }],
    playerCorrections: [{ playerId: f.players[1].id, holes: filled(5) }],
  });
  const restored = await history();
  expect(restored).toHaveLength(2);
  expect(restored.find(h => h.playerId === f.players[0].id)).toEqual(other);
  expect(restored.find(h => h.playerId === f.players[1].id)).toMatchObject({ grossScore: 90, adjustedGrossScore: 90, differential: 18 });
  await showNetResult(page, f, r, 90, 82, 1);
});

test("official partial-round differential updates only subsequent unscored round handicaps", async ({ request }) => {
  const f = await setup(request, { indexes: [null], method: "GHIN_PLUS_DB_SCORE_HISTORY", roundCount: 3 });
  await seedHistory(f);
  const [firstId, secondId, thirdId] = await f.start();
  const first = await assign(f, firstId);
  const second = await assign(f, secondId);
  const third = await assign(f, thirdId);
  await ok(await request.patch(`/api/scorecards/${first.cards[0].scorecardId}/participation`, {
    data: { participationStatus: "WITHDRAWN", withdrawalHoleNumber: 12 },
  }));
  await first.save([...Array(12).fill(4), ...Array(6).fill(null)]);
  await first.finalize();
  const before = await first.read();
  expect(before).toMatchObject({ participationStatus: "WITHDRAWN", grossScore: 48 });
  expect(await second.read()).toMatchObject({ courseHandicap: 11, playingHandicap: 11 });
  await second.save(filled(5));
  const started = await second.read();
  const fixes = await (await ok(await request.get(`${f.tripPath}/ghin-fixes`))).json();
  expect(fixes).toHaveLength(1);
  await ok(await request.put(`${f.tripPath}/ghin-fixes/${fixes[0].scoreHistoryEntryId}`, {
    data: { differential: 6, partialRoundSignature: fixes[0].partialRoundSignature },
  }));
  expect(await third.read()).toMatchObject({ courseHandicap: 8, playingHandicap: 8 });
  expect(await second.read()).toMatchObject({ courseHandicap: 11, playingHandicap: 11, grossScore: started.grossScore, netScore: started.netScore });
  expect(await first.read()).toEqual(before);
});

test("delete a planning event without deleting another event's score history for the same golfer", async ({ request }) => {
  const f = await setup(request, { indexes: [null], method: "GHIN_HISTORY" });
  const original = historyInput(f, 84, "2027-08-05", "Disposable History", 1);
  await ok(await request.post(f.historyPath, { data: original }));
  const token = randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();
  const otherId = await (await ok(await request.post("/api/trips", { data: {
    name: `Playwright Retained History ${token}`, tripYear: 2027, tripCode: `KEEP_${token}`,
    entryFee: 0, tripStartDate: "2027-09-01", tripEndDate: "2027-09-02",
    plannedRoundCount: 1, handicapsEnabled: true, handicapMethod: "GHIN_HISTORY", playerIds: [f.players[0].id],
  } }))).json() as number;
  const otherPath = `/api/trips/${otherId}/manual-score-history`;
  await ok(await request.post(otherPath, { data: { ...original, grossScore: 88, courseName: "Retained History" } }));
  const retained = await (await ok(await request.get(otherPath))).json();
  expect(retained).toMatchObject([{ playerId: f.players[0].id, differential: 16 }]);
  await ok(await request.put(`${f.tripPath}/bill-inventory`, { data: {
    hundredsCount: 1, fiftiesCount: 2, twentiesCount: 3, tensCount: 4, fivesCount: 5, onesCount: 6,
  } }));
  await ok(await request.delete(f.tripPath));
  const list = await (await ok(await request.get("/api/trips?includeArchived=true"))).json() as { tripId: number }[];
  expect(list.some(t => t.tripId === f.tripId)).toBeFalsy();
  expect(list.some(t => t.tripId === otherId)).toBeTruthy();
  expect((await request.get(f.tripPath)).ok()).toBeFalsy();
  expect(await (await ok(await request.get(otherPath))).json()).toEqual(retained);
  expect(await (await ok(await request.get(`/api/players/${f.players[0].id}`))).json()).toMatchObject({
    playerId: f.players[0].id, displayName: f.players[0].name, active: true,
  });
});

test("cash distribution persists event bill inventory and verifies exact prize payments after reload", async ({ page, request }) => {
  const f = await setup(request, { indexes: [8, 10] });
  const prizePath = `${f.tripPath}/prizes`;
  const schedules = await (await ok(await request.get(prizePath))).json() as {
    gameKey: string; gameName: string; resultScope: string; payoutUnit: string;
  }[];
  const key = "ROUND_NUMBER_1_EVENT_INDIVIDUAL_LOW_NET";
  expect(schedules.map(s => s.gameKey)).toContain(key);
  await ok(await request.put(prizePath, { data: {
    schedules: schedules.map(s => ({
      gameKey: s.gameKey, gameName: s.gameName, resultScope: s.resultScope, payoutUnit: s.payoutUnit,
      payouts: s.gameKey === key ? [
        { finishingPlace: 1, amountPerPlayer: 35 },
        { finishingPlace: 2, amountPerPlayer: 15 },
      ] : [],
    })),
  } }));
  const [id] = await f.start();
  const r = await assign(f, id);
  await r.save(filled(4), filled(5));
  await r.finalize();
  const winnings = await (await ok(await request.get(`${prizePath}/winnings`))).json() as {
    totalAmount: number; playerTotals: { playerId: number; totalAmount: number }[];
  };
  expect(winnings.totalAmount).toBe(50);
  expect(winnings.playerTotals.find(p => p.playerId === f.players[0].id)).toMatchObject({ totalAmount: 35 });
  expect(winnings.playerTotals.find(p => p.playerId === f.players[1].id)).toMatchObject({ totalAmount: 15 });
  await page.goto(`/trips/${f.tripId}/money-distribution`);
  await expect(page.getByText(/Cash short — available cash is less/)).toBeVisible();
  const billsTable = page.getByRole("table").filter({ has: page.getByRole("columnheader", { name: "Cash Total" }) });
  const inputs = billsTable.getByRole("textbox");
  await expect(inputs).toHaveCount(6);
  const counts = ["0", "0", "1", "2", "2", "0"];
  for (const [index, count] of counts.entries()) await inputs.nth(index).fill(count);
  await expect(page.getByText("Good — every player payout can be made exactly with the available bills.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save Bill Counts", exact: true }).click();
  await expect(page.getByText("Bill counts saved for this event.", { exact: true })).toBeVisible();
  expect(await (await ok(await request.get(`${f.tripPath}/bill-inventory`))).json()).toMatchObject({
    hundredsCount: 0, fiftiesCount: 0, twentiesCount: 1, tensCount: 2, fivesCount: 2, onesCount: 0,
  });
  await page.reload();
  for (const [index, count] of counts.entries()) await expect(inputs.nth(index)).toHaveValue(count);
  const cashRow = billsTable.locator("tbody tr");
  await expect(cashRow.getByRole("cell").nth(6)).toHaveText("$50");
  await expect(cashRow.getByRole("cell").nth(7)).toHaveText("$50");
  await expect(cashRow.getByRole("cell").nth(8)).toHaveText("$0");
  for (const [index, player] of f.players.entries()) {
    const row = page.getByRole("row").filter({ has: page.getByRole("cell", { name: player.name, exact: true }) });
    const payout = index === 0 ? "$35" : "$15";
    await expect(row.getByRole("cell").nth(1)).toHaveText(payout);
    await expect(row.getByRole("cell").nth(8)).toHaveText(payout);
    await expect(row.getByRole("cell").nth(9)).toHaveText("Good");
  }
});

test("concurrent prize setup reads create each round and tournament prize schedule exactly once", async ({ request }) => {
  const f = await setup(request, { indexes: [10], roundCount: 2 });
  const planned = await (await ok(await request.get(`${f.tripPath}/planned-rounds`))).json() as { plannedRoundId: number }[];
  expect(planned).toHaveLength(2);
  await ok(await request.put(`${f.tripPath}/tournament`, { data: {
    enabled: true, name: "E2E Concurrent Tournament", standingsLabel: "E2E Tournament Standings",
    lowNetEnabled: true, lowGrossEnabled: true, lowNetName: "E2E Low Net", lowGrossName: "E2E Low Gross",
    includedPlannedRoundIds: planned.map(round => round.plannedRoundId),
  } }));

  const prizePath = `${f.tripPath}/prizes`;
  type Schedule = { scheduleId: number; gameKey: string };
  const expectedKeys = [
    "TOURNAMENT_LOW_NET", "TOURNAMENT_LOW_GROSS",
    "ROUND_NUMBER_1_EVENT_INDIVIDUAL_LOW_NET", "ROUND_NUMBER_2_EVENT_INDIVIDUAL_LOW_NET",
  ].sort();
  const signature = (schedules: Schedule[]) => schedules.map(s => [s.gameKey, s.scheduleId])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));

  // The trip has never loaded its prize page. Start overlapping first reads
  // before waiting for any one response to complete.
  const results = await Promise.all(Array.from({ length: 8 }, () => request.get(prizePath)));
  let first: Schedule[] | undefined;
  for (const response of results) {
    const schedules = await (await ok(response)).json() as Schedule[];
    expect(schedules.map(s => s.gameKey).sort()).toEqual(expectedKeys);
    expect(new Set(schedules.map(s => s.scheduleId)).size).toBe(expectedKeys.length);
    expect(schedules.every(s => s.scheduleId > 0)).toBeTruthy();
    if (!first) first = schedules;
    expect(signature(schedules)).toEqual(signature(first));
  }
  const persisted = await (await ok(await request.get(prizePath))).json() as Schedule[];
  expect(signature(persisted)).toEqual(signature(first!));
});

test("GHIN paste imports both views and replaces only the chosen golfer before scoring", async ({ page, request }) => {
  const f = await setup(request, { indexes: [null, null], method: "GHIN_HISTORY" });
  const firstId = f.players[0].id, secondId = f.players[1].id;
  const firstRows = () => f.readHistory().then(rows => rows.filter(row => row.playerId === firstId));
  const secondRows = () => f.readHistory().then(rows => rows.filter(row => row.playerId === secondId));
  await page.goto(`/trips/${f.tripId}/manual-score-history`);
  const panel = page.getByRole("region", { name: "Paste GHIN Scores" });
  const select = panel.getByLabel("Golfer");
  const input = panel.getByLabel("GHIN Revision Scores");
  const table = panel.getByRole("table", { name: "GHIN score preview" });
  await expect(select.getByRole("option", { name: f.players[0].name })).toBeAttached();
  await select.selectOption(String(firstId));
  await input.fill(detailedGhinPaste);
  await panel.getByRole("button", { name: "Preview Scores" }).click();
  await expect(table.getByRole("row")).toHaveCount(21);
  await expect(table.getByRole("row").filter({ hasText: "Willow Hill Golf Course" })).toContainText("12.8");
  expect(await firstRows()).toHaveLength(0);  // preview has no writes
  await panel.getByRole("button", { name: "Commit GHIN Scores" }).click();
  await expect(panel.getByRole("status")).toHaveText(`20 GHIN scores committed for ${f.players[0].name}.`);
  const initial = await firstRows();
  expect(initial).toHaveLength(20);
  expect(initial[0]).toMatchObject({ scoreDate: "2026-11-10", grossScore: 87, scoreType: "H", postingOrder: 1 });
  expect(initial[9]).toMatchObject({ scoreDate: "2026-10-19", grossScore: 40, scoreType: "N", holesPlayed: 9, differential: 12.8 });

  await select.selectOption(String(secondId));
  await input.fill(lookupGhinPaste);
  await panel.getByRole("button", { name: "Preview Scores" }).click();
  await expect(table.getByRole("row")).toHaveCount(21);
  await panel.getByRole("button", { name: "Commit GHIN Scores" }).click();
  await expect(panel.getByRole("status")).toHaveText(`20 GHIN scores committed for ${f.players[1].name}.`);
  const peer = await secondRows();
  expect(peer).toHaveLength(20);
  expect(peer[19]).toMatchObject({ scoreDate: "2026-07-01", differential: 18.1, courseName: "Unknown Course", postingOrder: 20 });
  expect(await firstRows()).toEqual(initial);

  // A second paste for the first golfer requires explicit confirmation.
  await select.selectOption(String(firstId));
  await input.fill(lookupGhinPaste);
  await panel.getByRole("button", { name: "Preview Scores" }).click();
  await panel.getByRole("button", { name: "Commit GHIN Scores" }).click();
  const dialog = page.getByRole("dialog", { name: "Replace GHIN Score History" });
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await firstRows()).toEqual(initial);
  await panel.getByRole("button", { name: "Commit GHIN Scores" }).click();
  await dialog.getByRole("button", { name: "Replace History" }).click();
  await expect(panel.getByRole("status")).toHaveText(`20 GHIN scores committed for ${f.players[0].name}.`);
  const replaced = await firstRows();
  expect(replaced).toHaveLength(20);
  expect(replaced[0]).toMatchObject({ scoreDate: "2026-11-01", grossScore: 91, differential: 24.2, postingOrder: 1 });
  expect(replaced.every(row => !initial.some(old => old.scoreHistoryEntryId === row.scoreHistoryEntryId))).toBe(true);
  expect(await secondRows()).toEqual(peer);
  await page.reload();
  await expect(panel.getByText("20 committed scores")).toHaveCount(0); // choose golfer after reload
  await select.selectOption(String(firstId));
  await expect(panel.getByText("20 committed scores", { exact: true })).toBeVisible();

  const [roundId] = await f.start();
  const r = await assign(f, roundId);
  await r.save(filled(5), filled(5));
  const rejected = await request.put(`${f.historyPath}/ghin-paste/${firstId}`, { data: {
    expectedEntryIds: replaced.map(row => row.scoreHistoryEntryId),
    entries: [{ ...historyInput(f, 91, "2026-11-01", "", 1), scoreType: "A", differential: 24.2 }],
  } });
  expect(rejected.ok()).toBeFalsy();
  expect(await firstRows()).toEqual(replaced);
  expect(await secondRows()).toEqual(peer);
});

for (const womenDefaultTee of ["shared", "separate"] as const) {
  test(`mixed gender snapshots: ${womenDefaultTee} default tee freezes rating, hole par and stroke allocation`, async ({ request, page }) => {
    const f = await setup(request, { indexes: [10, 10], genders: ["M", "F"], womenDefaultTee });
    const [id] = await f.start();
    const r = await assign(f, id);
    const sameTee = womenDefaultTee === "shared";
    expect(r.cards[0].roundTeeId === r.cards[1].roundTeeId).toBe(sameTee);
    const options = async () => {
      const data = await (await ok(await request.get(`${r.path}/team-assignment`))).json();
      return data.teeOptions as Array<{ sourceCourseTeeId: number; roundTeeId: number; womenCourseRating: number;
        womenSlope: number; womenParTotal: number; eligibleForWomen: boolean }>;
    };
    const originalOptions = await options();
    expect(originalOptions.filter(t => t.sourceCourseTeeId === f.womenTeeId)).toHaveLength(1);
    expect(originalOptions.find(t => t.sourceCourseTeeId === f.womenTeeId)).toMatchObject({
      roundTeeId: r.cards[1].roundTeeId, womenCourseRating: 76, womenSlope: 113, womenParTotal: 73, eligibleForWomen: true,
    });
    const scores = [9, ...Array(16).fill(5), 9];
    await r.save(scores, scores);
    const man = await r.read(0);
    const woman = await r.read(1);
    expect(man).toMatchObject({ courseHandicap: 10, playingHandicap: 10, grossScore: 98, adjustedGrossScore: 93, netScore: 88 });
    expect(woman).toMatchObject({ courseHandicap: 13, playingHandicap: 13, grossScore: 98, adjustedGrossScore: 94, netScore: 85 });
    expect(man.holes[0]).toMatchObject({ par: 4, handicap: 1, netStrokes: 8, adjustedStrokes: 7 });
    expect(man.holes[17]).toMatchObject({ par: 4, handicap: 18, netStrokes: 9, adjustedStrokes: 6 });
    expect(woman.holes[0]).toMatchObject({ par: 4, handicap: 18, netStrokes: 9, adjustedStrokes: 6 });
    expect(woman.holes[17]).toMatchObject({ par: 5, handicap: 1, netStrokes: 8, adjustedStrokes: 8 });
    await page.goto(`/rounds/${id}/scoring`);
    await expect(page.getByText("Match each golfer’s tee to the Par and Stroke Index rows.", { exact: false })).toBeVisible();
    const manLabel = sameTee ? "E2E White · Men" : "E2E White";
    const womanLabel = sameTee ? "E2E White · Women" : "E2E Red";
    for (const [label, par, strokeIndex] of [[manLabel, "4", "18"], [womanLabel, "5", "1"]]) {
      const parRow = page.getByRole("rowheader", { name: label + " — Par", exact: true }).locator("..");
      const indexRow = page.getByRole("rowheader", { name: label + " — Stroke Index", exact: true }).locator("..");
      await expect(parRow.locator("th").nth(24)).toHaveText(par);
      await expect(indexRow.locator("th").nth(24)).toHaveText(strokeIndex);
    }
    const manLast = page.getByRole("textbox", { name: `${f.players[0].name}, hole 18` }).locator("..");
    const womanLast = page.getByRole("textbox", { name: `${f.players[1].name}, hole 18` }).locator("..");
    await expect(manLast).toHaveAttribute("data-par", "4");
    await expect(manLast).toHaveAttribute("data-hcp", "18");
    await expect(womanLast).toHaveAttribute("data-par", "5");
    await expect(womanLast).toHaveAttribute("data-hcp", "1");
    await expect(womanLast.locator(".gem-player-hole-profile")).toHaveCount(0);
    await r.finalize();
    await page.goto(`/rounds/${id}/results`);
    await expect(page.getByText("Varies by golfer", { exact: true })).toBeVisible();
    const prior = await f.priorScores();
    const history = async () => (await prior()).find(row => row.playerId === f.players[1].id);
    const original = await history();
    expect(original).toMatchObject({ courseRating: 76, slope: 113, differential: 18 });

    await ok(await request.put(`/api/admin/courses/tees/${f.womenTeeId}`, { data: {
      teeName: sameTee ? "E2E White" : "E2E Red", effectiveDate: null, retiredDate: null,
      courseRating: 71, slope: 120, parTotal: 72, womenCourseRating: 80, womenSlope: 130,
      womenParTotal: 73, yardageTotal: 6200, active: true,
    } }));
    await ok(await request.put(`/api/admin/courses/tees/${f.womenTeeId}/holes`, { data:
      Array.from({ length: 18 }, (_, i) => ({
        holeNumber: i + 1, par: 4, handicap: 18 - i, yardage: i < 10 ? 345 : 344,
        womenPar: i === 0 ? 5 : 4, womenHandicap: i + 1,
      })),
    }));
    expect(await options()).toEqual(originalOptions);
    expect(await r.read(1)).toEqual(woman);
    await r.correct({ refreshHandicaps: true, playerCorrections: [{
      playerId: f.players[1].id, holes: [9, ...Array(16).fill(5), 7],
    }] });
    expect(await r.read(0)).toEqual(man);
    const corrected = await r.read(1);
    expect(corrected).toMatchObject({ courseHandicap: 13, playingHandicap: 13, grossScore: 96, adjustedGrossScore: 93, netScore: 83 });
    expect(corrected.holes[17]).toMatchObject({ par: 5, handicap: 1, netStrokes: 6, adjustedStrokes: 7 });
    expect(await options()).toEqual(originalOptions);
    expect(await history()).toMatchObject({ sourceScoreHistoryEntryId: original!.sourceScoreHistoryEntryId,
      courseRating: 76, slope: 113, differential: 17 });
  });
}

test("mixed tee tournament uses total strokes for net and gross ties, prizes and published standings", async ({ request, page }) => {
  // 10 and 7 indexes both yield a playing handicap of 10 on these frozen
  // men's par-72 and women's par-73 tee ratings, respectively.
  const f = await setup(request, {
    indexes: [10, 7], genders: ["M", "F"], womenDefaultTee: "shared", roundCount: 2, entryFee: 150,
  });
  const planned = await (await ok(await request.get(`${f.tripPath}/planned-rounds`))).json() as { plannedRoundId: number }[];
  await ok(await request.put(`${f.tripPath}/tournament`, { data: {
    enabled: true, name: "Mixed Tee Tournament", standingsLabel: "Mixed Tee Standings",
    lowNetEnabled: true, lowGrossEnabled: true, lowNetName: "Mixed Low Net", lowGrossName: "Mixed Low Gross",
    includedPlannedRoundIds: planned.map(round => round.plannedRoundId),
  } }));
  const prizePath = `${f.tripPath}/prizes`;
  const schedules = await (await ok(await request.get(prizePath))).json() as PrizeSchedule[];
  const keys = ["TOURNAMENT_LOW_NET", "TOURNAMENT_LOW_GROSS"];
  expect(schedules.filter(s => keys.includes(s.gameKey))).toHaveLength(2);
  await ok(await request.put(prizePath, { data: {
    schedules: schedules.map(s => ({
      gameKey: s.gameKey, gameName: s.gameName, resultScope: s.resultScope, payoutUnit: s.payoutUnit,
      payouts: (s.gameKey === keys[0] ? [100, 40] : s.gameKey === keys[1] ? [80, 20] : [])
        .map((amountPerPlayer, i) => ({ finishingPlace: i + 1, amountPerPlayer })),
    })),
  } }));
  const [firstId, secondId] = await f.start();
  const first = await assign(f, firstId);
  await first.save(filled(4), filled(4));
  for (const i of [0, 1]) {
    expect(await first.read(i)).toMatchObject({ courseHandicap: 10, playingHandicap: 10, grossScore: 72, netScore: 62 });
  }
  await first.finalize();
  const standings = async (competition: "LOW_NET" | "LOW_GROSS") =>
    await (await ok(await request.get(`${f.tripPath}/tournament-standings?competition=${competition}`))).json() as TournamentStandings;
  const interim = await standings("LOW_NET");
  expect(interim).toMatchObject({ completedRounds: 1, requiredRounds: 2, leaderboardFinal: false,
    leaderboardParTotal: null, leaderboardParVaries: true });
  for (const [i, player] of f.players.entries()) {
    expect(interim.rows.find(row => row.playerId === player.id)).toMatchObject({
      position: 1, totalScore: 62, totalToPar: -10 - i, money: null,
      rounds: [{ roundNumber: 1, score: 62, toPar: -10 - i }],
    });
  }
  const second = await assign(f, secondId);
  await second.save(filled(4), filled(4));
  await second.finalize();

  const check = async (corrected: boolean) => {
    for (const competition of ["LOW_NET", "LOW_GROSS"] as const) {
      const net = competition === "LOW_NET";
      const score = net ? 124 : 144;
      const relative = net ? -20 : 0;
      const result = await standings(competition);
      expect(result).toMatchObject({ leaderboardFinal: true, leaderboardParTotal: null, leaderboardParVaries: true });
      for (const [i, player] of f.players.entries()) {
        const extra = corrected && i === 1 ? 2 : 0;
        expect(result.rows.find(row => row.playerId === player.id)).toMatchObject({
          playerId: player.id, position: corrected ? i + 1 : 1,
          totalScore: score + extra, totalToPar: relative - i * 2 + extra,
          money: corrected ? (net ? [100, 40] : [80, 20])[i] : net ? 70 : 50,
          rounds: [
            { roundNumber: 1, score: net ? 62 : 72, toPar: (net ? -10 : 0) - i },
            { roundNumber: 2, score: (net ? 62 : 72) + extra, toPar: (net ? -10 : 0) - i + extra },
          ],
        });
      }
      if (corrected) expect(result.rows[0].playerId).toBe(f.players[0].id);
    }
    const winnings = await (await ok(await request.get(`${prizePath}/winnings`))).json() as PrizeRecalculationResponse;
    expect(winnings.winnings.filter(w => keys.includes(w.gameKey))).toHaveLength(4);
    for (const [i, player] of f.players.entries()) {
      for (const [j, gameKey] of keys.entries()) {
        expect(winnings.winnings.find(w => w.playerId === player.id && w.gameKey === gameKey)).toMatchObject({
          sourceRank: corrected ? i + 1 : 1,
          amount: corrected ? [[100, 40], [80, 20]][j][i] : [70, 50][j],
        });
      }
    }
  };
  await check(false);
  await page.goto(`/trips/${f.tripId}/tournament-standings?competition=LOW_NET`);
  await expect(page.getByText("Varies by golfer", { exact: false }).first()).toBeVisible();
  const table = page.locator(".tournament-standings-print-table");
  for (const [i, player] of f.players.entries()) {
    const cells = table.locator("tbody tr").filter({ hasText: player.name }).locator("td");
    await expect(cells.nth(0)).toHaveText("T1");
    await expect(cells.nth(6)).toHaveText("124");
    await expect(cells.nth(7)).toHaveText(String(-20 - i * 2));
  }

  // Both players now have the same total To Par, but the lower strokes win.
  const corrected = filled(4);
  corrected[0] = 6;
  await second.correct({ playerCorrections: [{ playerId: f.players[1].id, holes: corrected }] });
  await check(true);

  const settings = await (await ok(await request.post(`${f.tripPath}/participant-portal/publish`))).json();
  const event = await (await ok(await request.get("/api/participant/event", {
    headers: { "X-Event-Access-Token": settings.accessToken },
  }))).json() as PublishedEvent;
  expect(event.content?.standings).toHaveLength(2);
  for (const standing of event.content!.standings) {
    expect(standing.rows.map(row => row.name)).toEqual(f.players.map(player => player.name));
    expect(standing.rows.map(row => row.position)).toEqual([1, 2]);
    expect(standing.rows[0].toPar).toBe(standing.rows[1].toPar);
    expect(standing.rows[1].total).toBe(standing.rows[0].total! + 2);
  }
});

test("competition-specific allowances drive team, individual and tournament scores and prizes", async ({ request, page }) => {
  const f = await setup(request, { indexes: [14.5, 0, 0, 0], roundCount: 2,
    entryFee: 80, separateAllowances: true });
  const planned = await (await ok(await request.get(`${f.tripPath}/planned-rounds`))).json() as { plannedRoundId: number }[];
  const tournament = {
    enabled: true, name: "Allowance Cup", standingsLabel: "Allowance Standings",
    lowNetEnabled: true, lowGrossEnabled: false, lowNetName: "Cup Low Net",
    lowNetHandicapPercent: 80, includedPlannedRoundIds: planned.map(r => r.plannedRoundId),
  };
  const saved = await (await ok(await request.put(`${f.tripPath}/tournament`, { data: tournament }))).json();
  expect(saved).toMatchObject({ lowNetHandicapPercent: 80, allowanceReadOnly: false });
  const prizePath = `${f.tripPath}/prizes`;
  const schedules = await (await ok(await request.get(prizePath))).json() as PrizeSchedule[];
  await ok(await request.put(prizePath, { data: { schedules: schedules.map(s => ({
    gameKey: s.gameKey, gameName: s.gameName, resultScope: s.resultScope, payoutUnit: s.payoutUnit,
    payouts: [{ finishingPlace: 1, amountPerPlayer: s.gameKey.includes("TEAM_TWO_MAN") ? 40 :
      s.gameKey === "TOURNAMENT_LOW_NET" ? 100 : 30 }],
  })) } }));
  const [firstId, secondId] = await f.start();
  const rejected = await request.put(`${f.tripPath}/tournament`, { data: { ...tournament, lowNetHandicapPercent: 85 } });
  expect(rejected.ok()).toBeFalsy();
  const locked = await (await ok(await request.get(`${f.tripPath}/tournament`))).json();
  expect(locked).toMatchObject({ lowNetHandicapPercent: 80, allowanceReadOnly: true });

  const firstScores = [...Array<number>(14).fill(5), ...Array<number>(4).fill(4)];
  const first = await assign(f, firstId, true);
  const second = await assign(f, secondId, true);
  for (const r of [first, second]) {
    await r.save(firstScores, filled(5), filled(4), filled(5));
    expect(await r.read()).toMatchObject({ courseHandicap: 15, playingHandicap: 13, grossScore: 86, netScore: 73 });
    await r.finalize();
  }

  const checkRound = async (r: Round, corrected: boolean) => {
    const result = await (await ok(await request.get(`/api/round-events/round/${r.roundId}/results`))).json() as RoundEventsResultResponse;
    const team = result.events.find(e => e.eventType === "TEAM_TWO_MAN_LOW_NET")!;
    const side = result.events.find(e => e.eventType === "INDIVIDUAL_LOW_NET")!;
    expect(team.handicapPercent).toBe(90);
    expect(side.handicapPercent).toBe(100);
    expect(team.teamResults.find(t => t.teamName === "Team A")).toMatchObject({
      placement: corrected ? 1 : 2, totalNet: corrected ? 68 : 73,
    });
    expect(team.teamResults.find(t => t.teamName === "Team B")).toMatchObject({
      placement: corrected ? 2 : 1, totalNet: 72,
    });
    expect(side.individualResults.find(p => p.playerId === f.players[0].id)).toMatchObject({
      rank: 1, grossTotal: corrected ? 81 : 86, playingHandicap: 15, netTotal: corrected ? 66 : 71,
    });
  };

  const check = async (corrected: boolean) => {
    await checkRound(first, false);
    await checkRound(second, corrected);
    const standings = await (await ok(await request.get(`${f.tripPath}/tournament-standings?competition=LOW_NET`))).json() as TournamentStandings;
    expect(standings).toMatchObject({ handicapPercent: 80, leaderboardFinal: true });
    expect(standings.rows.find(p => p.playerId === f.players[0].id)).toMatchObject({
      position: corrected ? 1 : 2, totalScore: corrected ? 143 : 148,
      rounds: [{ roundNumber: 1, score: 74 }, { roundNumber: 2, score: corrected ? 69 : 74 }],
    });
    expect(standings.rows.find(p => p.playerId === f.players[2].id)).toMatchObject({ position: corrected ? 2 : 1, totalScore: 144 });
    const prizes = await (await ok(await request.get(`${prizePath}/winnings`))).json() as PrizeRecalculationResponse;
    expect(prizes.winnings.filter(w => w.gameKey === "TOURNAMENT_LOW_NET"))
      .toMatchObject([{ playerId: f.players[corrected ? 0 : 2].id, amount: 100 }]);
    for (const i of [1, 2]) {
      expect(prizes.winnings.filter(w => w.gameKey === `ROUND_NUMBER_${i}_EVENT_INDIVIDUAL_LOW_NET`))
        .toMatchObject([{ playerId: f.players[0].id, amount: 30 }]);
      const recipients = prizes.winnings.filter(w => w.gameKey === `ROUND_NUMBER_${i}_EVENT_TEAM_TWO_MAN_LOW_NET`);
      expect(recipients.map(w => w.playerId!).sort((a, b) => a - b))
        .toEqual(f.players.slice(corrected && i === 2 ? 0 : 2, corrected && i === 2 ? 2 : 4).map(p => p.id).sort((a, b) => a - b));
      expect(recipients.every(w => w.amount === 40)).toBeTruthy();
    }
  };
  await check(false);
  await showNetResult(page, f, second, 86, 71);
  const amended = [...firstScores];
  amended[13] = 1;
  amended[14] = 3;
  await second.correct({ playerCorrections: [{ playerId: f.players[0].id, holes: amended }] });
  expect(await second.read()).toMatchObject({ grossScore: 81, playingHandicap: 13, netScore: 68 });
  await check(true);
  const settings = await (await ok(await request.post(`${f.tripPath}/participant-portal/publish`))).json();
  const published = await (await ok(await request.get("/api/participant/event", {
    headers: { "X-Event-Access-Token": settings.accessToken },
  }))).json() as PublishedEvent;
  expect(published.content?.standings[0].rows[0]).toMatchObject({ name: f.players[0].name, position: 1, total: 143 });
});
