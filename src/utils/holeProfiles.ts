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

export type NamedHoleProfileSource = {
  scorecardId: number;
  teeName?: string | null;
  gender?: string | null;
  holes: readonly HoleScoreDto[];
};

/** Keep actual frozen hole values separate even when the tee names match. */
export function buildNamedHoleProfiles(holes: number[], sources: readonly NamedHoleProfileSource[]) {
  const groups = new Map<string, {
    teeName: string;
    profile: HoleProfile;
    genders: Set<string>;
    scorecardIds: Set<number>;
    label: string;
  }>();
  for (const source of sources) {
    const teeName = source.teeName?.trim() || "Unknown tee";
    const profile = normalizeHoleProfile(holes, source.holes);
    const key = JSON.stringify([teeName, holeProfileKey(profile)]);
    let group = groups.get(key);
    if (!group) {
      group = { teeName, profile, genders: new Set(), scorecardIds: new Set(), label: teeName };
      groups.set(key, group);
    }
    const gender = source.gender?.trim().toUpperCase();
    group.genders.add(gender === "F" ? "Women" : gender === "M" ? "Men" : "Unknown rating");
    group.scorecardIds.add(source.scorecardId);
  }
  const profiles = [...groups.values()];
  for (const group of profiles) {
    if (profiles.filter(other => other.teeName === group.teeName).length > 1) {
      group.label = group.teeName + " · " + [...group.genders].sort().join(" / ");
    }
  }
  // Legacy snapshots can share both name and rating gender but contain different
  // hole values. Only in this ambiguous case is an additional identifier needed.
  const byLabel = new Map<string, typeof profiles>();
  for (const group of profiles) {
    const duplicates = byLabel.get(group.label) ?? [];
    duplicates.push(group);
    byLabel.set(group.label, duplicates);
  }
  for (const duplicates of byLabel.values()) {
    if (duplicates.length > 1) {
      duplicates.sort((a, b) => holeProfileKey(a.profile).localeCompare(holeProfileKey(b.profile)));
      duplicates.forEach((group, i) => { group.label += ` · Profile ${i + 1}`; });
    }
  }
  const labelsByScorecard = new Map<number, string>();
  for (const group of profiles) {
    for (const id of group.scorecardIds) labelsByScorecard.set(id, group.label);
  }
  return { profiles, mixed: profiles.length > 1, labelsByScorecard };
}
