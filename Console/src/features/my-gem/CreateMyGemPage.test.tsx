import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, APIError, type GemCompanion, type GemLook, type GemProfile } from "@gemsforge/engine/api";
import { CreateMyGemPage } from "./CreateMyGemPage";
import { profileSections, profileVersion, splitOtherAnswers } from "./profileQuestions";

vi.mock("@google/model-viewer", () => ({}));

const profile: GemProfile = {
  schemaVersion: "1.0.0",
  sections: {
    you: { preferred_name: "Sample" },
    health: { track: ["sleep"] },
    preferences: { support: ["One suggestion"] },
    constraints: { time: ["After nine"] },
  },
  revision: 3,
  updatedAt: null,
};
const look: GemLook = { schemaVersion: "1.0.0", look: { skin_depth: "deep" }, revision: 2, updatedAt: null };
const cat: GemCompanion = { id: "c1", name: "Sample cat", kind: "Cat", details: null, revision: 1, updatedAt: null };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup(section = "look", { tables = true } = {}) {
  const manifest = readFileSync(join(process.cwd(), "public/gem-life/avatar/avatar.json"), "utf8");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(manifest)),
  );
  const missing = new APIError("Not set up", 503);
  vi.spyOn(api, "getGemProfile").mockImplementation(async () => (tables ? profile : Promise.reject(missing)));
  vi.spyOn(api, "getGemLook").mockImplementation(async () => (tables ? look : Promise.reject(missing)));
  vi.spyOn(api, "listGemCompanions").mockResolvedValue([cat]);
  const saveLook = vi
    .spyOn(api, "saveGemLook")
    .mockImplementation(async (body) => ({ ...look, look: body.look, revision: body.baseRevision + 1 }));
  const saveProfile = vi
    .spyOn(api, "saveGemProfile")
    .mockImplementation(async (body) => ({ ...profile, sections: body.sections, revision: body.baseRevision + 1 }));
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/my-gem?section=${section}`]}>
        <CreateMyGemPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { saveLook, saveProfile };
}
const button = (name: string) => screen.getByRole("button", { name });

describe("Create My Gem", () => {
  it("saves look and facts by separate requests, and keeps sections it doesn't show", async () => {
    const { saveLook, saveProfile } = setup();
    expect(await screen.findByRole("radio", { name: "Deep" })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "Deepest" }));
    fireEvent.click(button("Save"));
    await waitFor(() => expect(screen.getByText("Saved.")).toBeInTheDocument());
    expect(saveLook).toHaveBeenCalledWith({
      schemaVersion: profileVersion,
      look: { skin_depth: "deepest" },
      baseRevision: 2,
    });
    expect(saveProfile).not.toHaveBeenCalled();

    fireEvent.click(button("Next"));
    expect(screen.getByRole("heading", { name: "You" })).toHaveFocus();
    fireEvent.change(screen.getByLabelText("What should Gem Life call you?"), { target: { value: "Example" } });
    fireEvent.click(button("Next"));
    await waitFor(() =>
      expect(saveProfile).toHaveBeenCalledWith({
        schemaVersion: profileVersion,
        sections: {
          you: { preferred_name: "Example" },
          health: { track: ["sleep"] },
          preferences: { support: ["One suggestion"] },
          constraints: { time: ["After nine"] },
        },
        baseRevision: 3,
      }),
    );
    expect(saveLook).toHaveBeenCalledTimes(1);
  });

  it("keeps edits when a save fails", async () => {
    const { saveLook } = setup();
    saveLook.mockRejectedValueOnce(new APIError("Down", 0));
    fireEvent.click(await screen.findByRole("radio", { name: "Medium" }));
    fireEvent.click(button("Save"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your edits are kept here");
    expect(screen.getByRole("radio", { name: "Medium" })).toBeChecked();
    fireEvent.click(button("Save"));
    await screen.findByText("Saved.");
  });

  it("explains a conflict, then saves on top of the newer copy or discards", async () => {
    const { saveLook } = setup();
    const newer = { ...look, look: { skin_depth: "light", undertone: "cool" }, revision: 7 };
    saveLook.mockRejectedValue(new APIError("Conflict", 409, newer));
    fireEvent.click(await screen.findByRole("radio", { name: "Medium" }));
    fireEvent.click(button("Save"));
    expect(await screen.findByRole("alert")).toHaveTextContent("changed somewhere else");
    expect(screen.getByRole("radio", { name: "Medium" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Cool" })).toBeChecked();
    fireEvent.click(button("Save"));
    await waitFor(() =>
      expect(saveLook).toHaveBeenLastCalledWith({
        schemaVersion: profileVersion,
        look: { skin_depth: "medium", undertone: "cool" },
        baseRevision: 7,
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Discard my edits" }));
    expect(screen.getByRole("radio", { name: "Light" })).toBeChecked();
  });

  it("says when the tables don't exist yet and still shows the avatar", async () => {
    setup("look", { tables: false });
    expect(await screen.findByText(/isn't set up in this database yet/)).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Athletic" })).toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  });

  it("limits picks, keeps typed answers with commas and marks private questions", async () => {
    setup("life");
    const priorities = await screen.findByRole("group", { name: /What matters most right now/ });
    expect(priorities).toHaveTextContent("Private");
    for (const name of ["Health", "Money", "Rest"]) {
      fireEvent.click(within(priorities).getByRole("checkbox", { name }));
    }
    expect(within(priorities).getByRole("checkbox", { name: "Home" })).toBeDisabled();
    expect(splitOtherAnswers("Half-up, half-down; Ponytail\n Ponytail \n;")).toEqual([
      "Half-up, half-down",
      "Ponytail",
    ]);
  });

  it("offers the loc styles added in survey 1.1.0 and has no stray options on text questions", () => {
    const questions = profileSections.flatMap((section) => section.questions);
    const styles = questions.find((item) => item.field === "look.hair_styles")?.options.map((option) => option.value);
    expect(styles).toEqual(expect.arrayContaining(["microlocs", "loc-bob", "curly-locs", "low-bun", "bang-sweep"]));
    expect(questions.filter((item) => item.type === "text" && item.options.length > 0)).toEqual([]);
  });

  it("types several other answers without losing the separator", async () => {
    const { saveLook } = setup();
    const styles = await screen.findByRole("group", { name: /Which styles do you wear/ });
    fireEvent.click(within(styles).getByRole("checkbox", { name: "Locs" }));
    const other = within(styles).getByLabelText(/Something else/);
    fireEvent.change(other, { target: { value: "Half-up, half-down;" } });
    expect(other).toHaveValue("Half-up, half-down;");
    fireEvent.change(other, { target: { value: "Half-up, half-down; Ponytail" } });
    fireEvent.click(button("Save"));
    await waitFor(() =>
      expect(saveLook.mock.calls[0]?.[0].look.hair_styles).toEqual(["locs", "Half-up, half-down", "Ponytail"]),
    );
  });

  it("adds, changes and deletes companions on their own", async () => {
    const { saveProfile } = setup("home");
    const create = vi.spyOn(api, "createGemCompanion").mockResolvedValue({ ...cat, id: "c2", name: "Sample dog" });
    const update = vi.spyOn(api, "updateGemCompanion").mockRejectedValue(new APIError("Conflict", 409));
    const remove = vi.spyOn(api, "deleteGemCompanion").mockResolvedValue(null);

    fireEvent.click(await screen.findByRole("button", { name: "Add a companion" }));
    const form = screen.getByRole("form", { name: "Add a companion" });
    fireEvent.change(within(form).getByLabelText("Name"), { target: { value: " Sample dog " } });
    fireEvent.change(within(form).getByLabelText(/Kind/), { target: { value: "Dog" } });
    fireEvent.submit(form);
    await waitFor(() => expect(create).toHaveBeenCalledWith({ name: "Sample dog", kind: "Dog", details: null }));

    fireEvent.click(await screen.findByRole("button", { name: "Edit Sample cat" }));
    fireEvent.submit(screen.getByRole("form", { name: "Edit Sample cat" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("changed somewhere else");
    expect(update).toHaveBeenCalledWith("c1", { name: "Sample cat", kind: "Cat", details: null, baseRevision: 1 });
    fireEvent.click(button("Cancel"));

    fireEvent.click(button("Delete Sample cat"));
    expect(remove).not.toHaveBeenCalled();
    expect(button("Keep")).toHaveFocus();
    fireEvent.click(button("Delete"));
    await waitFor(() => expect(remove).toHaveBeenCalledWith("c1"));
    expect(saveProfile).not.toHaveBeenCalled();
  });
});
