export const LOGIN_FAILURE_LIMIT = 5;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_LOCK_MS = 15 * 60 * 1000;

export interface LoginAttemptState {
  failureCount: number;
  windowStartedAt: string;
  lockedUntil: string | null;
}

export function nextLoginAttempt(
  previous: LoginAttemptState | null,
  now: Date,
): { blocked: boolean; state: LoginAttemptState } {
  if (previous?.lockedUntil && previous.lockedUntil > now.toISOString()) {
    return { blocked: true, state: previous };
  }

  const nowIso = now.toISOString();
  const windowStartedAt = previous && now.getTime() - Date.parse(previous.windowStartedAt) < LOGIN_WINDOW_MS
    ? previous.windowStartedAt
    : nowIso;
  const failureCount = previous && windowStartedAt === previous.windowStartedAt
    ? previous.failureCount + 1
    : 1;
  const lockedUntil = failureCount >= LOGIN_FAILURE_LIMIT
    ? new Date(now.getTime() + LOGIN_LOCK_MS).toISOString()
    : null;

  return {
    blocked: failureCount >= LOGIN_FAILURE_LIMIT,
    state: { failureCount, windowStartedAt, lockedUntil },
  };
}
