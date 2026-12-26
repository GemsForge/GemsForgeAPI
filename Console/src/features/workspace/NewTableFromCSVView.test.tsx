import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { TamaguiProvider } from "tamagui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import { api, APIError } from "@gemsforge/engine/api";
import type { NewTableCSVPreview } from "@gemsforge/engine/types";
import { NewTableFromCSVView } from "./NewTableFromCSVView";

// Made-up rows only (#707).
const csv = "Plant,Cost\nFern,$3";
const proposal: NewTableCSVPreview = {
  title: "Plants",
  tableName: "Plants",
  areaName: "Imported",
  columns: [
    {
      header: "Plant",
      isIncluded: true,
      name: "Plant",
      columnName: "Title",
      type: "Title",
      options: [],
      samples: ["Fern"],
    },
    {
      header: "Cost",
      isIncluded: true,
      name: "Cost",
      columnName: "Cost",
      type: "Number",
      numberFormat: "Currency",
      options: [],
      samples: ["3"],
    },
  ],
  rowCount: 1,
  rowErrors: [],
  warnings: [],
  confirmationToken: "token-1",
  readyToImport: true,
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setup() {
  vi.spyOn(api, "listLifeAreas").mockResolvedValue([]);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
        <MemoryRouter>
          <NewTableFromCSVView />
        </MemoryRouter>
      </TamaguiProvider>
    </QueryClientProvider>,
  );
}

async function review() {
  fireEvent.change(screen.getByLabelText(/paste rows/), { target: { value: csv } });
  fireEvent.click(screen.getByRole("button", { name: "Review columns" }));
  await screen.findByLabelText("Name for Cost");
}

describe("NewTableFromCSVView", () => {
  it("reviews the columns, then makes the table and links to it", async () => {
    const preview = vi.spyOn(api, "previewNewTableCSV").mockResolvedValue(proposal);
    const commit = vi.spyOn(api, "commitNewTableCSV").mockResolvedValue({
      table: "Plants",
      title: "Plants",
      importedCount: 1,
      backupFileName: "backup.sqlite",
      backupSizeBytes: 1,
      status: "created-and-imported",
    });
    setup();
    await review();
    expect(preview.mock.calls[0][0]).toMatchObject({ csv, columns: [] });
    expect(commit).not.toHaveBeenCalled();
    expect(screen.getByText("For example: 3")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Create Plants with 1 row" }));
    expect(await screen.findByText("Made Plants with 1 row.")).toBeInTheDocument();
    expect(commit.mock.calls[0][0]).toBe("token-1");
    expect(screen.getByRole("link", { name: "Open Plants" })).toHaveAttribute("href", "/schema/Plants");
  });

  it("checks a changed column again before the table can be made", async () => {
    const preview = vi.spyOn(api, "previewNewTableCSV").mockResolvedValue(proposal);
    setup();
    await review();
    fireEvent.change(screen.getByLabelText("Name for Cost"), { target: { value: "Price" } });
    expect(screen.queryByRole("button", { name: /^Create/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Include Plant" }));
    fireEvent.click(screen.getByRole("button", { name: "Check the changes" }));
    await waitFor(() => expect(preview).toHaveBeenCalledTimes(2));
    expect(preview.mock.calls[1][0].columns).toEqual([
      { header: "Cost", name: "Price" },
      { header: "Plant", isIncluded: false },
    ]);
    expect(await screen.findByRole("button", { name: "Create Plants with 1 row" })).toBeInTheDocument();
  });

  it("shows the rows to fix and the reason a file was refused", async () => {
    vi.spyOn(api, "previewNewTableCSV").mockResolvedValue({
      ...proposal,
      readyToImport: false,
      confirmationToken: undefined,
      rowErrors: [{ rowNumber: 2, errors: ["Cost must be a number."] }],
    });
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Review columns" }));
    expect(screen.getByText("Choose a CSV file or paste its rows first.")).toBeInTheDocument();
    await review();
    expect(screen.getByText("Row 2: Cost must be a number.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Create/ })).not.toBeInTheDocument();

    vi.spyOn(api, "previewNewTableCSV").mockRejectedValue(
      new APIError("CSV headers must be non-empty and unique.", 422),
    );
    fireEvent.click(screen.getByRole("button", { name: "Check the changes" }));
    expect(await screen.findByText("CSV headers must be non-empty and unique.")).toBeInTheDocument();
    // The choices stay on screen, so they can be corrected.
    expect(screen.getByLabelText("Name for Cost")).toBeInTheDocument();
  });
});
