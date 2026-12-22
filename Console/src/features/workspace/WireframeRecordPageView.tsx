import type { CSSProperties, ReactNode } from "react";
import { ChevronLeft, X } from "lucide-react";
import { GemPageTitle } from "@gemsforge/ui-tamagui";

type WireframeRecordPageViewProps = {
  recordTitle: string;
  cover?: ReactNode;
  emoji?: string | null;
  domainHue?: string;
  children: ReactNode;
  onBack: () => void;
  onClose: () => void;
};

/** Dedicated full-page record view used by collection record routes. */
export function WireframeRecordPageView({
  recordTitle,
  cover,
  emoji,
  domainHue,
  children,
  onBack,
  onClose,
}: WireframeRecordPageViewProps) {
  return (
    <main
      className="wireframe-record-page"
      aria-labelledby="wireframe-record-page-title"
      style={domainHue ? ({ "--gem-domain-hue": domainHue } as CSSProperties) : undefined}
    >
      <header className="wireframe-record-page-header">
        <button
          type="button"
          className="wireframe-record-page-action"
          aria-label="Back to collection"
          title="Back to collection"
          onClick={onBack}
        >
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="wireframe-record-page-action wireframe-record-page-close"
          aria-label="Close record page"
          title="Close record page"
          onClick={onClose}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      {cover ? (
        <div className="wireframe-record-page-cover-wrap">
          {cover}
          {emoji ? (
            <span className="wireframe-record-page-emoji" aria-hidden="true">
              {emoji}
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="wireframe-record-page-heading">
        <p>Record page</p>
        <GemPageTitle id="wireframe-record-page-title" className="wireframe-page-title-serif" color="$wireframeHeading">
          {recordTitle}
        </GemPageTitle>
      </div>
      <div className="wireframe-record-page-content">{children}</div>
    </main>
  );
}
