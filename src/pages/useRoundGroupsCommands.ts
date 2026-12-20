import { useState } from "react";
import { useAppDialog } from "../components/common/AppDialog";
import { saveRoundGroups } from "../api/roundGroupApi";
import { updateRoundScorecardParticipation } from "../api/roundApi";
import type {
  RoundGroupSaveRequest,
  RoundGroupPageResponse,
  RoundSetupStatusResponse,
  RoundPlayerStatusResponse,
} from "../types/round";
import { getBackendErrorMessage, type UiGroup, type UiPlayer } from "./roundGroupsLogic";

type ParticipationStatus = "ACTIVE" | "NO_SHOW" | "WITHDRAWN";

type UseRoundGroupsCommandsArgs = {
  roundId?: string;
  groups: UiGroup[];
  defaultRoundTeeId: number | null;
  dirty: boolean;
  readOnly: boolean;
  readOnlyReason: string | null;
  reloadPageState: (validate?: (response: RoundSetupStatusResponse) => void) => Promise<void>;
  setError: (message: string | null) => void;
  setSuccessMessage: (message: string | null) => void;
};

export function useRoundGroupsCommands({
  roundId,
  groups,
  defaultRoundTeeId,
  dirty,
  readOnly,
  readOnlyReason,
  reloadPageState,
  setError,
  setSuccessMessage,
}: UseRoundGroupsCommandsArgs) {
  const [saving, setSaving] = useState(false);
  const { confirmDialog } = useAppDialog();

  async function handleParticipationChange(
    player: UiPlayer | RoundPlayerStatusResponse,
    participationStatus: ParticipationStatus,
  ): Promise<void> {
    if (!roundId || saving || readOnly) {
      return;
    }

    if (dirty) {
      setError("Save current group changes before marking a player unavailable or active.");
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    try {
      setSaving(true);
      setError(null);
      setSuccessMessage(null);
      await updateRoundScorecardParticipation(
        Number(roundId),
        player.scorecardId,
        participationStatus,
      );
      await reloadPageState();
      setSuccessMessage(
        participationStatus === "ACTIVE"
          ? `${player.playerName} marked active for this round.`
          : `${player.playerName} marked ${participationStatus === "NO_SHOW" ? "No-Show" : "Withdrawn"} for this round.`,
      );
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setError(getBackendErrorMessage(err, "Failed to update player availability."));
      window.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setSaving(false);
    }
  }

  async function handleSave(showSuccessMessage = true): Promise<boolean> {
    if (!roundId || saving) {
      return false;
    }

    if (readOnly) {
      setError(readOnlyReason ?? "Groups are view-only for this round.");
      return false;
    }

    try {
      setSaving(true);
      setError(null);
      setSuccessMessage(null);

      const assignments = groups.flatMap((group) =>
        group.players.map((player, index) => ({
          scorecardId: player.scorecardId,
          playerId: player.playerId,
          groupNumber: group.groupNumber,
          seatOrder: player.seatOrder ?? index + 1,
          roundTeeId: player.roundTeeId ?? defaultRoundTeeId,
        })),
      );

      const payload: RoundGroupSaveRequest = {
        assignments,
        groupTeeTimes: groups.map((group) => ({
          groupNumber: group.groupNumber,
          teeTime: group.teeTime,
          startingHole: group.startingHole,
        })),
      };

      const savedGroups = await saveRoundGroups(Number(roundId), payload);
      const expected = assignments.map(item => `${item.groupNumber}:${item.seatOrder}:${item.playerId}`).sort();
      const verifyAssignments = (result: RoundGroupPageResponse) => {
        const actual = result.groups.flatMap(group => group.players.map(player =>
          `${group.groupNumber}:${player.seatOrder}:${player.playerId}`)).sort();
        if (expected.length !== actual.length || expected.some((item, index) => item !== actual[index])) {
          throw new Error("The server returned different group assignments. Your changes are still in the editor; do not continue to scoring until the groups are saved.");
        }
      };
      verifyAssignments(savedGroups);
      // Verify the same read model used by the Tee Sheet before clearing dirty state.
      await reloadPageState(response => verifyAssignments(response.groups));

      if (showSuccessMessage) {
        setSuccessMessage("Group assignments and tee selections saved.");
      }

      return true;
    } catch (err) {
      setError(
        getBackendErrorMessage(
          err,
          "Failed to save round groups and tee selections.",
        ),
      );
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function handleRevert(): Promise<void> {
    if (!roundId || saving || readOnly || !dirty) return;
    const confirmed = await confirmDialog({
      title: "Revert Group Changes",
      message: "Discard unsaved group assignments, tee selections and tee times? The last saved setup will be restored.",
      severity: "warning",
      confirmText: "Revert",
      cancelText: "Cancel",
    });
    if (!confirmed) return;
    try {
      setSaving(true);
      setError(null);
      await reloadPageState();
    } catch (err) {
      setError(getBackendErrorMessage(err, "Unable to reload the saved groups."));
    } finally {
      setSaving(false);
    }
  }

  return {
    saving,
    handleRevert,
    handleParticipationChange,
    handleSave,
  };
}
