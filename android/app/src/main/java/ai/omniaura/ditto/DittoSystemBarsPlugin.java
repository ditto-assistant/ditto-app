package ai.omniaura.ditto;

import android.graphics.Color;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "DittoSystemBars")
public class DittoSystemBarsPlugin extends Plugin {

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
