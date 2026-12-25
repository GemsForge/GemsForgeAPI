import { StrictMode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { TamaguiProvider } from "tamagui";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import { queryClient } from "@gemsforge/engine/data/queryClient";
import "@gemsforge/engine/styles.css";
import "@gemsforge/engine/design-system/global-density.css";
import "@gemsforge/engine/design-system/wireframe-mvp.css";
import "@gemsforge/engine/features/workspace/workspace-shell.css";
import { App } from "./App";
import "./avatar.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <TamaguiProvider config={tamaguiConfig} defaultTheme="dark">
        <App />
      </TamaguiProvider>
    </QueryClientProvider>
  </StrictMode>,
);
