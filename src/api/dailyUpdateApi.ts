import api from "./api";

export type DeliveryMode = "disabled" | "capture" | "smtp";
export type DailyRecipient = { playerId: number; name: string; email: string; eligible: boolean; reason: string | null };
export type Delivery = {
  id: string; updateDate: string; mode: DeliveryMode; recipientCount: number;
  status: "SENDING" | "SENT" | "CAPTURED" | "UNCERTAIN"; attemptedAt: string;
  hasMessage: boolean; captureFile: string | null;
};
export type DailyUpdateOptions = {
  mode: DeliveryMode; sender: string; minDate: string; maxDate: string; defaultDate: string; defaultSubject: string;
  recipients: DailyRecipient[]; history: Delivery[];
};
export type DailyDraft = { date: string; subject: string; notes: string; playerIds: number[] };
export type DailyPreview = {
  id: string; mode: DeliveryMode; sender: string; subject: string; html: string; text: string;
  publishedAt: string; addresses: string[]; selectedGolfers: number; warnings: string[];
};
export type ArchivedEmail = {
  delivery: Delivery; sender: string; subject: string; html: string; text: string;
  publishedAt: string; addresses: string[];
};
const path = (tripId: string) => `/trips/${tripId}/daily-update`;
export async function getDailyUpdateOptions(tripId: string, signal?: AbortSignal) {
  return (await api.get<DailyUpdateOptions>(path(tripId), { signal })).data;
}
export async function previewDailyUpdate(tripId: string, draft: DailyDraft) {
  return (await api.post<DailyPreview>(`${path(tripId)}/preview`, draft)).data;
}
export async function sendDailyUpdate(tripId: string, previewId: string, draft: DailyDraft) {
  return (await api.post<Delivery>(`${path(tripId)}/send`, { previewId, draft, confirmed: true })).data;
}
export async function getDailyUpdateHistory(tripId: string, signal?: AbortSignal) {
  return (await api.get<Delivery[]>(`${path(tripId)}/history`, { signal })).data;
}
export async function getArchivedEmail(tripId: string, id: string) {
  return (await api.get<ArchivedEmail>(`${path(tripId)}/history/${encodeURIComponent(id)}`)).data;
}
