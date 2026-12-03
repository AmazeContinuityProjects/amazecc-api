/**
 * Granular admin RBAC — mirrored from amazecc-api-hono/src/lib/permissions.ts.
 *
 * One Amaze ID, three roles: `superadmin` (full access), `admin` (only the
 * sections listed in its `permissions`), `user` (no admin). The `permissions`
 * field on the Amaze ID user is a comma-separated list of these section keys.
 *
 * `gorobo`, `koha`, `marks/sync`, push notifications and global settings were
 * removed from this API to match Hono; their section keys are deliberately
 * absent so stale grants cannot resurrect a retired surface.
 */
export const SECTION_KEYS = [
  "dashboard",
  "qbank",
  "buses",
  "transport",
  "clubs",
  "cabshare",
  "fresher-resources",
  "faculty-directories",
  "push",
  "settings",
  "storage",
  "users",
  "ocr",
  "migrate",
  "audit-logs",
] as const;

export type SectionKey = (typeof SECTION_KEYS)[number];

/** All sections, granted to superadmins. */
export const SUPERADMIN_PERMISSIONS: string[] = [...SECTION_KEYS];

export function parsePermissions(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((p) => p.trim())
    .filter((p) => (SECTION_KEYS as readonly string[]).includes(p));
}

export function isValidPermission(value: string): boolean {
  return (SECTION_KEYS as readonly string[]).includes(value);
}
