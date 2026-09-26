package ai.omniaura.ditto;

import android.content.res.Configuration;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.View;
import android.view.Window;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsAnimationCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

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
    private View dittoSidebarGestureExclusionView;
    private final View.OnLayoutChangeListener dittoSidebarGestureExclusionLayoutListener =
        (view, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) ->
            applyDittoSidebarGestureExclusion(view);

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(DittoNativeHttpStreamPlugin.class);
        registerPlugin(DittoAppSettingsPlugin.class);
        registerPlugin(DittoSystemBarsPlugin.class);
        super.onCreate(savedInstanceState);
        installDittoNavigationBarInsets();
        installDittoSidebarGestureExclusion();
    }

    @Override
    public void onDestroy() {
        removeDittoSidebarGestureExclusion();
        super.onDestroy();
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
        super.onResume();
        applyStoredDittoSystemBarTheme();
    }

    private void installDittoNavigationBarInsets() {
        // This is outside the WebView's parent, where Capacitor owns its inset
        // listener. Reserve the real navigation area before it reaches either
        // Capacitor or CSS; status-bar/cutout handling stays with Capacitor.
        View content = findViewById(android.R.id.content);
        TypedValue background = new TypedValue();
        getTheme().resolveAttribute(android.R.attr.colorBackground, background, true);
        content.setBackgroundColor(background.data | 0xff000000);
        Set<WindowInsetsAnimationCompat> imeAnimations = new HashSet<>();
        Insets[] displayedIme = {Insets.NONE};
        ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
            // Android dispatches the END insets before the keyboard starts
            // moving. Hold the current IME inset until onProgress supplies the
            // displayed frame, otherwise Capacitor shrinks the WebView early.
            if (imeAnimations.isEmpty()) {
                displayedIme[0] = insets.getInsets(WindowInsetsCompat.Type.ime());
            } else {
                insets = new WindowInsetsCompat.Builder(insets)
                    .setInsets(WindowInsetsCompat.Type.ime(), displayedIme[0])
                    .setVisible(WindowInsetsCompat.Type.ime(), displayedIme[0].bottom > 0)
                    .build();
            }
            Insets navigation = insets.getInsets(WindowInsetsCompat.Type.navigationBars());
            Insets tappable = insets.getInsets(WindowInsetsCompat.Type.tappableElement());
            dittoGestureNavigation = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                && navigation.bottom > 0 && tappable.bottom == 0;
            view.setPadding(navigation.left, 0, navigation.right, navigation.bottom);
            applyStoredDittoNavigationSurface();
            // Also subtract this area from IME insets. Capacitor then reserves
            // only the remaining keyboard height, rather than adding both.
            return insets.inset(navigation.left, 0, navigation.right, navigation.bottom);
        });
        ViewCompat.setWindowInsetsAnimationCallback(content,
            new WindowInsetsAnimationCompat.Callback(WindowInsetsAnimationCompat.Callback.DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
                @Override
                public void onPrepare(WindowInsetsAnimationCompat animation) {
                    if ((animation.getTypeMask() & WindowInsetsCompat.Type.ime()) != 0) {
                        imeAnimations.add(animation);
                    }
                }

                @Override
                public WindowInsetsCompat onProgress(WindowInsetsCompat insets,
                    List<WindowInsetsAnimationCompat> runningAnimations) {
                    if (!imeAnimations.isEmpty()) {
                        displayedIme[0] = insets.getInsets(WindowInsetsCompat.Type.ime());
                        ViewCompat.dispatchApplyWindowInsets(content, insets);
                    }
                    return insets;
                }

                @Override
                public void onEnd(WindowInsetsAnimationCompat animation) {
                    if (imeAnimations.remove(animation) && imeAnimations.isEmpty()) {
                        // Reconcile cancellations, reversals and the last frame.
                        ViewCompat.requestApplyInsets(content);
                    }
                }
            });
        ViewCompat.requestApplyInsets(content);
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
