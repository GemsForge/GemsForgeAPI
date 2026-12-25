// Every card at each size, on made-up data: no API and no database. Run `npm run dev`, then /cards-demo.html.
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import "@gemsforge/engine/styles.css";
import { cardDefinitions } from "@gemsforge/engine/features/dashboard-cards/cardDefinitions";
import { cardSamples } from "@gemsforge/engine/features/dashboard-cards/cardSamples";
import type { CardSize } from "@gemsforge/engine/features/dashboard-cards/cardTypes";
import { DashboardCard } from "@gemsforge/engine/features/dashboard-cards/DashboardCard";

const sizes: readonly CardSize[] = ["S", "M", "L"];
const widths: Record<CardSize, string> = {
  S: "max(min(100%, 260px), calc(25% - 9px))",
  M: "max(min(100%, 360px), calc(50% - 6px))",
  L: "100%",
};

function Demo() {
  const [isEmpty, setIsEmpty] = useState(false);
  const [isWidget, setIsWidget] = useState(false);
  return (
    <main style={{ padding: 16, background: "var(--gem-wireframe-canvas)", color: "var(--gem-wireframe-text)" }}>
      <h1 style={{ color: "inherit", fontSize: 22 }}>Dashboard cards demo</h1>
      <p>
        <label>
          <input type="checkbox" checked={isEmpty} onChange={(event) => setIsEmpty(event.target.checked)} /> Empty
        </label>{" "}
        <label>
          <input type="checkbox" checked={isWidget} onChange={(event) => setIsWidget(event.target.checked)} /> Widget
          sizes
        </label>
      </p>
      {cardDefinitions.map(({ kind, question }) => (
        <div key={kind} id={kind} style={{ display: "flex", flexWrap: "wrap", gap: 12, marginBottom: 24 }}>
          {sizes.map((size) => (
            <div key={size} style={isWidget ? undefined : { width: widths[size] }}>
              <DashboardCard
                kind={kind}
                question={question}
                size={size}
                isWidget={isWidget}
                content={isEmpty ? null : cardSamples[kind]}
                sources={[{ name: "Made-up records", detail: "28 records" }]}
                onRefresh={() => undefined}
              />
            </div>
          ))}
        </div>
      ))}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Demo />
  </StrictMode>,
);
