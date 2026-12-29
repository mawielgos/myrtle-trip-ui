import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import ParticipantPortalPage from "./ParticipantPortalPage";

const mocks = vi.hoisted(() => ({ getPublishedEvent: vi.fn() }));
vi.mock("../api/participantPortalApi", () => ({ getPublishedEvent: mocks.getPublishedEvent }));
const token = "A".repeat(43);

beforeEach(() => {
  mocks.getPublishedEvent.mockReset();
});
afterEach(cleanup);

describe("Participant portal", () => {
  it("does not request information without a valid shared link", async () => {
    render(<MemoryRouter initialEntries={["/participant#invalid"]}><ParticipantPortalPage /></MemoryRouter>);
    expect(await screen.findByRole("heading", { name: "Event link unavailable" })).toBeVisible();
    expect(mocks.getPublishedEvent).not.toHaveBeenCalled();
  });

  it("requires one explicit group on a secure participant link", async () => {
    render(<MemoryRouter initialEntries={[`/participant#${token}`]}><ParticipantPortalPage secure /></MemoryRouter>);
    expect(await screen.findByRole("heading", {name: "Event link unavailable"})).toBeVisible();
    expect(mocks.getPublishedEvent).not.toHaveBeenCalled();
  });

  it("requests only the selected group's published snapshot in secure mode", async () => {
    mocks.getPublishedEvent.mockResolvedValue({
      eventName: "Secure fixture", startDate: null, endDate: null,
      publishedAt: "2027-04-19T18:00:00Z", rounds: [],
    });
    render(<MemoryRouter initialEntries={[`/participant?group=myrtle-beach#${token}`]}><ParticipantPortalPage secure /></MemoryRouter>);
    expect(await screen.findByRole("heading", {name: "Secure fixture"})).toBeVisible();
    expect(mocks.getPublishedEvent).toHaveBeenCalledWith(token, expect.anything(), "myrtle-beach");
  });

  it("shows only the published event and its round schedule", async () => {
    mocks.getPublishedEvent.mockResolvedValue({
      eventName: "Spring Golf Trip",
      startDate: "2027-04-20", endDate: "2027-04-23", publishedAt: "2027-04-19T18:00:00Z",
      rounds: [{ roundNumber: 1, roundDate: "2027-04-21", courseName: "Lake Golf Club", competitionLabel: "Low Net" }],
    });
    render(<MemoryRouter initialEntries={[`/participant#${token}`]}><ParticipantPortalPage /></MemoryRouter>);
    expect(await screen.findByRole("heading", { name: "Spring Golf Trip" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Lake Golf Club" })).toBeVisible();
    expect(screen.getByText("Low Net")).toBeVisible();
    expect(screen.queryByText("Player Master")).not.toBeInTheDocument();
    expect(mocks.getPublishedEvent).toHaveBeenCalledWith(token, expect.anything());
  });

  it("shows ready tee sheets, finalized results, ties and published round prizes without admin data", async () => {
    mocks.getPublishedEvent.mockResolvedValue({
      eventName: "Spring Golf Trip", startDate: null, endDate: null, publishedAt: "2027-04-19T18:00:00Z",
      rounds: [
        { roundNumber: 1, roundDate: "2027-04-21", courseName: "Lake Golf Club", competitionLabel: "Middle Man" },
        { roundNumber: 2, roundDate: "2027-04-22", courseName: "Hill Golf Club", competitionLabel: "Low Net" },
      ],
      content: {
        roundDetails: [
          { roundNumber: 1, finalized: true, groups: [],
            results: [{ name: "Middle Man", scoreLabel: "Net", rows: [
              { place: 1, name: "Team 1", members: ["Golfer A", "Golfer B"], total: 140 },
              { place: 1, name: "Team 2", members: ["Golfer C", "Golfer D"], total: 140 },
            ] }],
            winnings: [{ competition: "Middle Man", playerName: "Golfer A", place: 1, amount: 62.5 }] },
          { roundNumber: 2, finalized: false, results: [], winnings: [],
            groups: [{ groupNumber: 1, teeTime: "11:10", startingHole: 10,
              players: [{ name: "Golfer A", teeName: "Silver", courseHandicap: 8, playingHandicap: 7, teamName: "Team 1" }] }] },
        ],
        standings: [],
      },
    });
    render(<MemoryRouter initialEntries={[`/participant#${token}`]}><ParticipantPortalPage /></MemoryRouter>);
    expect(await screen.findByText("Next Round")).toBeVisible();
    expect(screen.getByText("Complete")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Tee Sheet", exact: true }));
    expect(screen.getByRole("heading", { name: "Tee Sheets" })).toBeVisible();
    expect(screen.getByText("11:10 AM · Hole 10")).toBeVisible();
    expect(screen.getByText("Silver")).toBeVisible();
    expect(screen.getByRole("table", { name: "Group 1 golfers" })).toHaveTextContent("Golfer A");
    fireEvent.click(screen.getByRole("button", { name: "Results", exact: true }));
    expect(screen.getByRole("heading", { name: "Round Results" })).toBeVisible();
    expect(screen.getAllByText("T1")).toHaveLength(2);
    expect(screen.getByText("Golfer A / Golfer B")).toBeVisible();
    expect(within(screen.getByRole("table", { name: "Round winnings" })).getByText("$62.50")).toBeVisible();
    expect(screen.getByLabelText("Results round")).toHaveValue("1");
    expect(screen.queryByText("Player Master")).not.toBeInTheDocument();
  });

  it("shows a shared team once but preserves mixed and unassigned team memberships", async () => {
    const player = (name: string, teamName: string | null) => ({
      name, teeName: "Black", courseHandicap: 11, playingHandicap: 10, teamName,
    });
    mocks.getPublishedEvent.mockResolvedValue({
      eventName: "Trip", startDate: null, endDate: null, publishedAt: "2027-04-19T18:00:00Z",
      rounds: [{ roundNumber: 1, roundDate: "2027-04-21", courseName: "Lake Golf Club", competitionLabel: "Low Net" }],
      content: { roundDetails: [{
        roundNumber: 1, finalized: false, results: [], winnings: [],
        groups: [
          { groupNumber: 1, teeTime: "11:00", startingHole: 1, players: [
            player("Golfer A", "Team 1"), player("Golfer B", "Team 1"),
          ] },
          { groupNumber: 2, teeTime: "11:10", startingHole: 10, players: [
            player("Golfer C", "Team 2"), player("Golfer D", "Team 3"), player("Golfer E", null),
          ] },
          { groupNumber: 3, teeTime: "11:20", startingHole: 1, players: [
            player("Golfer F", "Team 4"), player("Golfer G", null),
          ] },
        ],
      }], standings: [] },
    });
    render(<MemoryRouter initialEntries={[`/participant#${token}`]}><ParticipantPortalPage /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: "Tee Sheets" }));
    expect(screen.getByText(/Course Handicap.*Playing Handicap/)).toHaveTextContent("CH = Course Handicap · PH = Playing Handicap");
    const sharedHeading = screen.getByRole("heading", { name: /^Group 1\s*·\s*Team 1$/ });
    expect(sharedHeading).toBeVisible();
    expect(sharedHeading).toHaveTextContent("Group 1 · Team 1");
    const same = screen.getByRole("table", { name: "Group 1 golfers" });
    expect(same).not.toHaveTextContent("Team 1");
    expect(same).toHaveTextContent("Golfer A");
    expect(same).toHaveTextContent("Golfer B");
    expect(screen.getByRole("heading", { name: "Group 2", exact: true })).toBeVisible();
    const mixed = within(screen.getByRole("table", { name: "Group 2 golfers" }));
    expect(mixed.getByRole("rowheader", { name: /Golfer C/ })).toHaveTextContent("Team 2");
    expect(mixed.getByRole("rowheader", { name: /Golfer D/ })).toHaveTextContent("Team 3");
    expect(mixed.getByRole("rowheader", { name: "Golfer E" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Group 3", exact: true })).toBeVisible();
    expect(within(screen.getByRole("table", { name: "Group 3 golfers" }))
      .getByRole("rowheader", { name: /Golfer F/ })).toHaveTextContent("Team 4");
  });

  it.each([false, true])("shows a Scramble tee sheet with optional tee times (finalized=%s)", async (finalized) => {
    const player = { name: "Golfer A", teeName: "White", courseHandicap: null, playingHandicap: null, teamName: "Team 1" };
    mocks.getPublishedEvent.mockResolvedValue({
      eventName: "Trip", startDate: null, endDate: null, publishedAt: "2027-04-19T18:00:00Z",
      rounds: [{ roundNumber: 5, roundDate: "2027-04-21", courseName: "Lake Golf Club", competitionLabel: "4-Man Scramble" }],
      content: { roundDetails: [{
        roundNumber: 5, finalized, results: [], winnings: [],
        groups: [
          { groupNumber: 1, teeTime: null, startingHole: null, players: [player] },
          { groupNumber: 2, teeTime: null, startingHole: 10, players: [{ ...player, name: "Golfer B", teamName: "Team 2" }] },
          { groupNumber: 3, teeTime: "13:10", startingHole: 1, players: [{ ...player, name: "Golfer C", teamName: "Team 3" }] },
          { groupNumber: 4, teeTime: "13:20", startingHole: null, players: [{ ...player, name: "Golfer D", teamName: "Team 4" }] },
        ],
      }], standings: [] },
    });
    render(<MemoryRouter initialEntries={[`/participant#${token}`]}><ParticipantPortalPage /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: "Tee Sheet", exact: true }));
    expect(screen.getByLabelText("Tee sheet round")).toHaveValue("5");
    const timePlaceholder = finalized ? "Tee time not recorded" : "Tee time TBD";
    expect(screen.getByText(timePlaceholder, { exact: true })).toBeVisible();
    expect(screen.getByText(`${timePlaceholder} · Hole 10`)).toBeVisible();
    expect(screen.getByText("1:10 PM · Hole 1")).toBeVisible();
    expect(screen.getByText(`1:20 PM · ${finalized ? "Start hole not recorded" : "Start hole TBD"}`)).toBeVisible();
    expect(screen.getByRole("table", { name: "Group 1 golfers" })).toHaveTextContent("Golfer A");
    expect(screen.getByRole("table", { name: "Group 4 golfers" })).toHaveTextContent("Golfer D");
    expect(screen.queryByText(/NaN|Hole null|Hole undefined/)).not.toBeInTheDocument();
  });

  it("groups equal per-golfer payouts within each competition and displays the published round total", async () => {
    mocks.getPublishedEvent.mockResolvedValue({
      eventName: "Trip", startDate: null, endDate: null, publishedAt: "2027-04-19T18:00:00Z",
      rounds: [{ roundNumber: 1, roundDate: "2027-04-21", courseName: "Lake Golf Club", competitionLabel: "Scramble" }],
      content: { roundDetails: [{
        roundNumber: 1, finalized: true, groups: [], results: [],
        winnings: [
          { competition: "Round 1 - Scramble", playerName: "Golfer A", place: 1, amount: 62.5 },
          { competition: "Round 1 - Low Net", playerName: "Golfer A", place: 1, amount: 62.5 },
          { competition: "Round 1 - Scramble", playerName: "Golfer B", place: 1, amount: 62.5 },
          { competition: "Round 1 - Scramble", playerName: "Golfer C", place: 2, amount: 25 },
        ],
      }], standings: [] },
    });
    render(<MemoryRouter initialEntries={[`/participant#${token}`]}><ParticipantPortalPage /></MemoryRouter>);
    const nav = await screen.findByRole("navigation", { name: "Participant information" });
    fireEvent.click(within(nav).getByRole("button", { name: "Results" }));
    const table = within(screen.getByRole("table", { name: "Round winnings" }));
    expect(table.getByRole("columnheader", { name: "Won each" })).toBeVisible();
    expect(table.getAllByText("Round 1 - Scramble")).toHaveLength(1);
    expect(table.getAllByText("Round 1 - Low Net")).toHaveLength(1);
    expect(table.getByText("Golfer A, Golfer B").closest("tr")).toHaveTextContent("$62.50");
    expect(table.getByText("Golfer C").closest("tr")).toHaveTextContent("$25.00");
    expect(table.getByText("Golfer A", { exact: true }).closest("tr")).toHaveTextContent("$62.50");
    expect(screen.getByText("$212.50")).toBeVisible();
  });

  it("preserves the selected section on refresh and reveals tournament winnings only when final", async () => {
    const result = (finalLeaderboard: boolean) => ({
      eventName: "Spring Golf Trip", startDate: null, endDate: null, publishedAt: "2027-04-19T18:00:00Z",
      rounds: [],
      content: { roundDetails: [], standings: [{
        name: "Championship", scoreLabel: "Low Net", completedRounds: finalLeaderboard ? 2 : 1,
        requiredRounds: 2, finalLeaderboard,
        rows: [{ position: 1, name: "Golfer A", total: 69, toPar: -3, completedRounds: 1,
          winnings: 100, rounds: [{ roundNumber: 1, score: 69 }] }],
      }] },
    });
    mocks.getPublishedEvent.mockResolvedValueOnce(result(false)).mockResolvedValueOnce(result(true));
    render(<MemoryRouter initialEntries={[`/participant#${token}`]}><ParticipantPortalPage /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: "Standings" }));
    expect(screen.getByText("Through 1 of 2 rounds")).toBeVisible();
    expect(screen.queryByText("$100.00")).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Won" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText("Final leaderboard")).toBeVisible();
    expect(screen.getByText("$100.00")).toBeVisible();
  });

  it("provides helpful empty states for each unpublished section", async () => {
    mocks.getPublishedEvent.mockResolvedValue({
      eventName: "Planning Trip", publishedAt: "2027-04-19T18:00:00Z", rounds: [],
      content: { roundDetails: [], standings: [] },
    });
    render(<MemoryRouter initialEntries={[`/participant#${token}`]}><ParticipantPortalPage /></MemoryRouter>);
    expect(await screen.findByText("No rounds have been published yet.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Tee Sheets" }));
    expect(screen.getByText("No tee sheets have been published yet.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Results" }));
    expect(screen.getByText("No finalized round results have been published yet.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Standings" }));
    expect(screen.getByText("No tournament standings have been published yet.")).toBeVisible();
  });

  it("clears an already viewed event if a refresh finds the link revoked", async () => {
    mocks.getPublishedEvent.mockResolvedValueOnce({
      eventName: "Spring Golf Trip", startDate: null, endDate: null, publishedAt: "2027-04-19T18:00:00Z", rounds: [],
    }).mockRejectedValueOnce({ isAxiosError: true, response: { status: 404 } });
    render(<MemoryRouter initialEntries={[`/participant#${token}`]}><ParticipantPortalPage /></MemoryRouter>);
    expect(await screen.findByRole("heading", { name: "Spring Golf Trip" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByRole("heading", { name: "Event link unavailable" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Spring Golf Trip" })).not.toBeInTheDocument();
  });
});
