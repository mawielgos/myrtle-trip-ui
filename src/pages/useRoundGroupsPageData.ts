import { useCallback, useEffect, useState } from "react";
import { deriveTeeTimeGeneratorSettings } from "./roundGroupBuilderLogic";
import { getRoundSetupStatus } from "../api/roundSetupApi";
import type {
  RoundPlayerStatusResponse,
  RoundReadinessResponse,
  RoundSetupStatusResponse,
  RoundTeeOption,
} from "../types/round";
import {
  getBackendErrorMessage,
  getDefaultTeeForGender,
  initializeGroupDraft,
  normalizeGroups,
  type UiGroup,
} from "./roundGroupsLogic";

type UseRoundGroupsPageDataOptions = {
  roundId?: string;
};

export function useRoundGroupsPageData({
  roundId,
}: UseRoundGroupsPageDataOptions) {
  const [groups, setGroups] = useState<UiGroup[]>([]);
  const [roundStatus, setRoundStatus] = useState<
    RoundSetupStatusResponse["round"] | null
  >(null);
  const [allRoundPlayers, setAllRoundPlayers] = useState<
    RoundPlayerStatusResponse[]
  >([]);
  const [roundFormat, setRoundFormat] = useState<string | null>(null);
  const [readiness, setReadiness] = useState<RoundReadinessResponse | null>(null);
  const [defaultRoundTeeId, setDefaultRoundTeeId] = useState<number | null>(
    null,
  );
  const [menDefaultRoundTeeId, setMenDefaultRoundTeeId] = useState<
    number | null
  >(null);
  const [womenDefaultRoundTeeId, setWomenDefaultRoundTeeId] = useState<
    number | null
  >(null);
  const [teeOptions, setTeeOptions] = useState<RoundTeeOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [hydrationRevision, setHydrationRevision] = useState(0);
  const [savedTeeTimeSettings, setSavedTeeTimeSettings] = useState(() => deriveTeeTimeGeneratorSettings([]));
  const [error, setError] = useState<string | null>(null);
  const hydrate = useCallback((response: RoundSetupStatusResponse) => {
    const roundPlayers = response.round.players ?? [];
    const nextDefaultRoundTeeId =
      response.teamAssignment?.defaultRoundTeeId ?? null;
    const nextTeeOptions = response.teamAssignment?.teeOptions ?? [];

    setRoundStatus(response.round);
    setReadiness(response.readiness ?? null);
    const savedGroups = normalizeGroups(response.groups, roundPlayers, nextDefaultRoundTeeId);
    setGroups(initializeGroupDraft(response, savedGroups));
    setSavedTeeTimeSettings(deriveTeeTimeGeneratorSettings(savedGroups));
    setAllRoundPlayers(roundPlayers);
    setRoundFormat(response.round.format ?? null);
    setDefaultRoundTeeId(nextDefaultRoundTeeId);
    setMenDefaultRoundTeeId(
      getDefaultTeeForGender(nextTeeOptions, nextDefaultRoundTeeId, "M"),
    );
    setWomenDefaultRoundTeeId(
      getDefaultTeeForGender(nextTeeOptions, nextDefaultRoundTeeId, "F"),
    );
    setTeeOptions(nextTeeOptions);
    setHydrationRevision((current) => current + 1);
  }, []);

  const reloadPageState = useCallback(async (validate?: (response: RoundSetupStatusResponse) => void): Promise<void> => {
    if (!roundId) {
      return;
    }

    const response = await getRoundSetupStatus(Number(roundId));
    validate?.(response);
    hydrate(response);
  }, [hydrate, roundId]);

  useEffect(() => {
    // StrictMode may start a second initial load before the first resolves.
    // Only the current effect may hydrate the editor or reset its dirty state.
    // Otherwise a late response can undo group assignments made by the user.
    let active = true;

    async function loadPage(): Promise<void> {
      if (!roundId) {
        setError("Missing round id.");
        setLoading(false);
        return;
      }

      try {
        setLoading(true);
        setError(null);
        const response = await getRoundSetupStatus(Number(roundId));
        if (active) {
          hydrate(response);
        }
      } catch (err) {
        if (active) {
          setError(getBackendErrorMessage(err, "Failed to load round groups."));
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void loadPage();
    return () => {
      active = false;
    };
  }, [hydrate, roundId]);

  return {
    groups,
    setGroups,
    roundStatus,
    allRoundPlayers,
    setAllRoundPlayers,
    roundFormat,
    readiness,
    defaultRoundTeeId,
    menDefaultRoundTeeId,
    setMenDefaultRoundTeeId,
    womenDefaultRoundTeeId,
    setWomenDefaultRoundTeeId,
    teeOptions,
    loading,
    hydrationRevision,
    savedTeeTimeSettings,
    error,
    setError,
    reloadPageState,
  };
}
