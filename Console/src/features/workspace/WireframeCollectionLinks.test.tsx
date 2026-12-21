import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TamaguiProvider } from "tamagui";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import type { WorkspaceTable } from "../../api";
import { WireframeCollectionLinks } from "./WireframeCollectionLinks";

const { registryTables } = vi.hoisted(() => ({ registryTables: [] as WorkspaceTable[] }));
const employmentRow: WorkspaceTable = {
  tableID: "T1",
  physicalName: "Employment",
  title: "Employment",
  icon: null,
  spaceID: null,
  areaID: "A1",
  isBuiltIn: true,
};

vi.mock("../../data/tableRegistryQueries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../data/tableRegistryQueries")>()),
  useTablesQuery: () => ({ data: registryTables }),
}));
vi.mock("../../data/workflowQueries", () => ({
  useSchemaPageTablesQuery: () => ({ data: { tables: [{ name: "Garden plants", columns: [] }] } }),
}));
// Made-up domains and areas (#699): the sidebar reads its groups from these, not from code.
vi.mock("../../data/domainQueries", () => ({
  useDomainsQuery: () => ({ data: [{ id: "D1", title: "Test domain", description: "" }] }),
}));
vi.mock("../../data/lifeAreaQueries", () => ({
  useLifeAreasQuery: () => ({
    data: [
      {
        areaID: "A1",
        domainID: "D1",
        name: "Test area",
        icon: null,
        hueToken: "sapphire",
        sortOrder: 0,
        archivedAt: null,
        createdAt: null,
        updatedAt: null,
      },
    ],
  }),
}));

function renderLinks() {
  render(
    <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
      <MemoryRouter>
        <WireframeCollectionLinks
          activeCollection="Education"
          recordCount={0}
          counts={{}}
          search=""
          recordsByCollection={{}}
        />
      </MemoryRouter>
    </TamaguiProvider>,
  );
}

describe("Wireframe collection navigation", () => {
  // Collapsed sections are remembered in local storage; each test starts with all of them open.
  beforeEach(() => window.localStorage.clear());

  it("links the sidebar New table entry to the new-table page", () => {
    renderLinks();
    expect(screen.getByRole("link", { name: "Create a new table" })).toHaveAttribute("href", "/new-table");
  });

  it("groups tables by domain and life area, and keeps the rest under No area yet", () => {
    registryTables.splice(0, registryTables.length, employmentRow);
    renderLinks();
    const domain = screen.getByRole("group", { name: "Test domain" });
    expect(within(domain).getByRole("button", { name: "Test area" })).toHaveAttribute("aria-expanded", "true");
    expect(within(domain).getByRole("link", { name: "Employment" })).toHaveAttribute("href", "/employment");
    expect(within(domain).queryByRole("link", { name: "Education" })).not.toBeInTheDocument();

    const noArea = screen.getByRole("button", { name: "No area yet" });
    expect(noArea.closest("[role=group]")).toBeNull();
    const section = noArea.closest("section") as HTMLElement;
    for (const name of ["Gem Hues", "Education", "Addresses", "Expense Tracker", "Services", "Garden plants"])
      expect(within(section).getByRole("link", { name })).toBeInTheDocument();

    fireEvent.click(noArea);
    expect(noArea).toHaveAttribute("aria-expanded", "false");
    expect(within(section).queryByRole("link", { name: "Education" })).not.toBeInTheDocument();
  });

  it("names each table with its registry title, including the Expense Tracker through its alias", () => {
    registryTables.splice(0, registryTables.length, {
      tableID: "t-transactions",
      physicalName: "Transactions",
      title: "Spending",
      icon: "Wallet",
      spaceID: null,
      areaID: null,
      isBuiltIn: true,
    });
    renderLinks();
    expect(screen.getByRole("link", { name: "Spending" })).toHaveAttribute("href", "/transactions");
    expect(screen.queryByRole("link", { name: "Expense Tracker" })).not.toBeInTheDocument();
    // Tables without a registry row keep their Console label.
    expect(screen.getByRole("link", { name: "Addresses" })).toBeInTheDocument();
  });
});
