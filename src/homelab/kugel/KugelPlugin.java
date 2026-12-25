// SPDX-License-Identifier: Apache-2.0
package homelab.kugel;

import android.annotation.SuppressLint;
import android.content.Context;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.Collections;
import java.util.Map;
import me.jxl.kiosk.plugins.KioskPlugin;
import me.jxl.kiosk.plugins.KsTheme;
import me.jxl.kiosk.plugins.OverlayFactory;
import me.jxl.kiosk.plugins.OverlaySpec;
import me.jxl.kiosk.plugins.PluginHost;
import org.json.JSONObject;

/**
 * Zeigt die voice-matrix-card als Design von Voice Satellite. Die Karte laeuft
 * in einer WebView ohne Netz- und Dateizugriff; Zustand und Texte reicht das
 * Plugin hinein. Ablauf nach dem Beispiel VoiceSkinDemo (Apache-2.0).
 * Angedockt sieht es genauso aus wie im Vollbild.
 */
public final class KugelPlugin implements KioskPlugin {
    private static final String KEY = "kugel";
    private static final int GRUND = 0xFF020604;
    private static final String[] EVENTS = {"voice.overlay", "voice.state", "voice.text"};

    private PluginHost host;
    private int generation;
    private boolean selected, skinHeard, following, drawn, overlayHeard, stateHeard, textHeard;
    private String overlay = "hidden";
    private String html;
    private volatile String state = "idle", command = "", answer = "";
    private volatile Buehne buehne;

    @Override public synchronized void start(PluginHost host, Map<String, Object> settings) throws Exception {
        this.host = host;
        int current = ++generation;
        String karte = lies(host, "voice-matrix-card.js").replace("</script", "<\\/script");
        html = lies(host, "kugel.html").replace("/*KARTE*/", karte);
        host.subscribe("voice.skin");
        host.executeCommand("getVoiceState", Collections.<String, Object>emptyMap(), (ok, data, error) -> {
            synchronized (KugelPlugin.this) {
                if (current != generation || !ok || !(data instanceof Map)) return;
                Map<?, ?> s = (Map<?, ?>) data;
                if (!skinHeard) selected = Boolean.TRUE.equals(s.get("skinSelected"));
                if (!overlayHeard) overlay = text(s.get("overlay"), "hidden");
                if (!stateHeard) state = text(s.get("state"), "idle");
                follow();
                update();
            }
        });
    }

    @Override public synchronized void onEvent(String event, Map<String, Object> payload) {
        if (host == null) return;
        switch (event) {
            case "ks.voice.skin":
                skinHeard = true;
                selected = Boolean.TRUE.equals(payload.get("selected"));
                follow();
                update();
                break;
            case "ks.voice.overlay":
                overlayHeard = true;
                overlay = text(payload.get("overlay"), "hidden");
                update();
                break;
            case "ks.voice.state":
                stateHeard = true;
                state = text(payload.get("state"), "idle");
                zeige();
                break;
            case "ks.voice.text":
                textHeard = true;
                worte(payload);
                break;
            default:
        }
    }

    @Override public void configure(Map<String, Object> settings) {}

    @Override public void execute(String command, Map<String, Object> arguments) {}

    @Override public synchronized void stop() {
        if (host != null && drawn) {
            try {
                host.hideOverlay(KEY);
            } catch (IllegalStateException beendet) {
                // Die App raeumt die Anzeige dann selbst weg.
            }
        }
        host = null;
        generation++;
        selected = skinHeard = following = drawn = overlayHeard = stateHeard = textHeard = false;
        overlay = "hidden";
        state = "idle";
        command = answer = "";
        html = null;
    }

    private void follow() {
        if (selected == following) return;
        following = selected;
        for (String event : EVENTS) {
            if (following) host.subscribe(event);
            else host.unsubscribe(event);
        }
        if (!following) return;
        int current = generation;
        host.executeCommand("getVoiceText", Collections.<String, Object>emptyMap(), (ok, data, error) -> {
            synchronized (KugelPlugin.this) {
                if (current == generation && ok && data instanceof Map && !textHeard) worte((Map<?, ?>) data);
            }
        });
    }

    private void worte(Map<?, ?> t) {
        command = text(t.get("command"), "");
        answer = text(t.get("answer"), "");
        zeige();
    }

    private void update() {
        boolean want = selected && ("full".equals(overlay) || "docked".equals(overlay));
        if (want == drawn) return;
        drawn = want;
        if (!want) {
            host.hideOverlay(KEY);
            return;
        }
        OverlaySpec spec = OverlaySpec.fullScreen().onTop(true).touchable(false).closeOnBack(false)
                .enter(OverlaySpec.FADE).exit(OverlaySpec.FADE).transitionDuration(300);
        // opaque gibt es nur fuer das Vollbild; die App zeichnet das Dashboard darunter dann nicht mit.
        if ("full".equals(overlay)) spec.opaque(true);
        String seite = html;
        host.showOverlay(KEY, spec, new OverlayFactory() {
            @Override public View create(Context context, KsTheme theme) {
                Buehne b = new Buehne(context, seite);
                buehne = b;
                return b;
            }

            @Override public void onDestroy(View view) {
                if (buehne == view) buehne = null;
                ((Buehne) view).ende();
            }
        });
    }

    private void zeige() {
        Buehne b = buehne;
        if (b != null) b.post(b::zeige);
    }

    private static String text(Object value, String sonst) {
        return value instanceof String ? (String) value : sonst;
    }

    private static String lies(PluginHost host, String name) throws Exception {
        try (InputStream in = host.openAsset(name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] puffer = new byte[16384];
            for (int n; (n = in.read(puffer)) > 0; ) out.write(puffer, 0, n);
            return out.toString("UTF-8");
        }
    }

    /** Dunkler Grund ab dem ersten Bild, darauf die WebView mit der Karte. */
    private final class Buehne extends FrameLayout {
        private WebView web;
        private boolean bereit;

        @SuppressLint("SetJavaScriptEnabled")
        Buehne(Context context, String seite) {
            super(context);
            setBackgroundColor(GRUND);
            web = new WebView(context);
            web.setBackgroundColor(GRUND);
            WebSettings s = web.getSettings();
            s.setJavaScriptEnabled(true);
            s.setBlockNetworkLoads(true);
            s.setAllowFileAccess(false);
            s.setAllowContentAccess(false);
            web.setWebViewClient(new WebViewClient() {
                @Override public void onPageFinished(WebView view, String url) {
                    bereit = true;
                    zeige();
                }

                @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    ende();   // true = die App laeuft weiter, es bleibt nur der dunkle Grund
                    return true;
                }
            });
            addView(web, new LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            web.loadDataWithBaseURL("https://kugel.invalid/", seite, "text/html", "utf-8", null);
        }

        void zeige() {
            if (web == null || !bereit) return;
            web.evaluateJavascript("kugel(" + JSONObject.quote(state) + "," + JSONObject.quote(command) + ","
                    + JSONObject.quote(answer) + ")", null);
        }

        void ende() {
            if (web == null) return;
            WebView alt = web;
            web = null;
            removeView(alt);
            alt.destroy();
        }
    }
}
