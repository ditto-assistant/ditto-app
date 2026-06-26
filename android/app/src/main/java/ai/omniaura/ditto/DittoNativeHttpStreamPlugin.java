package ai.omniaura.ditto;

import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLConnection;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "DittoNativeHttpStream")
public class DittoNativeHttpStreamPlugin extends Plugin {

    private final ConcurrentHashMap<String, HttpURLConnection> connectionsByStreamId = new ConcurrentHashMap<>();
    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @PluginMethod
    public void request(PluginCall call) {
        String id = call.getString("id");
        if (id == null || id.isEmpty()) {
            call.reject("Missing stream id");
            return;
        }

        String urlString = call.getString("url");
        if (urlString == null || urlString.isEmpty()) {
            call.reject("Invalid stream URL");
            return;
        }

        URL url;
        try {
            url = new URL(urlString);
        } catch (IOException exception) {
            call.reject("Invalid stream URL", exception);
            return;
        }

        String method = call.getString("method", "GET").toUpperCase(Locale.US);
        JSObject headers = call.getObject("headers", new JSObject());
        String body = call.getString("body");

        try {
            executor.submit(() -> runRequest(id, url, method, headers, body));
            call.resolve(new JSObject().put("id", id));
        } catch (RuntimeException exception) {
            call.reject("Native streaming executor is unavailable", exception);
        }
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String id = call.getString("id");
        if (id == null) {
            call.resolve();
            return;
        }

        HttpURLConnection connection = connectionsByStreamId.remove(id);
        if (connection != null) {
            connection.disconnect();
        }
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        for (HttpURLConnection connection : connectionsByStreamId.values()) {
            connection.disconnect();
        }
        connectionsByStreamId.clear();
        executor.shutdownNow();
    }

    private void runRequest(
        String id,
        URL url,
        String method,
        JSObject headers,
        String body
    ) {
        HttpURLConnection connection = null;
        try {
            URLConnection rawConnection = url.openConnection();
            if (!(rawConnection instanceof HttpURLConnection)) {
                throw new IOException("Native stream URL must use HTTP");
            }

            connection = (HttpURLConnection) rawConnection;
            connectionsByStreamId.put(id, connection);

            connection.setRequestMethod(method);
            connection.setUseCaches(false);
            connection.setReadTimeout(0);
            setHeaders(connection, headers);
            setDefaultStreamingHeaders(connection, headers);

            if (body != null) {
                byte[] bodyBytes = body.getBytes(StandardCharsets.UTF_8);
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(bodyBytes.length);
                try (OutputStream outputStream = connection.getOutputStream()) {
                    outputStream.write(bodyBytes);
                }
            }

            int status = connection.getResponseCode();
            notifyOpen(id, status, connection.getHeaderFields());

            InputStream responseStream = status >= HttpURLConnection.HTTP_BAD_REQUEST
                ? connection.getErrorStream()
                : connection.getInputStream();
            if (responseStream != null) {
                streamResponse(id, responseStream);
            }

            notifyComplete(id);
        } catch (Exception exception) {
            notifyError(id, exception.getLocalizedMessage());
        } finally {
            if (connection != null) {
                connectionsByStreamId.remove(id, connection);
                connection.disconnect();
            }
        }
    }

    private void setHeaders(HttpURLConnection connection, JSObject headers) {
        Iterator<String> keys = headers.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            Object value = headers.opt(key);
            if (value instanceof String) {
                connection.setRequestProperty(key, (String) value);
            }
        }
    }

    private void setDefaultStreamingHeaders(HttpURLConnection connection, JSObject headers) {
        if (!hasHeader(headers, "Accept-Encoding")) {
            connection.setRequestProperty("Accept-Encoding", "identity");
        }
    }

    private boolean hasHeader(JSObject headers, String expectedKey) {
        Iterator<String> keys = headers.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            if (key != null && key.equalsIgnoreCase(expectedKey)) {
                return true;
            }
        }
        return false;
    }

    private void streamResponse(String id, InputStream responseStream) throws IOException {
        try (InputStream inputStream = responseStream) {
            byte[] buffer = new byte[4 * 1024];
            int bytesRead;
            while ((bytesRead = inputStream.read(buffer)) != -1) {
                JSObject event = new JSObject()
                    .put("id", id)
                    .put("type", "chunk")
                    .put("data", Base64.encodeToString(buffer, 0, bytesRead, Base64.NO_WRAP));
                notifyStreamEvent(event);
            }
        }
    }

    private void notifyOpen(
        String id,
        int status,
        Map<String, List<String>> headerFields
    ) {
        JSObject event = new JSObject()
            .put("id", id)
            .put("type", "open")
            .put("status", status)
            .put("headers", headersFrom(headerFields));
        notifyStreamEvent(event);
    }

    private JSObject headersFrom(Map<String, List<String>> headerFields) {
        JSObject headers = new JSObject();
        for (Map.Entry<String, List<String>> entry : headerFields.entrySet()) {
            String key = entry.getKey();
            List<String> values = entry.getValue();
            if (key != null && values != null && !values.isEmpty()) {
                headers.put(key, joinHeaderValues(values));
            }
        }
        return headers;
    }

    private String joinHeaderValues(List<String> values) {
        StringBuilder joined = new StringBuilder();
        for (String value : values) {
            if (value == null) continue;
            if (joined.length() > 0) {
                joined.append(", ");
            }
            joined.append(value);
        }
        return joined.toString();
    }

    private void notifyComplete(String id) {
        notifyStreamEvent(new JSObject().put("id", id).put("type", "complete"));
    }

    private void notifyError(String id, String message) {
        notifyStreamEvent(
            new JSObject()
                .put("id", id)
                .put("type", "error")
                .put("message", message == null ? "Native Android stream failed" : message)
        );
    }

    private void notifyStreamEvent(JSObject event) {
        mainHandler.post(() -> notifyListeners("streamEvent", event));
    }
}
