import { useState, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { GSelectField, GemButton, GemCaption, GemTextField } from "@gemsforge/ui-tamagui";
import { SizableText, Theme } from "tamagui";
import { PropertyIcon, PropertyIconPicker } from "@gemsforge/engine/features/workspace/PropertyIconPicker";
import {
  canSavePropertyType,
  formatSelectOptions,
  isIdentityProperty,
  isSelectType,
  keepDialogTabFocus,
  parseSelectOptions,
  SELECT_OPTIONS_LABEL,
} from "@gemsforge/engine/features/workspace/WireframePropertyEditor";
import type { RecordStorageType } from "@gemsforge/engine/table-kit/recordContracts";
import {
  isWireframePropertyTypeAvailable,
  WIREFRAME_PROPERTY_TYPES,
} from "@gemsforge/engine/features/workspace/propertyMetadata";

export type WireframePropertyDetails = {
  id: string;
  label: string;
  value: string;
  type: string;
  /** The type saved before this edit. */
  savedType?: string;
  kind?: string;
  storageType?: RecordStorageType;
  selectOptions?: string[];
  icon: string;
  statusText: string;
  colorToken: string;
};

export function WireframePropertySettingsDialog({
  property,
  dialogRef,
  onChange,
  onClose,
  onSave,
  saveError,
  children,
}: {
  property: WireframePropertyDetails;
  dialogRef?: Ref<HTMLElement>;
  onChange: (property: WireframePropertyDetails) => void;
  onClose: () => void;
  onSave: () => void;
  saveError?: string;
  children?: ReactNode;
}) {
  const savedOptionText = formatSelectOptions(property.selectOptions ?? []);
  const [typedOptionText, setTypedOptionText] = useState(savedOptionText);
  // Keep what was typed, such as a trailing comma, for as long as it means the same options.
  const optionText =
    formatSelectOptions(parseSelectOptions(typedOptionText)) === savedOptionText ? typedOptionText : savedOptionText;
  return createPortal(
    <Theme name="light">
      <div
        className="wireframe-property-details-backdrop"
        role="presentation"
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <section
          ref={dialogRef}
          className="wireframe-property-details"
          role="dialog"
          aria-modal="true"
          aria-labelledby="wireframe-property-details-title"
          tabIndex={-1}
          onKeyDown={(event) => keepDialogTabFocus(event, event.currentTarget)}
        >
          <GemButton
            type="button"
            variant="quiet"
            tone="secondary"
            aria-label="Close property details"
            onClick={onClose}
          >
            ×
          </GemButton>
          <div className="wireframe-property-details-heading">
            <span className="wireframe-property-details-icon" aria-hidden="true">
              <PropertyIcon name={property.icon} />
            </span>
            <div>
              <SizableText
                id="wireframe-property-details-title"
                className="wireframe-property-dialog-title"
                size="$3"
                fontWeight="700"
                role="heading"
                aria-level={2}
              >
                Property settings
              </SizableText>
              <p>{property.label}</p>
            </div>
          </div>
          <div className="wireframe-property-details-preview">
            <strong>Current value</strong>
            <p>{property.value || "No value recorded."}</p>
          </div>
          <GemTextField
            id="wireframe-property-name"
            label="Property name"
            value={property.label}
            readOnly={isIdentityProperty(property.label)}
            onChange={(event) => onChange({ ...property, label: event.currentTarget.value })}
          />
          <GSelectField
            id="wireframe-property-type"
            label="Primitive type"
            value={property.type}
            options={[
              ...new Set([
                ...WIREFRAME_PROPERTY_TYPES.filter((type) =>
                  isWireframePropertyTypeAvailable(
                    type,
                    property.kind,
                    property.savedType ?? property.type,
                    property.storageType,
                    isIdentityProperty(property.label),
                  ),
                ),
                property.type,
              ]),
            ].map((type) => ({ value: type, label: type }))}
            onChange={(type) => onChange({ ...property, type })}
            wireframe
          />
          {isSelectType(property.type) ? (
            <>
              <GemTextField
                label={SELECT_OPTIONS_LABEL}
                value={optionText}
                onChange={(event) => {
                  setTypedOptionText(event.currentTarget.value);
                  onChange({ ...property, selectOptions: parseSelectOptions(event.currentTarget.value) });
                }}
              />
              {!property.selectOptions?.length && property.type === property.savedType ? null : !property.selectOptions
                  ?.length ? (
                <GemCaption>Add at least one option before saving this type.</GemCaption>
              ) : (property.selectOptions ?? []).some((option) => option.includes(";")) ? (
                <GemCaption>Option names cannot contain semicolons because semicolons separate stored tags.</GemCaption>
              ) : property.type === "Select" && property.kind === "number" ? (
                <GemCaption>Because this column stores numbers, each option must be numeric.</GemCaption>
              ) : null}
            </>
          ) : null}
          <fieldset className="wireframe-property-icon-fieldset">
            <legend>Icon</legend>
            <PropertyIconPicker value={property.icon} onChange={(icon) => onChange({ ...property, icon })} />
          </fieldset>
          <GemTextField
            id="wireframe-property-status-text"
            label="Status text"
            value={property.statusText}
            onChange={(event) => onChange({ ...property, statusText: event.currentTarget.value })}
          />
          <GSelectField
            id="wireframe-property-color"
            label="Pill color"
            value={property.colorToken}
            options={["mint", "gold", "blue", "green", "purple", "orange", "red", "gray"].map((color) => ({
              value: color,
              label: color[0].toUpperCase() + color.slice(1),
            }))}
            onChange={(colorToken) => onChange({ ...property, colorToken })}
            wireframe
          />
          {children}
          {children ? (
            <p className="wireframe-property-details-save-note">
              Save relation and lookup definitions with the button in that section. This button saves the name, display
              type, options, and icon.
            </p>
          ) : null}
          {saveError ? (
            <p className="wireframe-value-save-error" role="alert">
              {saveError}
            </p>
          ) : null}
          <div className="wireframe-property-details-actions">
            <GemButton type="button" variant="outlined" tone="secondary" onClick={onClose}>
              Cancel
            </GemButton>
            <GemButton
              type="button"
              aria-label="Save property settings"
              disabled={!canSavePropertyType(property.type, property.kind, optionText, property.savedType)}
              onClick={onSave}
            >
              Save
            </GemButton>
          </div>
        </section>
      </div>
    </Theme>,
    document.body,
  );
}
