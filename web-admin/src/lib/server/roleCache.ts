// In-process cache for the per-request team-user role resolution on the auth hot path.
//
// Every worker-app API request authenticates with a (freshly refreshed) Firebase token, and the
// only DB work that resolution needs is one `indubindu_team_users` lookup (identity → role +
// is_active). That lookup is the same for a given user across the many requests a single scan makes
// (lookup + transition, etc.), so caching it removes a Supabase round-trip from almost every request
// — meaningful when the DB is a region away.
//
// Safety: the Firebase token itself is STILL verified on every request (this only caches the
// identity→role mapping, never token validity). The cache is keyed by the verified identity, holds
// only successful (found + active) resolutions, has a short TTL, and is cleared the moment any team
// user is edited/removed — so a role change or deactivation still takes effect immediately, exactly
// as before, with the TTL only as a backstop.

export type CachedRole = { userId: string; email?: string; role: string };

const ROLE_CACHE_TTL_MS = 30_000;
const cache = new Map<string, { value: CachedRole; expires: number }>();

export function getCachedRole(key: string): CachedRole | null {
  if (!key) return null;
  const hit = cache.get(key);
  if (!hit) return null;
  if (hit.expires <= Date.now()) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

export function setCachedRole(key: string, value: CachedRole): void {
  if (!key) return;
  cache.set(key, { value, expires: Date.now() + ROLE_CACHE_TTL_MS });
}

// Called whenever a team user changes (role, is_active, removal) so the next request re-resolves
// from the DB instead of serving a stale role.
export function clearRoleCache(): void {
  cache.clear();
}
