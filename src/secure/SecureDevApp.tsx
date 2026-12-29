import { useCallback, useEffect, useRef, useState } from "react";
import type { TripListItem } from "../types/trip";
import {
  buttonStyle, primaryButtonStyle, sectionStyle, errorBoxStyle, selectStyle,
} from "../styles/uiStyles";
import {
  getEvents, getLogoutToken, getPermissions, getSession, statusOf,
} from "./secureDevApi";
import type { GroupOption, LogoutToken, SecurePermissions, SecureSession } from "./secureDevApi";

type IdentityState = { session: SecureSession; logout: LogoutToken };
type AuthState =
  | { kind: "loading" }
  | { kind: "signedOut" }
  | { kind: "error" }
  | ({ kind: "denied" | "unavailable" } & IdentityState)
  | ({ kind: "ready"; permissions: SecurePermissions } & IdentityState);

function SignInLink({ label = "Sign in" }: { label?: string }) {
  // Browser navigation, not an AJAX call. Spring Security owns the entire
  // OIDC code flow and redirects back to /secure/ after Cognito succeeds.
  return <a className="gem-secure-link" style={primaryButtonStyle} href="/oauth2/authorization/cognito">{label}</a>;
}

function LogoutForm({ token, onSubmit, disabled }: {
  token: LogoutToken; onSubmit: () => void; disabled: boolean;
}) {
  // Native POST is intentional: the server invalidates its session and then
  // redirects the browser to the fixed Cognito logout endpoint.
  return (
    <form method="post" action="/logout" onSubmit={onSubmit}>
      <input type="hidden" name={token.parameterName} value={token.token} />
      <button type="submit" style={buttonStyle} disabled={disabled}>{disabled ? "Signing out..." : "Sign out"}</button>
    </form>
  );
}

function Brand() {
  return (
    <div className="gem-brand">
      <span className="gem-brand-mark" aria-hidden="true">GEM</span>
      <strong><span>Golf Event</span><span>Manager</span></strong>
    </div>
  );
}

function dateLabel(date?: string | null) {
  if (!date) return "";
  const parsed = new Date(date + "T00:00:00");
  return Number.isNaN(parsed.getTime()) ? date : parsed.toLocaleDateString(undefined, {
    month: "short", day: "numeric", year: "numeric",
  });
}

function EventCard({ event }: { event: TripListItem }) {
  const status = event.status === "COMPLETE" ? "Complete" :
    event.status === "IN_PROGRESS" ? "In Progress" :
      event.status === "PLANNING" || !event.status ? "Planning" : event.status;
  const start = dateLabel(event.startDate);
  const end = dateLabel(event.endDate);
  const dates = start && end && start !== end ? start + " – " + end : start || end || String(event.tripYear);
  return (
    <article className="gem-secure-event" style={sectionStyle}>
      <div className="gem-secure-event-heading">
        <h2>{event.tripName}</h2>
        <div className="gem-secure-badges">
          <span className={event.status === "COMPLETE" ? "gem-secure-status complete" : "gem-secure-status"}>{status}</span>
          {event.archived && <span className="gem-secure-status">Archived</span>}
        </div>
      </div>
      <p className="gem-secure-muted">{dates}</p>
      <dl className="gem-secure-metrics">
        <div><dt>Players</dt><dd>{event.playerCount}</dd></div>
        <div><dt>Rounds</dt><dd>{event.roundCount}</dd></div>
        <div><dt>Planned</dt><dd>{event.plannedRoundCount}</dd></div>
      </dl>
    </article>
  );
}

