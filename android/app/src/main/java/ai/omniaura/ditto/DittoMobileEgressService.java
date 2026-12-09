package ai.omniaura.ditto;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.BatteryManager;
import android.os.Build;
import android.os.IBinder;
import android.util.Base64;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import com.getcapacitor.JSObject;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Pattern;
import javax.net.ssl.SNIHostName;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import org.json.JSONObject;

/**
 * Opt-in Android foreground service (FOREGROUND_SERVICE_TYPE_DATA_SYNC) that
 * maintains an authenticated outbound-only WSS tunnel to /api/v5/desktop/egress/ws
 * with deviceKind="android".
 *
 * Guardrails enforced natively:
 * - Requires explicit optIn=true (never auto-starts on boot).
 * - Wi-Fi-only default (tears down immediately on Wi-Fi drop/cellular handoff).
 * - Optional charging-only guard.
 * - Per-day byte cap (persisted per local YYYY-MM-DD, never stores secrets).
 * - Android 15 6h/24h dataSync timeout handled cleanly via onTimeout().
 * - Fail-closed SSRF / RFC1918 / port 80|443 / per-host rate limit via DittoEgressPolicy.
 * - Ongoing notification with one-tap "Stop" kill switch.
 */
public class DittoMobileEgressService extends Service {

    public static final String ACTION_START = "ai.omniaura.ditto.action.MOBILE_EGRESS_START";
    public static final String ACTION_STOP = "ai.omniaura.ditto.action.MOBILE_EGRESS_STOP";
    public static final String ACTION_KILL_SWITCH =
        "ai.omniaura.ditto.action.MOBILE_EGRESS_KILL_SWITCH";
    public static final String ACTION_UPDATE_LIMITS =
        "ai.omniaura.ditto.action.MOBILE_EGRESS_UPDATE_LIMITS";
    public static final String ACTION_RESET_USAGE =
        "ai.omniaura.ditto.action.MOBILE_EGRESS_RESET_USAGE";

    public static final String EXTRA_OPT_IN = "optIn";
    public static final String EXTRA_TOKEN = "token";
    public static final String EXTRA_API_BASE = "apiBase";
    public static final String EXTRA_DEVICE_ID = "deviceId";
    public static final String EXTRA_DEVICE_NAME = "deviceName";
    public static final String EXTRA_WIFI_ONLY = "wifiOnly";
    public static final String EXTRA_CHARGING_ONLY = "chargingOnly";
    public static final String EXTRA_DAILY_CAP_BYTES = "dailyCapBytes";
    public static final String EXTRA_ALLOW_LOCAL = "allowLocal";

    public static final long DEFAULT_DAILY_CAP_BYTES = 250L * 1024L * 1024L;

    private static final String CHANNEL_ID = "ditto_mobile_egress";
    private static final int NOTIFICATION_ID = 4102;
    private static final String PREFS_USAGE = "ditto_mobile_egress_usage";
    private static final String KEY_USAGE_DATE = "usage_date";
    private static final String KEY_BYTES_SENT = "bytes_sent";
    private static final String KEY_BYTES_RECEIVED = "bytes_received";
    private static final long STREAM_IDLE_TIMEOUT_MS = 120_000L;
    private static final int DEFAULT_HEARTBEAT_SEC = 30;
    private static final long WS_CONNECT_TIMEOUT_MS = 10_000L;
    private static final String WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    private static final Pattern UUID_PATTERN = Pattern.compile(
        "^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$"
    );

    private static final Object SNAPSHOT_LOCK = new Object();
    private static volatile JSObject lastStatusSnapshot = null;

