import type { ReactNode } from "react";
import type {
  Address,
  Education,
  Employment,
  ExpenseCategory,
  ExpenseSubcategory,
  ExpenseTransaction,
  GemHue,
  Merchant,
  ServiceAccount,
} from "@gemsforge/engine/types";
import type { RecordAdapter, RecordImage, RecordPropertyDefinition } from "@gemsforge/engine/table-kit";
import { formatRecordNumber } from "@gemsforge/engine/table-kit";
import { formatAddress } from "../addresses/formatAddress";
import { AccountNumberReveal } from "../service-accounts/AccountNumberReveal";

const display = (value: unknown) => ({ raw: value, display: value == null || value === "" ? "—" : String(value) });
const url = (value: string | null | undefined) => ({ ...display(value), href: value || undefined });
const email = (value: string | null | undefined) => ({
  ...display(value),
  href: value ? `mailto:${value}` : undefined,
});
const currency = (value: number | null | undefined) => ({
  raw: value,
  display: formatRecordNumber(value, "currency"),
});
const percent = (value: number | null | undefined) => ({ raw: value, display: formatRecordNumber(value, "percent") });
const hueOptions = [
  "Red",
  "Orange",
  "Yellow",
  "Green",
  "Blue",
  "Purple",
  "Pink",
  "Brown",
  "Gray",
  "Black",
  "White",
].map((value) => ({ value, label: value }));

/** Adapt Gem Hue records to the shared Table Kit record/property contract. */
export function createGemHueTableAdapter(
  getImage?: (record: GemHue) => RecordImage | undefined,
  onSave?: (record: GemHue, field: keyof GemHue, value: string | number | null) => Promise<void>,
): RecordAdapter<GemHue> {
  return {
    toTableRecord: (record) => ({
      id: record.id,
      source: record,
      title: record.colorName,
      subtitle: `${record.hexCode} · ${record.colorFamily || "Unclassified"}`,
      icon: "✦",
      image: getImage?.(record),
      titleEdit: onSave ? { onSave: (_record, value) => onSave(record, "colorName", value) } : undefined,
    }),
    getPropertyDefinitions: () =>
      [
        {
          id: "colorName",
          label: "Color name",
          kind: "text",
          primary: true,
          getValue: (record) => display(record.colorName),
          edit: onSave ? { onSave: (record, value) => onSave(record as GemHue, "colorName", value) } : undefined,
        },
        {
          id: "colorFamily",
          label: "Color family",
          kind: "select",
          getValue: (record) => display(record.colorFamily),
          edit: onSave
            ? {
                inputType: "select",
                options: hueOptions,
                onSave: (record, value) => onSave(record as GemHue, "colorFamily", value),
              }
            : undefined,
        },
        {
          id: "hexCode",
          label: "Hex code",
          kind: "text",
          getValue: (record) => display(record.hexCode),
          edit: onSave ? { onSave: (record, value) => onSave(record as GemHue, "hexCode", value) } : undefined,
        },
        {
          id: "mood",
          label: "Mood",
          kind: "select",
          getValue: (record) => display(record.mood),
          edit: onSave
            ? {
                inputType: "select",
                options: hueOptions,
                onSave: (record, value) => onSave(record as GemHue, "mood", value),
              }
            : undefined,
        },
        {
          id: "palette",
          label: "Palette",
          kind: "select",
          getValue: (record) => display(record.palette),
          edit: onSave
            ? {
                inputType: "select",
                options: hueOptions,
                onSave: (record, value) => onSave(record as GemHue, "palette", value),
              }
            : undefined,
        },
        {
          id: "description",
          label: "Description",
          kind: "text",
          getValue: (record) => display(record.description),
          edit: onSave
            ? { inputType: "longText", onSave: (record, value) => onSave(record as GemHue, "description", value) }
            : undefined,
        },
        { id: "createdDate", label: "Created date", kind: "date", getValue: (record) => display(record.createdDate) },
        { id: "notes", label: "Notes", kind: "text", getValue: (record) => display(record.notes) },
        { id: "id", label: "Item ID", kind: "text", getValue: (record) => display(record.id) },
      ] satisfies readonly RecordPropertyDefinition<GemHue>[],
  };
}

