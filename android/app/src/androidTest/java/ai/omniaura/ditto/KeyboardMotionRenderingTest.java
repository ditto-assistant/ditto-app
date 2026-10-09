package ai.omniaura.ditto;

import static org.junit.Assert.*;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Rect;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.SystemClock;
import android.view.PixelCopy;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.InputMethodManager;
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
import java.util.Comparator;
import java.util.HashSet;
import java.util.Set;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;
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
            + " completedAfterAnimation=" + counts[5] + " copyErrors=" + counts[6]
            + " capacitySkips=" + counts[7] + " sameFrameSkips=" + counts[8];
    }

    private static int nativeKeyboardBoundary(MainActivity activity) {
        View decor = activity.getWindow().getDecorView();
        WindowInsetsCompat insets = ViewCompat.getRootWindowInsets(decor);
        return decor.getHeight() - Math.max(insets.getInsets(WindowInsetsCompat.Type.ime()).bottom,
            insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom);
    }

    private static int[] readRenderedFrame(Bitmap bitmap, int contentBottom) {
        return readRenderedFrame(bitmap, contentBottom, new int[bitmap.getWidth() * bitmap.getHeight()]);
    }

    private static int[] readRenderedFrame(Bitmap bitmap, int contentBottom, int[] pixels) {
        int composer = -1, marker = -1, source = -1, width = bitmap.getWidth();
        // Moving captures reuse this scratch buffer on the readback worker.
        bitmap.getPixels(pixels, 0, width, 0, 0, width, bitmap.getHeight());
        // Exclude the separate native navigation area, which also uses the
        // composer color. Both measured positions come from this one bitmap.
        for (int y = 0; y < contentBottom; y++) {
            int reference = pixels[y * width + 1];
            if (Color.green(reference) > 220 && Color.red(reference) < 32 && Color.blue(reference) < 32) {
                marker = y + 1;
                source = Color.red(reference) | (Color.blue(reference) << 5);
            }
            int color = pixels[y * width + 6];
            if (Color.red(color) > 220 && Color.blue(color) > 220 && Color.green(color) < 40) composer = y + 1;
        }
        return new int[] {composer, marker, source};
    }

    private static int[] captureRenderedFrame(ActivityScenario<MainActivity> scenario) throws Exception {
        CountDownLatch copied = new CountDownLatch(1);
        int[][] frame = {null};
        int[] status = {-1};
        scenario.onActivity(activity -> {
            View decor = activity.getWindow().getDecorView();
            int center = decor.getWidth() / 2;
            int contentBottom = decor.getHeight() - ViewCompat.getRootWindowInsets(decor)
                .getInsets(WindowInsetsCompat.Type.navigationBars()).bottom;
            Bitmap bitmap = Bitmap.createBitmap(7, decor.getHeight(), Bitmap.Config.ARGB_8888);
            PixelCopy.request(activity.getWindow(), new Rect(center - 6, 0, center + 1, decor.getHeight()), bitmap, result -> {
                status[0] = result;
                if (result == PixelCopy.SUCCESS) frame[0] = readRenderedFrame(bitmap, contentBottom);
                bitmap.recycle();
                copied.countDown();
            }, new Handler(Looper.getMainLooper()));
        });
        assertTrue("Settled PixelCopy must complete", copied.await(5, TimeUnit.SECONDS));
        assertEquals("Settled PixelCopy must succeed", PixelCopy.SUCCESS, status[0]);
        return frame[0];
    }

    /** Bounded observer work: never allocate or decode a strip on an animation vsync. */
    private static final class FrameCopies implements AutoCloseable {
        private static final class Buffer {
            final Bitmap bitmap;
            final int[] pixels;
            boolean busy; // Main looper owns slot admission/release.
            Buffer(int height) {
                bitmap = Bitmap.createBitmap(7, height, Bitmap.Config.ARGB_8888);
                pixels = new int[7 * height];
            }
        }
        private static final class Result {
            int status;
            int[] decoded;
            long completedAt, decodedAt;
            Throwable error;
        }
        private final HandlerThread thread = new HandlerThread("KeyboardFrameCopies");
        private final Handler main = new Handler(Looper.getMainLooper());
        private final Handler worker;
        private final AtomicBoolean closing = new AtomicBoolean();
        private final AtomicInteger pending = new AtomicInteger();
        private final Object drained = new Object();
        // The worker writes before posting completion to main. The existing
        // inFlight/onActivity handshake finishes before phase artifact reads;
        // close drains any remaining work only after those reads (or on failure).
        final Bitmap[] firstCopies = new Bitmap[4];
        private final Buffer[] buffers = new Buffer[3];
        Throwable failure; // Main looper publishes decode failures before decrementing inFlight.

        FrameCopies() {
            thread.start();
            worker = new Handler(thread.getLooper());
        }
        void initialize(int height) {
            for (int i = 0; i < buffers.length; i++) buffers[i] = new Buffer(height);
        }
        Buffer acquire() {
            if (closing.get()) return null;
            for (Buffer buffer : buffers) {
                if (!buffer.busy) { buffer.busy = true; return buffer; }
            }
            return null;
        }
        void request(android.view.Window window, Rect rect, Buffer buffer, int contentBottom,
            int direction, Consumer<Result> completed) {
            pending.incrementAndGet();
            // PixelCopy scales into the destination dimensions. A resize must
            // fail explicitly rather than reinterpret the fixed marker geometry.
            if (buffer.bitmap.getWidth() != rect.width() || buffer.bitmap.getHeight() != rect.height()) {
                Result rejected = new Result();
                rejected.status = PixelCopy.ERROR_DESTINATION_INVALID;
                rejected.error = new AssertionError("Frame-copy geometry changed: source "
                    + rect.width() + "x" + rect.height() + ", buffer "
                    + buffer.bitmap.getWidth() + "x" + buffer.bitmap.getHeight());
                rejected.completedAt = rejected.decodedAt = SystemClock.uptimeMillis();
                failure = rejected.error;
                try { completed.accept(rejected); } finally { release(buffer); }
                return;
            }
            try {
                PixelCopy.request(window, rect, buffer.bitmap, status -> {
                    Result result = new Result();
                    result.status = status;
                    result.completedAt = SystemClock.uptimeMillis();
                    try {
                        if (status == PixelCopy.SUCCESS) {
                            if (firstCopies[direction] == null)
                                firstCopies[direction] = buffer.bitmap.copy(Bitmap.Config.ARGB_8888, false);
                            result.decoded = readRenderedFrame(buffer.bitmap, contentBottom, buffer.pixels);
                        }
                    } catch (Throwable error) { result.error = error; }
                    result.decodedAt = SystemClock.uptimeMillis();
                    main.post(() -> {
                        try {
                            if (result.error != null) failure = result.error;
                            completed.accept(result);
                        } finally { release(buffer); }
                    });
                }, worker);
            } catch (RuntimeException error) { release(buffer); throw error; }
        }
        private void release(Buffer buffer) {
            buffer.busy = false;
            synchronized (drained) { pending.decrementAndGet(); drained.notifyAll(); }
        }
        @Override public void close() throws Exception {
            closing.set(true);
            long deadline = SystemClock.uptimeMillis() + 5_000;
            try {
                synchronized (drained) {
                    while (pending.get() != 0 && SystemClock.uptimeMillis() < deadline)
                        drained.wait(Math.max(1, deadline - SystemClock.uptimeMillis()));
                }
                assertEquals("All frame-copy evidence must drain before cleanup", 0, pending.get());
            } finally {
                thread.quitSafely();
                thread.join(5_000);
                // Never recycle a buffer that a late native copy still owns.
                if (pending.get() == 0) {
                    for (Buffer buffer : buffers)
                        if (buffer != null && !buffer.bitmap.isRecycled()) buffer.bitmap.recycle();
                    for (Bitmap bitmap : firstCopies)
                        if (bitmap != null && !bitmap.isRecycled()) bitmap.recycle();
                }
                assertFalse("Frame-copy worker must terminate within its cleanup deadline", thread.isAlive());
            }
        }
    }

    @Test
    public void renderedComposerFollowsRepeatedOpeningAndClosing() throws Exception {
        try (FrameCopies copies = new FrameCopies();
            ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            NativeTestGeometry.awaitExpectedRotation(scenario);
            int[] alignmentTolerance = {0};
            scenario.onActivity(activity -> {
                float density = activity.getResources().getDisplayMetrics().density;
                // The original Pixel 5 allows 8 physical pixels at 440dpi.
                // Preserve that logical tolerance at other display densities,
                // rounding down so reduced software-GPU resolution is no looser.
                alignmentTolerance[0] = (int) Math.floor(8 * density / 2.75f);
                assertTrue("Emulator density must support a pixel alignment assertion", alignmentTolerance[0] > 0);
                android.util.Log.i("KeyboardMotionTest", "density=" + density + " alignmentTolerance=" + alignmentTolerance[0]);
            });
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
            List<Set<Integer>> capturedFrames = new ArrayList<>();
            List<List<long[]>> nativeTimings = new ArrayList<>(), copyTimings = new ArrayList<>();
            for (int i = 0; i < 4; i++) {
                frames.add(new ArrayList<>());
                capturedFrames.add(new HashSet<>());
                nativeTimings.add(new ArrayList<>());
                copyTimings.add(new ArrayList<>());
            }
            // Optional negative control: prove that losing the real native->web
            // motion event fails the same rendered alignment test.
            if ("true".equals(androidx.test.platform.app.InstrumentationRegistry.getArguments()
                .getString("disableKeyboardMotion"))) {
                assertEquals("Negative control blocks native motion payloads", "true", evaluate(scenario,
                    "Object.defineProperty(window,'__dittoKeyboardMotion',{configurable:true,get:()=>undefined,set:()=>{}}); window.__dittoKeyboardMotion===undefined"));
                android.util.Log.i("KeyboardMotionTest", "NEGATIVE_CONTROL native keyboard motion payloads disabled");
            }
            int[] phase = {0};
            // progress, requests, successful copies, missing composer, missing
            // marker, copies completed after animation, failed PixelCopy,
            // capacity skips, repeated source-frame skips.
            int[][] diagnostics = new int[4][9];
            Bitmap[] firstCopies = copies.firstCopies;
            boolean[] running = {false};
            int[] inFlight = {0}, nativeFrame = {0}, lastRequestedFrame = {-1};
            int[] ended = new int[4];
            int[][] expectedBounds = new int[4][3];
            View[] markerView = {null};
            scenario.onActivity(activity -> {
                WebView web = activity.getBridge().getWebView();
                View decor = activity.getWindow().getDecorView();
                copies.initialize(decor.getHeight());
                View marker = new View(activity);
                markerView[0] = marker;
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
                            if (running[0]) {
                                diagnostics[phase[0]][0]++;
                                nativeFrame[0]++;
                                nativeTimings.get(phase[0]).add(new long[] {nativeFrame[0], SystemClock.uptimeMillis(),
                                    insets.getInsets(WindowInsetsCompat.Type.ime()).bottom});
                                assertTrue("Native source frame ID must fit marker", nativeFrame[0] < 1024);
                                // Encode the source frame in the marker's red/blue
                                // channels while retaining the green reference.
                                marker.setBackgroundColor(Color.rgb(nativeFrame[0] & 31, 255, nativeFrame[0] >> 5));
                            }
                            int bottom = decor.getHeight() - Math.max(
                                insets.getInsets(WindowInsetsCompat.Type.ime()).bottom,
                                insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom);
                            marker.setTranslationY(bottom - 3);
                            return insets;
                        }
                        @Override
                        public void onEnd(WindowInsetsAnimationCompat animation) {
                            if ((animation.getTypeMask() & WindowInsetsCompat.Type.ime()) != 0) {
                                running[0] = false;
                                ended[phase[0]]++;
                                expectedBounds[phase[0]][2] = nativeKeyboardBoundary(activity);
                                // Late callbacks may still contain a valid moving
                                // source frame, but newly settled frames must not.
                                marker.setBackgroundColor(Color.TRANSPARENT);
                            }
                        }
                    });
                web.getViewTreeObserver().addOnPreDrawListener(() -> {
                    if (!running[0]) return true;
                    if (inFlight[0] >= 3) { diagnostics[phase[0]][7]++; return true; }
                    if (lastRequestedFrame[0] == nativeFrame[0]) { diagnostics[phase[0]][8]++; return true; }
                    FrameCopies.Buffer buffer = copies.acquire();
                    if (buffer == null) return true;
                    lastRequestedFrame[0] = nativeFrame[0];
                    inFlight[0]++;
                    int requestedFrame = nativeFrame[0];
                    long requestedAt = SystemClock.uptimeMillis();
                    int direction = phase[0], center = decor.getWidth() / 2;
                    diagnostics[direction][1]++;
                    int contentBottom = decor.getHeight() - ViewCompat.getRootWindowInsets(decor)
                        .getInsets(WindowInsetsCompat.Type.navigationBars()).bottom;
                    // A narrow strip avoids slowing the renderer with full-screen
                    // readback. Both positions belong to the SAME surface frame.
                    copies.request(activity.getWindow(), new Rect(center - 6, 0, center + 1, decor.getHeight()),
                        buffer, contentBottom, direction, result -> {
                        int sourceFrame = -1;
                        if (result.status == PixelCopy.SUCCESS) diagnostics[direction][2]++;
                        else {
                            diagnostics[direction][6]++;
                            android.util.Log.i("KeyboardMotionTest", "PixelCopy result=" + result.status);
                        }
                        if (!running[0]) diagnostics[direction][5]++;
                        if (result.decoded != null) {
                            int[] decoded = result.decoded;
                            int composerBottom = decoded[0], markerBottom = decoded[1];
                            sourceFrame = decoded[2];
                            if (composerBottom < 0) diagnostics[direction][3]++;
                            if (markerBottom < 0) diagnostics[direction][4]++;
                            if (composerBottom >= 0 && markerBottom >= 0 && sourceFrame > 0
                                && capturedFrames.get(direction).add(sourceFrame)) {
                                frames.get(direction).add(decoded);
                            }
                        }
                        copyTimings.get(direction).add(new long[] {requestedFrame, requestedAt, result.completedAt,
                            result.decodedAt, sourceFrame});
                        inFlight[0]--;
                    });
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
                scenario.onActivity(activity -> {
                    phase[0] = current;
                    expectedBounds[current][0] = nativeKeyboardBoundary(activity);
                });
                if (direction % 2 == 0) {
                    evaluate(scenario, "window.keyboardProbeInput.focus({preventScroll:true})");
                    // DOM focus completes before WebView attaches its native
                    // InputConnection. An earlier explicit show races that
                    // attachment and Android cancels/restarts the request.
                    long inputDeadline = SystemClock.uptimeMillis() + 10_000;
                    boolean[] inputReady = {false};
                    while (!inputReady[0] && SystemClock.uptimeMillis() < inputDeadline) {
                        scenario.onActivity(activity -> {
                            WebView web = activity.getBridge().getWebView();
                            InputMethodManager input = (InputMethodManager) activity.getSystemService(Context.INPUT_METHOD_SERVICE);
                            inputReady[0] = web.hasFocus() && web.hasWindowFocus()
                                && input.isActive(web) && input.isAcceptingText();
                        });
                        if (!inputReady[0]) SystemClock.sleep(20);
                    }
                    assertTrue("WebView input connection must be ready before showing IME", inputReady[0]);
                    android.util.Log.i("KeyboardMotionTest", "transition=" + current
                        + " inputConnectionReadyAt=" + SystemClock.uptimeMillis());
                }
                scenario.onActivity(activity -> {
                    WebView web = activity.getBridge().getWebView();
                    if (current % 2 == 0) {
                        // Focus may already have requested the keyboard. Keep
                        // observing that opening instead of issuing a duplicate.
                        if (!ViewCompat.getRootWindowInsets(activity.getWindow().getDecorView())
                            .isVisible(WindowInsetsCompat.Type.ime())) {
                            WindowCompat.getInsetsController(activity.getWindow(), web).show(WindowInsetsCompat.Type.ime());
                        }
                    }
                    else WindowCompat.getInsetsController(activity.getWindow(), web).hide(WindowInsetsCompat.Type.ime());
                });
                SystemClock.sleep(1200);
                long completionDeadline = SystemClock.uptimeMillis() + 10_000;
                boolean[] finished = {false};
                while (!finished[0] && SystemClock.uptimeMillis() < completionDeadline) {
                    scenario.onActivity(activity -> finished[0] = ended[current] > 0 && !running[0] && inFlight[0] == 0
                        && ViewCompat.getRootWindowInsets(activity.getWindow().getDecorView())
                            .isVisible(WindowInsetsCompat.Type.ime()) == (current % 2 == 0));
                    if (!finished[0]) SystemClock.sleep(20);
                }
                assertTrue("Native animation and frame copies must finish: transition " + current, finished[0]);
                assertNull("Moving frame evidence must decode successfully", copies.failure);
                int[] endpointSource = {0};
                scenario.onActivity(activity -> {
                    expectedBounds[current][1] = nativeKeyboardBoundary(activity);
                    endpointSource[0] = ++nativeFrame[0];
                    assertTrue("Settled source frame ID must fit marker", endpointSource[0] < 1024);
                    markerView[0].setTranslationY(expectedBounds[current][1] - 3);
                    markerView[0].setBackgroundColor(Color.rgb(endpointSource[0] & 31, 255, endpointSource[0] >> 5));
                });
                // Explicitly capture the final presented state. onEnd clears the
                // moving marker, so it must not count a newly settled buffer as
                // an animation sample. A fresh ID identifies this endpoint only.
                long endpointDeadline = SystemClock.uptimeMillis() + 10_000;
                int[] endpoint;
                do {
                    endpoint = captureRenderedFrame(scenario);
                    if (endpoint[2] == endpointSource[0]) break;
                    SystemClock.sleep(20);
                } while (SystemClock.uptimeMillis() < endpointDeadline);
                assertEquals("Final native marker must actually be presented", endpointSource[0], endpoint[2]);
                android.util.Log.i("KeyboardMotionTest", "transition=" + current + " settledEndpoint="
                    + java.util.Arrays.toString(endpoint) + " expectedBeforeSettledAnimationEnd="
                    + java.util.Arrays.toString(expectedBounds[current]));
                if (endpoint[0] < 0 || Math.abs(endpoint[0] - expectedBounds[current][1]) > alignmentTolerance[0]) {
                    scenario.onActivity(activity -> {
                        View decor = activity.getWindow().getDecorView();
                        android.util.Log.i("KeyboardMotionTest", "failedEndpointGeometry decor=" + decor.getWidth() + "x" + decor.getHeight()
                            + " rotation=" + decor.getDisplay().getRotation()
                            + " orientation=" + activity.getResources().getConfiguration().orientation
                            + " density=" + activity.getResources().getDisplayMetrics().density
                            + " ime=" + ViewCompat.getRootWindowInsets(decor).getInsets(WindowInsetsCompat.Type.ime()).bottom);
                    });
                    android.util.Log.i("KeyboardMotionTest", "failedEndpointDOM=" + evaluate(scenario,
                        "JSON.stringify({footer:document.querySelector('.v2-mobile-command-region')?.getBoundingClientRect().toJSON(),"
                        + "viewport:{width:visualViewport.width,height:visualViewport.height},innerWidth,innerHeight})"));
                    Bitmap failedScreen = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
                        .getUiAutomation().takeScreenshot();
                    if (failedScreen != null) {
                        File directory = new File(androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
                            .getTargetContext().getExternalFilesDir(null), "native-keyboard");
                        assertTrue("Endpoint evidence directory must exist", directory.isDirectory() || directory.mkdirs());
                        try (FileOutputStream output = new FileOutputStream(new File(directory, "settled-alignment-failure.png"))) {
                            failedScreen.compress(Bitmap.CompressFormat.PNG, 100, output);
                        }
                        failedScreen.recycle();
                    }
                }
                assertTrue("Settled composer must meet native keyboard edge: transition " + current
                    + ", composer=" + endpoint[0] + " native=" + expectedBounds[current][1],
                    endpoint[0] >= 0 && Math.abs(endpoint[0] - expectedBounds[current][1]) <= alignmentTolerance[0]);
                frames.get(current).add(endpoint);
                scenario.onActivity(activity -> markerView[0].setBackgroundColor(Color.TRANSPARENT));
                // Copy completions can arrive out of order. The marker encoded
                // in the actual bitmap, not callback order, defines chronology.
                frames.get(current).sort(Comparator.comparingInt(frame -> frame[2]));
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
                    + diagnosticSummary(diagnostics[direction]) + " validFrames=" + frames.get(direction).size()
                    + " expectedBeforeSettledAnimationEnd=" + java.util.Arrays.toString(expectedBounds[direction])
                    + " composerNativeSource=" + java.util.Arrays.deepToString(frames.get(direction).toArray()));
                android.util.Log.i("KeyboardMotionTest", "transition=" + direction
                    + " nativeFrameTimeInset=" + java.util.Arrays.deepToString(nativeTimings.get(direction).toArray()));
                android.util.Log.i("KeyboardMotionTest", "transition=" + direction
                    + " copyRequestedFrameRequestTimeCallbackTimeDecodedTimeSource=" + java.util.Arrays.deepToString(copyTimings.get(direction).toArray()));
                if (firstCopies[direction] != null) {
                    try (FileOutputStream output = new FileOutputStream(new File(evidence, "first-copy-" + direction + ".png"))) {
                        firstCopies[direction].compress(Bitmap.CompressFormat.PNG, 100, output);
                    }
                    firstCopies[direction].recycle();
                }
            }
            {
                Bitmap screenshot = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
                    .getUiAutomation().takeScreenshot();
                if (screenshot != null) {
                    try (FileOutputStream output = new FileOutputStream(new File(evidence, "settled-keyboard.png"))) {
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
                int start = expectedBounds[direction][0], end = expectedBounds[direction][1];
                int travel = Math.abs(end - start);
                assertTrue("A docked keyboard must traverse the screen", travel > 400);
                assertFalse("Actual rendered frames required for transition " + direction + " ("
                    + diagnosticSummary(diagnostics[direction]) + ")", samples.isEmpty());
                int maxError = 0;
                for (int i = 0; i < samples.size(); i++) {
                    // Independent native/browser compositors can present one
                    // vsync apart; sustained trailing or a clipped footer cannot.
                    int previous = samples.get(Math.max(0, i - 1))[1];
                    int next = samples.get(Math.min(samples.size() - 1, i + 1))[1];
                    int actual = samples.get(i)[0];
                    int error = Math.max(Math.min(previous, next) - actual, actual - Math.max(previous, next));
                    maxError = Math.max(maxError, error);
                    if (error > alignmentTolerance[0]) android.util.Log.i("KeyboardMotionTest", "frame="+i+" composer="+actual+" native="+samples.get(i)[1]+" previous="+previous+" next="+next);
                }
                android.util.Log.i("KeyboardMotionTest", "transition=" + direction + " frames=" + samples.size() + " excessGap=" + maxError);
                assertTrue("Composer trails keyboard by more than one frame: transition " + direction + ", excess " + maxError + "px (limit " + alignmentTolerance[0] + "px)", maxError <= alignmentTolerance[0]);
                assertTrue("Rendered capture must include the native beginning: transition " + direction,
                    Math.abs(samples.get(0)[1] - start) <= travel * 0.1);
                assertTrue("Rendered capture must include the native ending: transition " + direction,
                    Math.abs(samples.get(samples.size() - 1)[1] - end) <= travel * 0.1);
                // Cover the motion itself, rather than imposing an emulator FPS.
                // Endpoints come from independent settled platform insets so a
                // partial capture cannot define its own smaller passing range.
                Set<Integer> interiorPositions = new HashSet<>();
                double firstInterior = 1, lastInterior = 0, previousProgress = -0.01;
                for (int[] sample : samples) {
                    double progress = (double) (sample[1] - start) / (end - start);
                    assertTrue("Rendered native motion must stay ordered: transition " + direction,
                        progress >= previousProgress && progress >= 0 && progress <= 1);
                    previousProgress = progress;
                    if (progress >= 0.1 && progress <= 0.9) {
                        interiorPositions.add(sample[1]);
                        firstInterior = Math.min(firstInterior, progress);
                        lastInterior = Math.max(lastInterior, progress);
                    }
                }
                android.util.Log.i("KeyboardMotionTest", "transition=" + direction + " interiorPositions="
                    + interiorPositions.size() + " interiorSpan=" + (lastInterior - firstInterior));
                assertTrue("Capture needs three distinct interior positions: transition " + direction,
                    interiorPositions.size() >= 3);
                assertTrue("Interior capture must span at least a quarter of native travel: transition " + direction,
                    lastInterior - firstInterior >= 0.25);
            }
        }
    }
}
