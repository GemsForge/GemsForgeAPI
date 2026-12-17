import { useEffect, useRef, useState } from "react";

/** One outfit of the avatar. `id` is the slug of the Blender `Outfit.<name>` collection. */
export interface AvatarOutfit {
  id: string;
  label: string;
}

export interface AvatarViewerProps {
  /** Accessible name of the model, for example "Your Gem". */
  label: string;
  outfits: AvatarOutfit[];
  /** Folder holding `<outfit>.glb` and `<outfit>.png`. Defaults to the app's `gem-life/avatar/`. */
  baseUrl?: string;
  /** Turn step for the turn buttons, in degrees. */
  stepDegrees?: number;
}

type LoadState = "loading" | "ready" | "error";

export const defaultAvatarBaseUrl = `${import.meta.env.BASE_URL}gem-life/avatar/`;

function hasWebGL(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Loads the `<model-viewer>` web component only when an avatar is on screen. */
function loadModelViewer(): Promise<unknown> {
  return import("@google/model-viewer");
}

/**
 * Live 3D avatar for Create My Gem (#621). Shows the outfit's still image while the model loads,
 * and keeps showing it when WebGL is missing or the model fails to load.
 */
export function AvatarViewer({ label, outfits, baseUrl = defaultAvatarBaseUrl, stepDegrees = 45 }: AvatarViewerProps) {
  const [outfitId, setOutfitId] = useState(outfits[0]?.id ?? "default");
  const [angle, setAngle] = useState(0);
  const [state, setState] = useState<LoadState>("loading");
  const [live] = useState(hasWebGL);
  const [reducedMotion] = useState(prefersReducedMotion);
  const viewerRef = useRef<HTMLElement | null>(null);

  const outfit = outfits.find((item) => item.id === outfitId) ?? outfits[0];
  const modelUrl = `${baseUrl}${outfitId}.glb`;
  const stillUrl = `${baseUrl}${outfitId}.png`;

  useEffect(() => {
    if (!live) return;
    let cancelled = false;
    loadModelViewer().catch(() => {
      if (!cancelled) setState("error");
    });
    return () => {
      cancelled = true;
    };
  }, [live]);

  useEffect(() => {
    const element = viewerRef.current;
    if (!element) return;
    const onLoad = () => setState("ready");
    const onError = () => setState("error");
    element.addEventListener("load", onLoad);
    element.addEventListener("error", onError);
    return () => {
      element.removeEventListener("load", onLoad);
      element.removeEventListener("error", onError);
    };
  }, [modelUrl, live]);

  const chooseOutfit = (id: string) => {
    if (id === outfitId) return;
    setOutfitId(id);
    setState("loading");
  };

  const showLive = live && state !== "error";
  const statusText = !live
    ? "3D isn't available in this browser, so a picture is shown."
    : state === "error"
      ? "The 3D model couldn't load, so a picture is shown."
      : state === "loading"
        ? "Loading the 3D model…"
        : "";

  return (
    <section className="avatar-viewer" aria-label={label}>
      <div className="avatar-stage">
        {showLive ? (
          <model-viewer
            ref={viewerRef}
            key={modelUrl}
            className="avatar-model"
            src={modelUrl}
            poster={stillUrl}
            alt={`${label}, wearing ${outfit?.label ?? outfitId}`}
            camera-controls
            camera-orbit={`${angle}deg 80deg auto`}
            interaction-prompt="none"
            shadow-intensity="0.6"
            exposure="1.05"
            data-testid="avatar-model"
            auto-rotate={reducedMotion ? undefined : true}
            auto-rotate-delay={reducedMotion ? undefined : "2000"}
          />
        ) : (
          <img className="avatar-still" src={stillUrl} alt={`${label}, wearing ${outfit?.label ?? outfitId}`} />
        )}
      </div>
      <p className="avatar-status muted" role="status" aria-live="polite">
        {statusText}
      </p>
      <div className="avatar-controls">
        <div className="avatar-turn" role="group" aria-label="Turn the avatar">
          <button
            type="button"
            className="secondary-button"
            disabled={!showLive}
            onClick={() => setAngle((value) => value - stepDegrees)}
          >
            Turn left
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={!showLive}
            onClick={() => setAngle((value) => value + stepDegrees)}
          >
            Turn right
          </button>
        </div>
        {outfits.length > 1 ? (
          <div className="avatar-outfits" role="group" aria-label="Outfit">
            {outfits.map((item) => (
              <button
                type="button"
                key={item.id}
                className="secondary-button"
                aria-pressed={item.id === outfitId}
                onClick={() => chooseOutfit(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}
