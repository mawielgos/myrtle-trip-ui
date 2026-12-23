import type { RoundGroupResponse } from "../types/round";
import type { ScoreRow } from "./roundScoringLogic";
import type { ScrambleTeamRow } from "./roundScrambleScoringLogic";

export type ScoringLayout = "grid" | "scorecards";
type Scope<T> = { key: string; label: string; rows: T[] };

// Use tee-sheet membership and seat order, not competition team membership.
// A two-person competition may have two different teams in one foursome.
export function buildPlayerScoringScopes(rows: ScoreRow[], groups: RoundGroupResponse[]): Scope<ScoreRow>[] {
  const byPlayerId = new Map(rows.map(row => [row.playerId, row]));
  const assigned = new Set<number>();
  const scopes: Scope<ScoreRow>[] = [];
  for (const group of [...groups].sort((a, b) => a.groupNumber - b.groupNumber)) {
    const members: ScoreRow[] = [];
    for (const member of [...group.players].sort((a, b) =>
      (a.seatOrder ?? Number.MAX_SAFE_INTEGER) - (b.seatOrder ?? Number.MAX_SAFE_INTEGER))) {
      const row = byPlayerId.get(member.playerId);
      if (!row || assigned.has(member.playerId)) continue;
      assigned.add(member.playerId);
      members.push(row);
    }
    if (members.length) scopes.push({
      key: `group-${group.groupId}`,
      label: `Group ${group.groupNumber} (${members.length})`,
      rows: members,
    });
  }
  const unassigned = rows.filter(row => !assigned.has(row.playerId));
  if (unassigned.length && scopes.length) scopes.push({
    key: "unassigned", label: `Unassigned (${unassigned.length})`, rows: unassigned,
  });
  return [{ key: "all", label: `All golfers (${rows.length})`, rows }, ...scopes];
}

export function buildScrambleScoringScopes(rows: ScrambleTeamRow[]): Scope<ScrambleTeamRow>[] {
  return [
    { key: "all", label: `All teams (${rows.length})`, rows },
    ...rows.map(row => ({ key: `team-${row.roundTeamId}`, label: row.teamName, rows: [row] })),
  ];
}

export function resolveScoringLayout(adaptive: boolean, tablet: boolean, portrait: boolean, choice?: ScoringLayout): ScoringLayout {
  if (!adaptive) return "grid";
  if (!tablet) return "scorecards";
  return choice ?? (portrait ? "scorecards" : "grid");
}
