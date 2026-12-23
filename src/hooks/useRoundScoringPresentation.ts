import { useEffect, useMemo, useState } from "react";
import type { RoundGroupResponse } from "../types/round";
import type { ScoreRow } from "../pages/roundScoringLogic";
import type { ScrambleTeamRow } from "../pages/roundScrambleScoringLogic";

import {
  buildPlayerScoringScopes,
  buildScrambleScoringScopes,
  resolveScoringLayout,
  type ScoringLayout,
} from "../pages/roundScoringPresentationLogic";

const adaptiveQuery = "screen and (max-width: 1100px), screen and (max-width: 1366px) and (hover: none) and (pointer: coarse)";
const tabletQuery = "screen and (min-width: 700px) and (min-height: 500px)";
const portraitQuery = "screen and (orientation: portrait)";

function useMediaMatch(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(query).matches,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", update);
      return () => media.removeEventListener("change", update);
    }
    media.addListener?.(update);
    return () => media.removeListener?.(update);
  }, [query]);
  return matches;
}

export function useRoundScoringPresentation(
  roundId: number,
  rows: ScoreRow[],
  groups: RoundGroupResponse[],
  scrambleRows: ScrambleTeamRow[],
  isScramble: boolean,
  holeEntry: boolean,
) {
  const adaptive = useMediaMatch(adaptiveQuery);
  const tablet = useMediaMatch(tabletQuery);
  const portrait = useMediaMatch(portraitQuery);
  // Keep these preferences in the page (not the scoring view, which unmounts
  // while saves reload the data). They are intentionally local to this round.
  const [layoutChoice, setLayoutChoice] = useState<{ roundId: number; value: ScoringLayout }>();
  const [scopeChoice, setScopeChoice] = useState<{ roundId: number; key: string }>();
  const layout = resolveScoringLayout(adaptive, tablet, portrait,
    layoutChoice?.roundId === roundId ? layoutChoice.value : undefined);
  const playerScopes = useMemo(() => buildPlayerScoringScopes(rows, groups), [rows, groups]);
  const teamScopes = useMemo(() => buildScrambleScoringScopes(scrambleRows), [scrambleRows]);
  const scopes = isScramble ? teamScopes : playerScopes;
  const selectedKey = scopeChoice?.roundId === roundId &&
    scopes.some(scope => scope.key === scopeChoice.key)
    ? scopeChoice.key
    : scopes[1]?.key ?? "all";
  const filtering = holeEntry && layout === "scorecards";
  return {
    layout,
    adaptive,
    allowLayoutSwitch: adaptive && tablet,
    setLayout: (value: ScoringLayout) => setLayoutChoice({ roundId, value }),
    scopes,
    selectedKey,
    setScope: (key: string) => setScopeChoice({ roundId, key }),
    visibleRows: !isScramble && filtering ? playerScopes.find(scope => scope.key === selectedKey)?.rows ?? rows : rows,
    visibleScrambleRows: isScramble && filtering ? teamScopes.find(scope => scope.key === selectedKey)?.rows ?? scrambleRows : scrambleRows,
  };
}

export type RoundScoringPresentation = ReturnType<typeof useRoundScoringPresentation>;
