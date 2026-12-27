import NumericInput from "../components/common/NumericInput";
import { useRef, useState, type CSSProperties, type DragEvent } from "react";
import { buttonStyle, primaryButtonStyle } from "../styles/uiStyles";
import type { useRoundGroupsPageData } from "./useRoundGroupsPageData";
import type { useRoundGroupsCommands } from "./useRoundGroupsCommands";
import type { useRoundGroupsInteractions } from "./useRoundGroupsInteractions";
import {
  formatIndex,
  formatParticipationStatus,
  getContinueLabel,
  getEligibleSortedTeesForPlayer,
  getTeeDisplayForPlayer,
  getTeeLabel,
  isScrambleRound,
  normalizeGender,
  sortPlayers,
  type UiGroup,
  type UiPlayer,
} from "./roundGroupsLogic";
import "./RoundGroupsBody.css";
import { useTouchOnly } from "../hooks/useTouchOnly";

type Props = {
  data: ReturnType<typeof useRoundGroupsPageData>;
  interactions: ReturnType<typeof useRoundGroupsInteractions>;
  commands: ReturnType<typeof useRoundGroupsCommands>;
  roundId?: string;
  readOnly: boolean;
  teamsStepRequired: boolean;
  continueDisabled: boolean;
  continueDisabledReason?: string;
  continueButtonStyle: CSSProperties;
  onNavigateIfClean: (path: string) => Promise<void>;
  onContinue: () => Promise<void>;
};

type DropTarget = { group: number | "hold"; index?: number; allowed: boolean };

