package ai.omniaura.ditto;

import android.graphics.Color;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "DittoSystemBars")
public class DittoSystemBarsPlugin extends Plugin {

    @PluginMethod
    public void setKeyboardMotionEnabled(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", false);
        getActivity().runOnUiThread(() -> {
            ((MainActivity) getActivity()).setDittoKeyboardMotionEnabled(enabled);
            call.resolve();
        });
    }

    @PluginMethod
    public void setNavigationSurface(PluginCall call) {
        String backgroundColor = call.getString("backgroundColor");
        if (backgroundColor == null) {
            call.reject("Missing navigation surface color");
            return;
        }
        final int color;
        try {
            color = Color.parseColor(backgroundColor);
        } catch (IllegalArgumentException exception) {
            call.reject("Invalid navigation surface color", exception);
            return;
        }
        boolean darkIcons = call.getBoolean("darkIcons", false);
        getActivity().runOnUiThread(() -> {
            ((MainActivity) getActivity()).applyDittoNavigationSurface(color, darkIcons);
            call.resolve();
        });
    }

    @PluginMethod
    public void setTheme(PluginCall call) {
        String backgroundColor = call.getString("backgroundColor");
        Boolean darkIcons = call.getBoolean("darkIcons", false);
        if (backgroundColor == null) {
            call.reject("Missing system-bar background color");
            return;
        }

        final int parsedColor;
        try {
            parsedColor = Color.parseColor(backgroundColor);
        } catch (IllegalArgumentException exception) {
            call.reject("Invalid system-bar background color", exception);
            return;
        }

        getActivity().runOnUiThread(() -> {
            ((MainActivity) getActivity()).applyDittoSystemBarTheme(
                parsedColor,
                darkIcons
            );
            call.resolve();
        });
    }
}