/** Shared adapter for address records; the detail surface remains feature-owned. */
export const addressTableAdapter: RecordAdapter<Address> = {
  toTableRecord: (record) => ({
    id: record.id,
    source: record,
    title: record.addressLine1 || record.city || record.addressType,
    subtitle: `${record.addressType} · ${record.id}`,
    icon: "⌂",
    status: { label: record.addressStatus },
  }),
  getPropertyDefinitions: () =>
    [
      { id: "city", label: "City", kind: "text", primary: true, getValue: (record) => display(record.city) },
      { id: "addressType", label: "Address type", kind: "select", getValue: (record) => display(record.addressType) },
      { id: "addressLine1", label: "Address line 1", kind: "text", getValue: (record) => display(record.addressLine1) },
      { id: "addressLine2", label: "Address line 2", kind: "text", getValue: (record) => display(record.addressLine2) },
      { id: "state", label: "State", kind: "text", getValue: (record) => display(record.state) },
      { id: "postalCode", label: "Postal code", kind: "text", getValue: (record) => display(record.postalCode) },
      { id: "country", label: "Country", kind: "text", getValue: (record) => display(record.country) },
      {
        id: "startDate",
        label: "Start date",
        storageType: "text",
        kind: "date",
        getValue: (record) => display(record.startDate),
      },
      {
        id: "endDate",
        label: "End date",
        storageType: "text",
        kind: "date",
        getValue: (record) => display(record.endDate),
      },
      { id: "addressStatus", label: "Status", kind: "status", getValue: (record) => display(record.addressStatus) },
      { id: "notes", label: "Notes", kind: "text", getValue: (record) => display(record.notes) },
      {
        id: "imageFileMetadataID",
        label: "Image file",
        kind: "text",
        getValue: (record) => display(record.imageFileMetadataID),
      },
      { id: "updatedAt", label: "Last updated", kind: "date", getValue: (record) => display(record.updatedAt) },
      { id: "id", label: "Item ID", kind: "text", getValue: (record) => display(record.id) },
    ] satisfies readonly RecordPropertyDefinition<Address>[],
};

/** Shared adapter for education records. */
export const educationTableAdapter: RecordAdapter<Education> = {
  toTableRecord: (record) => ({
    id: record.id,
    source: record,
    title: record.institutionName,
    subtitle: `${record.educationType} · ${record.id}`,
    icon: "✦",
    status: { label: record.status },
  }),
  getPropertyDefinitions: () =>
    [
      {
        id: "institution",
        label: "Institution",
        kind: "text",
        primary: true,
        sourceField: "institutionName",
        getValue: (record) => display(record.institutionName),
      },
      {
        id: "educationType",
        label: "Education type",
        kind: "select",
        getValue: (record) => display(record.educationType),
      },
      { id: "program", label: "Program", kind: "text", getValue: (record) => display(record.program) },
      { id: "fieldOfStudy", label: "Field of study", kind: "text", getValue: (record) => display(record.fieldOfStudy) },
      { id: "credential", label: "Credential", kind: "text", getValue: (record) => display(record.credential) },
      { id: "credentialID", label: "Credential ID", kind: "text", getValue: (record) => display(record.credentialID) },
      {
        id: "startDate",
        label: "Start date",
        storageType: "text",
        kind: "date",
        getValue: (record) => display(record.startDate),
      },
      {
        id: "endDate",
        label: "End date",
        storageType: "text",
        kind: "date",
        getValue: (record) => display(record.endDate),
      },
      { id: "awardedDate", label: "Awarded date", kind: "date", getValue: (record) => display(record.awardedDate) },
      {
        id: "locationAddressID",
        label: "Location address",
        kind: "relation",
        getValue: (record) => ({
          raw: record.locationAddressID ?? record.address?.id,
          display: formatAddress(record.address),
        }),
      },
      { id: "website", label: "Website", kind: "url", getValue: (record) => url(record.website) },
      { id: "notes", label: "Notes", kind: "text", getValue: (record) => display(record.notes) },
      {
        id: "documentFileMetadataID",
        label: "Document file",
        kind: "text",
        getValue: (record) => display(record.documentFileMetadataID),
      },
      { id: "updatedAt", label: "Last updated", kind: "date", getValue: (record) => display(record.updatedAt) },
      { id: "id", label: "Item ID", kind: "text", getValue: (record) => display(record.id) },
      { id: "status", label: "Status", kind: "status", getValue: (record) => display(record.status) },
    ] satisfies readonly RecordPropertyDefinition<Education>[],
};

