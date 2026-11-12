// The shared Sync Studio session controller, tapped through its scenarios
// (sync-studio-session-scenarios.mjs). Run from check-sync-studio.mjs.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { runSessionScenarios } from './sync-studio-session-scenarios.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entry = `export { createStudioHistory } from './lib/sync-studio/history';
export { createStudioController, HOLD_END_MS } from './lib/sync-studio/session';
export { projectFromPlainText } from './lib/sync-studio/engine';
export { normalizeSyncStudioSettings } from './lib/sync-studio/settings';`;
const bundled = await build({ stdin: { contents: entry, resolveDir: root, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node',
  write: false, logLevel: 'silent', alias: { '@': root } });
const api = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
runSessionScenarios(api, assert);
console.log('Sync Studio session checks passed: carrying into the next line, Last G, Hold, picked units, End, restarts, rewind, tap offset, lines stage, slide passes, leaving, settings.');
