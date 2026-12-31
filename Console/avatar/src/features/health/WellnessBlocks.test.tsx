import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import dayjs from "dayjs";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, APIError } from "@gemsforge/engine/api";
import type { SchemaPageTable } from "@gemsforge/engine/types";
import { WellnessAddBlock, WellnessNumbersBlock, WellnessTodayBlock } from "./WellnessBlocks";
import {
  parseWellnessRow,
  todayMeasures,
  wellnessDefinition,
  type WellnessEntry,
} from "@gemsforge/engine/features/health/wellnessLog";

const today = dayjs().format("YYYY-MM-DD");
type Row = Record<string, string | null>;
const row = (ID: string, Title: string, Quantity: string | null, Unit: string, Source: string, EntryDate = today) =>
  ({ ID, Title, Quantity, Unit, Source, EntryDate }) satisfies Row;
const entry = (...parts: Parameters<typeof row>) => parseWellnessRow(row(...parts)) as WellnessEntry;

const table: SchemaPageTable = {
  name: "WellnessLog",
  columns: wellnessDefinition.columns.map(({ name, dataType }) => ({
    name,
    dataType,
    nullable: true,
    defaultValue: null,
    primaryKey: false,
  })),
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setup(
  rows: Row[],
  where: "tables" | "availableTables" | "none" = "tables",
  found = table,
  blocks = (
    <>
      <WellnessTodayBlock />
      <WellnessAddBlock />
    </>
  ),
) {
  const lists = { tables: [] as SchemaPageTable[], availableTables: [] as SchemaPageTable[] };
  if (where !== "none") lists[where] = [found];
  vi.spyOn(api, "getSchemaPageTables").mockImplementation(async () => structuredClone(lists));
  vi.spyOn(api, "querySchemaPageRecords").mockImplementation(async (_table, request) => {
    const filter = request.nodes?.find((node) => node.nodeType === "Condition");
    const records = rows
      .filter((item) => !filter || item[filter.columnName!] === filter.value)
      .map((item) => ({ row: item, groupKey: null }));
    return { records, total: records.length, limit: 200, offset: 0 };
  });
  const create = vi.spyOn(api, "createSchemaPageRecord").mockImplementation(async (_table, values) => {
    rows.unshift({ ...(values as unknown as Row), ID: `new-${rows.length}`, Quantity: String(values.Quantity) });
    return { table: "WellnessLog", recordID: "new" };
  });
  const patch = vi.spyOn(api, "patchSchemaPageRecord").mockResolvedValue(undefined);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>{blocks}</MemoryRouter>
    </QueryClientProvider>,
  );
  return { create, patch, lists };
}
const fill = (form: HTMLElement, label: string, value: string) =>
  fireEvent.change(within(form).getByLabelText(label), { target: { value } });
const measure = (name: string) => screen.getByRole("heading", { level: 3, name }).closest("li")!;

describe("today's measures", () => {
  it("adds up only what was logged, in one unit, for measures that add up over a day", () => {
    const entries = [
      entry("1", "Water", "2", "cups", "you-logged"),
      entry("2", "water", "1", "Cups", "you-logged"),
      entry("3", "Water", "500", "ml", "you-logged"),
      entry("4", "Steps", "4000", "steps", "measured"),
      entry("5", "Steps", "6200", "steps", "measured"),
      entry("6", "Resting heart rate", "60", "bpm", "you-logged"),
      entry("7", "Resting heart rate", "64", "bpm", "you-logged"),
    ];
    const numbers = Object.fromEntries(
      todayMeasures(entries, [], today).map((item) => [item.name, item.numbers.map((number) => number.quantity)]),
    );
    expect(numbers).toEqual({ Water: [3, 500], Steps: [4000, 6200], "Resting heart rate": [60, 64] });
  });

  it("uses the newest target that has started", () => {
    const targets = [
      entry("1", "Water", "6", "cups", "your-target", "2020-01-01"),
      entry("2", "Water", "8", "cups", "your-target", "2021-01-01"),
      entry("3", "Water", "20", "cups", "your-target", "2999-01-01"),
    ];
    expect(todayMeasures([], targets, today)[0].target?.quantity).toBe(8);
  });

  it("refuses rows without a number, unit, date or known source", () => {
    expect(parseWellnessRow(row("1", "Water", null, "cups", "you-logged"))).toBeNull();
    expect(parseWellnessRow(row("1", "Water", "2", "", "you-logged"))).toBeNull();
    expect(parseWellnessRow(row("1", "Water", "2", "cups", "estimated"))).toBeNull();
    expect(parseWellnessRow(row("1", "Water", "2", "cups", "you-logged", "soon"))).toBeNull();
  });
});

