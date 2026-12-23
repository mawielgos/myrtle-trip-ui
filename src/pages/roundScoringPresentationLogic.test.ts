import { describe, expect, it } from "vitest";
import type { RoundGroupResponse } from "../types/round";
import type { ScoreRow } from "./roundScoringLogic";
import { buildPlayerScoringScopes, buildScrambleScoringScopes, resolveScoringLayout } from "./roundScoringPresentationLogic";

const golfer = (playerId: number, teamNumber: number): ScoreRow => ({
  playerId, scorecardId: playerId + 100, playerName: `Player ${playerId}`,
  teamNumber, holes: Array(18).fill(""), holeMeta: [],
});
const group = (groupNumber: number, playerIds: number[]): RoundGroupResponse => ({
  groupId: groupNumber + 200, groupNumber,
  players: playerIds.map((playerId, index) => ({ playerId, playerName: `Player ${playerId}`, seatOrder: index + 1 })).reverse(),
});

describe("Scoring presentation", () => {
  it("defaults to grid on desktop and landscape tablet, and cards on portrait tablet or phone", () => {
    expect(resolveScoringLayout(false, true, false)).toBe("grid");
    expect(resolveScoringLayout(true, true, false)).toBe("grid");
    expect(resolveScoringLayout(true, true, true)).toBe("scorecards");
    expect(resolveScoringLayout(true, false, true)).toBe("scorecards");
    expect(resolveScoringLayout(true, false, false)).toBe("scorecards");
  });

  it("honors a tablet layout switch but preserves desktop and phone defaults", () => {
    expect(resolveScoringLayout(true, true, true, "grid")).toBe("grid");
    expect(resolveScoringLayout(true, true, false, "scorecards")).toBe("scorecards");
    expect(resolveScoringLayout(false, true, false, "scorecards")).toBe("grid");
    expect(resolveScoringLayout(true, false, true, "grid")).toBe("scorecards");
  });

  it("filters by actual tee-sheet group and seat order, not two-man competition teams", () => {
    const rows = [golfer(1, 1), golfer(2, 1), golfer(3, 2), golfer(4, 2), golfer(5, 3), golfer(6, 3), golfer(7, 4), golfer(8, 4)];
    const scopes = buildPlayerScoringScopes(rows, [group(2, [6, 5, 8, 7]), group(1, [2, 1, 4, 3])]);
    expect(scopes.map(scope => scope.label)).toEqual(["All golfers (8)", "Group 1 (4)", "Group 2 (4)"]);
    expect(scopes[0].rows).toBe(rows);
    expect(scopes[1].rows.map(row => row.playerId)).toEqual([2, 1, 4, 3]);
    expect(scopes[2].rows.map(row => row.playerId)).toEqual([6, 5, 8, 7]);
    expect(scopes[1].rows[0]).toBe(rows[1]);
  });

  it("keeps unassigned golfers available and omits empty groups and unavailable players", () => {
    const rows = [golfer(1, 1), golfer(2, 1), golfer(3, 2)];
    const scopes = buildPlayerScoringScopes(rows, [group(1, [1, 2, 9]), group(2, [10])]);
    expect(scopes.map(scope => scope.label)).toEqual(["All golfers (3)", "Group 1 (2)", "Unassigned (1)"]);
    expect(scopes[2].rows).toEqual([rows[2]]);
    expect(buildPlayerScoringScopes(rows, [])).toEqual([{ key: "all", label: "All golfers (3)", rows }]);
  });

  it("keeps shared scramble scorecards scoped to their actual teams", () => {
    const rows = [
      { roundTeamId: 10, teamName: "Team 1", totalScore: "", holes: Array(18).fill("") },
      { roundTeamId: 20, teamName: "Team 2", totalScore: "72", holes: Array(18).fill("4") },
    ];
    const scopes = buildScrambleScoringScopes(rows);
    expect(scopes.map(scope => scope.key)).toEqual(["all", "team-10", "team-20"]);
    expect(scopes[0].rows).toBe(rows);
    expect(scopes[2].rows).toEqual([rows[1]]);
  });
});
