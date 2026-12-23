package ai.omniaura.ditto;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class DittoStartPageTest {

    private static final String START = "/api/ditto-native-start.html";
    private static final String LOCAL = "https://localhost";

    @Test
    public void handingOverToTheAppFinishesTheStartPage() {
        assertTrue(DittoStartPage.handedOver(START, LOCAL, LOCAL + "/"));
    }

    @Test
    public void theStartPageItselfAndOtherPagesDoNot() {
        assertFalse(DittoStartPage.handedOver(START, LOCAL, LOCAL + START));
        assertFalse(DittoStartPage.handedOver(START, LOCAL, "about:blank"));
        assertFalse(DittoStartPage.handedOver(START, LOCAL, "https://example.com/"));
        assertFalse(DittoStartPage.handedOver(START, LOCAL, null));
    }

    @Test
    public void aLaunchWithoutAStartPageRecordsNothing() {
        assertFalse(DittoStartPage.handedOver(null, LOCAL, LOCAL + "/"));
    }
}
