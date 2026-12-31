import { useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Settings2, type LucideIcon } from "lucide-react";
import { ArrangingContext } from "../../screens/arranging";

/**
 * A room panel whose settings live in its block (#836). Settings are offered only where they would be
 * saved; elsewhere an unset panel offers to arrange the room first.
 */
export function PanelFrame({
  title,
  icon: Icon,
  isSet,
  ask,
  action,
  settings,
  children,
}: {
  title: string;
  icon: LucideIcon;
  isSet: boolean;
  /** Said while nothing is chosen. */
  ask: string;
  /** The button that opens the settings while nothing is chosen. */
  action: string;
  settings: (close: () => void) => ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  const { canSave, start } = useContext(ArrangingContext);
  const [isOpen, setIsOpen] = useState(false);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const wasOpened = useRef(false);
  const open = () => {
    wasOpened.current = true;
    setIsOpen(true);
  };
  // The first save replaces the button that opened the dialog, so the focus moves to the one that took its place.
  useEffect(() => {
    if (isOpen || !isSet || !wasOpened.current) return;
    wasOpened.current = false;
    if (document.activeElement === document.body) settingsButton.current?.focus();
  }, [isOpen, isSet]);
  return (
    <section className="gem-room-panel is-open" aria-labelledby={id}>
      <div className="gem-room-panel-head">
        <h2 id={id}>
          <Icon size={18} aria-hidden="true" />
          {title}
        </h2>
        {isSet && canSave ? (
          <button
            ref={settingsButton}
            type="button"
            className="gem-room-settings"
            aria-label={`${title} settings`}
            title={`${title} settings`}
            aria-haspopup="dialog"
            onClick={open}
          >
            <Settings2 size={18} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {isSet ? (
        children
      ) : (
        <>
          <p>{ask}</p>
          {canSave ? (
            <button type="button" className="gem-room-button" aria-haspopup="dialog" onClick={open}>
              {action}
            </button>
          ) : (
            <button
              type="button"
              className="gem-room-button"
              aria-label={`Arrange this room to set up ${title}`}
              disabled={!start}
              onClick={() => start?.()}
            >
              Arrange this room
            </button>
          )}
        </>
      )}
      {isOpen && canSave ? settings(() => setIsOpen(false)) : null}
    </section>
  );
}
