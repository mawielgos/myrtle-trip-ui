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

describe("mixed tee hole profiles", () => {
  it("links each golfer to the frozen profile, including golfers sharing a tee name", () => {
    const holes = Array.from({ length: 18 }, (_, i) => i + 1);
    const players = ["M", "F", "M"].map((gender, i) => {
      const summary = { playerId: i + 1, scorecardId: i + 1, playerName: "Golfer " + (i + 1),
        teeName: "White", grossScore: 90, netScore: 80 };
      return { summary, gender, detail: { ...summary, holes: holes.map(holeNumber => ({
        holeNumber, par: gender === "F" && holeNumber === 18 ? 5 : 4,
        handicap: gender === "F" ? 19 - holeNumber : holeNumber, strokes: 5, netStrokes: 4,
      })) } };
    });
    const group: TeamValidationGroup = { teamId: 1, teamName: "Team 1", players, holeResults: [],
      placement: 1, totalNet: 144 };
    const context = { format: "MIDDLE_MAN", holes, holeMeta: players[0].detail.holes };
    const grid = buildScoreGridData(context, [group], []);
    expect(grid.metaRows.map(row => row.label)).toEqual(["White · Men — Par", "White · Men — Stroke Index", "White · Women — Par", "White · Women — Stroke Index"]);
    expect(grid.metaRows[0].total).toBe(72);
    expect(grid.metaRows[2].total).toBe(73);
    expect(grid.metaRows[3].values[0]).toBe(18);
    expect(grid.sections[0].players.map(player => player.holeProfileLabel)).toEqual([
      "White · Men", "White · Women", "White · Men",
    ]);
    expect(grid.sections[0].aggregate.total).toBe(144);
    render(<ScoreGrid data={grid} />);
    expect(screen.getByText("White · Women", { exact: true })).toBeInTheDocument();
    expect(screen.getByText("White · Women — Par", { exact: true })).toBeInTheDocument();
    const homogeneous = buildScoreGridData(context, [{ ...group, players: [players[0], players[2]] }], []);
    expect(homogeneous.metaRows.map(row => row.label)).toEqual(["Par", "Stroke Index"]);
    expect(homogeneous.sections[0].players[0].holeProfileLabel).toBeUndefined();
    const distinctTees = buildScoreGridData(context, [{ ...group, players: [
      { ...players[0], detail: { ...players[0].detail, teeName: "Redtail Hawk", currentTeeName: "Redtail Hawk" } },
      { ...players[1], gender: "M", detail: { ...players[1].detail, teeName: "Redtail Hawk", currentTeeName: "White Egret" } },
    ] }], []);
    expect(distinctTees.metaRows.map(row => row.label)).toEqual([
      "Redtail Hawk — Par", "Redtail Hawk — Stroke Index", "White Egret — Par", "White Egret — Stroke Index",
    ]);
    expect(distinctTees.sections[0].players.map(player => player.holeProfileLabel)).toEqual(["Redtail Hawk", "White Egret"]);
  });
});
