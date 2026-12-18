import type { DetailedHTMLProps, HTMLAttributes } from "react";

/** `<model-viewer>` from @google/model-viewer, used by AvatarViewer (#621). */
type ModelViewerAttributes = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
  src?: string;
  poster?: string;
  alt?: string;
  exposure?: string;
  "camera-controls"?: boolean;
  "camera-orbit"?: string;
  "camera-target"?: string;
  "interaction-prompt"?: string;
  "shadow-intensity"?: string;
  "auto-rotate"?: boolean;
  "auto-rotate-delay"?: string;
  "data-testid"?: string;
};

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "model-viewer": ModelViewerAttributes;
    }
  }
}
