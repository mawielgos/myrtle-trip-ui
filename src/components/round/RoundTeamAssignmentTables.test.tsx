import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import RoundTeamAssignmentTables from "./RoundTeamAssignmentTables";
import type { RoundTeamPlayer } from "../../types/round";

afterEach(cleanup);
const alice: RoundTeamPlayer = { scorecardId: 101, playerId: 1, playerName: "Alice", playerOrder: 1, tripIndex: 12 };
const bob: RoundTeamPlayer = { scorecardId: 102, playerId: 2, playerName: "Bob", playerOrder: 2, tripIndex: 15 };
const chris: RoundTeamPlayer = { scorecardId: 103, playerId: 3, playerName: "Chris", tripIndex: 9 };

function setup(overrides: Partial<ComponentProps<typeof RoundTeamAssignmentTables>> = {}) {
  const props: ComponentProps<typeof RoundTeamAssignmentTables> = {
    teams: [
      { roundTeamId: 1, teamName: "Team 1", players: [alice, bob] },
      { roundTeamId: 2, teamName: "Team 2", players: [] },
    ],
    unassignedPlayers: [chris],
    inactivePlayers: [],
    teeOptions: [],
    defaultRoundTeeId: null,
    expectedTeamSize: 2,
    teamStructureLocked: false,
    saving: false,
    isFinalizedRound: false,
    teeCorrectionsAllowed: false,
    tripIsLocked: false,
    updatePlayerTee: vi.fn(),
    movePlayerWithinTeam: vi.fn(),
    removePlayerFromTeam: vi.fn(),
    moveUnassignedPlayerToTeam: vi.fn(),
    handleParticipationChange: vi.fn(async () => {}),
    renderTeamExceptionControl: () => null,
    ...overrides,
  };
  render(<RoundTeamAssignmentTables {...props} />);
  return props;
}

function drag(playerId: number, target: HTMLElement) {
  const source = within(screen.getByTestId(`team-player-${playerId}`)).getByTitle("Drag golfer");
  const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
  fireEvent.dragStart(source, { dataTransfer });
  fireEvent.dragOver(target, { dataTransfer });
  fireEvent.drop(target, { dataTransfer });
  fireEvent.dragEnd(source, { dataTransfer });
}

describe("Competition team builder", () => {
  it("assigns an unassigned golfer by drag and drop using the existing assignment callback", () => {
    const props = setup();
    drag(3, screen.getByRole("article", { name: "Team 2" }));
    expect(props.moveUnassignedPlayerToTeam).toHaveBeenCalledExactlyOnceWith(chris, 2);
  });
  it("returns assigned golfers to the holding area using the existing removal callback", () => {
    const props = setup();
    // The explicit drop strip remains present even when Chris is already held.
    drag(1, screen.getByTestId("team-hold-drop"));
    expect(props.removePlayerFromTeam).toHaveBeenCalledExactlyOnceWith(101, 1);
  });
  it("rejects drops into full teams and retains keyboard-accessible assignment and reorder options", () => {
    const props = setup();
    drag(3, screen.getByRole("article", { name: "Team 1" }));
    expect(props.moveUnassignedPlayerToTeam).not.toHaveBeenCalled();
    const select = screen.getByLabelText("Assign Chris to team");
    expect(within(select).getByRole("option", { name: "Team 1 (full)" })).toBeDisabled();
    fireEvent.change(select, { target: { value: "2" } });
    expect(props.moveUnassignedPlayerToTeam).toHaveBeenCalledExactlyOnceWith(chris, 2);
    fireEvent.click(within(screen.getByTestId("team-player-2")).getByRole("button", { name: "Up" }));
    expect(props.movePlayerWithinTeam).toHaveBeenCalledExactlyOnceWith(1, 102, "up");
  });
  it("does not expose team drag handles or assignment controls while team structure is locked", () => {
    const props = setup({ teamStructureLocked: true });
    expect(screen.queryByTitle("Drag golfer")).not.toBeInTheDocument();
    expect(screen.queryByText("Drop golfers here to hold")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Assign Chris to team")).toBeDisabled();
    expect(within(screen.getByTestId("team-player-1")).getByRole("button", { name: "Remove" })).toBeDisabled();
    expect(props.removePlayerFromTeam).not.toHaveBeenCalled();
  });
});
