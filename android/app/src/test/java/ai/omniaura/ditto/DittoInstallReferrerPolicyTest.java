package ai.omniaura.ditto;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class DittoInstallReferrerPolicyTest {

    private static final long CLICK = 1797437100L;
    private static final long INSTALL = 1797437400L;

    @Test
    public void forwardsOnlyTheCampaignLabelOfAPaidXLink() {
        DittoInstallReferrerPolicy.Match match = DittoInstallReferrerPolicy.parse(
            "gclid=secret&utm_source=x&utm_medium=paid_social&utm_campaign=dec26-x-brief-01&utm_content=abc&foo=bar",
            CLICK,
            INSTALL
        );
        assertNotNull(match);
        assertEquals("dec26-x-brief-01", match.campaign);
        // Match carries the label only: Play's timestamps stay on the device.
        assertEquals(1, DittoInstallReferrerPolicy.Match.class.getFields().length);
    }

    @Test
    public void checksTheFlightAndClickToInstallWindowOnTheDevice() {
        String ok = "utm_source=x&utm_medium=paid_social&utm_campaign=dec26-x-review-01";
        long start = DittoInstallReferrerPolicy.FLIGHT_START_SECONDS;
        long end = DittoInstallReferrerPolicy.FLIGHT_END_SECONDS;
        assertNotNull(DittoInstallReferrerPolicy.parse(ok, start, start));
        assertNotNull(DittoInstallReferrerPolicy.parse(ok, end, end + 24 * 3600));
        assertNull(DittoInstallReferrerPolicy.parse(ok, start - 1, start));
        assertNull(DittoInstallReferrerPolicy.parse(ok, end + 1, end + 2));
        assertNull(DittoInstallReferrerPolicy.parse(ok, CLICK, CLICK + 24 * 3600 + 1));
    }

    @Test
    public void decodesAnEncodedReferrer() {
        // A still-encoded whole referrer has no top-level pairs: nothing qualifies.
        assertNull(DittoInstallReferrerPolicy.parse("utm_source%3Dx%26utm_medium%3Dpaid_social%26utm_campaign%3Ddec26-x-quote-01", CLICK, INSTALL));
        assertNotNull(
            DittoInstallReferrerPolicy.parse("utm_source=x&utm_medium=paid%5Fsocial&utm_campaign=dec26-x-quote-01", CLICK, INSTALL)
        );
    }

    @Test
    public void onlyPublishedCampaignsMayCrossTheNativeBridge() {
        String prefix = "utm_source=x&utm_medium=paid_social&utm_campaign=";
        for (String campaign : new String[] { "dec26-x-brief-01", "dec26-x-quote-01", "dec26-x-review-01" }) {
            assertNotNull(campaign, DittoInstallReferrerPolicy.parse(prefix + campaign, CLICK, INSTALL));
        }
        for (String campaign : new String[] { "unexpected-secret-12345", "dec26-x-brief-02", "dec26-x-review-01-user123" }) {
            assertNull(campaign, DittoInstallReferrerPolicy.parse(prefix + campaign, CLICK, INSTALL));
        }
    }

    @Test
    public void rejectsEverythingElse() {
        String[] rejected = new String[] {
            null,
            "",
            "utm_source=google-play&utm_medium=organic",
            "utm_source=x&utm_medium=organic&utm_campaign=dec26-x-brief-01",
            "utm_source=X&utm_medium=paid_social&utm_campaign=dec26-x-brief-01",
            "utm_source=x&utm_medium=paid_social",
            "utm_source=x&utm_medium=paid_social&utm_campaign=Dec26-X",
            "utm_source=x&utm_medium=paid_social&utm_campaign=someone%40example.com",
            "utm_source=x&utm_medium=paid_social&utm_campaign=dec26-x-brief-01&utm_campaign=other",
            "utm_source=x&utm_medium=paid_social&utm_campaign=%E0%A4%A",
            "utm_source=x&utm_medium=paid_social&utm_campaign=" + "a".repeat(49),
        };
        for (String referrer : rejected) {
            assertNull(referrer, DittoInstallReferrerPolicy.parse(referrer, CLICK, INSTALL));
        }
        String ok = "utm_source=x&utm_medium=paid_social&utm_campaign=dec26-x-brief-01";
        assertNull(DittoInstallReferrerPolicy.parse(ok, 0, INSTALL));
        assertNull(DittoInstallReferrerPolicy.parse(ok, INSTALL + 1, INSTALL));
        assertNull(DittoInstallReferrerPolicy.parse(ok + "&x=" + "a".repeat(1024), CLICK, INSTALL));
    }

    @Test
    public void readsOnlyInsideTheReportingHorizonAndPrefersServerTime() {
        long start = DittoInstallReferrerPolicy.FLIGHT_START_SECONDS;
        long end = DittoInstallReferrerPolicy.FLIGHT_END_SECONDS;
        assertFalse(DittoInstallReferrerPolicy.inHorizon(start - 1));
        assertTrue(DittoInstallReferrerPolicy.inHorizon(start));
        assertTrue(DittoInstallReferrerPolicy.inHorizon(end + 48 * 3600 - 1));
        assertFalse(DittoInstallReferrerPolicy.inHorizon(end + 48 * 3600));
        assertEquals(10L, DittoInstallReferrerPolicy.preferServer(10L, 20L));
        assertEquals(20L, DittoInstallReferrerPolicy.preferServer(0L, 20L));
    }

    @Test
    public void aDisconnectNeverOverridesAStartedRead() {
        assertTrue(DittoInstallReferrerPolicy.disconnectEndsRead(false));
        assertFalse(DittoInstallReferrerPolicy.disconnectEndsRead(true));
    }

    @Test
    public void readsOnlyFreshNeverUpdatedInstalls() {
        long now = 1_800_000_000_000L;
        long max = DittoInstallReferrerPolicy.MAX_INSTALL_AGE_MILLIS;
        assertTrue(DittoInstallReferrerPolicy.isFresh(now - 60_000, now - 60_000, now));
        assertTrue(DittoInstallReferrerPolicy.isFresh(now - max, now - max, now));
        assertFalse(DittoInstallReferrerPolicy.isFresh(now - max - 1, now - max - 1, now));
        assertFalse(DittoInstallReferrerPolicy.isFresh(now - 60_000, now - 1_000, now));
        assertFalse(DittoInstallReferrerPolicy.isFresh(0, 0, now));
        assertFalse(DittoInstallReferrerPolicy.isFresh(now + 1, now + 1, now));
    }
}
