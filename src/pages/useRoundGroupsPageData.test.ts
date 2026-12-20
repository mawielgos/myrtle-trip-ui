import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getRoundSetupStatus } from "../api/roundSetupApi";
import type { RoundSetupStatusResponse } from "../types/round";
import { useRoundGroupsInteractions } from "./useRoundGroupsInteractions";
import { useRoundGroupsPageData } from "./useRoundGroupsPageData";

vi.mock("../api/roundSetupApi", () => ({
  getRoundSetupStatus: vi.fn(),
}));

const getSetupStatus = vi.mocked(getRoundSetupStatus);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function unassignedSnapshot(): RoundSetupStatusResponse {
  return {
    roundId: 13,
    round: {
      roundId: 13,
      courseName: "Test Course",
      teeName: "White",
      roundDate: "2027-09-02",
      format: "STROKE_PLAY",
      finalized: false,
      players: [{
        scorecardId: 101,
        playerId: 27,
        playerName: "Test Player",
        courseHandicap: 0,
        playingHandicap: 0,
        roundTeeId: 4,
        participationStatus: "ACTIVE",
      }],
    },
    groups: {
      roundId: 13,
      groups: [{ groupId: 24, groupNumber: 1, players: [] }],
    },
    readiness: {
      roundId: 13,
      groupsReady: false,
      teamsReady: true,
      teesReady: true,
      scorecardsReady: true,
      readyForScoring: false,
      ready: false,
      blockingIssues: ["Player is unassigned."],
      warnings: [],
    },
    teamAssignment: {
      roundId: 13,
      defaultRoundTeeId: 4,
      teeOptions: [],
      teams: [],
      unassignedPlayers: [],
    },
  };
}

function renderGroupsEditor() {
  return renderHook(() => {
    const data = useRoundGroupsPageData({ roundId: "13" });
    const interactions = useRoundGroupsInteractions({
      ...data,
      readOnly: false,
      readOnlyReason: null,
    });
    return { data, interactions };
  }, { reactStrictMode: true });
}

afterEach(() => {
  cleanup();
  getSetupStatus.mockReset();
});

describe("Round Groups initial loading", () => {
  it("ignores an obsolete StrictMode load that finishes after the user reassigns a player", async () => {
    const obsolete = deferred<RoundSetupStatusResponse>();
    const current = deferred<RoundSetupStatusResponse>();
    getSetupStatus
      .mockReturnValueOnce(obsolete.promise)
      .mockReturnValueOnce(current.promise);

    const { result } = renderGroupsEditor();
    expect(getSetupStatus).toHaveBeenCalledTimes(2);
    expect(result.current.data.loading).toBe(true);

    // The second request wins the race and opens the editor.
    await act(async () => {
      current.resolve(unassignedSnapshot());
    });
    expect(result.current.data.loading).toBe(false);
    expect(result.current.data.hydrationRevision).toBe(1);
    expect(result.current.interactions.unassignedPlayers).toHaveLength(1);

    // Use the same interaction hook as the actual Group 1 assignment button.
    act(() => {
      const player = result.current.interactions.unassignedPlayers[0];
      result.current.interactions.movePlayerToGroup(player, 1);
    });
    expect(result.current.interactions.dirty).toBe(true);
    expect(result.current.interactions.unassignedPlayers).toHaveLength(0);
    expect(result.current.data.groups[0].players[0].playerId).toBe(27);

    // The first response contains the original unassigned state. It must not
    // overwrite the in-progress assignment or clear the dirty/save state.
    await act(async () => {
      obsolete.resolve(unassignedSnapshot());
    });
    expect(result.current.data.hydrationRevision).toBe(1);
    expect(result.current.interactions.dirty).toBe(true);
    expect(result.current.interactions.unassignedPlayers).toHaveLength(0);
    expect(result.current.data.groups[0].players.map(p => p.playerId)).toEqual([27]);
    expect(result.current.data.error).toBeNull();

    // An intentional reload after a successful save must still hydrate the
    // committed assignment and clear the dirty state.
    const saved = unassignedSnapshot();
    saved.groups.groups[0].players = [
      { playerId: 27, playerName: "Test Player", seatOrder: 1 },
    ];
    getSetupStatus.mockResolvedValueOnce(saved);
    await act(async () => {
      await result.current.data.reloadPageState();
    });
    expect(result.current.data.hydrationRevision).toBe(2);
    expect(result.current.interactions.dirty).toBe(false);
    expect(result.current.interactions.unassignedPlayers).toHaveLength(0);
    expect(result.current.data.groups[0].players.map(p => p.playerId)).toEqual([27]);
  });

  it("initializes tee-time controls from persisted groups without changing a local draft", async () => {
    const snapshot = unassignedSnapshot();
    snapshot.groups.groups = [
      { groupId: 24, groupNumber: 1, teeTime: "11:00:00", startingHole: 1, players: [] },
      { groupId: 25, groupNumber: 2, teeTime: "11:12:00", startingHole: 1, players: [] },
    ];
    const initial = deferred<RoundSetupStatusResponse>();
    getSetupStatus.mockReturnValue(initial.promise);
    const { result } = renderGroupsEditor();
    await act(async () => { initial.resolve(snapshot); });
    expect(result.current.interactions.teeTimeStart).toBe("11:00");
    expect(result.current.interactions.teeTimeIntervalMinutes).toBe("12");
    expect(result.current.interactions.groupsStartingOnTen).toBe("0");
    act(() => {
      result.current.interactions.setTeeTimeStart("12:00");
      result.current.interactions.movePlayerToGroup(result.current.interactions.unassignedPlayers[0], 1);
    });
    expect(result.current.interactions.teeTimeStart).toBe("12:00");
    expect(result.current.interactions.dirty).toBe(true);
    await act(async () => { await result.current.data.reloadPageState(); });
    expect(result.current.interactions.teeTimeStart).toBe("11:00");
    expect(result.current.interactions.dirty).toBe(false);
  });

  it("ignores an obsolete load failure without clearing the current loading state", async () => {
    const obsolete = deferred<RoundSetupStatusResponse>();
    const current = deferred<RoundSetupStatusResponse>();
    getSetupStatus
      .mockReturnValueOnce(obsolete.promise)
      .mockReturnValueOnce(current.promise);

    const { result } = renderGroupsEditor();
    expect(getSetupStatus).toHaveBeenCalledTimes(2);

    await act(async () => {
      obsolete.reject(new Error("Obsolete request failed"));
    });
    expect(result.current.data.loading).toBe(true);
    expect(result.current.data.error).toBeNull();
    expect(result.current.data.hydrationRevision).toBe(0);

    await act(async () => {
      current.resolve(unassignedSnapshot());
    });
    expect(result.current.data.loading).toBe(false);
    expect(result.current.data.error).toBeNull();
    expect(result.current.data.hydrationRevision).toBe(1);
    expect(result.current.interactions.unassignedPlayers).toHaveLength(1);
  });
});
