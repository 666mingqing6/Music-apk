package com.heomusic.player;

import android.content.Intent;
import android.webkit.JavascriptInterface;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;

/** WebView -> 原生服务。所有指令都以 startForegroundService 动作形式发出，
 *  不依赖服务实例，因此服务被重建后依然可以重新接管播放。 */
public class JsBridge {
    public static final int PROTOCOL_VERSION = BridgeHub.PROTOCOL_VERSION;
    public static final String E_PROTOCOL_VERSION = BridgeHub.PROTOCOL_VERSION_FIELD;
    private static final int FETCH_CONNECT_TIMEOUT_MS = 6000;
    private static final int FETCH_READ_TIMEOUT_MS = 8000;
    private static final int FETCH_MAX_RESPONSE_BYTES = 1024 * 1024;

    private final MainActivity activity;

    public JsBridge(MainActivity a) { this.activity = a; }

    private void send(String action) { send(action, null); }

    private void send(String action, Filler f) {
        Intent i = new Intent(activity, MusicService.class);
        i.setAction(action);
        if (f != null) f.fill(i);
        // Keep every legacy extra unchanged and add the negotiated bridge version.
        i.putExtra(E_PROTOCOL_VERSION, PROTOCOL_VERSION);
        activity.dispatchService(i);
    }

    /** 服务未运行时不发送，避免打开 App 就凭空拉起一个空的前台服务。 */
    private void sendIfRunning(String action, Filler f) {
        if (MusicService.instance() == null) return;
        send(action, f);
    }

    private interface Filler { void fill(Intent i); }

    @JavascriptInterface
    public void hello() {
        // 只在服务已存在时请求状态刷新，避免页面刚加载就凭空启动一个空的前台服务
        if (MusicService.instance() == null) return;
        Intent i = new Intent(activity, MusicService.class).setAction(MusicService.A_HELLO);
        i.putExtra(E_PROTOCOL_VERSION, PROTOCOL_VERSION);
        activity.dispatchService(i);
    }

    @JavascriptInterface
    public void playTrack(final String url, final String title, final String artist,
                          final String cover, final int index) {
        send(MusicService.A_PLAY_TRACK, new Filler() {
            @Override public void fill(Intent i) {
                i.putExtra(MusicService.E_URL, url == null ? "" : url);
                i.putExtra(MusicService.E_TITLE, title == null ? "" : title);
                i.putExtra(MusicService.E_ARTIST, artist == null ? "" : artist);
                i.putExtra(MusicService.E_COVER, cover == null ? "" : cover);
                i.putExtra(MusicService.E_INDEX, index);
            }
        });
    }

    @JavascriptInterface
    public void syncQueue(final String json) {
        send(MusicService.A_SYNC_QUEUE, new Filler() {
            @Override public void fill(Intent i) { i.putExtra(MusicService.E_QUEUE, json == null ? "[]" : json); }
        });
    }

    @JavascriptInterface public void play()  { send(MusicService.A_PLAY); }
    @JavascriptInterface public void pause() { sendIfRunning(MusicService.A_PAUSE, null); }
    @JavascriptInterface public void stop()  { sendIfRunning(MusicService.A_STOP, null); }
    @JavascriptInterface public void next()  { sendIfRunning(MusicService.A_NEXT, null); }
    @JavascriptInterface public void prev()  { sendIfRunning(MusicService.A_PREV, null); }

    @JavascriptInterface
    public void seek(final double sec) {
        sendIfRunning(MusicService.A_SEEK, new Filler() {
            @Override public void fill(Intent i) { i.putExtra(MusicService.E_POS, (long) (sec * 1000)); }
        });
    }

    @JavascriptInterface
    public void setVolume(final double v) {
        // 初始化音量时服务通常还没启动，这里不能拉起服务
        sendIfRunning(MusicService.A_VOLUME, new Filler() {
            @Override public void fill(Intent i) { i.putExtra(MusicService.E_VOLUME, (float) v); }
        });
    }

