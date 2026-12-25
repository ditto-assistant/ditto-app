package ai.omniaura.ditto.wear

import android.app.Application
import android.os.SystemClock
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import java.util.Locale

/** Holds what outlives the screen: a call carries on while the watch shows something else. */
class DittoWearApp : Application() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    val auth by lazy { DittoAuth() }
    val client by lazy { DittoClient(BuildConfig.API_BASE, auth::token) }
    val readAloud by lazy { ReadAloud(this, client, auth::userId, scope) }
    val call by lazy {
        LiveCall(
            baseUrl = BuildConfig.API_BASE,
            token = auth::token,
            audio = WatchCallAudio(this),
            actions = CallActions(client::agents, client::ask),
            scope = scope,
            clock = SystemClock::elapsedRealtime,
            // Keeps unclear speech from being heard as another language.
            language = { Locale.getDefault().language },
        )
    }

    val lastTarget = object : LastTarget {
        private val store by lazy { getSharedPreferences("home", MODE_PRIVATE) }

        override fun load() = store.getString("space", null) to (store.getString("agent", null) ?: Agent.Main.id)

        override fun save(kgId: String?, agentId: String) =
            store.edit().putString("space", kgId).putString("agent", agentId).apply()
    }

    override fun onCreate() {
        super.onCreate()
        FirebaseApp.initializeApp(
            this,
            FirebaseOptions.Builder()
                .setApiKey(BuildConfig.FIREBASE_API_KEY)
                .setApplicationId(BuildConfig.FIREBASE_APP_ID)
                .setProjectId(BuildConfig.FIREBASE_PROJECT_ID)
                .build(),
        )
    }
}
