package ai.omniaura.ditto;

import static org.junit.Assert.*;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.os.SystemClock;
import android.view.View;
import android.webkit.WebView;
import android.view.inputmethod.InputMethodManager;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.getcapacitor.WebViewListener;
import java.io.File;
import java.io.FileOutputStream;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Run on an emulator in gesture and three-button modes, portrait and landscape. */
@RunWith(AndroidJUnit4.class)
public class NavigationBarInsetsTest {
    @Test
    public void navigationAreaIsOutsideWebViewAndOpaque() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            NativeTestGeometry.awaitExpectedRotation(scenario);
            // Wait on native load completion: evaluating during a navigation
            // can lose its callback, and cold CI startup can exceed two seconds.
            CountDownLatch initialPage = new CountDownLatch(1);
            scenario.onActivity(activity -> {
                activity.getBridge().addWebViewListener(new WebViewListener() {
                    @Override
                    public void onPageLoaded(WebView webView) { initialPage.countDown(); }
                });
                WebView webView = activity.getBridge().getWebView();
                if (webView.getUrl() != null && webView.getProgress() == 100) initialPage.countDown();
            });
            assertTrue("Initial Capacitor navigation must finish", initialPage.await(90, TimeUnit.SECONDS));
            // onPageLoaded precedes the simulator's lazy imports and fonts.
            // Replacing that document while Chromium is still bootstrapping it
            // can abort its outstanding resource requests mid-initialization.
            long appDeadline = SystemClock.uptimeMillis() + 90_000;
            boolean appReady = false;
            while (!appReady && SystemClock.uptimeMillis() < appDeadline) {
                CountDownLatch checked = new CountDownLatch(1);
                boolean[] result = {false};
                scenario.onActivity(activity -> activity.getBridge().getWebView().evaluateJavascript(
                    "!!window.__dittoSimulator && !!document.querySelector('.composer-message-box-row textarea') && document.fonts.status === 'loaded'",
                    value -> { result[0] = "true".equals(value); checked.countDown(); }
                ));
                assertTrue("Simulator readiness script must complete", checked.await(10, TimeUnit.SECONDS));
                appReady = result[0];
                if (!appReady) SystemClock.sleep(100);
            }
            assertTrue("Simulator and fonts must finish loading before fixture navigation", appReady);
            android.util.Log.i("NavigationInsetsTest", "Simulator ready; navigating to native inset fixture");
            // Exercise the real activity/inset bridge with viewport-fit=cover,
            // without the app's asynchronous theme observer racing the colors
            // this native API test sets directly. The separate rendering test
            // runs the full app and its real composer during keyboard motion.
            CountDownLatch fixturePage = new CountDownLatch(1);
            scenario.onActivity(activity -> {
                activity.getBridge().addWebViewListener(new WebViewListener() {
                    @Override
                    public void onPageLoaded(WebView webView) { fixturePage.countDown(); }
                });
                activity.getBridge().getWebView().loadDataWithBaseURL(
                    "https://localhost/native-insets-fixture",
                    "<!doctype html><html><head><meta name='viewport' content='width=device-width,initial-scale=1,viewport-fit=cover'>"
                        + "<style>html,body{margin:0;height:100%;background:white}</style></head><body id='native-insets-fixture'></body></html>",
                    "text/html", "UTF-8", null);
            });
            assertTrue("Native inset fixture must finish navigating", fixturePage.await(30, TimeUnit.SECONDS));
            android.util.Log.i("NavigationInsetsTest", "Native inset fixture navigation completed");
            // Capacitor first detects viewport-fit=cover after the document loads.
            // Measuring before that would falsely pass its initial fitted layout.
            CountDownLatch ready = new CountDownLatch(1);
            boolean[] loaded = {false};
            scenario.onActivity(activity -> activity.getBridge().getWebView().evaluateJavascript(
                "document.readyState === 'complete' && !!document.querySelector('meta[name=viewport]') && !!document.getElementById('native-insets-fixture')",
                value -> { loaded[0] = "true".equals(value); ready.countDown(); }
            ));
            assertTrue("Loaded fixture must answer JavaScript", ready.await(10, TimeUnit.SECONDS));
            assertTrue("Viewport-fit fixture must load before testing insets", loaded[0]);
            SystemClock.sleep(1000);

