import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import TripCommunicationsPage from "./TripCommunicationsPage";

const mocks = vi.hoisted(() => ({
  getPortalSettings: vi.fn(),
  updatePortalSettings: vi.fn(),
  getDailyUpdateOptions: vi.fn(),
  getDailyUpdateHistory: vi.fn(),
  getArchivedEmail: vi.fn(),
  previewDailyUpdate: vi.fn(),
  sendDailyUpdate: vi.fn(),
  confirmDialog: vi.fn(),
}));
vi.mock("../api/participantPortalApi", () => ({
  getPortalSettings: mocks.getPortalSettings,
  updatePortalSettings: mocks.updatePortalSettings,
}));
vi.mock("../api/dailyUpdateApi", () => ({
  getDailyUpdateOptions: mocks.getDailyUpdateOptions,
  getDailyUpdateHistory: mocks.getDailyUpdateHistory,
  getArchivedEmail: mocks.getArchivedEmail,
  previewDailyUpdate: mocks.previewDailyUpdate,
  sendDailyUpdate: mocks.sendDailyUpdate,
}));
vi.mock("../components/common/AppDialog", () => ({
  useAppDialog: () => ({ confirmDialog: mocks.confirmDialog }),
}));
const token = "A".repeat(43);
const stamp = "2026-04-25T18:00:00Z";
const date = "2026-04-25";
const deliveryId = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const delivery = { id: deliveryId, updateDate: date, mode: "capture", recipientCount: 1,
  status: "CAPTURED", attemptedAt: stamp, hasMessage: true, captureFile: "fixture.eml" };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.getPortalSettings.mockResolvedValue({ eventName: "Myrtle Beach", enabled: true,
    archived: false, hasLink: true, accessToken: token, publishedAt: stamp });
  mocks.getDailyUpdateOptions.mockResolvedValue({ mode: "capture", sender: "", minDate: date,
    maxDate: date, defaultDate: date, defaultSubject: "Daily update", history: [],
    recipients: [{ playerId: 1, name: "Fixture Golfer", email: "fixture@example.invalid", eligible: true, reason: null }] });
  mocks.getDailyUpdateHistory.mockResolvedValue([delivery]);
  mocks.previewDailyUpdate.mockResolvedValue({ id: deliveryId, mode: "capture", sender: "", subject: "Daily update",
    html: "<p>Fixture email</p>", text: "Fixture email", publishedAt: stamp,
    addresses: ["fixture@example.invalid"], selectedGolfers: 1, warnings: [] });
  mocks.sendDailyUpdate.mockResolvedValue(delivery);
  mocks.confirmDialog.mockResolvedValue(true);
});
afterEach(cleanup);

function open(groupSlug?: string) {
  render(<MemoryRouter initialEntries={["/trips/9/communications"]}><Routes>
    <Route path="/trips/:tripId/communications" element={<TripCommunicationsPage groupSlug={groupSlug}/>} />
  </Routes></MemoryRouter>);
}

describe("Communications daily update", () => {
  it("enables secure group communications, previews and captures without live sending", async () => {
    open("myrtle-beach");
    expect(await screen.findByRole("heading", {name: "Daily Update Email"})).toBeVisible();
    const previewButton = await screen.findByRole("button", {name:"Preview Email"});
    expect(screen.getByRole("link", {name:"Open Preview"}).getAttribute("href")).toContain("/participant?group=myrtle-beach#" + token);
    expect(screen.getByText(/Capture saves the email in Delivery History/)).toBeVisible();
    expect(mocks.getDailyUpdateOptions).toHaveBeenCalledWith("9",expect.anything());
    fireEvent.click(previewButton);
    const captureButton = await screen.findByRole("button", {name:"Capture Test Email"});
    expect(screen.queryByRole("button",{name:"Send Email",exact:true})).not.toBeInTheDocument();
    fireEvent.click(captureButton);
    expect(await screen.findByText("Test email captured. No email was sent.")).toBeVisible();
    expect(mocks.sendDailyUpdate).toHaveBeenCalledWith("9",deliveryId,
      {date,subject:"Daily update",notes:"",playerIds:[1]});
    await waitFor(() => expect(screen.getByText("Test captured — not sent")).toBeVisible());
  });

  it("retains the unqualified participant link and existing email UI offline", async () => {
    open();
    expect(await screen.findByRole("button", {name:"Preview Email"})).toBeVisible();
    expect(screen.getByRole("link", {name:"Open Preview"}).getAttribute("href")).toContain("/participant#" + token);
    expect(mocks.getDailyUpdateOptions).toHaveBeenCalledWith("9",expect.anything());
  });
});
