import { expect, test, type APIRequestContext, type APIResponse, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { RoundScorecardSummary, ScorecardDetail } from "../src/types/round";
import type { RoundEventsResultResponse } from "../src/types/roundEvent";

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
} = {}) {
  const token = randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();
  const indexes = options.indexes ?? [10];
  const method = options.method ?? "FROZEN_GHIN_INDEX";
  const players: { id: number; name: string }[] = [];
  for (const [i] of indexes.entries()) {
    const name = `Playwright Hcp${token}${i + 1}`;
    const p = await (await ok(await request.post("/api/players", { data: {
      firstName: "Playwright", lastName: `Hcp${token}${i + 1}`, displayName: name,
      active: true, gender: "M",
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
  async function createTee(teeName: string, courseRating: number) {
    const tee = await (await ok(await request.post(`/api/admin/courses/${courseId}/tees`, { data: {
      teeName, effectiveDate: null, retiredDate: null, courseRating, slope: 113,
      parTotal: 72, yardageTotal: 6200, active: true,
    } }))).json();
    const teeId = tee.teeId as number;
    await ok(await request.put(`/api/admin/courses/tees/${teeId}/holes`, { data:
      Array.from({ length: 18 }, (_, i) => ({
        holeNumber: i + 1, par: 4, handicap: i + 1, yardage: i < 10 ? 345 : 344,
        womenPar: null, womenHandicap: null,
      })),
    }));
    return teeId;
  }
  const teeId = await createTee("E2E White", 72);
  const alternateTeeId = options.alternateTee ? await createTee("E2E Blue", 74) : undefined;
  const playerIds = players.map(p => p.id);
  const frozenHandicapIndexesByPlayerId = Object.fromEntries(players.flatMap((p, i) =>
    indexes[i] == null || method !== "FROZEN_GHIN_INDEX" ? [] : [[p.id, indexes[i]]]));
  const roundCount = options.roundCount ?? 1;
  const tripData = {
    name: `Playwright Handicap ${token}`, tripYear: 2027, tripCode: `HCP_${token}`,
    entryFee: 0, tripStartDate: "2027-09-01", tripEndDate: `2027-09-0${roundCount + 1}`,
    plannedRoundCount: roundCount, handicapsEnabled: true, handicapMethod: method, playerIds,
    frozenHandicapIndexesByPlayerId,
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
      roundNumber: i + 1, roundDate: `2027-09-0${i + 2}`, courseId, defaultTeeId: teeId,
      format: "STROKE_PLAY", includeInFourDayStandings: false,
      events: [{ eventType: "INDIVIDUAL_LOW_NET", eventName: "Low Net", eventOrder: 1, handicapPercent: 100 }],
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
  return { request, tripId, tripPath, players, teeId, alternateTeeId, historyPath, readHistory, readiness, start, priorScores };
}
type Fixture = Awaited<ReturnType<typeof setup>>;

async function assign(f: Fixture, roundId: number) {
  const path = `/api/rounds/${roundId}`;
  const rawCards = await (await ok(await f.request.get(`${path}/scorecards`))).json() as RoundScorecardSummary[];
  expect(rawCards).toHaveLength(f.players.length);
  const cards = f.players.map(p => {
    const card = rawCards.find(c => c.playerId === p.id);
    expect(card).toBeDefined();
    expect(card!.scorecardId).toBeGreaterThan(0);
    return card!;
  });
  await ok(await f.request.put(`${path}/groups`, { data: {
    assignments: cards.map((c, i) => ({
      playerId: c.playerId, scorecardId: c.scorecardId, roundTeeId: c.roundTeeId,
      groupNumber: 1, seatOrder: i + 1,
    })),
    groupTeeTimes: [{ groupNumber: 1, teeTime: "08:00:00", startingHole: 1 }],
  } }));
  const read = async (i = 0) => await (await ok(await f.request.get(`/api/scorecards/${cards[i].scorecardId}`))).json() as ScorecardDetail;
  const save = async (...scores: number[][]) => {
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
  await expect(row.locator("td").nth(4)).toHaveText(String(net));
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

test("finalized mid-round withdrawal removes history; restored complete score reinserts exactly one entry", async ({ page, request }) => {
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
