import { Zip, ZipPassThrough } from "fflate";

export interface ZipEntryResponse {
  path: string;
  response: Response;
}

type ZipEntries = Iterable<ZipEntryResponse> | AsyncIterable<ZipEntryResponse>;

export async function streamZipEntries(
  entries: ZipEntries,
  onChunk: (chunk: Uint8Array) => void,
): Promise<void> {
  let zipError: Error | null = null;
  const zip = new Zip((error, chunk) => {
    if (error) {
      zipError = error;
      return;
    }
    onChunk(chunk);
  });

  for await (const entry of entries) {
    const file = new ZipPassThrough(entry.path);
    zip.add(file);
    if (entry.response.body) {
      const reader = entry.response.body.getReader();
      while (true) {
        const next = await reader.read();
        if (next.done) {
          file.push(new Uint8Array(), true);
          break;
        }
        file.push(next.value, false);
      }
    } else {
      file.push(new Uint8Array(await entry.response.arrayBuffer()), true);
    }
    if (zipError) throw zipError;
  }
  zip.end();
  if (zipError) throw zipError;
}

export async function createZipBlob(entries: ZipEntries): Promise<Blob> {
  const chunks: Uint8Array[] = [];
  await streamZipEntries(entries, (chunk) => chunks.push(chunk));
  return new Blob(chunks as unknown as BlobPart[], { type: "application/zip" });
}
