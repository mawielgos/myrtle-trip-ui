import { describe, expect, it } from "vitest";
import { sortMasterRows } from "./masterTableSort";

describe("Master list sorting", () => {
  it("sorts names naturally and case-insensitively", () => {
    const rows = ["Course 10", "course 2", "Alpha"];
    expect(sortMasterRows(rows, row => row, "asc")).toEqual(["Alpha", "course 2", "Course 10"]);
    expect(sortMasterRows(rows, row => row, "desc")).toEqual(["Course 10", "course 2", "Alpha"]);
  });
  it("ignores surrounding whitespace when ordering names", () => {
    const rows = ["  Vista Vallarta", "Barefoot Landing", " Caledonia "];
    expect(sortMasterRows(rows, row => row, "asc")).toEqual(["Barefoot Landing", " Caledonia ", "  Vista Vallarta"]);
    expect(rows[0]).toBe("  Vista Vallarta");
  });
  it("sorts numeric values numerically, leaving source rows unchanged", () => {
    const rows = [11, 2, 9];
    expect(sortMasterRows(rows, row => row, "asc")).toEqual([2, 9, 11]);
    expect(rows).toEqual([11, 2, 9]);
  });
  it("keeps missing values last in either direction", () => {
    const rows = [null, 10, undefined, 2];
    expect(sortMasterRows(rows, row => row, "asc")).toEqual([2, 10, null, undefined]);
    expect(sortMasterRows(rows, row => row, "desc")).toEqual([10, 2, null, undefined]);
  });
  it("preserves original row order when keys compare equally", () => {
    const rows = [{ name: "Smith", id: 1 }, { name: "smith", id: 2 }];
    expect(sortMasterRows(rows, row => row.name, "desc")).toEqual(rows);
  });
});
