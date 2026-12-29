import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import PageHeader from "../components/common/PageHeader";
import TripDetailButton from "../components/common/TripDetailButton";
import { useAppDialog } from "../components/common/AppDialog";
import { getPortalSettings, updatePortalSettings, type ParticipantPortalSettings } from "../api/participantPortalApi";
import { buttonStyle, primaryButtonStyle, dangerButtonStyle, sectionStyle, pageContainerWideStyle, inputStyle, labelStyle, warningBoxStyle, errorBoxStyle, successBoxStyle } from "../styles/uiStyles";
import "./ParticipantPortal.css";
import DailyUpdateEmail from "./DailyUpdateEmail";

type Action = "publish" | "replace-link" | "disable";

function Communications({ tripId, groupSlug }: { tripId: string; groupSlug?: string }) {
  const [settings, setSettings] = useState<ParticipantPortalSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [reload, setReload] = useState(0);
  const linkRef = useRef<HTMLInputElement>(null);
  const { confirmDialog } = useAppDialog();

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    getPortalSettings(tripId, controller.signal).then(value => {
      if (active) setSettings(value);
    }).catch(() => {
      if (active) setError("Unable to load participant portal settings.");
    });
    return () => { active = false; controller.abort(); };
  }, [tripId, reload]);

  const url = settings?.accessToken
    ? new URL(`/participant${groupSlug ? `?group=${encodeURIComponent(groupSlug)}` : ""}#${settings.accessToken}`, window.location.origin).href
    : "";

  async function change(action: Action) {
    if (busy) return;
    if (action !== "publish") {
      const confirmed = await confirmDialog({
        title: action === "disable" ? "Disable participant link?" : "Replace participant link?",
        message: action === "disable"
          ? "The existing link will stop working. Publishing again will create a new link."
          : "The old link will stop working immediately. Share the new link with your golfers. Published event information will not change.",
        severity: "warning",
        confirmText: action === "disable" ? "Disable Link" : "Replace Link",
      });
      if (!confirmed) return;
    }
    setBusy(true); setError(""); setMessage("");
    try {
      setSettings(await updatePortalSettings(tripId, action));
      setMessage(action === "publish" ? "Event information published." :
        action === "replace-link" ? "New link created. The previous link is no longer valid." :
        "Participant access disabled.");
    } catch {
      setSettings(null); setError("Unable to update portal settings. Reload settings to verify the current link before continuing.");
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setMessage("Participant link copied.");
    } catch {
      linkRef.current?.focus();
      linkRef.current?.select();
      setMessage("Link selected. Copy it using your browser or device.");
    }
  }

  return (
    <div style={pageContainerWideStyle} className="gem-page-container">
      <PageHeader title="Communications" subtitle={settings?.eventName} actions={<TripDetailButton tripId={tripId} />} />
      {error && <div role="alert" style={{ ...errorBoxStyle, marginBottom: 16 }}>{error}</div>}
      {message && <div role="status" style={{ ...successBoxStyle, marginBottom: 16 }}>{message}</div>}
      <section style={sectionStyle}>
        <h2 style={{ margin: "0 0 10px" }}>Participant Portal</h2>
        <p>Golfers use one shared link to view published event information without signing in. Anyone who receives the link can view it.</p>
        {!settings ? (
          error ? <button style={buttonStyle} onClick={() => { setError(""); setReload(n => n + 1); }}>Reload Settings</button> : <p role="status">Loading settings…</p>
        ) : (
          <>
            <p><strong>Status:</strong> {settings.archived ? "Unavailable — event archived" : settings.enabled ? "Published · Link enabled" : "Not accessible"}</p>
            {settings.publishedAt && <p>Last published: {new Date(settings.publishedAt).toLocaleString("en-US")}</p>}
            <p>Publish the schedule, ready tee sheets, finalized round results and winnings, and tournament standings through finalized rounds. Unfinished scores are not published. Changes remain private until you publish again.</p>
            <div className="gem-portal-actions">
              <button style={primaryButtonStyle} disabled={busy || settings.archived} onClick={() => change("publish")}>
                {settings.enabled ? "Republish Event Information" : "Publish Event Information"}
              </button>
            </div>
            {url && (
              <div className="gem-portal-message">
                <label htmlFor="participant-link" style={labelStyle}>Participant Link</label>
                <div className="gem-portal-link-row">
                  <input id="participant-link" ref={linkRef} readOnly style={{ ...inputStyle, height: 44 }} value={url} />
                  <button style={buttonStyle} disabled={busy} onClick={copyLink}>Copy Link</button>
                  {busy ? null : <a style={{ ...buttonStyle, minHeight: 44 }} href={url} target="_blank" rel="noopener noreferrer">Open Preview</a>}
                </div>
              </div>
            )}
            {settings.hasLink && <div className="gem-portal-actions">
              {!settings.archived && <button style={buttonStyle} disabled={busy} onClick={() => change("replace-link")}>Replace Link</button>}
              <button style={dangerButtonStyle} disabled={busy} onClick={() => change("disable")}>Disable Link</button>
            </div>}
          </>
        )}
      </section>
      <div style={warningBoxStyle}>
        <strong>Development preview only.</strong> This link uses your current GEM address. Do not expose the existing administrator application to the internet or distribute the link to golfers yet.
      </div>
      {groupSlug && <p>Daily update email is not enabled in Secure DEV yet.</p>}
      {!groupSlug && settings && <DailyUpdateEmail key={`${settings.publishedAt}:${settings.accessToken}:${settings.enabled}`} tripId={tripId} eventName={settings.eventName} enabled={settings.enabled} />}
    </div>
  );
}

export default function TripCommunicationsPage({ groupSlug }: { groupSlug?: string } = {}) {
  const { tripId } = useParams();
  return tripId ? <Communications key={`${groupSlug || "offline"}:${tripId}`} tripId={tripId} groupSlug={groupSlug} /> : null;
}
