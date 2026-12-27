import React from "react";
import type { RoundTeeOption } from "../../../types/round";
import { buildNamedHoleProfiles, normalizeHoleProfile, sumKnownPars } from "../../../utils/holeProfiles";
import { compactSelectStyle, sectionStyle } from "../../../styles/uiStyles";
import {
  formatPostingAdjustedScore,
  getEligibleSortedTeesForPlayer,
  getFilledRequiredHoleCount,
  getRequiredHoleCount,
  getTeeDisplayForPlayer,
  hasPendingScoringTee,
  isHoleOpenForRow,
  normalizeParticipationStatus,
  rowHasRequiredScores,
  type ScoreRow,
} from "../../../pages/roundScoringLogic";
import {
  activeStatusButtonStyle,
  centeredThStyle,
  compactPostCellStyle,
  compactSubtotalCellStyle,
  compactTotalCellStyle,
  holeCellStyle,
  holeInputStyle,
  scoringTableWrapStyle,
  stickyColumnStyle,
  stickyScoringHeaderRowOneStyle,
  tableStyle,
  tdStyle,
  teeSelectStyle,
  wdButtonStyle,
} from "./roundScoringViewStyles";

type HoleMeta = ScoreRow["holeMeta"][number];

type Props = {
  rows: ScoreRow[];
  headerHoles: HoleMeta[];
  teeOptions: RoundTeeOption[];
  defaultRoundTeeId: number | null;
  saving: boolean;
  finalizing: boolean;
  scoringReadOnly: boolean;
  setInputRef: (rowId: number, holeIndex: number, element: HTMLInputElement | null, prefix?: string) => void;
  updateTee: (scorecardId: number, roundTeeId: number) => void;
  updateWithdrawalStatus: (scorecardId: number, withdrawalHoleNumber: number | null) => void;
  markRowWithdrawn: (scorecardId: number) => void;
  handlePlayerHoleChange: (scorecardId: number, holeIndex: number, value: string) => void;
  handleHoleKeyDown: (event: React.KeyboardEvent<HTMLInputElement>, rowId: number, holeIndex: number, currentValue: string, prefix?: string) => void;
};

function formatRoundTotal(row: ScoreRow, total: number): string {
  const status = normalizeParticipationStatus(row.participationStatus);
  const playedHoleCount = getFilledRequiredHoleCount(row);
  if (total <= 0 && !row.holes.some((hole) => hole !== "")) return "";
  if (status === "WITHDRAWN" && playedHoleCount > 0 && playedHoleCount < 18) return `${total} (${playedHoleCount}h)`;
  return String(total);
}

function formatNetTotal(row: ScoreRow): string {
  if (normalizeParticipationStatus(row.participationStatus) === "WITHDRAWN") return "";
  return row.netScore == null ? "" : String(row.netScore);
}

function getPlayerRowStatusText(row: ScoreRow): string {
  const filledHoleCount = getFilledRequiredHoleCount(row);
  const requiredHoleCount = getRequiredHoleCount(row);
  const rowIsComplete = rowHasRequiredScores(row);
  const rowStatus = normalizeParticipationStatus(row.participationStatus);
  if (rowStatus === "WITHDRAWN") return `WD ${row.withdrawalHoleNumber ?? "?"} • ${filledHoleCount}/${requiredHoleCount}`;
  return rowIsComplete ? "Complete" : `${filledHoleCount}/${requiredHoleCount}`;
}

function sumHoleRange(holes: string[], startInclusive: number, endExclusive: number): number {
  return holes.slice(startInclusive, endExclusive).reduce((sum, value) => sum + (value === "" ? 0 : Number(value)), 0);
}

function formatTripIndex(value?: number | null): string {
  if (value == null || !Number.isFinite(Number(value))) return "";
  return Number(value).toFixed(1);
}

function getDisplayTeeName(row: ScoreRow): string {
  return row.currentTeeName || row.teeName || "";
}

function selectScoreInputValue(event: React.FocusEvent<HTMLInputElement>): void {
  event.currentTarget.select();
}

function keepScoreInputValueSelected(event: React.MouseEvent<HTMLInputElement>): void {
  event.preventDefault();
}

