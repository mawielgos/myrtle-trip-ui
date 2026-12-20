import { useEffect, type CSSProperties } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  buttonStyle,
  errorBoxStyle,
  pageContainerMediumStyle,
  primaryButtonStyle,
  successBoxStyle,
  warningBoxStyle,
} from "../styles/uiStyles";
import RoundProgressBar from "../components/round/RoundProgressBar";
import RoundGroupsBody from "./RoundGroupsBody";
import PageHeader from "../components/common/PageHeader";
import TripDetailButton from "../components/common/TripDetailButton";
import WorkflowBackButton from "../components/common/WorkflowBackButton";
import { useUnsavedChangesWarning } from "../hooks/useUnsavedChangesWarning";
import { useAppDialog } from "../components/common/AppDialog";
import { useRoundGroupsPageData } from "./useRoundGroupsPageData";
import { useRoundGroupsCommands } from "./useRoundGroupsCommands";
import { useRoundGroupsInteractions } from "./useRoundGroupsInteractions";

import {
  isScrambleRound,
  isTwoManRound,
} from "./roundGroupsLogic";

export default function RoundGroupsPage() {
  const { roundId } = useParams<{ roundId: string }>();
  const navigate = useNavigate();


  const pageData = useRoundGroupsPageData({ roundId });
  const {
    groups,
    setGroups,
    roundStatus,
    allRoundPlayers,
    setAllRoundPlayers,
    roundFormat,
    readiness,
    defaultRoundTeeId,
    menDefaultRoundTeeId,
    womenDefaultRoundTeeId,
    teeOptions,
    loading,
    hydrationRevision,
    savedTeeTimeSettings,
    error,
    setError,
    reloadPageState,
  } = pageData;

  const roundIsFinalized = roundStatus?.finalized === true;
  const tripIsLocked = roundStatus?.tripLocked === true;
  const readOnly = roundIsFinalized || tripIsLocked;
  const readOnlyReason = tripIsLocked
    ? "This event is complete and locked. Groups and tee selections are view-only."
    : roundIsFinalized
      ? "This round is finalized. Groups and tee selections are view-only."
      : null;
  const teamsStepRequired = isTwoManRound(readiness, roundFormat);
  const interactions = useRoundGroupsInteractions({
    hydrationRevision,
    savedTeeTimeSettings,
    groups,
    setGroups,
    allRoundPlayers,
    setAllRoundPlayers,
    defaultRoundTeeId,
    menDefaultRoundTeeId,
    womenDefaultRoundTeeId,
    teeOptions,
    readOnly,
    readOnlyReason,
    setError,
  });
  const {
    dirty,
    successMessage,
    setSuccessMessage,
    unassignedPlayers,
    totalAssignedPlayers,
    totalPlayers,
    totalUnavailablePlayers,
    handleSuggestGroups,
  } = interactions;

  const assignmentComplete =
    totalPlayers > 0 &&
    totalAssignedPlayers === totalPlayers &&
    unassignedPlayers.length === 0;
  const commands = useRoundGroupsCommands({
    roundId,
    groups,
    defaultRoundTeeId,
    dirty,
    readOnly,
    readOnlyReason,
    reloadPageState,
    setError,
    setSuccessMessage,
  });
  const { saving, handleSave, handleRevert } = commands;
  const { confirmDialog } = useAppDialog();
  const continueDisabled = saving || (!readOnly && !assignmentComplete);
  const continueDisabledReason = !assignmentComplete
    ? "Assign every player to a group before continuing."
    : saving
      ? "Saving group assignments..."
      : undefined;

  const continueButtonStyle: CSSProperties = continueDisabled
    ? {
        ...buttonStyle,
        color: "#888",
        background: "#eee",
        border: "1px solid #c7ccd1",
        cursor: "not-allowed",
      }
    : buttonStyle;

  const confirmUnsaved = useUnsavedChangesWarning(
    dirty && !saving,
    "You have unsaved group or tee-selection changes. Leave without saving?",
  );

  // Disable the main navigation while a save or participation update is in flight.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("golf-trip-app-busy-change", { detail: { busy: saving } }));
    return () => {
      window.dispatchEvent(new CustomEvent("golf-trip-app-busy-change", { detail: { busy: false } }));
    };
  }, [saving]);

  async function confirmIfNeeded(): Promise<boolean> {
    return !saving && await confirmUnsaved();
  }

  async function suggestGroups(): Promise<void> {
    if (saving || readOnly) return;
    if (totalAssignedPlayers > 0 && !(await confirmDialog({
      title: "Suggest New Groups",
      message: "Replace the current assignments with groups balanced by Handicap Index? You can adjust the result or revert before saving.",
      severity: "warning",
      confirmText: "Suggest Groups",
      cancelText: "Cancel",
    }))) return;
    handleSuggestGroups();
  }

  async function navigateIfClean(path: string): Promise<void> {
    if (!(await confirmIfNeeded())) {
      return;
    }

    navigate(path);
  }

  async function handleContinue(): Promise<void> {
    if (!roundId || saving) {
      return;
    }

    if (readOnly) {
      if (teamsStepRequired) {
        navigate(`/rounds/${roundId}/teams`);
        return;
      }

      navigate(`/rounds/${roundId}/scoring`);
      return;
    }

    if (!assignmentComplete) {
      setError("Assign every player to a group before continuing.");
      return;
    }

    const saved = await handleSave(false);

    if (!saved) {
      return;
    }

    if (teamsStepRequired) {
      navigate(`/rounds/${roundId}/teams`);
      return;
    }

    navigate(`/rounds/${roundId}/scoring`);
  }


  if (loading) {
    return <div style={pageContainerMediumStyle}>Loading round groups...</div>;
  }

  return (
    <div style={pageContainerMediumStyle}>
      <PageHeader
        title="Round Groups"
        className="gem-round-groups-header"
        subtitle={
          <>
            {roundStatus && (
              <div style={{ marginBottom: "6px", fontWeight: 600, color: "#38576b" }}>
                {roundStatus.roundNumber != null ? `Round ${roundStatus.roundNumber} · ` : ""}
                {roundStatus.courseName} · {roundStatus.roundDate}
              </div>
            )}
            <div>
              Assigned: {totalAssignedPlayers} • Unassigned:{" "}
              {unassignedPlayers.length} • Total Active: {totalPlayers}
              {totalUnavailablePlayers > 0 ? ` • Unavailable: ${totalUnavailablePlayers}` : ""}
            </div>
            <div
              style={{
                marginTop: "6px",
                color: dirty ? "#9a3412" : "#555",
                fontWeight: dirty ? 600 : 400,
              }}
            >
              {dirty ? "Unsaved changes" : "All changes saved"}
            </div>
          </>
        }
        actions={
          <>
            {roundStatus?.tripId ? (
              <TripDetailButton
                tripId={roundStatus.tripId}
                onBeforeNavigate={confirmIfNeeded}
                disabled={saving}
              />
            ) : null}

            <WorkflowBackButton
              label="Round Setup"
              to={`/rounds/${roundId}`}
              onBeforeNavigate={confirmIfNeeded}
              disabled={saving}
            />

            <button
              type="button"
              style={buttonStyle}
              onClick={() =>
                void navigateIfClean(`/rounds/${roundId}/tee-sheet`)
              }
              disabled={saving}
            >
              Tee Sheet
            </button>

            {teamsStepRequired ? (
              <button
                type="button"
                style={continueButtonStyle}
                onClick={() => {
                  if (continueDisabled) {
                    setError(
                      continueDisabledReason ??
                        "Round groups are not ready for team assignment.",
                    );
                    return;
                  }
                  void navigateIfClean(`/rounds/${roundId}/teams`);
                }}
                disabled={continueDisabled}
                title={continueDisabledReason}
              >
                {readOnly ? "View Teams" : "Teams"}
              </button>
            ) : (
              <button
                type="button"
                style={continueButtonStyle}
                onClick={() => {
                  if (continueDisabled) {
                    setError(
                      continueDisabledReason ??
                        "Round groups are not ready for scoring.",
                    );
                    return;
                  }
                  void navigateIfClean(`/rounds/${roundId}/scoring`);
                }}
                disabled={continueDisabled}
                title={continueDisabledReason}
              >
                {readOnly ? "View Scores" : "Scoring"}
              </button>
            )}

            {!readOnly && !teamsStepRequired ? (
              <button
                type="button"
                style={buttonStyle}
                onClick={() => void suggestGroups()}
                disabled={saving || totalPlayers === 0 || groups.length === 0}
                title="Suggest balanced groups by current index using serpentine seeding"
              >
                {isScrambleRound(readiness, roundFormat) ? "Suggest Teams" : "Suggest Groups"}
              </button>
            ) : null}

            {!readOnly ? (
              <button
                type="button"
                style={buttonStyle}
                onClick={() => void handleRevert()}
                disabled={saving || !dirty}
              >
                Revert
              </button>
            ) : null}

            {!readOnly ? (
              <button
                type="button"
                style={primaryButtonStyle}
                onClick={() => void handleSave()}
                disabled={saving || !dirty}
              >
                {saving ? "Saving..." : dirty ? "Save Groups" : "Saved"}
              </button>
            ) : null}
          </>
        }
      />

      <RoundProgressBar
        roundId={Number(roundId)}
        currentStep="groups"
        format={roundFormat}
        finalized={roundStatus?.finalized === true}
        onBeforeNavigate={confirmIfNeeded}
        navigationDisabled={saving}
      />

      {readOnlyReason ? (
        <div style={warningBoxStyle}>{readOnlyReason}</div>
      ) : null}

      {dirty ? (
        <div style={warningBoxStyle}>
          You have unsaved group or tee-selection changes. Save before
          continuing.
        </div>
      ) : null}

      {successMessage ? (
        <div style={successBoxStyle}>{successMessage}</div>
      ) : null}
      {error ? <div style={errorBoxStyle}>{error}</div> : null}

      <RoundGroupsBody
        data={pageData}
        interactions={interactions}
        commands={commands}
        roundId={roundId}
        readOnly={readOnly}
        teamsStepRequired={teamsStepRequired}
        continueDisabled={continueDisabled}
        continueDisabledReason={continueDisabledReason}
        continueButtonStyle={continueButtonStyle}
        onNavigateIfClean={navigateIfClean}
        onContinue={handleContinue}
      />
    </div>
  );
}
