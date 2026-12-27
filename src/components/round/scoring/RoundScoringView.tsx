import React, { useRef } from "react";
import type { RoundScoringPresentation } from "../../../hooks/useRoundScoringPresentation";
import type { ScoringLayout } from "../../../pages/roundScoringPresentationLogic";
import type { RoundStatus, RoundTeeOption, ScrambleScoreEntryMode } from "../../../types/round";
import { buttonStyle, errorBoxStyle, pageContainerWideStyle, primaryButtonStyle, successBoxStyle, warningBoxStyle } from "../../../styles/uiStyles";
import PageHeader from "../../common/PageHeader";
import TripDetailButton from "../../common/TripDetailButton";
import RoundCorrectionHistoryPanel from "../../RoundCorrectionHistoryPanel";
import RoundProgressBar from "../RoundProgressBar";
import { hasPendingScoringTee, type ScoreRow } from "../../../pages/roundScoringLogic";
import { summarizeHoleProfiles, sumKnownPars } from "../../../utils/holeProfiles";
import type { ScrambleTeamRow } from "../../../pages/roundScrambleScoringLogic";
import RoundScoringActionPanel from "./RoundScoringActionPanel";
import RoundScrambleScoringSection from "./RoundScrambleScoringSection";
import RoundPlayerScoringSection from "./RoundPlayerScoringSection";

type Props = {
  presentation: RoundScoringPresentation;
  status: RoundStatus; eventRoundNumber: number | null; rows: ScoreRow[]; scrambleRows: ScrambleTeamRow[]; scrambleEntryMode: ScrambleScoreEntryMode; teeOptions: RoundTeeOption[]; defaultRoundTeeId: number | null;
  message: string | null; error: string | null; viewOnlyMode: boolean; roundLockedByCompleteTrip: boolean; tripCorrectionMode: boolean; scoringReadOnly: boolean; isScramble: boolean; canFinalize: boolean; hasIncompleteScorecards: boolean; readinessBlocksScoring: boolean;
  saving: boolean; finalizing: boolean; refreshingHandicaps: boolean; saveDisabled: boolean; finalizeDisabled: boolean; refreshHandicapsDisabled: boolean; showSaveButton: boolean; hasChanges: boolean; saveButtonLabel: string;
  confirmIfNeeded: () => Promise<boolean>; navigateIfConfirmed: (path: string) => Promise<void>; loadPage: (roundId: number) => Promise<void>; handleSaveScores: () => Promise<void>; handleRefreshHandicaps: () => Promise<void>; handleFinalizeRound: () => Promise<void>;
  setInputRef: (rowId: number, holeIndex: number, element: HTMLInputElement | null, prefix?: string) => void; handlePlayerHoleChange: (scorecardId: number, holeIndex: number, value: string) => void; handleScrambleHoleChange: (roundTeamId: number, holeIndex: number, value: string) => void; handleHoleKeyDown: (event: React.KeyboardEvent<HTMLInputElement>, rowId: number, holeIndex: number, currentValue: string, prefix?: string) => void;
  updateScrambleTotal: (roundTeamId: number, value: string) => void; updateScrambleMode: (mode: ScrambleScoreEntryMode) => void; updateTee: (scorecardId: number, roundTeeId: number) => void; updateWithdrawalStatus: (scorecardId: number, withdrawalHoleNumber: number | null) => void; markRowWithdrawn: (scorecardId: number) => void;
};

function formatEventRoundLabel(roundNumber?: number | null, fallbackRoundId?: number | null): string {
  if (typeof roundNumber === "number" && Number.isFinite(roundNumber)) return `Round ${roundNumber}`;
  if (typeof fallbackRoundId === "number" && Number.isFinite(fallbackRoundId)) return `Round ${fallbackRoundId}`;
  return "Round";
}

