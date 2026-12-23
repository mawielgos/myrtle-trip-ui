import { useEffect, useRef, useState } from "react";
import { useAppDialog } from "../components/common/AppDialog";
import { getDailyUpdateOptions, getDailyUpdateHistory, getArchivedEmail, previewDailyUpdate, sendDailyUpdate,
  type DailyDraft, type DailyPreview, type DailyUpdateOptions, type Delivery, type ArchivedEmail } from "../api/dailyUpdateApi";
import { buttonStyle, primaryButtonStyle, sectionStyle, inputStyle, labelStyle, warningBoxStyle, errorBoxStyle, successBoxStyle } from "../styles/uiStyles";
import "./DailyUpdateEmail.css";

function errorText(error: unknown, fallback: string) {
  const value = (error as { response?: { data?: { error?: unknown } } })?.response?.data?.error;
  return typeof value === "string" ? value : fallback;
}
function dateLabel(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
}
const deliveryLabel = (d: Delivery) => d.status === "SENT" ? "Accepted by mail server"
  : d.status === "CAPTURED" ? "Test captured — not sent"
  : "Delivery uncertain — verify before retrying";

type EmailView = DailyPreview | ArchivedEmail;

function EmailViewer({ email, onClose }: { email: EmailView; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const archived = "delivery" in email;
  useEffect(() => {
    if (ref.current && !ref.current.open) ref.current.showModal();
  }, []);
  return <dialog ref={ref} className="gem-daily-viewer" aria-labelledby="gem-daily-viewer-heading" onClose={onClose}>
    <div className="gem-daily-viewer-inner">
      <header className="gem-daily-viewer-header">
        <div>
          <h2 id="gem-daily-viewer-heading">{archived ? "Archived Email" : "Full Email Preview"}</h2>
          <p><strong>Subject:</strong> {email.subject}</p>
          <p><strong>Sender:</strong> {email.sender || "Not configured"}</p>
          {archived && <p><strong>Outcome:</strong> {deliveryLabel(email.delivery)} · {new Date(email.delivery.attemptedAt).toLocaleString("en-US")}</p>}
          <details><summary>Recipients ({email.addresses.length} unique golfer email address(es))</summary>
            <ul>{email.addresses.map(address => <li key={address}>{address}</li>)}</ul>
          </details>
          <p>Publication: {new Date(email.publishedAt).toLocaleString("en-US")}</p>
          {archived && email.delivery.mode === "capture" && <p className="gem-daily-file">
            {email.delivery.captureFile ? <><strong>Local test email:</strong> {email.delivery.captureFile}</> : "The local capture file was not saved. The archived email is retained in GEM."}
          </p>}
          {!archived && email.warnings.map(warning => <p key={warning} style={warningBoxStyle}>{warning}</p>)}
        </div>
        <button style={buttonStyle} autoFocus onClick={() => ref.current?.close()}>Close</button>
      </header>
      <iframe title={archived ? "Archived email body" : "Full daily update email preview"} sandbox="" srcDoc={email.html} />
    </div>
  </dialog>;
}

export default function DailyUpdateEmail({ tripId, eventName, enabled }: { tripId: string; eventName: string; enabled: boolean }) {
  const { confirmDialog } = useAppDialog();
  const [options, setOptions] = useState<DailyUpdateOptions | null>(null);
  const [draft, setDraft] = useState<DailyDraft | null>(null);
  const [preview, setPreview] = useState<DailyPreview | null>(null);
  const [history, setHistory] = useState<Delivery[]>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [viewer, setViewer] = useState<EmailView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [reload, setReload] = useState(0);
  const [attempted, setAttempted] = useState(false);
  const sending = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    if (!enabled) {
      getDailyUpdateHistory(tripId, controller.signal).then(rows => {
        if (!controller.signal.aborted) { setHistory(rows); setHistoryLoaded(true); }
      }).catch(e => {
        if (!controller.signal.aborted) setError(errorText(e, "Unable to load delivery history."));
      });
      return () => controller.abort();
    }
    getDailyUpdateOptions(tripId, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      setOptions(value);
      setDraft({ date: value.defaultDate, subject: value.defaultSubject, notes: "",
        playerIds: value.recipients.filter(r => r.eligible).map(r => r.playerId) });
      setHistory(value.history); setHistoryLoaded(true);
    }).catch(e => {
      if (!controller.signal.aborted) setError(errorText(e, "Unable to load the daily update."));
    });
    return () => controller.abort();
  }, [tripId, reload, enabled]);

  function update(changes: Partial<DailyDraft>) {
    setDraft(current => current ? { ...current, ...changes } : current);
    setPreview(null); setAttempted(false); setError(""); setMessage("");
  }

  async function generate() {
    if (!draft || busy) return;
    setBusy(true); setPreview(null); setAttempted(false); setError(""); setMessage("");
    try { setPreview(await previewDailyUpdate(tripId, draft)); }
    catch (e) { setError(errorText(e, "Unable to generate the email preview.")); }
    finally { setBusy(false); }
  }

  async function refreshHistory() {
    try { setHistory(await getDailyUpdateHistory(tripId)); setHistoryLoaded(true); }
    catch { setError("Unable to refresh delivery history. Verify the previous attempt before sending again."); }
  }

  async function viewArchived(delivery: Delivery) {
    setBusy(true); setError("");
    try { setViewer(await getArchivedEmail(tripId, delivery.id)); }
    catch (e) { setError(errorText(e, "Unable to load the archived email.")); }
    finally { setBusy(false); }
  }

  async function send() {
    if (!preview || !draft || attempted || sending.current || preview.mode === "disabled") return;
    sending.current = true;
    setBusy(true);
    const capture = preview.mode === "capture";
    const previous = history.some(d => d.updateDate === draft.date && d.mode === preview.mode);
    try {
      const confirmed = await confirmDialog({
        title: capture ? "Capture test email?" : "Send daily update?",
        message: `${capture ? "Record a test attempt without sending mail." : "Send this exact email to the reviewed BCC recipients and an organizer copy."}\n\n${preview.subject}\n${preview.addresses.length} unique golfer email address(es).${previous ? "\n\nAn update for this date has already been attempted. Confirm only if another attempt is intended." : ""}`,
        severity: "warning",
        confirmText: capture ? "Capture Test Email" : "Send Email",
      });
      if (!confirmed) return;
      setAttempted(true); setError(""); setMessage("");
      const result = await sendDailyUpdate(tripId, preview.id, draft);
      if (result.status === "SENT") setMessage("Email accepted by the mail server. Individual delivery is not guaranteed.");
      else if (result.status === "CAPTURED") {
        setMessage("Test email captured. No email was sent.");
        if (!result.captureFile) setError("The local .eml file could not be saved. The complete email is retained in Delivery History.");
      }
      else setError("Delivery status is uncertain. Check sent mail and delivery history before trying again.");
    } catch (e) {
      setError(errorText(e, "Unable to confirm delivery. Check sent mail and delivery history before retrying."));
    } finally {
      await refreshHistory();
      setBusy(false); sending.current = false;
    }
  }

  const selected = new Set(draft?.playerIds ?? []);
  const eligible = options?.recipients.filter(r => r.eligible) ?? [];
  return <section style={{ ...sectionStyle, marginTop: 16 }} aria-labelledby="daily-update-heading">
    <h2 id="daily-update-heading" style={{ margin: "0 0 10px" }}>Daily Update Email</h2>
    <p>Publish event information first. Prepare today's results, tournament standings and tomorrow's rounds from the published information. Add your own remarks before previewing and sending.</p>
    {error && <div role="alert" style={errorBoxStyle}>{error}</div>}
    {message && <div role="status" style={successBoxStyle}>{message}</div>}
    {!enabled ? <p>Publish event information and enable the participant link to prepare a new email.</p> : !options || !draft ? (error ? <button style={buttonStyle} onClick={() => { setError(""); setReload(n => n + 1); }}>Reload Email Settings</button> : <p>Loading email settings…</p>) : <>
      <div style={warningBoxStyle}>
        {options.mode === "smtp" ? <><strong>Live email enabled.</strong> Sender: {options.sender}. Golfers are sent BCC; the sender receives a copy.</>
          : options.mode === "capture" ? <><strong>Test mode.</strong> Capture saves the email in Delivery History and creates a local .eml file without sending real email.</>
          : <><strong>Email delivery disabled.</strong> You can preview the email; live SMTP and the public participant URL must be configured before sending.</>}
      </div>
      <div className="gem-daily-fields">
        <label style={labelStyle}>Update date<input style={inputStyle} type="date" min={options.minDate} max={options.maxDate} value={draft.date} disabled={busy}
          onChange={e => update({ date: e.target.value, subject: e.target.value ? `${eventName} — ${dateLabel(e.target.value)} Update` : "" })} /></label>
        <label style={labelStyle}>Subject<input style={inputStyle} value={draft.subject} maxLength={200} disabled={busy}
          onChange={e => update({ subject: e.target.value })} /></label>
      </div>
      <label style={labelStyle}>Organizer notes<textarea style={{ ...inputStyle, minHeight: 110, resize: "vertical" }} value={draft.notes} maxLength={10000} disabled={busy}
        placeholder="Add reminders, course details, format instructions or a personal message…"
        onChange={e => update({ notes: e.target.value })} /></label>
      <div className="gem-daily-recipient-heading">
        <h3>Recipients ({selected.size} selected)</h3>
        <div className="gem-portal-actions">
          <button style={buttonStyle} disabled={busy} onClick={() => update({ playerIds: eligible.map(r => r.playerId) })}>Select All Eligible</button>
          <button style={buttonStyle} disabled={busy} onClick={() => update({ playerIds: [] })}>Clear Selection</button>
        </div>
      </div>
      <div className="gem-daily-recipient-list" role="group" aria-label="Email recipients">
        {options.recipients.length === 0 && <p>No event golfers.</p>}
        {options.recipients.map(r => <label key={r.playerId} className="gem-daily-recipient">
          <input type="checkbox" checked={selected.has(r.playerId)} disabled={!r.eligible || busy}
            onChange={e => update({ playerIds: e.target.checked ? [...draft.playerIds, r.playerId] : draft.playerIds.filter(id => id !== r.playerId) })} />
          <strong>{r.name}</strong><span>{r.email || "—"}</span>{r.reason && <small>{r.reason}</small>}
        </label>)}
      </div>
      <div className="gem-portal-actions">
        <button style={primaryButtonStyle} disabled={busy || !draft.date || !draft.subject.trim() || !selected.size} onClick={generate}>Preview Email</button>
      </div>
      {preview && <div className="gem-daily-preview">
        <div className="gem-daily-recipient-heading">
          <h3>Email Preview</h3>
          <button style={buttonStyle} disabled={busy} onClick={() => setViewer(preview)}>Open Email Preview</button>
        </div>
        <p><strong>Subject:</strong> {preview.subject}</p>
        <p><strong>Recipients:</strong> {preview.addresses.length} unique golfer email address(es){preview.selectedGolfers !== preview.addresses.length ? ` (${preview.selectedGolfers} golfers; duplicates combined)` : ""}</p>
        <details><summary>Review exact addresses</summary><ul>{preview.addresses.map(address => <li key={address}>{address}</li>)}</ul></details>
        <p>Publication: {new Date(preview.publishedAt).toLocaleString("en-US")}</p>
        {preview.warnings.map(warning => <p key={warning} style={warningBoxStyle}>{warning}</p>)}
        <iframe title="Daily update email preview" className="gem-daily-email-frame" sandbox="" srcDoc={preview.html} />
        {attempted && <p>Preview used. Check delivery history before preparing another email.</p>}
        <button style={primaryButtonStyle} disabled={busy || attempted || preview.mode === "disabled"} onClick={send}>
          {preview.mode === "capture" ? "Capture Test Email" : "Send Email"}
        </button>
      </div>}
    </>}
      <div className="gem-daily-recipient-heading">
        <h3>Delivery History</h3>
        <button style={buttonStyle} disabled={busy} onClick={refreshHistory}>Refresh History</button>
      </div>
      {history.length ? <div className="gem-daily-history">
        <table><thead><tr><th>Update date</th><th>Attempted</th><th>Golfer addresses</th><th>Outcome</th><th>Email</th></tr></thead>
          <tbody>{history.map(d => <tr key={d.id}><td>{d.updateDate}</td><td>{new Date(d.attemptedAt).toLocaleString("en-US")}</td><td>{d.recipientCount}</td><td>{deliveryLabel(d)}</td><td>
            {d.hasMessage ? <button style={buttonStyle} disabled={busy} onClick={() => viewArchived(d)}>View Email</button>
              : <small>Content not retained</small>}
          </td></tr>)}</tbody>
        </table>
      </div> : <p>{historyLoaded ? "No delivery attempts yet." : "Delivery history not loaded."}</p>}
      {viewer && <EmailViewer email={viewer} onClose={() => setViewer(null)} />}
  </section>;
}
