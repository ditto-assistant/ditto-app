package ai.omniaura.ditto;

import static org.junit.Assert.assertTrue;

import android.content.res.Configuration;
import android.os.SystemClock;
import android.view.View;
import androidx.test.core.app.ActivityScenario;
import androidx.test.platform.app.InstrumentationRegistry;

/** Wait for the requested test orientation in the actual activity, not Settings. */
final class NativeTestGeometry {
    static void awaitExpectedRotation(ActivityScenario<MainActivity> scenario) {
        int expected = Integer.parseInt(InstrumentationRegistry.getArguments().getString("expectedRotation", "0"));
        assertTrue("Expected rotation must be a Surface rotation", expected >= 0 && expected <= 3);
        // Set rotation from the active instrumentation session, then verify the
        // activity actually adopted it before testing native insets or motion.
        assertTrue("Instrumentation must set the requested display rotation",
            InstrumentationRegistry.getInstrumentation().getUiAutomation().setRotation(expected));
        boolean portrait = expected % 2 == 0;
        long deadline = SystemClock.uptimeMillis() + 20_000, stableSince = 0;
        String[] geometry = {"activity not ready"};
        while (SystemClock.uptimeMillis() < deadline) {
            boolean[] ready = {false};
            scenario.onActivity(activity -> {
                View decor = activity.getWindow().getDecorView();
                int rotation = decor.getDisplay().getRotation();
                int orientation = activity.getResources().getConfiguration().orientation;
                geometry[0] = "rotation=" + rotation + " decor=" + decor.getWidth() + "x" + decor.getHeight()
                    + " orientation=" + orientation + " focused=" + decor.hasWindowFocus();
                ready[0] = rotation == expected && decor.hasWindowFocus()
                    && decor.getWidth() > 0 && decor.getHeight() > 0
                    && (portrait ? decor.getHeight() > decor.getWidth() : decor.getWidth() > decor.getHeight())
                    && orientation == (portrait ? Configuration.ORIENTATION_PORTRAIT : Configuration.ORIENTATION_LANDSCAPE);
            });
            long now = SystemClock.uptimeMillis();
            if (!ready[0]) stableSince = 0;
            else if (stableSince == 0) stableSince = now;
            else if (now - stableSince >= 500) {
                android.util.Log.i("NativeTestGeometry", "Stable " + geometry[0]);
                return;
            }
            SystemClock.sleep(100);
        }
        assertTrue("Actual activity must settle at rotation " + expected + ": " + geometry[0], false);
    }
}
