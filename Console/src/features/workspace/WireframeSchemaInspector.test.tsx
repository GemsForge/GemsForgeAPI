import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TamaguiProvider } from "tamagui";
import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import type { RecordPropertyDefinition } from "@gemsforge/engine/table-kit";
import { WireframeSchemaInspector } from "./WireframeSchemaInspector";
import {
  WireframeDateConfigurationContext,
  WireframePropertySelectOptionsContext,
  WireframePropertyTypeContext,
  type WireframeDateConfiguration,
} from "@gemsforge/engine/features/workspace/WireframePropertyEditor";

type Record = { id: string; monthlyAmount: number };

describe("WireframeSchemaInspector property metadata", () => {
  it("renders a property's action beside its value, outside the edit trigger (#686)", () => {
    const record = { id: "SVC-1", accountNumber: "••••4321" };
    const onAction = vi.fn();
    const properties: RecordPropertyDefinition<typeof record>[] = [
      {
        id: "accountNumber",
        label: "Account number",
        kind: "text",
        getValue: (item) => ({
          raw: item.accountNumber,
          display: item.accountNumber,
          action: (
            <button type="button" onClick={onAction}>
              Reveal
            </button>
          ),
        }),
        edit: { inputType: "text", onSave: vi.fn(async () => undefined) },
      },
    ];

    render(
      <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
        <MemoryRouter>
          <WireframeSchemaInspector record={record} properties={properties} />
        </MemoryRouter>
      </TamaguiProvider>,
    );

    const reveal = screen.getByRole("button", { name: "Reveal" });
    expect(reveal.parentElement?.closest("button")).toBeNull();
    fireEvent.click(reveal);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("passes the inferred type and icon into the property editor", () => {
    const record: Record = { id: "EXP-1", monthlyAmount: 125 };
    const properties: RecordPropertyDefinition<Record>[] = [
      {
        id: "monthlyAmount",
        label: "Monthly amount",
        kind: "number",
        getValue: (item) => ({ raw: item.monthlyAmount, display: "$125.00" }),
      },
    ];

    render(
      <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
        <WireframeSchemaInspector record={record} properties={properties} />
      </TamaguiProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit Monthly amount property" }));

    expect(screen.getByRole("combobox", { name: "Primitive type" })).toHaveTextContent("Currency");
    expect(screen.getByRole("radio", { name: "Currency" })).toHaveAttribute("aria-checked", "true");
  });

  it("uses the selected G field type for editing and persists the changed number", async () => {
    const record = { id: "GOAL-1", amount: "125" };
    const onSave = vi.fn(async (_item: unknown, _value: string | number | null) => undefined);
    const properties: RecordPropertyDefinition<typeof record>[] = [
      {
        id: "amount",
        label: "Amount",
        kind: "text",
        getValue: (item) => ({ raw: item.amount, display: item.amount }),
        edit: { inputType: "text", onSave },
      },
    ];

    render(
      <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
        <MemoryRouter>
          <WireframePropertyTypeContext.Provider value={{ amount: "Number" }}>
            <WireframePropertySelectOptionsContext.Provider value={{}}>
              <WireframeSchemaInspector record={record} properties={properties} />
            </WireframePropertySelectOptionsContext.Provider>
          </WireframePropertyTypeContext.Provider>
        </MemoryRouter>
      </TamaguiProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "125" }));
    const numberField = screen.getByRole("spinbutton", { name: "Amount" });
    fireEvent.change(numberField, { target: { value: "250" } });
    fireEvent.blur(numberField);

    await waitFor(() => expect(onSave).toHaveBeenCalledWith(record, 250));
  });

  it("edits Boolean schema fields with the checkbox G field", async () => {
    const record = { id: "GOAL-1", isComplete: "0" };
    const onSave = vi.fn(async (_item: unknown, _value: string | number | null) => undefined);
    const properties: RecordPropertyDefinition<typeof record>[] = [
      {
        id: "isComplete",
        label: "Is complete",
        kind: "checkbox",
        getValue: (item) => ({ raw: item.isComplete, display: item.isComplete }),
        edit: { inputType: "text", onSave },
      },
    ];

    render(
      <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
        <MemoryRouter>
          <WireframeSchemaInspector record={record} properties={properties} />
        </MemoryRouter>
      </TamaguiProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "No" }));
    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(record, "true"));
  });

  it("shows the selected date format in readonly mode and keeps it after editing", async () => {
    const record = { id: "REC-1", startDate: "2026-01-15" };
    const onSave = vi.fn(async () => undefined);
    const properties: RecordPropertyDefinition<typeof record>[] = [
      {
        id: "startDate",
        label: "Start date",
        kind: "date",
        getValue: (item) => ({ raw: item.startDate, display: item.startDate }),
        edit: { inputType: "date", onSave },
      },
    ];
    function DateInspectorHarness() {
      const [dateConfiguration, setDateConfiguration] = useState<WireframeDateConfiguration>({
        displayFormat: "local",
        includeTime: false,
      });
      return (
        <WireframeDateConfigurationContext.Provider
          value={{
            configurations: { startDate: dateConfiguration },
            onChange: (_propertyID, next) => setDateConfiguration(next),
          }}
        >
          <WireframeSchemaInspector record={record} properties={properties} />
        </WireframeDateConfigurationContext.Provider>
      );
    }

    render(
      <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
        <MemoryRouter>
          <DateInspectorHarness />
        </MemoryRouter>
      </TamaguiProvider>,
    );

    expect(screen.getByText("Jan 15, 2026")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Jan 15, 2026/ }));
    fireEvent.click(screen.getByRole("button", { name: "Start date" }));
    fireEvent.click(screen.getByRole("button", { name: /Full date/ }));
    fireEvent.click(screen.getByRole("button", { name: /Year\/Month\/Day/ }));
    fireEvent.click(document.body);

    await waitFor(() => expect(screen.getByText("2026-01-15")).toBeInTheDocument());
    expect(onSave).not.toHaveBeenCalled();
  });

  it("uses a saved Select type to render a select editor for an existing number property", () => {
    const record: Record = { id: "EXP-1", monthlyAmount: 125 };
    const properties: RecordPropertyDefinition<Record>[] = [
      {
        id: "monthlyAmount",
        label: "Monthly amount",
        kind: "number",
        getValue: (item) => ({ raw: item.monthlyAmount, display: "$125.00" }),
        edit: {
          inputType: "number",
          onSave: async () => undefined,
        },
      },
    ];

    render(
      <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
        <MemoryRouter>
          <WireframePropertyTypeContext.Provider value={{ monthlyAmount: "Select" }}>
            <WireframePropertySelectOptionsContext.Provider value={{ monthlyAmount: ["125", "250"] }}>
              <WireframeSchemaInspector record={record} properties={properties} />
            </WireframePropertySelectOptionsContext.Provider>
          </WireframePropertyTypeContext.Provider>
        </MemoryRouter>
      </TamaguiProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "$125.00" }));
    const select = screen.getByRole("combobox", { name: "Monthly amount" });
    expect(select).toBeInTheDocument();
    fireEvent.click(select);
    expect(screen.getByRole("option", { name: "250" })).toBeInTheDocument();
  });

  it("edits Multi-select values and persists them as semicolon-delimited SQLite text", async () => {
    const record = { id: "REC-1", tags: "low;high" };
    const onSave = vi.fn(async (_value: string) => undefined);
    const properties: RecordPropertyDefinition<typeof record>[] = [
      {
        id: "tags",
        label: "Tags",
        kind: "text",
        getValue: (item) => ({ raw: item.tags, display: item.tags }),
        edit: { inputType: "text", onSave: (_item, value) => onSave(String(value)) },
      },
    ];

    render(
      <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
        <MemoryRouter>
          <WireframePropertyTypeContext.Provider value={{ tags: "Multi-select" }}>
            <WireframePropertySelectOptionsContext.Provider value={{ tags: ["low", "medium", "high"] }}>
              <WireframeSchemaInspector record={record} properties={properties} />
            </WireframePropertySelectOptionsContext.Provider>
          </WireframePropertyTypeContext.Provider>
        </MemoryRouter>
      </TamaguiProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Tags: low;high" }));
    expect(screen.getByRole("checkbox", { name: "low" })).toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: "medium" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledWith("low;high;medium"));
  });

  it("shows an inline validation message and disables save when an option contains a semicolon", async () => {
    const record = { id: "REC-2", tags: "low;high" };
    const properties: RecordPropertyDefinition<typeof record>[] = [
      { id: "tags", label: "Tags", kind: "text", getValue: (item) => ({ raw: item.tags, display: item.tags }) },
    ];
    render(
      <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
        <MemoryRouter>
          <WireframeSchemaInspector record={record} properties={properties} />
        </MemoryRouter>
      </TamaguiProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit Tags property" }));
    const options = screen.getByRole("textbox", { name: /Select options/ });
    fireEvent.change(options, { target: { value: "Home;Homework" } });

    expect(options).toHaveAttribute("aria-invalid", "true");
    expect(options).toHaveAttribute("aria-describedby");
    expect(document.getElementById(options.getAttribute("aria-describedby")!)).toHaveTextContent(
      "Option names cannot contain semicolons",
    );
    expect(screen.getByRole("button", { name: "Save property settings" })).toBeDisabled();
  });

  it("uses the shared image attachment control for Image properties", () => {
    const record = { id: "GOAL-1", photo: "" };
    const properties: RecordPropertyDefinition<typeof record>[] = [
      {
        id: "photo",
        label: "Photo",
        kind: "text",
        getValue: (item) => ({ raw: item.photo, display: item.photo || "—" }),
        edit: { inputType: "text", onSave: async () => undefined },
      },
    ];

    render(
      <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter>
            <WireframePropertyTypeContext.Provider value={{ photo: "Image" }}>
              <WireframeSchemaInspector
                record={record}
                properties={properties}
                attachmentOwnerType="Goals"
                onAttachmentChange={async () => undefined}
              />
            </WireframePropertyTypeContext.Provider>
          </MemoryRouter>
        </QueryClientProvider>
      </TamaguiProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "—" }));
    expect(screen.getByRole("button", { name: "Choose image" })).toBeInTheDocument();
  });

  it("keeps Media properties out of the generic text editor", () => {
    const record = { id: "GOAL-1", media: "media-reference" };
    const properties: RecordPropertyDefinition<typeof record>[] = [
      {
        id: "media",
        label: "Media",
        kind: "text",
        getValue: (item) => ({ raw: item.media, display: item.media }),
        edit: { inputType: "text", onSave: async () => undefined },
      },
    ];

    render(
      <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
        <MemoryRouter>
          <WireframePropertyTypeContext.Provider value={{ media: "Media" }}>
            <WireframeSchemaInspector record={record} properties={properties} />
          </WireframePropertyTypeContext.Provider>
        </MemoryRouter>
      </TamaguiProvider>,
    );

    fireEvent.doubleClick(screen.getByText("media-reference"));
    expect(screen.queryByRole("textbox", { name: "Media" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose image" })).not.toBeInTheDocument();
  });
});
