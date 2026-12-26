import { BrowserRouter } from "react-router-dom";
import { AppRoutes } from "./routes/AppRoutes";
import { ArriveFromApp } from "@gemsforge/engine/features/apps/OtherApp";
import { AuthProvider } from "@gemsforge/engine/auth/AuthProvider";

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, "") || "/"}>
        <ArriveFromApp>
          <AppRoutes />
        </ArriveFromApp>
      </BrowserRouter>
    </AuthProvider>
  );
}
