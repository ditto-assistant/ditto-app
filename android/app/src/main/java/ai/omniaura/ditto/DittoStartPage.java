package ai.omniaura.ditto;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import com.getcapacitor.CapConfig;
import com.getcapacitor.Logger;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Skips the start page once it has done its job.
 *
 * <p>{@code server.appStartPath} (capacitor.config.ts) opens a small page that
 * unregisters the service worker an old Ditto version may have left behind, then
 * moves on to the app (DITTO-3169). Current builds never register a worker, so
 * one success is enough for an install, and every later cold launch can save
 * loading a page only to replace it.
 */
final class DittoStartPage {

    private static final String PREFERENCES = "ditto_start_page";
    private static final String DONE = "old_worker_removed";

    private DittoStartPage() {}

    /** The config to launch with, or null for Capacitor's own default. */
    static CapConfig launchConfig(Context context) {
        if (!preferences(context).getBoolean(DONE, false)) return null;
        try {
            return new CapConfig(
                context.getAssets(),
                withoutStartPage(
                    readConfig(context),
                    (context.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0
                )
            );
        } catch (IOException | JSONException error) {
            Logger.error("Could not prepare the direct launch config", error);
            return null;
        }
    }

    /**
     * Drops the start page. This CapConfig constructor cannot tell a debuggable
     * app, so also fill in the two defaults Capacitor derives from that.
     */
    static JSONObject withoutStartPage(String configJson, boolean debuggable) throws JSONException {
        JSONObject config = new JSONObject(configJson);
        JSONObject server = config.optJSONObject("server");
        if (server != null) server.remove("appStartPath");
        JSONObject android = config.optJSONObject("android");
        if (android == null) config.put("android", android = new JSONObject());
        if (!android.has("webContentsDebuggingEnabled")) {
            android.put("webContentsDebuggingEnabled", debuggable);
        }
        if (debuggable && !android.has("loggingBehavior") && !config.has("loggingBehavior")) {
            android.put("loggingBehavior", "production");
        }
        return config;
    }

    /**
     * Records success when the start page hands over to the app. It only does so
     * after checking that no worker is registered.
     */
    static void onPageStarted(Context context, String startPath, String localUrl, String url) {
        if (!handedOver(startPath, localUrl, url)) return;
        SharedPreferences preferences = preferences(context);
        if (!preferences.getBoolean(DONE, false)) {
            preferences.edit().putBoolean(DONE, true).apply();
        }
    }

    static boolean handedOver(String startPath, String localUrl, String url) {
        return startPath != null && localUrl != null && (localUrl + "/").equals(url);
    }

    private static String readConfig(Context context) throws IOException {
        try (InputStream input = context.getAssets().open("capacitor.config.json")) {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            for (int count; (count = input.read(buffer)) != -1; ) output.write(buffer, 0, count);
            return output.toString(StandardCharsets.UTF_8.name());
        }
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }
}
