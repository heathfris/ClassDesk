const COOKIE_NAME = "classdesk_session";
const MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export function serializeSessionCookie(token: string): string {
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${MAX_AGE_SECONDS}`;
}

export function clearSessionCookie(): string {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export function getSessionToken(request: Request): string | null {
  const cookieHeader = request.headers.get("Cookie");
  if (!cookieHeader) {
    return null;
  }

  for (const part of cookieHeader.split(";")) {
    const [name, ...valueParts] = part.trim().split("=");
    if (name === COOKIE_NAME) {
      return valueParts.join("=") || null;
    }
  }
  return null;
}

export function renewSessionCookie(request: Request): string | null {
  const token = getSessionToken(request);
  return token ? serializeSessionCookie(token) : null;
}
