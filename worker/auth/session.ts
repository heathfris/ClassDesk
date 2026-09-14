const SESSION_BYTES = 32;
const SESSION_DAYS = 30;

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

export function createSessionToken(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(SESSION_BYTES)));
}

export async function hashSessionToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return toBase64Url(new Uint8Array(digest));
}

export function sessionExpiresAt(now = new Date()): string {
  const milliseconds = SESSION_DAYS * 24 * 60 * 60 * 1000;
  return new Date(now.getTime() + milliseconds).toISOString();
}
