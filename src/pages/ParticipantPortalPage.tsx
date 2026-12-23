import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { isAxiosError } from "axios";
import { getPublishedEvent, type PublishedEvent } from "../api/participantPortalApi";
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

function ParticipantEventView({ token }: { token: string }) {
  const valid = /^[A-Za-z0-9_-]{43}$/.test(token);
  const [requestNumber, setRequestNumber] = useState(0);
  const [state, setState] = useState<ViewState>({ kind: valid ? "loading" : "unavailable" });
  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    let active = true;
    getPublishedEvent(token, controller.signal).then(event => {
      if (active) setState({ kind: "ready", event });
    }).catch(error => {
      if (active) setState({ kind: isAxiosError(error) && error.response?.status === 404 ? "unavailable" : "error" });
    });
    return () => { active = false; controller.abort(); };
  }, [token, valid, requestNumber]);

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
              <section className="gem-participant-panel">
                <h2>Round Schedule</h2>
                {state.event.rounds.length === 0 ? <p>No rounds have been published yet.</p> :
                  <div className="gem-participant-rounds">
                    {state.event.rounds.map(round => (
                      <article className="gem-participant-round" key={round.roundNumber}>
                        <div className="gem-participant-round-heading">
                          <strong>Round {round.roundNumber}</strong>
                          <span>{formatDate(round.roundDate)}</span>
                        </div>
                        <h3>{round.courseName}</h3>
                        {round.competitionLabel && <p>{round.competitionLabel}</p>}
                      </article>
                    ))}
                  </div>}
              </section>
              <p className="gem-participant-updated">Published {new Date(state.event.publishedAt).toLocaleString("en-US")}</p>
            </>
          )}
      </main>
    </div>
  );
}

export default function ParticipantPortalPage() {
  const token = useLocation().hash.slice(1);
  // Remount for a different link; never carry the previous event's view over.
  return <ParticipantEventView key={token} token={token} />;
}
