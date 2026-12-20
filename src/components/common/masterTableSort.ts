export type SortValue = string | number | null | undefined;
export type MasterTableSort = { key: string; direction: "asc" | "desc" };

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Stable, non-mutating sort; missing data stays last in either direction. */
export function sortMasterRows<T>(
  rows: readonly T[], value: (row: T) => SortValue, direction: "asc" | "desc",
): T[] {
  return [...rows].sort((a, b) => {
    const left = value(a), right = value(b);
    const missing = (item: SortValue) => item == null || (typeof item === "string" && !item.trim());
    if (missing(left)) return missing(right) ? 0 : 1;
    if (missing(right)) return -1;
    const result = typeof left === "number" && typeof right === "number"
      ? left - right : collator.compare(String(left).trim(), String(right).trim());
    return direction === "asc" ? result : -result;
  });
}