            int color = Color.rgb(27, 54, 81);
            int[] sample = new int[2];
            scenario.onActivity(activity -> {
                activity.applyDittoSystemBarTheme(color, false);
                activity.applyDittoNavigationSurface(color, false);
                View decor = activity.getWindow().getDecorView();
                Insets nav = ViewCompat.getRootWindowInsets(decor).getInsets(WindowInsetsCompat.Type.navigationBars());
                WebView webView = activity.getBridge().getWebView();
                int[] location = new int[2];
                webView.getLocationOnScreen(location);
                assertTrue("Emulator must expose a navigation bar", nav.bottom + nav.left + nav.right > 0);
                assertEquals("WebView ends exactly above navigation, with no double inset",
                    decor.getHeight() - nav.bottom, location[1] + webView.getHeight());
                assertTrue("WebView must avoid left navigation", location[0] >= nav.left);
                assertTrue("WebView must avoid right navigation", location[0] + webView.getWidth() <= decor.getWidth() - nav.right);
                sample[0] = nav.right > 0 ? decor.getWidth() - nav.right / 2 : (nav.left > 0 ? nav.left / 2 : 10);
                sample[1] = nav.bottom > 0 ? decor.getHeight() - nav.bottom / 2 : 10;
            });
            InstrumentationRegistry.getInstrumentation().waitForIdleSync();
            SystemClock.sleep(200);
            Bitmap screenshot = InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot();
            assertNotNull(screenshot);
            saveScreenshot(screenshot, "initial-theme.png");
            assertEquals("Navigation protection is opaque and matches the selected theme", color, screenshot.getPixel(sample[0], sample[1]));
            screenshot.recycle();

            // A contrasting bottom surface must affect gestures only, and must
            // survive a later theme sync without recoloring the status bar.
            int surfaceColor = Color.rgb(232, 245, 237);
            boolean[] gesture = {false};
            scenario.onActivity(activity -> {
                WindowInsetsCompat insets = ViewCompat.getRootWindowInsets(activity.getWindow().getDecorView());
                gesture[0] = insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom > 0
                    && insets.getInsets(WindowInsetsCompat.Type.tappableElement()).bottom == 0;
                activity.applyDittoNavigationSurface(surfaceColor, true);
                activity.applyDittoSystemBarTheme(color, false);
                assertFalse("Bottom surface must not change status icons",
                    WindowCompat.getInsetsController(activity.getWindow(), activity.getWindow().getDecorView())
                        .isAppearanceLightStatusBars());
                assertEquals("Navigation icons follow their own background", gesture[0],
                    WindowCompat.getInsetsController(activity.getWindow(), activity.getWindow().getDecorView())
                        .isAppearanceLightNavigationBars());
            });
            SystemClock.sleep(200);
            screenshot = InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot();
            assertNotNull(screenshot);
            saveScreenshot(screenshot, "contrasting-surface.png");
            assertEquals("Gesture navigation follows the surface; buttons retain the page color",
                gesture[0] ? surfaceColor : color, screenshot.getPixel(sample[0], sample[1]));
            screenshot.recycle();

            CountDownLatch safeArea = new CountDownLatch(1);
            String[] bottom = {null};
            scenario.onActivity(activity -> activity.getBridge().getWebView().evaluateJavascript(
                "(() => { const probe = document.createElement('div'); probe.style.paddingBottom = 'env(safe-area-inset-bottom)'; document.body.append(probe); const bottom = getComputedStyle(probe).paddingBottom; probe.remove(); return bottom; })()",
                value -> { bottom[0] = value; safeArea.countDown(); }
            ));
            assertTrue(safeArea.await(2, TimeUnit.SECONDS));
            assertEquals("CSS must not reserve the navigation inset again", "\"0px\"", bottom[0]);

