import { useEffect, useState } from "react";
import { AppDialogProvider } from "../components/common/AppDialog";
import AppRoutes from "../router/AppRoutes";
import { buttonStyle, primaryButtonStyle, sectionStyle, selectStyle } from "../styles/uiStyles";
import { getLogoutToken, getPermissions, getSession, statusOf } from "./secureDevApi";
import type { GroupOption, LogoutToken, SecurePermissions, SecureSession } from "./secureDevApi";
import SystemAdminPage, { AccessRequestForm } from "./SystemAdminPage";
import type { SecureTransport } from "./secureTransport";

type Account = { session: SecureSession; logout: LogoutToken };
type Ready = Account & { kind: "ready"; permissions: SecurePermissions; group?: GroupOption; systemMode: boolean };
type State = { kind: "loading" | "signedOut" | "error" } |
  (Account & { kind: "denied" | "unavailable" }) | Ready;

function SignInLink({ label = "Sign in" }: { label?: string }) {
  return <a className="gem-secure-link" style={primaryButtonStyle} href="/oauth2/authorization/cognito">{label}</a>;
}
function Brand() {
  return <div className="gem-brand">
    <span className="gem-brand-mark" aria-hidden="true">GEM</span>
    <strong><span>Golf Event</span><span>Manager</span></strong>
  </div>;
}
function GroupChooser({ groups, current, disabled }: { groups: GroupOption[]; current?: GroupOption; disabled: boolean }) {
  const [selection, setSelection] = useState(current?.slug ?? (groups.length === 1 ? groups[0].slug : ""));
  const valid = groups.find(group => group.slug === selection);
  if (groups.length === 1 && current) return <strong>{current.displayName}</strong>;
  if (!groups.length) return null;
  return <div className="gem-secure-group">
    <label htmlFor="gem-secure-group">Group</label>
    <select id="gem-secure-group" style={selectStyle} value={selection}
      disabled={disabled} onChange={event => setSelection(event.target.value)}>
      <option value="">Select a group</option>
      {groups.map(group => <option key={group.groupId} value={group.slug}>{group.displayName}</option>)}
    </select>
    {/* A real navigation, not a client-side router link. Pending work remains pinned
        to the old group until the old document is destroyed. */}
    {valid && valid.slug !== current?.slug && !disabled &&
      <a style={buttonStyle} className="gem-secure-link" href={groupUrl(valid.slug)}>Open group</a>}
  </div>;
}
export function groupUrl(slug: string) {
  return "/?group=" + encodeURIComponent(slug) + "#/trips";
}

function AccountHeader({ state, signingOut, beginLogout }: {
  state: Ready | (Account & { kind: "denied" | "unavailable" });
  signingOut: boolean; beginLogout: () => void;
}) {
  return <header className="gem-secure-heading gem-secure-admin-header">
    <div>
      <span className="gem-secure-muted">{state.session.mfaRequired === false ? "Secure DEV · MFA NOT REQUIRED" : "Secure DEV"}</span>
      {state.kind === "ready" && <GroupChooser key={state.permissions.authorizedGroups.map(g => g.groupId).join(",")} groups={state.permissions.authorizedGroups} current={state.group} disabled={signingOut} />}
    </div>
    <div className="gem-secure-account">
      <div className="gem-secure-user">
        <strong>{state.session.verifiedEmail ?? "Signed in"}</strong>
        <span>{state.kind === "ready" && state.permissions.systemAdministrator ? "System Administrator" :
          state.kind === "ready" && state.group?.commissioner ? "Commissioner" : "GEM account"}
          {state.session.mfaEvidence === "VERIFIED" ? " · MFA verified" : ""}</span>
      </div>
      <form method="post" action="/logout" onSubmit={beginLogout}>
        <input type="hidden" name={state.logout.parameterName} value={state.logout.token} />
        <button type="submit" style={buttonStyle} disabled={signingOut}>{signingOut ? "Signing out..." : "Sign out"}</button>
      </form>
    </div>
  </header>;
}

