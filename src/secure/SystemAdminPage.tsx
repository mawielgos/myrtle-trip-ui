import { useEffect, useRef, useState } from "react";
import { useAppDialog } from "../components/common/AppDialog";
import { buttonStyle, primaryButtonStyle, inputStyle, sectionStyle } from "../styles/uiStyles";
import { getPermissions, statusOf } from "./secureDevApi";
import type { LogoutToken, SecurePermissions } from "./secureDevApi";
import { change, getOverview, sendAccessRequest } from "./systemAdminApi";
import type { Overview, Group, User, AccessRequest } from "./systemAdminApi";
import "./systemAdmin.css";

type Tab = "Groups" | "Administrators" | "Access Requests" | "Activity";
type Editor = { kind: "group"; group?: Group } | { kind: "user"; user: User } | { kind: "approve"; request: AccessRequest } | { kind: "invite" };
const label = (value: string) => value.charAt(0) + value.slice(1).toLowerCase();
const date = (value: string) => new Date(value).toLocaleString();
const messageOf = (e: unknown) => e instanceof Error ? e.message : "Request failed. Refresh before retrying.";

export function AccessRequestForm({ token }: { token: LogoutToken }) {
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  return <form className="gem-system-form" onSubmit={async e => {
    e.preventDefault();
    if (pending.current) return;
    const c = pending.current = new AbortController();
    setBusy(true);
    try { const result = await sendAccessRequest(token, c.signal, name); if (!c.signal.aborted) setMessage(result.message); }
    catch (error) { if (!c.signal.aborted) setMessage(messageOf(error)); }
    finally { if (!c.signal.aborted) { pending.current = null; setBusy(false); } }
  }}>
    <label>Your name<input required maxLength={150} style={inputStyle} value={name} onChange={e => setName(e.target.value)} disabled={busy}/></label>
    <button type="submit" style={buttonStyle} disabled={busy || !name.trim()}>Request GEM access</button>
    {message && <p role="status">{message}</p>}
  </form>;
}

