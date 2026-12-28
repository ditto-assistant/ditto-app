package ai.omniaura.ditto;

import android.content.pm.PackageInfo;
import android.os.Build;
import android.view.View;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.WebViewListener;
import java.util.Locale;

/**
 * Tells the page how much room the system bars take. Capacitor's SystemBars
 * plugin did this on the WebView's parent up to 8.4, after MainActivity had
 * taken the navigation bar's room off. Since 8.5 it works on the whole window,
 * before MainActivity, so capacitor.config.ts turns that part of it off.
 */
final class DittoSafeArea {

    // https://issues.chromium.org/issues/40699457
    private static final int WEBVIEW_WITH_SAFE_AREA = 140;
    // https://issues.chromium.org/issues/457682720
    private static final int WEBVIEW_WITH_SAFE_AREA_ABOVE_KEYBOARD = 144;
    private static final int BARS = WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout();
    // The last viewport tag counts.
    private static final String COVERS_VIEWPORT =
        "([...document.querySelectorAll('meta[name=viewport]')].pop()?.content ?? '').includes('viewport-fit=cover')";

    private final Bridge bridge;
    private boolean coversViewport;

    static void install(Bridge bridge) {
        new DittoSafeArea(bridge).listen();
    }

    private DittoSafeArea(Bridge bridge) {
        this.bridge = bridge;
    }

    private void listen() {
        ViewCompat.setOnApplyWindowInsetsListener((View) bridge.getWebView().getParent(), this::apply);
        bridge.addWebViewListener(new WebViewListener() {
            @Override
            public void onPageCommitVisible(WebView view, String url) {
                view.evaluateJavascript(COVERS_VIEWPORT, value -> {
                    coversViewport = "true".equals(value);
                    view.requestApplyInsets();
                });
            }
        });
    }

    private WindowInsetsCompat apply(View parent, WindowInsetsCompat insets) {
        Insets bars = insets.getInsets(BARS);
        int keyboard = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom;
        boolean keyboardVisible = insets.isVisible(WindowInsetsCompat.Type.ime());
        int webView = webViewVersion();

        if (webView >= WEBVIEW_WITH_SAFE_AREA && coversViewport) {
            parent.setPadding(0, 0, 0, keyboardVisible ? keyboard : 0);
            publish(Insets.of(bars.left, bars.top, bars.right, keyboardVisible ? 0 : bars.bottom));
            int bottom = keyboardVisible && webView < WEBVIEW_WITH_SAFE_AREA_ABOVE_KEYBOARD ? 0 : bars.bottom;
            return new WindowInsetsCompat.Builder(insets).setInsets(BARS, Insets.of(bars.left, bars.top, bars.right, bottom)).build();
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            parent.setPadding(bars.left, bars.top, bars.right, keyboardVisible ? keyboard : bars.bottom);
        }
        publish(Insets.NONE);
        // CONSUMED would stop later updates: https://issues.chromium.org/issues/461332423
        return new WindowInsetsCompat.Builder(insets).setInsets(BARS, Insets.NONE).build();
    }

    /** Sets --safe-area-inset-top and so on, in CSS pixels. */
    private void publish(Insets room) {
        float density = bridge.getContext().getResources().getDisplayMetrics().density;
        String script = String.format(
            Locale.US,
            "for (const [side, room] of Object.entries({ top: %f, right: %f, bottom: %f, left: %f }))"
                + " document.documentElement?.style.setProperty(`--safe-area-inset-${side}`, `${Math.trunc(room)}px`)",
            room.top / density,
            room.right / density,
            room.bottom / density,
            room.left / density
        );
        bridge.executeOnMainThread(() -> {
            // It can be gone while the activity ends.
            WebView webView = bridge.getWebView();
            if (webView != null) webView.evaluateJavascript(script, null);
        });
    }

    private int webViewVersion() {
        PackageInfo info = WebView.getCurrentWebViewPackage();
        if (info == null || info.versionName == null) return 0;
        try {
            return Integer.parseInt(info.versionName.split("\\.")[0]);
        } catch (NumberFormatException unknown) {
            return 0;
        }
    }
}