export default function SecureDevApp({ transport }: { transport: SecureTransport }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    const abort = new AbortController();
    async function load() {
      try {
        const session = await getSession(abort.signal);
        if (abort.signal.aborted) return;
        const logout = await getLogoutToken(abort.signal);
        if (abort.signal.aborted) return;
        let permissions: SecurePermissions;
        try {
          permissions = await getPermissions(abort.signal);
        } catch (error) {
          if (abort.signal.aborted || statusOf(error) === 401) throw error;
          setState({ kind: statusOf(error) === 403 ? "denied" : "unavailable", session, logout });
          return;
        }
        if (abort.signal.aborted) return;
        const groups = permissions.authorizedGroups;
        const params = new URLSearchParams(window.location.search);
        const requested = params.get("group");
        const adminRequested = params.get("admin") === "1";
        const systemMode = permissions.systemAdministrator && (adminRequested || (!requested && !groups.length));
        // A URL specifying an unauthorized group never falls back to another one.
        const group = adminRequested || systemMode ? undefined : requested ? groups.find(option => option.slug === requested) :
          groups.length === 1 ? groups[0] : undefined;
        if (group) {
          transport.bind(group.groupId, logout, status => {
            setState(status === 401 ? { kind: "signedOut" } : { kind: status === 403 ? "denied" : "unavailable", session, logout });
          });
        }
        setState({ kind: "ready", session, logout, permissions, group, systemMode });
      } catch (error) {
        if (!abort.signal.aborted) setState({ kind: statusOf(error) === 401 ? "signedOut" : "error" });
      }
    }
    void load();
    return () => abort.abort();
  }, [transport]);

  useEffect(() => {
    if (state.kind !== "ready" || (!state.group && !state.systemMode) || signingOut) return;
    const ready = state;
    let pending: AbortController | undefined;
    async function revalidate() {
      pending?.abort();
      const check = pending = new AbortController();
      try {
        const session = await getSession(check.signal);
        const permissions = await getPermissions(check.signal);
        if (check.signal.aborted) return;
        if (session.issuer !== ready.session.issuer || session.subject !== ready.session.subject ||
            (ready.systemMode ? !permissions.systemAdministrator :
              !permissions.authorizedGroups.some(group => group.groupId === ready.group?.groupId))) {
          transport.revoke();
          setState({ kind: "error" });
        } else {
          setState(current => current.kind === "ready" ? { ...current, session, permissions } : current);
        }
      } catch (error) {
        if (check.signal.aborted) return;
        transport.revoke();
        setState(statusOf(error) === 401 ? { kind: "signedOut" } :
          { kind: statusOf(error) === 403 ? "denied" : "unavailable", session: ready.session, logout: ready.logout });
      }
    }
    function visible() { if (document.visibilityState === "visible") void revalidate(); }
    function hide() { transport.revoke(); pending?.abort(); }
    function restored(event: PageTransitionEvent) { if (event.persisted) window.location.reload(); }
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restored);
    return () => {
      pending?.abort();
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restored);
    };
  }, [state, transport, signingOut]);

  function beginLogout() {
    transport.revoke();
    setSigningOut(true);
  }

  if (state.kind === "ready" && (state.group || state.systemMode)) {
    return <AppDialogProvider>
      <AppRoutes secure secureGroupSlug={state.group?.slug} suppressBusiness={signingOut} systemAdminAvailable={state.permissions.systemAdministrator}
        returnToGemHref={state.systemMode && state.permissions.authorizedGroups.length > 0 ?
          (state.permissions.authorizedGroups.length === 1 ? groupUrl(state.permissions.authorizedGroups[0].slug) : "/") : undefined}
        systemPage={state.systemMode ? <SystemAdminPage token={state.logout}
          onAccessLost={status => { transport.revoke(); setState(status === 401 ? { kind: "signedOut" } :
            { kind: status === 403 ? "denied" : "unavailable", session: state.session, logout: state.logout }); }}
          onPermissionsChanged={permissions => setState(current => current.kind === "ready" && current.systemMode ? { ...current, permissions } : current)}
        /> : undefined} secureHeader={
        <AccountHeader state={state} signingOut={signingOut} beginLogout={beginLogout} />
      } />
    </AppDialogProvider>;
  }
  const retry = () => window.location.reload();
  return <main className="gem-secure-gate">
    <div className="gem-secure-gate-card" style={sectionStyle}>
      <div className="gem-secure-gate-brand"><Brand /></div>
      <h1>Secure DEV</h1>
      {state.kind === "loading" && <p role="status">Checking your session...</p>}
      {state.kind === "signedOut" && <>
        <p>{new URLSearchParams(window.location.search).get("login") === "failed" ?
          "Sign-in was not completed. Please try again." : "Sign in to access your golf events."}</p>
        <SignInLink />
      </>}
      {state.kind === "error" && <>
        <p role="alert">GEM could not verify your session. No group data is available.</p>
        <button style={buttonStyle} onClick={retry}>Retry</button>
      </>}
      {(state.kind === "ready" || state.kind === "denied" || state.kind === "unavailable") && <>
        <AccountHeader state={state} signingOut={signingOut} beginLogout={beginLogout} />
        {signingOut ? <p role="status">Signing out...</p> : state.kind === "denied" ? <>
          <p role="alert">Access denied. Contact your System Administrator or sign in again.</p>
          {state.session.verifiedEmail && <AccessRequestForm token={state.logout} />}
          <SignInLink label="Sign in again" />
        </> : state.kind === "unavailable" ? <>
          <p role="alert">GEM could not verify your permissions. No group data is available.</p>
          <button style={buttonStyle} onClick={retry}>Retry</button>
        </> : <p>{state.permissions.authorizedGroups.length ? "Choose an authorized group to continue." :
            "No active groups are available for your account."}</p>}
        {!signingOut && state.kind === "ready" && state.permissions.systemAdministrator &&
          <a className="gem-secure-link" style={buttonStyle} href="/?admin=1#/system">System Administration</a>}
      </>}
    </div>
  </main>;
}