export default function SystemAdminPage({ token, onAccessLost, onPermissionsChanged }: {
  token: LogoutToken; onAccessLost: (status: number) => void;
  onPermissionsChanged: (permissions: SecurePermissions) => void;
}) {
  const [data, setData] = useState<Overview | null>(null);
  const [tab, setTab] = useState<Tab>("Groups");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const pending = useRef<AbortController | null>(null);
  const callbacks = useRef({ onAccessLost, onPermissionsChanged });
  useEffect(() => { callbacks.current = { onAccessLost, onPermissionsChanged }; }, [onAccessLost, onPermissionsChanged]);
  const { confirmDialog } = useAppDialog();

  function handleError(e: unknown) {
    const status = statusOf(e);
    if ([401, 403].includes(status)) {
      setData(null); setEditor(null); callbacks.current.onAccessLost(status);
    } else setError(messageOf(e));
  }
  async function refresh() {
    if (pending.current) return;
    const c = pending.current = new AbortController();
    setBusy(true); setError(""); setEditor(null); setData(null);
    try {
      const overview = await getOverview(c.signal);
      if (!c.signal.aborted) setData(overview);
    } catch (e) { if (!c.signal.aborted) handleError(e); }
    finally { if (!c.signal.aborted) { pending.current = null; setBusy(false); } }
  }
  useEffect(() => {
    void refresh();
    function hide() { pending.current?.abort(); pending.current = null; }
    window.addEventListener("pagehide", hide);
    return () => { hide(); window.removeEventListener("pagehide", hide); };
    // Initial read is tied to this document's authenticated session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function save(path: string, method: "PUT" | "POST", body?: unknown) {
    if (pending.current) return;
    const c = pending.current = new AbortController();
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await change(token, c.signal, path, method, body);
      if (c.signal.aborted) return;
      setEditor(null); setData(null); setNotice(result.message);
      const overview = await getOverview(c.signal);
      const permissions = await getPermissions(c.signal);
      if (!c.signal.aborted) {
        if (!permissions.systemAdministrator) { callbacks.current.onAccessLost(403); return; }
        callbacks.current.onPermissionsChanged(permissions); setData(overview);
      }
    } catch (e) { if (!c.signal.aborted) handleError(e); }
    finally { if (!c.signal.aborted) { pending.current = null; setBusy(false); } }
  }
  const pendingCount = data?.requests.filter(r => r.status === "PENDING").length ?? 0;
  const groupsById = new Map(data?.groups.map(g => [g.groupId, g.displayName]));
  async function groupStatus(group: Group) {
    const next = group.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
    if (!await confirmDialog({ title: next === "ACTIVE" ? "Activate group" : "Suspend group",
      message: next === "ACTIVE" ? `Allow authorized users to access ${group.displayName}?` : `Suspend access to ${group.displayName}? Existing golf data will be retained.`,
      severity: next === "ACTIVE" ? "info" : "warning", confirmText: next === "ACTIVE" ? "Activate" : "Suspend" })) return;
    await save("groups/" + group.groupId + "/status", "PUT", { status: next, updatedAt: group.updatedAt });
  }
  return <div className="gem-system-page">
    <div className="gem-system-title"><h1>System Administration</h1><button style={buttonStyle} disabled={busy} onClick={() => { setNotice(""); void refresh(); }}>Refresh</button></div>
    {error && <div role="alert" className="gem-system-error">{error}</div>}
    {notice && <div role="status" className="gem-system-notice">{notice}</div>}
    {!data ? <p role="status">{busy ? "Loading system registry..." : "Registry information is unavailable."}</p> : <>
      <div className="gem-system-stats" style={sectionStyle}>
        <span>Groups<strong>{data.groups.length}</strong></span>
        <span>Active groups<strong>{data.groups.filter(g => g.status === "ACTIVE").length}</strong></span>
        <span>Active administrators<strong>{data.users.filter(u => u.active).length}</strong></span>
        <span>Pending requests<strong>{pendingCount}</strong></span>
      </div>
      <nav className="gem-system-tabs" aria-label="System Administration sections">
        {(["Groups","Administrators","Access Requests","Activity"] as Tab[]).map(t => <button key={t} style={t === tab ? primaryButtonStyle : buttonStyle}
          aria-pressed={t === tab} disabled={busy} onClick={() => { setTab(t); setEditor(null); setError(""); setNotice(""); }}>{t}</button>)}
      </nav>
      {editor && <EditorForm key={editor.kind === "group" ? editor.group?.groupId ?? "new" : editor.kind === "user" ? editor.user.userId : editor.kind === "approve" ? editor.request.requestId : "invite"}
        editor={editor} data={data} busy={busy} close={() => setEditor(null)} save={save}/>}
      {tab === "Groups" && <section style={sectionStyle}>
        <div className="gem-system-section-heading"><h2>Groups</h2><button style={primaryButtonStyle} disabled={busy || !!editor || data.availableDatabases < 1} onClick={() => setEditor({kind:"group"})}>Add Group</button></div>
        <p className="gem-secure-muted">{data.availableDatabases > 0 ? `${data.availableDatabases} unused DEV database${data.availableDatabases === 1 ? "" : "s"} ready for new groups.` : "No unused DEV databases are configured. Prepare another database slot to add a group."}</p>
        {!data.groups.length && <p>No groups have been created.</p>}
        <div className="gem-system-table">
          {data.groups.map(g => <div className="gem-system-row" key={g.groupId}>
            <div><strong>{g.displayName}</strong><small>{g.slug}</small></div>
            <div><span className={"gem-system-badge " + g.status.toLowerCase()}>{label(g.status)}</span><small>{g.databaseReady ? "Database configured" : "Database not provisioned"}</small></div>
            <div className="gem-system-actions">
              {g.status === "ACTIVE" && g.databaseReady && !busy && !editor && <a style={buttonStyle} className="gem-secure-link" href={"/?group=" + encodeURIComponent(g.slug) + "#/trips"}>Open Group</a>}
              <button style={buttonStyle} disabled={busy || !!editor} onClick={() => setEditor({kind:"group",group:g})}>Edit</button>
              <button style={buttonStyle} disabled={busy || !!editor || (g.status !== "ACTIVE" && !g.databaseReady)}
                onClick={() => void groupStatus(g)}>{g.status === "ACTIVE" ? "Suspend" : "Activate"}</button>
            </div>
          </div>)}
        </div>
      </section>}
      {tab === "Administrators" && <section style={sectionStyle}>
        <div className="gem-system-section-heading"><h2>Administrators</h2>
          <button style={primaryButtonStyle} disabled={busy || !!editor || !data.invitationsEnabled || !data.groups.length}
            onClick={() => setEditor({kind:"invite"})}>Invite Commissioner</button>
        </div>
        <p className="gem-secure-muted">{data.invitationsEnabled
          ? "Invite a new Commissioner and assign their groups. Existing Cognito users can still request GEM access."
          : "DEV invitations are not configured. Existing Cognito users can request GEM access after signing in."}</p>
        <div className="gem-system-table gem-system-administrator-table">
        {data.users.map(u => <div className="gem-system-row" key={u.userId}>
          <div><strong>{u.displayName}{u.userId === data.currentUserId ? " (you)" : ""}</strong><small>{u.email ?? "No verified email recorded"}</small></div>
          <div><span className={"gem-system-badge " + (u.active ? "active" : "suspended")}>{u.active ? "Active" : "Inactive"}</span>
            <small>{u.systemAdmin ? "System Administrator" : "Commissioner account"}</small>
            {u.invitationStatus === "AWAITING_FIRST_SIGN_IN" && <small>Awaiting first sign-in</small>}
            {u.invitationStatus === "ACCEPTED" && <small>First sign-in completed</small>}
            <small>{u.groupIds.map(id => groupsById.get(id) ?? "Unknown group").join(", ") || "No Commissioner assignments"}</small></div>
          <div className="gem-system-actions">
            <button style={buttonStyle} disabled={busy || !!editor} onClick={() => setEditor({kind:"user", user:u})}>Edit</button>
            {data.invitationsEnabled && u.invitationStatus === "AWAITING_FIRST_SIGN_IN" && u.active && !u.systemAdmin && u.groupIds.length > 0 && u.email && u.userId !== data.currentUserId &&
              <button style={buttonStyle} disabled={busy || !!editor} onClick={async () => {
                if (await confirmDialog({title:"Resend initial invitation", message:`Request a new temporary password email for ${u.email}? Only an unused initial invitation is eligible. The previous temporary password will no longer work.`,
                  severity:"warning",confirmText:"Resend invitation"}))
                  await save("users/" + u.userId + "/resend-invitation","POST");
              }}>Resend initial invitation</button>}
          </div>
        </div>)}
        </div>
      </section>}
      {tab === "Access Requests" && <section style={sectionStyle}>
        <h2>Access Requests</h2>
        {!data.requests.length && <p>No access requests.</p>}
        {data.requests.map(r => <div className="gem-system-row" key={r.requestId}>
          <div><strong>{r.displayName}</strong><small>{r.verifiedEmail}</small></div>
          <div><span className="gem-system-badge">{label(r.status)}</span><small>{date(r.requestedAt)}</small></div>
          <div className="gem-system-actions">
            <button style={primaryButtonStyle} disabled={busy || !!editor} onClick={() => setEditor({kind:"approve",request:r})}>Approve</button>
            {r.status === "PENDING" && <button style={buttonStyle} disabled={busy || !!editor} onClick={async () => {
              if (await confirmDialog({title:"Reject access request",message:`Reject the request from ${r.displayName}?`, confirmText:"Reject"}))
                await save("requests/" + r.requestId + "/reject","POST");
            }}>Reject</button>}
          </div>
        </div>)}
      </section>}
      {tab === "Activity" && <section style={sectionStyle}>
        <h2>Recent Activity</h2>
        {!data.recentActivity.length && <p>No changes have been recorded yet.</p>}
        {data.recentActivity.map((a,i) => <div key={i} className="gem-system-audit"><strong>{a.summary}</strong><small>{date(a.occurredAt)} · {a.actor}</small></div>)}
      </section>}
    </>}
  </div>;
}

