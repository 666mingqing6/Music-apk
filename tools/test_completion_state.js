/* 静态验证 MusicService 的曲目结束状态机日志覆盖关键转移。 */
const fs = require('fs');

const source = fs.readFileSync('app/src/main/java/com/heomusic/player/MusicService.java', 'utf8');

function assertSource(label, pattern) {
    if (!pattern.test(source)) throw new Error(`FAIL: ${label}`);
    console.log(`PASS: ${label}`);
}

assertSource('completion state constants',
    /COMPLETION_IDLE = "idle"[\s\S]*COMPLETION_WAITING_WEBVIEW = "waiting_webview"[\s\S]*COMPLETION_FALLBACK = "fallback"/);
assertSource('structured completion transition log',
    /private void logCompletionState\(String next, String reason\)[\s\S]*completion_state=" \+ next/);
assertSource('track completion enters WebView wait state',
    /completionPending = true;\s*logCompletionState\(COMPLETION_WAITING_WEBVIEW, "track_completed"\)/);
assertSource('eight-second timeout enters fallback state',
    /logCompletionState\(COMPLETION_FALLBACK, "webview_timeout"\)[\s\S]*handler\.postDelayed\(completionTask, 8000\)/);
assertSource('suppressed fallback records its reason',
    /fallback_suppressed_" \+ reason/);
assertSource('repeat-one and queue fallback transitions are logged',
    /COMPLETION_REPLAY, "repeat_one"[\s\S]*COMPLETION_SWITCH, "queue_fallback"/);
assertSource('single-track fallback transition is logged',
    /COMPLETION_REPLAY, "single_track_fallback"/);

console.log('RESULT: PASS');
