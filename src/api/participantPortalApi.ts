import api from "./api";

export type PublishedRound = {
  roundNumber: number;
  roundDate: string;
  courseName: string;
  competitionLabel: string;
};

export type PublishedEvent = {
  eventName: string;
  startDate: string | null;
  endDate: string | null;
  publishedAt: string;
  rounds: PublishedRound[];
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

export async function getPublishedEvent(token: string, signal?: AbortSignal) {
  return (await api.get<PublishedEvent>("/participant/event", {
    headers: { "X-Event-Access-Token": token }, signal,
  })).data;
}
