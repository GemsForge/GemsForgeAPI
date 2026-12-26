import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { SizableText, Theme, type TamaguiElement } from "tamagui";
import { getPropertyIconByName } from "./propertyIcons";
import {
  inferWireframePropertyMetadata,
  isWireframePropertyTypeAvailable,
  WIREFRAME_PROPERTY_TYPES,
} from "./propertyMetadata";
import { PropertyIconPicker } from "./PropertyIconPicker";
import { GemButton, GemCaption } from "@gemsforge/ui-tamagui";
import { GemTextField } from "@gemsforge/ui-tamagui";
import { GSelectField } from "@gemsforge/ui-tamagui";
import type { GemDateFormat } from "@gemsforge/ui-tamagui";
import type { RecordStorageType } from "../../table-kit/recordContracts";

/** What the property editor saves. `name` and `icon` are left out when they didn't change. */
export type WireframePropertyEdit = {
  name?: string;
  icon?: string;
  type: string;
  typeChanged: boolean;
  selectOptions: string[];
};
export type SaveWireframeProperty = (propertyID: string, edit: WireframePropertyEdit) => Promise<void> | void;

export const WireframePropertyIconContext = createContext<SaveWireframeProperty | null>(null);
export const WireframePropertyTypeContext = createContext<Readonly<Record<string, string>>>({});
export const WireframePropertySelectOptionsContext = createContext<Readonly<Record<string, string[]>>>({});
export type WireframeDateConfiguration = { displayFormat: GemDateFormat; includeTime: boolean };
export const WireframeDateConfigurationContext = createContext<{
  configurations: Readonly<Record<string, WireframeDateConfiguration>>;
  onChange?: (propertyID: string, configuration: WireframeDateConfiguration) => void;
}>({ configurations: {} });

export function keepDialogTabFocus(event: ReactKeyboardEvent<HTMLElement>, dialog: HTMLElement) {
  if (event.key !== "Tab") return;
  const focusable = [
    ...dialog.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ].filter((element) => element.getAttribute("aria-hidden") !== "true");
  if (focusable.length === 0) {
    event.preventDefault();
    dialog.focus();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
    event.preventDefault();
    first.focus();
  }
}

export function WireframePropertyIconProvider({
  children,
  onSave,
  propertyTypes,
  propertySelectOptions,
  dateConfigurations = {},
  onDateConfigurationChange,
}: {
  children: ReactNode;
  onSave: SaveWireframeProperty;
  propertyTypes: Readonly<Record<string, string>>;
  propertySelectOptions: Readonly<Record<string, string[]>>;
  dateConfigurations?: Readonly<Record<string, WireframeDateConfiguration>>;
  onDateConfigurationChange?: (propertyID: string, configuration: WireframeDateConfiguration) => void;
}) {
  return (
    <WireframePropertyIconContext.Provider value={onSave}>
      <WireframePropertyTypeContext.Provider value={propertyTypes}>
        <WireframePropertySelectOptionsContext.Provider value={propertySelectOptions}>
          <WireframeDateConfigurationContext.Provider
            value={{ configurations: dateConfigurations, onChange: onDateConfigurationChange }}
          >
            {children}
          </WireframeDateConfigurationContext.Provider>
        </WireframePropertySelectOptionsContext.Provider>
      </WireframePropertyTypeContext.Provider>
    </WireframePropertyIconContext.Provider>
  );
}

