import { useRef } from "react";
import { GemButton } from "@gemsforge/ui-tamagui";
import { hasNativeFilePicker, IMAGE_FILE_ACCEPT, pickNativeFile } from "@gemsforge/engine/bridge/filePicker";
import { useAttachmentWorkflow } from "../hooks/useAttachmentWorkflow";
import { FilePresentation } from "./FilePresentation";

interface FilesControlProps {
  fileIDs: readonly string[];
  ownerType: string;
  ownerID: string;
  label: string;
  onChange: (fileIDs: string[]) => Promise<void>;
}

/** Adds and removes the files of a property that holds several, such as one imported from Notion (#564). */
export function FilesControl({ fileIDs, ownerType, ownerID, label, onChange }: FilesControlProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const { busy, error, handleFile, choose, perform } = useAttachmentWorkflow({
    label,
    ownerType,
    ownerID,
    onAttach: async (metadata) => {
      if (metadata) await onChange([...fileIDs, metadata.id]);
    },
  });
  return (
    <div className="attachment-control" role="group" aria-label={label}>
      {fileIDs.map((id, index) => (
        <div key={id}>
          <FilePresentation fileMetadataID={id} label={`${label} ${index + 1}`} />
          <GemButton
            type="button"
            variant="quiet"
            tone="secondary"
            aria-label={`Remove file ${index + 1} from ${label}`}
            disabled={busy}
            onClick={() => void perform(() => onChange(fileIDs.filter((candidate) => candidate !== id)))}
          >
            Remove
          </GemButton>
        </div>
      ))}
      <input
        ref={inputRef}
        type="file"
        accept={IMAGE_FILE_ACCEPT}
        aria-label={`Choose an image to add to ${label}`}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void handleFile(file);
          event.target.value = "";
        }}
      />
      <GemButton
        type="button"
        variant="outlined"
        disabled={busy}
        onClick={() => {
          if (hasNativeFilePicker()) void choose(() => pickNativeFile("image"));
          else inputRef.current?.click();
        }}
      >
        {busy ? "Working…" : "Add image"}
      </GemButton>
      {error ? (
        <p className="attachment-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
