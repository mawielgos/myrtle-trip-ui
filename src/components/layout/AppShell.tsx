import { useEffect, useState } from "react";
import type { MouseEvent } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import "./AppShell.css";

const navigation = [
  { to: "/trips", label: "Events" },
  { to: "/admin/courses", label: "Course Master" },
  { to: "/admin/players", label: "Player Master" },
];

export default function AppShell() {
  const [appBusy, setAppBusy] = useState(false);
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
    <div className="gem-app-shell">
      <aside className="gem-sidebar app-shell-no-print no-print">
        <div className="gem-brand">
          <span className="gem-brand-mark" aria-hidden="true">GEM</span>
          <strong><span>Golf Event</span> <span>Manager</span></strong>
        </div>
        <nav className="gem-nav" aria-label="Primary navigation">
          {navigation.map(({ to, label }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                "gem-nav-link" + (isActive || (to === "/trips" && pathname.startsWith("/rounds/")) ? " active" : "")
              }
              onClick={blockNavigationWhenBusy}
              aria-disabled={appBusy}
              tabIndex={appBusy ? -1 : undefined}
            >
              {label}
            </NavLink>
          ))}
        </nav>
      </aside>
      <main className="gem-main">
        <Outlet />
      </main>
    </div>
  );
}
