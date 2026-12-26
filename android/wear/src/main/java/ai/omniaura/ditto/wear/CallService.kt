package ai.omniaura.ditto.wear

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.wear.ongoing.OngoingActivity
import androidx.wear.ongoing.Status
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/** Keeps a call going when the wrist drops or another app opens. */
class CallService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private lateinit var wakeLock: PowerManager.WakeLock
    private var idle: Job? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        wakeLock = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ditto:call")
            .apply { acquire(MAX_CALL_MS) }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val call = (application as DittoWearApp).call
        if (intent?.action == HANG_UP) {
            call.hangUp()
        } else {
            val name = call.state.value?.to?.agent?.name ?: getString(R.string.main_agent)
            ServiceCompat.startForeground(this, NOTIFICATION, notification(name), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
        }
        idle?.cancel()
        idle = scope.launch {
            call.state.first { it == null }
            // Does nothing if another call has started since.
            stopSelf(startId)
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        scope.cancel()
        if (wakeLock.isHeld) wakeLock.release()
        super.onDestroy()
    }

    private fun notification(name: String): Notification {
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, getString(R.string.live_call), NotificationManager.IMPORTANCE_LOW),
        )
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE,
        )
        val hangUp = PendingIntent.getService(
            this, 1, Intent(this, CallService::class.java).setAction(HANG_UP), PendingIntent.FLAG_IMMUTABLE,
        )
        val builder = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_live)
            .setContentTitle(name)
            .setContentText(getString(R.string.live_call))
            .setContentIntent(open)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setOngoing(true)
            .addAction(R.drawable.ic_hang_up, getString(R.string.end_call), hangUp)
        // Puts the call on the watch face, one tap from coming back to it.
        OngoingActivity.Builder(this, NOTIFICATION, builder)
            .setStaticIcon(R.drawable.ic_live)
            .setTouchIntent(open)
            .setStatus(Status.Builder().addTemplate(name).build())
            .build()
            .apply(this)
        return builder.build()
    }

    companion object {
        private const val CHANNEL = "call"
        private const val NOTIFICATION = 1
        private const val HANG_UP = "ai.omniaura.ditto.wear.HANG_UP"
        private const val MAX_CALL_MS = 60 * 60 * 1000L

        fun start(context: Context) = context.startForegroundService(Intent(context, CallService::class.java))
    }
}
