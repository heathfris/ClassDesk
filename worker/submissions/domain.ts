import { HttpError } from "../http";

export const MAX_FILE_BYTES = 100 * 1024 * 1024;
export const UPLOAD_URL_TTL_SECONDS = 900;

export interface UploadInput {
  originalFilename: string;
  fileSize: number;
}

function invalid(): never {
  throw new HttpError(400, "上传参数无效");
}

export function readUploadInput(body: Record<string, unknown>): UploadInput {
  const { originalFilename, fileSize } = body;
  const size = typeof fileSize === "number" && Number.isInteger(fileSize) ? fileSize : undefined;
  if (
    typeof originalFilename !== "string" ||
    !originalFilename.trim() ||
    originalFilename.length > 255 ||
    /[\\/\0]/.test(originalFilename) ||
    !/\.(zip|rar|7z)$/i.test(originalFilename) ||
    !size ||
    size < 1 ||
    size > MAX_FILE_BYTES
  ) invalid();
  return { originalFilename, fileSize: size };
}

export function uploadExpiresAt(now = new Date()): string {
  return new Date(now.getTime() + UPLOAD_URL_TTL_SECONDS * 1000).toISOString();
}

export function retentionEnd(dueAt: string): string {
  return new Date(new Date(dueAt).getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
}
