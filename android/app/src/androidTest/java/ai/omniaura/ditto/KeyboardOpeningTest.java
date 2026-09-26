package ai.omniaura.ditto;

import static org.junit.Assert.*;

import android.content.Context;
import android.os.SystemClock;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.webkit.WebView;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsAnimationCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Run on an emulator with a docked software keyboard and animations enabled. */
@RunWith(AndroidJUnit4.class)
public class KeyboardOpeningTest {
    @Test
    public void webViewFollowsOpeningKeyboardInsteadOfJumpingToEnd() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            SystemClock.sleep(2500);
            CountDownLatch focused = new CountDownLatch(1);
            int[] samples = {0};
            int[] maxGap = {0};
            int[] expectedBottom = {-1};
            boolean[] running = {false};
            scenario.onActivity(activity -> {
                WebView web = activity.getBridge().getWebView();
                View decor = activity.getWindow().getDecorView();
                ViewCompat.setWindowInsetsAnimationCallback(web,
                    new WindowInsetsAnimationCompat.Callback(WindowInsetsAnimationCompat.Callback.DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
                        @Override
                        public WindowInsetsCompat onProgress(WindowInsetsCompat insets,
                            List<WindowInsetsAnimationCompat> animations) {
                            running[0] = animations.stream().anyMatch(animation ->
                                (animation.getTypeMask() & WindowInsetsCompat.Type.ime()) != 0);
                            if (running[0]) {
                                int bottom = Math.max(
                                    insets.getInsets(WindowInsetsCompat.Type.ime()).bottom,
                                    insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom);
                                expectedBottom[0] = decor.getHeight() - bottom;
                            }
                            return insets;
                        }
                        @Override
                        public void onEnd(WindowInsetsAnimationCompat animation) {
                            if ((animation.getTypeMask() & WindowInsetsCompat.Type.ime()) != 0) running[0] = false;
                        }
                    });
                web.getViewTreeObserver().addOnPreDrawListener(() -> {
                    if (running[0] && expectedBottom[0] >= 0) {
                        int[] position = new int[2];
                        web.getLocationOnScreen(position);
                        samples[0]++;
                        maxGap[0] = Math.max(maxGap[0], Math.abs(expectedBottom[0] - position[1] - web.getHeight()));
                    }
                    return true;
                });
                web.requestFocus();
                // A standalone field exercises the real native inset pipeline
                // without requiring a login or sending anything to a backend.
                web.evaluateJavascript("(() => { const input = document.createElement('textarea'); input.style.cssText = 'position:fixed;bottom:0;left:0;font-size:16px'; document.body.append(input); input.focus(); })()",
                    value -> focused.countDown());
            });
            assertTrue("Input must receive focus", focused.await(5, TimeUnit.SECONDS));
            scenario.onActivity(activity -> ((InputMethodManager) activity.getSystemService(Context.INPUT_METHOD_SERVICE))
                .showSoftInput(activity.getBridge().getWebView(), InputMethodManager.SHOW_IMPLICIT));
            SystemClock.sleep(1500);
            scenario.onActivity(activity -> {
                assertTrue("A docked IME must open", ViewCompat.getRootWindowInsets(activity.getWindow().getDecorView())
                    .getInsets(WindowInsetsCompat.Type.ime()).bottom > 100);
                assertTrue("Must observe intermediate native animation frames", samples[0] >= 3);
                assertTrue("WebView must follow IME on every frame; maximum gap was " + maxGap[0] + "px", maxGap[0] <= 3);
            });
        }
    }
}
