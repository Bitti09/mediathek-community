/**
 * Runtime environment lookup that works in every place this site runs:
 * `astro dev` / `astro build` (Node), `astro preview` (Deno), and the bunny.net
 * Edge Script (script variables and secrets arrive via `process.env` or
 * `Deno.env`). Falls back to build-time `import.meta.env` values, so ordinary
 * `PUBLIC_*` config keeps working without a runtime variable.
 */
export function readRuntimeEnv(name: string): string {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const fromProcess = proc?.env?.[name];
  if (typeof fromProcess === 'string' && fromProcess.trim()) return fromProcess.trim();

  const deno = (globalThis as { Deno?: { env?: { get?(key: string): string | undefined } } }).Deno;
  try {
    const fromDeno = deno?.env?.get?.(name);
    if (typeof fromDeno === 'string' && fromDeno.trim()) return fromDeno.trim();
  } catch {
    // Deno.env.get throws without --allow-env; treat that as unset.
  }

  const fromBuild = (import.meta.env as Record<string, unknown>)[name];
  return typeof fromBuild === 'string' ? fromBuild.trim() : '';
}