import { StrictMode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { TamaguiProvider } from "tamagui";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import { api, APIError, type WorkspaceTable } from "@gemsforge/engine/api";
import type { RecordRelation, TableRelation } from "@gemsforge/engine/types";
import { AddRelationAction, RecordRelations } from "./RecordRelations";
import { linkedRecordName, recordPath } from "./relationText";

vi.mock("@gemsforge/engine/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@gemsforge/engine/api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      listTables: vi.fn(),
      listRelations: vi.fn(),
      previewRelation: vi.fn(),
      createRelation: vi.fn(),
      patchRelation: vi.fn(),
      getRelationRemoval: vi.fn(),
      removeRelation: vi.fn(),
      getRecordRelations: vi.fn(),
      listRelationOptions: vi.fn(),
      addRecordLinks: vi.fn(),
      removeRecordLink: vi.fn(),
    },
  };
});
const mocked = vi.mocked(api);

const table = (tableID: string, title: string): WorkspaceTable => ({
  tableID,
  physicalName: title,
  title,
  icon: null,
  spaceID: null,
  areaID: null,
  isBuiltIn: false,
});
const books = table("T-books", "Books");
const readers = table("T-readers", "Readers");
const borrowedBy: TableRelation = {
  relationID: "R1",
  side: "source",
  name: "Borrowed by",
  tableID: "T-books",
  otherTableID: "T-readers",
  otherTableName: "Readers",
  otherTableTitle: "Readers",
  otherTableIcon: null,
  showsOnTarget: true,
  targetSideName: null,
  linkCount: 1,
};
const people = [
  { recordID: "1", title: "Ada" },
  { recordID: "2", title: "Bo" },
];
/** What the stand-in server holds, so a change shows up the way a refetch would show it. */
let record: RecordRelation[];

beforeEach(() => {
  // jsdom has no layout, and the open menu scrolls its chosen option into view.
  Element.prototype.scrollIntoView = vi.fn();
  vi.resetAllMocks();
  record = [{ relation: borrowedBy, links: [{ linkID: "L1", ...people[0] }] }];
  mocked.listTables.mockResolvedValue([books, readers]);
  mocked.listRelations.mockResolvedValue([]);
  mocked.getRecordRelations.mockImplementation(async () => structuredClone(record));
  mocked.listRelationOptions.mockImplementation(async (_id, { search }) =>
    people
      .filter((person) => person.title.toLowerCase().includes(search.toLowerCase()))
      .map((person) => ({ ...person, isLinked: record[0].links.some((link) => link.recordID === person.recordID) })),
  );
  mocked.addRecordLinks.mockImplementation(async (_id, input) => {
    for (const id of input.linkedRecordIDs)
      record[0].links.push({ linkID: `L${id}`, ...people.find((person) => person.recordID === id)! });
    return record[0].links;
  });
  mocked.removeRecordLink.mockImplementation(async (_id, linkID) => {
    record[0].links = record[0].links.filter((link) => link.linkID !== linkID);
    return null;
  });
});

function show(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
          <MemoryRouter>{node}</MemoryRouter>
        </TamaguiProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
}
const showRecord = () => show(<RecordRelations tableID="T-books" recordID="book-1" recordName="Alpha" />);

/** Chooses Readers, types the name and asks for the preview. */
async function fillForm(name: string) {
  fireEvent.click(await screen.findByRole("combobox", { name: /table to link to/i }));
  fireEvent.keyDown(await screen.findByRole("option", { name: "Readers" }), { key: "Enter" });
  const field = screen.getByRole("textbox", { name: "Relation name" });
  fireEvent.change(field, { target: { value: name } });
  fireEvent.submit(field);
}

describe("AddRelationAction", () => {
  it("previews a relation before it saves", async () => {
    mocked.previewRelation.mockResolvedValue({
      name: "Borrowed by",
      sourceTableID: "T-books",
      sourceTableTitle: "Books",
      targetTableID: "T-readers",
      targetTableTitle: "Readers",
      showsOnTarget: true,
      targetSideName: "Books",
      status: "preview",
    });
    mocked.createRelation.mockResolvedValue(borrowedBy);
    show(<AddRelationAction table={books} />);

    const opener = screen.getByRole("button", { name: "+ Relation" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole("dialog", { name: "Add a relation" });
    expect(within(dialog).getByRole("button", { name: "Preview" })).toBeDisabled();
    await fillForm(" Borrowed by ");

    expect(await within(dialog).findByText("Preview: nothing is saved yet")).toBeInTheDocument();
    expect(within(dialog).getByText("Readers records show the same links as Books.")).toBeInTheDocument();
    expect(mocked.createRelation).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Add relation" }));
    expect(await within(dialog).findByText(/Borrowed by was added/)).toBeInTheDocument();
    expect(mocked.createRelation.mock.calls[0][0]).toEqual({
      sourceTableID: "T-books",
      targetTableID: "T-readers",
      name: "Borrowed by",
      showsOnTarget: true,
    });
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("button", { name: "+ Relation" })).toHaveFocus());
  });

  it("keeps the form and says why when the API refuses", async () => {
    mocked.previewRelation.mockRejectedValue(new APIError("Books already has a property named Title.", 409));
    show(<AddRelationAction table={books} />);
    fireEvent.click(screen.getByRole("button", { name: "+ Relation" }));
    await fillForm("Title");

    expect(await screen.findByRole("alert")).toHaveTextContent("Books already has a property named Title.");
    expect(screen.getByRole("textbox", { name: "Relation name" })).toHaveValue("Title");
  });

  it("opens settings for a relation the table already has", async () => {
    mocked.listRelations.mockResolvedValue([borrowedBy]);
    show(<AddRelationAction table={books} />);
    fireEvent.click(screen.getByRole("button", { name: "+ Relation" }));
    fireEvent.click(await screen.findByRole("button", { name: "Settings for Borrowed by" }));
    expect(await screen.findByRole("dialog", { name: "Relation settings" })).toBeInTheDocument();
  });
});

