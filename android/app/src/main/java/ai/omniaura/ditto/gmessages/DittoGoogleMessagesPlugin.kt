package ai.omniaura.ditto.gmessages

import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.util.Base64
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Process-wide singleton coordinating [GmVault], [GmStore], [GmProtocolClient],
 * [GmSyncEngine], and [GmRelayClient] between [DittoGoogleMessagesPlugin] and [GmSyncWorker].
 */
class GmRuntimeManager private constructor(appContext: Context) {
    val context: Context = appContext.applicationContext
    val vault: AndroidKeyStoreGmVault = AndroidKeyStoreGmVault(context)
    val store: GmStore = SqliteGmStore(context, fieldProtector = vault)
    private val listeners = CopyOnWriteArrayList<(GmChannelEvent) -> Unit>()

    val protocol: GmProtocolClient = GmProtocolClient(
        onSessionUpdated = { updated ->
            if (updated.paired || updated.authToken.isNotEmpty()) {
                runCatching { vault.save(updated) }
            }
        }
    )

    val engine: GmSyncEngine = GmSyncEngine(
        protocol = protocol,
        store = store,
        vault = vault,
        deviceId = resolveStableDeviceId(context),
        onEvent = { evt ->
            for (listener in listeners) {
                runCatching { listener(evt) }
            }
            if (evt.event == "login.completed") {
                GmSyncWorker.schedulePeriodicSync(context)
                relay.broadcastPresence()
            }
        }
    )

    val relay: GmRelayClient = GmRelayClient(
        engine = engine,
        allowLocalhostDebug = (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0,
    )

    fun addEventListener(listener: (GmChannelEvent) -> Unit) {
        listeners.add(listener)
    }

    fun removeEventListener(listener: (GmChannelEvent) -> Unit) {
        listeners.remove(listener)
    }

    companion object {
        @Volatile
        private var instance: GmRuntimeManager? = null

        fun getInstance(context: Context): GmRuntimeManager {
            return instance ?: synchronized(this) {
                instance ?: GmRuntimeManager(context.applicationContext).also { instance = it }
            }
        }

        private fun resolveStableDeviceId(context: Context): String {
            val androidId = runCatching {
                Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)
            }.getOrNull().orEmpty()
            return if (androidId.isNotBlank()) {
                "android-${GmCrypto.sha256Hex(androidId.toByteArray()).take(16)}"
            } else {
                "android-ditto"
            }
        }
    }
}

/**
 * Capacitor plugin exposing native Android Google Messages sync, messaging, cloud-sync,
 * outbound relay, and same-device app-launch helper to Ditto's SolidJS WebView.
 */
@CapacitorPlugin(name = "DittoGoogleMessages")
class DittoGoogleMessagesPlugin : Plugin() {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private lateinit var runtime: GmRuntimeManager

    private val eventListener: (GmChannelEvent) -> Unit = { evt ->
        val payload = JSObject().apply {
            put("service", evt.service)
            put("event", evt.event)
            if (evt.accountId.isNotEmpty()) put("accountId", evt.accountId)
            evt.data?.let { put("data", toJsObject(it)) }
        }
        mainHandler.post {
            notifyListeners("channelEvent", payload)
        }
    }

    override fun load() {
        super.load()
        runtime = GmRuntimeManager.getInstance(context)
        runtime.addEventListener(eventListener)
        scope.launch {
            runCatching {
                runtime.engine.restoreAndStartForeground()
                if (runtime.engine.isPaired()) {
                    GmSyncWorker.schedulePeriodicSync(context)
                }
            }
        }
    }

    override fun handleOnResume() {
        super.handleOnResume()
        if (::runtime.isInitialized) {
            scope.launch { runCatching { runtime.engine.onForegroundResume() } }
        }
    }

    override fun handleOnPause() {
        super.handleOnPause()
        if (::runtime.isInitialized) {
            runtime.engine.onForegroundPause()
        }
    }

    override fun handleOnDestroy() {
        if (::runtime.isInitialized) {
            runtime.removeEventListener(eventListener)
            runtime.engine.onForegroundPause()
            runtime.relay.unlink()
        }
        super.handleOnDestroy()
    }

    // --- Channel Lifecycle & Auth ---

