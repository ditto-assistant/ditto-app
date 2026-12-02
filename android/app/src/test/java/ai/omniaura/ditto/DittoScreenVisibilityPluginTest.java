package ai.omniaura.ditto;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class DittoScreenVisibilityPluginTest {

    @Test
    public void screenOnUnlockedAndForegroundIsVisible() {
        assertTrue(
            DittoScreenVisibilityPlugin.computeScreenVisible(true, false, true)
        );
    }

    @Test
    public void screenOffIsNotVisible() {
        assertFalse(
            DittoScreenVisibilityPlugin.computeScreenVisible(false, false, true)
        );
    }

    @Test
    public void keyguardLockedIsNotVisible() {
        assertFalse(
            DittoScreenVisibilityPlugin.computeScreenVisible(true, true, true)
        );
    }

    @Test
    public void backgroundedAppIsNotVisible() {
        assertFalse(
            DittoScreenVisibilityPlugin.computeScreenVisible(true, false, false)
        );
    }
}
