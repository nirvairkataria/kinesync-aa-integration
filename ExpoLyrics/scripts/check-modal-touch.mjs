// The app's buttons (MotionPressable, NativeTouchable) are gesture-handler
// touchables, and they only get presses inside a gesture-handler root. A Modal
// is a window of its own, outside the app's root: every file that opens a
// Modal must give it a root inside (GestureModal, or GestureHandlerRootView).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = [];
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith('.tsx')) files.push(full);
  }
};
walk(path.join(root, 'app'));
walk(path.join(root, 'components'));
let modals = 0;
for (const file of files) {
  const source = fs.readFileSync(file, 'utf8');
  if (!/<Modal\b/.test(source)) continue;
  modals++;
  assert.match(source, /GestureHandlerRootView/, `${path.relative(root, file)} opens a Modal without a gesture-handler root: use GestureModal`);
}
assert.ok(modals > 0);
console.log(`Modal touch checks passed: ${modals} files with Modals all give them a gesture-handler root.`);
