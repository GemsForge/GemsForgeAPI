import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { GemButton } from "@gemsforge/ui-tamagui";
import { Theme } from "tamagui";
import { keepDialogTabFocus } from "./WireframePropertyEditor";

/**
 * The frame the relation and view dialogs share: focus moves in when it opens and back to what opened it
 * when it closes, Tab stays inside, and Escape closes it. Keys stop here because a dialog opened
 * from the compact record inspector would otherwise close the inspector too. `fallbackFocus` says
 * where focus goes when the opener is gone, such as after a relation is removed.
 */
export function WorkspaceDialog({
  title,
  description,
  onClose,
  fallbackFocus,
  className = "",
  children,
}: {
  title: string;
  description: ReactNode;
  onClose: () => void;
  fallbackFocus?: () => HTMLElement | null;
  className?: string;
  children: ReactNode;
}) {
  const titleID = useId();
  const dialogRef = useRef<HTMLElement>(null);
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  const [fallback] = useState(() => fallbackFocus);
  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.focus();
    return () => {
      requestAnimationFrame(() => {
        // Still on the page means the effect only ran again, as it does in development.
        if (dialog?.isConnected) return;
        // A dialog that took this one's place already has the focus (#709).
        if (document.activeElement?.closest('[role="dialog"]')) return;
        // Safari doesn't focus a clicked button, so the opener there is the page itself.
        (opener?.isConnected && opener !== document.body ? opener : fallback?.())?.focus();
      });
    };
  }, [opener, fallback]);
  return createPortal(
    <Theme name="light">
      <div
        className="wireframe-property-details-backdrop"
        role="presentation"
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <section
          ref={dialogRef}
          className={`wireframe-property-details relation-dialog ${className}`}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleID}
          tabIndex={-1}
          onKeyDown={(event) => {
            // An open menu closes itself on Escape from a document listener, so that key goes through untouched.
            if (event.key === "Escape" && event.currentTarget.querySelector('[aria-expanded="true"]')) return;
            event.stopPropagation();
            if (event.key === "Escape" && !event.defaultPrevented) {
              event.preventDefault();
              onClose();
              return;
            }
            if (event.currentTarget.contains(event.target as Node)) keepDialogTabFocus(event, event.currentTarget);
          }}
        >
          <GemButton
            type="button"
            variant="quiet"
            tone="secondary"
            alignSelf="flex-end"
            aria-label={`Close ${title}`}
            onClick={onClose}
          >
            ×
          </GemButton>
          <div className="wireframe-property-details-heading">
            <div>
              <h2 id={titleID} className="wireframe-property-dialog-title">
                {title}
              </h2>
              <p>{description}</p>
            </div>
          </div>
          {children}
        </section>
      </div>
    </Theme>,
    document.body,
  );
}

/** A native checkbox with its label, because the shared checkbox field draws no tick and no visible box on this theme. */
export function DialogCheckbox({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="relation-checkbox">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.currentTarget.checked)} />
      <span>{label}</span>
    </label>
  );
}
