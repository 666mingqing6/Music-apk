/*
 * 本地前端副本一致性检查。
 * 网站仓库与 APK assets/www 有意保留 bridge.js/native-patch.js/config.js 差异，
 * 因此这里检查共享契约与关键优化标记，而不是要求两个 player.js 完全相同。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const websiteRoot = path.join(root, '_upstream', 'Music-repo');
const apkRoot = path.join(root, 'app', 'src', 'main', 'assets', 'www');

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

function fail(message) {
  throw new Error(message);
}

function has(file, text, label) {
  if (!file.includes(text)) fail(`${label} missing marker: ${text}`);
}

if (!fs.existsSync(websiteRoot)) {
  fail('website checkout missing: _upstream/Music-repo');
}

const websiteIndex = read(path.join(websiteRoot, 'index.html'));
const apkIndex = read(path.join(apkRoot, 'index.html'));
const websitePlayer = read(path.join(websiteRoot, 'js', 'player.js'));
const apkPlayer = read(path.join(apkRoot, 'js', 'player.js'));
const websiteCss = read(path.join(websiteRoot, 'css', 'modern.css'));
const apkCss = read(path.join(apkRoot, 'css', 'modern.css'));

const symbols = [...websiteIndex.matchAll(/<symbol\s+id="([^"]+)"/g)].map(m => m[1]);
if (symbols.length === 0) fail('website index has no SVG symbols');
for (const symbol of symbols) has(apkIndex, `id="${symbol}"`, `APK SVG sprite ${symbol}`);

for (const [label, left, right, marker] of [
  ['queue rendering', websitePlayer, apkPlayer, '_renderQueueIfNeeded'],
  ['main cover size', websitePlayer, apkPlayer, '400y400'],
  ['lazy queue images', websitePlayer, apkPlayer, 'loading="lazy"'],
  ['icon CSS', websiteCss, apkCss, '.icon'],
]) {
  has(left, marker, `website ${label}`);
  has(right, marker, `APK ${label}`);
}

for (const marker of ['bridge.js', 'native-patch.js', 'config.js']) {
  has(apkIndex, marker, `APK script ${marker}`);
}
has(read(path.join(apkRoot, 'config.js')), 'remoteConfigUrls', 'APK remote config');
if (/all\.min\.css|fa-(?:solid|regular|brands)-/.test(apkIndex + apkCss)) {
  fail('APK still references Font Awesome CSS or font files');
}

const versionQueries = [...websiteIndex.matchAll(/\?v=([0-9a-z]+)/g)].map(m => m[1]);
const apkVersionQueries = [...apkIndex.matchAll(/\?v=([0-9a-z]+)/g)].map(m => m[1]);
if (versionQueries.length === 0 || new Set(versionQueries).size !== 1) {
  fail('website static asset cache version is missing or inconsistent');
}
if (apkVersionQueries.length === 0 || new Set(apkVersionQueries).size !== 1
    || apkVersionQueries[0] !== versionQueries[0]) {
  fail(`APK cache version differs from website: ${apkVersionQueries.join(',')} vs ${versionQueries[0]}`);
}

console.log(`PASS: ${symbols.length} SVG symbols, shared performance markers, bridge scripts, and cache version ${versionQueries[0]} are aligned`);
