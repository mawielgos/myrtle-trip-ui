import type { CSSProperties } from "react";
import {
  buttonStyle,
  dangerButtonStyle,
  primaryButtonStyle,
  sectionStyle,
} from "../../styles/uiStyles";
import type { TripDetail, TripListItem, TripReadiness } from "../../types/trip";
import "./TripsListCard.css";

interface TripsListCardProps {
  trip: TripListItem;
  detail?: TripDetail | null;
  onOpenTrip: (tripId: number) => void;
  onOpenRound: (roundId: number) => void;
  onEditTrip: (tripId: number) => void;
  onDeleteTrip: (trip: TripListItem) => void;
  onArchiveTrip: (trip: TripListItem) => void;
  onRestoreTrip: (trip: TripListItem) => void;
  isDeleting?: boolean;
  isArchiveActionRunning?: boolean;
}

function formatStatusLabel(status: string | null | undefined): string {
  if (status === "IN_PROGRESS") {
    return "In Progress";
  }

  if (status === "COMPLETE") {
    return "Complete";
  }

  return "Setup";
}

function formatGameLabel(value: string | null | undefined): string {
  if (!value) {
    return "No format selected";
  }

  if (value === "MIDDLE_MAN") {
    return "4-Man Middle Man";
  }

  if (value === "ONE_TWO_THREE") {
    return "4-Man 1-2-3";
  }

  if (value === "TWO_MAN_LOW_NET") {
    return "2-Man Low Net";
  }

  if (value === "THREE_LOW_NET") {
    return "4-Man 3 Low Net";
  }

  if (value === "TEAM_SCRAMBLE") {
    return "Team Scramble";
  }

  if (value === "STROKE_PLAY") {
    return "Stroke Play";
  }

  return value
    .toLowerCase()
    .split("_")
    .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1) : part))
    .join(" ");
}

function formatCurrency(value: number | null | undefined): string {
  if (value == null) {
    return "—";
  }

  return `$${value}`;
}

