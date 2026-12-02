package ai.omniaura.ditto;

import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.PowerManager;
import android.os.SystemClock;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "DittoScreenVisibility")
public class DittoScreenVisibilityPlugin extends Plugin {

    private volatile boolean appInForeground = false;
    private BroadcastReceiver screenReceiver;

    /**
     * Pure screen-visibility predicate shared by runtime queries and unit tests:
     * verbal approval on Android requires the display to be interactive (screen
     * on), unlocked (keyguard not showing), and the Ditto activity resumed.
     */
    static boolean computeScreenVisible(
        boolean interactive,
        boolean keyguardLocked,
        boolean inForeground
    ) {
        return interactive && !keyguardLocked && inForeground;
    }

    @Override
    public void load() {
        super.load();
        if (getActivity() instanceof MainActivity) {
            appInForeground = ((MainActivity) getActivity()).isDittoActivityResumed();
        }
        registerScreenReceiver();
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        appInForeground = true;
        emitVisibilityChange();
    }

    @Override
    protected void handleOnPause() {
        appInForeground = false;
        emitVisibilityChange();
        super.handleOnPause();
    }

    @Override
    protected void handleOnDestroy() {
        unregisterScreenReceiver();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void getState(PluginCall call) {
        call.resolve(buildPayload());
    }

    private void registerScreenReceiver() {
        Context context = getContext();
        if (context == null || screenReceiver != null) {
            return;
        }
        IntentFilter filter = new IntentFilter();
        filter.addAction(Intent.ACTION_SCREEN_ON);
        filter.addAction(Intent.ACTION_SCREEN_OFF);
        filter.addAction(Intent.ACTION_USER_PRESENT);

        BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context ctx, Intent intent) {
                emitVisibilityChange();
            }
        };
        try {
            // ACTION_SCREEN_ON, ACTION_SCREEN_OFF, and ACTION_USER_PRESENT are
            // protected system-only broadcasts; RECEIVER_EXPORTED avoids the
            // Android 14 (API 34) delivery bug where RECEIVER_NOT_EXPORTED
            // drops protected system broadcasts.
            ContextCompat.registerReceiver(
                context,
                receiver,
                filter,
                ContextCompat.RECEIVER_EXPORTED
            );
            screenReceiver = receiver;
        } catch (RuntimeException ignored) {
            // Fail closed via getState if receiver registration fails.
        }
    }

    private void unregisterScreenReceiver() {
        BroadcastReceiver receiver = screenReceiver;
        screenReceiver = null;
        Context context = getContext();
        if (receiver == null || context == null) {
            return;
        }
        try {
            context.unregisterReceiver(receiver);
        } catch (IllegalArgumentException ignored) {
            // Already unregistered.
        }
    }

    private void emitVisibilityChange() {
        notifyListeners("visibilityChange", buildPayload());
    }

    private JSObject buildPayload() {
        Context context = getContext();
        boolean interactive = false;
        boolean keyguardLocked = true;
        if (context != null) {
            PowerManager pm = (PowerManager) context.getSystemService(
                Context.POWER_SERVICE
            );
            if (pm != null) {
                interactive = pm.isInteractive();
            }
            KeyguardManager km = (KeyguardManager) context.getSystemService(
                Context.KEYGUARD_SERVICE
            );
            if (km != null) {
                keyguardLocked = km.isKeyguardLocked();
            } else {
                // Fail closed when lock state cannot be confirmed.
                keyguardLocked = true;
            }
        }
        boolean visible = computeScreenVisible(
            interactive,
            keyguardLocked,
            appInForeground
        );
        JSObject payload = new JSObject();
        payload.put("visible", visible);
        payload.put("source", "android_power_manager");
        payload.put("interactive", interactive);
        payload.put("keyguardLocked", keyguardLocked);
        payload.put("appInForeground", appInForeground);
        payload.put("observedAtMs", SystemClock.elapsedRealtime());
        return payload;
    }
}
