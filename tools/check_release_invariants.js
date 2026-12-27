/* 发布前检查前端契约和 index.html 的静态资源缓存版本。 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const repositoryRoot = path.resolve(__dirname, '..');
const args = process.argv.slice(2);

function option(name) {
    const index = args.indexOf(name);
    return index >= 0 && index + 1 < args.length ? args[index + 1] : null;
}

function fail(message) {
    throw new Error(message);
}

function read(file) {
    if (!fs.existsSync(file)) fail(`missing file: ${file}`);
    return fs.readFileSync(file, 'utf8');
}

function cacheVersions(file) {
    const html = read(file);
    const refs = [...html.matchAll(/(?:href|src)=["'][^"']+\?v=([0-9A-Za-z_-]+)(?=["'&\s])/g)];
    if (refs.length === 0) fail(`${file} has no cache-busted href/src reference`);
    const versions = refs.map(match => match[1]);
    const unique = [...new Set(versions)];
    if (unique.length !== 1) {
        fail(`${file} has inconsistent ?v= versions: ${unique.join(', ')}`);
    }
    return { version: unique[0], count: refs.length };
}

function runFrontendParity(root) {
    const parityScript = path.join(root, 'tools', 'test_frontend_parity.js');
    if (!fs.existsSync(parityScript)) fail(`frontend parity script missing: ${parityScript}`);
    const result = spawnSync(process.execPath, [parityScript], {
        cwd: root,
        encoding: 'utf8'
    });
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.status !== 0) {
        if (result.stderr) process.stderr.write(result.stderr);
        fail(`frontend parity check failed with exit code ${result.status}`);
    }
}

function checkApkInvariants(root, apkIndex) {
    const apkWww = path.dirname(apkIndex);
    const apkHtml = read(apkIndex);
    const apkCss = read(path.join(apkWww, 'css', 'modern.css'));
    const apkConfig = read(path.join(apkWww, 'config.js'));

    const symbols = [...apkHtml.matchAll(/<symbol\s+id="([^"]+)"/g)].map(m => m[1]);
    if (symbols.length === 0) fail('APK index has no SVG symbols');
    for (const marker of ['bridge.js', 'native-patch.js', 'config.js']) {
        if (!apkHtml.includes(marker)) fail(`APK script marker missing: ${marker}`);
    }
    if (!apkConfig.includes('remoteConfigUrls')) fail('APK config missing remoteConfigUrls');
    if (/all\.min\.css|fa-(?:solid|regular|brands)-/.test(apkHtml + apkCss)) {
        fail('APK still references Font Awesome CSS or font files');
    }
}

try {
    const root = path.resolve(option('--root') || repositoryRoot);
    const websiteRoot = path.resolve(root, '_upstream', 'Music-repo');
    const websiteIndex = path.resolve(option('--website-index')
        || path.join(websiteRoot, 'index.html'));
    const apkIndex = path.resolve(option('--apk-index')
        || path.join(root, 'app', 'src', 'main', 'assets', 'www', 'index.html'));

    const hasWebsite = fs.existsSync(websiteIndex);
    const apk = cacheVersions(apkIndex);
    checkApkInvariants(root, apkIndex);

    if (!hasWebsite) {
        console.log('SKIP: website checkout (_upstream/Music-repo) unavailable in CI;'
            + ' APK-only release invariants enforced.');
        console.log(`PASS: APK-only release invariants with ?v=${apk.version}`
            + ` (${apk.count} APK refs)`);
    } else {
        if (!args.includes('--skip-parity')) runFrontendParity(root);
        const website = cacheVersions(websiteIndex);
        if (website.version !== apk.version) {
            fail(`website/APK cache version mismatch: ${website.version} vs ${apk.version}`);
        }
        console.log(`PASS: frontend parity and synchronized ?v=${website.version}`
            + ` (${website.count} website refs, ${apk.count} APK refs)`);
    }
} catch (error) {
    console.error(`FAIL: ${error.message}`);
    process.exitCode = 1;
}
