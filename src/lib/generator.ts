/**
 * app-wide deterministic generator keyed by a single manually-set env var.
 *
 * Every hash/generator in the AmazeCC API should go through this module so
 * that:
 *   1. The same input always produces the same output (deterministic),
 *   2. Rotating/migrating servers does not change the math — only the key
 *      does, and the key is set by you, not generated per-server,
 *   3. One place to audit the construction.
 *
 * The key must be set in the environment as GENERATOR_KEY. It is not derived,
 * not random, not per-deploy. If you rotate it, every previously-generated
 * hash becomes invalid — that is by design (it forces a recount).
 */
import { createHmac } from "node:crypto";

/**
 * Read the key when a hash is actually needed, not at module evaluation.
 *
 * Next.js collects page configuration at build time, where runtime secrets are
 * deliberately absent; a module-level throw made every build fail unless the
 * secret leaked into the build environment. Fail at the first real use instead.
 */
function generatorKey(): string {
  const key = process.env.GENERATOR_KEY;
  if (!key) {
    throw new Error(
      "GENERATOR_KEY is not set. Set GENERATOR_KEY in the environment before starting the worker.",
    );
  }
  return key;
}

/**
 * Deterministic keyed hash of an arbitrary string.
 *
 * Output is full-length hex (no truncation) so the collision risk is
 * negligible and the output can be used as a token, a salt, or an
 * identifier without ambiguity.
 */
export function hash(input: string): string {
  return createHmac("sha256", generatorKey()).update(input).digest("hex");
}

/**
 * A student's stable pseudonym, from VTOP's REGISTER NO.
 *
 * Normalised (trim + uppercase) here so casing/whitespace in the source can
 * never fork one student into two keys — the old `maskUserID` call sites did
 * this at the call site, and forgetting it once is exactly how a cohort
 * silently double-counts. Truncated to 16 hex chars to match the stored
 * `owner_key`/`user_key` formats (`maskUserID`, UniCC) already in the wild.
 */
export function identityHash(regNumber: string): string {
  return hash(`identity:${regNumber.trim().toUpperCase()}`).substring(0, 16);
}

/**
 * An opaque token standing in for a mark.
 *
 * `toFixed(6)` first, so `80`, `80.0` and `8e1` mint the same token and a
 * cosmetic reformatting cannot fork a history. Truncated to 16 hex chars like
 * the derivations it replaces; the key stays server-only, so truncation does
 * not make the 0–100 mark domain any more reversible than it already was.
 */
export function hashMark(mark: number): string {
  return hash(`mk::${mark.toFixed(6)}`).substring(0, 16);
}