function EventList({ groupId, includeArchived, accessFailure }: {
  groupId: string; includeArchived: boolean; accessFailure: (status: number) => void;
}) {
  const [result, setResult] = useState<{ kind: "loading" } | { kind: "error" } |
    { kind: "loaded"; events: TripListItem[] }>({ kind: "loading" });

  useEffect(() => {
    const abort = new AbortController();
    void getEvents(groupId, includeArchived, abort.signal).then(events => {
      if (!abort.signal.aborted) setResult({ kind: "loaded", events });
    }).catch(error => {
      if (abort.signal.aborted) return;
      const status = statusOf(error);
      if (status === 401 || status === 403) accessFailure(status);
      else setResult({ kind: "error" });
    });
    return () => abort.abort();
  }, [groupId, includeArchived, accessFailure]);

  if (result.kind === "loading") return <div role="status" style={sectionStyle}>Loading events...</div>;
  if (result.kind === "error") return <div role="alert" style={errorBoxStyle}>Events could not be loaded. Refresh to try again.</div>;
  if (result.events.length === 0) return <div style={sectionStyle}>No events found.</div>;
  const events = [...result.events].sort((a, b) =>
    Number(Boolean(a.archived)) - Number(Boolean(b.archived)) ||
    b.tripYear - a.tripYear || a.tripName.localeCompare(b.tripName));
  return <div className="gem-secure-events">{events.map(event => <EventCard key={event.tripId} event={event} />)}</div>;
}

function GroupEvents({ group, accessFailure }: {
  group: GroupOption; accessFailure: (status: number) => void;
}) {
  const [showArchived, setShowArchived] = useState(false);
  return (
    <>
      <div className="gem-secure-list-options">
        <label><input type="checkbox" checked={showArchived} onChange={event => setShowArchived(event.target.checked)} /> Show archived</label>
      </div>
      {/* A changed filter/group unmounts previous results immediately. */}
      <EventList key={String(showArchived)} groupId={group.groupId} includeArchived={showArchived} accessFailure={accessFailure} />
    </>
  );
}

