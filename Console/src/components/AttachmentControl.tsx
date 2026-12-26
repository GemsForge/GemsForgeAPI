import { useRef } from "react";
import { useAttachmentWorkflow } from "../hooks/useAttachmentWorkflow";
import type { FileMetadata } from "@gemsforge/engine/types";
import { FilePresentation } from "./FilePresentation";
import { hasNativeFilePicker, IMAGE_FILE_ACCEPT, pickNativeFile } from "@gemsforge/engine/bridge/filePicker";

interface AttachmentControlProps {
  fileMetadataID: string | null | undefined;
  ownerType: string;
  ownerID: string;
  label: string;
  onAttach: (metadata: FileMetadata | null) => Promise<void>;
  /** Future native picker adapter returns a File or null when cancelled. */
  selectImage?: () => Promise<File | null>;
  className?: string;
}

/** Reusable browser control for upload, replacement, preview, and removal. */
export function AttachmentControl({
  fileMetadataID,
  ownerType,
  ownerID,
  label,
  onAttach,
  selectImage,
  className,
}: AttachmentControlProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const {
    busy,
    error,
    handleFile,
    choose: select,
    remove,
  } = useAttachmentWorkflow({ label, ownerType, ownerID, onAttach });
  async function choose() {
    if (selectImage) await select(selectImage);
    else if (hasNativeFilePicker()) await select(() => pickNativeFile("image"));
    else inputRef.current?.click();
  }

  return (
    <div className={className ? `attachment-control ${className}` : "attachment-control"}>
      <div className="attachment-heading">
        <div>
          <p className="eyebrow">Attachment</p>
          <strong>{label}</strong>
        </div>
        {fileMetadataID && (
          <button className="text-button" onClick={() => void remove()} disabled={busy}>
            Remove
          </button>
        )}
      </div>
      <FilePresentation fileMetadataID={fileMetadataID} label={label} />
      <input
        ref={inputRef}
        type="file"
        accept={IMAGE_FILE_ACCEPT}
        aria-label={`Choose ${label.toLowerCase()}`}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void handleFile(file);
          event.target.value = "";
        }}
      />
      <button className="secondary-button" onClick={() => void choose()} disabled={busy}>
        {busy ? "Working…" : fileMetadataID ? "Replace image" : "Choose image"}
      </button>
      {error && (
        <p className="attachment-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
