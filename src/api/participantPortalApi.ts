import api from "./api";

export type PublishedRound = {
  roundNumber: number;
  roundDate: string;
  courseName: string;
  competitionLabel: string;
};

export type PublishedGolfer = {
  name: string;
  teeName: string;
  courseHandicap: number | null;
  playingHandicap: number | null;
  teamName: string | null;
};

export type PublishedGroup = {
  groupNumber: number;
  teeTime: string | null;
  startingHole: number | null;
  players: PublishedGolfer[];
};

export type PublishedResultRow = {
  place: number | null;
  name: string;
  members: string[];
  total: number | null;
};

export type PublishedRoundDetail = {
  roundNumber: number;
  finalized: boolean;
  groups: PublishedGroup[];
  results: { name: string; scoreLabel: string; rows: PublishedResultRow[] }[];
  winnings: { competition: string; playerName: string; place: number | null; amount: number }[];
};

export type PublishedStanding = {
  name: string;
  scoreLabel: string;
  completedRounds: number;
  requiredRounds: number;
  finalLeaderboard: boolean;
  rows: {
    position: number | null;
    name: string;
    total: number | null;
    toPar: number | null;
    completedRounds: number;
    winnings: number | null;
    rounds: { roundNumber: number; score: number | null }[];
  }[];
};

export type PublishedContent = {
  roundDetails: PublishedRoundDetail[];
  standings: PublishedStanding[];
};

export type PublishedEvent = {
  eventName: string;
  startDate: string | null;
  endDate: string | null;
  publishedAt: string;
  rounds: PublishedRound[];
  content?: PublishedContent;
};

export type ParticipantPortalSettings = {
  eventName: string;
  enabled: boolean;
  archived: boolean;
  hasLink: boolean;
  accessToken: string | null;
  publishedAt: string | null;
};

const settingsPath = (tripId: string) => `/trips/${tripId}/participant-portal`;

export async function getPortalSettings(tripId: string, signal?: AbortSignal) {
  return (await api.get<ParticipantPortalSettings>(settingsPath(tripId), { signal })).data;
}

export async function updatePortalSettings(tripId: string, action: "publish" | "replace-link" | "disable") {
  return (await api.post<ParticipantPortalSettings>(`${settingsPath(tripId)}/${action}`)).data;
}

export async function getPublishedEvent(token: string, signal?: AbortSignal, groupSlug?: string) {
  return (await api.get<PublishedEvent>("/participant/event", {
    headers: { "X-Event-Access-Token": token, ...(groupSlug ? { "X-GEM-Participant-Group": groupSlug } : {}) }, signal,
  })).data;
}
