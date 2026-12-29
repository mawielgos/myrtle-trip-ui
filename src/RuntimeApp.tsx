import { useEffect, useState } from "react";
import App from "./App";
import { BrowserRouter } from "react-router-dom";
import ParticipantPortalPage from "./pages/ParticipantPortalPage";
import api from "./api/api";
import SecureDevApp from "./secure/SecureDevApp";
import { createSecureTransport } from "./secure/secureTransport";
import type { SecureTransport } from "./secure/secureTransport";
import { buttonStyle, sectionStyle } from "./styles/uiStyles";

type Mode = "offline" | "secure" | "e2e";
type State = { kind: "loading" | "error" } |
  { kind: "offline"; mode: "offline" | "e2e" } |
  { kind: "secure"; transport: SecureTransport } | { kind: "secure-participant" };

export async function readRuntimeMode(signal: AbortSignal): Promise<Mode> {
  const response = await fetch("/api/runtime", { method: "GET", signal,
    headers: { Accept: "application/json" }, credentials: "same-origin",
    cache: "no-store", redirect: "error" });
  if (!response.ok) throw new Error("Runtime verification failed.");
  const data = await response.json();
  if (data?.mode !== "offline" && data?.mode !== "secure" && data?.mode !== "e2e")
    throw new Error("Unexpected runtime.");
  return data.mode;
}

function secureBookmark() {
  const params = new URLSearchParams(window.location.search);
  return params.has("admin") || params.has("group") || params.has("login") ||
    window.location.hash.startsWith("#/");
}

/** The shared build is inert until the running server explicitly identifies
 * its startup mode. No query string, local storage, default or failed login
 * may choose the offline application. Modes remain server-enforced. */
export default function RuntimeApp() {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    let removeHotListener: (() => void) | undefined;
    readRuntimeMode(controller.signal).then(mode => {
      if (controller.signal.aborted) return;
      if (mode === "secure" && window.location.pathname === "/participant") {
        setState({ kind: "secure-participant" });
      } else if (mode === "secure") {
        const transport = createSecureTransport(api);
        // Secure business transport is intentionally pinned to a document.
        // Vite still reloads edits automatically: use a fresh document rather
        // than rebinding the old transport during React Fast Refresh.
        const hot = import.meta.hot;
        if (hot && typeof hot.on === "function" && typeof hot.off === "function") {
          const reload = () => {
            transport.revoke();
            window.location.reload();
          };
          hot.on("vite:beforeUpdate", reload);
          removeHotListener = () => hot.off("vite:beforeUpdate", reload);
        }
        setState({ kind: "secure", transport });
      } else setState({ kind: "offline", mode });
    }).catch(() => {
      if (!controller.signal.aborted) setState({ kind: "error" });
    });
    return () => { controller.abort(); removeHotListener?.(); };
  }, []);

  if (state.kind === "secure-participant") return <BrowserRouter><ParticipantPortalPage secure /></BrowserRouter>;
  if (state.kind === "secure") return <SecureDevApp transport={state.transport}/>;
  // Avoid silently navigating an old secure bookmark against the offline DB.
  const oldSecureBookmark = state.kind === "offline" && secureBookmark();
  if (state.kind === "offline" && !oldSecureBookmark)
    return <App offlineDev={state.mode === "offline"}/>;

  return <main className="gem-secure-gate">
    <section className="gem-secure-gate-card" style={sectionStyle}>
      <h1>Golf Event Manager</h1>
      {state.kind === "loading" ? <p role="status">Checking GEM runtime...</p> :
        oldSecureBookmark ? <>
          <p role="alert">GEM is running in Offline DEV. This link belongs to the secure application.</p>
          <a className="gem-secure-link" style={buttonStyle} href="/">Open Offline GEM</a>
        </> : <>
          <p role="alert">GEM could not verify its runtime. No event data has been loaded.</p>
          <button style={buttonStyle} onClick={() => window.location.reload()}>Retry</button>
        </>}
    </section>
  </main>;
}
