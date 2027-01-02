import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { TamaguiProvider } from "tamagui";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import { api, APIError, type WorkspaceTable } from "@gemsforge/engine/api";
import type { SchemaMap, SchemaMapTable } from "@gemsforge/engine/types";
import { DatabasesMapView } from "./DatabasesMapView";

vi.mock("../workspace/AppShell", () => ({ useAppShell: vi.fn() }));
vi.mock("@gemsforge/engine/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@gemsforge/engine/api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      listTables: vi.fn(),
      listViews: vi.fn(),
      listSpaces: vi.fn(),
      listRelations: vi.fn(),
      getSchemaMap: vi.fn(),
      previewRelation: vi.fn(),
      createRelation: vi.fn(),
      previewTableField: vi.fn(),
      createTableField: vi.fn(),
      previewUserTable: vi.fn(),
      createUserTable: vi.fn(),
      createSchemaPage: vi.fn(),
      patchTable: vi.fn(),
    },
  };
});
const mocked = vi.mocked(api);

const mapTable = (tableID: string, title: string, extra: Partial<SchemaMapTable> = {}): SchemaMapTable => ({
  tableID,
  physicalName: title,
  title,
  spaceID: "s1",
  isBuiltIn: false,
  canAddFields: true,
  fields: [
    { key: "ID", name: "ID", columnName: "ID", type: "Text", dataType: "TEXT", isKey: true, isRequired: false },
    {
      key: "Title",
      name: "Title",
      columnName: "Title",
      type: "Title",
      dataType: "TEXT",
      isKey: false,
      isRequired: true,
    },
  ],
  ...extra,
});
const schema: SchemaMap = {
  tables: [
    mapTable("T-books", "Books", {
      fields: [
        ...mapTable("", "").fields,
        {
          key: "ShelfID",
          name: "Shelf",
          columnName: "ShelfID",
          type: "Text",
          dataType: "TEXT",
          isKey: false,
          isRequired: false,
        },
        { key: "R1", name: "Borrowed by", columnName: null, type: "Relation", isKey: false, isRequired: false },
      ],
    }),
    mapTable("T-readers", "Readers"),
    mapTable("T-shelves", "Shelves", { spaceID: "s2" }),
    mapTable("T-notes", "Notes", { canAddFields: false, isBuiltIn: true }),
  ],
  // The API leaves out what a link doesn't have, rather than sending null.
  links: [
    { id: "R1", kind: "Relation", name: "Borrowed by", sourceTableID: "T-books", targetTableID: "T-readers" },
    {
      id: "D1",
      kind: "Database",
      name: "Shelf",
      sourceTableID: "T-books",
      targetTableID: "T-shelves",
      columnName: "ShelfID",
    },
    { id: "F1", kind: "File", name: "Cover", sourceTableID: "T-books", columnName: "CoverID" },
  ],
};
const registry: WorkspaceTable[] = schema.tables.map((table) => ({
  tableID: table.tableID,
  physicalName: table.physicalName,
  title: table.title,
  icon: null,
  spaceID: table.spaceID ?? null,
  areaID: null,
  isBuiltIn: table.isBuiltIn,
}));

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  window.localStorage.clear();
  vi.resetAllMocks();
  mocked.listTables.mockResolvedValue(registry);
  mocked.listViews.mockResolvedValue([]);
  mocked.listRelations.mockResolvedValue([]);
  mocked.listSpaces.mockResolvedValue([
    { spaceID: "s1", name: "Reading", icon: null, hueToken: "garnet", parentSpaceID: null, sortOrder: 0 },
    { spaceID: "s2", name: "Home", icon: null, hueToken: null, parentSpaceID: null, sortOrder: 1 },
  ]);
  mocked.getSchemaMap.mockResolvedValue(schema);
});

