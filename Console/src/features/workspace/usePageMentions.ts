import { useEffect, useMemo, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useHref, useNavigate } from "react-router-dom";
import type { PageMentions } from "@gemsforge/editor";
import type { WorkspacePage, WorkspaceSpace, WorkspaceTable } from "../../api";
import { tableRegistryQueryKeys, useTablesQuery } from "../../data/tableRegistryQueries";
import { useSpacesQuery, useWorkspacePagesQuery, workspaceQueryKeys } from "../../data/workspaceQueries";
import { pagePath } from "./workspaceTargets";

const mostChoices = 8;

/** Where a page is, to tell two pages with one name apart: its table, the page it's in, or its Space. */
export function pagePlace(
  page: WorkspacePage,
  data: {
    pages?: readonly WorkspacePage[];
    spaces?: readonly WorkspaceSpace[];
    tables?: readonly WorkspaceTable[];
  },
): string | undefined {
  return (
    data.tables?.find((table) => table.tableID === page.recordTableID)?.title ??
    data.pages?.find((item) => item.pageID === page.parentPageID)?.title ??
    data.spaces?.find((space) => space.spaceID === page.spaceID)?.name
  );
}

/** The hub's pages for the editor's `@` mentions. The object stays the same, so a loaded page stays open. */
export function usePageMentions(): PageMentions {
  // These keep the lists loaded; the mentions read them from the cache as they are at that moment.
  useWorkspacePagesQuery();
  useSpacesQuery();
  useTablesQuery();
  const client = useQueryClient();
  const root = useHref("/").replace(/\/$/, "");
  const navigate = useNavigate();
  const go = useRef(navigate);
  useEffect(() => {
    go.current = navigate;
  }, [navigate]);
  return useMemo(() => {
    const pages = () => client.getQueryData<WorkspacePage[]>(workspaceQueryKeys.pages);
    return {
      search: (query) => {
        const words = query.trim().toLowerCase();
        const all = pages() ?? [];
        const lists = {
          pages: all,
          spaces: client.getQueryData<WorkspaceSpace[]>(workspaceQueryKeys.spaces),
          tables: client.getQueryData<WorkspaceTable[]>(tableRegistryQueryKeys.tables),
        };
        const startsWith = (page: WorkspacePage) => Number(page.title.toLowerCase().startsWith(words));
        return all
          .filter((page) => page.title.toLowerCase().includes(words))
          .sort((left, right) => startsWith(right) - startsWith(left) || left.title.localeCompare(right.title))
          .slice(0, mostChoices)
          .map((page) => ({ id: page.pageID, label: page.title, detail: pagePlace(page, lists) }));
      },
      title: (pageID) => {
        const all = pages();
        return all && (all.find((page) => page.pageID === pageID)?.title ?? null);
      },
      href: (pageID) => `${root}${pagePath(pageID)}`,
      open: (pageID) => void go.current(pagePath(pageID)),
      subscribe: (listener) =>
        client.getQueryCache().subscribe(({ query }) => {
          if (query.queryKey[0] === workspaceQueryKeys.pages[0]) listener();
        }),
    };
  }, [client, root]);
}
