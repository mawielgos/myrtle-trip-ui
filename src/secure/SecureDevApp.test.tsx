import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import SecureDevApp from "./SecureDevApp";

vi.mock("../router/AppRoutes", () => ({
  default: ({ secure, secureHeader, suppressBusiness, systemPage, returnToGemHref }: { secure: boolean; secureHeader: ReactNode; suppressBusiness: boolean; systemPage?: ReactNode; returnToGemHref?: string }) =>
    <div>{secureHeader}{returnToGemHref && !suppressBusiness && <a href={returnToGemHref}>Return to GEM</a>}{secure && !suppressBusiness && (systemPage ? <div>System administration mode</div> : <div>Shared GEM administration</div>)}</div>,
}));
const A = { groupId: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa", slug: "myrtle-beach", displayName: "Myrtle Beach", commissioner: true };
const B = { groupId: "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb", slug: "other-group", displayName: "Other Golf Group", commissioner: true };
const session = { authenticated: true, issuer: "fixture-issuer", subject: "fixture-user", verifiedEmail: "admin@example.invalid", mfaEvidence: "VERIFIED", mfaRequired: true };
const csrf = { parameterName: "_csrf", headerName: "X-CSRF-TOKEN", token: "fixture-csrf" };
const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response> | Response>();
const transport = { bind: vi.fn(), revoke: vi.fn() };
function reply(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}
function configure(groups = [A], permissionStatus = 200, systemAdministrator = true, sessionInfo = session) {
  fetchMock.mockImplementation(url => {
    if (url === "/api/auth/session") return reply(sessionInfo);
    if (url === "/api/auth/csrf") return reply(csrf);
    if (url === "/api/auth/permissions") return reply({ authorized: true, systemAdministrator, authorizedGroups: groups }, permissionStatus);
    throw new Error("Unexpected API request: " + url);
  });
}
beforeEach(() => {
  window.history.replaceState(null, "", "/");
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  configure();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("Secure DEV gate for shared GEM", () => {
  it("clearly labels local relaxed MFA without claiming verification", async () => {
    configure([A],200,true,{...session,mfaEvidence:"MISSING",mfaRequired:false});
    render(<SecureDevApp transport={transport} />);
    expect(await screen.findByText("Secure DEV · MFA NOT REQUIRED")).toBeInTheDocument();
    expect(screen.queryByText(/MFA verified/)).not.toBeInTheDocument();
    expect(screen.getByText("Shared GEM administration")).toBeInTheDocument();
  });
  it("requires Cognito login before mounting business routes", async () => {
    fetchMock.mockImplementation(() => reply({}, 401));
    render(<SecureDevApp transport={transport} />);
    expect(await screen.findByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/oauth2/authorization/cognito");
    expect(transport.bind).not.toHaveBeenCalled();
    expect(screen.queryByText("Shared GEM administration")).not.toBeInTheDocument();
  });
  it("auto-selects the sole authorized group and binds the shared app", async () => {
    render(<SecureDevApp transport={transport} />);
    expect(await screen.findByText("Shared GEM administration")).toBeInTheDocument();
    expect(screen.getByText("Myrtle Beach")).toBeInTheDocument();
    expect(transport.bind).toHaveBeenCalledExactlyOnceWith(A.groupId, csrf, expect.any(Function));
    expect(screen.getByRole("button", { name: "Sign out" }).closest("form")).toHaveAttribute("action", "/logout");
  });
  it("requires explicit selection for multiple groups and uses a fresh document", async () => {
    configure([A, B]);
    render(<SecureDevApp transport={transport} />);
    fireEvent.change(await screen.findByLabelText("Group"), { target: { value: B.slug } });
    expect(screen.getByRole("link", { name: "Open group" })).toHaveAttribute("href", "/?group=other-group#/trips");
    expect(transport.bind).not.toHaveBeenCalled();
  });
  it("binds only the group chosen in the new URL", async () => {
    window.history.replaceState(null, "", "/?group=other-group#/trips");
    configure([A, B]);
    render(<SecureDevApp transport={transport} />);
    expect(await screen.findByText("Shared GEM administration")).toBeInTheDocument();
    expect(transport.bind).toHaveBeenCalledExactlyOnceWith(B.groupId, csrf, expect.any(Function));
  });
  it("never falls back from an unauthorized explicit group", async () => {
    window.history.replaceState(null, "", "/?group=other-group");
    render(<SecureDevApp transport={transport} />);
    expect(await screen.findByText("Choose an authorized group to continue.")).toBeInTheDocument();
    expect(transport.bind).not.toHaveBeenCalled();
  });
  it("does not mount business routes without any active groups", async () => {
    configure([]);
    render(<SecureDevApp transport={transport} />);
    expect(await screen.findByText("System administration mode")).toBeInTheDocument();
    expect(transport.bind).not.toHaveBeenCalled();
    expect(screen.queryByRole("link", {name:"Return to GEM"})).not.toBeInTheDocument();
  });
  it("opens the System Administration mode without a group binding", async () => {
    window.history.replaceState(null, "", "/?admin=1#/system");
    render(<SecureDevApp transport={transport} />);
    expect(await screen.findByText("System administration mode")).toBeInTheDocument();
    expect(transport.bind).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Open group" })).toHaveAttribute("href", "/?group=myrtle-beach#/trips");
  });
  it("provides a direct return to GEM for the sole authorized group", async () => {
    window.history.replaceState(null, "", "/?admin=1#/system");
    render(<SecureDevApp transport={transport} />);
    expect(await screen.findByRole("link", { name: "Return to GEM" })).toHaveAttribute("href", "/?group=myrtle-beach#/trips");
    expect(transport.bind).not.toHaveBeenCalled();
  });
  it("returns to explicit group selection when multiple groups are authorized", async () => {
    configure([A, B]);
    window.history.replaceState(null, "", "/?admin=1#/system");
    render(<SecureDevApp transport={transport} />);
    expect(await screen.findByRole("link", { name: "Return to GEM" })).toHaveAttribute("href", "/");
    expect(transport.bind).not.toHaveBeenCalled();
  });
  it("does not grant System Administration to a Commissioner", async () => {
    configure([A], 200, false);
    window.history.replaceState(null, "", "/?admin=1#/system");
    render(<SecureDevApp transport={transport} />);
    expect(await screen.findByText("Choose an authorized group to continue.")).toBeInTheDocument();
    expect(screen.queryByText("System administration mode")).not.toBeInTheDocument();
    expect(transport.bind).not.toHaveBeenCalled();
  });
  it.each([403, 503])("fails closed on registry status %s", async status => {
    configure([], status);
    render(<SecureDevApp transport={transport} />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(transport.bind).not.toHaveBeenCalled();
    expect(screen.queryByText("Shared GEM administration")).not.toBeInTheDocument();
  });
  it.each([401, 403])("unmounts business routes immediately on API denial %s", async status => {
    render(<SecureDevApp transport={transport} />);
    await screen.findByText("Shared GEM administration");
    act(() => transport.bind.mock.calls[0][2](status));
    await waitFor(() => expect(screen.queryByText("Shared GEM administration")).not.toBeInTheDocument());
  });
  it("revokes the client on permission loss when returning to the page", async () => {
    render(<SecureDevApp transport={transport} />);
    await screen.findByText("Shared GEM administration");
    configure([]);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    try {
      fireEvent(document, new Event("visibilitychange"));
      await waitFor(() => expect(transport.revoke).toHaveBeenCalled());
      expect(screen.queryByText("Shared GEM administration")).not.toBeInTheDocument();
    } finally { visibility.mockRestore(); }
  });
});
