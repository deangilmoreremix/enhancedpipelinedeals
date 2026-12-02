#!/usr/bin/env node
/**
 * Entry for the AI smoke test (see scripts/ai-smoke.ts). Bundles the TS with esbuild, then runs it.
 *   npm run test:ai                  live, needs OPENAI_API_KEY
 *   npm run test:ai -- --offline     against scripts/mock-openai.mjs (no key)
 */
import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const offline = process.argv.includes('--offline');

if (offline) {
  const { startMockOpenAI } = await import('./mock-openai.mjs');
  const { url } = await startMockOpenAI(0);
  process.env.OPENAI_BASE_URL = url;
  process.env.OPENAI_API_KEY ||= 'sk-offline-mock';
} else if (!process.env.OPENAI_API_KEY) {
  console.error('OPENAI_API_KEY is not set. Export it, or run with --offline to check request shapes against the local stand-in.');
  process.exit(2);
}
// The tests call the function handlers directly with no bearer token.
process.env.AI_GATEWAY_ALLOW_UNAUTHENTICATED = 'true';

// Built inside the project so bare imports (openai, @supabase/supabase-js) resolve from node_modules.
const cache = join(root, 'node_modules/.cache/ai-smoke');
mkdirSync(cache, { recursive: true });
const out = join(cache, 'ai-smoke.mjs');
await build({
  entryPoints: [join(root, 'scripts/ai-smoke.ts')],
  outfile: out,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  packages: 'external',
  absWorkingDir: root,
  logLevel: 'error',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
await import(pathToFileURL(out).href);
