package ai.omniaura.ditto;

import java.io.UnsupportedEncodingException;
import java.net.URLDecoder;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * What may leave the device from the Play Install Referrer (backend docs/mobile-store-attribution.md).
 *
 * Only a published paid X store link qualifies: utm_source=x,
 * utm_medium=paid_social and one of {@link #CAMPAIGNS}, clicked inside the
 * flight and installed within 24 hours of the click. Play's own click and
 * install timestamps are checked here and never cross the bridge; neither does
 * anything else in the referrer (gclid, other UTM fields, unknown parameters,
 * any other campaign value). Only the campaign label does. The backend
 * re-checks the label and the flight window. A new flight adds its labels and
 * window here and in the backend's StoreFlights. Pure Java, no Android.
 */
public final class DittoInstallReferrerPolicy {

    /** Referrer reads stop once the install is older than this. */
    static final long MAX_INSTALL_AGE_MILLIS = 7L * 24 * 60 * 60 * 1000;
    /** Longest click-to-install gap counted (Apple's campaign-link window). */
    static final long MAX_CLICK_TO_INSTALL_SECONDS = 24L * 60 * 60;
    /** X campaign 43358835: 2026-12-16 08:04 PST to 2026-12-19 08:04 PST. */
    static final long FLIGHT_START_SECONDS = 1797437040L;
    static final long FLIGHT_END_SECONDS = 1797696240L;
    /** Reports are accepted until 48 hours after the flight (install + account day). */
    static final long HORIZON_END_SECONDS = FLIGHT_END_SECONDS + 48L * 60 * 60;

    static final String SOURCE = "x";
    static final String MEDIUM = "paid_social";
    static final Set<String> CAMPAIGNS = Collections.unmodifiableSet(
        new HashSet<>(Arrays.asList("dec26-x-brief-01", "dec26-x-quote-01", "dec26-x-review-01"))
    );
    private static final int MAX_REFERRER_LENGTH = 1024;

    private DittoInstallReferrerPolicy() {}

    /** The only field the app forwards. */
    public static final class Match {

        public final String campaign;

        Match(String campaign) {
            this.campaign = campaign;
        }
    }

    /** Whether the referrer may be read at all right now. */
    public static boolean inHorizon(long nowSeconds) {
        return nowSeconds >= FLIGHT_START_SECONDS && nowSeconds < HORIZON_END_SECONDS;
    }

    /**
     * Whether a service disconnect should end the read as unavailable. Not
     * once the Binder read has started on the worker: that read's own result
     * (a match, or unavailable if the connection is gone) or the timeout
     * settles the call, so a disconnect cannot discard a successful read.
     */
    public static boolean disconnectEndsRead(boolean readStarted) {
        return !readStarted;
    }

    /** Play's server-side timestamp when present, else the device-side one. */
    public static long preferServer(long serverSeconds, long deviceSeconds) {
        return serverSeconds > 0 ? serverSeconds : deviceSeconds;
    }

    /**
     * Whether this is a fresh install worth reading: installed within 7 days
     * and never updated since (an update install keeps an old referrer).
     */
    public static boolean isFresh(long firstInstallMillis, long lastUpdateMillis, long nowMillis) {
        return firstInstallMillis > 0 &&
            lastUpdateMillis == firstInstallMillis &&
            nowMillis >= firstInstallMillis &&
            nowMillis - firstInstallMillis <= MAX_INSTALL_AGE_MILLIS;
    }

    /**
     * Returns a match, or null when the referrer is not a qualifying paid X
     * store link clicked in the flight and installed within 24 hours.
     */
    public static Match parse(String referrer, long clickSeconds, long installSeconds) {
        if (referrer == null || referrer.isEmpty() || referrer.length() > MAX_REFERRER_LENGTH) return null;
        if (clickSeconds < FLIGHT_START_SECONDS || clickSeconds > FLIGHT_END_SECONDS) return null;
        if (installSeconds < clickSeconds || installSeconds - clickSeconds > MAX_CLICK_TO_INSTALL_SECONDS) return null;
        Map<String, String> utm = new HashMap<>();
        for (String pair : referrer.split("&")) {
            int eq = pair.indexOf('=');
            if (eq <= 0) continue;
            String key = decode(pair.substring(0, eq));
            if (!"utm_source".equals(key) && !"utm_medium".equals(key) && !"utm_campaign".equals(key)) continue;
            String value = decode(pair.substring(eq + 1));
            // A repeated or undecodable UTM key is ambiguous: report nothing.
            if (value == null || utm.containsKey(key)) return null;
            utm.put(key, value);
        }
        String campaign = utm.get("utm_campaign");
        if (!SOURCE.equals(utm.get("utm_source")) || !MEDIUM.equals(utm.get("utm_medium"))) return null;
        if (campaign == null || !CAMPAIGNS.contains(campaign)) return null;
        return new Match(campaign);
    }

    private static String decode(String value) {
        try {
            return URLDecoder.decode(value, "UTF-8");
        } catch (UnsupportedEncodingException | IllegalArgumentException exception) {
            return null;
        }
    }
}
