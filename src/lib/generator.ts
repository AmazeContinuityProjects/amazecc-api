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
