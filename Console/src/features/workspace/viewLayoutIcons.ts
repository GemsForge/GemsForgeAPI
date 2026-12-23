import { CalendarDays, ChartGantt, GalleryHorizontal, Kanban, List, Table2, type LucideIcon } from "lucide-react";
import type { WorkspaceViewType } from "../../api";

const icons: Partial<Record<WorkspaceViewType, LucideIcon>> = {
  List,
  Gallery: GalleryHorizontal,
  Board: Kanban,
  Calendar: CalendarDays,
  Timeline: ChartGantt,
};

/** The icon of a view's layout, in the sidebar and at the head of its page. */
export const viewLayoutIcon = (viewType: WorkspaceViewType) => icons[viewType] ?? Table2;
