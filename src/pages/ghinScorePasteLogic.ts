/** GHIN golfer lookup hides the day and course. Keep the exact date when supplied;
 * otherwise use GEM's existing first-of-month storage convention. */
export function parseGhinScoreDate(text: string): { iso: string; display: string } {
  const value = text.trim();
  const full = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const month = /^(\d{1,2})\/(\d{2}|\d{4})$/.exec(value);
  if (!full && !iso && !month) throw new Error("Expected MM/YYYY or MM/DD/YYYY.");
  const y = Number(full ? full[3] : iso ? iso[1] : month![2]);
  const year = month && y < 100 ? 2000 + y : y;
  const m = Number(full ? full[1] : iso ? iso[2] : month![1]);
  const d = Number(full ? full[2] : iso ? iso[3] : 1);
  const date = new Date(Date.UTC(year, m - 1, d));
  if (year < 1900 || year > 9999 || date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    throw new Error("Invalid score date.");
  }
  const mm = String(m).padStart(2, "0");
  const dd = String(d).padStart(2, "0");
  return { iso: `${year}-${mm}-${dd}`, display: month ? `${mm}/${year}` : `${mm}/${dd}/${year}` };
}

export interface GhinPasteRow {
  scoreDate: string;
  displayDate: string;
  courseName: string;
  grossScore: number;
  scoreType: string;
  courseRating: number;
  slope: number;
  pcc: string;
  differential: number;
  holesPlayed: number;
  postingOrder: number;
}

const SCORE = /^\*?\s*(\d{1,3})\s*(?:\(\s*(\d{1,2})\s*\)\s*)?([HACNPE]{1,6})(?:\s*(?:i|ⓘ|ℹ️?))?$/;
const SCORE_NUMBER = /^\*?\s*\d{1,3}$/;
const SCORE_WITH_HOLES = /^\*?\s*\d{1,3}\s*\(\s*\d{1,2}\s*\)$/;
const HOLES_SUFFIX = /^\(\s*\d{1,2}\s*\)(?:\s*[HACNPE]{1,6}(?:\s*(?:i|ⓘ|ℹ️?))?)?$/;
const SCORE_TYPE_SUFFIX = /^[HACNPE]{1,6}(?:\s*(?:i|ⓘ|ℹ️?))?$/;
const SCORE_INDICATOR = /^(?:i|ⓘ|ℹ️?)$/;
const DATE = /^(?:\d{1,2}\/\d{1,2}\/\d{4}|\d{1,2}\/(?:\d{2}|\d{4})|\d{4}-\d{2}-\d{2})$/;
const RATING = /^(\d{1,3}(?:\.\d)?)\s*\/\s*(\d{1,3})$/;
const DIFF = /^([+-]?\d{1,3}(?:\.\d)?)(?:\s*(?:!|ⓘ|ℹ️?))?$/;
const DIFF_INDICATOR = /^(?:!|ⓘ|ℹ️?)$/;
const PCC = /^(?:[-—–]|[+-]?\d)$/;
const HEADERS = new Set(["score", "date", "c.r./slope", "cr/slope", "pcc", "pcc info",
  "info", "differential", "course", "revision scores"]);