function formatShortDate(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }

  const parsed = new Date(`${value}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }

  return parsed.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatTripDateRange(
  startDate: string | null | undefined,
  endDate: string | null | undefined,
): string {
  const start = formatShortDate(startDate);
  const end = formatShortDate(endDate);

  if (!start && !end) {
    return "Dates TBD";
  }

  if (start && end) {
    return start === end ? start : `${start} – ${end}`;
  }

  return start ?? end ?? "Dates TBD";
}

function getArchivedBadgeStyle(): CSSProperties {
  return {
    ...badgeBaseStyle,
    background: "#f1f1f1",
    color: "#555",
    border: "1px solid #d7d7d7",
  };
}

function getStatusBadgeStyle(status: string | null | undefined): CSSProperties {
  if (status === "IN_PROGRESS") {
    return {
      ...badgeBaseStyle,
      background: "#eaf2ff",
      color: "#1f4f99",
      border: "1px solid #bfd3f2",
    };
  }

  if (status === "COMPLETE") {
    return {
      ...badgeBaseStyle,
      background: "#edf8f0",
      color: "#1f6b2a",
      border: "1px solid #b7d7c0",
    };
  }

  return {
    ...badgeBaseStyle,
    background: "#fff8e1",
    color: "#8a6700",
    border: "1px solid #e5d7a8",
  };
}

function getHighlightText(detail: TripDetail | null | undefined): {
  label: string;
  color: string;
} {
  if (!detail) {
    return {
      label: "Loading event status...",
      color: "#666",
    };
  }

  if (detail.status === "IN_PROGRESS") {
    return {
      label: "Event in progress",
      color: "#1f4f99",
    };
  }

  if (detail.status === "COMPLETE") {
    return {
      label: "Event complete",
      color: "#1f6b2a",
    };
  }

  if (detail.readiness?.canStartTrip) {
    return {
      label: "Ready to start",
      color: "#1f6b2a",
    };
  }

  const blockingCount = detail.readiness?.blockingItems?.length ?? 0;
  return {
    label: blockingCount > 0 ? `${blockingCount} blocking items` : "Setup in progress",
    color: "#8a6700",
  };
}

function getCurrentRoundLabel(detail: TripDetail | null | undefined): string {
  if (!detail?.currentRound) {
    return detail?.status === "COMPLETE" ? "All rounds complete" : "No round started yet";
  }

  return `Round ${detail.currentRound.roundNumber}`;
}

function getCurrentRoundSubLabel(detail: TripDetail | null | undefined): string {
  if (!detail?.currentRound) {
    return detail?.status === "COMPLETE" ? "Results are available from Event Detail" : "Event has not started yet";
  }

  return formatGameLabel(detail.currentRound.format);
}

function getCurrentRoundCourse(detail: TripDetail | null | undefined): string {
  if (!detail?.currentRound) {
    return "";
  }

  return detail.currentRound.courseName || "No course selected";
}

function readinessRow(ready: boolean | undefined): CSSProperties {
  return {
    display: "flex",
    alignItems: "center",
    gap: "6px",
    fontSize: "13px",
    color: ready ? "#1f6b2a" : "#8a6700",
    lineHeight: 1.2,
  };
}

const badgeBaseStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  borderRadius: "999px",
  padding: "3px 8px",
  fontSize: "12px",
  fontWeight: 700,
};

const cardStyle: CSSProperties = {
  ...sectionStyle,
  borderRadius: "12px",
  padding: "14px",
  marginBottom: 0,
};

const secondaryActionStyle: CSSProperties = {
  ...buttonStyle,
  minWidth: "76px",
};

const deleteActionStyle: CSSProperties = {
  ...dangerButtonStyle,
  minWidth: "76px",
};

function ReadinessBlock({ readiness }: { readiness: TripReadiness | null | undefined }) {
  return (
    <div className="gem-event-readiness">
      <div className="gem-event-label">Readiness</div>
      <div className="gem-event-checks">
        {([
          ["Roster", readiness?.rosterReady],
          ["Planned Rounds", readiness?.plannedRoundsReady],
          ["GHIN Fixes", readiness?.ghinFixesReady],
        ] as const).map(([label, ready]) => (
          <span key={label} style={readinessRow(ready)}>
            <span aria-label={ready ? "Ready" : readiness ? "Not ready" : "Unknown"}>{ready ? "✓" : "○"}</span>{label}
          </span>
        ))}
      </div>
    </div>
  );
}

export default function TripsListCard({
  trip,
  detail,
  onOpenTrip,
  onOpenRound,
  onEditTrip,
  onDeleteTrip,
  onArchiveTrip,
  onRestoreTrip,
  isDeleting = false,
  isArchiveActionRunning = false,
}: TripsListCardProps) {
  const effectiveStatus = detail?.status ?? trip.status ?? "PLANNING";
  const archived = trip.archived === true || detail?.archived === true;
  const highlight = getHighlightText(detail);
  const canEdit = effectiveStatus !== "IN_PROGRESS" && effectiveStatus !== "COMPLETE";

  return (
    <div style={cardStyle}>
      <div className="gem-event-heading">
        <div className="gem-event-identity">
          <div className="gem-event-title">
            <h2>{trip.tripName}</h2>
            <span style={getStatusBadgeStyle(effectiveStatus)}>{formatStatusLabel(effectiveStatus)}</span>
            {archived ? <span style={getArchivedBadgeStyle()}>Archived</span> : null}
          </div>
          <div className="gem-event-date">{formatTripDateRange(trip.startDate, trip.endDate)}
            {!trip.startDate && !trip.endDate && trip.tripYear ? ` • ${trip.tripYear}` : ""}
          </div>
          {(!detail || (effectiveStatus !== "IN_PROGRESS" && effectiveStatus !== "COMPLETE")) && (
            <div className="gem-event-highlight" style={{ color: highlight.color }}>{highlight.label}</div>
          )}
        </div>
        <div className="gem-event-actions">
          <button type="button" style={primaryButtonStyle} onClick={() => onOpenTrip(trip.tripId)}>
            Open Event
          </button>

          {canEdit ? (
            <button type="button" style={secondaryActionStyle} onClick={() => onEditTrip(trip.tripId)}>
              Edit
            </button>
          ) : null}

          {archived ? (
            <button
              type="button"
              style={secondaryActionStyle}
              onClick={() => onRestoreTrip(trip)}
              disabled={isArchiveActionRunning}
            >
              {isArchiveActionRunning ? "Restoring..." : "Restore"}
            </button>
          ) : (
            <button
              type="button"
              style={secondaryActionStyle}
              onClick={() => onArchiveTrip(trip)}
              disabled={isArchiveActionRunning}
            >
              {isArchiveActionRunning ? "Archiving..." : "Archive"}
            </button>
          )}

          {trip.canDelete ? (
            <button
              type="button"
              style={deleteActionStyle}
              onClick={() => onDeleteTrip(trip)}
              disabled={isDeleting}
            >
              {isDeleting ? "Deleting..." : "Delete"}
            </button>
          ) : null}
        </div>
      </div>

      <div className="gem-event-details">
        <dl className="gem-event-metrics">
          {[
            ["Players", trip.playerCount ?? 0],
            ["Rounds", trip.roundCount ?? 0],
            ["Entry Fee", formatCurrency(detail?.entryFee)],
            ["GHIN Fixes", detail?.unresolvedGhinFixCount ?? 0],
          ].map(([label, value]) => (
            <div key={label}><dt className="gem-event-label">{label}</dt><dd>{value}</dd></div>
          ))}
        </dl>
        <div className="gem-event-current">
          <div>
            <div className="gem-event-label">Current Round</div>
            <strong>{getCurrentRoundLabel(detail)}</strong>
            <div className="gem-event-date">{getCurrentRoundSubLabel(detail)}</div>
            {getCurrentRoundCourse(detail) && <div className="gem-event-date">{getCurrentRoundCourse(detail)}</div>}
          </div>
          {!archived && effectiveStatus === "IN_PROGRESS" && detail?.currentRound && !detail.currentRound.finalized && (
            <button type="button" style={buttonStyle} onClick={() => onOpenRound(detail.currentRound!.roundId)}>Open Round</button>
          )}
        </div>
        <ReadinessBlock readiness={detail?.readiness} />
      </div>
    </div>
  );
}
