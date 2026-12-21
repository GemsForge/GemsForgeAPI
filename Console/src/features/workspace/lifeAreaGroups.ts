import type { Domain, LifeArea, WorkspaceTable } from "../../types";
import { useDomainsQuery } from "../../data/domainQueries";
import { useLifeAreasQuery, useWorkspaceTablesQuery } from "../../data/lifeAreaQueries";

/**
 * Life area groups (#699). The sidebar and the collection pages read their group and hue from
 * Domains and `LifeAreas` through the `Tables` registry, not from a list in the code:
 * Domain → Area → table. A table with no area, or an archived one, shows under {@link noAreaLabel}.
 */

/** The hues an area can use. Each token maps to a `--gem-area-*` variable in styles.css. */
export const lifeAreaHues = [
  { token: "garnet", label: "Garnet" },
  { token: "amethyst", label: "Amethyst" },
  { token: "sapphire", label: "Sapphire" },
  { token: "peridot", label: "Peridot" },
  { token: "topaz", label: "Topaz" },
  { token: "aquamarine", label: "Aquamarine" },
] as const;

const knownHues = new Set<string>(lifeAreaHues.map((hue) => hue.token));

/** The CSS colour for a hue token, or undefined for none or an unknown token. */
export function lifeAreaHue(token: string | null | undefined): string | undefined {
  return token && knownHues.has(token) ? `var(--gem-area-${token})` : undefined;
}

export const noAreaLabel = "No area yet";

/** Saved table names the Console uses in place of a physical table's name (#693). */
const physicalTableNames: Record<string, string> = { ExpenseTransaction: "Transactions" };

export function physicalTableName(tableName: string) {
  return physicalTableNames[tableName] ?? tableName;
}

export type AreaSection<Item> = {
  /** Stable key: the area's ID, or `none`. */
  key: string;
  label: string;
  /** The Domain the area belongs to; undefined for {@link noAreaLabel}. */
  domainTitle?: string;
  hue?: string;
  items: Item[];
};

export type LifeAreaCatalog = {
  domains: readonly Domain[];
  areas: readonly LifeArea[];
  tables: readonly WorkspaceTable[];
};

/** The active area a table belongs to, if any. */
export function areaForTable(tableName: string, catalog: LifeAreaCatalog): LifeArea | undefined {
  const physicalName = physicalTableName(tableName);
  const areaID = catalog.tables.find((table) => table.physicalName === physicalName)?.areaID;
  return areaID ? catalog.areas.find((area) => area.areaID === areaID && !area.archivedAt) : undefined;
}

/**
 * Groups items by their table's area, in Domain order and then area order, with
 * {@link noAreaLabel} last. Only sections with items are returned.
 */
export function groupByArea<Item extends { tableName: string }>(
  items: readonly Item[],
  catalog: LifeAreaCatalog,
): AreaSection<Item>[] {
  const domainOrder = new Map(catalog.domains.map((domain, index) => [domain.id, index]));
  const sections = new Map<string, AreaSection<Item> & { order: [number, number] }>();
  for (const item of items) {
    const area = areaForTable(item.tableName, catalog);
    const key = area?.areaID ?? "none";
    let section = sections.get(key);
    if (!section) {
      const domain = area ? catalog.domains.find((candidate) => candidate.id === area.domainID) : undefined;
      section = area
        ? {
            key,
            label: area.name,
            domainTitle: domain?.title,
            hue: lifeAreaHue(area.hueToken),
            items: [],
            order: [domainOrder.get(area.domainID) ?? Number.MAX_SAFE_INTEGER - 1, area.sortOrder],
          }
        : { key, label: noAreaLabel, items: [], order: [Number.MAX_SAFE_INTEGER, 0] };
      sections.set(key, section);
    }
    section.items.push(item);
  }
  return [...sections.values()]
    .sort((left, right) => left.order[0] - right.order[0] || left.order[1] - right.order[1])
    .map(({ order: _order, ...section }) => section);
}

/** Domains, active areas and the table registry, for grouping. Missing data groups as no area. */
export function useLifeAreaCatalog(): LifeAreaCatalog {
  const domains = useDomainsQuery();
  const areas = useLifeAreasQuery();
  const tables = useWorkspaceTablesQuery();
  return { domains: domains.data ?? [], areas: areas.data ?? [], tables: tables.data ?? [] };
}

/** Spread into a collection view config: `...useCollectionArea("Education")`. */
export function useCollectionArea(tableName: string): { domainLabel?: string; domainHue?: string } {
  const area = areaForTable(tableName, useLifeAreaCatalog());
  return area ? { domainLabel: area.name, domainHue: lifeAreaHue(area.hueToken) } : {};
}
