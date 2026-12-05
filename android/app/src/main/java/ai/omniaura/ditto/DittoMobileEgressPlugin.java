package ai.omniaura.ditto;

import android.content.Context;
import android.content.Intent;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;

/**
 * Capacitor plugin bridging JS Settings & MobileEgressController to
 * DittoMobileEgressService (Android dataSync foreground service).
 *
 * Strictly opt-in and gated by the app's OFF-by-default mobile_egress_tunnel
 * feature flag. Never logs tokens or credentials.
 */
@CapacitorPlugin(name = "DittoMobileEgress")
public class DittoMobileEgressPlugin extends Plugin {

    private static volatile WeakReference<DittoMobileEgressPlugin> activeInstance =
        new WeakReference<>(null);

    @Override
    public void load() {
        super.load();
        activeInstance = new WeakReference<>(this);
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(DittoMobileEgressService.getLastStatus(getContext()));
    }

    @PluginMethod
    public void start(PluginCall call) {
        activeInstance = new WeakReference<>(this);
        Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }
        Boolean optIn = call.getBoolean("optIn", false);
        if (optIn == null || !optIn) {
            call.reject("Explicit user opt-in is required.");
            return;
        }
        String token = call.getString("token");
        String apiBase = call.getString("apiBase");
        if (token == null || token.isEmpty() || apiBase == null || apiBase.isEmpty()) {
            call.reject("Missing authentication token or API base.");
            return;
        }

        boolean allowLocal = Boolean.TRUE.equals(call.getBoolean("allowLocal", false));
        try {
            DittoEgressPolicy.validateRelayUri(apiBase, allowLocal);
        } catch (DittoEgressPolicy.PolicyException pe) {
            call.reject(pe.getMessage());
            return;
        }

        Intent intent = new Intent(context, DittoMobileEgressService.class);
        intent.setAction(DittoMobileEgressService.ACTION_START);
        intent.putExtra(DittoMobileEgressService.EXTRA_OPT_IN, true);
        intent.putExtra(DittoMobileEgressService.EXTRA_TOKEN, token);
        intent.putExtra(DittoMobileEgressService.EXTRA_API_BASE, apiBase);
        intent.putExtra(
            DittoMobileEgressService.EXTRA_DEVICE_ID,
            call.getString("deviceId", "")
        );
        intent.putExtra(
            DittoMobileEgressService.EXTRA_DEVICE_NAME,
            call.getString("deviceName", "")
        );
        intent.putExtra(
            DittoMobileEgressService.EXTRA_WIFI_ONLY,
            Boolean.TRUE.equals(call.getBoolean("wifiOnly", true))
        );
        intent.putExtra(
            DittoMobileEgressService.EXTRA_CHARGING_ONLY,
            Boolean.TRUE.equals(call.getBoolean("chargingOnly", false))
        );
        long capBytes = call.getLong(
            "dailyCapBytes",
            DittoMobileEgressService.DEFAULT_DAILY_CAP_BYTES
        );
        intent.putExtra(DittoMobileEgressService.EXTRA_DAILY_CAP_BYTES, capBytes);
        intent.putExtra(DittoMobileEgressService.EXTRA_ALLOW_LOCAL, allowLocal);

        try {
            ContextCompat.startForegroundService(context, intent);
            call.resolve(DittoMobileEgressService.getLastStatus(context));
        } catch (RuntimeException exception) {
            call.reject("Unable to start mobile egress foreground service", exception);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Context context = getContext();
        if (context != null) {
            Intent intent = new Intent(context, DittoMobileEgressService.class);
            intent.setAction(DittoMobileEgressService.ACTION_STOP);
            try {
                context.startService(intent);
            } catch (RuntimeException ignored) {
                try {
                    context.stopService(new Intent(context, DittoMobileEgressService.class));
                } catch (RuntimeException ignoredStop) {
                    // Best-effort stop.
                }
            }
        }
        call.resolve(DittoMobileEgressService.getLastStatus(context));
    }

    @PluginMethod
    public void updateLimits(PluginCall call) {
        Context context = getContext();
        if (context != null) {
            Intent intent = new Intent(context, DittoMobileEgressService.class);
            intent.setAction(DittoMobileEgressService.ACTION_UPDATE_LIMITS);
            intent.putExtra(
                DittoMobileEgressService.EXTRA_WIFI_ONLY,
                Boolean.TRUE.equals(call.getBoolean("wifiOnly", true))
            );
            intent.putExtra(
                DittoMobileEgressService.EXTRA_CHARGING_ONLY,
                Boolean.TRUE.equals(call.getBoolean("chargingOnly", false))
            );
            long capBytes = call.getLong(
                "dailyCapBytes",
                DittoMobileEgressService.DEFAULT_DAILY_CAP_BYTES
            );
            intent.putExtra(DittoMobileEgressService.EXTRA_DAILY_CAP_BYTES, capBytes);
            try {
                context.startService(intent);
            } catch (RuntimeException ignored) {
                // Service not currently running.
            }
        }
        call.resolve(DittoMobileEgressService.getLastStatus(context));
    }

    @PluginMethod
    public void resetDailyUsage(PluginCall call) {
        Context context = getContext();
        if (context != null) {
            Intent intent = new Intent(context, DittoMobileEgressService.class);
            intent.setAction(DittoMobileEgressService.ACTION_RESET_USAGE);
            try {
                context.startService(intent);
            } catch (RuntimeException ignored) {
                // Clear directly when service is idle.
                context
                    .getSharedPreferences("ditto_mobile_egress_usage", Context.MODE_PRIVATE)
                    .edit()
                    .clear()
                    .apply();
            }
        }
        call.resolve(DittoMobileEgressService.getLastStatus(context));
    }

    @Override
    protected void handleOnDestroy() {
        DittoMobileEgressPlugin current = activeInstance.get();
        if (current == this) {
            activeInstance = new WeakReference<>(null);
        }
        super.handleOnDestroy();
    }

    public static void dispatchStatus(JSObject status) {
        DittoMobileEgressPlugin plugin = activeInstance.get();
        if (plugin == null) return;
        plugin.notifyListeners("statusChange", status);
    }

    public static void dispatchKillSwitch() {
        DittoMobileEgressPlugin plugin = activeInstance.get();
        if (plugin == null) return;
        JSObject payload = new JSObject().put("source", "notification");
        plugin.notifyListeners("killSwitch", payload);
    }
}