async function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
        <MemoryRouter>
          <DatabasesMapView />
        </MemoryRouter>
      </TamaguiProvider>
    </QueryClientProvider>,
  );
  await screen.findByRole("list", { name: "Tables on the map" });
  return view;
}
const box = (name: RegExp) => screen.getByRole("button", { name });
const lines = (container: HTMLElement, kind: string) => container.querySelectorAll(`path[data-kind="${kind}"]`);
async function choose(combobox: RegExp, option: string) {
  fireEvent.click(await screen.findByRole("combobox", { name: combobox }));
  fireEvent.keyDown(await screen.findByRole("option", { name: option }), { key: "Enter" });
}

describe("DatabasesMapView", () => {
  it("draws every table with its Space, relations solid and database links dashed, and hides file links", async () => {
    const { container } = await show();
    expect(await screen.findByRole("button", { name: /^Books\s*,\s*Reading\s*,\s*2 links$/ })).toBeInTheDocument();
    expect(box(/^Books\s*,/).closest("li")).toHaveStyle({ "--gem-domain-hue": "var(--gem-area-garnet)" });
    expect(box(/^Shelves\s*,\s*Home/)).toBeInTheDocument();
    expect(lines(container, "Relation")[0]).toHaveClass("is-relation");
    expect(lines(container, "Database")[0]).toHaveClass("is-database");
    expect(lines(container, "File")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "File links" }));
    expect(screen.getByRole("button", { name: "File links" })).toHaveAttribute("aria-pressed", "true");
    expect(lines(container, "File")).toHaveLength(1);
    expect(lines(container, "File")[0]).not.toHaveAttribute("data-selected");
    fireEvent.click(box(/^Books\s*,/));
    expect(lines(container, "File")[0]).toHaveAttribute("data-selected");
    expect(screen.getByText("Not a table")).toBeInTheDocument();
  });

  it("lists database links and unlinked tables to review, and shows one on the map", async () => {
    await show();
    const review = screen.getByRole("region", { name: "Relationships to review" });
    expect(
      within(review)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Books → ShelvesShelfLink only", "NotesNot linked"]);
    fireEvent.click(screen.getByRole("tab", { name: "Fields" }));
    fireEvent.click(within(review).getByRole("button", { name: /Notes/ }));
    await waitFor(() => expect(box(/^Notes\s*,/)).toHaveFocus());
    expect(box(/^Notes\s*,/)).toHaveAttribute("aria-pressed", "true");
  });

  it("reaches, selects, moves and opens a table with the keyboard, and remembers where it was moved", async () => {
    const first = await show();
    const books = box(/^Books\s*,/);
    expect(books.tabIndex).toBe(0);
    expect(screen.getByRole("link", { name: "Open Books" })).toHaveAttribute("href", "/schema/Books");
    fireEvent.click(books);
    expect(screen.getByRole("heading", { name: "Books" })).toBeInTheDocument();
    const left = Number.parseInt(books.closest("li")!.style.left);
    fireEvent.keyDown(books, { key: "ArrowRight" });
    expect(Number.parseInt(books.closest("li")!.style.left)).toBe(left + 24);
    fireEvent.click(screen.getByRole("button", { name: "Move right" }));
    first.unmount();

    await show();
    expect(Number.parseInt(box(/^Books\s*,/).closest("li")!.style.left)).toBe(left + 48);
    fireEvent.click(screen.getByRole("button", { name: "Reset layout" }));
    expect(Number.parseInt(box(/^Books\s*,/).closest("li")!.style.left)).toBe(left);
  });

  it("drags a box with a mouse but leaves touch to scroll", async () => {
    await show();
    const books = box(/^Books\s*,/);
    const left = () => Number.parseInt(books.closest("li")!.style.left);
    const start = left();
    const drag = (pointerType: string) => {
      for (const [type, clientX] of [
        ["pointerdown", 0],
        ["pointermove", 50],
        ["pointerup", 50],
      ] as const)
        // jsdom has no PointerEvent, so the pointer's kind is added to a mouse event.
        fireEvent(
          books,
          Object.assign(new MouseEvent(type, { bubbles: true, clientX }), { pointerType, pointerId: 1 }),
        );
    };
    drag("touch");
    expect(left()).toBe(start);
    drag("mouse");
    expect(left()).toBe(start + 50);
  });

  it("shows the same schema as tables, with the same actions", async () => {
    await show();
    fireEvent.click(screen.getByRole("tab", { name: "Table list" }));
    const books = screen.getByRole("row", { name: /^Books/ });
    expect(within(books).getByRole("link", { name: "Books" })).toHaveAttribute("href", "/schema/Books");
    expect(within(books).getByText("Readers (Relation)")).toBeInTheDocument();
    expect(within(books).getByText("Shelves (Database link)")).toBeInTheDocument();
    expect(within(books).getByRole("button", { name: "+ Field for Books" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "+ Field for Notes" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "+ Relation for Notes" })).toBeInTheDocument();

    const tab = screen.getByRole("tab", { name: "Table list" });
    fireEvent.keyDown(tab, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "Fields" })).toHaveFocus();
    expect(screen.getByRole("row", { name: "Shelf Text ShelfID (TEXT) Shelves (Database link)" })).toBeInTheDocument();
    expect(
      screen.getByRole("row", { name: "Borrowed by Relation Not a column Readers (Relation)" }),
    ).toBeInTheDocument();
  });

  it("shows a table its own page looks after, without ways to change it", async () => {
    mocked.getSchemaMap.mockResolvedValue({
      tables: [
        ...schema.tables,
        mapTable("BudgetTargets", "Budget Targets", { canAddFields: false, isBuiltIn: true, managedBy: "Budget" }),
      ],
      links: [
        ...schema.links,
        {
          id: "D2",
          kind: "Database",
          name: "Category",
          sourceTableID: "BudgetTargets",
          targetTableID: "T-books",
          columnName: "ID",
        },
      ],
    });
    await show();
    expect(screen.queryByText("Budget Targets → Books")).toBeNull();
    fireEvent.click(box(/^Budget Targets/));
    expect(screen.getByText(/View only here/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the Budget page" }).getAttribute("href")).toBe("/budget");

    fireEvent.click(screen.getByRole("tab", { name: "Table list" }));
    expect(screen.getByRole("button", { name: "Show on map: Budget Targets" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "+ Relation for Books" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "+ Relation for Budget Targets" })).toBeNull();
    expect(screen.queryByRole("button", { name: "+ Field for Budget Targets" })).toBeNull();
  });

  it("narrows the map to one Space", async () => {
    await show();
    await choose(/Space/, "Home");
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Books\s?,/ })).not.toBeInTheDocument());
    expect(box(/^Shelves\s*,\s*Home\s*,\s*0 links/)).toBeInTheDocument();
  });

  it("adds a field only after a preview", async () => {
    mocked.previewTableField.mockResolvedValue({
      tableID: "T-books",
      tableTitle: "Books",
      name: "Due date",
      columnName: "DueDate",
      propertyType: "Date",
      dataType: "TEXT",
      warnings: [],
      confirmationToken: "token-1",
      expiresAt: "",
      status: "preview",
    });
    mocked.createTableField.mockRejectedValueOnce(new APIError("The field preview is unknown or expired.", 409));
    await show();
    fireEvent.click(box(/^Books\s*,/));
    fireEvent.click(screen.getByRole("button", { name: "+ Field" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a field" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Field name" }), { target: { value: "Due date" } });
    await choose(/Type/, "Date");
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview" }));
    expect(await within(dialog).findByText("The database stores it as DueDate.")).toBeInTheDocument();
    expect(mocked.previewTableField).toHaveBeenCalledWith({
      tableID: "T-books",
      name: "Due date",
      propertyType: "Date",
    });
    expect(mocked.createTableField).not.toHaveBeenCalled();

    // An approval works once, so a failure leads back to the form, not to a second try.
    fireEvent.click(within(dialog).getByRole("button", { name: "Add field" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("unknown or expired");
    expect(within(dialog).getByRole("button", { name: "Add field" })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Back" }));
    expect(await within(dialog).findByRole("textbox", { name: "Field name" })).toHaveValue("Due date");
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview" }));
    mocked.createTableField.mockResolvedValue({
      tableID: "T-books",
      columnName: "DueDate",
      backupFileName: "b",
      backupSizeBytes: 1,
      status: "added-and-verified",
    });
    fireEvent.click(await within(dialog).findByRole("button", { name: "Add field" }));
    expect(await within(dialog).findByText("Due date was added to Books.")).toBeInTheDocument();
    await waitFor(() => expect(mocked.getSchemaMap).toHaveBeenCalledTimes(2));
  });

  it("creates a table in a Space only after a preview, and says when its name wasn't saved", async () => {
    mocked.previewUserTable.mockResolvedValue({
      definition: { tableName: "ReadingList", columns: [] },
      warnings: [],
      confirmationToken: "token-2",
      expiresAt: "",
      status: "preview",
    });
    mocked.createUserTable.mockImplementation(async () => {
      mocked.listTables.mockResolvedValue([
        ...registry,
        { ...registry[0], tableID: "T-new", physicalName: "ReadingList" },
      ]);
      return { table: "ReadingList", backupFileName: "b", backupSizeBytes: 1, status: "created" };
    });
    mocked.patchTable.mockRejectedValue(new Error("Offline"));
    await show();
    await waitFor(() => expect(box(/^Books\s*,\s*Reading/)).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "+ Table" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a table" });
    const name = within(dialog).getByRole("textbox", { name: "Table name" });
    fireEvent.change(name, { target: { value: "2 lists" } });
    expect(within(dialog).getByRole("button", { name: "Preview" })).toBeDisabled();
    fireEvent.change(name, { target: { value: "Reading list" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview" }));
    expect(await within(dialog).findByText("A new table, Reading list, is created in Reading.")).toBeInTheDocument();
    expect(mocked.createUserTable).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Add table" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("it shows as ReadingList: Offline");
    expect(mocked.patchTable).toHaveBeenCalledWith("T-new", { title: "Reading list", spaceID: "s1" });
  });

  it("adds a relation between any two tables after a preview", async () => {
    mocked.previewRelation.mockResolvedValue({
      name: "About",
      sourceTableID: "T-notes",
      sourceTableTitle: "Notes",
      targetTableID: "T-books",
      targetTableTitle: "Books",
      showsOnTarget: true,
      targetSideName: "Notes",
      status: "preview",
    });
    mocked.createRelation.mockResolvedValue({
      relationID: "R2",
      side: "source",
      name: "About",
      tableID: "T-notes",
      otherTableID: "T-books",
      otherTableName: "Books",
      otherTableTitle: "Books",
      otherTableIcon: null,
      showsOnTarget: true,
      targetSideName: null,
      linkCount: 0,
    });
    await show();
    fireEvent.click(screen.getByRole("button", { name: "+ Relation" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a relation" });
    await choose(/Table to link from/, "Notes");
    await choose(/Table to link to/, "Books");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Relation name" }), { target: { value: "About" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview" }));
    await within(dialog).findByText("Preview: nothing is saved yet");
    expect(mocked.createRelation).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Add relation" }));
    expect(await within(dialog).findByRole("status")).toHaveTextContent("Open a record in Notes");
    await waitFor(() => expect(mocked.getSchemaMap).toHaveBeenCalledTimes(2));
  });

  it("says why the map couldn't load", async () => {
    mocked.getSchemaMap.mockRejectedValue(new Error("Offline"));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
          <MemoryRouter>
            <DatabasesMapView />
          </MemoryRouter>
        </TamaguiProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Tables on the map" })).not.toBeInTheDocument();
  });
});
