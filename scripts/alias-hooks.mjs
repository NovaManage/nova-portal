/**
 * Lets the plain-Node test scripts import modules that use the app's "@/"
 * path alias, the way Next.js resolves it. Tests only.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function resolve(spec, ctx, next) {
  if (spec.startsWith('@/')) {
    const base = path.join(root, spec.slice(2));
    const file = [`${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), base].find((f) => fs.existsSync(f));
    if (file) return next(pathToFileURL(file).href, ctx);
  }
  /* Next's own entry points ("next/headers", "next/cache") are files without an exports map for plain Node:
     a module a test works out (the pay run's guide) can import them without calling them. */
  if (/^next\/[a-z-]+$/.test(spec)) {
    try { return await next(spec, ctx); } catch { return next(`${spec}.js`, ctx); }
  }
  return next(spec, ctx);
}
