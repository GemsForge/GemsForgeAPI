import { BrowserRouter } from "react-router-dom";
import { AuthProvider } from "@gemsforge/engine/auth/AuthProvider";
import { appBasename } from "@gemsforge/engine/features/apps/apps";
import { ArriveFromApp } from "@gemsforge/engine/features/apps/OtherApp";
import { AvatarRoutes } from "./AvatarRoutes";

/** The avatar app (#675): the rooms in their own shell, on the same engine, sign-in and hub as the Console. */
export function App() {
  return (
    <AuthProvider>
      <BrowserRouter basename={appBasename("avatar")}>
        <ArriveFromApp>
          <AvatarRoutes />
        </ArriveFromApp>
      </BrowserRouter>
    </AuthProvider>
  );
}