export default function RoundGroupsBody({
  data, interactions, commands, roundId, readOnly, teamsStepRequired,
  continueDisabled, continueDisabledReason, continueButtonStyle, onNavigateIfClean, onContinue,
}: Props) {
  const {
    groups, readiness, roundFormat, defaultRoundTeeId, menDefaultRoundTeeId,
    setMenDefaultRoundTeeId, womenDefaultRoundTeeId, setWomenDefaultRoundTeeId, teeOptions,
  } = data;
  const {
    dirty, teeTimeStart, setTeeTimeStart, teeTimeIntervalMinutes, setTeeTimeIntervalMinutes,
    groupsStartingOnTen, setGroupsStartingOnTen, unassignedPlayers, unavailablePlayers,
    hasFemalePlayers, sortedMenDefaultTeeOptions, sortedWomenDefaultTeeOptions,
    movePlayerToGroup, moveGroupSlot, removePlayerFromGroup, movePlayerWithinGroup, updateGroupTeeTime,
    updateGroupStartingHole, generateTeeTimes, updatePlayerTee, applyDefaultTeesToPlayers,
  } = interactions;
  const { saving, handleParticipationChange, handleSave } = commands;
  const editingDisabled = readOnly || saving;
  const assignmentDisabled = editingDisabled || teamsStepRequired;
  const touchOnly = useTouchOnly();
  const draggedIdRef = useRef<number | null>(null);
  const [draggedId, setDraggedId] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const orderedGroups = [...groups].sort((a, b) => a.groupNumber - b.groupNumber);

  function clearDrag() {
    draggedIdRef.current = null;
    setDraggedId(null);
    setDropTarget(null);
  }

  function startDrag(event: DragEvent<HTMLElement>, player: UiPlayer) {
    if (assignmentDisabled || touchOnly) {
      event.preventDefault();
      return;
    }
    draggedIdRef.current = player.playerId;
    setDraggedId(player.playerId);
    event.dataTransfer.effectAllowed = "move";
    // A data payload is necessary for native drag-and-drop in Firefox.
    event.dataTransfer.setData("text/plain", String(player.playerId));
  }

  function findDraggedPlayer() {
    const id = draggedIdRef.current;
    if (id == null) return null;
    const source = groups.find(group => group.players.some(player => player.playerId === id));
    const player = source?.players.find(player => player.playerId === id) ??
      unassignedPlayers.find(item => item.playerId === id);
    return player ? { player, source } : null;
  }

  function canDrop(groupNumber: number | "hold") {
    const dragged = findDraggedPlayer();
    if (assignmentDisabled || !dragged) return false;
    if (groupNumber === "hold") return Boolean(dragged.source);
    const group = groups.find(item => item.groupNumber === groupNumber);
    return Boolean(group && (group.groupNumber === dragged.source?.groupNumber || group.players.length < 4));
  }

  function hover(event: DragEvent<HTMLElement>, group: number | "hold", index?: number) {
    if (assignmentDisabled || draggedIdRef.current == null) return;
    event.preventDefault();
    event.stopPropagation();
    const allowed = canDrop(group);
    event.dataTransfer.dropEffect = allowed ? "move" : "none";
    setDropTarget(previous => previous?.group === group && previous.index === index && previous.allowed === allowed
      ? previous : { group, index, allowed });
  }

  function leave(event: DragEvent<HTMLElement>, group: number | "hold") {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    setDropTarget(previous => previous?.group === group ? null : previous);
  }

  function drop(event: DragEvent<HTMLElement>, group: number | "hold", index?: number) {
    if (draggedIdRef.current == null) return;
    event.preventDefault();
    event.stopPropagation();
    const dragged = findDraggedPlayer();
    if (!assignmentDisabled && dragged) {
      if (group === "hold") {
        if (dragged.source) removePlayerFromGroup(dragged.player.playerId, dragged.source.groupNumber);
      } else {
        // placeGroupPlayer also verifies capacity and prevents duplicate golfer IDs.
        movePlayerToGroup(dragged.player, group, index);
      }
    }
    clearDrag();
  }

  function dropClass(group: number | "hold") {
    return dropTarget?.group === group ? dropTarget.allowed ? " gem-drop-target" : " gem-drop-blocked" : "";
  }

  function renderTeeSelector(player: UiPlayer) {
    const selectedId = player.roundTeeId ?? defaultRoundTeeId;
    if (readOnly) {
      const tee = teeOptions.find(item => item.roundTeeId === selectedId);
      return <span className="gem-player-tee" title={tee ? getTeeDisplayForPlayer(tee, player.gender) : getTeeLabel(teeOptions, selectedId)}>{tee?.teeName ?? getTeeLabel(teeOptions, selectedId)}</span>;
    }
    const eligibleTees = getEligibleSortedTeesForPlayer(teeOptions, player.gender);
    if (eligibleTees.length === 0) {
      return <span className="gem-tee-warning">No eligible tee for {normalizeGender(player.gender) === "F" ? "female" : "male"} golfer</span>;
    }
    const value = eligibleTees.some(tee => tee.roundTeeId === selectedId) ? selectedId ?? "" : "";
    const selectedTee = eligibleTees.find(tee => tee.roundTeeId === selectedId);
    return (
      <select
        className="gem-player-tee-select"
        aria-label={`Tee for ${player.playerName}`}
        title={selectedTee ? getTeeDisplayForPlayer(selectedTee, player.gender) : getTeeLabel(teeOptions, selectedId)}
        value={value}
        disabled={editingDisabled}
        onChange={event => {
          if (event.target.value !== "") updatePlayerTee(player.playerId, Number(event.target.value));
        }}
      >
        {value === "" && <option value="" disabled>Select eligible tee</option>}
        {eligibleTees.map(tee => {
          const detail = getTeeDisplayForPlayer(tee, player.gender);
          const duplicateName = eligibleTees.filter(candidate => candidate.teeName === tee.teeName).length > 1;
          return <option key={tee.roundTeeId} value={tee.roundTeeId} title={detail}>{duplicateName ? detail : tee.teeName}</option>;
        })}
      </select>
    );
  }

  function renderMoveSelect(player: UiPlayer, source?: UiGroup, index = 0, groupLength = 0) {
    return (
      <select
        className="gem-move-select"
        aria-label="Move to group"
        title={`Move ${player.playerName} to another group`}
        value=""
        disabled={assignmentDisabled || (!source && !orderedGroups.some(group => group.players.length < 4))}
        onChange={event => {
          const value = event.target.value;
          if (source && (value === "up" || value === "down")) {
            movePlayerWithinGroup(source.groupNumber, player.playerId, value);
          } else if (value !== "") {
            movePlayerToGroup(player, Number(value));
          }
        }}
      >
        <option value="" disabled>Move…</option>
        {source && <>
          <option value="up" disabled={index === 0}>Move up</option>
          <option value="down" disabled={index === groupLength - 1}>Move down</option>
        </>}
        {orderedGroups.filter(group => group.groupNumber !== source?.groupNumber).map(group => (
          <option key={group.groupNumber} value={group.groupNumber} disabled={group.players.length >= 4}>
            Group {group.groupNumber}{group.players.length >= 4 ? " (full)" : ""}
          </option>
        ))}
      </select>
    );
  }

  function renderPlayerRow(player: UiPlayer, group?: UiGroup, index = 0, groupLength = 0) {
    const groupNumber = group?.groupNumber;
    const rowTarget = dropTarget && dropTarget.group === groupNumber && dropTarget.allowed ? dropTarget.index : undefined;
    const insertClass = group && rowTarget === index ? " gem-insert-before"
      : group && rowTarget === groupLength && index === groupLength - 1 && groupLength === 4 ? " gem-insert-after" : "";
    return (
      <tr
        role="row"
        key={player.playerId}
        data-testid={`group-player-${player.playerId}`}
        className={`gem-group-player${assignmentDisabled || touchOnly ? "" : " gem-draggable"}${draggedId === player.playerId ? " gem-dragging" : ""}${insertClass}`}
        draggable={!assignmentDisabled && !touchOnly}
        onDragStart={event => startDrag(event, player)}
        onDragEnd={clearDrag}
        onDragOver={groupNumber == null ? undefined : event => {
          const bounds = event.currentTarget.getBoundingClientRect();
          hover(event, groupNumber, index + (event.clientY > bounds.top + bounds.height / 2 ? 1 : 0));
        }}
        onDrop={groupNumber == null ? undefined : event => {
          const bounds = event.currentTarget.getBoundingClientRect();
          drop(event, groupNumber, index + (event.clientY > bounds.top + bounds.height / 2 ? 1 : 0));
        }}
      >
        <td role="cell">
          <div className="gem-player-identity">
            {!assignmentDisabled && !touchOnly && <span className="gem-drag-handle" draggable={!assignmentDisabled && !touchOnly} aria-hidden="true" title="Drag golfer">⋮⋮</span>}
            {group && <span className="gem-seat-number">{index + 1}</span>}
            <strong>{player.playerName}</strong>
            <span className="gem-player-index" title="Handicap Index">{formatIndex(player.tripIndex)}</span>
          </div>
          <div className={`gem-player-controls${!readOnly && !teamsStepRequired && groupNumber != null ? " gem-assigned-controls" : ""}`}>
            {renderTeeSelector(player)}
            {!readOnly && !teamsStepRequired && renderMoveSelect(player, group, index, groupLength)}
            {!readOnly && !teamsStepRequired && groupNumber != null && (
              <button type="button" className="gem-mini-action gem-hold-action" title="Move golfer to the hold area"
                disabled={editingDisabled} onClick={() => removePlayerFromGroup(player.playerId, groupNumber)}>Hold</button>
            )}
          </div>
        </td>
      </tr>
    );
  }

  return (
    <div className="gem-group-builder">
      <section className="gem-group-settings" aria-label="Tee and tee-time settings">
        <div className="gem-group-settings-block">
          <h2>Player tees</h2>
          <div className="gem-settings-fields">
            <label>
              {hasFemalePlayers ? "Men's default tee" : "Default tee"}
              <select value={menDefaultRoundTeeId ?? ""} disabled={editingDisabled || teeOptions.length === 0}
                onChange={event => setMenDefaultRoundTeeId(event.target.value === "" ? null : Number(event.target.value))}>
                <option value="">Select default tee</option>
                {sortedMenDefaultTeeOptions.map(tee => <option key={tee.roundTeeId} value={tee.roundTeeId}>{getTeeDisplayForPlayer(tee, "M")}</option>)}
              </select>
            </label>
            {hasFemalePlayers && (
              <label>
                Women's default tee
                <select value={womenDefaultRoundTeeId ?? ""} disabled={editingDisabled || teeOptions.length === 0}
                  onChange={event => setWomenDefaultRoundTeeId(event.target.value === "" ? null : Number(event.target.value))}>
                  <option value="">Select women's default tee</option>
                  {sortedWomenDefaultTeeOptions.map(tee => <option key={tee.roundTeeId} value={tee.roundTeeId}>{getTeeDisplayForPlayer(tee, "F")}</option>)}
                </select>
              </label>
            )}
            {!readOnly && <button type="button" style={buttonStyle} onClick={applyDefaultTeesToPlayers}
              disabled={editingDisabled || menDefaultRoundTeeId == null || (hasFemalePlayers && womenDefaultRoundTeeId == null)}>
              {hasFemalePlayers ? "Apply Defaults" : "Apply to All Players"}
            </button>}
          </div>
        </div>
        <div className="gem-group-settings-block">
          <h2>Tee times</h2>
          <div className="gem-settings-fields">
            <label>First tee time
              <input type="time" value={teeTimeStart} onChange={event => setTeeTimeStart(event.target.value)} disabled={editingDisabled} />
            </label>
            <label>Interval (min)
              <NumericInput className="gem-small-number" value={teeTimeIntervalMinutes}
                onChange={event => setTeeTimeIntervalMinutes(event.target.value)} disabled={editingDisabled} />
            </label>
            <label>Groups off #10
              <NumericInput className="gem-small-number" value={groupsStartingOnTen}
                onChange={event => setGroupsStartingOnTen(event.target.value)} disabled={editingDisabled} />
            </label>
            {!readOnly && <button type="button" style={buttonStyle} disabled={editingDisabled} onClick={generateTeeTimes}>Generate Tee Times</button>}
          </div>
        </div>
      </section>

      <div className="gem-groups-workspace">
        <section
          className={`gem-hold-panel${unassignedPlayers.length ? " gem-hold-populated" : " gem-hold-empty"}${dropClass("hold")}`}
          aria-labelledby="gem-unassigned-heading"
          onDragOver={event => hover(event, "hold")}
          onDragLeave={event => leave(event, "hold")}
          onDrop={event => drop(event, "hold")}
        >
          <header className="gem-board-panel-heading">
            <h2 id="gem-unassigned-heading">Unassigned Players</h2>
            <span className="gem-count">{unassignedPlayers.length}</span>
          </header>
          {!readOnly && unassignedPlayers.length > 0 && <p className="gem-panel-hint">{teamsStepRequired ? "Assign players on the Teams page." : touchOnly ? "Use Move to assign a golfer to an open group." : "Drag a golfer to a group when a spot is available."}</p>}
          <div className="gem-hold-list">
            {unassignedPlayers.length ? (
              <table role="table" className="gem-player-table gem-hold-table" aria-label="Unassigned golfers"><tbody role="rowgroup">
                {unassignedPlayers.map(player => renderPlayerRow(player))}
              </tbody></table>
            ) : (
              <div className="gem-empty-hold">{readOnly || teamsStepRequired ? "No unassigned players." : touchOnly ? "Use Hold to free a spot in a group." : "Drop golfers here to hold"}</div>
            )}
          </div>
        </section>

        <section className="gem-groups-panel" aria-labelledby="gem-groups-heading">
          <header className="gem-board-panel-heading gem-groups-heading">
            <div>
              <h2 id="gem-groups-heading">Groups</h2>
              <p className="gem-panel-hint">
                {teamsStepRequired ? "Tee-sheet groups are derived from the paired competition teams."
                  : isScrambleRound(readiness, roundFormat) ? "Tee-sheet groups are also scramble teams."
                    : "Tee-sheet groups are also the competition groups."}
              </p>
            </div>
            <span className="gem-count">{groups.length} {groups.length === 1 ? "group" : "groups"}</span>
          </header>
          <div className="gem-group-grid">
            {orderedGroups.map((group, groupIndex) => {
              const players = sortPlayers(group.players);
              return (
                <article
                  key={group.groupNumber}
                  aria-label={`Group ${group.groupNumber}`}
                  className={`gem-group-card${dropClass(group.groupNumber)}`}
                  onDragOver={event => hover(event, group.groupNumber, players.length)}
                  onDragLeave={event => leave(event, group.groupNumber)}
                  onDrop={event => drop(event, group.groupNumber)}
                >
                  <header className="gem-group-card-header">
                    <div className="gem-card-title">
                      <h3>Group {group.groupNumber}</h3>
                      <span className={`gem-group-capacity${players.length === 4 ? " gem-group-full" : ""}`}>{players.length}/4</span>
                    </div>
                    {!readOnly && !teamsStepRequired && (
                      <div className="gem-slot-actions">
                        <button type="button" className="gem-mini-action" aria-label={`Move Group ${group.groupNumber} earlier`}
                          title="Move golfers to the previous tee-sheet slot" disabled={editingDisabled || groupIndex === 0}
                          onClick={() => moveGroupSlot(group.groupNumber, "earlier")}>↑</button>
                        <button type="button" className="gem-mini-action" aria-label={`Move Group ${group.groupNumber} later`}
                          title="Move golfers to the next tee-sheet slot" disabled={editingDisabled || groupIndex === orderedGroups.length - 1}
                          onClick={() => moveGroupSlot(group.groupNumber, "later")}>↓</button>
                      </div>
                    )}
                    <div className="gem-card-logistics">
                      <label>Tee time
                        <input type="time" aria-label={`Group ${group.groupNumber} tee time`} value={group.teeTime ?? ""}
                          disabled={editingDisabled} onChange={event => updateGroupTeeTime(group.groupNumber, event.target.value)} />
                      </label>
                      <label>Start hole
                        <select aria-label={`Group ${group.groupNumber} start hole`} value={group.startingHole ?? 1}
                          disabled={editingDisabled} onChange={event => updateGroupStartingHole(group.groupNumber, Number(event.target.value))}>
                          <option value={1}>#1</option><option value={10}>#10</option>
                        </select>
                      </label>
                    </div>
                  </header>
                  <table className="gem-player-table" aria-label={`Group ${group.groupNumber} golfers`}><tbody>
                    {players.map((player, index) => renderPlayerRow(player, group, index, players.length))}
                    {Array.from({ length: Math.max(0, 4 - players.length) }, (_, index) => (
                      <tr key={`empty-${index}`} className={`gem-empty-slot${dropTarget?.group === group.groupNumber && dropTarget.allowed && dropTarget.index === players.length && index === 0 ? " gem-insert-before" : ""}`}>
                        <td><span className="gem-seat-number">{players.length + index + 1}</span>{readOnly || teamsStepRequired ? "Open spot" : touchOnly ? "Open spot" : "Drop golfer here"}</td>
                      </tr>
                    ))}
                  </tbody></table>
                  {players.length > 0 && dropTarget?.group === group.groupNumber && !dropTarget.allowed &&
                    <div className="gem-full-message">Group is full — use the hold area first.</div>}
                </article>
              );
            })}
            {groups.length === 0 && <p className="gem-panel-hint">No groups found.</p>}
          </div>
        </section>
      </div>

      {!readOnly && unassignedPlayers.length > 0 && (
        <details className="gem-unavailable-panel gem-round-availability">
          <summary>Round Availability</summary>
          {dirty && <p className="gem-panel-hint">Save group changes before updating player availability.</p>}
          <table className="gem-unavailable-table">
            <thead><tr><th>Unassigned golfer</th><th>Action</th></tr></thead>
            <tbody>
              {unassignedPlayers.map(player => (
                <tr key={player.playerId}>
                  <td><strong>{player.playerName}</strong></td>
                  <td>
                    <div className="gem-availability-actions">
                      <button type="button" className="gem-mini-action" disabled={editingDisabled || dirty}
                        title="Player did not show up for this round"
                        onClick={() => void handleParticipationChange(player, "NO_SHOW")}>No-Show</button>
                      <button type="button" className="gem-mini-action" disabled={editingDisabled || dirty}
                        title="Player withdrew/cancelled for this round"
                        onClick={() => void handleParticipationChange(player, "WITHDRAWN")}>Withdraw</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}

      {unavailablePlayers.length > 0 && (
        <section className="gem-unavailable-panel">
          <header className="gem-board-panel-heading"><h2>Unavailable / No-Shows / Withdrawals</h2><span className="gem-count">{unavailablePlayers.length}</span></header>
          <table className="gem-unavailable-table">
            <thead><tr><th>Player</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
              {unavailablePlayers.map(player => (
                <tr key={player.playerId}>
                  <td><strong>{player.playerName}</strong><small>Index: {formatIndex(player.tripIndex)}</small></td>
                  <td>{formatParticipationStatus(player.participationStatus)}</td>
                  <td><button type="button" style={buttonStyle} disabled={editingDisabled || dirty}
                    title={dirty ? "Save group changes before marking active" : "Restore this player for this round"}
                    onClick={() => void handleParticipationChange(player, "ACTIVE")}>Mark Active</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <footer className="gem-board-footer">
        {!readOnly && <button type="button" style={primaryButtonStyle} disabled={saving || !dirty} onClick={() => void handleSave()}>
          {saving ? "Saving..." : dirty ? "Save Groups" : "Saved"}
        </button>}
        <button type="button" style={buttonStyle} disabled={saving} onClick={() => void onNavigateIfClean(`/rounds/${roundId}/tee-sheet`)}>Tee Sheet</button>
        <button type="button" style={continueButtonStyle} disabled={continueDisabled} title={continueDisabledReason} onClick={() => void onContinue()}>
          {saving ? "Saving..." : readOnly ? teamsStepRequired ? "View Teams" : "View Scores" : getContinueLabel(readiness, roundFormat)}
        </button>
      </footer>
    </div>
  );
}
