import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getRoundReadiness,
  getRoundScorecards,
  getRoundStatus,
  getScorecardDetail,
} from "../api/roundApi";
import { getRoundSetupStatus } from "../api/roundSetupApi";
import type {
  RoundReadinessResponse,
  RoundScorecardSummary,
  RoundSetupStatusResponse,
  RoundStatus,
  ScorecardDetail,
} from "../types/round";
import { useRoundScoringPageData } from "./useRoundScoringPageData";

vi.mock("../api/roundApi", () => ({
  getRoundStatus: vi.fn(),
  getRoundReadiness: vi.fn(),
  getRoundScorecards: vi.fn(),
  getScorecardDetail: vi.fn(),
  getRoundScrambleScores: vi.fn(),
}));
vi.mock("../api/roundSetupApi", () => ({
  getRoundSetupStatus: vi.fn(),
}));
vi.mock("../api/tripApi", () => ({
  getTripRounds: vi.fn(),
}));

const status: RoundStatus = {
  roundId: 28,
  roundNumber: 1,
  courseName: "E2E Course",
  teeName: "White",
  roundDate: "2027-09-02",
  format: "STROKE_PLAY",
  finalized: false,
};
const readiness: RoundReadinessResponse = {
  roundId: 28, groupsReady: true, teamsReady: true, teesReady: true,
  scorecardsReady: true, readyForScoring: true, readyForFinalization: false,
  ready: true, hasScrambleEvent: false, blockingIssues: [], warnings: [],
};
const setup: RoundSetupStatusResponse = {
  roundId: 28, round: status, readiness,
  groups: { roundId: 28, groups: [{ groupId: 100, groupNumber: 1, players: [{ playerId: 46, playerName: "Test Player", seatOrder: 1 }] }] },
  teamAssignment: { roundId: 28, defaultRoundTeeId: 1, teeOptions: [], teams: [], unassignedPlayers: [] },
};
const card: RoundScorecardSummary = {
  playerId: 46, playerName: "Test Player", scorecardId: 30, participationStatus: "ACTIVE",
};
const detail = (firstHole: number | null = null): ScorecardDetail => ({
  ...card,
  holes: Array.from({ length: 18 }, (_, index) => ({
    holeNumber: index + 1, par: 4, handicap: index + 1,
    strokes: index === 0 ? firstHole : null,
  })),
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getRoundStatus).mockResolvedValue(status);
  vi.mocked(getRoundReadiness).mockResolvedValue(readiness);
  vi.mocked(getRoundSetupStatus).mockResolvedValue(setup);
  vi.mocked(getRoundScorecards).mockResolvedValue([card]);
  vi.mocked(getScorecardDetail).mockResolvedValue(detail());
});
afterEach(cleanup);

describe("Round Scoring page load ordering", () => {
  it("does not erase an entered score when an obsolete StrictMode load resolves", async () => {
    const obsolete = deferred<RoundStatus>();
    vi.mocked(getRoundStatus).mockReturnValueOnce(obsolete.promise);
    const { result } = renderHook(() => useRoundScoringPageData(28), {
      reactStrictMode: true,
    });
    expect(getRoundStatus).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.rows[0].holes[0]).toBe("");
    expect(result.current.groups).toEqual(setup.groups.groups);
    expect(result.current.focusRequestId).toBe(1);
    const initialSnapshot = result.current.initialRowsSnapshot;

    // The user enters hole 1 after the current request opens the editor.
    act(() => {
      result.current.setRows(rows => rows.map(row => ({
        ...row, holes: row.holes.map((value, index) => index === 0 ? "4" : value),
      })));
    });
    await act(async () => { obsolete.resolve(status); });

    expect(result.current.rows[0].holes[0]).toBe("4");
    expect(result.current.initialRowsSnapshot).toBe(initialSnapshot);
    expect(result.current.focusRequestId).toBe(1);
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();

    // A deliberate refresh after saving should still hydrate stored scores.
    vi.mocked(getScorecardDetail).mockResolvedValueOnce(detail(4));
    await act(async () => { await result.current.loadPage(28); });
    expect(result.current.rows[0].holes[0]).toBe("4");
    expect(result.current.initialRowsSnapshot).not.toBe(initialSnapshot);
    expect(result.current.focusRequestId).toBe(2);
  });

  it("does not clear loading or set an error when an obsolete request rejects", async () => {
    const obsolete = deferred<RoundStatus>();
    const current = deferred<RoundStatus>();
    vi.mocked(getRoundStatus)
      .mockReturnValueOnce(obsolete.promise)
      .mockReturnValueOnce(current.promise);
    const { result } = renderHook(() => useRoundScoringPageData(28), {
      reactStrictMode: true,
    });

    await act(async () => { obsolete.reject(new Error("Obsolete load failed")); });
    expect(result.current.loading).toBe(true);
    expect(result.current.error).toBeNull();
    expect(result.current.focusRequestId).toBe(0);

    await act(async () => { current.resolve(status); });
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.rows[0].holes[0]).toBe("");
    expect(result.current.focusRequestId).toBe(1);
  });

  it("ignores an earlier scorecard detail response after a newer explicit reload", async () => {
    const obsolete = deferred<ScorecardDetail>();
    vi.mocked(getScorecardDetail).mockReturnValueOnce(obsolete.promise);
    const { result } = renderHook(() => useRoundScoringPageData(28), {
      reactStrictMode: false,
    });
    await waitFor(() => expect(getScorecardDetail).toHaveBeenCalledTimes(1));
    expect(result.current.loading).toBe(true);

    vi.mocked(getScorecardDetail).mockResolvedValueOnce(detail(4));
    await act(async () => { await result.current.loadPage(28); });
    expect(result.current.loading).toBe(false);
    expect(result.current.rows[0].holes[0]).toBe("4");
    const snapshot = result.current.initialRowsSnapshot;

    // The older request was already reading individual scorecards when
    // superseded. Its stale detail must not hydrate the current editor.
    await act(async () => { obsolete.resolve(detail()); });
    expect(result.current.rows[0].holes[0]).toBe("4");
    expect(result.current.initialRowsSnapshot).toBe(snapshot);
    expect(result.current.focusRequestId).toBe(1);
  });
});
