/* 固定夹具验证 PlayStats 的 max 合并、pending 保留和 merge 失败语义。 */
const fs = require('fs');
const vm = require('vm');

const source = fs.readFileSync('app/src/main/assets/www/js/playstats.js', 'utf8');

class MemoryStorage {
    constructor() { this.values = Object.create(null); }
    getItem(key) { return Object.prototype.hasOwnProperty.call(this.values, key) ? this.values[key] : null; }
    setItem(key, value) { this.values[key] = String(value); }
    removeItem(key) { delete this.values[key]; }
}

function loadPlayStats(storage) {
    const sandbox = {
        localStorage: storage,
        window: {
            syncDebounceMs: 1000,
            syncMinIntervalMs: 0,
            syncMaxWaitMs: 0,
            syncMaxKeysPerReq: 2
        },
        Date, JSON, Math, Number, Object, Promise, console, isFinite,
        setTimeout, clearTimeout
    };
    vm.createContext(sandbox);
    vm.runInContext(`${source}\nthis.PlayStats = PlayStats;`, sandbox);
    return sandbox.PlayStats;
}

function makeFixture(mergePlayCounts) {
    const storage = new MemoryStorage();
    const PlayStats = loadPlayStats(storage);
    const stats = new PlayStats();
    let scheduled = 0;
    stats._scheduleSync = () => { scheduled++; };
    stats.attachAuth({
        mergeUnsupported: false,
        isLoggedIn: () => true,
        mergePlayCounts,
        putPlayCounts: async () => true
    });
    return { stats, storage, getScheduled: () => scheduled };
}

function seed(stats, counts) {
    stats.counts = Object.assign({}, counts);
    stats.pending = Object.assign({}, counts);
    stats._pendingSince = Date.now();
    stats._save();
    stats._savePending();
}

function assert(condition, message) {
    if (!condition) throw new Error(`FAIL: ${message}`);
}

async function testMaxMerge() {
    const fixture = makeFixture(async () => true);
    const stats = fixture.stats;
    stats.counts = { alpha: 2, beta: 7 };
    const changed = stats.mergeMax({ alpha: 5, beta: 3, gamma: 4 });
    assert(changed === true, 'max merge reports remote changes');
    assert(stats.counts.alpha === 5 && stats.counts.beta === 7 && stats.counts.gamma === 4,
        'max merge keeps the larger value for every key');
    assert(stats.pending.beta === 7, 'local-leading key remains pending');
}

async function testTimeoutFailure() {
    const fixture = makeFixture(async () => {
        throw new Error('request timeout');
    });
    const stats = fixture.stats;
    seed(stats, { alpha: 3 });
    await stats.flush({ force: true });
    assert(stats.pending.alpha === 3, 'timeout keeps pending count');
    assert(stats._failCount === 1, 'timeout increments failure count');
    assert(fixture.getScheduled() === 1, 'timeout schedules a retry');
}

async function testDuplicateSubmit() {
    let calls = 0;
    let resolveFirst;
    const firstRequest = new Promise(resolve => { resolveFirst = resolve; });
    const fixture = makeFixture(() => {
        calls++;
        return firstRequest;
    });
    const stats = fixture.stats;
    seed(stats, { alpha: 2 });

    const first = stats.flush({ force: true });
    const second = stats.flush({ force: true });
    assert(calls === 1, 'duplicate submit is serialized by the sync lock');
    assert(fixture.getScheduled() === 1, 'duplicate submit schedules one retry');

    resolveFirst(true);
    await first;
    await second;
    assert(!stats.hasPending(), 'successful first submit clears unchanged pending data');
    assert(stats._failCount === 0, 'duplicate submit does not count as a failure');
}

async function testEmptyResponse() {
    const fixture = makeFixture(async () => undefined);
    const stats = fixture.stats;
    seed(stats, { alpha: 4 });
    await stats.flush({ force: true });
    assert(stats.pending.alpha === 4, 'empty response keeps pending count');
    assert(stats._failCount === 1, 'empty response is treated as a failed merge');
    assert(fixture.getScheduled() === 1, 'empty response schedules a retry');
}

async function testPartialFailure() {
    const responses = [true, false];
    const chunks = [];
    const fixture = makeFixture(async chunk => {
        chunks.push(Object.assign({}, chunk));
        return responses.shift();
    });
    const stats = fixture.stats;
    seed(stats, { alpha: 1, beta: 2, gamma: 3 });
    await stats.flush({ force: true });
    assert(chunks.length === 2, 'partial failure stops after the failed chunk');
    assert(Object.keys(chunks[0]).length === 2 && Object.keys(chunks[1]).length === 1,
        'merge request uses deterministic max-key chunking');
    assert(stats.pending.alpha === 1 && stats.pending.beta === 2 && stats.pending.gamma === 3,
        'partial failure keeps every pending chunk for retry');
    assert(stats._failCount === 1, 'partial failure increments failure count once');
}

(async () => {
    await testMaxMerge();
    console.log('PASS: max merge fixture');
    await testTimeoutFailure();
    console.log('PASS: timeout fixture');
    await testDuplicateSubmit();
    console.log('PASS: duplicate submit fixture');
    await testEmptyResponse();
    console.log('PASS: empty response fixture');
    await testPartialFailure();
    console.log('PASS: partial failure fixture');
    console.log('RESULT: PASS');
})().catch(error => {
    console.error(error.message);
    process.exit(1);
});