export function WireframePropertyEditor({
  label,
  value,
  kind,
  numberFormat,
  propertyType,
  iconName,
  propertyID,
  storageType,
  selectOptions,
}: {
  label: string;
  value: string;
  kind?: string;
  numberFormat?: "decimal" | "currency" | "percent";
  propertyType?: string;
  iconName?: string;
  propertyID?: string;
  storageType?: RecordStorageType;
  /** The options its stored definition has; without one, those saved in the view. */
  selectOptions?: readonly string[];
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(label);
  const metadata = inferWireframePropertyMetadata({ label, kind, numberFormat, propertyType, iconName });
  const [type, setType] = useState(metadata.type);
  const [icon, setIcon] = useState(metadata.iconName);
  const savedSelectOptions = useContext(WireframePropertySelectOptionsContext);
  const savedOptionText = formatSelectOptions(
    selectOptions ?? (propertyID ? savedSelectOptions[propertyID] : undefined) ?? [],
  );
  const [optionText, setOptionText] = useState(savedOptionText);
  const saveProperty = useContext(WireframePropertyIconContext);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const triggerRef = useRef<TamaguiElement>(null);
  const dialogRef = useRef<HTMLElement>(null);

  useEffect(() => {
    setName(label);
    setType(metadata.type);
    setIcon(metadata.iconName);
    setOptionText(savedOptionText);
    setSaveError(undefined);
    // `open` is a dependency so a draft closed without saving isn't there next time.
  }, [label, metadata.type, metadata.iconName, savedOptionText, open]);
  const isIdentity = isIdentityProperty(label);
  const save = async () => {
    setSaving(true);
    setSaveError(undefined);
    try {
      if (propertyID)
        await saveProperty?.(propertyID, {
          ...(name.trim() === label ? {} : { name: name.trim() }),
          ...(icon === metadata.iconName ? {} : { icon }),
          type,
          typeChanged: type !== metadata.type,
          selectOptions: isSelectType(type) ? parseSelectOptions(optionText) : [],
        });
      setOpen(false);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "This property could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    const triggerElement = triggerRef.current;
    dialogRef.current?.querySelector<HTMLInputElement>("input")?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        setOpen(false);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      if (triggerElement?.isConnected) triggerElement.focus();
    };
  }, [open]);

  return (
    <>
      <GemButton
        ref={triggerRef}
        type="button"
        variant="quiet"
        tone="secondary"
        className="wireframe-property-details-trigger"
        aria-label={`Edit ${label} property`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        {(() => {
          const Icon = getPropertyIconByName(icon).icon;
          return <Icon size={13} strokeWidth={2} />;
        })()}
      </GemButton>
      <GemCaption className="wireframe-inspector-label" fontWeight="700">
        {label}
      </GemCaption>
      {open && typeof document !== "undefined"
        ? createPortal(
            <Theme name="light">
              <div
                className="wireframe-property-details-backdrop"
                role="presentation"
                onClick={(event) => {
                  if (event.target === event.currentTarget) setOpen(false);
                }}
              >
                <section
                  ref={dialogRef}
                  className="wireframe-property-details"
                  role="dialog"
                  aria-modal="true"
                  aria-label="Edit property"
                  tabIndex={-1}
                  onKeyDown={(event) => keepDialogTabFocus(event, event.currentTarget)}
                >
                  <GemButton
                    type="button"
                    variant="quiet"
                    tone="secondary"
                    aria-label="Close property editor"
                    onClick={() => setOpen(false)}
                  >
                    ×
                  </GemButton>
                  <SizableText
                    className="wireframe-property-dialog-title"
                    size="$3"
                    fontWeight="700"
                    role="heading"
                    aria-level={2}
                  >
                    Edit property
                  </SizableText>
                  <div className="wireframe-property-details-preview">
                    <strong>Current value</strong>
                    <p>{value || "No value recorded."}</p>
                  </div>
                  <GemTextField
                    label="Property name"
                    value={name}
                    readOnly={isIdentity}
                    maxLength={100}
                    onChange={(event) => setName(event.currentTarget.value)}
                  />
                  <GSelectField
                    label="Primitive type"
                    value={type}
                    options={[
                      ...new Set([
                        ...WIREFRAME_PROPERTY_TYPES.filter((item) =>
                          isWireframePropertyTypeAvailable(item, kind, metadata.type, storageType, isIdentity),
                        ),
                        type,
                      ]),
                    ].map((item) => ({
                      value: item,
                      label: item,
                    }))}
                    onChange={setType}
                    wireframe
                  />
                  {isSelectType(type) ? (
                    <>
                      <GemTextField
                        label={SELECT_OPTIONS_LABEL}
                        value={optionText}
                        onChange={(event) => setOptionText(event.currentTarget.value)}
                        error={
                          optionText.includes(";")
                            ? "Option names cannot contain semicolons because semicolons separate stored tags."
                            : undefined
                        }
                      />
                      {!optionText.includes(";") &&
                      !canSavePropertyType(type, kind, optionText, metadata.type) &&
                      !parseSelectOptions(optionText).length ? (
                        <GemCaption>Add at least one option before saving this type.</GemCaption>
                      ) : !optionText.includes(";") && type === "Select" && kind === "number" ? (
                        <GemCaption>Because this column stores numbers, each option must be numeric.</GemCaption>
                      ) : null}
                    </>
                  ) : null}
                  <fieldset className="wireframe-property-icon-fieldset">
                    <legend>Icon</legend>
                    <PropertyIconPicker value={icon} onChange={setIcon} />
                  </fieldset>
                  {saveError ? (
                    <p className="wireframe-value-save-error" role="alert">
                      {saveError}
                    </p>
                  ) : null}
                  <div className="wireframe-property-details-actions">
                    <GemButton
                      type="button"
                      variant="outlined"
                      aria-label="Save property settings"
                      disabled={saving || !canSavePropertyType(type, kind, optionText, metadata.type)}
                      onClick={() => void save()}
                    >
                      {saving ? "Saving…" : "Save"}
                    </GemButton>
                  </div>
                </section>
              </div>
            </Theme>,
            document.body,
          )
        : null}
    </>
  );
}

export function isSelectType(type: string): boolean {
  return ["Select", "Status", "Multi-select", "Tags"].includes(type);
}

export const SELECT_OPTIONS_LABEL = "Select options (comma-separated; semicolons are reserved)";

/** Options as one line of text. One that holds a comma, or starts with a quote, is quoted as in a CSV file. */
export function formatSelectOptions(options: readonly string[]): string {
  return options.map((option) => (/^"|,/.test(option) ? `"${option.replaceAll('"', '""')}"` : option)).join(", ");
}

/** Reads text written by `formatSelectOptions` or typed by hand. */
export function parseSelectOptions(value: string): string[] {
  const options = [...value.matchAll(/\s*(?:"((?:[^"]|"")*)"\s*(?=,|$)|([^,]*))(?:,|$)/g)].map(([, quoted, plain]) =>
    (quoted?.replaceAll('""', '"') ?? plain ?? "").trim(),
  );
  return [...new Set(options.filter(Boolean))];
}

/** The record's own ID, which can't be renamed. */
export function isIdentityProperty(label: string): boolean {
  return /^(id|item id|record id|primary key)$/i.test(label.trim());
}

/** Changing to a type with options needs at least one. A property that already has the type can stay without any. */
export function canSavePropertyType(
  type: string,
  kind: string | undefined,
  optionText: string,
  savedType?: string,
): boolean {
  if (!isSelectType(type)) return true;
  if (optionText.includes(";")) return false;
  const options = parseSelectOptions(optionText);
  if (options.length === 0) return type === savedType;
  return type !== "Select" || kind !== "number" || options.every((option) => Number.isFinite(Number(option)));
}
