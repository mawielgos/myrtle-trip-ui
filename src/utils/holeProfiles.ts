import type { HoleScoreDto } from "../types/round";

export type HoleProfile = Array<{ holeNumber: number; par: number | null; handicap: number | null; strokes: null }>;

export function normalizeHoleProfile(holes: number[], source: readonly HoleScoreDto[]): HoleProfile {
  return holes.map(holeNumber => {
    const hole = source.find(value => value.holeNumber === holeNumber);
    return {
      holeNumber,
      par: hole?.par ?? null,
      handicap: hole?.handicap ?? null,
      strokes: null,
    };
  });
}

function sharedValue(values: Array<number | null>): number | null {
  return values.length > 0 && values.every(value => value === values[0]) ? values[0] : null;
}

export function holeProfileKey(profile: HoleProfile): string {
  return JSON.stringify(profile.map(hole => [hole.par, hole.handicap]));
}

/** Never treat the first golfer's hole data as common data for everyone. */
export function summarizeHoleProfiles(holes: number[], sources: ReadonlyArray<readonly HoleScoreDto[]>) {
  const profiles = sources.map(source => normalizeHoleProfile(holes, source));
  const common: HoleProfile = holes.map((holeNumber, i) => ({
    holeNumber,
    par: sharedValue(profiles.map(profile => profile[i].par)),
    handicap: sharedValue(profiles.map(profile => profile[i].handicap)),
    strokes: null,
  }));
  return {
    common,
    mixed: new Set(profiles.map(holeProfileKey)).size > 1,
    varyingPar: holes.some((_, i) =>
      new Set(profiles.map(profile => profile[i].par).filter(value => value != null)).size > 1),
  };
}

/** Unknown or varying pars cannot form a meaningful shared par total. */
export function sumKnownPars(holes: ReadonlyArray<{ par?: number | null }>): number {
  return holes.length > 0 && holes.every(hole => hole.par != null && hole.par > 0)
    ? holes.reduce((sum, hole) => sum + (hole.par ?? 0), 0)
    : 0;
}
