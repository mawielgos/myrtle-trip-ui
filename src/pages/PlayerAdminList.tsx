import type { RefObject } from "react";
import type { PlayerListItem } from "../types/player";
import { buttonStyle, dangerButtonStyle } from "../styles/uiStyles";
import { buildSubLabel, formatGender, formatValue } from "./playerAdminLogic";
import { buildStatusBadgeStyle } from "./courseAdminLogic";
import MasterDataTable, { type MasterColumn } from "../components/common/MasterDataTable";

type Props = {
  players: PlayerListItem[];
  loading: boolean;
  error: string;
  searchText: string;
  onlyActivePlayers: boolean;
  scrollRef: RefObject<HTMLDivElement | null>;
  onEdit: (playerId: number) => void;
  onToggleActive: (player: PlayerListItem) => void;
};

export default function PlayerAdminList({ players, loading, error, searchText, onlyActivePlayers,
  scrollRef, onEdit, onToggleActive }: Props) {
  const columns: MasterColumn<PlayerListItem>[] = [
    { key: "name", label: "Player", className: "gem-master-name", value: player => player.displayName, render: player => <>
      <strong>{player.displayName}</strong>{buildSubLabel(player) && <small className="gem-master-sub">{buildSubLabel(player)}</small>}
    </> },
    { key: "ghin", label: "GHIN", className: "gem-master-number", value: player => player.ghinNumber, render: player => formatValue(player.ghinNumber) },
    { key: "gender", label: "Gender", value: player => formatGender(player.gender), render: player => formatGender(player.gender) },
    { key: "email", label: "Email", className: "gem-master-contact", value: player => player.email, render: player => formatValue(player.email) },
    { key: "cell", label: "Cell", value: player => player.cell, render: player => formatValue(player.cell) },
    { key: "id", label: "ID", className: "gem-master-number", value: player => player.playerId, render: player => player.playerId },
    { key: "status", label: "Status", value: player => player.active ? "Active" : "Inactive", render: player => <span style={buildStatusBadgeStyle(player.active)}>{player.active ? "Active" : "Inactive"}</span> },
    { key: "actions", label: "Actions", className: "gem-actions-column", render: player => <div className="gem-master-actions">
      <button type="button" style={buttonStyle} onClick={() => onEdit(player.playerId)}>Edit</button>
      <button type="button" style={player.active ? dangerButtonStyle : buttonStyle} onClick={() => onToggleActive(player)}>{player.active ? "Deactivate" : "Activate"}</button>
    </div> },
  ];
  const emptyMessage = searchText.trim() ? "No players match the current search." : onlyActivePlayers ? "No active players found." : "No players found.";
  return <MasterDataTable rows={players} columns={columns} rowKey={player => player.playerId} label="Players"
    defaultSort="name" scrollRef={scrollRef} hidden={loading || Boolean(error)} emptyMessage={emptyMessage} />;
}
