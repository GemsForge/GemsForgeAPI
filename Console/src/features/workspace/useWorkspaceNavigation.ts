import type {
  Address,
  Education,
  Employment,
  GemHue,
  ServiceAccount,
  ExpenseTransaction,
} from "@gemsforge/engine/types";
import {
  useAddressesQuery,
  useEducationQuery,
  useEmploymentQuery,
  useGemHuesQuery,
  useServiceAccountsQuery,
  useTransactionsQuery,
} from "@gemsforge/engine/data/lifeQueries";
import { useTablesQuery } from "@gemsforge/engine/data/tableRegistryQueries";
import { useSchemaPageTablesQuery } from "@gemsforge/engine/data/workflowQueries";
import { useSpacesQuery, useViewsQuery, useWorkspacePagesQuery } from "@gemsforge/engine/data/workspaceQueries";
import { formatAddress } from "../addresses/formatAddress";
import { collectionEntries } from "@gemsforge/engine/features/workspace/workspaceTargets";

/** What the sidebar and ⌘K list: tables with their views, Spaces and pages. */
export function useWorkspaceNavigation() {
  const views = useViewsQuery().data;
  const tables = useTablesQuery().data;
  const pages = useWorkspacePagesQuery().data;
  const spaces = useSpacesQuery().data;
  const entries = collectionEntries(useSchemaPageTablesQuery().data?.tables);
  return { views, tables, pages, spaces, entries };
}

type SearchableRecord = { id: string; title: string; text: string };

const searchable = <T extends { id: string | number }>(
  records: readonly T[] | undefined,
  title: (record: T) => string,
): SearchableRecord[] | undefined =>
  records?.map((record) => ({
    id: String(record.id),
    title: title(record),
    text: JSON.stringify(record).toLowerCase(),
  }));

/** The built-in tables' record counts by Console table name. */
export function useBuiltInRecordCounts(): Record<string, number | undefined> {
  return {
    GemHues: useGemHuesQuery(true).data?.length,
    Education: useEducationQuery(true).data?.length,
    Employment: useEmploymentQuery(true).data?.length,
    Addresses: useAddressesQuery(true).data?.length,
    ExpenseTransaction: useTransactionsQuery(true).data?.length,
    Services: useServiceAccountsQuery(true).data?.length,
  };
}

/** The built-in tables' loaded records for ⌘K, by Console table name. `text` holds every field. */
export function useBuiltInRecords(): Record<string, SearchableRecord[] | undefined> {
  return {
    GemHues: searchable(useGemHuesQuery(true).data, (record: GemHue) => record.colorName),
    Education: searchable(useEducationQuery(true).data, (record: Education) => record.institutionName),
    Employment: searchable(useEmploymentQuery(true).data, (record: Employment) => record.employerName),
    Addresses: searchable(useAddressesQuery(true).data, (record: Address) => formatAddress(record)),
    ExpenseTransaction: searchable(useTransactionsQuery(true).data, (record: ExpenseTransaction) => record.item),
    Services: searchable(useServiceAccountsQuery(true).data, (record: ServiceAccount) => record.service),
  };
}