describe("RecordRelations", () => {
  it("shows a place by its full path and opens the place's own page", () => {
    expect(linkedRecordName({ recordID: "P1", title: "Cabinet A", path: "Home › Cabinet A" })).toBe("Home › Cabinet A");
    expect(recordPath("LifePlaces", "P1")).toBe("/places/P1");
    expect(recordPath("Readers", "1")).toBe("/schema/Readers/record/1");
  });

  it("shows nothing for a table without relations", async () => {
    record = [];
    showRecord();
    await waitFor(() => expect(mocked.getRecordRelations).toHaveBeenCalled());
    expect(screen.queryByRole("heading", { name: "Relations" })).not.toBeInTheDocument();
  });

  it("links to each record and unlinks one, keeping focus in the relation", async () => {
    showRecord();
    expect(await screen.findByRole("link", { name: "Ada" })).toHaveAttribute("href", "/schema/Readers/record/1");

    fireEvent.click(screen.getByRole("button", { name: "Unlink Ada from Borrowed by" }));
    expect(await screen.findByText("No records linked yet.")).toBeInTheDocument();
    expect(mocked.removeRecordLink).toHaveBeenCalledWith("R1", "L1");
    await waitFor(() => expect(screen.getByRole("button", { name: "Link records to Borrowed by" })).toHaveFocus());
  });

  it("links several records from the picker, and unlinks them there", async () => {
    showRecord();
    fireEvent.click(await screen.findByRole("button", { name: "Link records to Borrowed by" }));
    const dialog = await screen.findByRole("dialog", { name: "Link Borrowed by" });
    const ada = await within(dialog).findByRole("checkbox", { name: "Ada" });
    const bo = within(dialog).getByRole("checkbox", { name: "Bo" });
    expect(ada).toBeChecked();
    expect(bo).not.toBeChecked();

    bo.focus();
    fireEvent.click(bo);
    await waitFor(() => expect(bo).toBeChecked());
    expect(bo).toHaveFocus();
    expect(mocked.addRecordLinks).toHaveBeenCalledWith("R1", {
      side: "source",
      recordID: "book-1",
      linkedRecordIDs: ["2"],
    });
    expect(within(dialog).getByText("2 records linked")).toBeInTheDocument();

    fireEvent.click(ada);
    await waitFor(() => expect(ada).not.toBeChecked());
    expect(mocked.removeRecordLink).toHaveBeenCalledWith("R1", "L1");

    fireEvent.change(within(dialog).getByRole("searchbox"), { target: { value: "zz" } });
    expect(await within(dialog).findByText("No records match that search.")).toBeInTheDocument();
  });

  it("renames only this side when the relation comes from another table", async () => {
    record[0].relation = {
      ...borrowedBy,
      side: "target",
      name: "Books",
      tableID: "T-readers",
      otherTableTitle: "Books",
    };
    mocked.patchRelation.mockResolvedValue(borrowedBy);
    showRecord();
    fireEvent.click(await screen.findByRole("button", { name: "Settings for Books" }));
    const name = screen.getByRole("textbox", { name: "Relation name" });
    fireEvent.change(name, { target: { value: "Reading list" } });
    fireEvent.submit(name);
    await waitFor(() => expect(mocked.patchRelation).toHaveBeenCalledWith("R1", { targetSideName: "Reading list" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("asks before removing, says how many links go, and asks again when the number changed", async () => {
    mocked.getRelationRemoval.mockResolvedValueOnce({ relationID: "R1", name: "Borrowed by", linkCount: 1 });
    mocked.getRelationRemoval.mockResolvedValue({ relationID: "R1", name: "Borrowed by", linkCount: 3 });
    mocked.removeRelation.mockRejectedValueOnce(new APIError("Borrowed by now has 3 link(s), not 1.", 409));
    mocked.removeRelation.mockImplementationOnce(async () => {
      record = [];
      return null;
    });
    showRecord();
    fireEvent.click(await screen.findByRole("button", { name: "Settings for Borrowed by" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove relation…" }));
    expect(mocked.removeRelation).not.toHaveBeenCalled();

    fireEvent.click(await screen.findByRole("button", { name: "Remove relation and 1 link" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("now has 3 link(s)");
    fireEvent.click(await screen.findByRole("button", { name: "Remove relation and 3 links" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(mocked.removeRelation.mock.calls).toEqual([
      ["R1", 1],
      ["R1", 3],
    ]);
    expect(screen.queryByRole("heading", { name: "Relations" })).not.toBeInTheDocument();
    await waitFor(() => expect(document.querySelector(".record-relations-container")).toHaveFocus());
  });
});
