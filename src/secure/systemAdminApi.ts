import { SecureApiError } from "./secureDevApi";
import type { LogoutToken } from "./secureDevApi";

export type Group = { groupId: string; slug: string; displayName: string; status: "PROVISIONING" | "ACTIVE" | "SUSPENDED"; databaseReady: boolean; updatedAt: string };
export type User = { userId: string; displayName: string; email: string | null; active: boolean; systemAdmin: boolean; groupIds: string[]; updatedAt: string; invitationStatus: "NOT_APPLICABLE" | "AWAITING_FIRST_SIGN_IN" | "ACCEPTED" };
export type AccessRequest = { requestId: string; displayName: string; verifiedEmail: string; status: "PENDING" | "REJECTED"; requestedAt: string };
export type Audit = { actor: string; action: string; summary: string; occurredAt: string };
export type Overview = { currentUserId: string; groups: Group[]; users: User[]; requests: AccessRequest[]; recentActivity: Audit[]; availableDatabases: number; invitationsEnabled: boolean };
export type Result = { message: string };

export class SystemApiError extends SecureApiError {
  constructor(status: number, message: string) { super(status); this.message = message; }
}
async function request<T>(path: string, signal: AbortSignal, token?: LogoutToken, method = "GET", body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (token) {
    headers[token.headerName] = token.token;
    if (body !== undefined) headers["Content-Type"] = "application/json";
  }
  const response = await fetch("/api/system/" + path, { method, signal, headers, credentials: "same-origin",
    cache: "no-store", redirect: "error", ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  if (!response.ok) {
    // Only display messages from the control-plane's expected validation responses.
    let message = "System Administration request failed. Refresh before retrying.";
    if ([400, 409, 404, 503].includes(response.status)) {
      const data = await response.json().catch(() => null);
      if (typeof data?.message === "string" && data.message.length <= 250) message = data.message;
    }
    throw new SystemApiError(response.status, message);
  }
  return await response.json() as T;
}
export async function getOverview(signal: AbortSignal): Promise<Overview> {
  const data = await request<Overview>("overview", signal);
  if (!data || typeof data.currentUserId !== "string" || !Array.isArray(data.groups) ||
      !Array.isArray(data.users) || !Array.isArray(data.requests) || !Array.isArray(data.recentActivity) || !Number.isInteger(data.availableDatabases) || data.availableDatabases < 0 || typeof data.invitationsEnabled !== "boolean")
    throw new SystemApiError(502, "Invalid System Administration response.");
  return data;
}
export function change(token: LogoutToken, signal: AbortSignal, path: string, method: "PUT" | "POST", body?: unknown) {
  return request<Result>(path, signal, token, method, body);
}
export function sendAccessRequest(token: LogoutToken, signal: AbortSignal, displayName: string) {
  return change(token, signal, "access-request", "POST", { displayName });
}
