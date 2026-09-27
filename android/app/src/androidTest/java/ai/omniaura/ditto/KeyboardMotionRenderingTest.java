package ai.omniaura.ditto;

import static org.junit.Assert.*;

import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Rect;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.PixelCopy;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.FrameLayout;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsAnimationCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Build simulator assets and cap copy android first. Use a disposable emulator
 * with its software keyboard and animations enabled. No messages are sent.
 * Checking WebView bounds alone misses Chromium rendering/clip delays. */
@RunWith(AndroidJUnit4.class)
public class KeyboardMotionRenderingTest {
    private static String evaluate(ActivityScenario<MainActivity> scenario, String script) throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        String[] result = {null};
        scenario.onActivity(activity -> activity.getBridge().getWebView().evaluateJavascript(script, value -> {
            result[0] = value;
            done.countDown();
        }));
        assertTrue("WebView script completed", done.await(30, TimeUnit.SECONDS));
        return result[0];
    }

    private static String diagnosticSummary(int[] counts) {
        return "progress=" + counts[0] + " requests=" + counts[1] + " copied=" + counts[2]
            + " missingComposer=" + counts[3] + " missingMarker=" + counts[4]
            + " completedAfterAnimation=" + counts[5] + " copyErrors=" + counts[6];
    }

    @Test
    public void renderedComposerFollowsRepeatedOpeningAndClosing() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            SystemClock.sleep(8000);
            long deadline = SystemClock.uptimeMillis() + 90_000;
            while (!"true".equals(evaluate(scenario,
                "!!window.__dittoSimulator && !!document.querySelector('.composer-message-box-row textarea')"))) {
                assertTrue("Build and copy simulator assets before this test", SystemClock.uptimeMillis() < deadline);
                SystemClock.sleep(250);
            }
            evaluate(scenario, "localStorage.setItem('ditto.notifications.ignore-permission-prompt','true');" +
                "for(const b of document.querySelectorAll('button')) if(b.textContent.includes('Ignore forever')) b.click();" +
                "document.activeElement?.blur()");
            SystemClock.sleep(1000);
            List<List<int[]>> frames = new ArrayList<>();
            for (int i = 0; i < 4; i++) frames.add(new ArrayList<>());
            int[] phase = {0};
            // progress, requests, successful copies, missing composer, missing
            // marker, copies completed after animation, failed PixelCopy.
            int[][] diagnostics = new int[4][7];
            Bitmap[] firstCopies = new Bitmap[4];
            boolean[] running = {false}, copying = {false};
            scenario.onActivity(activity -> {
                WebView web = activity.getBridge().getWebView();
                View decor = activity.getWindow().getDecorView();
                View marker = new View(activity);
                marker.setBackgroundColor(Color.GREEN);
                ((ViewGroup) decor).addView(marker, new FrameLayout.LayoutParams(3, 3));
                marker.setTranslationX(decor.getWidth() / 2f - 6);
                ViewCompat.setWindowInsetsAnimationCallback(decor,
                    new WindowInsetsAnimationCompat.Callback(WindowInsetsAnimationCompat.Callback.DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
                        @Override
                        public WindowInsetsCompat onProgress(WindowInsetsCompat insets,
                            List<WindowInsetsAnimationCompat> animations) {
                            running[0] = animations.stream().anyMatch(animation ->
                                (animation.getTypeMask() & WindowInsetsCompat.Type.ime()) != 0);
                            if (running[0]) diagnostics[phase[0]][0]++;
                            int bottom = decor.getHeight() - Math.max(
                                insets.getInsets(WindowInsetsCompat.Type.ime()).bottom,
                                insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom);
                            marker.setTranslationY(bottom - 3);
                            return insets;
                        }
                        @Override
                        public void onEnd(WindowInsetsAnimationCompat animation) {
                            if ((animation.getTypeMask() & WindowInsetsCompat.Type.ime()) != 0) running[0] = false;
                        }
                    });
                web.getViewTreeObserver().addOnPreDrawListener(() -> {
                    if (!running[0] || copying[0]) return true;
                    copying[0] = true;
                    int direction = phase[0], center = decor.getWidth() / 2;
                    diagnostics[direction][1]++;
                    int contentBottom = decor.getHeight() - ViewCompat.getRootWindowInsets(decor)
                        .getInsets(WindowInsetsCompat.Type.navigationBars()).bottom;
                    // A narrow strip avoids slowing the renderer with full-screen
                    // readback. Both positions belong to the SAME surface frame.
                    Bitmap bitmap = Bitmap.createBitmap(7, decor.getHeight(), Bitmap.Config.ARGB_8888);
                    PixelCopy.request(activity.getWindow(), new Rect(center - 6, 0, center + 1, decor.getHeight()), bitmap, result -> {
                        if (result == PixelCopy.SUCCESS) {
                            diagnostics[direction][2]++;
                            if (firstCopies[direction] == null) firstCopies[direction] = bitmap.copy(Bitmap.Config.ARGB_8888, false);
                        } else {
                            diagnostics[direction][6]++;
                            android.util.Log.i("KeyboardMotionTest", "PixelCopy result=" + result);
                        }
                        if (!running[0]) diagnostics[direction][5]++;
                        if (result == PixelCopy.SUCCESS && running[0]) {
                            int composerBottom = -1, markerBottom = -1;
                            // The real app also colors Android's navigation bar from
                            // the composer surface; exclude that separate native area.
                            for (int y = 0; y < contentBottom; y++) {
                                int reference = bitmap.getPixel(1, y);
                                if (Color.green(reference) > 220 && Color.red(reference) < 40 && Color.blue(reference) < 40) markerBottom = y + 1;
                                int color = bitmap.getPixel(6, y);
                                if (Color.red(color) > 220 && Color.blue(color) > 220 && Color.green(color) < 40) composerBottom = y + 1;
                            }
                            if (composerBottom < 0) diagnostics[direction][3]++;
                            if (markerBottom < 0) diagnostics[direction][4]++;
                            if (composerBottom >= 0 && markerBottom >= 0) {
                                frames.get(direction).add(new int[] {composerBottom, markerBottom});
                            }
                        }
                        bitmap.recycle();
                        copying[0] = false;
                    }, new Handler(Looper.getMainLooper()));
                    return true;
                });
            });
            evaluate(scenario, "(() => { const footer=document.querySelector('.v2-mobile-command-region');" +
                "footer.style.setProperty('background','#ff00ff','important');" +
                "window.keyboardProbeInput=document.querySelector('.composer-message-box-row textarea');" +
                "window.keyboardProbeInput.value='Keyboard motion draft';" +
                "window.keyboardProbeInput.dispatchEvent(new Event('input',{bubbles:true})); })()");
            SystemClock.sleep(300);
            for (int direction = 0; direction < 4; direction++) {
                int current = direction;
                scenario.onActivity(activity -> phase[0] = current);
                if (direction % 2 == 0) evaluate(scenario, "window.keyboardProbeInput.focus({preventScroll:true})");
                scenario.onActivity(activity -> {
                    WebView web = activity.getBridge().getWebView();
                    if (current % 2 == 0) WindowCompat.getInsetsController(activity.getWindow(), web).show(WindowInsetsCompat.Type.ime());
                    else WindowCompat.getInsetsController(activity.getWindow(), web).hide(WindowInsetsCompat.Type.ime());
                });
                SystemClock.sleep(1200);
                assertEquals("Focused draft node survives transition " + direction, "true", evaluate(scenario,
                    "document.activeElement===window.keyboardProbeInput && " +
                    "document.querySelector('.composer-message-box-row textarea')===window.keyboardProbeInput && " +
                    "window.keyboardProbeInput.value==='Keyboard motion draft'"));
            }
            File evidence = new File(androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
                .getTargetContext().getExternalFilesDir(null), "native-keyboard");
            assertTrue("Keyboard evidence directory must exist", evidence.isDirectory() || evidence.mkdirs());
            for (int direction = 0; direction < 4; direction++) {
                android.util.Log.i("KeyboardMotionTest", "transition=" + direction + " "
                    + diagnosticSummary(diagnostics[direction]) + " validFrames=" + frames.get(direction).size());
                if (firstCopies[direction] != null) {
                    try (FileOutputStream output = new FileOutputStream(new File(evidence, "first-copy-" + direction + ".png"))) {
                        firstCopies[direction].compress(Bitmap.CompressFormat.PNG, 100, output);
                    }
                    firstCopies[direction].recycle();
                }
            }
            if (frames.stream().anyMatch(samples -> samples.size() < 8)) {
                Bitmap screenshot = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
                    .getUiAutomation().takeScreenshot();
                if (screenshot != null) {
                    try (FileOutputStream output = new FileOutputStream(new File(evidence, "insufficient-frames.png"))) {
                        screenshot.compress(Bitmap.CompressFormat.PNG, 100, output);
                    }
                    screenshot.recycle();
                }
            }
            android.util.Log.i("KeyboardMotionTest", "settledDOM=" + evaluate(scenario,
                "JSON.stringify({footer:document.querySelector('.v2-mobile-command-region')?.getBoundingClientRect().toJSON()," +
                "background:getComputedStyle(document.querySelector('.v2-mobile-command-region')).backgroundColor," +
                "viewport:visualViewport.height,innerHeight})"));
            for (int direction = 0; direction < 4; direction++) {
                List<int[]> samples = frames.get(direction);
                assertTrue("Actual rendered samples for transition " + direction + ": " + samples.size() + " (" + diagnosticSummary(diagnostics[direction]) + ")", samples.size() >= 8);
                assertTrue("A docked keyboard must traverse the screen",
                    Math.abs(samples.get(0)[1] - samples.get(samples.size() - 1)[1]) > 400);
                int maxError = 0;
                for (int i = 0; i < samples.size(); i++) {
                    // Independent native/browser compositors can present one
                    // vsync apart; sustained trailing or a clipped footer cannot.
                    int previous = samples.get(Math.max(0, i - 1))[1];
                    int next = samples.get(Math.min(samples.size() - 1, i + 1))[1];
                    int actual = samples.get(i)[0];
                    int error = Math.max(Math.min(previous, next) - actual, actual - Math.max(previous, next));
                    maxError = Math.max(maxError, error);
                    if (error > 8) android.util.Log.i("KeyboardMotionTest", "frame="+i+" composer="+actual+" native="+samples.get(i)[1]+" previous="+previous+" next="+next);
                }
                android.util.Log.i("KeyboardMotionTest", "transition=" + direction + " frames=" + samples.size() + " excessGap=" + maxError);
                assertTrue("Composer trails keyboard by more than one frame: transition " + direction + ", excess " + maxError + "px", maxError <= 8);
            }
        }
    }
}