            scenario.onActivity(activity -> {
                WebView webView = activity.getBridge().getWebView();
                webView.requestFocus();
                webView.evaluateJavascript("(() => { const input = document.createElement('input'); input.id = 'native-inset-test'; input.style.cssText = 'position:fixed;bottom:0;left:0;width:100%;font-size:16px;z-index:999999'; document.body.append(input); input.focus(); })()", null);
            });
            SystemClock.sleep(200);
            scenario.onActivity(activity -> ((InputMethodManager) activity.getSystemService(Context.INPUT_METHOD_SERVICE))
                .showSoftInput(activity.getBridge().getWebView(), InputMethodManager.SHOW_IMPLICIT));
            waitForKeyboard(scenario, true);
            assertKeyboardBounds(scenario);
            scenario.onActivity(activity -> WindowCompat.getInsetsController(activity.getWindow(), activity.getWindow().getDecorView())
                .hide(WindowInsetsCompat.Type.ime()));
            waitForKeyboard(scenario, false);
            assertKeyboardBounds(scenario);
            // If Android reports no visible navigation area, reclaim the space.
            scenario.onActivity(activity -> WindowCompat.getInsetsController(activity.getWindow(), activity.getWindow().getDecorView())
                .hide(WindowInsetsCompat.Type.navigationBars()));
            SystemClock.sleep(500);
            assertNavigationVisible(scenario, false);
            assertKeyboardBounds(scenario);
            scenario.onActivity(activity -> WindowCompat.getInsetsController(activity.getWindow(), activity.getWindow().getDecorView())
                .show(WindowInsetsCompat.Type.navigationBars()));
            SystemClock.sleep(500);
            assertNavigationVisible(scenario, true);
            assertKeyboardBounds(scenario);
        }
    }
    private static void saveScreenshot(Bitmap screenshot, String name) throws Exception {
        File directory = new File(InstrumentationRegistry.getInstrumentation().getTargetContext()
            .getExternalFilesDir(null), "native-navigation");
        assertTrue("Screenshot evidence directory must exist", directory.isDirectory() || directory.mkdirs());
        try (FileOutputStream output = new FileOutputStream(new File(directory, name))) {
            assertTrue("Screenshot evidence must be written", screenshot.compress(Bitmap.CompressFormat.PNG, 100, output));
        }
    }

    private static void assertNavigationVisible(ActivityScenario<MainActivity> scenario, boolean expected) {
        scenario.onActivity(activity -> assertEquals("Navigation visibility", expected,
            ViewCompat.getRootWindowInsets(activity.getWindow().getDecorView())
                .isVisible(WindowInsetsCompat.Type.navigationBars())));
    }

    private static void waitForKeyboard(ActivityScenario<MainActivity> scenario, boolean visible) {
        boolean[] matches = {false};
        for (int attempt = 0; attempt < 100 && !matches[0]; attempt++) {
            scenario.onActivity(activity -> matches[0] = ViewCompat.getRootWindowInsets(activity.getWindow().getDecorView())
                .isVisible(WindowInsetsCompat.Type.ime()) == visible);
            if (!matches[0]) SystemClock.sleep(100);
        }
        assertTrue("Keyboard visibility must become " + visible, matches[0]);
        SystemClock.sleep(300);
    }

    private static void assertKeyboardBounds(ActivityScenario<MainActivity> scenario) {
        scenario.onActivity(activity -> {
            View decor = activity.getWindow().getDecorView();
            WindowInsetsCompat insets = ViewCompat.getRootWindowInsets(decor);
            Insets keyboard = insets.getInsets(WindowInsetsCompat.Type.ime());
            Insets navigation = insets.getInsets(WindowInsetsCompat.Type.navigationBars());
            WebView webView = activity.getBridge().getWebView();
            int[] position = new int[2];
            webView.getLocationOnScreen(position);
            assertEquals("Keyboard and navigation protection must not stack",
                decor.getHeight() - Math.max(keyboard.bottom, navigation.bottom), position[1] + webView.getHeight());
        });
    }

}
