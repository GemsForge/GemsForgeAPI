import { createElement, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { GSearchField } from "@gemsforge/ui-tamagui";
import type { WorkspaceViewSummary } from "@gemsforge/engine/api";
import { useTablesQuery } from "@gemsforge/engine/data/tableRegistryQueries";
import { useDebouncedValue } from "@gemsforge/engine/hooks/useDebouncedValue";
import { isDay, today as currentDay } from "@gemsforge/engine/table-kit";
import { useAppShell } from "./AppShell";
import { areaForTable, lifeAreaHue, useLifeAreaCatalog } from "@gemsforge/engine/features/workspace/lifeAreaGroups";
import { viewLayoutIcon } from "@gemsforge/engine/features/workspace/viewLayoutIcons";
import { useViewRecords, ViewDates, ViewRecords } from "@gemsforge/engine/features/workspace/ViewRecords";
import { ViewSettingsDialog } from "./ViewSettingsDialog";
import { WireframePageView } from "./WireframePageView";
import {
  collectionPath,
  collectionTitle,
  builtInCollection,
  viewPath,
} from "@gemsforge/engine/features/workspace/workspaceTargets";
import { useWorkspaceNavigation } from "./useWorkspaceNavigation";

/**
 * A saved view drawn from the API's one answer (#667): a table's Board, Calendar or Timeline, and every
 * layout of a view set up in View settings, whether it reads one table or several. A record opens on its
 * own page, in its own table.
 */
export function SavedViewScreen({ view }: { view: WorkspaceViewSummary }) {
  const navigate = useNavigate();
  const { views, entries } = useWorkspaceNavigation();
  const tables = useTablesQuery().data;
  const catalog = useLifeAreaCatalog();
  const [parameters, setParameters] = useSearchParams();
  const [search, setSearch] = useState(parameters.get("search") ?? "");
  const [isEditing, setIsEditing] = useState(false);
  const term = useDebouncedValue(search.trim(), 250);
  const layout = view.viewType;
  // The place in time is part of the address, so Back from a record returns to the same month.
  const asked = parameters.get("day");
  const day = isDay(asked) ? asked : currentDay();
  const answer = useViewRecords(view, { day, term });
  const { data } = answer;
  const area = areaForTable(view.tableName, catalog);

  useAppShell({ title: view.name, areaLabel: area?.name, areaHue: lifeAreaHue(area?.hueToken), recordCount: 0 });

  const goTo = (next: string) =>
    setParameters(
      (current) => {
        current.set("day", next);
        return current;
      },
      { replace: true },
    );
  const homePath = () => {
    const entry = entries.find((item) => item.tableName === view.tableName) ?? builtInCollection(view.tableName);
    const others = views?.filter((item) => item.viewID !== view.viewID);
    return entry ? collectionPath(entry, others) : "/";
  };

  return (
    <>
      <WireframePageView
        title={view.name}
        description={
          data ? data.sources.map((source) => source.title).join(" · ") : collectionTitle(view.tableName, tables)
        }
        recordCount={data?.total ?? 0}
        showCount={Boolean(data)}
        tableIcon={createElement(viewLayoutIcon(layout), { size: 16, "aria-hidden": true })}
        domainHue={lifeAreaHue(area?.hueToken)}
      >
        <div className="saved-view-toolbar">
          <ViewDates answer={answer} onDay={goTo} />
          <div className="saved-view-search">
            <GSearchField
              aria-label={`Search ${view.name}`}
              placeholder="Search this view"
              value={search}
              maxLength={200}
              onChange={(value) => {
                setSearch(value);
                setParameters(
                  (current) => {
                    if (value.trim()) current.set("search", value.trim());
                    else current.delete("search");
                    return current;
                  },
                  { replace: true },
                );
              }}
            />
          </div>
          <button
            type="button"
            className="workspace-toolbar-button is-labelled"
            aria-haspopup="dialog"
            onClick={() => setIsEditing(true)}
          >
            <SlidersHorizontal size={14} aria-hidden="true" />
            View settings
          </button>
        </div>
        <ViewRecords answer={answer} onOpenSettings={() => setIsEditing(true)} />
      </WireframePageView>
      {isEditing ? (
        <ViewSettingsDialog
          view={view}
          onClose={() => setIsEditing(false)}
          onSaved={(saved) => {
            setIsEditing(false);
            if (saved.viewID !== view.viewID) void navigate(viewPath(saved.viewID));
          }}
          onDeleted={() => void navigate(homePath(), { replace: true })}
        />
      ) : null}
    </>
  );
}