export default function RoundPlayerScoringSection(props: Props) {
  const {
    rows, headerHoles,
    teeOptions, defaultRoundTeeId, saving, finalizing, scoringReadOnly,
    setInputRef, updateTee, updateWithdrawalStatus, markRowWithdrawn,
    handlePlayerHoleChange, handleHoleKeyDown,
  } = props;

  const holeNumbers = headerHoles.map(hole => hole.holeNumber);
  const savedRows = rows.filter(row => !hasPendingScoringTee(row));
  const { profiles, mixed, labelsByScorecard } = buildNamedHoleProfiles(holeNumbers, savedRows.map(row => ({
    scorecardId: row.scorecardId,
    teeName: row.currentTeeName || teeOptions.find(tee => tee.roundTeeId === (row.roundTeeId ?? defaultRoundTeeId))?.teeName || row.teeName,
    gender: row.gender,
    holes: row.holeMeta,
  })));
  const headerProfiles = profiles.length ? profiles : [{ profile: normalizeHoleProfile(holeNumbers, []), label: "" }];
  const hasPendingTees = rows.some(hasPendingScoringTee);

  function renderTeeSelector(row: ScoreRow): React.ReactNode {
    const eligibleTees = getEligibleSortedTeesForPlayer(teeOptions, row.gender);
    const selectedRoundTeeId = row.roundTeeId ?? defaultRoundTeeId;
    const selectedTee = eligibleTees.find(tee => tee.roundTeeId === selectedRoundTeeId);
    const pending = hasPendingScoringTee(row);
    const profileLabel = pending ? undefined : labelsByScorecard.get(row.scorecardId);
    if (scoringReadOnly || eligibleTees.length === 0) {
      return <span className="gem-scoring-tee-name">{profileLabel ?? (pending ? selectedTee?.teeName || "Unsaved tee" : getDisplayTeeName(row) || selectedTee?.teeName || "")}</span>;
    }
    const teeName = selectedTee?.teeName ?? getDisplayTeeName(row);
    const ratingLabel = profileLabel?.startsWith(teeName + " · ") ? profileLabel.slice(teeName.length + 3) : undefined;
    const selectedTeeIsEligible =
      selectedRoundTeeId == null ||
      eligibleTees.some((tee) => tee.roundTeeId === selectedRoundTeeId);
    return (
      <>
      <select
        aria-label={`Tee for ${row.playerName}`}
        title={selectedTee ? getTeeDisplayForPlayer(selectedTee, row.gender) : undefined}
        value={selectedTeeIsEligible ? (selectedRoundTeeId ?? "") : ""}
        onChange={(e) => updateTee(row.scorecardId, Number(e.target.value))}
        disabled={saving || finalizing || scoringReadOnly}
        style={teeSelectStyle}
      >
        {!selectedTeeIsEligible ? <option value="">Select tee</option> : null}
        {eligibleTees.map((tee) => {
          const detail = getTeeDisplayForPlayer(tee, row.gender);
          const duplicateName = eligibleTees.some(other => other.roundTeeId !== tee.roundTeeId && other.teeName === tee.teeName);
          return <option key={tee.roundTeeId} value={tee.roundTeeId} title={detail}>{duplicateName ? detail : tee.teeName}</option>;
        })}
      </select>
      {pending ? <span className="gem-scoring-tee-rating">Unsaved tee</span> : ratingLabel && <span className="gem-scoring-tee-rating">{ratingLabel}</span>}
      </>
    );
  }

  return (
<section style={sectionStyle} className="gem-scoring-grid-panel">
  {mixed && <p className="gem-hole-profile-note gem-grid-profile-note">Match each golfer’s tee to the Par and Stroke Index rows. Blank values are unavailable.</p>}
  {hasPendingTees && <p className="gem-hole-profile-note">Save tee changes to refresh the affected golfers’ hole data, handicaps and posting/net totals.</p>}
  <div className="scorecard-grid-wrap gem-scoring-scroll" style={scoringTableWrapStyle} role="region" aria-label="Player scores" tabIndex={0}>
    <table className={`scorecard-grid scorecard-grid--players${scoringReadOnly ? " scorecard-grid--read-only" : ""}${profiles.length > 3 ? " scorecard-grid--many-profiles" : ""}`} style={tableStyle}>
      <thead>
        <tr className="scorecard-hole-header">
          <th
            className="scorecard-player-header"
            style={{
              ...centeredThStyle,
              ...stickyScoringHeaderRowOneStyle,
              ...stickyColumnStyle,
              width: "var(--scorecard-player-width)",
              minWidth: "var(--scorecard-player-width)",
              maxWidth: "var(--scorecard-player-width)",
              zIndex: 8,
            }}
          >
            Player
          </th>
          <th style={{ ...centeredThStyle, ...stickyScoringHeaderRowOneStyle }}>
            Team
          </th>
          <th style={{ ...centeredThStyle, ...stickyScoringHeaderRowOneStyle }}>
            Tee
          </th>
          <th style={{ ...centeredThStyle, ...stickyScoringHeaderRowOneStyle }}>
            Index
          </th>
          <th style={{ ...centeredThStyle, ...stickyScoringHeaderRowOneStyle }}>
            CH
          </th>
          <th style={{ ...centeredThStyle, ...stickyScoringHeaderRowOneStyle }}>
            PH
          </th>

          {headerHoles.slice(0, 9).map((hole) => (
            <th
              key={`hole-front-${hole.holeNumber}`}
              style={{
                ...centeredThStyle,
                ...stickyScoringHeaderRowOneStyle,
                minWidth: "30px",
              }}
            >
              {hole.holeNumber}
            </th>
          ))}

          <th
            style={{
              ...centeredThStyle,
              ...stickyScoringHeaderRowOneStyle,
              width: "34px",
              minWidth: "34px",
              maxWidth: "34px",
            }}
          >
            OUT
          </th>

          {headerHoles.slice(9, 18).map((hole) => (
            <th
              key={`hole-back-${hole.holeNumber}`}
              style={{
                ...centeredThStyle,
                ...stickyScoringHeaderRowOneStyle,
                minWidth: "30px",
              }}
            >
              {hole.holeNumber}
            </th>
          ))}

          <th
            style={{
              ...centeredThStyle,
              ...stickyScoringHeaderRowOneStyle,
              width: "34px",
              minWidth: "34px",
              maxWidth: "34px",
            }}
          >
            IN
          </th>
          <th
            style={{
              ...centeredThStyle,
              ...stickyScoringHeaderRowOneStyle,
              width: "40px",
              minWidth: "40px",
              maxWidth: "40px",
            }}
          >
            TOTAL
          </th>
          <th
            style={{
              ...centeredThStyle,
              ...stickyScoringHeaderRowOneStyle,
              width: "42px",
              minWidth: "42px",
              maxWidth: "42px",
            }}
            title="Adjusted gross for completed active 18-hole scorecards. Mid-round withdrawals are shown as partial totals in the Total column."
          >
            Post
          </th>
          <th
            style={{
              ...centeredThStyle,
              ...stickyScoringHeaderRowOneStyle,
              width: "34px",
              minWidth: "34px",
              maxWidth: "34px",
            }}
          >
            Net
          </th>
        </tr>

        {headerProfiles.map(({ profile, label }) => {
          const showTee = mixed || hasPendingTees;
          return (["par", "handicap"] as const).map((field) => {
            const par = field === "par";
            const rowLabel = (showTee && label ? label + " — " : "") + (par ? "Par" : "Stroke Index");
            const totals = par
              ? [sumKnownPars(profile.slice(0, 9)), sumKnownPars(profile.slice(9)), sumKnownPars(profile)]
              : [0, 0, 0];
            const values = [
              ...profile.slice(0, 9).map(hole => hole[field]), totals[0] || null,
              ...profile.slice(9).map(hole => hole[field]), totals[1] || null,
              totals[2] || null, null, null,
            ];
            return (
              <tr key={rowLabel} className={`scorecard-info-header ${par ? "scorecard-par-header" : "scorecard-handicap-header"}`}>
                <th scope="row" title={rowLabel} className="scorecard-row-label gem-scoring-profile-label">{rowLabel}</th>
                {Array.from({ length: 5 }, (_, i) => <th key={`blank-${i}`} />)}
                {values.map((value, i) => <th key={`hole-${i}`} style={centeredThStyle}>{value ?? ""}</th>)}
              </tr>
            );
          });
        })}
      </thead>

      <tbody>
        {rows.map((row, rowIndex) => {
          const rowStatus = normalizeParticipationStatus(
            row.participationStatus,
          );
          const pendingTee = hasPendingScoringTee(row);
          const postingAdjustedScore = pendingTee ? "" : formatPostingAdjustedScore(row);

          const outTotal = sumHoleRange(row.holes, 0, 9);
          const inTotal = sumHoleRange(row.holes, 9, 18);
          const total = outTotal + inTotal;
          const totalDisplay = formatRoundTotal(row, total);
          const netDisplay = pendingTee ? "" : formatNetTotal(row);

          const previousRow = rowIndex > 0 ? rows[rowIndex - 1] : null;
          const startsNewTeam =
            rowIndex > 0 &&
            (previousRow?.teamId ?? previousRow?.teamName) !==
              (row.teamId ?? row.teamName);

          return (
            <tr
              key={row.scorecardId}
              id={`gem-player-score-${row.scorecardId}`}
              className={[
                "scorecard-player-row",
                startsNewTeam ? "scorecard-team-start" : "",
                rowStatus === "WITHDRAWN" ? "scorecard-row-withdrawn" : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <td
                className="scorecard-player-cell"
                style={{
                  ...tdStyle,
                  ...stickyColumnStyle,
                  width: "var(--scorecard-player-width)",
                  minWidth: "var(--scorecard-player-width)",
                  maxWidth: "var(--scorecard-player-width)",
                  boxShadow: "1px 0 0 #e5e7eb",
                }}
              >
                <div
                  className="gem-scoring-player-controls"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "5px",
                    whiteSpace: "nowrap",
                    minWidth: 0,
                  }}
                >
                  <div className="scorecard-player-identity">
                    <span className="scorecard-player-name" title={row.playerName}>
                      {row.playerName}
                    </span>
                    <span
                      className={`scorecard-player-status${rowStatus === "WITHDRAWN" ? " scorecard-player-status--withdrawn" : ""}`}
                    >
                      {getPlayerRowStatusText(row)}
                    </span>
                  </div>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "3px",
                      marginLeft: "auto",
                      flex: "0 0 auto",
                    }}
                  >
                  {!scoringReadOnly ? (
                    rowStatus === "WITHDRAWN" ? (
                      <>
                        <select
                          aria-label={`Withdrawal hole for ${row.playerName}`}
                          value={row.withdrawalHoleNumber ?? ""}
                          onChange={(e) =>
                            updateWithdrawalStatus(
                              row.scorecardId,
                              Number(e.target.value),
                            )
                          }
                          disabled={
                            saving || finalizing || scoringReadOnly
                          }
                          style={{
                            ...compactSelectStyle,
                            width: "44px",
                            minWidth: "44px",
                            height: "22px",
                            fontSize: "0.72rem",
                            padding: "1px 2px",
                          }}
                        >
                          {Array.from(
                            { length: 18 },
                            (_, index) => index + 1,
                          ).map((holeNumber) => (
                            <option key={holeNumber} value={holeNumber}>
                              {holeNumber}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          style={activeStatusButtonStyle}
                          onClick={() =>
                            updateWithdrawalStatus(
                              row.scorecardId,
                              null,
                            )
                          }
                          disabled={
                            saving || finalizing || scoringReadOnly
                          }
                        >
                          Active
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        style={wdButtonStyle}
                        onClick={() =>
                          markRowWithdrawn(row.scorecardId)
                        }
                        disabled={
                          saving || finalizing || scoringReadOnly
                        }
                      >
                        WD
                      </button>
                    )
                  ) : null}
                  </div>
                </div>
              </td>

              <td className="scorecard-meta-cell" data-label="Team">{row.teamName ?? ""}</td>
              <td className="scorecard-meta-cell scorecard-tee-cell" data-label="Tee">{renderTeeSelector(row)}</td>
              <td
                className="scorecard-meta-cell" data-label="Index"
                title={row.handicapLabel ?? undefined}
              >
                {formatTripIndex(row.tripIndex)}
              </td>
              <td className="scorecard-meta-cell" data-label="CH">{pendingTee ? "" : row.courseHandicap ?? ""}</td>
              <td className="scorecard-meta-cell" data-label="PH">{pendingTee ? "" : row.playingHandicap ?? ""}</td>

              {row.holes.slice(0, 9).map((hole, index) => (
                <td key={`front-${index}`} data-label={`Hole ${index + 1}`} data-par={pendingTee ? undefined : row.holeMeta[index]?.par ?? undefined} data-hcp={pendingTee ? undefined : row.holeMeta[index]?.handicap ?? undefined} title={pendingTee ? undefined : `Par ${row.holeMeta[index]?.par ?? "—"} · Stroke Index ${row.holeMeta[index]?.handicap ?? "—"}`} className="scorecard-score-cell" style={holeCellStyle}>
                  <input
                    ref={(element) =>
                      setInputRef(row.scorecardId, index, element)
                    }
                    aria-label={`${row.playerName}, hole ${index + 1}`}
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={hole}
                    disabled={
                      saving ||
                      finalizing ||
                      scoringReadOnly ||
                      !isHoleOpenForRow(row, index)
                    }
                    placeholder={
                      !isHoleOpenForRow(row, index) ? "WD" : undefined
                    }
                    onFocus={selectScoreInputValue}
                    onMouseUp={keepScoreInputValueSelected}
                    onChange={(e) =>
                      handlePlayerHoleChange(
                        row.scorecardId,
                        index,
                        e.target.value,
                      )
                    }
                    onKeyDown={(e) =>
                      handleHoleKeyDown(e, row.scorecardId, index, hole)
                    }
                    className="scorecard-score-input"
                    style={
                      !isHoleOpenForRow(row, index)
                        ? {
                            ...holeInputStyle,
                            background: "#f3f4f6",
                            color: "#9ca3af",
                          }
                        : holeInputStyle
                    }
                  />
                </td>
              ))}

              <td className="scorecard-summary-cell" style={compactSubtotalCellStyle} data-label="OUT">
                {outTotal > 0 ||
                row.holes.slice(0, 9).some((hole) => hole !== "")
                  ? outTotal
                  : ""}
              </td>

              {row.holes.slice(9, 18).map((hole, index) => (
                <td key={`back-${index}`} data-label={`Hole ${index + 10}`} data-par={pendingTee ? undefined : row.holeMeta[index + 9]?.par ?? undefined} data-hcp={pendingTee ? undefined : row.holeMeta[index + 9]?.handicap ?? undefined} title={pendingTee ? undefined : `Par ${row.holeMeta[index + 9]?.par ?? "—"} · Stroke Index ${row.holeMeta[index + 9]?.handicap ?? "—"}`} className="scorecard-score-cell" style={holeCellStyle}>
                  <input
                    ref={(element) =>
                      setInputRef(row.scorecardId, index + 9, element)
                    }
                    aria-label={`${row.playerName}, hole ${index + 10}`}
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={hole}
                    disabled={
                      saving ||
                      finalizing ||
                      scoringReadOnly ||
                      !isHoleOpenForRow(row, index + 9)
                    }
                    placeholder={
                      !isHoleOpenForRow(row, index + 9)
                        ? "WD"
                        : undefined
                    }
                    onFocus={selectScoreInputValue}
                    onMouseUp={keepScoreInputValueSelected}
                    onChange={(e) =>
                      handlePlayerHoleChange(
                        row.scorecardId,
                        index + 9,
                        e.target.value,
                      )
                    }
                    onKeyDown={(e) =>
                      handleHoleKeyDown(
                        e,
                        row.scorecardId,
                        index + 9,
                        hole,
                      )
                    }
                    className="scorecard-score-input"
                    style={
                      !isHoleOpenForRow(row, index + 9)
                        ? {
                            ...holeInputStyle,
                            background: "#f3f4f6",
                            color: "#9ca3af",
                          }
                        : holeInputStyle
                    }
                  />
                </td>
              ))}

              <td className="scorecard-summary-cell" style={compactSubtotalCellStyle} data-label="IN">
                {inTotal > 0 ||
                row.holes.slice(9, 18).some((hole) => hole !== "")
                  ? inTotal
                  : ""}
              </td>

              <td
                className="scorecard-summary-cell scorecard-total-cell" data-label="Total"
                style={{
                  ...compactTotalCellStyle,
                  fontSize: totalDisplay.includes("(") ? "0.72rem" : undefined,
                  lineHeight: totalDisplay.includes("(") ? 1.05 : undefined,
                }}
                title={
                  totalDisplay.includes("(")
                    ? "Partial total for a mid-round withdrawal. Unplayed holes are not individual scores."
                    : undefined
                }
              >
                {totalDisplay}
              </td>
              <td
                className="scorecard-summary-cell scorecard-post-cell" data-label="Post"
                style={{
                  ...compactPostCellStyle,
                  fontSize: postingAdjustedScore.startsWith("No")
                    ? "0.72rem"
                    : undefined,
                  color: postingAdjustedScore.startsWith("No")
                    ? "#92400e"
                    : undefined,
                }}
                title={
                  postingAdjustedScore.includes("(")
                    ? "Posting adjusted gross for holes played. For 10-17 holes, post hole-by-hole in GHIN; GHIN applies expected score to unplayed holes."
                    : undefined
                }
              >
                {postingAdjustedScore}
              </td>
              <td className="scorecard-summary-cell" style={compactSubtotalCellStyle} data-label="Net">{netDisplay}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  </div>
</section>
  );
}
