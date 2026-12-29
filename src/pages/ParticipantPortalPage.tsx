import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { isAxiosError } from "axios";
import { getPublishedEvent, type PublishedEvent } from "../api/participantPortalApi";
import ParticipantPublishedContent, { type PortalNavigation } from "./ParticipantPublishedContent";
import "./ParticipantPortal.css";

function formatDate(date: string) {
  return new Date(`${date}T00:00:00`).toLocaleDateString("en-US", {
    weekday: "short", month: "short", day: "numeric", year: "numeric",
  });
}

function eventDates(event: PublishedEvent) {
  if (event.startDate && event.endDate && event.startDate !== event.endDate) {
    return `${formatDate(event.startDate)} – ${formatDate(event.endDate)}`;
  }
  const date = event.startDate || event.endDate;
  return date ? formatDate(date) : "";
}

type ViewState =
  | { kind: "loading" }
  | { kind: "unavailable" }
  | { kind: "error" }
  | { kind: "ready"; event: PublishedEvent };

function ParticipantEventView({ token, groupSlug, secure }: { token: string; groupSlug?: string; secure: boolean }) {
  const valid = /^[A-Za-z0-9_-]{43}$/.test(token) && (!secure || /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(groupSlug || ""));
  const [requestNumber, setRequestNumber] = useState(0);
  const [navigation, setNavigation] = useState<PortalNavigation>({ view: "schedule" });
  const [state, setState] = useState<ViewState>({ kind: valid ? "loading" : "unavailable" });
  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    let active = true;
    (secure ? getPublishedEvent(token, controller.signal, groupSlug) : getPublishedEvent(token, controller.signal)).then(event => {
      if (active) setState({ kind: "ready", event });
    }).catch(error => {
      if (active) setState({ kind: isAxiosError(error) && error.response?.status === 404 ? "unavailable" : "error" });
    });
    return () => { active = false; controller.abort(); };
  }, [token, groupSlug, secure, valid, requestNumber]);

  function refresh() {
    setState({ kind: "loading" });
    setRequestNumber(n => n + 1);
  }

  return (
    <div className="gem-participant-portal">
      <header className="gem-participant-header">
        <div className="gem-participant-header-inner">
          <span className="gem-participant-logo" aria-hidden="true">GEM</span>
          <span>Golf Event Manager</span>
        </div>
      </header>
      <main className="gem-participant-main">
        {secure && <p role="status" style={{background: "#ffe3a3", color: "#713b05", padding: 10, fontWeight: 700}}>SECURE DEV · Participant preview</p>}
        {state.kind === "loading" ? <p role="status">Loading event information…</p> :
          state.kind === "unavailable" ? (
            <section className="gem-participant-panel">
              <h1>Event link unavailable</h1>
              <p>Ask your event organizer for the current participant link.</p>
            </section>
          ) : state.kind === "error" ? (
            <section className="gem-participant-panel">
              <h1>Unable to load event</h1>
              <p>Please check your connection and try again.</p>
              <button onClick={refresh}>Try again</button>
            </section>
          ) : (
            <>
              <div className="gem-participant-title">
                <div>
                  <h1>{state.event.eventName}</h1>
                  <p>{eventDates(state.event)}</p>
                </div>
                <button onClick={refresh}>Refresh</button>
              </div>
              <ParticipantPublishedContent event={state.event} navigation={navigation}
                onNavigate={setNavigation} formatDate={formatDate} />
              <p className="gem-participant-updated">Published {new Date(state.event.publishedAt).toLocaleString("en-US")}</p>
            </>
          )}
      </main>
    </div>
  );
}

export default function ParticipantPortalPage({ secure = false }: { secure?: boolean } = {}) {
  const location = useLocation();
  const token = location.hash.slice(1);
  const groups = new URLSearchParams(location.search).getAll("group");
  const groupSlug = secure && groups.length === 1 ? groups[0] : undefined;
  // Remount for a different link or group; never carry a previous event over.
  return <ParticipantEventView key={JSON.stringify([groupSlug, token])} token={token} groupSlug={groupSlug} secure={secure} />;
}
