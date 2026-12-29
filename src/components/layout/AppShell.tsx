import { useEffect, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import "./AppShell.css";
import "../../styles/workflow.css";

const navigation = [
  { to: "/trips", label: "Events", short: "Events" },
  { to: "/admin/courses", label: "Course Master", short: "Courses" },
  { to: "/admin/players", label: "Player Master", short: "Players" },
];

export default function AppShell({ secureHeader, suppressBusiness = false, systemAdminAvailable = false, systemOnly = false, returnToGemHref }: {
  secureHeader?: ReactNode; suppressBusiness?: boolean; systemAdminAvailable?: boolean; systemOnly?: boolean; returnToGemHref?: string;
} = {}) {
  const [appBusy, setAppBusy] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try { return window.localStorage.getItem("gem.sidebarCollapsed") === "true"; }
    catch { return false; }
  });
  function toggleSidebar() {
    setCollapsed(current => !current);
  }
  useEffect(() => {
    try { window.localStorage.setItem("gem.sidebarCollapsed", String(collapsed)); }
    catch { /* Navigation works without local storage. */ }
  }, [collapsed]);
  const { pathname } = useLocation();

  useEffect(() => {
    function handleAppBusyChange(event: Event): void {
      const customEvent = event as CustomEvent<{ busy?: boolean }>;
      setAppBusy(customEvent.detail?.busy === true);
    }

    window.addEventListener("golf-trip-app-busy-change", handleAppBusyChange);
    return () => {
      window.removeEventListener("golf-trip-app-busy-change", handleAppBusyChange);
    };
  }, []);

  function blockNavigationWhenBusy(event: MouseEvent<HTMLAnchorElement>): void {
    if (appBusy) event.preventDefault();
  }

  return (
    <div className={`gem-app-shell${collapsed ? " gem-sidebar-collapsed" : ""}`}>
      <aside className="gem-sidebar app-shell-no-print no-print">
        <div className="gem-brand">
          <span className="gem-brand-mark" aria-hidden="true">GEM</span>
          <strong><span>Golf Event</span> <span>Manager</span></strong>
        </div>
        <button type="button" className="gem-sidebar-toggle" onClick={toggleSidebar}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!collapsed}>
          <span aria-hidden="true">{collapsed ? "»" : "«"}</span>
          <span className="gem-sidebar-toggle-text">Collapse</span>
        </button>
        <nav className="gem-nav" aria-label="Primary navigation">
          {systemOnly && returnToGemHref && !suppressBusiness && <a className="gem-nav-link" href={returnToGemHref}
            onClick={blockNavigationWhenBusy} aria-disabled={appBusy} tabIndex={appBusy ? -1 : undefined}
            aria-label="Return to GEM" title="Return to GEM">
            <span className="gem-nav-full">‹ Return to GEM</span><span className="gem-nav-short" aria-hidden="true">GEM</span>
          </a>}
          {(systemOnly ? [{ to: "/system", label: "System Administration", short: "System" }] : navigation).map(({ to, label, short }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                "gem-nav-link" + (isActive || (to === "/trips" && pathname.startsWith("/rounds/")) ? " active" : "")
              }
              onClick={blockNavigationWhenBusy}
              aria-label={label}
              title={label}
              aria-disabled={appBusy}
              tabIndex={appBusy ? -1 : undefined}
            >
              <span className="gem-nav-full">{label}</span><span className="gem-nav-short" aria-hidden="true">{short}</span>
            </NavLink>
          ))}
          {systemAdminAvailable && !systemOnly && <a className="gem-nav-link" href="/secure/?admin=1#/system"
            onClick={blockNavigationWhenBusy} aria-disabled={appBusy} tabIndex={appBusy ? -1 : undefined} title="System Administration">
            <span className="gem-nav-full">System Administration</span><span className="gem-nav-short" aria-hidden="true">System</span>
          </a>}
        </nav>
      </aside>
      <main className="gem-main">
        {secureHeader && <div className="no-print app-shell-no-print" inert={appBusy}>{secureHeader}</div>}
        {suppressBusiness ? <div role="status">Signing out...</div> : <Outlet /> }
      </main>
    </div>
  );
}
