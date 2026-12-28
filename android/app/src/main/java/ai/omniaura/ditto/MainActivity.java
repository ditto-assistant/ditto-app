package ai.omniaura.ditto;

import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.View;
import android.view.Choreographer;
import android.view.Window;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsAnimationCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import android.webkit.WebView;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    // Android caps Back-gesture exclusion at 200dp per vertical edge. Keep one
    // centered left-edge band for the drawer and preserve Back everywhere else.
    private static final int DITTO_SIDEBAR_GESTURE_EXCLUSION_WIDTH_DP = 24;
    private static final int DITTO_SIDEBAR_GESTURE_EXCLUSION_HEIGHT_DP = 200;
    private static final int DITTO_MOBILE_LAYOUT_MAX_WIDTH_DP = 1023;

    private Integer dittoSystemBarBackgroundColor;
    private boolean dittoSystemBarDarkIcons;
    private Integer dittoNavigationSurfaceColor;
    private boolean dittoNavigationSurfaceDarkIcons;
    private boolean dittoGestureNavigation;
    private boolean dittoKeyboardMotionEnabled;
    private boolean dittoLiveAudioSessionActive;
    private boolean dittoActivityResumed;
    private boolean dittoResumedTimersInBackground;
    private View dittoSidebarGestureExclusionView;
    private final View.OnLayoutChangeListener dittoSidebarGestureExclusionLayoutListener =
        (view, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) ->
            applyDittoSidebarGestureExclusion(view);

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(DittoNativeHttpStreamPlugin.class);
        registerPlugin(DittoAppSettingsPlugin.class);
        registerPlugin(DittoInstallReferrerPlugin.class);
        registerPlugin(DittoSystemBarsPlugin.class);
        registerPlugin(DittoLiveAudioSessionPlugin.class);
        // DittoMobileEgressPlugin is intentionally not registered: the Android
        // mobile cloud-browser relay and its dataSync foreground service are
        // deferred and undeclared in the manifest (DITTO-3595).
        config = DittoStartPage.launchConfig(this);
        super.onCreate(savedInstanceState);
        installDittoNavigationBarInsets();
        DittoSafeArea.install(getBridge());
        getBridge().addWebViewListener(new WebViewListener() {
            @Override
            public void onPageStarted(WebView webView) {
                // A new document must opt in again; login and older bundles
                // continue to use Capacitor's native resize behavior.
                setDittoKeyboardMotionEnabled(false);
                DittoStartPage.onPageStarted(
                    MainActivity.this,
                    getBridge().getConfig().getStartPath(),
                    getBridge().getLocalUrl(),
                    webView.getUrl()
                );
            }
        });
        installDittoSidebarGestureExclusion();
    }

    @Override
    public void onPause() {
        dittoActivityResumed = false;
        super.onPause();
        if (
            dittoLiveAudioSessionActive &&
            getBridge() != null &&
            getBridge().getWebView() != null
        ) {
            // Keep WebView timers and Web Audio / VAD worklets running while
            // the foreground audio service holds the session alive with screen off.
            getBridge().getWebView().resumeTimers();
            dittoResumedTimersInBackground = true;
        }
    }

    @Override
    public void onDestroy() {
        removeDittoSidebarGestureExclusion();
        if (dittoLiveAudioSessionActive) {
            dittoLiveAudioSessionActive = false;
            try {
                stopService(new Intent(this, DittoLiveAudioService.class));
            } catch (RuntimeException ignored) {
                // Best-effort cleanup on activity teardown.
            }
        }
        super.onDestroy();
    }

    public void setDittoLiveAudioSessionActive(boolean active) {
        dittoLiveAudioSessionActive = active;
        if (getBridge() == null || getBridge().getWebView() == null) {
            return;
        }
        if (active && !dittoActivityResumed) {
            // Session started while already backgrounded; keep WebView timers running.
            getBridge().getWebView().resumeTimers();
            dittoResumedTimersInBackground = true;
        } else if (
            !active &&
            !dittoActivityResumed &&
            dittoResumedTimersInBackground
        ) {
            dittoResumedTimersInBackground = false;
            getBridge().getWebView().pauseTimers();
        }
    }

    public void applyDittoSystemBarTheme(int backgroundColor, boolean darkIcons) {
        dittoSystemBarBackgroundColor = backgroundColor;
        dittoSystemBarDarkIcons = darkIcons;
        applyStoredDittoSystemBarTheme();
    }

    public void applyDittoNavigationSurface(int backgroundColor, boolean darkIcons) {
        dittoNavigationSurfaceColor = backgroundColor | 0xff000000;
        dittoNavigationSurfaceDarkIcons = darkIcons;
        applyStoredDittoNavigationSurface();
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applyStoredDittoSystemBarTheme();
    }

    @Override
    public void onResume() {
        dittoActivityResumed = true;
        dittoResumedTimersInBackground = false;
        super.onResume();
        if (getBridge() != null && getBridge().getWebView() != null) {
            // Ensure WebView timers are always resumed after returning to foreground,
            // including when a background session ended and paused timers earlier.
            getBridge().getWebView().resumeTimers();
        }
        applyStoredDittoSystemBarTheme();
    }

    public void setDittoKeyboardMotionEnabled(boolean enabled) {
        dittoKeyboardMotionEnabled = enabled;
        ViewCompat.requestApplyInsets(findViewById(android.R.id.content));
    }

    private void installDittoNavigationBarInsets() {
        // This is outside the WebView's parent, where DittoSafeArea listens.
        // Reserve the real navigation area before it reaches that or CSS;
        // status-bar/cutout handling stays there.
        View content = findViewById(android.R.id.content);
        TypedValue background = new TypedValue();
        getTheme().resolveAttribute(android.R.attr.colorBackground, background, true);
        content.setBackgroundColor(background.data | 0xff000000);
        Set<WindowInsetsAnimationCompat> imeAnimations = new HashSet<>();
        int[] shownIme = {0};
        int[] targetIme = {0};
        int[] navigationBottom = {0};
        ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
            targetIme[0] = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom;
            Insets navigation = insets.getInsets(WindowInsetsCompat.Type.navigationBars());
            navigationBottom[0] = navigation.bottom;
            Insets tappable = insets.getInsets(WindowInsetsCompat.Type.tappableElement());
            dittoGestureNavigation = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                && navigation.bottom > 0 && tappable.bottom == 0;
            view.setPadding(navigation.left, 0, navigation.right, navigation.bottom);
            applyStoredDittoNavigationSurface();
            if (dittoKeyboardMotionEnabled && imeAnimations.isEmpty()) {
                shownIme[0] = targetIme[0];
                view.post(() -> {
                    if (dittoKeyboardMotionEnabled && imeAnimations.isEmpty()) publishDittoKeyboardMotion(
                        shownIme[0], shownIme[0], navigationBottom[0], null, System.currentTimeMillis());
                });
            }
            if (!dittoKeyboardMotionEnabled) {
                return insets.inset(navigation.left, 0, navigation.right, navigation.bottom);
            }
            // Keep the native viewport stable. Repeated native resizing makes
            // Chromium paint the footer one or more frames behind the IME.
            return new WindowInsetsCompat.Builder(insets.inset(navigation.left, 0, navigation.right, navigation.bottom))
                .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                .setVisible(WindowInsetsCompat.Type.ime(), false)
                .build();
        });
        ViewCompat.setWindowInsetsAnimationCallback(content,
            new WindowInsetsAnimationCompat.Callback(WindowInsetsAnimationCompat.Callback.DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
                @Override
                public void onPrepare(WindowInsetsAnimationCompat animation) {
                    if ((animation.getTypeMask() & WindowInsetsCompat.Type.ime()) != 0) imeAnimations.add(animation);
                }

                @Override
                public WindowInsetsAnimationCompat.BoundsCompat onStart(WindowInsetsAnimationCompat animation,
                    WindowInsetsAnimationCompat.BoundsCompat bounds) {
                    if (dittoKeyboardMotionEnabled && (animation.getTypeMask() & WindowInsetsCompat.Type.ime()) != 0) {
                        // An interactively controlled IME has no fixed duration.
                        if (animation.getDurationMillis() < 0) return bounds;
                        int from = shownIme[0], to = targetIme[0], navigation = navigationBottom[0];
                        // onStart precedes the system animator's first vsync. Use
                        // that frame's clock, not notification/bridge receipt time.
                        Choreographer.getInstance().postFrameCallback(frameTime -> {
                            if (!dittoKeyboardMotionEnabled || !imeAnimations.contains(animation)) return;
                            double startedAt = System.currentTimeMillis()
                                - (System.nanoTime() - frameTime) / 1_000_000.0;
                            publishDittoKeyboardMotion(from, to, navigation, animation, startedAt);
                        });
                    }
                    return bounds;
                }

                @Override
                public WindowInsetsCompat onProgress(WindowInsetsCompat insets,
                    List<WindowInsetsAnimationCompat> runningAnimations) {
                    shownIme[0] = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom;
                    if (!dittoKeyboardMotionEnabled) return insets;
                    for (WindowInsetsAnimationCompat animation : runningAnimations) {
                        if ((animation.getTypeMask() & WindowInsetsCompat.Type.ime()) != 0
                            && animation.getDurationMillis() < 0) {
                            publishDittoKeyboardMotion(shownIme[0], shownIme[0], navigationBottom[0],
                                null, System.currentTimeMillis());
                            break;
                        }
                    }
                    return new WindowInsetsCompat.Builder(insets)
                        .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                        .setVisible(WindowInsetsCompat.Type.ime(), false).build();
                }

                @Override
                public void onEnd(WindowInsetsAnimationCompat animation) {
                    if (imeAnimations.remove(animation) && imeAnimations.isEmpty()) ViewCompat.requestApplyInsets(content);
                }
            });
        ViewCompat.requestApplyInsets(content);
    }

    private void publishDittoKeyboardMotion(int fromIme, int toIme, int navigation,
        WindowInsetsAnimationCompat animation, double startedAt) {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        View web = getBridge().getWebView();
        if (web.getHeight() <= 0) return;
        long duration = animation == null ? 0 : Math.max(0, animation.getDurationMillis());
        JSONArray heights = new JSONArray();
        try {
            for (int i = 0; i <= (duration > 0 ? 120 : 0); i++) {
                float fraction = duration > 0 ? i / 120f : 1;
                if (animation != null && animation.getInterpolator() != null) fraction = animation.getInterpolator().getInterpolation(fraction);
                heights.put(web.getHeight() - Math.max(0, fromIme + (toIme - fromIme) * fraction - navigation));
            }
            JSONObject payload = new JSONObject()
                .put("width", web.getWidth()).put("height", web.getHeight())
                .put("heights", heights).put("duration", duration)
                .put("startedAt", startedAt);
            getBridge().getWebView().evaluateJavascript("window.__dittoKeyboardMotion=" + payload +
                ";window.dispatchEvent(new Event('ditto:native-keyboard-motion'))", null);
        } catch (org.json.JSONException error) {
            android.util.Log.e("DittoKeyboard", "Could not publish keyboard animation", error);
        }
    }

    private void installDittoSidebarGestureExclusion() {
        if (
            Build.VERSION.SDK_INT < Build.VERSION_CODES.Q ||
            getBridge() == null ||
            getBridge().getWebView() == null
        ) {
            return;
        }

        View webView = getBridge().getWebView();
        dittoSidebarGestureExclusionView = webView;
        webView.addOnLayoutChangeListener(
            dittoSidebarGestureExclusionLayoutListener
        );
        webView.post(() -> applyDittoSidebarGestureExclusion(webView));
    }

    private void applyDittoSidebarGestureExclusion(View view) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            return;
        }

        float density = getResources().getDisplayMetrics().density;
        int viewWidthDp = Math.round(view.getWidth() / density);
        if (
            view.getHeight() <= 0 ||
            viewWidthDp > DITTO_MOBILE_LAYOUT_MAX_WIDTH_DP
        ) {
            view.setSystemGestureExclusionRects(Collections.emptyList());
            return;
        }

        int exclusionWidth = Math.min(
            view.getWidth(),
            Math.round(DITTO_SIDEBAR_GESTURE_EXCLUSION_WIDTH_DP * density)
        );
        int exclusionHeight = Math.min(
            view.getHeight(),
            Math.round(DITTO_SIDEBAR_GESTURE_EXCLUSION_HEIGHT_DP * density)
        );
        int exclusionTop = Math.max(0, (view.getHeight() - exclusionHeight) / 2);

        view.setSystemGestureExclusionRects(
            Collections.singletonList(
                new Rect(
                    0,
                    exclusionTop,
                    exclusionWidth,
                    exclusionTop + exclusionHeight
                )
            )
        );
    }

    private void removeDittoSidebarGestureExclusion() {
        View view = dittoSidebarGestureExclusionView;
        if (view == null) {
            return;
        }

        view.removeOnLayoutChangeListener(
            dittoSidebarGestureExclusionLayoutListener
        );
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            view.setSystemGestureExclusionRects(Collections.emptyList());
        }
        dittoSidebarGestureExclusionView = null;
    }

    @SuppressWarnings("deprecation")
    private void applyStoredDittoSystemBarTheme() {
        if (dittoSystemBarBackgroundColor == null) {
            return;
        }

        Window window = getWindow();
        View decorView = window.getDecorView();
        decorView.setBackgroundColor(dittoSystemBarBackgroundColor);

        if (getBridge() != null && getBridge().getWebView() != null) {
            View webView = getBridge().getWebView();
            webView.setBackgroundColor(dittoSystemBarBackgroundColor);
            if (webView.getParent() instanceof View) {
                ((View) webView.getParent()).setBackgroundColor(
                    dittoSystemBarBackgroundColor
                );
            }
        }

        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(window, decorView);
        controller.setAppearanceLightStatusBars(dittoSystemBarDarkIcons);
        applyStoredDittoNavigationSurface();
    }

    @SuppressWarnings("deprecation")
    private void applyStoredDittoNavigationSurface() {
        if (dittoSystemBarBackgroundColor == null) return;
        boolean useSurface = dittoGestureNavigation && dittoNavigationSurfaceColor != null;
        int color = useSurface ? dittoNavigationSurfaceColor : dittoSystemBarBackgroundColor;
        boolean darkIcons = useSurface ? dittoNavigationSurfaceDarkIcons : dittoSystemBarDarkIcons;
        Window window = getWindow();
        // Keep the WebView/status background independent of the bottom surface.
        findViewById(android.R.id.content).setBackgroundColor(color);
        window.setNavigationBarColor(color);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.setNavigationBarDividerColor(color);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setNavigationBarContrastEnforced(false);
        }
        WindowCompat.getInsetsController(window, window.getDecorView())
            .setAppearanceLightNavigationBars(darkIcons);
    }
}
