import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ScoreGrid from "./ScoreGrid";
import { buildScoreGridData, type TeamValidationGroup } from "./scoreGridBuilders";

describe("Middle Man withdrawal score grid", () => {
  it("shows server-calculated net par and counted players without adding individual scores", () => {
    const group: TeamValidationGroup = {
      teamId: 1, teamName: "Team 1", placement: 1, totalNet: 17,
      holeResults: [
        { holeNumber: 11, grossScore: 9, netScore: 9, points: 0 },
        { holeNumber: 12, grossScore: 8, netScore: 8, points: 0,
          middleManNetPars: { "3": 4 }, countedPlayerIds: [2, 3] },
      ],
      players: [3, 4, 5, 6].map((score, index) => {
        const playerId = index + 1;
        const wd = playerId === 3;
        const summary = { playerId, scorecardId: 100 + playerId, playerName: `Player ${playerId}`,
          grossScore: wd ? 55 : score * 18, netScore: wd ? 55 : score * 18,
          participationStatus: wd ? "WITHDRAWN" : "ACTIVE", withdrawalHoleNumber: wd ? 11 : null };
        return { summary, detail: { ...summary, holes: [
          { holeNumber: 11, strokes: score, netStrokes: score },
          { holeNumber: 12, strokes: wd ? null : score, netStrokes: wd ? null : score },
        ] } };
      }),
    };
    const grid = buildScoreGridData({ format: "MIDDLE_MAN", holes: [11, 12],
      holeMeta: [{ holeNumber: 11, par: 4 }, { holeNumber: 12, par: 4 }] }, [group], []);
    const wd = grid.sections[0].players[2];
    expect(wd.grossValues).toEqual([5, null]);
    expect(wd.netValues).toEqual([5, null]);
    expect(wd.netParValues).toEqual([null, 4]);
    expect(wd.netCellVariants).toEqual(["counted", "counted"]);
    expect(wd.grossTotal).toBe("55 (11h)");
    expect(wd.netTotal).toBeNull();
    expect(grid.sections[0].players[1].netCellVariants).toEqual(["counted", "counted"]);
    expect(grid.sections[0].aggregate.values).toEqual([9, 8]);
    render(<ScoreGrid data={grid} />);
    expect(screen.getByText("4*", { exact: true })).toHaveAttribute("title", "Net par — team scoring only");
    expect(screen.getByText(/Net par for team scoring only/)).toBeInTheDocument();
    expect(screen.getByText("WD", { exact: true })).toBeInTheDocument();
  });
});