export default function RoundScoringView(props: Props) {
  const { status, eventRoundNumber, rows, scrambleRows, scrambleEntryMode, teeOptions, defaultRoundTeeId, message, error, viewOnlyMode, roundLockedByCompleteTrip, tripCorrectionMode, scoringReadOnly, isScramble, canFinalize, hasIncompleteScorecards, readinessBlocksScoring, saving, finalizing, refreshingHandicaps, saveDisabled, finalizeDisabled, refreshHandicapsDisabled, showSaveButton, hasChanges, saveButtonLabel, confirmIfNeeded, navigateIfConfirmed, loadPage, handleSaveScores, handleRefreshHandicaps, handleFinalizeRound, setInputRef, handlePlayerHoleChange, handleScrambleHoleChange, handleHoleKeyDown, updateScrambleTotal, updateScrambleMode, updateTee, updateWithdrawalStatus, markRowWithdrawn } = props;
  const { presentation } = props;
  const { layout, adaptive, allowLayoutSwitch, setLayout, scopes, selectedKey, setScope, visibleRows, visibleScrambleRows } = presentation;
  const holeEntry = !isScramble || scrambleEntryMode === "HOLES";
  const cardLayout = holeEntry && layout === "scorecards";
  const visibleCount = isScramble ? visibleScrambleRows.length : visibleRows.length;
  const showToolbar = holeEntry && adaptive && (isScramble ? scrambleRows.length : rows.length) > 0 &&
    (showSaveButton || allowLayoutSwitch || (cardLayout && (scopes.length > 1 || visibleCount > 1)));
  const scoringAnchor = useRef<HTMLDivElement>(null);
  function returnToScoringToolbar() {
    const anchor = scoringAnchor.current;
    if (anchor && anchor.getBoundingClientRect().top < 0) anchor.scrollIntoView({ block: "start" });
  }
  const { common: headerHoles, mixed: mixedHoleProfiles } = summarizeHoleProfiles(
    Array.from({ length: 18 }, (_, index) => index + 1),
    rows.map(row => hasPendingScoringTee(row) ? [] : row.holeMeta),
  );
  const frontNineParTotal = sumKnownPars(headerHoles.slice(0, 9));
  const backNineParTotal = sumKnownPars(headerHoles.slice(9, 18));
  const totalParTotal = sumKnownPars(headerHoles);
  const scrambleTeamSize = status.scrambleTeamSize === 2 || status.scrambleTeamSize === 3 || status.scrambleTeamSize === 4 ? status.scrambleTeamSize : 4;
  const scrambleGameLabel = `${scrambleTeamSize}-Person Scramble`;
  const scrambleModeLabel = scrambleEntryMode === "TOTAL" ? "Scoring Mode: Total Team Score" : "Scoring Mode: Hole-by-Hole";
  const eventRoundLabel = formatEventRoundLabel(eventRoundNumber, status.roundId);
  const actionProps = { format: status.format, scoringReadOnly, finalized: status.finalized, canFinalize, hasIncompleteScorecards, isScramble, readinessBlocksScoring, showSaveButton, saveDisabled, saveButtonLabel, saving, refreshHandicapsDisabled, refreshingHandicaps, hasChanges, finalizeDisabled, finalizing, handleSaveScores, handleRefreshHandicaps, handleFinalizeRound };
  return (
    <div style={pageContainerWideStyle} className={`gem-workflow gem-round-scoring${cardLayout ? " gem-scorecards" : ""}`}>
      <PageHeader title="Round Scoring" subtitle={`${eventRoundLabel}${status.courseName ? ` • ${status.courseName}` : ""}${status.teeName ? ` • ${mixedHoleProfiles ? "Default tee: " : ""}${status.teeName}` : ""}${status.roundDate ? ` • ${status.roundDate}` : ""}`} actions={<>
        <TripDetailButton tripId={status.tripId} onBeforeNavigate={confirmIfNeeded} />
        <button type="button" style={buttonStyle} onClick={() => void navigateIfConfirmed(`/rounds/${status.roundId}/results`)}>Results</button>
        <button type="button" style={primaryButtonStyle} onClick={() => void loadPage(status.roundId)}>Refresh</button>
      </>} />
      <RoundProgressBar roundId={status.roundId} currentStep="scoring" format={status.format} finalized={status.finalized} />
      {viewOnlyMode ? <div style={warningBoxStyle}>Scores are shown in read-only mode. Use Edit Corrections from Round Results if you need to make post-finalization changes.</div> : roundLockedByCompleteTrip ? <div style={warningBoxStyle}>Event is complete and locked. Enter Correction Mode from Event Detail before changing scores or tees.</div> : status.finalized ? <div style={warningBoxStyle}>{tripCorrectionMode ? "Correction Mode is enabled. Changes will recalculate round results, standings, and payouts." : "This round is finalized. Saved changes will be treated as score corrections."}</div> : null}
      {message ? <div style={successBoxStyle}>{message}</div> : null}
      {error ? <div style={errorBoxStyle}>{error}</div> : null}
      <RoundScoringActionPanel location="top" {...actionProps} />
      {showToolbar && (
        <>
          <div ref={scoringAnchor} />
          <div className="gem-mobile-score-jump">
            {allowLayoutSwitch && <label className="gem-scoring-layout-control">Layout
              <select aria-label="Scoring layout" value={layout} onChange={event => {
                setLayout(event.target.value as ScoringLayout);
                returnToScoringToolbar();
              }}>
                <option value="grid">Grid</option>
                <option value="scorecards">Scorecards</option>
              </select>
            </label>}
            {cardLayout && scopes.length > 1 && <label className="gem-scoring-scope-control">{isScramble ? "Team" : "Group"}
              <select aria-label={isScramble ? "Scoring team" : "Scoring group"} value={selectedKey} onChange={event => {
                setScope(event.target.value);
                returnToScoringToolbar();
              }}>
                {scopes.map(scope => <option key={scope.key} value={scope.key}>{scope.label}</option>)}
              </select>
            </label>}
            {cardLayout && visibleCount > 1 && <label className="gem-scoring-jump-control">{isScramble ? "Jump to team" : "Jump to golfer"}
              <select aria-label={isScramble ? "Jump to team" : "Jump to golfer"} value="" onChange={event => {
                document.getElementById(event.target.value)?.scrollIntoView({ block: "start" });
              }}>
                <option value="">Choose…</option>
                {isScramble
                  ? visibleScrambleRows.map(team => <option key={team.roundTeamId} value={`gem-team-score-${team.roundTeamId}`}>{team.teamName}</option>)
                  : visibleRows.map(row => <option key={row.scorecardId} value={`gem-player-score-${row.scorecardId}`}>{row.playerName}</option>)}
              </select>
            </label>}
            {showSaveButton && <button type="button" style={primaryButtonStyle} disabled={saveDisabled} title="Save changes for the entire round, including scores not shown." onClick={() => void handleSaveScores()}>{saving ? "Saving..." : saveButtonLabel}</button>}
          </div>
        </>
      )}
      {isScramble ? (
        <RoundScrambleScoringSection scrambleGameLabel={scrambleGameLabel} scrambleModeLabel={scrambleModeLabel} scrambleEntryMode={scrambleEntryMode} scrambleRows={visibleScrambleRows} headerHoles={headerHoles} saving={saving} finalizing={finalizing} scoringReadOnly={scoringReadOnly} finalized={status.finalized} updateScrambleMode={updateScrambleMode} updateScrambleTotal={updateScrambleTotal} setInputRef={setInputRef} handleScrambleHoleChange={handleScrambleHoleChange} handleHoleKeyDown={handleHoleKeyDown} />
      ) : (
        <RoundPlayerScoringSection rows={visibleRows} mixedHoleProfiles={mixedHoleProfiles} headerHoles={headerHoles} frontNineParTotal={frontNineParTotal} backNineParTotal={backNineParTotal} totalParTotal={totalParTotal} teeOptions={teeOptions} defaultRoundTeeId={defaultRoundTeeId} saving={saving} finalizing={finalizing} scoringReadOnly={scoringReadOnly} setInputRef={setInputRef} updateTee={updateTee} updateWithdrawalStatus={updateWithdrawalStatus} markRowWithdrawn={markRowWithdrawn} handlePlayerHoleChange={handlePlayerHoleChange} handleHoleKeyDown={handleHoleKeyDown} />
      )}
      <RoundScoringActionPanel location="bottom" {...actionProps} />
      {status.finalized && <RoundCorrectionHistoryPanel roundId={status.roundId} />}
    </div>
  );
}
