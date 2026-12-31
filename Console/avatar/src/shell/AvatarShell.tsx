import { Suspense, useEffect, useRef } from "react";
import { FileText, Gem, SquareArrowOutUpRight } from "lucide-react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { LocalSessionProblem, LocalSessionStatus } from "@gemsforge/engine/components/LocalSession";
import { ScreenBoundary } from "@gemsforge/engine/components/ScreenBoundary";
import { useHubRefresh } from "@gemsforge/engine/data/hubRefresh";
import { avatarScreens } from "../screens/avatarScreens";

/** A menu entry's name. Phones show the short one under the icon; the link's label is always the full one. */
const MenuName = ({ full, short }: { full: string; short: string }) => (
  <>
    <span className="avatar-app-full">{full}</span>
    <span className="avatar-app-short">{short}</span>
  </>
);

/** The rooms' own frame: our gem badge, the rooms, the pages and the way back to the Console. */
export function AvatarShell() {
  useHubRefresh();
  const { pathname } = useLocation();
  const main = useRef<HTMLElement>(null);
  const shown = useRef(pathname);
  useEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    main.current?.focus({ preventScroll: true });
    window.scrollTo?.({ top: 0 });
  }, [pathname]);

  return (
    <div className="wireframe-canvas avatar-app">
      <a className="avatar-app-skip" href="#main-content">
        Skip to the screen
      </a>
      <header className="avatar-app-bar">
        <span className="avatar-app-brand">
          <Gem size={20} aria-hidden="true" />
          Gem Life
        </span>
        <nav aria-label="Avatar app">
          {avatarScreens.map(({ id, title, shortTitle, path, icon: Icon }) => (
            <NavLink key={id} to={path} aria-label={title}>
              <Icon size={16} aria-hidden="true" />
              <MenuName full={title} short={shortTitle} />
            </NavLink>
          ))}
          <NavLink to="/pages">
            <FileText size={16} aria-hidden="true" />
            Pages
          </NavLink>
          <Link to="/console" aria-label="Open the Console">
            <SquareArrowOutUpRight size={16} aria-hidden="true" />
            <MenuName full="Open the Console" short="Console" />
          </Link>
        </nav>
        <LocalSessionStatus />
      </header>
      <LocalSessionProblem />
      <main id="main-content" ref={main} tabIndex={-1} aria-label="Gem Life screen">
        <ScreenBoundary key={pathname}>
          <Suspense fallback={<p role="status">Loading screen…</p>}>
            <Outlet />
          </Suspense>
        </ScreenBoundary>
      </main>
    </div>
  );
}
