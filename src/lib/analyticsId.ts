import { maskUserID } from "@/lib/mask";

/**
 * The code usage analytics files a student under, instead of their registration
 * number. Keyed with GENERATOR_KEY, because registration numbers are few enough
 * that anyone could reverse a plain hash, and domain-separated so it can't be
 * joined against codes in the database.
 *
 * Only `/api/login` returns it, after VTOP accepts the password. Never add a
 * route that makes one for an ID the caller merely names: that would turn the
 * code back into a lookup.
 */
export function analyticsId(authorizedID: string): string | undefined {
  try {
    return maskUserID(`analytics:${authorizedID.trim().toUpperCase()}`);
  } catch {
    // No key on this host: signing in matters more than analytics.
    return undefined;
  }
}