    @PluginMethod
    fun channelStatus(call: PluginCall) {
        call.resolve(toJsObject(runtime.engine.statusJson()))
    }

    @PluginMethod
    fun channelLogin(call: PluginCall) {
        val method = call.getString("method", "google")?.lowercase() ?: "google"
        scope.launch {
            try {
                val statusJson = if (method == "qr") {
                    runtime.engine.startQrLogin()
                } else {
                    val launchContext = activity ?: context
                    val cookiesDeferred = GmSignInCoordinator.startSignIn(launchContext)
                    val cookies = cookiesDeferred.await()
                    runtime.engine.startGoogleLogin(cookies)
                }
                call.resolve(toJsObject(statusJson))
            } catch (e: Exception) {
                call.reject(e.message ?: "Google Messages login failed", e)
            }
        }
    }

    @PluginMethod
    fun channelCancelLogin(call: PluginCall) {
        GmSignInCoordinator.cancel(reason = "Login cancelled")
        scope.launch {
            try {
                val status = runtime.engine.cancelLogin()
                call.resolve(toJsObject(status))
            } catch (e: Exception) {
                call.reject(e.message ?: "Failed to cancel login", e)
            }
        }
    }

    @PluginMethod
    fun channelLogout(call: PluginCall) {
        scope.launch {
            try {
                GmSyncWorker.cancelPeriodicSync(context)
                val status = runtime.engine.logout()
                runtime.relay.broadcastPresence()
                call.resolve(toJsObject(status))
            } catch (e: Exception) {
                call.reject(e.message ?: "Google Messages logout failed", e)
            }
        }
    }

    @PluginMethod
    fun openGoogleMessagesApp(call: PluginCall) {
        call.resolve(JSObject().put("opened", launchGoogleMessagesApp(context)))
    }

    // --- Conversations, Messages & Actions ---

    @PluginMethod
    fun channelConversations(call: PluginCall) {
        scope.launch {
            try {
                val list = runtime.engine.listConversations()
                val arr = JSONArray()
                for (c in list) arr.put(c.toPublicJson())
                call.resolve(JSObject().put("conversations", toJsArray(arr)))
            } catch (e: Exception) {
                call.reject(e.message ?: "Failed to load conversations", e)
            }
        }
    }

    @PluginMethod
    fun channelMessages(call: PluginCall) {
        val id = call.getString("id").orEmpty()
        if (id.isEmpty()) {
            call.reject("Missing conversation id")
            return
        }
        val limit = call.getInt("limit", 50) ?: 50
        val beforeId = call.getString("beforeId")
        scope.launch {
            try {
                val msgs = runtime.engine.fetchThreadMessages(id, limit, beforeId)
                val arr = JSONArray()
                for (m in msgs) arr.put(m.toPublicJson())
                call.resolve(JSObject().put("messages", toJsArray(arr)))
            } catch (e: Exception) {
                call.reject(e.message ?: "Failed to load messages", e)
            }
        }
    }

    @PluginMethod
    fun channelSend(call: PluginCall) {
        val id = call.getString("id").orEmpty()
        if (id.isEmpty()) {
            call.reject("Missing conversation id")
            return
        }
        val text = call.getString("text").orEmpty()
        val actionId = call.getString("actionId")
        val replyToId = call.getString("replyToId")
        val rawAtts = call.getArray("attachments")
        val attachments = mutableListOf<GmSendAttachmentInput>()
        if (rawAtts != null) {
            for (i in 0 until rawAtts.length()) {
                val item = rawAtts.optJSONObject(i) ?: continue
                val name = item.optString("name", "attachment")
                val b64 = item.optString("bytesBase64", item.optString("bytes", ""))
                val ct = item.optString("contentType", "application/octet-stream")
                if (b64.isNotEmpty()) {
                    attachments.add(
                        GmSendAttachmentInput(
                            name = name,
                            bytes = Base64.getDecoder().decode(b64),
                            contentType = ct,
                        )
                    )
                }
            }
        }
        scope.launch {
            try {
                val sent = runtime.engine.sendMessage(id, text, actionId, replyToId, attachments)
                call.resolve(toJsObject(sent.toPublicJson()))
            } catch (e: Exception) {
                call.reject(e.message ?: "Failed to send message", e)
            }
        }
    }

