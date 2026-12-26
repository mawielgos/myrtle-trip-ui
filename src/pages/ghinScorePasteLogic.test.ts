import { describe, expect, it } from "vitest";
import { parseGhinScorePaste, parseGhinScoreDate } from "./ghinScorePasteLogic";
import { detailedGhinPaste, lookupGhinPaste, lookupGhinTabPaste, partialRoundGhinPaste } from "./ghinScorePasteFixtures";
import { parseScoreHistoryDate, formatScoreHistoryDate } from "./tripManualScoreHistoryLogic";

describe("GHIN clipboard import", () => {
  it("reads all 20 detailed scores and preserves exact dates and courses", () => {
    const rows = parseGhinScorePaste(detailedGhinPaste);
    expect(rows).toHaveLength(20);
    expect(rows[0]).toMatchObject({ scoreDate: "2026-11-10", grossScore: 87, scoreType: "H", courseName: "Glenview Park Golf Club", postingOrder: 1 });
    expect(rows[1].scoreDate).toBe("2026-11-06");
    expect(rows[9]).toMatchObject({ scoreDate: "2026-10-19", grossScore: 40, scoreType: "N", holesPlayed: 9, differential: 12.8, courseRating: 34, slope: 122, courseName: "Willow Hill Golf Course" });
    expect(rows[19]).toMatchObject({ scoreDate: "2026-09-12", differential: 9.3, postingOrder: 20 });
  });

  it("reads the complete 20-score golfer lookup with only month/year and no course", () => {
    const rows = parseGhinScorePaste(lookupGhinPaste);
    expect(rows).toHaveLength(20);
    expect(rows.every(r => r.courseName === "")).toBe(true);
    expect(rows.slice(0, 3).map(r => r.scoreDate)).toEqual(Array(3).fill("2026-11-01"));
    expect(rows.map(r => r.postingOrder)).toEqual(Array.from({length:20}, (_, i) => i+1));
    expect(rows[19]).toMatchObject({ pcc: "-1", differential: 18.1, grossScore: 91, displayDate: "07/2026" });
  });

  it("accepts browser tab-separated clipboard text with the same results", () => {
    expect(parseGhinScorePaste(lookupGhinTabPaste)).toEqual(parseGhinScorePaste(lookupGhinPaste));
  });

  it("does not discard identical monthly results or interpret the counting star as exclusion", () => {
    const row = "91A\t11/2026\t66.4/115\t-\t24.2";
    const rows = parseGhinScorePaste(`${row}\n* ${row}`);
    expect(rows).toHaveLength(2);
    expect(rows.map(r => r.postingOrder)).toEqual([1,2]);
    expect(rows[0].differential).toBe(rows[1].differential);
  });

  it("imports all 20 lookup rows when GHIN copies differential indicators onto separate lines", () => {
    // An actual golfer lookup with indicators on the final four differentials.
    const paste = [
      "88H|11/2026|69.4/131|-|16.0",
      "93H|11/2026|70.8/136|-|18.4",
      "94H|10/2026|70.8/136|-|19.3",
      "88H|10/2026|69.4/131|-|16.0",
      "* 87H|10/2026|68.9/129|-|15.9",
      "89H|10/2026|69.4/131|-|16.9",
      "93H|10/2026|69.4/131|-|20.4",
      "* 88C|09/2026|70.8/136|-|14.3",
      "* 88H|09/2026|70.8/136|-|14.3",
      "95H|09/2026|70.8/136|-|20.1",
      "95H|09/2026|70.8/136|-|20.1",
      "* 88H|08/2026|70.8/136|-|14.3",
      "95H|08/2026|69.4/131|-1|22.9",
      "* 88H|08/2026|70.8/136|-1|15.1",
      "87H|08/2026|68.9/129|-1|16.7",
      "90H|08/2026|70.8/136|-|16.0",
      "* 79C|07/2026|68.7/128|-|8.1|!",
      "90H|07/2026|68.9/129|-|17.5|!",
      "* 88H|07/2026|69.4/131|-|15.0|!",
      "* 89H|07/2026|70.8/136|-|14.1|!",
    ].join("\n").replace(/\|/g, "\n");
    const rows = parseGhinScorePaste(paste);
    expect(rows).toHaveLength(20);
    expect(rows.every(r => r.courseName === "")).toBe(true);
    expect(rows.map(r => r.postingOrder)).toEqual(Array.from({length:20}, (_, i) => i+1));
    expect(rows.slice(12, 15).map(r => r.pcc)).toEqual(["-1", "-1", "-1"]);
    expect(rows.slice(16).map(r => r.differential)).toEqual([8.1, 17.5, 15.0, 14.1]);
    expect(rows[16]).toMatchObject({ grossScore: 79, scoreType: "C", holesPlayed: 18 });
    expect(rows[19]).toMatchObject({ grossScore: 89, postingOrder: 20 });
  });

  it("accepts attached and standalone differential indicators without losing course names or changing values", () => {
    const lookup = "79C\t07/2026\t68.7/128\t-\t8.1 !\n90H\t07/2026\t68.9/129\t-\t17.5ⓘ";
    expect(parseGhinScorePaste(lookup).map(r => r.differential)).toEqual([8.1, 17.5]);
    const detailed = "79C\n07/14/2026\n68.7/128\n-\n8.1\n!\nGlenview Park Golf Club";
    expect(parseGhinScorePaste(detailed)[0]).toMatchObject({ courseName: "Glenview Park Golf Club", differential: 8.1 });
    const detailedAttached = detailed.replace("8.1\n!", "8.1 ℹ️");
    expect(parseGhinScorePaste(detailedAttached)).toEqual(parseGhinScorePaste(detailed));
  });

  it("does not accept a differential indicator instead of a numeric value or skip unexpected tokens", () => {
    const first = "79C\n07/2026\n68.7/128\n-\n";
    const second = "90H\n07/2026\n68.9/129\n-\n17.5";
    expect(() => parseGhinScorePaste(first + "!\n" + second)).toThrow(/Score 1: A posted GHIN differential/);
    expect(() => parseGhinScorePaste(first + "8.1?\n" + second)).toThrow(/Score 1: A posted GHIN differential/);
    expect(() => parseGhinScorePaste("Score\nDate\nDifferential\n" + first + "8.1\nunknown\n" + second)).toThrow(/Score 2/);
  });

  it("imports the real 20-score lookup including the split 14-hole score", () => {
    const rows = parseGhinScorePaste(partialRoundGhinPaste);
    expect(rows).toHaveLength(20);
    expect(rows[5]).toMatchObject({ grossScore: 47, scoreType: "N", holesPlayed: 9, differential: 23.7 });
    expect(rows[19]).toMatchObject({
      postingOrder: 20, grossScore: 79, scoreType: "H", scoreDate: "2026-06-01",
      courseRating: 68.9, slope: 129, pcc: "-", differential: 29.0, holesPlayed: 14,
    });
    expect(rows.map(r => r.differential).sort((a,b) => a-b).slice(0,8)
      .reduce((sum, n) => sum+n, 0) / 8).toBeCloseTo(21.8375);
  });

  it("accepts combined, split, tab-separated and Markdown partial scores", () => {
    for (const score of ["79(14)Hi", "79 (14) Hⓘ", "79\n(14)Hi", "79(14)\tHi",
      "79\n(14)\nH\ni", "**\\* 79(14)Hi**"]) {
      expect(parseGhinScorePaste(score + "\n06/2026\n68.9/129\n-\n29.0")[0])
        .toMatchObject({ grossScore: 79, holesPlayed: 14, scoreType: "H", differential: 29.0 });
    }
  });

  it("recognizes a split partial score following a headerless row and retains detailed course names", () => {
    const first = "91A\n06/2026\n69.4/131\n-\n18.6";
    const second = "79\n(14)\nHi\n06/2026\n68.9/129\n-\n29.0";
    expect(parseGhinScorePaste(first + "\n" + second)).toHaveLength(2);
    const detail = parseGhinScorePaste(first + "\nCourse One\n" + second.replace("06/2026", "06/15/2026") + "\nCourse Two");
    expect(detail[1]).toMatchObject({ courseName: "Course Two", scoreDate: "2026-06-15", holesPlayed: 14, differential: 29 });
  });

  it("rejects invalid partial-hole counts, contradictory N scores and missing differentials", () => {
    for (const score of ["79(8)H", "79(19)H", "79(14)N", "79(0)H", "79(14)", "79(14)X"]) {
      expect(() => parseGhinScorePaste(score + "\n06/2026\n68.9/129\n-\n29.0")).toThrow(/Score 1/);
    }
    expect(() => parseGhinScorePaste("79\n(14)\nHi\n06/2026\n68.9/129\n-"))
      .toThrow(/posted GHIN differential/);
  });

  it("rejects malformed or truncated rows instead of importing a partial snapshot", () => {
    expect(() => parseGhinScorePaste(lookupGhinTabPaste.replace("24.2", ""))).toThrow(/Score 1/);
    expect(() => parseGhinScorePaste(detailedGhinPaste.replace("Willow Hill Golf Course", ""))).toThrow(/Score 10/);
    expect(() => parseGhinScorePaste(lookupGhinTabPaste + "\n92A")).toThrow(/Score 21/);
    expect(() => parseGhinScorePaste("Score\nDate\nRevision Scores")).toThrow(/at least one/);
  });

  it("rejects invalid dates and keeps valid calendar days", () => {
    expect(() => parseGhinScoreDate("02/29/2026")).toThrow();
    expect(() => parseGhinScoreDate("13/2026")).toThrow();
    expect(parseGhinScoreDate("02/29/2024").iso).toBe("2024-02-29");
    expect(parseGhinScoreDate("11/2026").display).toBe("11/2026");
  });

  it("preserves imported full dates when existing manual entries are edited", () => {
    expect(parseScoreHistoryDate("11/10/2026", 1)).toBe("2026-11-10");
    expect(parseScoreHistoryDate("2026-11-10", 1)).toBe("2026-11-10");
    expect(parseScoreHistoryDate("11/26", 1)).toBe("2026-11-01");
    expect(formatScoreHistoryDate("2026-11-10")).toBe("11/10/2026");
    expect(formatScoreHistoryDate("2026-11-01")).toBe("11/2026");
  });
});
