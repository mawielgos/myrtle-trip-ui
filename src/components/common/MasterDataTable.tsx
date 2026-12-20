import { useState, type ReactNode, type RefObject } from "react";
import { sortMasterRows, type MasterTableSort, type SortValue } from "./masterTableSort";
import "./MasterDataTable.css";

export type MasterColumn<T> = {
  key: string;
  label: string;
  value?: (row: T) => SortValue;
  render: (row: T) => ReactNode;
  className?: string;
};

type Props<T> = {
  rows: readonly T[];
  columns: readonly MasterColumn<T>[];
  rowKey: (row: T) => number | string;
  label: string;
  emptyMessage: string;
  defaultSort: string;
  hidden?: boolean;
  scrollRef?: RefObject<HTMLDivElement | null>;
};

export default function MasterDataTable<T>({
  rows, columns, rowKey, label, emptyMessage, defaultSort, hidden, scrollRef,
}: Props<T>) {
  const [sort, setSort] = useState<MasterTableSort>({ key: defaultSort, direction: "asc" });
  const selected = columns.find(column => column.key === sort.key);
  const sorted = selected?.value ? sortMasterRows(rows, selected.value, sort.direction) : rows;
  if (hidden) return null;

  return <div className="gem-master-scroll" ref={scrollRef} tabIndex={0} role="region" aria-label={label}>
    <table className="gem-master-table" aria-label={label}>
      <thead><tr>{columns.map(column => {
        const active = sort.key === column.key;
        return <th key={column.key} scope="col" className={column.className}
          aria-sort={column.value ? active ? sort.direction === "asc" ? "ascending" : "descending" : "none" : undefined}>
          {column.value ? <button type="button" className="gem-sort-heading" onClick={() => setSort(previous => ({
            key: column.key,
            direction: previous.key === column.key && previous.direction === "asc" ? "desc" : "asc",
          }))}>
            {column.label}<span className="gem-sort-arrow" aria-hidden="true">{active ? sort.direction === "asc" ? "↑" : "↓" : "↕"}</span>
          </button> : column.label}
        </th>;
      })}</tr></thead>
      <tbody>
        {sorted.length === 0 ? <tr><td colSpan={columns.length} className="gem-master-empty">{emptyMessage}</td></tr>
          : sorted.map(row => <tr key={rowKey(row)}>{columns.map(column =>
            <td key={column.key} className={column.className}>{column.render(row)}</td>
          )}</tr>)}
      </tbody>
    </table>
  </div>;
}