    private final ExecutorService ioExecutor = Executors.newCachedThreadPool(r -> {
        Thread t = new Thread(r, "ditto-mobile-egress-io");
        t.setDaemon(true);
        return t;
    });
    private final ScheduledExecutorService scheduler = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "ditto-mobile-egress-sched");
        t.setDaemon(true);
        return t;
    });

    private final DittoEgressPolicy.HostRateLimiter rateLimiter =
        new DittoEgressPolicy.HostRateLimiter();
    private final ConcurrentHashMap<Long, StreamEntry> streams = new ConcurrentHashMap<>();
    private final SecureRandom secureRandom = new SecureRandom();
    private final Object wsWriteLock = new Object();
    private final Object stateLock = new Object();

    private final AtomicBoolean running = new AtomicBoolean(false);
    private final AtomicLong connectionGen = new AtomicLong(0);
    private final AtomicInteger statusSeq = new AtomicInteger(0);
    private final AtomicLong totalStreams = new AtomicLong(0);
    private final AtomicLong bytesSentToday = new AtomicLong(0);
    private final AtomicLong bytesReceivedToday = new AtomicLong(0);

    private volatile boolean foregroundStarted;
    private volatile boolean wifiOnly = true;
    private volatile boolean chargingOnly = false;
    private volatile long dailyCapBytes = DEFAULT_DAILY_CAP_BYTES;
    private volatile String currentState = "off"; // off | paused | connecting | connected | disconnected
    private volatile String pauseReason = "";
    private volatile String leaseId = "";
    private volatile String leaseExpiresAt = "";
    private volatile String deviceId = "";
    private volatile String deviceName = "";
    private volatile int maxStreams = DittoEgressProtocol.MAX_CONCURRENT_STREAMS;
    private volatile int closeCode = 0;
    private volatile boolean replaced = false;
    private volatile boolean revoked = false;
    private volatile boolean authFailed = false;
    private volatile String usageDate = "";

    private volatile Socket wsSocket;
    private volatile OutputStream wsOut;
    private volatile ScheduledFuture<?> heartbeatFuture;
    private volatile ConnectivityManager.NetworkCallback networkCallback;
    private volatile boolean powerReceiverRegistered;

    private final BroadcastReceiver powerReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (chargingOnly && !isDeviceCharging()) {
                pauseAndStop("charging_required");
            }
        }
    };

    private static final class StreamEntry {
        final long streamId;
        final long gen;
        volatile Socket socket;
        volatile boolean opening = true;
        volatile boolean closed = false;
        volatile boolean pendingEof = false;
        final Object lock = new Object();
        final ByteArrayOutputStream pendingWrites = new ByteArrayOutputStream();
        int sendWindow = DittoEgressProtocol.INITIAL_STREAM_WINDOW;
        int unackedRx = 0;
        ScheduledFuture<?> idleFuture;

        StreamEntry(long streamId, long gen) {
            this.streamId = streamId;
            this.gen = gen;
        }
    }

    private boolean isCurrentGen(long gen) {
        return running.get() && connectionGen.get() == gen;
    }

    public static JSObject getLastStatus(Context context) {
        synchronized (SNAPSHOT_LOCK) {
            if (lastStatusSnapshot == null) {
                long[] usage =
                    context != null ? readDailyUsageFromPrefs(context) : new long[] { 0L, 0L };
                JSObject snapshot = buildIdleSnapshot(
                    usage[0],
                    usage[1],
                    DEFAULT_DAILY_CAP_BYTES,
                    true,
                    false
                );
                if (context != null) {
                    lastStatusSnapshot = snapshot;
                }
                return cloneJson(snapshot);
            }
            return cloneJson(lastStatusSnapshot);
        }
    }

    private static JSObject buildIdleSnapshot(
        long sentToday,
        long receivedToday,
        long capBytes,
        boolean wifiOnly,
        boolean chargingOnly
    ) {
        JSObject st = new JSObject();
        st.put("seq", 0);
        st.put("platform", "android");
        st.put("deviceKind", "android");
        st.put("state", "off");
        st.put("connected", false);
        st.put("pauseReason", "");
        st.put("replaced", false);
        st.put("revoked", false);
        st.put("authFailed", false);
        st.put("closeCode", 0);
        st.put("leaseId", "");
        st.put("leaseExpiresAt", "");
        st.put("activeStreams", 0);
        st.put("totalStreams", 0);
        st.put("bytesSentToday", sentToday);
        st.put("bytesReceivedToday", receivedToday);
        st.put("dailyCapBytes", capBytes);
        st.put("wifiOnly", wifiOnly);
        st.put("chargingOnly", chargingOnly);
        return st;
    }

    private static JSObject cloneJson(JSObject src) {
        if (src == null) return new JSObject();
        try {
            return new JSObject(src.toString());
        } catch (Exception e) {
            return new JSObject();
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        ensureNotificationChannel();
        loadDailyUsage();
    }

    @Override
    public int onStartCommand(@Nullable Intent intent, int flags, int startId) {
        if (intent == null) {
            stopCleanly("off", "");
            return START_NOT_STICKY;
        }
        String action = intent.getAction();
        if (ACTION_STOP.equals(action)) {
            stopCleanly("off", "");
            return START_NOT_STICKY;
        }
        if (ACTION_KILL_SWITCH.equals(action)) {
            stopCleanly("off", "kill_switch");
            DittoMobileEgressPlugin.dispatchKillSwitch();
            return START_NOT_STICKY;
        }
        if (ACTION_RESET_USAGE.equals(action)) {
            boolean shouldStopSelf;
            synchronized (stateLock) {
                resetDailyUsage();
                if ("cap_reached".equals(pauseReason)) {
                    pauseReason = "";
                    if ("paused".equals(currentState)) {
                        currentState = "disconnected";
                    }
                }
                shouldStopSelf = !running.get();
            }
            updateNotification();
            publishStatus();
            if (shouldStopSelf) {
                stopSelf();
            }
            return START_NOT_STICKY;
        }
        if (ACTION_UPDATE_LIMITS.equals(action)) {
            wifiOnly = intent.getBooleanExtra(EXTRA_WIFI_ONLY, wifiOnly);
            chargingOnly = intent.getBooleanExtra(EXTRA_CHARGING_ONLY, chargingOnly);
            long cap = intent.getLongExtra(EXTRA_DAILY_CAP_BYTES, dailyCapBytes);
            if (cap > 0) dailyCapBytes = cap;
            if (running.get()) {
                String blockReason = checkPreconditions();
                if (blockReason != null) {
                    pauseAndStop(blockReason);
                    return START_NOT_STICKY;
                }
                updateNotification();
            }
            publishStatus();
            return START_NOT_STICKY;
        }
        if (ACTION_START.equals(action)) {
            boolean optIn = intent.getBooleanExtra(EXTRA_OPT_IN, false);
            String token = intent.getStringExtra(EXTRA_TOKEN);
            String apiBase = intent.getStringExtra(EXTRA_API_BASE);
            String devId = intent.getStringExtra(EXTRA_DEVICE_ID);
            String devName = intent.getStringExtra(EXTRA_DEVICE_NAME);
            boolean allowLocal = intent.getBooleanExtra(EXTRA_ALLOW_LOCAL, false);
            wifiOnly = intent.getBooleanExtra(EXTRA_WIFI_ONLY, true);
            chargingOnly = intent.getBooleanExtra(EXTRA_CHARGING_ONLY, false);
            long cap = intent.getLongExtra(EXTRA_DAILY_CAP_BYTES, DEFAULT_DAILY_CAP_BYTES);
            dailyCapBytes = cap > 0 ? cap : DEFAULT_DAILY_CAP_BYTES;

            if (!optIn || token == null || token.isEmpty() || apiBase == null || apiBase.isEmpty()) {
                stopCleanly("off", "opt_in_required");
                return START_NOT_STICKY;
            }

            deviceId = sanitizeId(devId);
            deviceName = devName != null && !devName.trim().isEmpty()
                ? devName.trim()
                : (Build.MANUFACTURER + " " + Build.MODEL).trim();

            loadDailyUsage();
            String blockReason = checkPreconditions();
            if (blockReason != null) {
                stopCleanly("paused", blockReason);
                return START_NOT_STICKY;
            }

            promoteToForeground(buildNotification("Connecting cloud browser relay…"));
            registerGuards();
            startTunnelAsync(token, apiBase, allowLocal);
            return START_NOT_STICKY;
        }

        return START_NOT_STICKY;
    }

    /**
     * Android 15+ (API 35) enforces a 6-hour / 24-hour cap on dataSync
     * foreground services and invokes onTimeout() before throwing
     * RemoteServiceException. Shut down gracefully immediately.
     */
    @Override
    public void onTimeout(int startId, int fgsType) {
        pauseAndStop("os_timeout");
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        stopCleanly("off", "app_closed");
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        connectionGen.incrementAndGet();
        running.set(false);
        unregisterGuards();
        tearDownConnection();
        ioExecutor.shutdownNow();
        scheduler.shutdownNow();
        foregroundStarted = false;
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private String checkPreconditions() {
        rolloverDailyUsageIfNeeded();
        if (bytesSentToday.get() + bytesReceivedToday.get() >= dailyCapBytes) {
            return "cap_reached";
        }
        if (wifiOnly && !isOnWifi()) {
            return "wifi_required";
        }
        if (chargingOnly && !isDeviceCharging()) {
            return "charging_required";
        }
        return null;
    }

    private boolean isOnWifi() {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return false;
        Network active = cm.getActiveNetwork();
        if (active == null) return false;
        NetworkCapabilities caps = cm.getNetworkCapabilities(active);
        return (
            caps != null &&
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) &&
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        );
    }

    private boolean isDeviceCharging() {
        IntentFilter filter = new IntentFilter(Intent.ACTION_BATTERY_CHANGED);
        Intent battery = registerReceiver(null, filter);
        if (battery == null) return false;
        int plugged = battery.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0);
        return plugged != 0;
    }

    private void registerGuards() {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm != null && networkCallback == null) {
            ConnectivityManager.NetworkCallback cb = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onLost(Network network) {
                    if (running.get() && wifiOnly && !isOnWifi()) {
                        pauseAndStop("wifi_required");
                    }
                }

                @Override
                public void onCapabilitiesChanged(Network network, NetworkCapabilities caps) {
                    if (
                        running.get() &&
                        wifiOnly &&
                        !caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                    ) {
                        pauseAndStop("wifi_required");
                    }
                }
            };
            try {
                cm.registerNetworkCallback(new NetworkRequest.Builder().build(), cb);
                networkCallback = cb;
            } catch (RuntimeException ignored) {
                // Best-effort network callback.
            }
        }
        if (!powerReceiverRegistered) {
            IntentFilter filter = new IntentFilter(Intent.ACTION_POWER_DISCONNECTED);
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    registerReceiver(powerReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
                } else {
                    registerReceiver(powerReceiver, filter);
                }
                powerReceiverRegistered = true;
            } catch (RuntimeException ignored) {
                // Best-effort power receiver.
            }
        }
    }

    private void unregisterGuards() {
        if (networkCallback != null) {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(
                Context.CONNECTIVITY_SERVICE
            );
            if (cm != null) {
                try {
                    cm.unregisterNetworkCallback(networkCallback);
                } catch (RuntimeException ignored) {
                    // Already unregistered.
                }
            }
            networkCallback = null;
        }
        if (powerReceiverRegistered) {
            try {
                unregisterReceiver(powerReceiver);
            } catch (RuntimeException ignored) {
                // Already unregistered.
            }
            powerReceiverRegistered = false;
        }
    }

    private void startTunnelAsync(String token, String apiBase, boolean allowLocal) {
        long gen = connectionGen.incrementAndGet();
        tearDownConnection();
        running.set(true);
        currentState = "connecting";
        pauseReason = "";
        replaced = false;
        revoked = false;
        authFailed = false;
        closeCode = 0;
        leaseId = "";
        leaseExpiresAt = "";
        publishStatus();

        ioExecutor.execute(() -> runWebSocketLoop(gen, token, apiBase, allowLocal));
    }

    private void runWebSocketLoop(long gen, String token, String apiBase, boolean allowLocal) {
        Socket socket = null;
        try {
            URI relayUri = DittoEgressPolicy.validateRelayUri(apiBase, allowLocal);
            boolean tls = "wss".equalsIgnoreCase(relayUri.getScheme());
            int port = relayUri.getPort() > 0 ? relayUri.getPort() : (tls ? 443 : 80);

            Socket plain = new Socket();
            plain.setTcpNoDelay(true);
            plain.connect(
                new InetSocketAddress(relayUri.getHost(), port),
                (int) WS_CONNECT_TIMEOUT_MS
            );

            if (tls) {
                SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
                SSLSocket ssl = (SSLSocket) factory.createSocket(
                    plain,
                    relayUri.getHost(),
                    port,
                    true
                );
                SSLParameters params = ssl.getSSLParameters();
                params.setEndpointIdentificationAlgorithm("HTTPS");
                params.setServerNames(java.util.Collections.singletonList(new SNIHostName(relayUri.getHost())));
                ssl.setSSLParameters(params);
                ssl.startHandshake();
                socket = ssl;
            } else {
                socket = plain;
            }

            InputStream in = new BufferedInputStream(socket.getInputStream(), 65536);
            OutputStream out = socket.getOutputStream();
            synchronized (wsWriteLock) {
                if (!isCurrentGen(gen)) {
                    closeQuietly(socket);
                    return;
                }
                wsSocket = socket;
                wsOut = out;
            }

            // RFC 6455 HTTP Upgrade — strictly NO Origin header, Bearer token auth.
            byte[] nonce = new byte[16];
            secureRandom.nextBytes(nonce);
            String wsKey = Base64.encodeToString(nonce, Base64.NO_WRAP);
            String hostHeader =
                (relayUri.getPort() > 0)
                    ? relayUri.getHost() + ":" + relayUri.getPort()
                    : relayUri.getHost();
            StringBuilder req = new StringBuilder();
            req.append("GET ").append(relayUri.getRawPath()).append(" HTTP/1.1\r\n");
            req.append("Host: ").append(hostHeader).append("\r\n");
            req.append("Upgrade: websocket\r\n");
            req.append("Connection: Upgrade\r\n");
            req.append("Sec-WebSocket-Key: ").append(wsKey).append("\r\n");
            req.append("Sec-WebSocket-Version: 13\r\n");
            req.append("Authorization: Bearer ").append(token).append("\r\n");
            req.append("\r\n");
            synchronized (wsWriteLock) {
                if (!isCurrentGen(gen) || wsOut != out) return;
                out.write(req.toString().getBytes(StandardCharsets.US_ASCII));
                out.flush();
            }

            verifyUpgradeResponse(in, wsKey);

            boolean ready = false;
            int receivedCloseCode = 0;
            ByteArrayOutputStream fragBuf = new ByteArrayOutputStream();
            int fragOpcode = -1;

            while (isCurrentGen(gen)) {
                WsFrame frame = readWsFrame(in);
                if (frame == null || !isCurrentGen(gen)) break;

                if (frame.opcode == 0x8) {
                    if (frame.payload.length >= 2) {
                        receivedCloseCode =
                            ((frame.payload[0] & 0xff) << 8) | (frame.payload[1] & 0xff);
                    }
                    break;
                }
                if (frame.opcode == 0x9) {
                    sendWsFrame(gen, 0xA, frame.payload);
                    continue;
                }
                if (frame.opcode == 0xA) {
                    continue;
                }

                int effectiveOpcode = frame.opcode;
                byte[] messageBytes = frame.payload;
                if (frame.opcode == 0x0) {
                    if (fragOpcode < 0) break;
                    if (fragBuf.size() + frame.payload.length > DittoEgressProtocol.MAX_FRAME_BYTES) {
                        break;
                    }
                    fragBuf.write(frame.payload);
                    if (!frame.fin) continue;
                    effectiveOpcode = fragOpcode;
                    messageBytes = fragBuf.toByteArray();
                    fragBuf.reset();
                    fragOpcode = -1;
                } else if (!frame.fin) {
                    fragBuf.reset();
                    fragOpcode = frame.opcode;
                    fragBuf.write(frame.payload);
                    continue;
                }

                if (!isCurrentGen(gen)) break;

                if (effectiveOpcode == 0x1) {
                    String text = new String(messageBytes, StandardCharsets.UTF_8);
                    JSONObject msg = new JSONObject(text);
                    String type = msg.optString("type", "");
                    if (!ready) {
                        String lid = msg.optString("leaseId", "");
                        if (!"ready".equals(type) || !UUID_PATTERN.matcher(lid).matches()) {
                            break;
                        }
                        if (!isCurrentGen(gen)) break;
                        ready = true;
                        leaseId = lid;
                        leaseExpiresAt = msg.optString("leaseExpiresAt", "");
                        int srvMax = msg.optInt("maxStreams", DittoEgressProtocol.MAX_CONCURRENT_STREAMS);
                        maxStreams =
                            srvMax > 0
                                ? Math.min(DittoEgressProtocol.MAX_CONCURRENT_STREAMS, srvMax)
                                : DittoEgressProtocol.MAX_CONCURRENT_STREAMS;
                        int hbSec = msg.optInt("heartbeatIntervalSec", DEFAULT_HEARTBEAT_SEC);
                        if (hbSec < 5 || hbSec > 300) hbSec = DEFAULT_HEARTBEAT_SEC;

                        sendHello(gen);
                        startHeartbeat(gen, hbSec);

                        if (!isCurrentGen(gen)) break;
                        currentState = "connected";
                        updateNotification();
                        publishStatus();
                    } else if ("heartbeat.ack".equals(type)) {
                        String exp = msg.optString("leaseExpiresAt", "");
                        if (!exp.isEmpty() && isCurrentGen(gen)) leaseExpiresAt = exp;
                    } else if ("ping".equals(type)) {
                        JSONObject pong = new JSONObject();
                        pong.put("type", "pong");
                        sendText(gen, pong);
                    } else if ("auth.challenge".equals(type)) {
                        // Mobile devices use Firebase Bearer auth today; if an enrolled
                        // host key challenge arrives without a local key, fail closed.
                        if (isCurrentGen(gen)) {
                            authFailed = true;
                        }
                        receivedCloseCode = DittoEgressProtocol.CLOSE_CODE_TOKEN_EXPIRED;
                        break;
                    }
                } else if (effectiveOpcode == 0x2 && ready) {
                    handleBinaryFrame(gen, messageBytes);
                }
            }

            if (isCurrentGen(gen)) {
                closeCode = receivedCloseCode;
                replaced = receivedCloseCode == DittoEgressProtocol.CLOSE_CODE_REPLACED;
                revoked = receivedCloseCode == DittoEgressProtocol.CLOSE_CODE_REVOKED;
                if (receivedCloseCode == 1008) {
                    authFailed = true;
                }
                stopCleanly("disconnected", revoked ? "revoked" : (replaced ? "replaced" : ""));
            }
        } catch (Exception e) {
            if (isCurrentGen(gen)) {
                stopCleanly("disconnected", "");
            }
        } finally {
            synchronized (wsWriteLock) {
                if (wsSocket == socket) {
                    wsSocket = null;
                    wsOut = null;
                }
            }
            closeQuietly(socket);
        }
    }

    private void sendHello(long gen) throws Exception {
        JSONObject env = new JSONObject();
        Locale loc = Locale.getDefault();
        String tag = loc.toLanguageTag();
        env.put("locale", tag);
        env.put("acceptLanguage", tag);
        env.put("timezone", TimeZone.getDefault().getID());

        JSONObject hello = new JSONObject();
        hello.put("type", "hello");
        if (!deviceId.isEmpty()) hello.put("deviceId", deviceId);
        hello.put("deviceKind", "android");
        if (!deviceName.isEmpty()) hello.put("deviceName", deviceName);
        hello.put("env", env);
        sendText(gen, hello);
    }

    private void startHeartbeat(long gen, int intervalSec) {
        if (heartbeatFuture != null) {
            heartbeatFuture.cancel(false);
        }
        heartbeatFuture = scheduler.scheduleAtFixedRate(
            () -> {
                if (!isCurrentGen(gen)) return;
                String blockReason = checkPreconditions();
                if (blockReason != null) {
                    if (isCurrentGen(gen)) {
                        pauseAndStop(blockReason);
                    }
                    return;
                }
                try {
                    JSONObject hb = new JSONObject();
                    hb.put("type", "heartbeat");
                    hb.put("ts", System.currentTimeMillis());
                    hb.put("activeStreams", streams.size());
                    sendText(gen, hb);
                } catch (Exception ignored) {
                    // Read loop handles disconnect.
                }
            },
            intervalSec,
            intervalSec,
            TimeUnit.SECONDS
        );
    }

    private void handleBinaryFrame(long gen, byte[] raw) {
        if (!isCurrentGen(gen)) return;
        DittoEgressProtocol.Frame frame = DittoEgressProtocol.decodeFrame(raw);
        if (frame == null || frame.streamId == 0L) return;

        if (frame.type == DittoEgressProtocol.FRAME_OPEN) {
            handleOpen(gen, frame.streamId, frame.payload);
            return;
        }

        StreamEntry entry = streams.get(frame.streamId);
        if (entry == null || entry.closed || entry.gen != gen) return;

        if (frame.type == DittoEgressProtocol.FRAME_DATA) {
            if (frame.payload.length > DittoEgressProtocol.MAX_CHUNK_BYTES) {
                closeStream(frame.streamId, true);
                return;
            }
            if (!recordBytesAndCheckCap(frame.payload.length, 0)) {
                if (isCurrentGen(gen)) {
                    pauseAndStop("cap_reached");
                }
                return;
            }
            touchIdle(entry);
            synchronized (entry.lock) {
                if (entry.closed) return;
                if (entry.opening || entry.socket == null) {
                    if (
                        entry.pendingWrites.size() + frame.payload.length >
                        DittoEgressProtocol.INITIAL_STREAM_WINDOW
                    ) {
                        closeStream(frame.streamId, true);
                        return;
                    }
                    entry.pendingWrites.write(frame.payload, 0, frame.payload.length);
                    return;
                }
            }
            writeToStream(entry, frame.payload);
            return;
        }

        if (frame.type == DittoEgressProtocol.FRAME_WINDOW) {
            long delta = DittoEgressProtocol.decodeWindowDelta(frame.payload);
            synchronized (entry.lock) {
                entry.sendWindow =
                    (int) Math.min(
                        (long) entry.sendWindow + delta,
                        (long) DittoEgressProtocol.INITIAL_STREAM_WINDOW
                    );
                entry.lock.notifyAll();
            }
            return;
        }

        if (frame.type == DittoEgressProtocol.FRAME_EOF) {
            synchronized (entry.lock) {
                if (entry.opening || entry.socket == null) {
                    entry.pendingEof = true;
                    return;
                }
            }
            try {
                entry.socket.shutdownOutput();
            } catch (IOException ignored) {
                // Ignore half-close errors.
            }
            return;
        }

        if (frame.type == DittoEgressProtocol.FRAME_CLOSE) {
            closeStream(frame.streamId, false);
        }
    }

    private void handleOpen(long gen, long streamId, byte[] payload) {
        if (!isCurrentGen(gen)) return;
        if (streams.containsKey(streamId)) {
            sendBinaryQuietly(gen, DittoEgressProtocol.encodeOpenErr(streamId, "invalid", "duplicate stream id"));
            return;
        }
        if (streams.size() >= maxStreams) {
            sendBinaryQuietly(
                gen,
                DittoEgressProtocol.encodeOpenErr(
                    streamId,
                    "limit_exceeded",
                    "too many concurrent streams"
                )
            );
            return;
        }
        final String host;
        final int port;
        try {
            JSONObject req = new JSONObject(new String(payload, StandardCharsets.UTF_8));
            host = req.optString("host", "");
            port = req.optInt("port", -1);
        } catch (Exception e) {
            sendBinaryQuietly(
                gen,
                DittoEgressProtocol.encodeOpenErr(streamId, "invalid", "malformed open frame")
            );
            return;
        }

        final DittoEgressPolicy.ValidatedTarget validated;
        try {
            validated = DittoEgressPolicy.validateTarget(host, port);
        } catch (DittoEgressPolicy.PolicyException pe) {
            sendBinaryQuietly(
                gen,
                DittoEgressProtocol.encodeOpenErr(streamId, pe.code, pe.getMessage())
            );
            return;
        }

        if (!rateLimiter.allow(validated.host, System.currentTimeMillis())) {
            sendBinaryQuietly(
                gen,
                DittoEgressProtocol.encodeOpenErr(
                    streamId,
                    "rate_limited",
                    "too many connections to destination host"
                )
            );
            return;
        }

        StreamEntry entry = new StreamEntry(streamId, gen);
        streams.put(streamId, entry);
        totalStreams.incrementAndGet();
        touchIdle(entry);
        publishStatus();

        ioExecutor.execute(() -> {
            Socket remote;
            try {
                remote = DittoEgressPolicy.safeDial(host, port);
            } catch (DittoEgressPolicy.PolicyException pe) {
                streams.remove(streamId, entry);
                cancelIdle(entry);
                if (isCurrentGen(gen)) {
                    sendBinaryQuietly(
                        gen,
                        DittoEgressProtocol.encodeOpenErr(streamId, pe.code, pe.getMessage())
                    );
                    publishStatus();
                }
                return;
            }

            byte[] queued;
            boolean shouldEof;
            synchronized (entry.lock) {
                if (entry.closed || !isCurrentGen(gen)) {
                    closeQuietly(remote);
                    streams.remove(streamId, entry);
                    cancelIdle(entry);
                    return;
                }
                entry.socket = remote;
                entry.opening = false;
                queued = entry.pendingWrites.toByteArray();
                entry.pendingWrites.reset();
                shouldEof = entry.pendingEof;
                entry.pendingEof = false;
            }

            sendBinaryQuietly(gen, DittoEgressProtocol.encodeFrame(DittoEgressProtocol.FRAME_OPEN_OK, streamId, null));

            if (queued.length > 0) {
                writeToStream(entry, queued);
            }
            if (shouldEof && !entry.closed) {
                try {
                    remote.shutdownOutput();
                } catch (IOException ignored) {
                    // Ignore half-close error.
                }
            }

            pumpRemoteToWs(entry, remote);
        });
    }

    private void writeToStream(StreamEntry entry, byte[] payload) {
        Socket sock = entry.socket;
        if (sock == null || entry.closed || !isCurrentGen(entry.gen)) return;
        try {
            OutputStream os = sock.getOutputStream();
            os.write(payload);
            os.flush();
            int ackDelta = 0;
            synchronized (entry.lock) {
                entry.unackedRx += payload.length;
                if (entry.unackedRx >= DittoEgressProtocol.WINDOW_REFILL_THRESHOLD) {
                    ackDelta = entry.unackedRx;
                    entry.unackedRx = 0;
                }
            }
            if (ackDelta > 0) {
                sendBinaryQuietly(entry.gen, DittoEgressProtocol.encodeWindow(entry.streamId, ackDelta));
            }
        } catch (IOException e) {
            closeStream(entry, true);
        }
    }

    private void pumpRemoteToWs(StreamEntry entry, Socket remote) {
        byte[] buf = new byte[DittoEgressProtocol.MAX_CHUNK_BYTES];
        try {
            InputStream is = remote.getInputStream();
            while (!entry.closed && isCurrentGen(entry.gen)) {
                synchronized (entry.lock) {
                    while (!entry.closed && isCurrentGen(entry.gen) && entry.sendWindow <= 0) {
                        try {
                            entry.lock.wait(1000L);
                        } catch (InterruptedException ie) {
                            Thread.currentThread().interrupt();
                            break;
                        }
                    }
                }
                if (entry.closed || !isCurrentGen(entry.gen)) break;

                int n = is.read(buf);
                if (n < 0) {
                    if (!entry.closed && isCurrentGen(entry.gen)) {
                        sendBinaryQuietly(
                            entry.gen,
                            DittoEgressProtocol.encodeFrame(
                                DittoEgressProtocol.FRAME_EOF,
                                entry.streamId,
                                null
                            )
                        );
                    }
                    break;
                }
                if (n == 0) continue;

                if (!recordBytesAndCheckCap(0, n)) {
                    if (isCurrentGen(entry.gen)) {
                        pauseAndStop("cap_reached");
                    }
                    return;
                }
                touchIdle(entry);
                byte[] slice = new byte[n];
                System.arraycopy(buf, 0, slice, 0, n);
                synchronized (entry.lock) {
                    entry.sendWindow -= n;
                }
                sendBinaryQuietly(
                    entry.gen,
                    DittoEgressProtocol.encodeFrame(
                        DittoEgressProtocol.FRAME_DATA,
                        entry.streamId,
                        slice
                    )
                );
            }
        } catch (IOException ignored) {
            // Stream closed or reset.
        } finally {
            closeStream(entry, true);
        }
    }

    private void touchIdle(StreamEntry entry) {
        synchronized (entry.lock) {
            if (entry.idleFuture != null) {
                entry.idleFuture.cancel(false);
            }
            if (!entry.closed && !scheduler.isShutdown()) {
                entry.idleFuture = scheduler.schedule(
                    () -> closeStream(entry, true),
                    STREAM_IDLE_TIMEOUT_MS,
                    TimeUnit.MILLISECONDS
                );
            }
        }
    }

    private void cancelIdle(StreamEntry entry) {
        synchronized (entry.lock) {
            if (entry.idleFuture != null) {
                entry.idleFuture.cancel(false);
                entry.idleFuture = null;
            }
        }
    }

    private void closeStream(long streamId, boolean notifyBackend) {
        StreamEntry entry = streams.get(streamId);
        if (entry != null) {
            closeStream(entry, notifyBackend);
        }
    }

    private void closeStream(StreamEntry entry, boolean notifyBackend) {
        if (entry == null) return;
        streams.remove(entry.streamId, entry);
        Socket sock;
        synchronized (entry.lock) {
            if (entry.closed) return;
            entry.closed = true;
            sock = entry.socket;
            entry.socket = null;
            if (entry.idleFuture != null) {
                entry.idleFuture.cancel(false);
                entry.idleFuture = null;
            }
            entry.lock.notifyAll();
        }
        closeQuietly(sock);
        if (notifyBackend && isCurrentGen(entry.gen)) {
            sendBinaryQuietly(
                entry.gen,
                DittoEgressProtocol.encodeFrame(
                    DittoEgressProtocol.FRAME_CLOSE,
                    entry.streamId,
                    null
                )
            );
        }
        if (isCurrentGen(entry.gen)) {
            publishStatus();
        }
    }

    private boolean recordBytesAndCheckCap(long sentDelta, long receivedDelta) {
        rolloverDailyUsageIfNeeded();
        long sent = bytesSentToday.addAndGet(sentDelta);
        long recv = bytesReceivedToday.addAndGet(receivedDelta);
        if ((sent + recv) % (256 * 1024) < Math.max(1L, sentDelta + receivedDelta)) {
            persistDailyUsage();
        }
        return (sent + recv) < dailyCapBytes;
    }

    private void pauseAndStop(String reason) {
        stopCleanly("paused", reason);
    }

    private void stopCleanly(String nextState, String reason) {
        synchronized (stateLock) {
            if (
                "cap_reached".equals(reason) &&
                bytesSentToday.get() + bytesReceivedToday.get() < dailyCapBytes
            ) {
                return;
            }
            connectionGen.incrementAndGet();
            running.set(false);
            unregisterGuards();
            tearDownConnection();
            persistDailyUsage();
            currentState = nextState;
            pauseReason = reason == null ? "" : reason;
            leaseId = "";
            leaseExpiresAt = "";
        }
        publishStatus();

        if (foregroundStarted) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                stopForeground(true);
            }
            foregroundStarted = false;
        }
        stopSelf();
    }

    private void tearDownConnection() {
        if (heartbeatFuture != null) {
            heartbeatFuture.cancel(true);
            heartbeatFuture = null;
        }
        for (Long sid : streams.keySet()) {
            closeStream(sid, false);
        }
        streams.clear();
        rateLimiter.clear();
        Socket s;
        synchronized (wsWriteLock) {
            s = wsSocket;
            wsSocket = null;
            wsOut = null;
        }
        closeQuietly(s);
    }

    private void verifyUpgradeResponse(InputStream in, String wsKey) throws IOException {
        String statusLine = readHttpLine(in);
        if (statusLine == null || !statusLine.contains(" 101 ")) {
            throw new IOException("WebSocket upgrade failed");
        }
        String acceptHeader = null;
        String line;
        while ((line = readHttpLine(in)) != null && !line.isEmpty()) {
            int colon = line.indexOf(':');
            if (colon > 0) {
                String name = line.substring(0, colon).trim();
                if ("Sec-WebSocket-Accept".equalsIgnoreCase(name)) {
                    acceptHeader = line.substring(colon + 1).trim();
                }
            }
        }
        try {
            MessageDigest sha1 = MessageDigest.getInstance("SHA-1");
            byte[] digest = sha1.digest((wsKey + WS_GUID).getBytes(StandardCharsets.US_ASCII));
            String expected = Base64.encodeToString(digest, Base64.NO_WRAP);
            if (!expected.equals(acceptHeader)) {
                throw new IOException("Invalid Sec-WebSocket-Accept");
            }
        } catch (IOException ioe) {
            throw ioe;
        } catch (Exception e) {
            throw new IOException("SHA-1 unavailable");
        }
    }

    private static String readHttpLine(InputStream in) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        int prev = -1;
        while (true) {
            int b = in.read();
            if (b < 0) return buf.size() == 0 ? null : buf.toString("US-ASCII");
            if (b == '\n') {
                byte[] arr = buf.toByteArray();
                int len = arr.length;
                if (len > 0 && arr[len - 1] == '\r') len--;
                return new String(arr, 0, len, StandardCharsets.US_ASCII);
            }
            if (buf.size() > 8192) throw new IOException("HTTP header line too long");
            buf.write(b);
            prev = b;
        }
    }

    private static final class WsFrame {
        final boolean fin;
        final int opcode;
        final byte[] payload;

        WsFrame(boolean fin, int opcode, byte[] payload) {
            this.fin = fin;
            this.opcode = opcode;
            this.payload = payload;
        }
    }

    private static WsFrame readWsFrame(InputStream in) throws IOException {
        int b0 = in.read();
        if (b0 < 0) return null;
        int b1 = in.read();
        if (b1 < 0) throw new EOFException();
        boolean fin = (b0 & 0x80) != 0;
        int opcode = b0 & 0x0f;
        boolean masked = (b1 & 0x80) != 0;
        long len = b1 & 0x7f;
        if (len == 126) {
            int hi = in.read();
            int lo = in.read();
            if (hi < 0 || lo < 0) throw new EOFException();
            len = ((hi & 0xff) << 8) | (lo & 0xff);
        } else if (len == 127) {
            len = 0;
            for (int i = 0; i < 8; i++) {
                int x = in.read();
                if (x < 0) throw new EOFException();
                len = (len << 8) | (x & 0xff);
            }
        }
        if (len < 0 || len > DittoEgressProtocol.MAX_FRAME_BYTES) {
            throw new IOException("WebSocket frame exceeds max limit");
        }
        byte[] mask = null;
        if (masked) {
            mask = new byte[4];
            readFully(in, mask);
        }
        byte[] payload = new byte[(int) len];
        if (len > 0) {
            readFully(in, payload);
            if (mask != null) {
                for (int i = 0; i < payload.length; i++) {
                    payload[i] ^= mask[i & 3];
                }
            }
        }
        return new WsFrame(fin, opcode, payload);
    }

    private static void readFully(InputStream in, byte[] buf) throws IOException {
        int off = 0;
        while (off < buf.length) {
            int r = in.read(buf, off, buf.length - off);
            if (r < 0) throw new EOFException();
            off += r;
        }
    }

    private void sendText(long gen, JSONObject obj) throws IOException {
        sendWsFrame(gen, 0x1, obj.toString().getBytes(StandardCharsets.UTF_8));
    }

    private void sendBinaryQuietly(long gen, byte[] data) {
        try {
            sendWsFrame(gen, 0x2, data);
        } catch (IOException ignored) {
            // Connection read loop handles teardown.
        }
    }

    private void sendWsFrame(long gen, int opcode, byte[] payload) throws IOException {
        if (!isCurrentGen(gen)) throw new IOException("WebSocket generation superseded");
        int len = payload == null ? 0 : payload.length;
        byte[] mask = new byte[4];
        secureRandom.nextBytes(mask);

        ByteArrayOutputStream frame = new ByteArrayOutputStream(len + 14);
        frame.write(0x80 | (opcode & 0x0f));
        if (len <= 125) {
            frame.write(0x80 | len);
        } else if (len <= 65535) {
            frame.write(0x80 | 126);
            frame.write((len >>> 8) & 0xff);
            frame.write(len & 0xff);
        } else {
            frame.write(0x80 | 127);
            for (int i = 7; i >= 0; i--) {
                frame.write((int) (((long) len >>> (i * 8)) & 0xff));
            }
        }
        frame.write(mask);
        if (len > 0) {
            byte[] masked = new byte[len];
            for (int i = 0; i < len; i++) {
                masked[i] = (byte) (payload[i] ^ mask[i & 3]);
            }
            frame.write(masked);
        }
        synchronized (wsWriteLock) {
            if (!isCurrentGen(gen)) throw new IOException("WebSocket generation superseded");
            OutputStream currentOut = wsOut;
            if (currentOut == null) throw new IOException("WebSocket closed");
            currentOut.write(frame.toByteArray());
            currentOut.flush();
        }
    }

    private void publishStatus() {
        JSObject st = new JSObject();
        st.put("seq", statusSeq.incrementAndGet());
        st.put("platform", "android");
        st.put("deviceKind", "android");
        st.put("state", currentState);
        st.put("connected", "connected".equals(currentState) && running.get());
        st.put("pauseReason", pauseReason);
        st.put("replaced", replaced);
        st.put("revoked", revoked);
        st.put("authFailed", authFailed);
        st.put("closeCode", closeCode);
        st.put("leaseId", leaseId);
        st.put("leaseExpiresAt", leaseExpiresAt);
        st.put("activeStreams", streams.size());
        st.put("totalStreams", totalStreams.get());
        st.put("bytesSentToday", bytesSentToday.get());
        st.put("bytesReceivedToday", bytesReceivedToday.get());
        st.put("dailyCapBytes", dailyCapBytes);
        st.put("wifiOnly", wifiOnly);
        st.put("chargingOnly", chargingOnly);

        synchronized (SNAPSHOT_LOCK) {
            lastStatusSnapshot = st;
        }
        DittoMobileEgressPlugin.dispatchStatus(cloneJson(st));
    }

    private void promoteToForeground(Notification notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            );
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
        foregroundStarted = true;
    }

    private void updateNotification() {
        if (!foregroundStarted) return;
        NotificationManager manager = (NotificationManager) getSystemService(
            Context.NOTIFICATION_SERVICE
        );
        if (manager == null) return;
        String text = buildNotificationText();
        manager.notify(NOTIFICATION_ID, buildNotification(text));
    }

    private String buildNotificationText() {
        long usedMb = (bytesSentToday.get() + bytesReceivedToday.get()) / (1024L * 1024L);
        long capMb = Math.max(1L, dailyCapBytes / (1024L * 1024L));
        int active = streams.size();
        if (active > 0) {
            return "Active (" + active + " connections) · " + usedMb + "/" + capMb + " MB today";
        }
        return "Ready on Wi-Fi · " + usedMb + "/" + capMb + " MB today";
    }

    private void ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) getSystemService(
            Context.NOTIFICATION_SERVICE
        );
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "Cloud Browser Relay",
            NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription(
            "Shows when your Ditto cloud browser is using this phone's connection"
        );
        channel.setShowBadge(false);
        channel.setSound(null, null);
        channel.enableVibration(false);
        manager.createNotificationChannel(channel);
    }

    private Notification buildNotification(String statusText) {
        int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            pendingFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.setFlags(
            Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP
        );
        PendingIntent contentIntent = PendingIntent.getActivity(
            this,
            10,
            launchIntent,
            pendingFlags
        );
        Intent stopIntent = new Intent(this, DittoMobileEgressService.class);
        stopIntent.setAction(ACTION_KILL_SWITCH);
        PendingIntent stopPendingIntent = PendingIntent.getService(
            this,
            11,
            stopIntent,
            pendingFlags
        );
        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Ditto Cloud Browser Relay")
            .setContentText(statusText)
            .setSmallIcon(R.drawable.ic_stat_ditto)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(contentIntent)
            .addAction(0, "Stop", stopPendingIntent)
            .build();
    }

    private static String todayKey() {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
    }

    private static long[] readDailyUsageFromPrefs(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_USAGE, Context.MODE_PRIVATE);
        String today = todayKey();
        if (!today.equals(prefs.getString(KEY_USAGE_DATE, ""))) {
            return new long[] { 0L, 0L };
        }
        return new long[] {
            Math.max(0L, prefs.getLong(KEY_BYTES_SENT, 0L)),
            Math.max(0L, prefs.getLong(KEY_BYTES_RECEIVED, 0L)),
        };
    }

    private void loadDailyUsage() {
        String today = todayKey();
        SharedPreferences prefs = getSharedPreferences(PREFS_USAGE, Context.MODE_PRIVATE);
        if (today.equals(prefs.getString(KEY_USAGE_DATE, ""))) {
            usageDate = today;
            bytesSentToday.set(Math.max(0L, prefs.getLong(KEY_BYTES_SENT, 0L)));
            bytesReceivedToday.set(Math.max(0L, prefs.getLong(KEY_BYTES_RECEIVED, 0L)));
        } else {
            usageDate = today;
            bytesSentToday.set(0L);
            bytesReceivedToday.set(0L);
            persistDailyUsage();
        }
    }

    private void rolloverDailyUsageIfNeeded() {
        String today = todayKey();
        if (!today.equals(usageDate)) {
            usageDate = today;
            bytesSentToday.set(0L);
            bytesReceivedToday.set(0L);
            persistDailyUsage();
        }
    }

    private void resetDailyUsage() {
        usageDate = todayKey();
        bytesSentToday.set(0L);
        bytesReceivedToday.set(0L);
        persistDailyUsage();
    }

    private void persistDailyUsage() {
        SharedPreferences prefs = getSharedPreferences(PREFS_USAGE, Context.MODE_PRIVATE);
        prefs
            .edit()
            .putString(KEY_USAGE_DATE, usageDate.isEmpty() ? todayKey() : usageDate)
            .putLong(KEY_BYTES_SENT, bytesSentToday.get())
            .putLong(KEY_BYTES_RECEIVED, bytesReceivedToday.get())
            .apply();
    }

    private static String sanitizeId(String raw) {
        if (raw == null) return "";
        String trimmed = raw.trim();
        StringBuilder sb = new StringBuilder(Math.min(trimmed.length(), 64));
        for (int i = 0; i < trimmed.length() && sb.length() < 64; i++) {
            char c = trimmed.charAt(i);
            if (c > 0x20 && c < 0x7f) sb.append(c);
        }
        return sb.toString();
    }

    private static void closeQuietly(Socket s) {
        if (s != null) {
            try {
                s.close();
            } catch (IOException ignored) {
                // Best-effort close.
            }
        }
    }
}
