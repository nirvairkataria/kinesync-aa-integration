// Pairing the phone with the Desktop Bridge: the QR code's (or pasted) pairing code, and the addresses it may hold.
// Run from check-sync-studio.mjs (npm run test:lyrics), so package.json and the app's fingerprint stay the same.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = await build({ entryPoints: [path.join(root, 'lib/network.ts')], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent',
  alias: { '@': root } });
const N = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);

const key = 'k3y-made-up-for-tests-0123456789';
const code = (u, k = key) => JSON.stringify({ u, k });
assert.deepEqual(N.readPairingCode(code('ws://192.168.1.20:3001')), { ok: true, url: 'ws://192.168.1.20:3001', key });
assert.deepEqual(N.readPairingCode(`  ${code('ws://192.168.1.20:3001')}\n`), { ok: true, url: 'ws://192.168.1.20:3001', key }, 'pasted with spaces');
assert.equal(N.readPairingCode('ws://192.168.1.20:3001'), null, 'a plain address is not a pairing code');
assert.equal(N.readPairingCode('{not json'), null);
assert.equal(N.readPairingCode('{"a":1}'), null, 'some other JSON');
// Tailscale and other carrier-grade NAT addresses, and link-local ones, count as local.
assert.equal(N.readPairingCode(code('ws://100.101.102.103:3001')).ok, true, 'Tailscale address');
assert.equal(N.readPairingCode(code('ws://169.254.10.20:3001')).ok, true, 'link-local address');
assert.equal(N.isPrivateIpv4('100.128.0.1'), false, 'outside 100.64.0.0/10');
// A code that cannot be used says why.
const publicAddress = N.readPairingCode(code('ws://8.8.8.8:3001'));
assert.equal(publicAddress.ok, false);
assert.match(publicAddress.reason, /not on a local network/);
assert.match(N.readPairingCode(code('ws://192.168.1.20:3001', 'short')).reason, /key in this code is not valid/);
assert.equal(N.readPairingCode(code('wss://relay.example/bridge/abc')).ok, true, 'relay codes use wss');

// The scanners read only QR codes, through the shared reader, and say why a KineSync code was refused.
for (const file of ['components/lyrics/settings-menu.tsx', 'components/onboarding/onboarding-screen.tsx', 'app/(tabs)/explore.tsx']) {
  const source = readFileSync(path.join(root, file), 'utf8');
  assert.match(source, /barcodeScannerSettings=\{\{ barcodeTypes: \["qr"\] \}\}/, file);
  assert.match(source, /const code = readPairingCode\(data\);[\s\S]{0,120}if \(code && !code\.ok\) \{ setScanError\(code\.reason\); return; \}/, file);
}
assert.match(readFileSync(path.join(root, 'app/(tabs)/explore.tsx'), 'utf8'), /onChangeText=\{changeUrlInput\}/, 'the URL field takes a pasted pairing code');

console.log('Pairing code checks passed: QR and pasted codes, local, Tailscale and link-local addresses, reasons for refused codes, QR-only scanners.');
