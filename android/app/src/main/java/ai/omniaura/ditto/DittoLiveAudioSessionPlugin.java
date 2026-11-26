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

@CapacitorPlugin(name = "DittoLiveAudioSession")
public class DittoLiveAudioSessionPlugin extends Plugin {

    private static volatile WeakReference<DittoLiveAudioSessionPlugin> activeInstance =
        new WeakReference<>(null);

    @Override
    public void load() {
        super.load();
        activeInstance = new WeakReference<>(this);
    }

    @PluginMethod
    public void start(PluginCall call) {
        activeInstance = new WeakReference<>(this);
        Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }

        Intent intent = buildServiceIntent(
            context,
            DittoLiveAudioService.ACTION_START,
            call
        );
        try {
            ContextCompat.startForegroundService(context, intent);
            setActivityLiveSessionActive(true);
            call.resolve();
        } catch (RuntimeException exception) {
            // JS falls back to the web audio keepalive on start rejection; keep
            // WebView timers running while paused until stop() clears the flag.
            setActivityLiveSessionActive(true);
            call.reject("Unable to start live audio foreground service", exception);
        }
    }

    @PluginMethod
    public void update(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.resolve();
            return;
        }

        Intent intent = buildServiceIntent(
            context,
            DittoLiveAudioService.ACTION_UPDATE,
            call
        );
        try {
            context.startService(intent);
        } catch (RuntimeException ignored) {
            // Ignore updates when the service is no longer running.
        }
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stopService();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        stopService();
        DittoLiveAudioSessionPlugin current = activeInstance.get();
        if (current == this) {
            activeInstance = new WeakReference<>(null);
        }
        super.handleOnDestroy();
    }

    public static void dispatchAction(String action) {
        DittoLiveAudioSessionPlugin plugin = activeInstance.get();
        if (plugin == null) {
            return;
        }
        if ("endSession".equals(action)) {
            plugin.setActivityLiveSessionActive(false);
        }
        JSObject payload = new JSObject().put("action", action);
        plugin.notifyListeners("action", payload);
    }

    public static void dispatchInterruption(String state, Boolean shouldResume) {
        DittoLiveAudioSessionPlugin plugin = activeInstance.get();
        if (plugin == null) {
            return;
        }
        JSObject payload = new JSObject().put("state", state);
        if (shouldResume != null) {
            payload.put("shouldResume", shouldResume);
        }
        plugin.notifyListeners("interruption", payload);
    }

    private Intent buildServiceIntent(
        Context context,
        String action,
        PluginCall call
    ) {
        Intent intent = new Intent(context, DittoLiveAudioService.class);
        intent.setAction(action);
        intent.putExtra(
            DittoLiveAudioService.EXTRA_TITLE,
            call.getString("title", "Ditto Live")
        );
        intent.putExtra(
            DittoLiveAudioService.EXTRA_STATUS,
            call.getString("status", "Listening")
        );
        intent.putExtra(
            DittoLiveAudioService.EXTRA_MUTED,
            call.getBoolean("muted", false)
        );
        return intent;
    }

    private void stopService() {
        setActivityLiveSessionActive(false);
        Context context = getContext();
        if (context == null) {
            return;
        }
        try {
            context.stopService(new Intent(context, DittoLiveAudioService.class));
        } catch (RuntimeException ignored) {
            // Best-effort teardown
        }
    }

    private void setActivityLiveSessionActive(boolean active) {
        if (getActivity() instanceof MainActivity) {
            MainActivity activity = (MainActivity) getActivity();
            activity.runOnUiThread(() ->
                activity.setDittoLiveAudioSessionActive(active)
            );
        }
    }
}
