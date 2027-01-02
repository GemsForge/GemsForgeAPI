import { useEffect, useState } from "react";
import { FileText, Image, X } from "lucide-react";
import { api } from "@gemsforge/engine/api";
import type { ChatFile } from "@gemsforge/engine/types";
import { fileSize } from "./chatFiles";

const isPicture = ({ type }: { type: string }) => type.startsWith("image/");

const contents = (file: ChatFile | File, signal: AbortSignal) =>
  file instanceof File ? Promise.resolve(file) : api.getFileContent(file.fileID, signal);

/** An address for a picture that is only chosen, or saved in Gem Life. Undefined until it is there. */
function usePicture(file: ChatFile | File) {
  const [url, setURL] = useState<string>();
  const source = file instanceof File ? file : file.fileID;
  useEffect(() => {
    if (!isPicture(file)) return;
    const controller = new AbortController();
    let made: string | undefined;
    contents(file, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        made = URL.createObjectURL(blob);
        setURL(made);
      })
      // Its name stays on screen.
      .catch(() => undefined);
    return () => {
      controller.abort();
      if (made) URL.revokeObjectURL(made);
      setURL(undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a saved file is a new object after each refetch
  }, [source]);
  return url;
}

function FileIcon({ file }: { file: ChatFile | File }) {
  return isPicture(file) ? <Image size={16} aria-hidden /> : <FileText size={16} aria-hidden />;
}

function AttachedFile({ file, onRemove }: { file: File; onRemove: () => void }) {
  const url = usePicture(file);
  return (
    <li className="chat-file">
      {url ? <img src={url} alt="" /> : <FileIcon file={file} />}
      <span>
        <strong>{file.name}</strong>
        <small>{fileSize(file.size)}</small>
      </span>
      <button type="button" aria-label={`Remove ${file.name}`} onClick={onRemove}>
        <X size={16} aria-hidden />
      </button>
    </li>
  );
}

/** The files that go with the next message. */
export function AttachedFiles({ files, onRemove }: { files: readonly File[]; onRemove: (file: File) => void }) {
  if (files.length === 0) return null;
  return (
    <ul className="chat-files" aria-label="Attached files">
      {files.map((file, index) => (
        <AttachedFile key={`${index} ${file.name} ${file.lastModified}`} file={file} onRemove={() => onRemove(file)} />
      ))}
    </ul>
  );
}

function QuestionFile({ file }: { file: ChatFile | File }) {
  const url = usePicture(file);
  const [hasFailed, setHasFailed] = useState(false);
  const download = async () => {
    setHasFailed(false);
    try {
      const address = URL.createObjectURL(await contents(file, new AbortController().signal));
      const link = document.createElement("a");
      link.href = address;
      link.download = file.name;
      link.click();
      // Safari reads the file after the click returns.
      setTimeout(() => URL.revokeObjectURL(address), 1000);
    } catch {
      setHasFailed(true);
    }
  };
  return (
    <li>
      <button
        type="button"
        className={url ? "chat-picture" : "chat-file"}
        title={file.name}
        onClick={() => void download()}
      >
        <span className="sr-only">Download </span>
        {url ? (
          <img src={url} alt={file.name} />
        ) : (
          <>
            <FileIcon file={file} />
            <span>
              <strong>{file.name}</strong>
              <small>{fileSize(file.size)}</small>
            </span>
          </>
        )}
      </button>
      {hasFailed ? (
        <p className="chat-problem" role="alert">
          {file.name} couldn&apos;t be opened.
        </p>
      ) : null}
    </li>
  );
}

/** The files of a question that was sent. A picture shows itself, and each one can be downloaded. */
export function QuestionFiles({ files }: { files: readonly (ChatFile | File)[] }) {
  if (files.length === 0) return null;
  return (
    <ul className="chat-files" aria-label="Files you attached">
      {files.map((file, index) => (
        <QuestionFile key={file instanceof File ? `${index} ${file.name}` : file.fileID} file={file} />
      ))}
    </ul>
  );
}
