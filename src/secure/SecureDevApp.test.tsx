import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import SecureDevApp from "./SecureDevApp";

const A = { groupId: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa", slug: "myrtle-beach", displayName: "Myrtle Beach", commissioner: true };
const B = { groupId: "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb", slug: "other-group", displayName: "Other Golf Group", commissioner: true };
const session = { authenticated: true, issuer: "fixture-issuer", subject: "fixture-user", verifiedEmail: "admin@example.invalid", mfaEvidence: "VERIFIED" };
const csrf = { parameterName: "_csrf", token: "fixture-csrf" };
const event = { tripId: 9, tripName: "2026 Myrtle Beach", tripYear: 2026, status: "COMPLETE",
  playerCount: 16, roundCount: 5, plannedRoundCount: 5, startDate: "2026-04-22", endDate: "2026-04-25", archived: false };

type MockHandler = (url: string, init: RequestInit) => Promise<Response> | Response;
const fetchMock = vi.fn<MockHandler>();

function reply(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

function configure(groups = [A], trips: MockHandler = () => reply([event])) {
  fetchMock.mockImplementation((url, init) => {
    if (url === "/api/auth/session") return reply(session);
    if (url === "/api/auth/csrf") return reply(csrf);
    if (url === "/api/auth/permissions") return reply({ authorized: true, systemAdministrator: true, authorizedGroups: groups });
    if (url.startsWith("/api/trips")) return trips(url, init);
    throw new Error("Unexpected API request: " + url);
  });
}

function tripCalls() {
  return fetchMock.mock.calls.filter(([url]) => url.startsWith("/api/trips"));
}

function requestedGroup(init: RequestInit) {
  return (init.headers as Record<string, string>)["X-GEM-Group-Id"];
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  configure();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Secure DEV UI", () => {
  it("shows Cognito sign-in for an anonymous session and does not read group data", async () => {
    fetchMock.mockImplementation(() => reply({}, 401));
    render(<SecureDevApp />);
    expect(await screen.findByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/oauth2/authorization/cognito");
    expect(tripCalls()).toHaveLength(0);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/auth/session"]);
  });

  it("auto-selects the only authorized group, displays its real list fields, and no edit controls", async () => {
    render(<SecureDevApp />);
    expect(await screen.findByRole("heading", { name: "2026 Myrtle Beach" })).toBeInTheDocument();
    expect(screen.getByText("Complete")).toBeInTheDocument();
    expect(screen.getByText("16")).toBeInTheDocument();
    expect(screen.getByText("System Administrator · MFA verified")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /create event|archive|edit|open event|delete/i })).not.toBeInTheDocument();
    const [url, init] = tripCalls()[0];
    expect(url).toBe("/api/trips");
    expect(requestedGroup(init)).toBe(A.groupId);
    expect(init.credentials).toBe("same-origin");
    expect(init.redirect).toBe("error");
    expect(fetchMock.mock.calls.filter(([path]) => path.startsWith("/api/auth/"))
      .every(([, options]) => requestedGroup(options) === undefined)).toBe(true);
    expect(screen.getByRole("button", { name: "Sign out" }).closest("form")).toHaveAttribute("method", "post");
    expect(screen.getByRole("button", { name: "Sign out" }).closest("form")).toHaveAttribute("action", "/logout");
    expect(document.querySelector('input[name="_csrf"]')).toHaveValue(csrf.token);
  });

  it("requires explicit selection for multiple groups and clears old results on switching", async () => {
    let finishB!: (response: Response) => void;
    configure([A, B], (_url, init) => requestedGroup(init) === A.groupId ? reply([event]) :
      new Promise<Response>(resolve => { finishB = resolve; }));
    render(<SecureDevApp />);
    const select = await screen.findByRole("combobox", { name: "Group" });
    expect(select).toHaveValue("");
    expect(tripCalls()).toHaveLength(0);
    fireEvent.change(select, { target: { value: A.groupId } });
    expect(await screen.findByRole("heading", { name: event.tripName })).toBeInTheDocument();
    fireEvent.change(select, { target: { value: B.groupId } });
    expect(screen.queryByRole("heading", { name: event.tripName })).not.toBeInTheDocument();
    expect(screen.getByText("Loading events...")).toBeInTheDocument();
    await act(async () => finishB(reply([{ ...event, tripName: "Other event" }])));
    expect(await screen.findByRole("heading", { name: "Other event" })).toBeInTheDocument();
    expect(tripCalls().map(([, init]) => requestedGroup(init))).toEqual([A.groupId, B.groupId]);
  });

  it("ignores a late response from the former group even if the request ignores abort", async () => {
    let finishA!: (response: Response) => void;
    configure([A, B], (_url, init) => requestedGroup(init) === A.groupId ?
      new Promise<Response>(resolve => { finishA = resolve; }) : reply([{ ...event, tripName: "Other event" }]));
    render(<SecureDevApp />);
    const select = await screen.findByRole("combobox", { name: "Group" });
    fireEvent.change(select, { target: { value: A.groupId } });
    fireEvent.change(select, { target: { value: B.groupId } });
    expect(await screen.findByRole("heading", { name: "Other event" })).toBeInTheDocument();
    expect(tripCalls()[0][1].signal?.aborted).toBe(true);
    await act(async () => finishA(reply([event])));
    expect(screen.queryByRole("heading", { name: event.tripName })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Other event" })).toBeInTheDocument();
  });

  it("does not query events when there is no active group", async () => {
    configure([]);
    render(<SecureDevApp />);
    expect(await screen.findByText("No active groups are available for your account.")).toBeInTheDocument();
    expect(tripCalls()).toHaveLength(0);
  });

  it("clears all group data when authorization is revoked", async () => {
    configure([A], () => reply({}, 403));
    render(<SecureDevApp />);
    expect(await screen.findByRole("heading", { name: "Access denied" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: event.tripName })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in again" })).toHaveAttribute("href", "/oauth2/authorization/cognito");
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
  });

  it("requires login again if the selected group's request returns 401", async () => {
    configure([A], () => reply({}, 401));
    render(<SecureDevApp />);
    expect(await screen.findByRole("link", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.queryByText(event.tripName)).not.toBeInTheDocument();
  });

  it("fails closed on a registry failure and supports retry", async () => {
    fetchMock.mockImplementation((url) => url === "/api/auth/session" ? reply(session) :
      url === "/api/auth/csrf" ? reply(csrf) : reply({}, 503));
    render(<SecureDevApp />);
    expect(await screen.findByRole("alert")).toHaveTextContent("No group data is available");
    expect(tripCalls()).toHaveLength(0);
    configure();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByRole("heading", { name: event.tripName })).toBeInTheDocument();
  });

  it("refreshes server permissions instead of retaining revoked group data", async () => {
    render(<SecureDevApp />);
    expect(await screen.findByRole("heading", { name: event.tripName })).toBeInTheDocument();
    configure([]);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(screen.queryByRole("heading", { name: event.tripName })).not.toBeInTheDocument();
    expect(await screen.findByText("No active groups are available for your account.")).toBeInTheDocument();
    expect(tripCalls()).toHaveLength(1);
  });

  it("filters archived events using the same group selection", async () => {
    configure([A], url => reply(url.includes("includeArchived") ? [event, { ...event, tripId: 10, tripName: "Archived event", archived: true }] : [event]));
    render(<SecureDevApp />);
    expect(await screen.findByRole("heading", { name: event.tripName })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Show archived" }));
    expect(await screen.findByRole("heading", { name: "Archived event" })).toBeInTheDocument();
    await waitFor(() => expect(tripCalls().at(-1)?.[0]).toBe("/api/trips?includeArchived=true"));
    expect(requestedGroup(tripCalls().at(-1)![1])).toBe(A.groupId);
  });
});
