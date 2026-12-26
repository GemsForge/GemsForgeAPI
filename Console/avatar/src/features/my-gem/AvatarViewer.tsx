import { useEffect, useRef, useState } from "react";
import { gemLifeAssetUrl } from "../gem-life/assets";
import type { AvatarManifest } from "./avatarManifest";

export interface AvatarViewerProps {
  /** Accessible name of the model, for example "Your Gem". */
  label: string;
  /** Outfits, files and framing, from the avatar manifest (#627). */
  manifest: AvatarManifest;
  /** Turn step for the turn buttons, in degrees. */
  stepDegrees?: number;
}

type LoadState = "loading" | "ready" | "error";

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
export function AvatarViewer({ label, manifest, stepDegrees = 45 }: AvatarViewerProps) {
  const { outfits, viewer } = manifest;
  const [outfitId, setOutfitId] = useState(manifest.default_outfit);
  const [angle, setAngle] = useState(0);
  const [state, setState] = useState<LoadState>("loading");
  const [live] = useState(hasWebGL);
  const [reducedMotion] = useState(prefersReducedMotion);
  const viewerRef = useRef<HTMLElement | null>(null);

  const outfit = outfits.find((item) => item.id === outfitId) ?? outfits[0];
  const modelUrl = gemLifeAssetUrl(outfit.model.relative_path);
  const stillUrl = gemLifeAssetUrl(outfit.still.relative_path);
  const accessibleName = `${label}, wearing ${outfit.label}`;
  const autoRotate = viewer.auto_rotate && !reducedMotion;
  const radius = viewer.camera_distance_m === undefined ? "auto" : `${viewer.camera_distance_m}m`;
  const target =
    viewer.camera_target_height_m === undefined ? undefined : `auto ${viewer.camera_target_height_m}m auto`;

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
            alt={accessibleName}
            camera-controls={viewer.turntable || undefined}
            camera-orbit={`${angle}deg 80deg ${radius}`}
            camera-target={target}
            interaction-prompt="none"
            shadow-intensity="0.6"
            exposure="1.05"
            data-testid="avatar-model"
            auto-rotate={autoRotate || undefined}
            auto-rotate-delay={autoRotate ? "2000" : undefined}
          />
        ) : (
          <img className="avatar-still" src={stillUrl} alt={accessibleName} />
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
                aria-pressed={item.id === outfit.id}
                onClick={() => chooseOutfit(item.id)}
              >
                <img className="avatar-outfit-picture" src={gemLifeAssetUrl(item.still.relative_path)} alt="" />
                {item.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}