function cleanCell(value: string): string {
  return value.replace(/\u00a0/g, " ").replace(/\u200b|\ufeff/g, "")
    .trim().replace(/^#{1,6}\s+/, "").replace(/^\*\*(.*?)\*\*$/, "$1")
    .replace(/\\([*-])/g, "$1").trim();
}

/** GHIN may copy the superscript holes-played count and score type as
 * separate cells (e.g. "79", "(14)", "Hi"). Join only recognized score
 * fragments so a date, differential or unrelated row cannot be consumed. */
function scoreAt(cells: string[], start: number): { match: RegExpExecArray | null; next: number } {
  let value = cells[start] ?? "";
  let next = start + 1;
  if (SCORE_NUMBER.test(value) && HOLES_SUFFIX.test(cells[next] ?? "")) {
    value += " " + cells[next++];
  }
  if (SCORE_WITH_HOLES.test(value) && SCORE_TYPE_SUFFIX.test(cells[next] ?? "")) {
    value += " " + cells[next++];
  }
  const match = SCORE.exec(value);
  if (match && SCORE_INDICATOR.test(cells[next] ?? "")) next++;
  return { match, next };
}

/** Accepts plain clipboard text split into cells by tabs and/or newlines, as well
 * as the copied Markdown representation. No rows are silently dropped. */
export function parseGhinScorePaste(text: string): GhinPasteRow[] {
  const cells = text.split(/[\t\r\n]+/).map(cleanCell).filter(Boolean);
  let i = 0;
  let hasCourseHeader = false;
  let sawHeader = false;
  while (i < cells.length) {
    const h = cells[i].replace(/\s+/g, " ").replace(/\*info\*/i, "info").toLowerCase();
    if (!HEADERS.has(h)) break;
    sawHeader = true;
    if (h === "course") hasCourseHeader = true;
    i++;
  }
  const rows: GhinPasteRow[] = [];
  let detailed: boolean | undefined = sawHeader ? hasCourseHeader : undefined;
  while (i < cells.length) {
    if (/^score type\s*:/i.test(cells[i]) && rows.length > 0 && i === cells.length - 1) break;
    const rowNumber = rows.length + 1;
    const invalid = (detail: string): never => { throw new Error(`Score ${rowNumber}: ${detail}`); };
    if (rowNumber > 20) invalid("Only the latest 20 revision scores may be imported.");
    const parsedScore = scoreAt(cells, i);
    const score = parsedScore.match;
    i = parsedScore.next;
    if (!score || Number(score[1]) < 1) return invalid("Expected a GHIN score such as 91A, 40Ni or 79(14)Hi.");
    const scoreType = score[3];
    const holesPlayed = score[2] == null ? (scoreType.includes("N") ? 9 : 18) : Number(score[2]);
    if (holesPlayed < 9 || holesPlayed > 18 || (scoreType.includes("N") && holesPlayed !== 9)) {
      return invalid("Holes played must be between 9 and 18; N scores must have nine holes.");
    }
    let date: ReturnType<typeof parseGhinScoreDate>;
    try { date = parseGhinScoreDate(cells[i++] ?? ""); }
    catch (error) { return invalid(error instanceof Error ? error.message : "Invalid score date."); }
    const rating = RATING.exec(cells[i++] ?? "");
    if (!rating || Number(rating[1]) <= 0 || Number(rating[2]) <= 0) return invalid("Invalid course rating/slope.");
    const pcc = cells[i++] ?? "";
    if (!PCC.test(pcc)) return invalid("Invalid or missing PCC column.");
    const differential = DIFF.exec(cells[i++] ?? "");
    if (!differential) return invalid("A posted GHIN differential is required.");
    // GHIN's differential information icon can copy as a separate "!" cell
    // or be attached to the numeric value. Keep the posted value unchanged.
    if (DIFF_INDICATOR.test(cells[i] ?? "")) i++;
    // Headerless clipboard selections can be identified from the next cell.
    // Do not swallow the start of a malformed row as a course name.
    const next = cells[i] ?? "";
    const nextIsScore = Boolean(scoreAt(cells, i).match) || /^\*?\s*\d/.test(next) && DATE.test(cells[i + 1] ?? "");
    const footer = /^score type\s*:/i.test(next);
    if (detailed == null) detailed = Boolean(next && !nextIsScore && !footer);
    let courseName = "";
    if (detailed) {
      if (!next || nextIsScore || footer) return invalid("Missing course name.");
      courseName = cells[i++];
      if (courseName.length > 150) return invalid("Course name is too long.");
    }
    rows.push({
      scoreDate: date.iso, displayDate: date.display, courseName,
      grossScore: Number(score[1]), scoreType,
      courseRating: Number(rating[1]), slope: Number(rating[2]), pcc,
      differential: Number(differential[1]), holesPlayed,
      postingOrder: rowNumber,
    });
  }
  if (!rows.length) throw new Error("Paste the GHIN Revision Scores table, including at least one score.");
  return rows;
}