    @PluginMethod
    fun channelReact(call: PluginCall) {
        val id = call.getString("id").orEmpty()
        val messageId = call.getString("messageId").orEmpty()
        val emoji = call.getString("emoji").orEmpty()
        val remove = call.getBoolean("remove", false) ?: false
        if (messageId.isEmpty() || emoji.isEmpty()) {
            call.reject("Missing messageId or emoji")
            return
        }
        scope.launch {
            try {
                val ok = runtime.engine.reactMessage(id, messageId, emoji, remove)
                call.resolve(JSObject().put("ok", ok))
            } catch (e: Exception) {
                call.reject(e.message ?: "Failed to send reaction", e)
            }
        }
    }

    @PluginMethod
    fun channelDelete(call: PluginCall) {
        val id = call.getString("id").orEmpty()
        val messageId = call.getString("messageId").orEmpty()
        if (messageId.isEmpty()) {
            call.reject("Missing messageId")
            return
        }
        scope.launch {
            try {
                val deleted = runtime.engine.deleteMessage(id, messageId)
                call.resolve(
                    JSObject()
                        .put("deleted", deleted)
                        .put("id", messageId)
                        .put("channelId", id)
                )
            } catch (e: Exception) {
                call.reject(e.message ?: "Failed to delete message", e)
            }
        }
    }

    @PluginMethod
    fun channelAck(call: PluginCall) {
        val id = call.getString("id").orEmpty()
        val messageId = call.getString("messageId").orEmpty()
        if (id.isEmpty() || messageId.isEmpty()) {
            call.reject("Missing conversation id or messageId")
            return
        }
        scope.launch {
            try {
                runtime.engine.markRead(id, messageId)
                call.resolve(JSObject().put("ok", true))
            } catch (e: Exception) {
                call.reject(e.message ?: "Failed to mark conversation read", e)
            }
        }
    }

    @PluginMethod
    fun channelTyping(call: PluginCall) {
        val id = call.getString("id").orEmpty()
        if (id.isEmpty()) {
            call.reject("Missing conversation id")
            return
        }
        scope.launch {
            try {
                runtime.engine.sendTyping(id)
                call.resolve(JSObject().put("ok", true))
            } catch (e: Exception) {
                call.reject(e.message ?: "Failed to send typing indicator", e)
            }
        }
    }

    @PluginMethod
    fun channelFetchAttachment(call: PluginCall) {
        val url = call.getString("url").orEmpty()
        if (url.isEmpty()) {
            call.reject("Missing attachment url")
            return
        }
        val channelId = call.getString("channelId")
        val messageId = call.getString("messageId")
        scope.launch {
            try {
                val result = runtime.engine.fetchAttachment(url, channelId, messageId)
                val b64 = Base64.getEncoder().encodeToString(result.bytes)
                call.resolve(
                    JSObject()
                        .put("bytesBase64", b64)
                        .put("contentType", result.contentType)
                        .put("filename", result.filename)
                        .put("url", result.url)
                        .put("refreshed", result.refreshed)
                )
            } catch (e: Exception) {
                call.reject(e.message ?: "Failed to fetch attachment", e)
            }
        }
    }

    // --- DesktopSyncBridge Methods ---

    @PluginMethod
    fun chatSyncStatus(call: PluginCall) {
        val uid = call.getString("uid").orEmpty()
        val statuses = runtime.engine.chatSyncStatus(uid)
        call.resolve(JSObject().put("statuses", toJsArray(statuses)))
    }

    @PluginMethod
    fun chatSyncSelect(call: PluginCall) {
        val uid = call.getString("uid").orEmpty()
        val id = call.getString("id").orEmpty()
        val enabled = call.getBoolean("enabled", true) ?: true
        val accountId = call.getString("accountId")
        val statuses = runtime.engine.chatSyncSelect(uid, id, enabled, accountId)
        call.resolve(JSObject().put("statuses", toJsArray(statuses)))
    }

    @PluginMethod
    fun chatSyncAccount(call: PluginCall) {
        val uid = call.getString("uid").orEmpty()
        val accountId = call.getString("accountId").orEmpty()
        val enabled = call.getBoolean("enabled", false) ?: false
        val statuses = runtime.engine.chatSyncAccount(uid, accountId, enabled)
        call.resolve(JSObject().put("statuses", toJsArray(statuses)))
    }

