import { useState } from "react";
import { replaceGhinScoreHistory } from "../api/tripApi";
import { useAppDialog } from "../components/common/AppDialog";
import type { ManualScoreHistoryEntry } from "../types/manualScoreHistory";
import type { TripPlayer } from "../types/trip";
import { actionRowStyle, appTableStyle, buttonStyle, errorBoxStyle, formInputStyle,
  formSelectStyle, primaryButtonStyle, sectionStyle, successBoxStyle, tdStyle, thStyle } from "../styles/uiStyles";
import { parseGhinScorePaste, type GhinPasteRow } from "./ghinScorePasteLogic";

interface Props {
  tripId: number;
  players: TripPlayer[];
  entries: ManualScoreHistoryEntry[];
  disabled: boolean;
  saving: boolean;
  setSaving: (value: boolean) => void;
  refreshEntries: () => Promise<ManualScoreHistoryEntry[]>;
}

export default function TripGhinScorePastePanel({ tripId, players, entries, disabled, saving, setSaving, refreshEntries }: Props) {
  const { confirmDialog } = useAppDialog();
  const [playerId, setPlayerId] = useState("");
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<GhinPasteRow[]>([]);
  const [expectedIds, setExpectedIds] = useState<number[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const player = players.find(p => String(p.playerId) === playerId);
  const blocked = disabled || saving;
  const existing = entries.filter(e => String(e.playerId) === playerId);
  function invalidate() { setPreview([]); setExpectedIds([]); setError(""); setMessage(""); }

  function loadPreview() {
    invalidate();
    if (!player) { setError("Select the golfer whose GHIN history you copied."); return; }
    try {
      const rows = parseGhinScorePaste(text);
      setPreview(rows);
      setExpectedIds(existing.map(e => e.scoreHistoryEntryId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to read GHIN scores.");
    }
  }

  async function commit() {
    if (!player || !preview.length || blocked) return;
    if (expectedIds.length) {
      const confirmed = await confirmDialog({
        title: "Replace GHIN Score History",
        message: `Replace ${player.displayName}'s ${expectedIds.length} existing event history scores with the ${preview.length} preview scores? Only this golfer's frozen history for this event will change.`,
        severity: "warning", confirmText: "Replace History",
      });
      if (!confirmed) return;
    }
    setSaving(true); setError(""); setMessage("");
    try {
      const saved = await replaceGhinScoreHistory(tripId, player.playerId, expectedIds, preview.map(row => ({
        playerId: player.playerId, scoreDate: row.scoreDate, courseName: row.courseName,
        courseRating: row.courseRating, slope: row.slope, grossScore: row.grossScore,
        adjustedGrossScore: row.grossScore, differential: row.differential, scoreType: row.scoreType,
        holesPlayed: row.holesPlayed, includedInMyrtleCalc: true, postingOrder: row.postingOrder,
      })));
      // Clear the preview after a successful write even if the reload fails;
      // this prevents accidentally re-submitting a committed snapshot.
      setPreview([]); setExpectedIds([]); setText("");
      setMessage(`${saved.length} GHIN scores committed for ${player.displayName}.`);
      try { await refreshEntries(); }
      catch { setError("Scores were saved, but history could not be refreshed. Use Refresh before importing again."); }
    } catch (err: unknown) {
      const api = err as { response?: { data?: { message?: string; error?: string } | string }; message?: string };
      const data = api.response?.data;
      setError(typeof data === "string" ? data : data?.message ?? data?.error ?? api.message ?? "Unable to commit GHIN scores.");
    } finally { setSaving(false); }
  }

  return <section style={sectionStyle} aria-label="Paste GHIN Scores">
    <h2 style={{ marginTop: 0 }}>Paste GHIN Scores</h2>
    <p style={{ color: "#555", fontSize: "13px" }}>Select the golfer, copy the Revision Scores table from GHIN, then paste and preview. Both golfer lookup and your own detailed history are supported.</p>
    <div style={{ ...actionRowStyle, alignItems: "center" }}>
      <label htmlFor="ghin-paste-player">Golfer</label>
      <select id="ghin-paste-player" style={{ ...formSelectStyle, width: "260px" }} value={playerId} disabled={blocked}
        onChange={e => { setPlayerId(e.target.value); setText(""); invalidate(); }}>
        <option value="">Select golfer</option>
        {players.map(p => <option key={p.playerId} value={p.playerId}>{p.displayName}</option>)}
      </select>
      {player && <span>{existing.length} committed scores</span>}
    </div>
    <label htmlFor="ghin-paste-text" style={{ display: "block", marginTop: "12px", marginBottom: "4px" }}>GHIN Revision Scores</label>
    <textarea id="ghin-paste-text" style={{ ...formInputStyle, width: "100%", minHeight: "112px", resize: "vertical" }}
      value={text} disabled={blocked || !player} placeholder="Paste the copied score table here"
      onChange={e => { setText(e.target.value); invalidate(); }} />
    <div style={{ ...actionRowStyle, marginTop: "8px" }}>
      <button type="button" style={primaryButtonStyle} disabled={blocked || !player || !text.trim()} onClick={loadPreview}>Preview Scores</button>
      <button type="button" style={buttonStyle} disabled={blocked || !text} onClick={() => { setText(""); invalidate(); }}>Clear Paste</button>
    </div>
    {error && <div role="alert" style={errorBoxStyle}>{error}</div>}
    {message && <div role="status" style={successBoxStyle}>{message}</div>}
    {preview.length > 0 && <>
      <h3>{player?.displayName} — {preview.length} scores ready for review</h3>
      <div style={{ overflowX: "auto", maxHeight: "460px", overflowY: "auto" }}>
        <table style={appTableStyle} aria-label="GHIN score preview">
          <thead><tr>{["Seq", "Date", "Course", "Score", "Type", "CR", "Slope", "PCC", "Diff", "Holes"].map(h => <th key={h} style={thStyle}>{h}</th>)}</tr></thead>
          <tbody>{preview.map(row => <tr key={row.postingOrder}>
            {[row.postingOrder, row.displayDate, row.courseName || "—", row.grossScore, row.scoreType, row.courseRating.toFixed(1), row.slope, row.pcc, row.differential.toFixed(1), row.holesPlayed].map((value, i) => <td key={i} style={tdStyle}>{value}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
      <p style={{ fontSize: "13px", color: "#555" }}>Posted GHIN differentials are used unchanged. All scores are retained in GHIN order. Month-only dates and undisclosed courses are stored using GEM's existing history conventions.</p>
      <button type="button" style={primaryButtonStyle} disabled={blocked} onClick={() => void commit()}>{saving ? "Committing..." : "Commit GHIN Scores"}</button>
    </>}
  </section>;
}
