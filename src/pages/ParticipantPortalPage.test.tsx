import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