    @PluginMethod
    fun chatSyncTouch(call: PluginCall) {
        val uid = call.getString("uid").orEmpty()
        val id = call.getString("id").orEmpty()
        val accountId = call.getString("accountId")
        val refreshCatalog = call.getBoolean("refreshCatalog", false) ?: false
        val force = call.getBoolean("force", false) ?: false
        runtime.engine.chatSyncTouch(uid, id, accountId, refreshCatalog, force)
        call.resolve()
    }

    @PluginMethod
    fun chatSyncPrepare(call: PluginCall) {
        val uid = call.getString("uid").orEmpty()
        val work = runtime.engine.chatSyncPrepare(uid)
        val out = JSObject()
        if (work != null) {
            out.put("work", toJsObject(work))
        } else {
            out.put("work", JSONObject.NULL)
        }
        call.resolve(out)
    }

    @PluginMethod
    fun chatSyncRegistered(call: PluginCall) {
        val uid = call.getString("uid").orEmpty()
        val key = call.getString("key").orEmpty()
        val sourceId = call.getString("sourceId").orEmpty()
        val cursor = call.getString("cursor").orEmpty()
        runtime.engine.chatSyncRegistered(uid, key, sourceId, cursor)
        call.resolve()
    }

    @PluginMethod
    fun chatSyncCatalogAck(call: PluginCall) {
        val uid = call.getString("uid").orEmpty()
        val key = call.getString("key").orEmpty()
        val digest = call.getString("catalogDigest").orEmpty()
        runtime.engine.chatSyncCatalogAck(uid, key, digest)
        call.resolve()
    }

    @PluginMethod
    fun chatSyncAck(call: PluginCall) {
        val uid = call.getString("uid").orEmpty()
        val key = call.getString("key").orEmpty()
        val sourceId = call.getString("sourceId").orEmpty()
        val cursor = call.getString("cursor").orEmpty()
        runtime.engine.chatSyncAck(uid, key, sourceId, cursor)
        call.resolve()
    }

    @PluginMethod
    fun chatSyncPaused(call: PluginCall) {
        val uid = call.getString("uid").orEmpty()
        val key = call.getString("key").orEmpty()
        runtime.engine.chatSyncPaused(uid, key)
        call.resolve()
    }

    @PluginMethod
    fun chatSyncFailed(call: PluginCall) {
        val uid = call.getString("uid").orEmpty()
        val key = call.getString("key").orEmpty()
        val reason = call.getString("reason")
        val code = call.getString("code")
        val status = call.getInt("status")
        runtime.engine.chatSyncFailed(uid, key, reason, code, status)
        call.resolve()
    }

    // --- Outbound Relay Methods ---

    @PluginMethod
    fun channelRelayLink(call: PluginCall) {
        val uid = call.getString("uid").orEmpty()
        val token = call.getString("token").orEmpty()
        val apiBase = call.getString("apiBase").orEmpty()
        scope.launch {
            try {
                val status = runtime.relay.link(uid, token, apiBase)
                call.resolve(toJsObject(status.toJson()))
            } catch (e: Exception) {
                call.reject(e.message ?: "Relay link failed", e)
            }
        }
    }

    @PluginMethod
    fun channelRelayUnlink(call: PluginCall) {
        val status = runtime.relay.unlink()
        call.resolve(toJsObject(status.toJson()))
    }

    @PluginMethod
    fun channelRelayStatus(call: PluginCall) {
        val status = runtime.relay.status()
        call.resolve(toJsObject(status.toJson()))
    }

    companion object {
        const val GOOGLE_MESSAGES_PACKAGE = "com.google.android.apps.messaging"

        fun launchGoogleMessagesApp(context: Context): Boolean {
            return try {
                val launchIntent = context.packageManager.getLaunchIntentForPackage(GOOGLE_MESSAGES_PACKAGE)
                if (launchIntent != null) {
                    launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    context.startActivity(launchIntent)
                    true
                } else {
                    false
                }
            } catch (_: Exception) {
                false
            }
        }

        private fun toJsObject(json: JSONObject): JSObject = JSObject(json.toString())

        private fun toJsArray(json: JSONArray): JSArray = JSArray(json.toString())
    }
}
