import { lazy, Suspense } from "react";
import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import { Theme } from "tamagui";
import { RequireAuth } from "@gemsforge/engine/auth/RequireAuth";
import { SignInPage } from "@gemsforge/engine/auth/SignInPage";
import { hasNativeHost } from "@gemsforge/engine/bridge";
import { LocalSession } from "@gemsforge/engine/components/LocalSession";
import { OpenInApp } from "@gemsforge/engine/features/apps/OtherApp";
import { PageScreen } from "./screens/PageScreen";
import { PagesScreen } from "./screens/PagesScreen";
import { AvatarScreen } from "./screens/AvatarScreen";
import { avatarScreens } from "./screens/avatarScreens";
import { AvatarShell } from "./shell/AvatarShell";

const MenuBarLink = lazy(() =>
  import("@gemsforge/engine/features/menu-bar/MenuBarLink").then((module) => ({ default: module.MenuBarLink })),
);

/** Every address the avatar app draws itself. The Console opens for any other, such as a record. */
export function AvatarRoutes() {
  return (
    <Routes>
      <Route
        element={
          <Theme name="light">
            <Outlet />
          </Theme>
        }
      >
        <Route path="login" element={<SignInPage />} />
        <Route element={<RequireAuth />}>
          <Route
            element={
              <LocalSession>
                <AvatarShell />
                {hasNativeHost() ? (
                  <Suspense fallback={null}>
                    <MenuBarLink />
                  </Suspense>
                ) : null}
              </LocalSession>
            }
          >
            <Route index element={<Navigate to={avatarScreens[0].path} replace />} />
            {avatarScreens.map((screen) => (
              <Route key={screen.id} path={screen.path} element={<AvatarScreen screen={screen} />} />
            ))}
            <Route path="pages" element={<PagesScreen />} />
            <Route path="p/:pageId" element={<PageScreen />} />
            <Route path="console" element={<OpenInApp app="console" path="/" />} />
            <Route path="*" element={<OpenInApp app="console" />} />
          </Route>
        </Route>
      </Route>
    </Routes>
  );
}
