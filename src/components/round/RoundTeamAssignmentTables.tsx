import { useRef, useState, type DragEvent, type ReactNode } from "react";
import type {
  RoundTeam,
  RoundTeamPlayer,
  RoundTeeOption,
} from "../../types/round";
import {
  buttonStyle,
  formSelectStyle,
  sectionStyle,
  tdStyle,
  thStyle,
} from "../../styles/uiStyles";
import {
  getEligibleSortedTeesForPlayer,
  getPlayerTeeId,
  getTeeDisplayForPlayer,
  normalizeGender,
  sortPlayers,
  sortTeams,
} from "../../pages/roundTeamAssignmentLogic";

import { useTouchOnly } from "../../hooks/useTouchOnly";

const mutedTextStyle: React.CSSProperties = { color: "#666" };

const smallButtonStyle: React.CSSProperties = {
  ...buttonStyle,
  height: "26px",
  minHeight: "26px",
  padding: "0 6px",
  fontSize: "13px",
};

const disabledSmallButtonStyle: React.CSSProperties = {
  ...smallButtonStyle,
  color: "#888",
  background: "#eee",
  border: "1px solid #c7ccd1",
  cursor: "not-allowed",
};

const compactSectionStyle: React.CSSProperties = {
  ...sectionStyle,
  overflowX: "auto",
};

const compactTableStyle: React.CSSProperties = {
  width: "100%",
  borderCollapse: "collapse",
  minWidth: "760px",
};

const compactTeeSelectStyle: React.CSSProperties = {
  ...formSelectStyle,
  minWidth: 0,
  width: "100%",
  height: "28px",
  padding: "3px 8px",
  fontSize: "13px",
};

const assignmentButtonWrapStyle: React.CSSProperties = {
  display: "flex",
  gap: "6px",
  flexWrap: "wrap",
};

type ParticipationStatus = "ACTIVE" | "NO_SHOW" | "WITHDRAWN";

type Props = {
  teams: RoundTeam[];
  unassignedPlayers: RoundTeamPlayer[];
  inactivePlayers: RoundTeamPlayer[];
  teeOptions: RoundTeeOption[];
  defaultRoundTeeId: number | null;
  expectedTeamSize: number;
  teamStructureLocked: boolean;
  saving: boolean;
  isFinalizedRound: boolean;
  teeCorrectionsAllowed: boolean;
  tripIsLocked: boolean;
  updatePlayerTee: (scorecardId: number, roundTeeId: number) => void;
  movePlayerWithinTeam: (
    roundTeamId: number,
    scorecardId: number,
    direction: "up" | "down",
  ) => void;
  removePlayerFromTeam: (scorecardId: number, roundTeamId: number) => void;
  moveUnassignedPlayerToTeam: (
    player: RoundTeamPlayer,
    roundTeamId: number,
  ) => void;
  handleParticipationChange: (
    player: RoundTeamPlayer,
    participationStatus: ParticipationStatus,
  ) => Promise<void>;
  renderTeamExceptionControl: (team: RoundTeam) => ReactNode;
};

function formatParticipationStatus(status: string | null | undefined): string {
  if (status === "WITHDRAWN") return "Withdrawn";
  if (status === "NO_SHOW") return "No-Show";
  if (status === "ACTIVE") return "Active";
  return "Unavailable";
}

