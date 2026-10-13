// Kugou KRC files for non-Chinese songs sometimes interleave a Chinese
// translation line after each lyric line. Those lines must be dropped; real
// Chinese songs and Japanese songs (kanji with kana) must be kept intact.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const servicePath = path.join(root, 'lib/mobile-lyrics-service.js');
const bundled = await build({
  entryPoints: [servicePath], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent',
  plugins: [{
    name: 'expose',
    setup(b) {
      b.onLoad({ filter: /mobile-lyrics-service\.js$/ }, () => ({
        contents: `${fs.readFileSync(servicePath, 'utf8')}\nexport { parseKugouKrc as __parseKugouKrc };\n`,
        loader: 'js', resolveDir: path.dirname(servicePath),
      }));
    },
  }],
});
const { __parseKugouKrc: parse } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);

const krc = (texts) => texts.map((text, index) => {
  const start = 1000 + index * 4000;
  const words = text.split(' ');
  return `[${start},3000]${words.map((word, w) => `<${w * 500},500,0>${word}${w < words.length - 1 ? ' ' : ''}`).join('')}`;
}).join('\n');
const textOf = (lines) => lines.map((line) => line.syllables.map((s) => s.text).join('').trim());

const english = ['I never felt so alive', 'Underneath the city lights', 'Hold me close tonight', 'We are dancing in the dark'];
const chinese = ['我从未感到如此鲜活', '在城市的灯光下', '今晚紧紧抱住我', '我们在黑暗中起舞'];
const interleaved = english.flatMap((line, index) => [line, chinese[index]]);
assert.deepEqual(textOf(parse(krc(interleaved))), english, 'interleaved Chinese translation lines are dropped');

assert.deepEqual(textOf(parse(krc(english))), english, 'plain English lyrics are unchanged');
assert.deepEqual(textOf(parse(krc(chinese))), chinese, 'a Chinese song keeps its lyrics');

const japanese = ['夜空に光る星', 'I love you forever', '君の名前を呼ぶ', 'Stay with me tonight', '心が叫んでる'];
assert.deepEqual(textOf(parse(krc(japanese))), japanese, 'Japanese lyrics (kanji with kana) are kept');

// A Chinese song with a few English hooks keeps everything.
const chineseWithHooks = ['我们一起走', 'baby', '在雨中', '一起唱', 'oh yeah', '不要离开'];
assert.deepEqual(textOf(parse(krc(chineseWithHooks))), chineseWithHooks, 'Chinese songs with English hooks are kept');

console.log('Kugou translation-line checks passed: interleaved Chinese dropped; English, Chinese and Japanese songs intact.');
