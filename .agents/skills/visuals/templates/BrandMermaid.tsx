// Reference component: a Mermaid diagram that follows the GemsForge theme inside a React app.
// Copy into the app (or use the @gemsforge/ui component once it ships) instead of calling mermaid directly.
// Colours come from the semantic tokens of @gemsforge/tokens (--ink, --muted, --accent, --surface, --bg, --tint),
// so the diagram follows the light and dark themes. Never hard-code hex colours here.
import { useEffect, useId, useRef, useState } from "react";
import mermaid from "mermaid";

export interface BrandMermaidProps {
  /** Mermaid source without the %%{init}%% line; the theme is applied here. */
  source: string;
  /** Bold title shown above the diagram (required by the scannability standard). */
  title: string;
  /** One-line caption shown below the diagram. */
  caption: string;
}

const token = (name: string, fallback: string): string =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

function themeFromTokens() {
  const ink = token("--ink", "#1f2a22");
  const accent = token("--accent", "#365e3c");
  const muted = token("--muted", "#5f6b66");
  const surface = token("--surface", "#ffffff");
  const bg = token("--bg", "#f4f4f2");
  return {
    theme: "base" as const,
    securityLevel: "strict" as const,
    startOnLoad: false,
    flowchart: { curve: "linear" as const, htmlLabels: true, wrappingWidth: 300 },
    themeVariables: {
      fontFamily: token("--font-body", "Comfortaa, Verdana, sans-serif"),
      background: surface,
      textColor: ink,
      primaryColor: bg,
      primaryTextColor: ink,
      primaryBorderColor: accent,
      lineColor: accent,
      secondaryColor: surface,
      tertiaryColor: surface,
      clusterBkg: surface,
      clusterBorder: muted,
      edgeLabelBackground: surface,
    },
  };
}

export function BrandMermaid({ source, title, caption }: BrandMermaidProps) {
  const id = useId().replace(/:/g, "");
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    mermaid.initialize(themeFromTokens());
    mermaid
      .render(`diagram-${id}`, source)
      .then(({ svg }) => {
        if (!cancelled && host.current) host.current.innerHTML = svg;
      })
      .catch((e: unknown) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, [id, source]);

  return (
    <figure aria-labelledby={`${id}-title`}>
      <p id={`${id}-title`}>
        <strong>{title}</strong>
      </p>
      {error ? <p role="alert">Diagram could not render: {error}</p> : <div ref={host} role="img" aria-label={`${title}. ${caption}`} />}
      <figcaption>{caption}</figcaption>
    </figure>
  );
}
