import type { ComponentType, CSSProperties } from "react";
import { Link, NavLink } from "react-router-dom";

export type RowIcon = ComponentType<{ size?: number }>;

/** One sidebar destination: 32 px high, 13 px text, active by route or by `active`. */
export function SidebarRow({
  to,
  label,
  icon: Icon,
  hue,
  count,
  active,
  depth = 0,
  end = false,
}: {
  to: string;
  label: string;
  icon: RowIcon;
  hue?: string;
  count?: number;
  /** Overrides route matching, for a table that has several addresses. */
  active?: boolean;
  depth?: number;
  end?: boolean;
}) {
  const style = { "--sidebar-depth": depth, ...(hue ? { "--gem-domain-hue": hue } : {}) } as CSSProperties;
  const content = (
    <>
      <span className={hue ? "sidebar-row-icon has-hue" : "sidebar-row-icon"} aria-hidden="true">
        <Icon size={15} />
      </span>
      <span className="sidebar-row-label">{label}</span>
      {count === undefined ? null : <small aria-hidden="true">{count}</small>}
    </>
  );
  return active === undefined ? (
    <NavLink className="sidebar-row" to={to} end={end} title={label} style={style}>
      {content}
    </NavLink>
  ) : (
    <Link className="sidebar-row" to={to} title={label} aria-current={active ? "page" : undefined} style={style}>
      {content}
    </Link>
  );
}
