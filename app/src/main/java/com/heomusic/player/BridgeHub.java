package com.heomusic.player;

import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;

import org.json.JSONObject;

/** 服务 -> WebView 的单向状态通道。WebView 不存在时静默丢弃，服务照常播放。 */
public final class BridgeHub {
    /** Monotonic bridge contract version. New fields must remain additive. */
    public static final int PROTOCOL_VERSION = 1;
    public static final String PROTOCOL_VERSION_FIELD = "protocolVersion";
    public static final String EVENT_ERROR = "error";
    public static final String ERROR_UNKNOWN_ACTION = "UNKNOWN_ACTION";

    private static final BridgeHub I = new BridgeHub();
    public static BridgeHub get() { return I; }

    private volatile WebView web;
    private final Handler main = new Handler(Looper.getMainLooper());

    private BridgeHub() { }

    public void attach(WebView w) { this.web = w; }
    public void detach() { this.web = null; }

    public void js(final String code) {
        main.post(new Runnable() {
            @Override public void run() {
                WebView w = web;
                if (w == null) return;
                try { w.evaluateJavascript(code, null); } catch (Throwable ignored) { }
            }
        });
    }

    public void state(String json) {
        if (web == null) return;   // 后台时不做无意义的 JS 注入，省电
        js("window.HeoBridge&&window.HeoBridge.onState(" + withProtocolVersion(json) + ")");
    }

    public void event(String name, String payloadJson) {
        if (web == null) return;
        js("window.HeoBridge&&window.HeoBridge.onEvent(" + quote(name) + ","
                + (payloadJson == null ? "null" : withProtocolVersion(payloadJson)) + ")");
    }

    /** Emit all bridge failures through the same event name and JSON shape. */
    public void error(String code, String action) {
        try {
            JSONObject o = new JSONObject();
            o.put("code", code == null ? "UNKNOWN_ERROR" : code);
            o.put("message", code == null ? "Bridge error" : code);
            if (action == null) o.put("action", JSONObject.NULL);
            else o.put("action", action);
            event(EVENT_ERROR, o.toString());
        } catch (Exception ignored) {
            event(EVENT_ERROR, "{\"code\":\"UNKNOWN_ERROR\",\"message\":\"Bridge error\"}");
        }
    }

    public void unknownAction(String action) {
        error(ERROR_UNKNOWN_ACTION, action);
    }

    /** Add the version without removing or renaming any legacy payload fields. */
    public static String withProtocolVersion(String json) {
        if (json == null) return null;
        String trimmed = json.trim();
        if (trimmed.isEmpty() || "null".equals(trimmed)) return json;
        try {
            JSONObject o = new JSONObject(json);
            if (!o.has(PROTOCOL_VERSION_FIELD)) {
                o.put(PROTOCOL_VERSION_FIELD, PROTOCOL_VERSION);
            }
            return o.toString();
        } catch (Exception ignored) {
            // Preserve legacy non-object payloads verbatim for old callers.
            return json;
        }
    }

    public static String quote(String s) {
        if (s == null) return "null";
        return "\"" + s.replace("\\", "\\\\")
                .replace("\"", "\\\"")
                .replace("\n", "\\n")
                .replace("\r", "") + "\"";
    }
}
