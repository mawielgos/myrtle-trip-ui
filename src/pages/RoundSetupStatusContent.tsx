import { useNavigate } from "react-router-dom";
import { buttonStyle, primaryButtonStyle, sectionStyle, warningBoxStyle } from "../styles/uiStyles";
import RoundReadinessPanel from "../components/round/RoundReadinessPanel";
import { formatRoundSetupDate, formatRoundSetupFormat } from "./roundSetupStatusLogic";
import type { useRoundSetupStatusController } from "./useRoundSetupStatusController";

// Reuse the controller's domain types so this presentation stays in sync.
type Controller = ReturnType<typeof useRoundSetupStatusController>;
type Props = {
  round: NonNullable<Controller["round"]>;
  readiness: NonNullable<Controller["readiness"]>;
  summary: NonNullable<Controller["summary"]>;
};

const buttonRowStyle: React.CSSProperties = {
  display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "16px",
};
const disabledButtonStyle: React.CSSProperties = {
  ...buttonStyle, color: "#888", background: "#eee",
  border: "1px solid #c7ccd1", cursor: "not-allowed",
};
const localWarningBoxStyle: React.CSSProperties = { ...warningBoxStyle, marginTop: "8px", marginBottom: 0 };

/** Read-only round information, readiness guidance, and workflow navigation. */
export default function RoundSetupStatusContent({ round, readiness, summary }: Props) {
  const navigate = useNavigate();
  const {
    totalPlayers, totalGroupedPlayers, totalTeamedPlayers,
    teamUnassignedCount, groupUnassignedCount, usesTeamAssignment,
    scramble, groupsReady, teamsReady, scoringReady, scoreEntryAction,
    groupsActionLabel, teamButtonLabel, derivedGroupsLabel,
  } = summary;

  return (
    <>
      <section style={sectionStyle}>
        <h2 className="gem-workflow-heading">Round Information</h2>

        <dl className="gem-setup-facts">
          <div><dt>Course</dt><dd>{round.courseName}</dd></div>
          <div><dt>Tee</dt><dd>{round.teeName}</dd></div>
          <div><dt>Format</dt><dd>{formatRoundSetupFormat(round.format)}</dd></div>
          <div><dt>Round Date</dt><dd>{formatRoundSetupDate(round.roundDate)}</dd></div>
          <div><dt>Finalized</dt><dd>{round.finalized ? "Yes" : "No"}</dd></div>
          <div><dt>Players</dt><dd>{totalPlayers}</dd></div>
        </dl>
      </section>

      <div className="gem-setup-workspace">
      <div>
      <RoundReadinessPanel readiness={readiness} />

      <section style={sectionStyle}>
        <h2 className="gem-workflow-heading">Format Notes</h2>

        {usesTeamAssignment ? (
          <div style={localWarningBoxStyle}>
            {scramble
              ? "For Scramble, teams are entered first. Each scramble team is also used as its tee-sheet group."
              : "For 2-Man Low Net, teams are entered first. Tee-sheet groups are built automatically from team order: Team 1 + Team 2 = Group 1, Team 3 + Team 4 = Group 2, and so on."}
          </div>
        ) : (
          <div style={localWarningBoxStyle}>
            For this format, the tee sheet groups are also the competition teams.
            Separate team assignment is not required.
          </div>
        )}
      </section>
      </div>
      <section style={sectionStyle}>
        <h2 className="gem-workflow-heading">Setup Summary</h2>

        <dl className="gem-setup-facts gem-setup-counts">
          <div><dt>Total Players</dt><dd>{totalPlayers}</dd></div>
          <div><dt>Players Assigned to Groups</dt><dd>{totalGroupedPlayers}</dd></div>
          <div><dt>Players Unassigned from Groups</dt><dd>{groupUnassignedCount}</dd></div>
          <div><dt>Groups Complete</dt><dd>{groupsReady ? "Yes" : "No"}</dd></div>
          {usesTeamAssignment ? (
            <>
              <div><dt>Players Assigned to Teams</dt><dd>{totalTeamedPlayers}</dd></div>
              <div><dt>Players Unassigned from Teams</dt><dd>{teamUnassignedCount}</dd></div>
              <div><dt>Teams Complete</dt><dd>{teamsReady ? "Yes" : "No"}</dd></div>
            </>
          ) : (
            <div><dt>Team Assignment</dt><dd>Derived from groups for this format</dd></div>
          )}
        </dl>

        <div style={buttonRowStyle}>
          {usesTeamAssignment ? (
            <>
              <button
                type="button"
                style={buttonStyle}
                onClick={() => navigate(`/rounds/${round.roundId}/teams`)}
              >
                {teamButtonLabel}
              </button>

              <button
                type="button"
                style={buttonStyle}
                onClick={() => navigate(`/rounds/${round.roundId}/groups`)}
              >
                {derivedGroupsLabel}
              </button>
            </>
          ) : (
            <button
              type="button"
              style={buttonStyle}
              onClick={() => navigate(`/rounds/${round.roundId}/groups`)}
            >
              {groupsActionLabel}
            </button>
          )}

          <button
            type="button"
            style={buttonStyle}
            onClick={() => navigate(`/rounds/${round.roundId}/tee-sheet`)}
          >
            Tee Sheet
          </button>

          <button
            type="button"
            style={scoringReady ? primaryButtonStyle : disabledButtonStyle}
            onClick={() => {
              if (!scoringReady && !round.finalized) {
                return;
              }
              navigate(scoreEntryAction?.path ?? `/rounds/${round.roundId}/scoring`);
            }}
            disabled={!scoringReady && !round.finalized}
          >
            {scoreEntryAction?.label ?? "Scoring"}
          </button>
        </div>
      </section>
      </div>
    </>
  );
}
