import { useId, useState } from "react";
import type { PublishedEvent, PublishedGroup, PublishedRound, PublishedRoundDetail, PublishedStanding } from "../api/participantPortalApi";

type View = "schedule" | "tees" | "results" | "standings";
export type PortalNavigation = { view: View; roundNumber?: number };

const sections: { view: View; label: string }[] = [
  { view: "schedule", label: "Schedule" },
  { view: "tees", label: "Tee Sheets" },
  { view: "results", label: "Results" },
  { view: "standings", label: "Standings" },
];

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const number = (value: number | null | undefined) => value ?? "—";
const relative = (value: number | null) => value == null ? "—" : value === 0 ? "E" : value > 0 ? `+${value}` : value;
const place = (value: number | null, ranks: (number | null)[]) =>
  value == null ? "—" : ranks.filter(rank => rank === value).length > 1 ? `T${value}` : value;

function timeLabel(value: string) {
  const [hours, minutes] = value.split(":").map(Number);
  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${hours < 12 ? "AM" : "PM"}`;
}

function groupStartLabel(group: PublishedGroup, finalized: boolean) {
  const time = group.teeTime ? timeLabel(group.teeTime) : finalized ? "Tee time not recorded" : "Tee time TBD";
  if (group.startingHole != null) return `${time} · Hole ${group.startingHole}`;
  // No artificial hole number when logistics were never saved. If a tee
  // time exists, explicitly tell golfers the start hole is still unknown.
  return group.teeTime ? `${time} · ${finalized ? "Start hole not recorded" : "Start hole TBD"}` : time;
}

function RoundSelector({ rounds, chosen, onChange, formatDate, label }: {
  rounds: PublishedRound[];
  chosen: number;
  onChange: (roundNumber: number) => void;
  formatDate: (date: string) => string;
  label: string;
}) {
  return (
    <label className="gem-participant-select">
      <span>{label}</span>
      <select value={chosen} onChange={e => onChange(Number(e.target.value))}>
        {rounds.map(r => <option key={r.roundNumber} value={r.roundNumber}>
          Round {r.roundNumber} · {formatDate(r.roundDate)} · {r.courseName}
        </option>)}
      </select>
    </label>
  );
}

function TeeSheet({ detail }: { detail: PublishedRoundDetail }) {
  return (
    <>
      <p className="gem-participant-handicap-legend">
        <strong>CH</strong> = Course Handicap · <strong>PH</strong> = Playing Handicap
      </p>
      <div className="gem-participant-rounds">
        {detail.groups.map(group => {
          const firstTeam = group.players[0]?.teamName;
          const sharedTeam = firstTeam && group.players.every(p => p.teamName === firstTeam) ? firstTeam : null;
          return (
            <article className="gem-participant-round gem-participant-group" key={group.groupNumber}>
              <div className="gem-participant-group-header">
                <h3>Group {group.groupNumber}{sharedTeam && <span className="gem-participant-group-team"> · {sharedTeam}</span>}</h3>
                <strong>{groupStartLabel(group, detail.finalized)}</strong>
              </div>
              <div className="gem-participant-table-scroll">
                <table className="gem-participant-table gem-participant-tee-table" aria-label={`Group ${group.groupNumber} golfers`}>
                  <thead><tr><th scope="col">Golfer</th><th scope="col">Tee</th><th scope="col">CH</th><th scope="col">PH</th></tr></thead>
                  <tbody>{group.players.map((p, i) => <tr key={i}>
                    <th scope="row">{p.name}{!sharedTeam && p.teamName && <small>{p.teamName}</small>}</th>
                    <td>{p.teeName}</td><td>{number(p.courseHandicap)}</td><td>{number(p.playingHandicap)}</td>
                  </tr>)}</tbody>
                </table>
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}

function PrizeMoney({ winnings }: { winnings: PublishedRoundDetail["winnings"] }) {
  // Competition labels are not necessarily identical to the results headings.
  // Summarize the published payout records directly, without inferring team
  // membership or recalculating any prizes.
  const competitions = new Map<string, Map<number, string[]>>();
  for (const w of winnings) {
    let amounts = competitions.get(w.competition);
    if (!amounts) {
      amounts = new Map();
      competitions.set(w.competition, amounts);
    }
    const names = amounts.get(w.amount) ?? [];
    names.push(w.playerName);
    amounts.set(w.amount, names);
  }

  return (
    <section>
      <div className="gem-participant-prize-heading">
        <h3>Prize Money Won</h3>
        <p>Round total: <strong>{currency.format(winnings.reduce((sum, w) => sum + w.amount, 0))}</strong></p>
      </div>
      <div className="gem-participant-table-scroll">
        <table className="gem-participant-table gem-participant-prize-table" aria-label="Round winnings">
          <thead><tr><th scope="col">Golfer(s)</th><th scope="col">Won each</th></tr></thead>
          {Array.from(competitions, ([competition, amounts]) =>
            <tbody key={competition}>
              <tr><th scope="rowgroup" colSpan={2} className="gem-participant-prize-competition">{competition}</th></tr>
              {Array.from(amounts, ([amount, names]) => (
                <tr key={amount}>
                  <td>{names.join(", ")}</td>
                  <td className="gem-participant-total">{currency.format(amount)}</td>
                </tr>
              ))}
            </tbody>
          )}
        </table>
      </div>
    </section>
  );
}

function Results({ detail }: { detail: PublishedRoundDetail }) {
  return (
    <div className="gem-participant-result-list">
      {detail.results.map((competition, i) => (
        <section key={i}>
          <h3>{competition.name}</h3>
          <div className="gem-participant-table-scroll">
            <table className="gem-participant-table" aria-label={competition.name}>
              <thead><tr><th scope="col">Place</th><th scope="col">Golfer / Team</th><th scope="col">{competition.scoreLabel}</th></tr></thead>
              <tbody>{competition.rows.map((r, j) => (
                <tr key={j}>
                  <td>{place(r.place, competition.rows.map(row => row.place))}</td>
                  <th scope="row">{r.name}{r.members.length > 0 && <small>{r.members.join(" / ")}</small>}</th>
                  <td className="gem-participant-total">{number(r.total)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          {!competition.rows.length && <p>No results available for this competition.</p>}
        </section>
      ))}
      {detail.winnings.length > 0 && <PrizeMoney winnings={detail.winnings} />}
    </div>
  );
}

function Leaderboard({ standing }: { standing: PublishedStanding }) {
  const [showRoundScores, setShowRoundScores] = useState(false);
  const tableId = useId();
  const rounds = Array.from(new Set(standing.rows.flatMap(row => row.rounds.map(r => r.roundNumber)))).sort((a, b) => a - b);
  return (
    <section className="gem-participant-leaderboard">
      <h3>{standing.name}</h3>
      <p className="gem-participant-status-line">{standing.finalLeaderboard ? "Final leaderboard" :
        `Through ${standing.completedRounds} of ${standing.requiredRounds} rounds`}</p>
      {!standing.finalLeaderboard && <p>Winnings will be shown when the tournament is complete.</p>}
      <p className="gem-participant-status-line">Positions are based on total strokes. To Par uses each golfer’s saved tee par.</p>
      {rounds.length > 0 && <button type="button" className="gem-participant-round-toggle"
        aria-expanded={showRoundScores} aria-controls={tableId}
        onClick={() => setShowRoundScores(value => !value)}>
        {showRoundScores ? "Hide round scores" : "Show round scores"}
      </button>}
      {showRoundScores && <p className="gem-participant-round-scroll-hint">Swipe across the table to see all scores.</p>}
      <div className="gem-participant-table-scroll" tabIndex={0} role="region" aria-label={`${standing.name} leaderboard`}>
        <table id={tableId} className={`gem-participant-table gem-participant-standings-table${showRoundScores ? " gem-participant-standings-expanded" : ""}`}>
          <thead><tr>
            <th scope="col">Pos</th><th scope="col">Golfer</th>
            {rounds.map(round => <th scope="col" key={round} className="gem-participant-round-score">Rd {round}</th>)}
            <th scope="col">Total</th><th scope="col">To Par</th>
            {standing.finalLeaderboard && <th scope="col">Won</th>}
          </tr></thead>
          <tbody>{standing.rows.map((row, i) => <tr key={i}>
            <td>{place(row.position, standing.rows.map(r => r.position))}</td>
            <th scope="row">{row.name}</th>
            {rounds.map(round => <td key={round} className="gem-participant-round-score">{number(row.rounds.find(r => r.roundNumber === round)?.score)}</td>)}
            <td className="gem-participant-total">{number(row.total)}</td>
            <td className={row.toPar != null && row.toPar < 0 ? "gem-participant-under-par" : ""}>{relative(row.toPar)}</td>
            {standing.finalLeaderboard && <td>{row.winnings == null ? "—" : currency.format(row.winnings)}</td>}
          </tr>)}</tbody>
        </table>
      </div>
    </section>
  );
}

export default function ParticipantPublishedContent({ event, navigation, onNavigate, formatDate }: {
  event: PublishedEvent;
  navigation: PortalNavigation;
  onNavigate: (navigation: PortalNavigation) => void;
  formatDate: (date: string) => string;
}) {
  const details = event.content?.roundDetails ?? [];
  const standings = event.content?.standings ?? [];
  const byRound = new Map(details.map(round => [round.roundNumber, round]));
  const nextRound = details.length ? event.rounds.find(r => !byRound.get(r.roundNumber)?.finalized)?.roundNumber : undefined;
  const hasTeeSheet = (r: PublishedRound) => (byRound.get(r.roundNumber)?.groups.length ?? 0) > 0;
  const hasResults = (r: PublishedRound) => {
    const detail = byRound.get(r.roundNumber);
    return detail?.finalized && (detail.results.length > 0 || detail.winnings.length > 0);
  };
  const teeRounds = event.rounds.filter(hasTeeSheet);
  const resultRounds = event.rounds.filter(hasResults);
  const available = navigation.view === "tees" ? teeRounds : resultRounds;
  const preferred = navigation.view === "tees" ? teeRounds.find(r => !byRound.get(r.roundNumber)?.finalized) :
    undefined;
  const current = available.find(r => r.roundNumber === navigation.roundNumber) ??
    preferred ?? available[available.length - 1];
  const currentDetail = current && byRound.get(current.roundNumber);

  return (
    <>
      <nav className="gem-participant-section-nav" aria-label="Participant information">
        {sections.map(s => <button key={s.view} type="button" aria-pressed={navigation.view === s.view}
          onClick={() => onNavigate({ view: s.view })}>{s.label}</button>)}
      </nav>
      {navigation.view === "schedule" && <section className="gem-participant-panel">
        <h2>Round Schedule</h2>
        {!event.rounds.length ? <p>No rounds have been published yet.</p> :
          <div className="gem-participant-rounds">
            {event.rounds.map(round => (
              <article className="gem-participant-round" key={round.roundNumber}>
                <div className="gem-participant-round-heading">
                  <strong>Round {round.roundNumber}</strong><span>{formatDate(round.roundDate)}</span>
                </div>
                <h3>{round.courseName}</h3>
                {round.competitionLabel && <p>{round.competitionLabel}</p>}
                {byRound.get(round.roundNumber)?.finalized ? <p className="gem-participant-complete">Complete</p> :
                  nextRound === round.roundNumber ? <p className="gem-participant-next">Next Round</p> : null}
                {(hasTeeSheet(round) || hasResults(round)) && <div className="gem-participant-round-actions">
                  {hasTeeSheet(round) && <button type="button" onClick={() => onNavigate({ view: "tees", roundNumber: round.roundNumber })}>Tee Sheet</button>}
                  {hasResults(round) && <button type="button" onClick={() => onNavigate({ view: "results", roundNumber: round.roundNumber })}>Results</button>}
                </div>}
              </article>
            ))}
          </div>}
      </section>}
      {(navigation.view === "tees" || navigation.view === "results") && <section className="gem-participant-panel">
        <h2>{navigation.view === "tees" ? "Tee Sheets" : "Round Results"}</h2>
        {current && currentDetail ? <>
          <RoundSelector rounds={available} chosen={current.roundNumber}
            onChange={roundNumber => onNavigate({ view: navigation.view, roundNumber })}
            formatDate={formatDate} label={navigation.view === "tees" ? "Tee sheet round" : "Results round"} />
          <div className="gem-participant-round-context">
            <h3>{current.courseName}</h3>
            <p>{formatDate(current.roundDate)} · {current.competitionLabel}</p>
          </div>
          {navigation.view === "tees" ? <TeeSheet detail={currentDetail} /> : <Results detail={currentDetail} />}
        </> : <p>{navigation.view === "tees" ? "No tee sheets have been published yet." : "No finalized round results have been published yet."}</p>}
      </section>}
      {navigation.view === "standings" && <section className="gem-participant-panel">
        <h2>Tournament Standings</h2>
        {standings.length ? standings.map((s, i) => <Leaderboard standing={s} key={i} />) :
          <p>No tournament standings have been published yet.</p>}
      </section>}
    </>
  );
}
