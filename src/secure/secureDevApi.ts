import type { TripListItem } from "../types/trip";

export interface SecureSession {
  authenticated: true;
  issuer: string;
  subject: string;
  verifiedEmail: string | null;
  mfaEvidence: string;
}

export interface GroupOption {
  groupId: string;
  slug: string;
  displayName: string;
  commissioner: boolean;
}

export interface SecurePermissions {
  authorized: true;
  systemAdministrator: boolean;
  authorizedGroups: GroupOption[];
}

export interface LogoutToken {
  parameterName: string;
  token: string;
}

export class SecureApiError extends Error {
  status: number;
  constructor(status: number) {
    super("Secure DEV request failed");
    this.status = status;
  }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function invalid(): never {
  throw new SecureApiError(502);
}

async function read<T>(path: string, signal: AbortSignal, groupId?: string): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (groupId !== undefined) {
    if (!uuid.test(groupId)) invalid();
    headers["X-GEM-Group-Id"] = groupId;
  }
  // Fixed relative endpoints, same-origin server-side session. Never store
  // credentials/tokens or silently retry against the offline API.
  const response = await fetch(path, {
    method: "GET", headers, signal, credentials: "same-origin",
    cache: "no-store", redirect: "error",
  });
  if (!response.ok) throw new SecureApiError(response.status);
  try {
    return await response.json() as T;
  } catch {
    return invalid();
  }
}

export async function getSession(signal: AbortSignal): Promise<SecureSession> {
  const data = await read<SecureSession>("/api/auth/session", signal);
  if (data?.authenticated !== true || typeof data.issuer !== "string" ||
      typeof data.subject !== "string" || typeof data.mfaEvidence !== "string" ||
      (data.verifiedEmail !== null && typeof data.verifiedEmail !== "string")) invalid();
  return data;
}

export async function getLogoutToken(signal: AbortSignal): Promise<LogoutToken> {
  const data = await read<LogoutToken>("/api/auth/csrf", signal);
  if (data?.parameterName !== "_csrf" || typeof data.token !== "string" || !data.token) invalid();
  return data;
}

export async function getPermissions(signal: AbortSignal): Promise<SecurePermissions> {
  const data = await read<SecurePermissions>("/api/auth/permissions", signal);
  if (data?.authorized !== true || typeof data.systemAdministrator !== "boolean" ||
      !Array.isArray(data.authorizedGroups) ||
      data.authorizedGroups.some(group => !group || !uuid.test(group.groupId) ||
        typeof group.displayName !== "string" || typeof group.commissioner !== "boolean") ||
      new Set(data.authorizedGroups.map(group => group.groupId)).size !== data.authorizedGroups.length) invalid();
  return data;
}

export async function getEvents(groupId: string, includeArchived: boolean, signal: AbortSignal): Promise<TripListItem[]> {
  const data = await read<TripListItem[]>(
    "/api/trips" + (includeArchived ? "?includeArchived=true" : ""), signal, groupId,
  );
  if (!Array.isArray(data) || data.some(event => !event ||
      typeof event.tripId !== "number" || typeof event.tripName !== "string" ||
      typeof event.tripYear !== "number" || typeof event.playerCount !== "number" ||
      typeof event.roundCount !== "number" || typeof event.plannedRoundCount !== "number")) invalid();
  return data;
}

export function statusOf(error: unknown): number {
  return error instanceof SecureApiError ? error.status : 0;
}
