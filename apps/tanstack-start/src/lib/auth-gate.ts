/**
 * How long an access check (viewer, requireMember, requireAdmin) is trusted
 * before a route loader asks the server again. Without this, every move
 * between Tools waited on fresh auth round trips before rendering.
 * Signing in, signing out and impersonation all reload the page, which
 * clears this cache.
 */
export const AUTH_GATE_STALE_TIME = 5 * 60 * 1000;

export const authGateQueryOptions = {
  staleTime: AUTH_GATE_STALE_TIME,
} as const;
