/** Turn a picked file into base64 for the chat API (photos are shrunk first). */
export interface PendingFile {
  name: string;
  mimeType: string;
  data: string;
}

const MAX_BYTES = 3_400_000;

function readAsBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(new Error("Could not read the file."));
    r.readAsDataURL(blob);
  });
}

async function shrinkImage(file: File, maxSide = 1600): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not process the photo."))), "image/jpeg", 0.85),
  );
}

export async function fileToAttachment(file: File): Promise<PendingFile> {
  let blob: Blob = file;
  let mimeType = file.type || (file.name.match(/\.(txt|md|csv)$/i) ? "text/plain" : "");
  if (mimeType.startsWith("image/")) {
    try {
      blob = await shrinkImage(file);
      mimeType = "image/jpeg";
    } catch {
      /* fall back to the original image */
    }
  } else if (mimeType !== "application/pdf" && !mimeType.startsWith("text/")) {
    throw new Error(`Sorry, I can't read "${file.name}". Try a photo, PDF or text file.`);
  }
  if (blob.size > MAX_BYTES) throw new Error(`"${file.name}" is too big. Please keep files under 3.4 MB.`);
  return { name: file.name, mimeType, data: await readAsBase64(blob) };
}
