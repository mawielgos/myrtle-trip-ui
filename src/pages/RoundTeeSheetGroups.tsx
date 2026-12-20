import { sectionStyle } from "../styles/uiStyles";
import { formatHandicap, formatStartingHole, formatTeeTime } from "./roundTeeSheetLogic";
import type { useRoundTeeSheetController } from "./useRoundTeeSheetController";

type TeeSheetState = ReturnType<typeof useRoundTeeSheetController>;
type Props = Pick<TeeSheetState, "groups" | "playersById" | "teeSheetStartTypeMessage">;

/** Displays the tee sheet's group cards and handicap columns. */
export default function RoundTeeSheetGroups({ groups, playersById, teeSheetStartTypeMessage }: Props) {
  return (
      <section style={sectionStyle}>
        <h2 className="tee-sheet-title">Groups</h2>
        <div className="tee-sheet-start-type">
          <span className="tee-sheet-start-label">{teeSheetStartTypeMessage.label}</span>
          <span className="tee-sheet-start-description">{teeSheetStartTypeMessage.description}</span>
        </div>
        {groups.length === 0 ? (
          <div style={{ color: "#666" }}>No groups have been created for this round.</div>
        ) : (
          <div className="tee-sheet-grid">
            {groups.map((group) => (
              <div key={group.groupId} className="tee-sheet-card">
                <div className="tee-sheet-card-heading">
                  <strong>Group {group.groupNumber}</strong>
                  <strong>{formatTeeTime(group.teeTime)} • {formatStartingHole(group.startingHole)}</strong>
                </div>

                <table className="tee-sheet-table">
                  <thead>
                    <tr>
                      <th scope="col">Player</th>
                      <th scope="col">Tee</th>
                      <th scope="col" title="Course Handicap">CH</th>
                      <th scope="col" title="Playing Handicap">PH</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(group.players ?? []).map((groupPlayer) => {
                      const player = playersById.get(groupPlayer.playerId);
                      return (
                        <tr key={groupPlayer.playerId}>
                          <td>{groupPlayer.playerName}</td>
                          <td>{player?.roundTeeName ?? "—"}</td>
                          <td>{formatHandicap(player?.courseHandicap)}</td>
                          <td>{formatHandicap(player?.playingHandicap)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        )}
      </section>
  );
}
