package ai.omniaura.ditto;

import android.os.Bundle;
import android.content.res.Configuration;
import android.view.View;
import android.view.Window;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private Integer dittoSystemBarBackgroundColor;
    private boolean dittoSystemBarDarkIcons;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(DittoNativeHttpStreamPlugin.class);
        registerPlugin(DittoAppSettingsPlugin.class);
        registerPlugin(DittoSystemBarsPlugin.class);
        super.onCreate(savedInstanceState);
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