describe("Health and Wellness", () => {
  it("tags every number with its source and never compares different units", async () => {
    setup([
      row("1", "Water", "3", "cups", "you-logged"),
      row("2", "Water", "8", "cups", "your-target"),
      row("3", "Sleep", "7", "hours", "measured"),
      row("4", "Sleep", "480", "minutes", "your-target"),
      row("5", "Mystery", null, "cups", "you-logged"),
    ]);
    await screen.findByRole("heading", { level: 3, name: "Water" });
    expect(measure("Water")).toHaveTextContent("3 cupsyou logged8 cupsyour target");
    expect(measure("Sleep")).toHaveTextContent("measured480 minutesyour targetin another unit, so not compared");
    expect(screen.getByText(/Some of the latest rows aren't shown/)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/%|score:/i);
  });

  it("logs an entry with the suggested unit and shows it", async () => {
    const { create } = setup([]);
    const form = await screen.findByRole("form", { name: "Add an entry" });
    fill(form, "What", "Water");
    expect(within(form).getByLabelText("Unit")).toHaveValue("cups");
    fill(form, "How much", "2");
    fireEvent.submit(form);
    expect(await within(form).findByText("Saved Water: 2 cups.")).toBeInTheDocument();
    expect(create).toHaveBeenCalledWith("WellnessLog", {
      Title: "Water",
      EntryDate: today,
      Quantity: 2,
      Unit: "cups",
      Source: "you-logged",
    });
    await waitFor(() => expect(measure("Water")).toHaveTextContent("2 cups"));
  });

  it("keeps what was typed when saving fails", async () => {
    const { create } = setup([]);
    create.mockRejectedValueOnce(new APIError("Down", 0));
    const form = await screen.findByRole("form", { name: "Add an entry" });
    fill(form, "What", "Water");
    fill(form, "How much", "2");
    fireEvent.submit(form);
    expect(await within(form).findByRole("alert")).toHaveTextContent("Not saved");
    expect(within(form).getByLabelText("How much")).toHaveValue(2);
  });

  it("replaces a target set earlier today, and adds a new row on a later day", async () => {
    const { create, patch } = setup([
      row("today", "Water", "6", "cups", "your-target"),
      row("old", "Steps", "5000", "steps", "your-target", "2020-01-01"),
    ]);
    const form = await screen.findByRole("form", { name: "Set a target" });
    fill(form, "What", "water");
    fill(form, "Target for a day", "8");
    fireEvent.submit(form);
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith("WellnessLog", "today", expect.objectContaining({ Quantity: 8 })),
    );
    fill(form, "What", "Steps");
    fill(form, "Target for a day", "8000");
    fireEvent.submit(form);
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(
        "WellnessLog",
        expect.objectContaining({ Title: "Steps", Source: "your-target", Unit: "steps", EntryDate: today }),
      ),
    );
  });

  it("creates the table only after a preview and a confirmation", async () => {
    const { lists } = setup([], "none");
    const preview = vi.spyOn(api, "previewUserTable").mockResolvedValue({
      definition: wellnessDefinition,
      warnings: [],
      confirmationToken: "token",
      expiresAt: "",
      status: "preview",
    });
    const create = vi.spyOn(api, "createUserTable").mockImplementation(async () => {
      lists.availableTables = [table];
      return { table: "WellnessLog", backupFileName: "b", backupSizeBytes: 1, status: "created" };
    });
    const page = vi.spyOn(api, "createSchemaPage").mockRejectedValueOnce(new APIError("Down", 500));
    vi.spyOn(api, "saveTableColumnDefinition").mockRejectedValue(new APIError("Down", 500));
    fireEvent.click(await screen.findByRole("button", { name: "Preview the table" }));
    const confirm = await screen.findByRole("button", { name: "Create the table" });
    expect(preview).toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    fireEvent.click(confirm);

    // Opening failed after the table was made: the page offers the table instead of making a second one.
    const open = await screen.findByRole("button", { name: "Open the table" });
    page.mockImplementation(async () => {
      lists.tables = [table];
      return table;
    });
    fireEvent.click(open);
    expect(await screen.findByRole("form", { name: "Add an entry" })).toBeInTheDocument();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("leaves a WellnessLog table with other columns alone", async () => {
    setup([], "availableTables", { ...table, columns: table.columns.slice(1) });
    expect(await screen.findByRole("alert")).toHaveTextContent("Nothing was changed");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("Your numbers in a room", () => {
  it("shows today's numbers and targets with their sources", async () => {
    setup(
      [row("1", "Water", "3", "cups", "you-logged"), row("2", "Water", "8", "cups", "your-target")],
      "tables",
      table,
      <WellnessNumbersBlock />,
    );
    await screen.findByRole("heading", { level: 3, name: "Water" });
    expect(measure("Water")).toHaveTextContent("3 cupsyou logged8 cupsyour target");
    expect(screen.getByRole("link", { name: "Log an entry or set a target" })).toHaveAttribute(
      "href",
      "/health-wellness",
    );
  });

  it("points to Health and Wellness before there is a log, and creates nothing", async () => {
    setup([], "none", table, <WellnessNumbersBlock />);
    expect(await screen.findByText("Your wellness log isn't set up yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Health and Wellness" })).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
