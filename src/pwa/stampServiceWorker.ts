import { createHash } from 'node:crypto';

const VERSION_LINE = "const VERSION = 'dev';";
const ASSETS_LINE = 'const ASSETS = [];';

/** Writes into public/sw.js the files of this build and a version made from them. Build time only. */
export function stampServiceWorker(source: string, assets: string[]): string {
  if (!source.includes(VERSION_LINE) || !source.includes(ASSETS_LINE)) {
    throw new Error('public/sw.js perdió las líneas VERSION y ASSETS que completa el build.');
  }
  const sorted = [...assets].sort();
  // The worker's own code counts too: a fix there must reach installed apps even with the same bundles.
  const version = createHash('sha256').update(source).update(sorted.join('\n')).digest('hex').slice(0, 12);
  return source
    .replace(VERSION_LINE, `const VERSION = '${version}';`)
    .replace(ASSETS_LINE, `const ASSETS = ${JSON.stringify(sorted)};`);
}