function EditorForm({ editor,data,busy,close,save }: { editor: Editor; data: Overview; busy: boolean; close: () => void;
  save: (path: string, method: "PUT"|"POST", body?: unknown) => Promise<void> }) {
  const user = editor.kind === "user" ? editor.user : undefined;
  const group = editor.kind === "group" ? editor.group : undefined;
  const request = editor.kind === "approve" ? editor.request : undefined;
  const invite = editor.kind === "invite";
  const self = user?.userId === data.currentUserId;
  const [name,setName] = useState(user?.displayName ?? group?.displayName ?? request?.displayName ?? "");
  const [email,setEmail] = useState("");
  const [slug,setSlug] = useState(group?.slug ?? "");
  const [active,setActive] = useState(user?.active ?? true);
  const [systemAdmin,setSystemAdmin] = useState(user?.systemAdmin ?? false);
  const [groupIds,setGroupIds] = useState(user?.groupIds ?? []);
  const { confirmDialog } = useAppDialog();
  return <form className="gem-system-form gem-system-editor" style={sectionStyle} onSubmit={async e => {
    e.preventDefault();
    if (editor.kind === "group") {
      await (group ? save("groups/" + group.groupId,"PUT",{displayName:name,updatedAt:group.updatedAt}) : save("groups","POST",{displayName:name,slug}));
    } else if (invite) {
      if (!groupIds.length || !email.trim()) return;
      if (!await confirmDialog({title:"Invite Commissioner",message:`Create a Commissioner account for ${name} and request a Cognito invitation email to ${email.trim()}? This sends a real DEV email.`,
        confirmText:"Send invitation"})) return;
      await save("invitations","POST",{displayName:name,email:email.trim(),groupIds});
    } else {
      if (user && (user.systemAdmin !== systemAdmin || user.active !== active || user.groupIds.length !== groupIds.length || user.groupIds.some(id => !groupIds.includes(id)))) {
        if (!await confirmDialog({title:"Change access",message:`Update roles and access for ${name}?`,confirmText:"Save changes"})) return;
      }
      if (systemAdmin && !user?.systemAdmin && !await confirmDialog({title:"Grant System Administrator",message:"This gives access to system-wide administration and every active group. Verified MFA is required.",severity:"warning",confirmText:"Grant role"})) return;
      await (user ? save("users/"+user.userId,"PUT",{displayName:name,active,systemAdmin,groupIds,updatedAt:user.updatedAt}) :
        save("requests/"+request!.requestId+"/approve","POST",{displayName:name,systemAdmin,groupIds}));
    }
  }}>
    <h2>{editor.kind === "group" ? group ? "Edit Group" : "Add Group" : user ? "Edit Administrator" : invite ? "Invite Commissioner" : "Approve Access Request"}</h2>
    <fieldset disabled={busy} className="gem-system-fields">
      <label>Display name<input required maxLength={150} style={inputStyle} value={name} onChange={e => setName(e.target.value)}/></label>
      {editor.kind === "group" ? <>
        <label>Group slug<input required pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={63} title="Lowercase letters, numbers and hyphens" style={inputStyle} readOnly={!!group}
          value={slug} onChange={e => setSlug(e.target.value)}/></label>
        {!group && <small>A verified empty database will be assigned automatically. Activate the group when ready.</small>}
      </> : <>
        {invite ? <label>Email address<input type="email" required maxLength={128} style={inputStyle} value={email}
          onChange={e => setEmail(e.target.value)}/></label> :
          <div className="gem-system-account-email">{user?.email ?? request?.verifiedEmail}</div>}
        {user && <label className="gem-system-check"><input type="checkbox" checked={active} disabled={self} onChange={e => setActive(e.target.checked)}/> Active account</label>}
        {!invite && <label className="gem-system-check"><input type="checkbox" checked={systemAdmin} disabled={self} onChange={e => setSystemAdmin(e.target.checked)}/> System Administrator (MFA required)</label>}
        <fieldset className="gem-system-assignments"><legend>Commissioner assignments</legend>
          {data.groups.map(g => <label className="gem-system-check" key={g.groupId}><input type="checkbox" checked={groupIds.includes(g.groupId)}
            onChange={e => setGroupIds(ids => e.target.checked ? [...ids,g.groupId] : ids.filter(id => id !== g.groupId))}/>{g.displayName} ({label(g.status)})</label>)}
          {!data.groups.length && <small>No groups available.</small>}
        </fieldset>
      </>}
    </fieldset>
    <div className="gem-system-actions"><button type="button" style={buttonStyle} disabled={busy} onClick={close}>Cancel</button>
      <button type="submit" style={primaryButtonStyle} disabled={busy || !name.trim() || (!!request && !systemAdmin && !groupIds.length) || (invite && (!email.trim() || !groupIds.length))}>{request ? "Approve account" : invite ? "Review invitation" : "Save"}</button></div>
  </form>;
}
