package ai.omniaura.ditto;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

/**
 * Foreground service keeping Ditto Live Mode's microphone capture, audio
 * playback, and WebSocket relay alive while the Android screen is off.
 */
public class DittoLiveAudioService extends Service {

    public static final String ACTION_START = "ai.omniaura.ditto.action.LIVE_AUDIO_START";
    public static final String ACTION_UPDATE = "ai.omniaura.ditto.action.LIVE_AUDIO_UPDATE";
    public static final String ACTION_STOP = "ai.omniaura.ditto.action.LIVE_AUDIO_STOP";
    public static final String ACTION_TOGGLE_MUTE = "ai.omniaura.ditto.action.LIVE_AUDIO_TOGGLE_MUTE";
    public static final String ACTION_END_SESSION = "ai.omniaura.ditto.action.LIVE_AUDIO_END_SESSION";

    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_STATUS = "status";
    public static final String EXTRA_MUTED = "muted";

    private static final String CHANNEL_ID = "ditto_live_session";
    private static final int NOTIFICATION_ID = 4101;
    private static final long WAKE_LOCK_TIMEOUT_MS = 4L * 60L * 60L * 1000L;
    private static final long WAKE_LOCK_RENEW_INTERVAL_MS = 3L * 60L * 60L * 1000L;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock wakeLock;
    private AudioManager audioManager;
    private AudioFocusRequest audioFocusRequest;
    private boolean hasAudioFocus;
    private boolean focusInterrupted;
    private boolean foregroundStarted;

    private final Runnable wakeLockRenewRunnable = () -> {
        if (foregroundStarted) {
            acquireWakeLock();
        }
    };

    private final AudioManager.OnAudioFocusChangeListener audioFocusListener =
        focusChange -> {
            if (
                focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT ||
                focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK
            ) {
                focusInterrupted = true;
                DittoLiveAudioSessionPlugin.dispatchInterruption("began", null);
            } else if (focusChange == AudioManager.AUDIOFOCUS_GAIN) {
                hasAudioFocus = true;
                if (focusInterrupted) {
                    focusInterrupted = false;
                    DittoLiveAudioSessionPlugin.dispatchInterruption("ended", true);
                }
            } else if (focusChange == AudioManager.AUDIOFOCUS_LOSS) {
                abandonAudioFocus();
                focusInterrupted = true;
                DittoLiveAudioSessionPlugin.dispatchInterruption("began", null);
            }
        };

    @Override
    public void onCreate() {
        super.onCreate();
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        ensureNotificationChannel();
    }

