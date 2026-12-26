import { useEffect, type ReactNode } from "react";

/** A screen's name, what it is for and its buttons. It names the window too. */
export function ScreenHeading({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  useEffect(() => {
    document.title = `Gem Life · ${title}`;
  }, [title]);
  return (
    <div className="content-heading">
      <div>
        <h1>{title}</h1>
        {description ? <p className="muted">{description}</p> : null}
      </div>
      <div className="avatar-app-actions">{children}</div>
    </div>
  );
}
