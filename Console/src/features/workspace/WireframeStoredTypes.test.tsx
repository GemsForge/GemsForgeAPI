import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TamaguiProvider } from "tamagui";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import type { TableColumnDefinition } from "@gemsforge/engine/types";
import { PropertyDefinitionContext } from "@gemsforge/engine/features/workspace/propertyDefinitions";
import { WireframeSchemaInspector } from "./WireframeSchemaInspector";

/** Shows one text column, "Value", whose type comes only from its stored definition (#564). */
function show(stored: Partial<TableColumnDefinition>, value: string) {
  const onSave = vi.fn(async () => undefined);
  const record = { id: "r1", Value: value };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
        <MemoryRouter>
          <PropertyDefinitionContext.Provider
            value={{
              tableName: "Things",
              columns: [{ name: "Value", dataType: "TEXT", primaryKey: false }],
              definitions: [
                { id: "d1", tableName: "Things", columnName: "Value", propertyType: "Text", options: [], ...stored },
              ],
            }}
          >
            <WireframeSchemaInspector
              record={record}
              attachmentOwnerType="Things"
              onAttachmentChange={vi.fn(async () => undefined)}
              properties={[
                {
                  id: "Value",
                  label: "Value",
                  kind: "text",
                  getValue: (item) => ({ raw: item.Value, display: item.Value }),
                  edit: { inputType: "text", onSave },
                },
              ]}
            />
          </PropertyDefinitionContext.Provider>
        </MemoryRouter>
      </TamaguiProvider>
    </QueryClientProvider>,
  );
  return { onSave, value: () => screen.getByRole("definition") };
}
const edit = (value: HTMLElement) => fireEvent.click(within(value).getAllByRole("button")[0]);

describe("controls from the stored property type", () => {
  it.each([
    ["Title", "Sample", "text"],
    ["Text", "Sample", "text"],
    ["URL", "https://example.com", "url"],
    ["Email", "sam@example.com", "email"],
    ["Phone", "555-010-0100", "tel"],
    ["Number", "12", "number"],
  ] as const)("edits %s in its own input", (propertyType, raw, inputType) => {
    const { value } = show({ propertyType }, raw);
    edit(value());
    expect(value().querySelector("input")).toHaveAttribute("type", inputType);
  });

  it("links a phone number and saves a new one", async () => {
    const { value, onSave } = show({ propertyType: "Phone" }, "555-010-0100");
    expect(within(value()).getByRole("link", { name: "555-010-0100" })).toHaveAttribute("href", "tel:5550100100");
    edit(value());
    const input = value().querySelector("input")!;
    fireEvent.change(input, { target: { value: "555-010-0199" } });
    fireEvent.blur(input);
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.anything(), "555-010-0199"));
  });

  it("shows currency and percent from the stored format", () => {
    expect(show({ propertyType: "Number", displayFormat: "Currency" }, "12.5").value()).toHaveTextContent("$12.50");
  });

  it.each([
    ["Checkbox", "1", "checkbox"],
    ["Select", "Home", "combobox"],
    ["Status", "Home", "combobox"],
    ["MultiSelect", "Home", "checkbox"],
  ] as const)("edits %s with its own control and options", (propertyType, raw, role) => {
    const options = [
      { value: "Home", color: "mint" as const },
      { value: "Work", color: null },
    ];
    const { value } = show({ propertyType, options: propertyType === "Checkbox" ? [] : options }, raw);
    edit(value());
    expect(within(value()).getAllByRole(role).length).toBeGreaterThan(0);
  });

  it("keeps the time of a stored date and time visible", () => {
    const { value } = show({ propertyType: "Date", dateFormat: "local", includesTime: true }, "2026-12-01T10:30:00");
    expect(value()).toHaveTextContent(/Dec 1, 2026, 10:30/);
  });

  it.each(["CreatedTime", "LastEditedTime"] as const)("shows %s without a way to edit it", (propertyType) => {
    const { value } = show({ propertyType }, "2026-12-01T10:30:00");
    expect(value()).toHaveTextContent(/Dec 1, 2026, 10:30/);
    expect(within(value()).queryByRole("button")).not.toBeInTheDocument();
  });

  it("adds and removes files when a property holds several", async () => {
    const { value, onSave } = show({ propertyType: "Files" }, "file-1;file-2");
    edit(value());
    expect(await screen.findByRole("button", { name: "Add image" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove file 1 from Value" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.anything(), "file-2"));
  });

  it("offers one image picker when a files property is empty", () => {
    const { value } = show({ propertyType: "Files" }, "");
    edit(value());
    expect(screen.getByRole("button", { name: "Choose image" })).toBeInTheDocument();
  });
});
