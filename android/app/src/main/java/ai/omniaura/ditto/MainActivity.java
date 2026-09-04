package ai.omniaura.ditto;

import android.content.res.Configuration;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import java.util.Collections;

public class MainActivity extends BridgeActivity {
    // Android caps Back-gesture exclusion at 200dp per vertical edge. Keep one
    // centered left-edge band for the drawer and preserve Back everywhere else.
    private static final int DITTO_SIDEBAR_GESTURE_EXCLUSION_WIDTH_DP = 24;
    private static final int DITTO_SIDEBAR_GESTURE_EXCLUSION_HEIGHT_DP = 200;
    private static final int DITTO_MOBILE_LAYOUT_MAX_WIDTH_DP = 1023;

    private Integer dittoSystemBarBackgroundColor;
    private boolean dittoSystemBarDarkIcons;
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
        controller.setAppearanceLightNavigationBars(dittoSystemBarDarkIcons);
    }
}
