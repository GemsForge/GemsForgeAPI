import type { TableActionsProps } from "@gemsforge/engine/table-kit";
import type { ReactNode } from "react";
import { createRecordImportActions } from "../../components/createRecordImportActions";
import { ServiceAccountCreateForm } from "../create/RecordCreateForms";
import { useCreateServiceAccountMutation } from "@gemsforge/engine/data/recordQueries";
import { serviceAccountImportColumns, toServiceAccountCreatePayload } from "./serviceAccountImportAdapter";
import type { RecordImportConfig } from "../../components/RecordImport";

const serviceAccountImportConfig: RecordImportConfig = {
  label: "services",
  expectedColumns: serviceAccountImportColumns,
};

interface ServiceAccountRecordActionsResult {
  publish: (rows: Record<string, unknown>[]) => Promise<void>;
  importConfig: RecordImportConfig;
  actions: TableActionsProps;
  createForm: (onCancel: () => void) => ReactNode;
}

/** Compose Service Account create/import behavior for the shared Table Kit. */
export function useServiceAccountRecordActions({
  onCreated,
}: {
  onCreated: (id: number) => void;
}): ServiceAccountRecordActionsResult {
  const create = useCreateServiceAccountMutation();
  const publish = async (rows: Record<string, unknown>[]) => {
    for (const row of rows) await create.mutateAsync(toServiceAccountCreatePayload(row));
  };
  const createForm = (onCancel: () => void) => (
    <ServiceAccountCreateForm
      onCancel={onCancel}
      onCreate={async (payload) => {
        const created = await create.mutateAsync(payload);
        onCreated(created.id);
        onCancel();
      }}
    />
  );

  return {
    publish,
    importConfig: serviceAccountImportConfig,
    createForm,
    actions: {
      newRecordUtility: {
        options: [
          {
            id: "new-service",
            label: "Input Form",
            description: "Open the service account form.",
            render: ({ close }) => createForm(close),
          },
          ...createRecordImportActions({
            idPrefix: "service",
            ...serviceAccountImportConfig,
            onPublish: publish,
          }),
        ],
      },
    },
  };
}
