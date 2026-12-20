import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import TripsListCard from "./TripsListCard";
import type { TripDetail, TripListItem } from "../../types/trip";

const trip: TripListItem = {
  tripId: 7, tripName: "Golf Trip", tripCode: "GOLF", tripYear: 2027,
  playerCount: 16, roundCount: 4, plannedRoundCount: 4, status: "IN_PROGRESS",
};
const detail: TripDetail = {
  tripId: 7, tripName: trip.tripName, tripCode: trip.tripCode, tripYear: 2027,
  entryFee: 150, tripStartDate: null, tripEndDate: null, plannedRoundCount: 4,
  handicapsEnabled: true, handicapMethod: "GHIN", initialized: true,
  status: "IN_PROGRESS", correctionMode: false, archived: false, hasFemalePlayers: false,
  readiness: null, currentRound: {
    roundId: 28, roundNumber: 2, courseName: "Oak Ridge", teeName: "White",
    format: "STROKE_PLAY", finalized: false,
  },
};
const callbacks = () => ({
  onOpenTrip: vi.fn(), onOpenRound: vi.fn(), onEditTrip: vi.fn(),
  onDeleteTrip: vi.fn(), onArchiveTrip: vi.fn(), onRestoreTrip: vi.fn(),
});

afterEach(cleanup);

describe("Compact event card", () => {
  it("opens the active round independently of the event detail action", () => {
    const actions = callbacks();
    render(<TripsListCard trip={trip} detail={detail} {...actions} />);
    expect(screen.getByText("Oak Ridge")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open Round" }));
    expect(actions.onOpenRound).toHaveBeenCalledWith(28);
    fireEvent.click(screen.getByRole("button", { name: "Open Event" }));
    expect(actions.onOpenTrip).toHaveBeenCalledWith(7);
  });
  it("does not offer Open Round for an archived or completed event", () => {
    const actions = callbacks();
    const { rerender } = render(<TripsListCard trip={trip} detail={{ ...detail, archived: true }} {...actions} />);
    expect(screen.queryByRole("button", { name: "Open Round" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Restore" })).toBeInTheDocument();
    rerender(<TripsListCard trip={trip} detail={{ ...detail, status: "COMPLETE", currentRound: null }} {...actions} />);
    expect(screen.queryByRole("button", { name: "Open Round" })).not.toBeInTheDocument();
    expect(screen.getByText("All rounds complete")).toBeInTheDocument();
  });
});
