// A cover lookup started before a song's details arrive must not answer for
// the complete song, and Spotify's oEmbed cover is tried first by track ID.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundled = await build({ entryPoints: [path.join(root, 'lib/mobile-artwork-resolver.ts')], bundle: true, format: 'esm',
  platform: 'node', write: false, logLevel: 'silent' });
const { resolveMobileArtworkUrl } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);

const json = (value) => new Response(JSON.stringify(value), { status: 200 });
const seen = [];
globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  seen.push(url.hostname);
  await new Promise((resolve) => setTimeout(resolve, 20));
  if (url.hostname === 'open.spotify.com') {
    return json({ thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e02abc' });
  }
  return json({ data: [], results: [] });
};

// Started with only a title (no artist/ID yet), then again once the details arrive.
const early = resolveMobileArtworkUrl({ id: 'spotify-connect:x', title: 'Song', artist: '', durationMs: 0 });
const complete = resolveMobileArtworkUrl({ id: 'spotify-connect:x', title: 'Song', artist: 'Singer', durationMs: 200000, spotifyTrackId: '4uLU6hMCjMI75M1A2tKUQC' });
assert.equal(await early, '', 'the early lookup finds nothing without details');
assert.equal(await complete, 'https://image-cdn-ak.spotifycdn.com/image/ab67616d0000b273abc', 'the complete lookup is not answered by the early one');
assert.equal(seen.filter((host) => host === 'open.spotify.com').length, 1, 'the Spotify cover is looked up by track ID');

console.log('Artwork lookup checks passed: early lookups never answer for the complete song; Spotify cover first.');