/** Shared adapter for employment records. */
export const employmentTableAdapter: RecordAdapter<Employment> = {
  toTableRecord: (record) => ({
    id: record.id,
    source: record,
    title: record.employerName,
    subtitle: `${record.positionTitle} · ${record.id}`,
    icon: "✦",
    status: { label: record.employmentStatus },
  }),
  getPropertyDefinitions: () =>
    [
      {
        id: "employer",
        label: "Employer",
        kind: "text",
        primary: true,
        sourceField: "employerName",
        getValue: (record) => display(record.employerName),
      },
      {
        id: "employerType",
        label: "Employer type",
        kind: "select",
        getValue: (record) => display(record.employerType),
      },
      { id: "industry", label: "Industry", kind: "text", getValue: (record) => display(record.industry) },
      {
        id: "position",
        label: "Position",
        kind: "text",
        sourceField: "positionTitle",
        getValue: (record) => display(record.positionTitle),
      },
      {
        id: "employmentType",
        label: "Employment type",
        kind: "select",
        getValue: (record) => display(record.employmentType),
      },
      {
        id: "startDate",
        label: "Start date",
        storageType: "text",
        kind: "date",
        getValue: (record) => display(record.startDate),
      },
      {
        id: "endDate",
        label: "End date",
        storageType: "text",
        kind: "date",
        getValue: (record) => display(record.endDate),
      },
      {
        id: "workAddressID",
        label: "Work address",
        kind: "relation",
        getValue: (record) => ({
          raw: record.workAddressID ?? record.address?.id,
          display: formatAddress(record.address),
        }),
      },
      { id: "website", label: "Website", kind: "url", getValue: (record) => url(record.website) },
      { id: "employerContact", label: "Contact", kind: "text", getValue: (record) => display(record.employerContact) },
      {
        id: "employerContactNumber",
        label: "Contact number",
        kind: "text",
        getValue: (record) => display(record.employerContactNumber),
      },
      {
        id: "employerContactEmail",
        label: "Contact email",
        kind: "email",
        getValue: (record) => email(record.employerContactEmail),
      },
      { id: "notes", label: "Notes", kind: "text", getValue: (record) => display(record.notes) },
      { id: "updatedAt", label: "Last updated", kind: "date", getValue: (record) => display(record.updatedAt) },
      { id: "id", label: "Item ID", kind: "text", getValue: (record) => display(record.id) },
      {
        id: "status",
        label: "Status",
        kind: "status",
        sourceField: "employmentStatus",
        getValue: (record) => display(record.employmentStatus),
      },
    ] satisfies readonly RecordPropertyDefinition<Employment>[],
};

/** Shared adapter for expense transaction records, resolving stored category IDs to labels. */
export function createTransactionTableAdapter(
  categories: readonly ExpenseCategory[] = [],
  subcategories: readonly ExpenseSubcategory[] = [],
  merchants: readonly Merchant[] = [],
): RecordAdapter<ExpenseTransaction> {
  const categoryNames = new Map(categories.map(({ id, name }) => [id, name]));
  const subcategoryNames = new Map(subcategories.map(({ id, name }) => [id, name]));
  const merchantNames = new Map(merchants.map(({ id, name }) => [id, name]));
  return {
    toTableRecord: (record) => ({
      id: record.id,
      source: record,
      title: record.item,
      subtitle: `${record.transactionDate || "Undated"} · ${record.id}`,
      icon: "$",
      status: { label: formatAmount(record.total ?? record.paidPrice) },
    }),
    getPropertyDefinitions: () =>
      [
        { id: "item", label: "Item", kind: "text", primary: true, getValue: (record) => display(record.item) },
        { id: "receiptID", label: "Receipt ID", kind: "text", getValue: (record) => display(record.receiptID) },
        {
          id: "firstReceiptItem",
          label: "First receipt item",
          kind: "status",
          getValue: (record) => ({ raw: record.firstReceiptItem, display: record.firstReceiptItem ? "Yes" : "No" }),
        },
        {
          id: "category",
          label: "Category",
          kind: "select",
          sourceField: "categoryID",
          getValue: (record) => ({
            raw: record.categoryID,
            display: categoryNames.get(record.categoryID) ?? String(record.categoryID),
          }),
        },
        { id: "id", label: "Item ID", kind: "text", getValue: (record) => display(record.id) },
        {
          id: "date",
          label: "Date",
          kind: "date",
          sourceField: "transactionDate",
          getValue: (record) => display(record.transactionDate),
        },
        {
          id: "subcategory",
          label: "Subcategory",
          kind: "select",
          sourceField: "subcategoryID",
          getValue: (record) => ({
            raw: record.subcategoryID,
            display:
              record.subcategoryID == null
                ? "—"
                : (subcategoryNames.get(record.subcategoryID) ?? String(record.subcategoryID)),
          }),
        },
        {
          id: "merchantCode",
          label: "Merchant",
          kind: "select",
          sourceField: "merchantCode",
          getValue: (record) => ({
            raw: record.merchantCode,
            display:
              record.merchantCode == null ? "—" : (merchantNames.get(record.merchantCode) ?? record.merchantCode),
          }),
        },
        { id: "quantity", label: "Quantity", kind: "number", getValue: (record) => display(record.quantity) },
        {
          id: "regularPrice",
          label: "Regular price",
          kind: "number",
          numberFormat: "currency",
          getValue: (record) => currency(record.regularPrice),
        },
        {
          id: "paidPrice",
          label: "Paid price",
          kind: "number",
          numberFormat: "currency",
          getValue: (record) => currency(record.paidPrice),
        },
        {
          id: "total",
          label: "Total",
          kind: "number",
          numberFormat: "currency",
          getValue: (record) => currency(record.total),
        },
        {
          id: "discount",
          label: "Discount",
          kind: "number",
          numberFormat: "currency",
          getValue: (record) => currency(record.discount),
        },
        { id: "notes", label: "Notes", kind: "text", getValue: (record) => display(record.notes) },
        { id: "image", label: "Image", kind: "image", getValue: (record) => display(record.image) },
        { id: "updatedAt", label: "Last updated", kind: "date", getValue: (record) => display(record.updatedAt) },
      ] satisfies readonly RecordPropertyDefinition<ExpenseTransaction>[],
  };
}