    @JavascriptInterface
    public void setEffect(final String effect) {
        sendIfRunning(MusicService.A_EFFECT, new Filler() {
            @Override public void fill(Intent i) { i.putExtra(MusicService.E_EFFECT, effect == null ? "none" : effect); }
        });
    }

    @JavascriptInterface
    public void setPlayMode(final String mode) {
        sendIfRunning(MusicService.A_SET_MODE, new Filler() {
            @Override public void fill(Intent i) { i.putExtra(MusicService.E_MODE, mode == null ? "shuffle" : mode); }
        });
    }

    /**
     * 原生 HTTP 文本拉取，供前端读取远程 config.js 使用。
     * 在 WebView 的 JavaBridge 线程执行，不占用主线程；失败返回空串。
     */
    @JavascriptInterface
    public String fetchText(String url) {
        if (url == null || url.isEmpty()) return "";
        HttpURLConnection conn = null;
        try {
            URL parsed = new URL(url);
            if (!"https".equalsIgnoreCase(parsed.getProtocol())
                    || !isAllowedConfigHost(parsed.getHost())) return "";
            conn = (HttpURLConnection) parsed.openConnection();
            conn.setConnectTimeout(FETCH_CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(FETCH_READ_TIMEOUT_MS);
            // Do not follow redirects automatically. The allowlist applies to every
            // request origin, and a redirect target must not become an implicit proxy.
            conn.setInstanceFollowRedirects(false);
            conn.setRequestProperty("User-Agent", "HeoMusic/1.3.0");
            conn.setRequestProperty("Accept", "text/plain, text/javascript, application/javascript");
            conn.setRequestProperty("Accept-Encoding", "identity");
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) return "";
            if (!isAllowedTextContentType(conn.getContentType())) return "";
            long declaredLength = conn.getContentLengthLong();
            if (declaredLength > FETCH_MAX_RESPONSE_BYTES) return "";
            int initialCapacity = declaredLength > 0
                    ? (int) Math.min(declaredLength, FETCH_MAX_RESPONSE_BYTES) : 8192;
            try (InputStream in = conn.getInputStream()) {
                ByteArrayOutputStream bos = new ByteArrayOutputStream(initialCapacity);
                byte[] buf = new byte[8192];
                int len, total = 0;
                while ((len = in.read(buf)) != -1) {
                    if (len == 0) continue;
                    if (len > FETCH_MAX_RESPONSE_BYTES - total) return "";
                    bos.write(buf, 0, len);
                    total += len;
                }
                return new String(bos.toByteArray(), "UTF-8");
            }
        } catch (Throwable t) {
            return "";
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /** 原生回退只服务于 config.js 中声明的两个 HTTPS 来源，避免桥接被当作任意 URL 代理。 */
    private static boolean isAllowedConfigHost(String host) {
        return "proxy.646474.xyz".equalsIgnoreCase(host)
                || "raw.githubusercontent.com".equalsIgnoreCase(host);
    }

    private static boolean isAllowedTextContentType(String contentType) {
        if (contentType == null) return false;
        String mime = contentType.split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
        return "text/plain".equals(mime)
                || "text/javascript".equals(mime)
                || "application/javascript".equals(mime)
                || "application/x-javascript".equals(mime);
    }

    @JavascriptInterface
    public void requestKeepAlive() { activity.showKeepAliveGuide(true); }

    /** Lets a newer page discover the bridge contract without breaking old pages. */
    @JavascriptInterface
    public int getProtocolVersion() { return PROTOCOL_VERSION; }

    /** UI 重连时读取当前播放状态（秒）。 */
    @JavascriptInterface
    public String getStateJson() {
        MusicService s = MusicService.instance();
        return BridgeHub.withProtocolVersion(s == null ? "{}" : s.snapshotJson());
    }
}
