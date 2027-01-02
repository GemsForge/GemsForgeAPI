/** What a question can carry (#894). The API checks the same limits again. */
const maximumCount = 5;
const maximumSize = 10 * 1024 * 1024;
const maximumTotal = 20 * 1024 * 1024;
/** Larger pictures are made smaller here. Claude sees no more in them than this. */
const maximumEdge = 2000;
const maximumPicture = 3.5 * 1024 * 1024;

const pictures = ["image/png", "image/jpeg", "image/gif", "image/webp"];
/** An iPhone turns its own photos into JPEG for a list like this one. */
export const acceptedFiles = [...pictures, "application/pdf"].join(",");

/** The picture as a JPEG that is small enough, or undefined when this browser can't draw it. */
async function redrawn(file: File): Promise<File | undefined> {
  if (typeof createImageBitmap === "undefined") return undefined;
  const bitmap = await createImageBitmap(file).catch(() => undefined);
  if (!bitmap) return undefined;
  const scale = Math.min(1, maximumEdge / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size <= maximumPicture && pictures.includes(file.type)) return file;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  // A JPEG has no see-through parts.
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.88));
  return blob ? new File([blob], `${file.name.replace(/\.[^.]*$/, "")}.jpg`, { type: "image/jpeg" }) : undefined;
}

/** The chosen files as they can be sent, and a sentence for each that can't be. */
export async function prepareFiles(files: readonly File[]) {
  const ready: File[] = [];
  const problems: string[] = [];
  for (const file of files) {
    const isPicture = file.type.startsWith("image/") || /\.(heic|heif)$/i.test(file.name);
    const isKnown = pictures.includes(file.type) || file.type === "application/pdf";
    // A moving GIF would lose its movement.
    const sent = isPicture && file.type !== "image/gif" ? await redrawn(file) : undefined;
    if (!sent && !isKnown) {
      problems.push(`${file.name} can't be attached. Use a PNG, JPEG, GIF or WebP picture, or a PDF.`);
    } else if ((sent ?? file).size > maximumSize) {
      problems.push(`${file.name} is too large. Keep each file under 10 MB.`);
    } else ready.push(sent ?? file);
  }
  return { ready, problems };
}

/** Adds files to those already attached, as many as one message can carry. */
export function fitFiles(attached: readonly File[], added: readonly File[]) {
  const files = [...attached];
  const problems = new Set<string>();
  for (const file of added) {
    if (files.length >= maximumCount)
      problems.add(`A message can have ${maximumCount} files, so the rest were left out.`);
    else if (files.reduce((sum, { size }) => sum + size, file.size) > maximumTotal)
      problems.add(`${file.name} was left out. Keep the files under 20 MB together.`);
    else files.push(file);
  }
  return { files, problems: [...problems] };
}

/** Such as "640 KB" or "2.4 MB". */
export const fileSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1).replace(/\.0$/, "")} MB`;