export default function RoundTeamAssignmentTables({
  teams,
  unassignedPlayers,
  inactivePlayers,
  teeOptions,
  defaultRoundTeeId,
  expectedTeamSize,
  teamStructureLocked,
  saving,
  isFinalizedRound,
  teeCorrectionsAllowed,
  tripIsLocked,
  updatePlayerTee,
  movePlayerWithinTeam,
  removePlayerFromTeam,
  moveUnassignedPlayerToTeam,
  handleParticipationChange,
  renderTeamExceptionControl,
}: Props) {
  const touchOnly = useTouchOnly();
  const dragged = useRef<{ scorecardId: number; teamId: number | null } | null>(null);
  const [dropTarget, setDropTarget] = useState<number | "hold" | null>(null);
  const locked = teamStructureLocked || saving;

  function clearDrag() {
    dragged.current = null;
    setDropTarget(null);
  }

  function startDrag(event: DragEvent<HTMLElement>, player: RoundTeamPlayer, teamId: number | null) {
    if (locked || touchOnly) {
      event.preventDefault();
      return;
    }
    dragged.current = { scorecardId: player.scorecardId, teamId };
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(player.scorecardId));
  }

  function dragHandle() {
    return !locked && !touchOnly && (
      <span className="gem-team-drag-handle" title="Drag golfer" aria-hidden="true" draggable>⋮⋮</span>
    );
  }

  function canDrop(target: RoundTeam | null) {
    const source = dragged.current;
    if (locked || !source) return false;
    if (target === null) {
      return source.teamId !== null && teams.some(team =>
        team.roundTeamId === source.teamId &&
        team.players.some(player => player.scorecardId === source.scorecardId));
    }
    return source.teamId === null &&
      target.players.length < expectedTeamSize &&
      unassignedPlayers.some(player => player.scorecardId === source.scorecardId);
  }

  function dragOver(event: DragEvent<HTMLElement>, target: RoundTeam | null) {
    if (!dragged.current) return;
    event.preventDefault();
    event.stopPropagation();
    const allowed = canDrop(target);
    event.dataTransfer.dropEffect = allowed ? "move" : "none";
    setDropTarget(allowed ? target?.roundTeamId ?? "hold" : null);
  }

  function drop(event: DragEvent<HTMLElement>, target: RoundTeam | null) {
    const source = dragged.current;
    if (!source) return;
    event.preventDefault();
    event.stopPropagation();
    if (canDrop(target)) {
      if (target === null && source.teamId !== null) {
        removePlayerFromTeam(source.scorecardId, source.teamId);
      } else if (target) {
        const player = unassignedPlayers.find((entry) => entry.scorecardId === source.scorecardId);
        if (player) moveUnassignedPlayerToTeam(player, target.roundTeamId);
      }
    }
    clearDrag();
  }

  function dragLeave(event: DragEvent<HTMLElement>, target: RoundTeam | null) {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    const leaving = target?.roundTeamId ?? "hold";
    setDropTarget(previous => previous === leaving ? null : previous);
  }

  function renderTeeControl(player: RoundTeamPlayer): ReactNode {
    const eligibleTees = getEligibleSortedTeesForPlayer(teeOptions, player);
    const selectedTeeId = getPlayerTeeId(player, defaultRoundTeeId);
    const selectedTeeIsEligible =
      selectedTeeId === "" ||
      eligibleTees.some((tee) => tee.roundTeeId === selectedTeeId);

    const selectedTee = eligibleTees.find((tee) => tee.roundTeeId === selectedTeeId);
    return (
      <div className="gem-team-tee-control">
        <select
          aria-label={`Tee for ${player.playerName}`}
          title={selectedTee ? getTeeDisplayForPlayer(selectedTee, player.gender) : undefined}
          value={selectedTeeIsEligible ? selectedTeeId : ""}
          onChange={(event) =>
            updatePlayerTee(player.scorecardId, Number(event.target.value))
          }
          style={compactTeeSelectStyle}
          disabled={
            saving ||
            teeOptions.length === 0 ||
            (isFinalizedRound && !teeCorrectionsAllowed) ||
            tripIsLocked
          }
        >
          {(!selectedTeeIsEligible || selectedTeeId === "") ? <option value="">Select tee</option> : null}
          {eligibleTees.map((tee) => {
            const detail = getTeeDisplayForPlayer(tee, player.gender);
            const duplicateName = eligibleTees.some(other => other.roundTeeId !== tee.roundTeeId && other.teeName === tee.teeName);
            return <option key={tee.roundTeeId} value={tee.roundTeeId} title={detail}>{duplicateName ? detail : tee.teeName}</option>;
          })}
        </select>
        <span className={player.teeOverride ? "gem-team-tee-override" : "gem-team-tee-default"}>
          {normalizeGender(player.gender)}{player.teeOverride ? " • Override" : " • Default"}
        </span>
      </div>
    );
  }

  function renderUnassignedPlayer(player: RoundTeamPlayer): ReactNode {
    return (
      <div key={player.scorecardId} className="gem-team-player gem-team-unassigned-player" data-testid={`team-player-${player.playerId}`}>
        <div className="gem-team-player-name" draggable={!locked && !touchOnly}
          onDragStart={event => startDrag(event, player, null)}
          onDragEnd={clearDrag}>
          {dragHandle()}
          <strong>{player.playerName}</strong>
          <span className="gem-team-index">{player.tripIndex == null ? "—" : Number(player.tripIndex).toFixed(1)}</span>
        </div>
        {renderTeeControl(player)}
        <select
          aria-label={`Assign ${player.playerName} to team`}
          style={compactTeeSelectStyle}
          value=""
          disabled={locked}
          onChange={(event) => {
            const target = teams.find((team) => team.roundTeamId === Number(event.target.value));
            if (!locked && target && target.players.length < expectedTeamSize) {
              moveUnassignedPlayerToTeam(player, target.roundTeamId);
            }
          }}
        >
          <option value="">Assign to team...</option>
          {sortTeams(teams).map((team) => (
            <option key={team.roundTeamId} value={team.roundTeamId} disabled={team.players.length >= expectedTeamSize}>
              {team.teamName}{team.players.length >= expectedTeamSize ? " (full)" : ""}
            </option>
          ))}
        </select>
        <div style={assignmentButtonWrapStyle}>
          <button type="button" style={locked ? disabledSmallButtonStyle : smallButtonStyle}
            onClick={() => void handleParticipationChange(player, "NO_SHOW")} disabled={locked}
            title="Player did not show up for this round">No-Show</button>
          <button type="button" style={locked ? disabledSmallButtonStyle : smallButtonStyle}
            onClick={() => void handleParticipationChange(player, "WITHDRAWN")} disabled={locked}
            title="Player withdrew/cancelled for this round">Withdraw</button>
        </div>
      </div>
    );
  }

  return (
    <div className="gem-team-workspace">
      <section style={sectionStyle}
        className={`gem-team-hold ${dropTarget === "hold" ? "gem-team-drop-active" : ""}`}
        onDragEnter={(event) => dragOver(event, null)}
        onDragOver={(event) => dragOver(event, null)}
        onDragLeave={(event) => dragLeave(event, null)}
        onDrop={(event) => drop(event, null)}
      >
        <div className="gem-team-section-heading">
          <h2>Unassigned Players</h2>
          <span className="gem-team-capacity">{unassignedPlayers.length}</span>
        </div>
        {(!locked || unassignedPlayers.length === 0) && (
          <div className="gem-team-empty" data-testid="team-hold-drop">
            {locked ? "No unassigned players." : touchOnly ? "Use Remove to move a golfer here, then Assign to team." : "Drop golfers here to hold"}
          </div>
        )}
        {unassignedPlayers.length > 0 && (
          <div className="gem-team-unassigned-grid">{unassignedPlayers.map(renderUnassignedPlayer)}</div>
        )}
      </section>

      {inactivePlayers.length > 0 ? (
        <section style={compactSectionStyle}>
          <h2 style={{ marginTop: 0, marginBottom: "8px" }}>
            Unavailable / No-Shows / Withdrawals
          </h2>
          <div style={{ color: "#666", fontSize: "13px", marginBottom: "10px" }}>
            These players remain on the event roster but are ignored for this
            round's teams, groups, readiness, and scoring requirements.
          </div>
          <table style={compactTableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>Player</th>
                <th style={thStyle}>Status</th>
                <th style={thStyle}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {inactivePlayers.map((player) => (
                <tr key={`inactive-${player.scorecardId}`}>
                  <td style={tdStyle}>
                    <div style={{ fontWeight: 600 }}>{player.playerName}</div>
                    <div style={{ fontSize: "11px", color: "#666" }}>
                      Index: {player.tripIndex == null ? "—" : Number(player.tripIndex).toFixed(1)}
                    </div>
                  </td>
                  <td style={tdStyle}>{formatParticipationStatus(player.participationStatus)}</td>
                  <td style={tdStyle}>
                    <button
                      type="button"
                      style={teamStructureLocked ? disabledSmallButtonStyle : smallButtonStyle}
                      onClick={() => void handleParticipationChange(player, "ACTIVE")}
                      disabled={teamStructureLocked || saving}
                    >
                      Mark Active
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      <section className="gem-team-board">
        <div className="gem-team-section-heading">
          <h2>Teams</h2>
          <span className="gem-team-capacity">{teams.length} teams</span>
        </div>
        {!locked && <p className="gem-team-help">{touchOnly ? "Tap Remove to free a team spot, then choose Assign to team in Unassigned Players. Save when finished." : "Drag golfers through Unassigned Players to change teams, or use the assignment and reorder controls. Save when finished."}</p>}
        {teams.length === 0 ? (
          <div style={mutedTextStyle}>No teams found.</div>
        ) : (
          <div className="gem-team-grid">
            {sortTeams(teams).map((team) => {
              const sortedPlayers = sortPlayers(team.players);
              const capacityClass = sortedPlayers.length === expectedTeamSize ? "gem-team-full" : sortedPlayers.length > expectedTeamSize ? "gem-team-overfull" : "gem-team-short";
              return (
                <article key={team.roundTeamId} aria-label={team.teamName}
                  className={`gem-team-card ${dropTarget === team.roundTeamId ? "gem-team-drop-active" : ""}`}
                  onDragEnter={(event) => dragOver(event, team)}
                  onDragOver={(event) => dragOver(event, team)}
                  onDragLeave={(event) => dragLeave(event, team)}
                  onDrop={(event) => drop(event, team)}
                >
                  <header className="gem-team-card-header">
                    <strong>{team.teamName}</strong>
                    <span className={`gem-team-capacity ${capacityClass}`}>{sortedPlayers.length}/{expectedTeamSize}</span>
                  </header>
                  {sortedPlayers.map((player, index) => (
                    <div className="gem-team-player" key={player.scorecardId} data-testid={`team-player-${player.playerId}`}>
                      <div className="gem-team-player-name" draggable={!locked && !touchOnly}
                        onDragStart={event => startDrag(event, player, team.roundTeamId)}
                        onDragEnd={clearDrag}>
                        {dragHandle()}
                        <span className="gem-team-index">{index + 1}</span>
                        <strong>{player.playerName}</strong>
                        <span className="gem-team-index">{player.tripIndex == null ? "—" : Number(player.tripIndex).toFixed(1)}</span>
                      </div>
                      <div className="gem-team-player-controls">
                      {renderTeeControl(player)}
                      <div className="gem-team-player-buttons" style={assignmentButtonWrapStyle}>
                        <button type="button" style={locked || index === 0 ? disabledSmallButtonStyle : smallButtonStyle}
                          onClick={() => movePlayerWithinTeam(team.roundTeamId, player.scorecardId, "up")}
                          disabled={locked || index === 0} aria-label="Up" title="Move up">↑</button>
                        <button type="button" style={locked || index === sortedPlayers.length - 1 ? disabledSmallButtonStyle : smallButtonStyle}
                          onClick={() => movePlayerWithinTeam(team.roundTeamId, player.scorecardId, "down")}
                          disabled={locked || index === sortedPlayers.length - 1} aria-label="Down" title="Move down">↓</button>
                        <button type="button" style={locked ? disabledSmallButtonStyle : smallButtonStyle}
                          onClick={() => removePlayerFromTeam(player.scorecardId, team.roundTeamId)}
                          disabled={locked} title="Move to Unassigned Players">Remove</button>
                      </div>
                      </div>
                    </div>
                  ))}
                  {sortedPlayers.length < expectedTeamSize && <div className="gem-team-empty">{locked ? "Unfilled team spots" : touchOnly ? "Open spot" : "Drop golfer here"}</div>}
                  {sortedPlayers.length > 0 && <div className="gem-team-exception">{renderTeamExceptionControl(team)}</div>}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
