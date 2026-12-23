package ai.omniaura.ditto;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.os.Handler;
import android.os.Looper;
import com.android.installreferrer.api.InstallReferrerClient;
import com.android.installreferrer.api.InstallReferrerStateListener;
import com.android.installreferrer.api.ReferrerDetails;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Reads the Google Play Install Referrer on request and returns only the
 * campaign label {@link DittoInstallReferrerPolicy} allows. The raw referrer
 * and Play's timestamps never reach JavaScript. No advertising ID, no device
 * identifier. The connection is always closed and the read gives up after
 * {@link #TIMEOUT_MILLIS}.
 *
 * status: "match" (utmCampaign present), "none" (not a qualifying paid X store
 * link), "expired" (install older than 7 days or updated since install),
 * "expired" also covers any read outside the flight reporting horizon.
 * "unavailable" (Play service missing, failed or slow; may retry on a later
 * launch).
 */
@CapacitorPlugin(name = "DittoInstallReferrer")
public class DittoInstallReferrerPlugin extends Plugin {

    static final long TIMEOUT_MILLIS = 10_000;

    @PluginMethod
    public void read(PluginCall call) {
        if (!DittoInstallReferrerPolicy.inHorizon(System.currentTimeMillis() / 1000)) {
            call.resolve(status("expired"));
            return;
        }
        Context context = getContext();
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            if (!DittoInstallReferrerPolicy.isFresh(info.firstInstallTime, info.lastUpdateTime, System.currentTimeMillis())) {
                call.resolve(status("expired"));
                return;
            }
        } catch (Exception exception) {
            call.resolve(status("unavailable"));
            return;
        }
        InstallReferrerClient client = InstallReferrerClient.newBuilder(context).build();
        AtomicBoolean settled = new AtomicBoolean(false);
        // Once the read is on the worker, its own result (or the timeout)
        // settles the call; a late disconnect must not discard a good read.
        AtomicBoolean reading = new AtomicBoolean(false);
        Handler handler = new Handler(Looper.getMainLooper());
        // The timeout stays armed until finish(): it covers connecting and the
        // Binder read on the worker, and finish() runs once either way.
        Runnable timeout = () -> finish(call, client, settled, handler, null, status("unavailable"));
        handler.postDelayed(timeout, TIMEOUT_MILLIS);
        try {
            client.startConnection(
                new InstallReferrerStateListener() {
                    @Override
                    public void onInstallReferrerSetupFinished(int responseCode) {
                        if (settled.get()) {
                            close(client);
                            return;
                        }
                        if (responseCode != InstallReferrerClient.InstallReferrerResponse.OK) {
                            finish(call, client, settled, handler, timeout, status("unavailable"));
                            return;
                        }
                        // This callback may arrive on the UI thread; the
                        // synchronous IPC and parsing run on the bridge worker.
                        reading.set(true);
                        getBridge().execute(() -> finish(call, client, settled, handler, timeout, readDetails(client)));
                    }

                    @Override
                    public void onInstallReferrerServiceDisconnected() {
                        if (DittoInstallReferrerPolicy.disconnectEndsRead(reading.get())) {
                            finish(call, client, settled, handler, timeout, status("unavailable"));
                        }
                    }
                }
            );
        } catch (Exception exception) {
            finish(call, client, settled, handler, timeout, status("unavailable"));
        }
    }

    private static JSObject readDetails(InstallReferrerClient client) {
        try {
            ReferrerDetails details = client.getInstallReferrer();
            DittoInstallReferrerPolicy.Match match = DittoInstallReferrerPolicy.parse(
                details.getInstallReferrer(),
                DittoInstallReferrerPolicy.preferServer(
                    details.getReferrerClickTimestampServerSeconds(),
                    details.getReferrerClickTimestampSeconds()
                ),
                DittoInstallReferrerPolicy.preferServer(
                    details.getInstallBeginTimestampServerSeconds(),
                    details.getInstallBeginTimestampSeconds()
                )
            );
            return match == null ? status("none") : status("match").put("utmCampaign", match.campaign);
        } catch (Exception exception) {
            return status("unavailable");
        }
    }

    private static void finish(
        PluginCall call,
        InstallReferrerClient client,
        AtomicBoolean settled,
        Handler handler,
        Runnable timeout,
        JSObject result
    ) {
        if (timeout != null) handler.removeCallbacks(timeout);
        close(client);
        if (settled.compareAndSet(false, true)) call.resolve(result);
    }

    private static void close(InstallReferrerClient client) {
        try {
            client.endConnection();
        } catch (Exception ignored) {
            // Already closed or never connected.
        }
    }

    private static JSObject status(String value) {
        return new JSObject().put("status", value);
    }
}