    @Override
    public int onStartCommand(@Nullable Intent intent, int flags, int startId) {
        if (intent == null) {
            stopServiceCleanly();
            return START_NOT_STICKY;
        }

        String action = intent.getAction();
        if (ACTION_STOP.equals(action)) {
            stopServiceCleanly();
            return START_NOT_STICKY;
        }

        if (ACTION_TOGGLE_MUTE.equals(action)) {
            DittoLiveAudioSessionPlugin.dispatchAction("toggleMute");
            return START_NOT_STICKY;
        }

        if (ACTION_END_SESSION.equals(action)) {
            DittoLiveAudioSessionPlugin.dispatchAction("endSession");
            stopServiceCleanly();
            return START_NOT_STICKY;
        }

        String title = intent.getStringExtra(EXTRA_TITLE);
        String status = intent.getStringExtra(EXTRA_STATUS);
        boolean muted = intent.getBooleanExtra(EXTRA_MUTED, false);

        if (title == null || title.isEmpty()) {
            title = "Ditto Live";
        }
        if (status == null || status.isEmpty()) {
            status = muted ? "Muted" : "Listening";
        }

        Notification notification = buildNotification(title, status, muted);
        if (!foregroundStarted || ACTION_START.equals(action)) {
            promoteToForeground(notification);
            acquireWakeLock();
            requestAudioFocus();
        } else {
            NotificationManager manager = (NotificationManager) getSystemService(
                Context.NOTIFICATION_SERVICE
            );
            if (manager != null) {
                manager.notify(NOTIFICATION_ID, notification);
            }
            acquireWakeLock();
        }

        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        stopServiceCleanly();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        releaseWakeLock();
        abandonAudioFocus();
        foregroundStarted = false;
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void promoteToForeground(Notification notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            int serviceType = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK;
            boolean hasMicPermission =
                ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) ==
                PackageManager.PERMISSION_GRANTED;
            if (hasMicPermission) {
                serviceType |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
            }
            startForeground(NOTIFICATION_ID, notification, serviceType);
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
            );
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
        foregroundStarted = true;
    }

    private void stopServiceCleanly() {
        releaseWakeLock();
        abandonAudioFocus();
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

    private void ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager = (NotificationManager) getSystemService(
            Context.NOTIFICATION_SERVICE
        );
        if (manager == null) {
            return;
        }
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "Live Mode",
            NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("Keeps Ditto Live voice active while your screen is off");
        channel.setShowBadge(false);
        channel.setSound(null, null);
        channel.enableVibration(false);
        manager.createNotificationChannel(channel);
    }

    private Notification buildNotification(String title, String status, boolean muted) {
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
            0,
            launchIntent,
            pendingFlags
        );

        Intent muteIntent = new Intent(this, DittoLiveAudioService.class);
        muteIntent.setAction(ACTION_TOGGLE_MUTE);
        PendingIntent mutePendingIntent = PendingIntent.getService(
            this,
            1,
            muteIntent,
            pendingFlags
        );

        Intent endIntent = new Intent(this, DittoLiveAudioService.class);
        endIntent.setAction(ACTION_END_SESSION);
        PendingIntent endPendingIntent = PendingIntent.getService(
            this,
            2,
            endIntent,
            pendingFlags
        );

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(title)
            .setContentText(status)
            .setSmallIcon(R.drawable.ic_stat_ditto)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(contentIntent)
            .addAction(0, muted ? "Unmute" : "Mute", mutePendingIntent)
            .addAction(0, "End", endPendingIntent)
            .build();
    }

    private void acquireWakeLock() {
        PowerManager powerManager = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (powerManager == null) {
            return;
        }
        if (wakeLock == null) {
            wakeLock = powerManager.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "ai.omniaura.ditto:LiveModeAudio"
            );
            wakeLock.setReferenceCounted(false);
        }
        wakeLock.acquire(WAKE_LOCK_TIMEOUT_MS);
        mainHandler.removeCallbacks(wakeLockRenewRunnable);
        if (foregroundStarted) {
            mainHandler.postDelayed(wakeLockRenewRunnable, WAKE_LOCK_RENEW_INTERVAL_MS);
        }
    }

    private void releaseWakeLock() {
        mainHandler.removeCallbacks(wakeLockRenewRunnable);
        if (wakeLock != null && wakeLock.isHeld()) {
            wakeLock.release();
        }
        wakeLock = null;
    }

    @SuppressWarnings("deprecation")
    private void requestAudioFocus() {
        if (audioManager == null || hasAudioFocus) {
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            AudioAttributes attributes = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build();
            audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(attributes)
                .setAcceptsDelayedFocusGain(true)
                .setOnAudioFocusChangeListener(audioFocusListener)
                .build();
            int result = audioManager.requestAudioFocus(audioFocusRequest);
            hasAudioFocus = result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        } else {
            int result = audioManager.requestAudioFocus(
                audioFocusListener,
                AudioManager.STREAM_VOICE_CALL,
                AudioManager.AUDIOFOCUS_GAIN
            );
            hasAudioFocus = result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        }
    }

    @SuppressWarnings("deprecation")
    private void abandonAudioFocus() {
        if (audioManager == null) {
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (audioFocusRequest != null) {
                audioManager.abandonAudioFocusRequest(audioFocusRequest);
                audioFocusRequest = null;
            }
        } else if (hasAudioFocus) {
            audioManager.abandonAudioFocus(audioFocusListener);
        }
        hasAudioFocus = false;
        focusInterrupted = false;
    }
}
