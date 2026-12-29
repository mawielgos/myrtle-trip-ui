import type { AxiosInstance } from "axios";
import type { LogoutToken } from "./secureDevApi";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const methods = new Set(["get", "post", "put", "patch", "delete"]);

/** The existing business API client is pinned to one authorized group for
 * the lifetime of the document. A group switch MUST load a new document:
 * a delayed save from the old page must never go to the new group.
 */
export function createSecureTransport(client: AxiosInstance) {
  let binding: { groupId: string; token: LogoutToken; accessLost: (status: number) => void } | undefined;
  const abort = new AbortController();
  function revoke() { abort.abort(); }
  function bind(groupId: string, token: LogoutToken, accessLost: (status: number) => void) {
    if (binding || abort.signal.aborted || !uuid.test(groupId) ||
        token.headerName !== "X-CSRF-TOKEN" || !token.token) {
      throw new Error("Secure group must be selected in a fresh document.");
    }
    binding = { groupId, token: { ...token }, accessLost };
  }
  client.interceptors.request.use(config => {
    const url = config.url ?? "";
    const path = url.split("?", 1)[0];
    const method = (config.method ?? "get").toLowerCase();
    if (!binding || abort.signal.aborted || config.baseURL !== "/api" ||
        !/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(path) || /[#\r\n]/.test(url) || !methods.has(method)) {
      throw new Error("An authorized group and same-origin administrative API are required.");
    }
    // Do not accept caller-supplied group/CSRF overrides.
    config.headers.set("X-GEM-Group-Id", binding.groupId, true);
    if (method !== "get") config.headers.set(binding.token.headerName, binding.token.token, true);
    config.signal = config.signal
      ? AbortSignal.any([abort.signal, config.signal as AbortSignal]) : abort.signal;
    return config;
  });
  client.interceptors.response.use(response => {
    if (abort.signal.aborted) throw new Error("Group access ended.");
    return response;
  }, error => {
    const status = error?.response?.status;
    if (!abort.signal.aborted && (status === 401 || status === 403 ||
        (status === 503 && error?.response?.data?.message === "Group access unavailable."))) {
      revoke();
      binding?.accessLost(status);
    }
    return Promise.reject(error);
  });
  return { bind, revoke };
}
export type SecureTransport = ReturnType<typeof createSecureTransport>;