/** Default adapter retained for MVP consumers that do not provide lookups. */
export const transactionTableAdapter = createTransactionTableAdapter();

/** Create the service adapter with logos supplied by each record's FileMetadata reference. */
export function createServiceAccountTableAdapter(
  renderLogo: (record: ServiceAccount) => ReactNode,
  getLogoImage?: (record: ServiceAccount) => RecordImage | undefined,
): RecordAdapter<ServiceAccount> {
  return {
    toTableRecord: (record) => ({
      id: String(record.id),
      source: record,
      title: record.service,
      subtitle: `${record.type || "Service"} · ${record.id}`,
      icon: "◎",
      image: getLogoImage?.(record),
      status: record.status ? { label: record.status } : undefined,
    }),
    getPropertyDefinitions: () =>
      [
        { id: "logo", label: "Logo", kind: "image", getValue: (record) => ({ display: renderLogo(record) }) },
        { id: "service", label: "Service", kind: "text", primary: true, getValue: (record) => display(record.service) },
        { id: "status", label: "Status", kind: "status", getValue: (record) => display(record.status) },
        { id: "type", label: "Category", kind: "select", getValue: (record) => display(record.type || "Service") },
        { id: "id", label: "Item ID", kind: "number", getValue: (record) => display(record.id) },
        {
          id: "group",
          label: "Group",
          kind: "text",
          sourceField: "expenseGroup",
          getValue: (record) => display(record.expenseGroup),
        },
        {
          id: "monthlyAmount",
          label: "Monthly amount",
          kind: "number",
          numberFormat: "currency",
          getValue: (record) => currency(record.monthlyAmount),
        },
        {
          id: "interestRate",
          label: "Interest rate",
          kind: "number",
          numberFormat: "percent",
          getValue: (record) => percent(record.interestRate),
        },
        { id: "apr", label: "APR", kind: "number", numberFormat: "percent", getValue: (record) => percent(record.apr) },
        { id: "due", label: "Due", kind: "text", getValue: (record) => display(record.due) },
        { id: "occurrence", label: "Occurrence", kind: "text", getValue: (record) => display(record.occurrence) },
        { id: "since", label: "Since", kind: "date", getValue: (record) => display(record.since) },
        { id: "website", label: "Website", kind: "url", getValue: (record) => url(record.website) },
        { id: "notes", label: "Notes", kind: "text", getValue: (record) => display(record.notes) },
        { id: "notionPage", label: "Notion page", kind: "text", getValue: (record) => display(record.notionPage) },
        {
          id: "paymentMethod",
          label: "Payment method",
          kind: "text",
          getValue: (record) => display(record.paymentMethod),
        },
        {
          id: "accountNumber",
          label: "Account number",
          kind: "text",
          // The API sends the number masked (#676); the raw and shown values stay masked, so sorting, copying and
          // editing never see the full number. Reveal sits beside it and shows the full number on request (#686).
          getValue: (record) => ({
            ...display(record.accountNumber),
            action: record.accountNumber ? (
              <AccountNumberReveal
                key={record.id}
                serviceID={record.id}
                service={record.service}
                masked={record.accountNumber}
              />
            ) : undefined,
          }),
        },
        {
          id: "emailUpdated",
          label: "Email updated",
          kind: "status",
          getValue: (record) => display(record.emailUpdated),
        },
        {
          id: "associatedAddress",
          label: "Associated address",
          kind: "text",
          getValue: (record) => display(record.associatedAddress),
        },
        { id: "serviceKey", label: "Service key", kind: "text", getValue: (record) => display(record.serviceKey) },
        {
          id: "logoFileMetadataID",
          label: "Logo file",
          kind: "text",
          getValue: (record) => display(record.logoFileMetadataID),
        },
        { id: "updatedAt", label: "Last updated", kind: "date", getValue: (record) => display(record.updatedAt) },
      ] satisfies readonly RecordPropertyDefinition<ServiceAccount>[],
  };
}

function formatAmount(value: number | null) {
  return value === null ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
}