export default function SecureDevApp() {
  const [state, setState] = useState<AuthState>({ kind: "loading" });
  const [selected, setSelected] = useState("");
  const [revision, setRevision] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  // Selection is memory-only and tied to the last server-verified identity.
  const previous = useRef({ identity: "", groupId: "" });

  const refresh = useCallback(() => {
    setState({ kind: "loading" });
    setSigningOut(false);
    setRevision(value => value + 1);
  }, []);

  const accessFailure = useCallback((status: number) => {
    previous.current = { identity: "", groupId: "" };
    setSelected("");
    setState(current => status === 401 ? { kind: "signedOut" } :
      current.kind === "ready" ? { kind: "denied", session: current.session, logout: current.logout } :
        { kind: "error" });
  }, []);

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
          previous.current = { identity: "", groupId: "" };
          setSelected("");
          setState({ kind: statusOf(error) === 403 ? "denied" : "unavailable", session, logout });
          return;
        }
        if (abort.signal.aborted) return;
        const identity = session.issuer + "\n" + session.subject;
        const groups = permissions.authorizedGroups;
        const groupId = groups.length === 1 ? groups[0].groupId :
          previous.current.identity === identity && groups.some(group => group.groupId === previous.current.groupId) ?
            previous.current.groupId : "";
        previous.current = { identity, groupId };
        setSelected(groupId);
        setState({ kind: "ready", session, logout, permissions });
      } catch (error) {
        if (abort.signal.aborted) return;
        previous.current = { identity: "", groupId: "" };
        setSelected("");
        setState({ kind: statusOf(error) === 401 ? "signedOut" : "error" });
      }
    }
    void load();
    return () => abort.abort();
  }, [revision]);

  useEffect(() => {
    // Revalidate when returning to a backgrounded / back-forward-cached page.
    // No polling that would keep an idle session alive indefinitely.
    function onVisibility() {
      if (document.visibilityState === "visible") refresh();
    }
    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) refresh();
    }
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [refresh]);

  function selectGroup(groupId: string) {
    if (state.kind !== "ready") return;
    const valid = state.permissions.authorizedGroups.some(group => group.groupId === groupId);
    previous.current.groupId = valid ? groupId : "";
    setSelected(valid ? groupId : "");
  }

  // Keep the native POST form mounted while the browser navigates away.
  function beginLogout() {
    previous.current = { identity: "", groupId: "" };
    setSigningOut(true);
    setSelected("");
  }

  if (state.kind === "loading" || state.kind === "signedOut" || state.kind === "error") {
    const failedLogin = state.kind === "signedOut" && new URLSearchParams(window.location.search).get("login") === "failed";
    return (
      <main className="gem-secure-gate">
        <div className="gem-secure-gate-card" style={sectionStyle}>
          <div className="gem-secure-gate-brand"><Brand /></div>
          <h1>Secure DEV</h1>
          {state.kind === "loading" && <p role="status">Checking your session...</p>}
          {state.kind === "signedOut" && <>
            <p>{failedLogin ? "Sign-in was not completed. Please try again." : "Sign in to access your golf events."}</p>
            <SignInLink />
          </>}
          {state.kind === "error" && <>
            <p role="alert">GEM could not verify your session. No group data is available.</p>
            <button type="button" style={buttonStyle} onClick={refresh}>Retry</button>
          </>}
        </div>
      </main>
    );
  }

  const groups = state.kind === "ready" ? state.permissions.authorizedGroups : [];
  const group = groups.find(option => option.groupId === selected);
  return (
    <div className="gem-app-shell gem-secure-shell">
      <aside className="gem-sidebar">
        <Brand />
        <nav className="gem-nav" aria-label="Primary navigation">
          <span className="gem-nav-link active" aria-current="page">Events</span>
        </nav>
        <div className="gem-secure-scope">Secure DEV · Read only</div>
      </aside>
      <main className="gem-main gem-secure-main">
        <header className="gem-secure-heading">
          <div>
            <h1>Events</h1>
            <div className="gem-secure-muted">{group?.displayName ?? "Select a group"}</div>
          </div>
          <div className="gem-secure-account">
            <div className="gem-secure-user">
              <strong>{state.session.verifiedEmail ?? "Signed in"}</strong>
              <span>
                {state.kind === "ready" && state.permissions.systemAdministrator ? "System Administrator" :
                  group?.commissioner ? "Commissioner" : "GEM account"}
                {state.session.mfaEvidence === "VERIFIED" ? " · MFA verified" : ""}
              </span>
            </div>
            <button type="button" style={buttonStyle} onClick={refresh} disabled={signingOut}>Refresh</button>
            <LogoutForm token={state.logout} onSubmit={beginLogout} disabled={signingOut} />
          </div>
        </header>

        {signingOut ? <div role="status" style={sectionStyle}>Signing out...</div> :
          state.kind === "denied" ? <div role="alert" style={sectionStyle}>
            <h2>Access denied</h2>
            <p>Your permissions could not be verified. Sign in again or contact your System Administrator.</p>
            <SignInLink label="Sign in again" />
          </div> :
          state.kind === "unavailable" ? <div role="alert" style={errorBoxStyle}>
            GEM could not verify your permissions. No group data is available. Refresh to try again.
          </div> :
          groups.length === 0 ? <div style={sectionStyle}>No active groups are available for your account.</div> :
          <>
            {groups.length > 1 && (
              <div style={sectionStyle} className="gem-secure-group">
                <label htmlFor="gem-secure-group">Group</label>
                <select id="gem-secure-group" style={selectStyle} value={selected} onChange={event => selectGroup(event.target.value)}>
                  <option value="">Select a group</option>
                  {groups.map(option => <option key={option.groupId} value={option.groupId}>{option.displayName}</option>)}
                </select>
              </div>
            )}
            {group ? <GroupEvents key={group.groupId} group={group} accessFailure={accessFailure} /> :
              <div style={sectionStyle}>Choose a group to view its events.</div>}
          </>}
      </main>
    </div>
  );
}
