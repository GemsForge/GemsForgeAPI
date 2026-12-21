import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TamaguiProvider } from "tamagui";
import { describe, expect, it, vi } from "vitest";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import type { WorkspaceTable } from "../../api";
import { WireframeCollectionLinks } from "./WireframeCollectionLinks";

const { registryTables } = vi.hoisted(() => ({ registryTables: [] as WorkspaceTable[] }));

vi.mock("../../data/tableRegistryQueries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../data/tableRegistryQueries")>()),
  useTablesQuery: () => ({ data: registryTables }),
}));
vi.mock("../../data/workflowQueries", () => ({ useSchemaPageTablesQuery: () => ({ data: { tables: [] } }) }));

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
  it("links the sidebar New table entry to the new-table page", () => {
    renderLinks();
    expect(screen.getByRole("link", { name: "Create a new table" })).toHaveAttribute("href", "/new-table");
  });

  it("names each table with its registry title, including the Expense Tracker through its alias", () => {
    registryTables.splice(0, registryTables.length, {
      tableID: "t-transactions",
      physicalName: "Transactions",
      title: "Spending",
      icon: "Wallet",
      spaceID: null,
      isBuiltIn: true,
    });
    renderLinks();
    expect(screen.getByRole("link", { name: "Spending" })).toHaveAttribute("href", "/transactions");
    expect(screen.queryByRole("link", { name: "Expense Tracker" })).not.toBeInTheDocument();
    // Tables without a registry row keep their Console label.
    expect(screen.getByRole("link", { name: "Addresses" })).toBeInTheDocument();
  });
});
