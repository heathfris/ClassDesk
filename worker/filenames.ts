const INVALID_FILENAME_CHARACTERS = /[<>:"/\\|?*\u0000-\u001F]/g;

export function sanitizeFilenamePart(value: string): string {
  const sanitized = value
    .replace(INVALID_FILENAME_CHARACTERS, "_")
    .replace(/[ .]+$/g, "");
  return sanitized || "_";
}
