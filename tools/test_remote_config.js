/* 加载真实的 MusicPlayer 类（跳过末尾实例化），验证上游 config.js 的 localMusic 解析结果 */
const fs = require('fs');
const vm = require('vm');

let src = fs.readFileSync('app/src/main/assets/www/js/player.js', 'utf8');
src = src.replace(/const player = new MusicPlayer\(\);/, '')
         .replace(/window\.player = player;/, '');

const sandbox = {
    console, setTimeout, clearTimeout, Date, JSON, Math,
    window: {},
    document: { getElementById: () => null, querySelectorAll: () => [] },
    localStorage: { getItem: () => null, setItem: () => { } }
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(src, sandbox);

const MP = vm.runInContext('MusicPlayer', sandbox);
const ctx = { _parseJsObjectFields: MP.prototype._parseJsObjectFields };
const parse = MP.prototype._parseLocalMusicFromConfig.bind(ctx);

const localList = parse(fs.readFileSync('app/src/main/assets/www/config.js', 'utf8'));
console.log('local count =', localList ? localList.length : 0);
console.log('local first =', localList && localList[0]);

let remoteList = null;
try {
    const remote = fs.readFileSync('_upstream/remote_config.js', 'utf8');
    remoteList = parse(remote);
    console.log('remote count =', remoteList ? remoteList.length : 0);
    console.log('remote first =', remoteList && remoteList[0]);
    console.log('remote last  =', remoteList && remoteList[remoteList.length - 1]);
} catch (e) {
    console.log('remote config not present, skipped');
}

const ok = localList && localList.length > 0 && localList[0].url
    && (!remoteList || (remoteList.length > 0 && remoteList[0].url && remoteList[remoteList.length - 1].url));
console.log(ok ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(ok ? 0 : 1);
