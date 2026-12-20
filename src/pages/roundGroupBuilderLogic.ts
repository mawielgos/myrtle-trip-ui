import type { UiGroup, UiPlayer } from "./roundGroupsLogic";

export type GroupMoveResult = { groups: UiGroup[]; error?: string };

function reseat(players: UiPlayer[]): UiPlayer[] {
  return players.map((player, index) => ({ ...player, seatOrder: index + 1 }));
}

/**
 * Move an active golfer into a tee-sheet slot or to another position in the
 * same group. targetIndex is an insertion boundary in the original target
 * list (before removal), so dragging to the bottom of a full foursome works.
 */
export function placeGroupPlayer(
  groups: UiGroup[],
  player: UiPlayer,
  targetGroupNumber: number,
  defaultRoundTeeId: number | null,
  targetIndex?: number,
): GroupMoveResult {
  const source = groups.find(group => group.players.some(p => p.playerId === player.playerId));
  const target = groups.find(group => group.groupNumber === targetGroupNumber);
  const currentPlayer = source?.players.find(p => p.playerId === player.playerId) ?? player;
  if ((currentPlayer.participationStatus ?? "ACTIVE") !== "ACTIVE") {
    return { groups, error: "Only active golfers can be assigned to groups." };
  }
  if (!target) {
    return { groups, error: "The selected group is no longer available." };
  }
  if (source !== target && target.players.length >= 4) {
    return { groups, error: `Group ${targetGroupNumber} already has 4 players. Move one to the hold area first.` };
  }

  const originalIndex = target.players.findIndex(p => p.playerId === player.playerId);
  const targetPlayers = target.players.filter(p => p.playerId !== player.playerId);
  const boundary = Math.max(0, Math.min(targetIndex ?? target.players.length, target.players.length));
  const adjusted = boundary - (originalIndex >= 0 && originalIndex < boundary ? 1 : 0);
  const insertAt = Math.max(0, Math.min(adjusted, targetPlayers.length));
  if (source === target && insertAt === originalIndex) return { groups };

  targetPlayers.splice(insertAt, 0, {
    ...currentPlayer,
    roundTeeId: currentPlayer.roundTeeId ?? defaultRoundTeeId,
  });
  return {
    groups: groups.map(group => {
      if (group === target) return { ...group, players: reseat(targetPlayers) };
      if (group === source) {
        return { ...group, players: reseat(group.players.filter(p => p.playerId !== player.playerId)) };
      }
      return group;
    }),
  };
}

/** Exchange the golfers in adjacent tee-sheet slots, not the slots themselves.
 * Group identity, start hole and manually entered tee time remain intact. */
export function moveGroupToAdjacentSlot(
  groups: UiGroup[],
  groupNumber: number,
  direction: "earlier" | "later",
): UiGroup[] {
  const sorted = [...groups].sort((a, b) => a.groupNumber - b.groupNumber);
  const index = sorted.findIndex(group => group.groupNumber === groupNumber);
  const adjacent = sorted[index + (direction === "earlier" ? -1 : 1)];
  const source = sorted[index];
  if (!source || !adjacent) return groups;
  return groups.map(group => {
    if (group === source) return { ...group, players: reseat(adjacent.players) };
    if (group === adjacent) return { ...group, players: reseat(source.players) };
    return group;
  });
}
