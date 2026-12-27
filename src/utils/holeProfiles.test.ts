import { describe, expect, it } from "vitest";
import { buildNamedHoleProfiles, summarizeHoleProfiles, sumKnownPars } from "./holeProfiles";

const holes = Array.from({ length: 18 }, (_, i) => i + 1);
const mens = holes.map(holeNumber => ({ holeNumber, par: 4, handicap: holeNumber }));
const womens = holes.map(holeNumber => ({ holeNumber, par: holeNumber === 18 ? 5 : 4, handicap: 19 - holeNumber }));

describe("round hole profiles", () => {
  it("keeps shared pars and stroke indexes unchanged for uniform rounds", () => {
    const result = summarizeHoleProfiles(holes, [mens, [...mens].reverse()]);
    expect(result.mixed).toBe(false);
    expect(result.varyingPar).toBe(false);
    expect(sumKnownPars(result.common)).toBe(72);
    expect(result.common[17].handicap).toBe(18);
  });

  it("never publishes the first golfer's par or stroke index as shared when they differ", () => {
    const result = summarizeHoleProfiles(holes, [mens, womens]);
    expect(result.mixed).toBe(true);
    expect(result.varyingPar).toBe(true);
    expect(result.common[0]).toMatchObject({ par: 4, handicap: null });
    expect(result.common[17]).toMatchObject({ par: null, handicap: null });
    expect(sumKnownPars(result.common)).toBe(0);
    expect(sumKnownPars(result.common.slice(0, 9))).toBe(36);
    expect(summarizeHoleProfiles(holes, [womens, mens]).common).toEqual(result.common);
  });

  it("retains common par when only stroke allocation differs", () => {
    const result = summarizeHoleProfiles(holes, [mens, womens.map(h => ({ ...h, par: 4 }))]);
    expect(result.mixed).toBe(true);
    expect(result.varyingPar).toBe(false);
    expect(sumKnownPars(result.common)).toBe(72);
  });

  it("does not claim shared values when some profile data is unavailable", () => {
    const result = summarizeHoleProfiles(holes, [mens, []]);
    expect(result.mixed).toBe(true);
    expect(result.varyingPar).toBe(false);
    expect(result.common.every(h => h.par === null && h.handicap === null)).toBe(true);
    expect(sumKnownPars(result.common)).toBe(0);
  });
});

describe("named tee profiles", () => {
  it("distinguishes different frozen hole data without mixing up golfers with the same tee name", () => {
    const result = buildNamedHoleProfiles(holes, [
      { scorecardId: 1, teeName: "White", gender: "M", holes: mens },
      { scorecardId: 2, teeName: "White", gender: "F", holes: womens },
      { scorecardId: 3, teeName: "White", gender: "M", holes: mens },
      { scorecardId: 4, teeName: "White", gender: "M", holes: [] },
      { scorecardId: 5, teeName: "Red", gender: "M", holes: mens },
    ]);
    expect(result.profiles.map(p => p.label)).toEqual([
      "White · Men · Profile 1", "White · Women", "White · Men · Profile 2", "Red",
    ]);
    expect(result.labelsByScorecard.get(3)).toBe(result.labelsByScorecard.get(1));
    expect(result.labelsByScorecard.get(4)).not.toBe(result.labelsByScorecard.get(1));
    expect(result.profiles[2].profile.every(h => h.par == null && h.handicap == null)).toBe(true);
  });
});
