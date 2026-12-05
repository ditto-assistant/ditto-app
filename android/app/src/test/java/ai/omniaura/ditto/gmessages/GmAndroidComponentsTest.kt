package ai.omniaura.ditto.gmessages

import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageInfo
import android.content.pm.ResolveInfo
import android.database.sqlite.SQLiteDatabase
import android.webkit.CookieManager
import android.webkit.WebView
import androidx.test.core.app.ApplicationProvider
import androidx.webkit.WebSettingsCompat
import androidx.work.Configuration
import androidx.work.NetworkType
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.testing.SynchronousExecutor
import androidx.work.testing.WorkManagerTestInitHelper
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.File
import java.util.Base64

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
@OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
class GmAndroidComponentsTest {

    @Test
    fun sqliteStorePersistsAcrossRestartEncryptsAttachmentKeysEscapesLikeAndFindsOlderUndelivered() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val protector = AesGcmFieldProtector(ByteArray(32) { (it + 7).toByte() })
        val store = SqliteGmStore(context, fieldProtector = protector)
        store.clearAll()

        val accountKey = "uid-1::gm-pixel"
        val secretKeyB64 = Base64.getEncoder().encodeToString(ByteArray(32) { 0x5A.toByte() })
        val thumbKeyB64 = Base64.getEncoder().encodeToString(ByteArray(32) { 0x3C.toByte() })

        store.upsertConversations(
            listOf(
                GmConversationDto(
                    id = "conv-1",
                    accountId = "gm-pixel",
                    title = "Alice",
                    kind = "direct",
                    lastMessageId = "m-120",
                    latestMessageAt = "2026-12-03T12:00:00Z",
                    rawUpdatedAt = 2_000L,
                )
            )
        )

        // Insert 25 decoy rows that would match an unescaped LIKE pattern containing `_`
        val targetUrl = "local-media://googlemessages/conv-1/target/file_a%1.jpg"
        val decoys = (1..25).map { idx ->
            GmMessageDto(
                id = "decoy-$idx",
                conversationId = "conv-decoys",
                accountId = "gm-pixel",
                content = "decoy $idx",
                timestampMs = 1_000L + idx,
                timestampIso = "2026-12-03T10:00:${String.format("%02d", idx)}Z",
                attachments = listOf(
                    GmAttachmentDto(
                        id = "datt-$idx",
                        filename = "decoy.jpg",
                        contentType = "image/jpeg",
                        url = "local-media://googlemessages/conv-1/target/fileXa${idx}1.jpg",
                        mediaId = "mid-decoy-$idx",
                        decryptionKeyBase64 = secretKeyB64,
                    )
                ),
            )
        }
        val targetMsg = GmMessageDto(
            id = "target-msg",
            conversationId = "conv-target",
            accountId = "gm-pixel",
            content = "target",
            timestampMs = 999L,
            timestampIso = "2026-12-03T09:59:59Z",
            attachments = listOf(
                GmAttachmentDto(
                    id = "att-real",
                    filename = "real.jpg",
                    contentType = "image/jpeg",
                    url = targetUrl,
                    mediaId = "mid-real",
                    decryptionKeyBase64 = secretKeyB64,
                    thumbnailMediaId = "tmid-real",
                    thumbnailDecryptionKeyBase64 = thumbKeyB64,
                )
            ),
        )
        store.upsertMessages(decoys + targetMsg)

        // Verify raw SQLite storage never stores plaintext decryption keys
        val dbFile = File(File(context.noBackupFilesDir, "gmessages"), "cache.db")
        SQLiteDatabase.openDatabase(dbFile.absolutePath, null, SQLiteDatabase.OPEN_READONLY).use { rawDb ->
            rawDb.rawQuery(
                "SELECT attachments_json FROM messages WHERE conversation_id = ? AND id = ?",
                arrayOf("conv-target", "target-msg")
            ).use { cur ->
                assertTrue(cur.moveToFirst())
                val rawJson = cur.getString(0)
                assertFalse("Plaintext decryption key must not be persisted in SQLite", rawJson.contains(secretKeyB64))
                assertFalse("Plaintext thumbnail key must not be persisted in SQLite", rawJson.contains(thumbKeyB64))
                assertTrue("Expected encrypted key prefix in SQLite", rawJson.contains(AesGcmFieldProtector.ENC_PREFIX))
            }
        }

        // Fallback URL lookup (without convId/msgId) must escape `_` and `%` and bypass all 25 decoys
        val foundAtt = store.findAttachmentByUrl(targetUrl)
        assertNotNull(foundAtt)
        assertEquals("mid-real", foundAtt!!.mediaId)
        assertEquals(secretKeyB64, foundAtt.decryptionKeyBase64)
        assertEquals(thumbKeyB64, foundAtt.thumbnailDecryptionKeyBase64)

        // Insert 120 newer delivered messages + 1 older undelivered message in conv-1
        val conv1Msgs = mutableListOf<GmMessageDto>()
        conv1Msgs.add(
            GmMessageDto(
                id = "m-old-undelivered",
                conversationId = "conv-1",
                accountId = "gm-pixel",
                content = "older undelivered message",
                timestampMs = 500L,
                timestampIso = "2026-12-03T08:00:00Z",
            )
        )
        val deliveredPairs = mutableListOf<Pair<String, String>>()
        for (i in 1..120) {
            val id = "m-new-${String.format("%03d", i)}"
            conv1Msgs.add(
                GmMessageDto(
                    id = id,
                    conversationId = "conv-1",
                    accountId = "gm-pixel",
                    content = "new $i",
                    timestampMs = 1_000L + i,
                    timestampIso = "2026-12-03T11:00:00Z",
                )
            )
            deliveredPairs.add("conv-1" to id)
        }
        store.upsertMessages(conv1Msgs)
        store.markMessagesDelivered(accountKey, deliveredPairs)

        assertTrue(store.hasAnyUndeliveredMessages(accountKey, "conv-1"))
        val undelivered = store.listUndeliveredMessages(accountKey, "conv-1", limit = 10)
        assertEquals(listOf("m-old-undelivered"), undelivered.map { it.id })

        // Verify send_claims active duplicate blocking + stale pending expiry + completion replay
        assertNull(store.tryAcquireSendClaim("act-1", "conv-1", nowMs = 10_000L, staleAfterMs = 120_000L))
        val activeDup = store.tryAcquireSendClaim("act-1", "conv-1", nowMs = 50_000L, staleAfterMs = 120_000L)
        assertNotNull(activeDup)
        assertEquals("pending", activeDup!!.status)
        // Once past staleAfterMs, retry is permitted
        assertNull(store.tryAcquireSendClaim("act-1", "conv-1", nowMs = 200_000L, staleAfterMs = 120_000L))
        store.completeSendClaim("act-1", "conv-1", "{\"id\":\"msg-done\"}")
        val completed = store.tryAcquireSendClaim("act-1", "conv-1", nowMs = 999_999L, staleAfterMs = 120_000L)
        assertNotNull(completed)
        assertEquals("completed", completed!!.status)

        // Close and reopen SQLite DB to verify restart persistence
        store.close()
        val reopened = SqliteGmStore(context, fieldProtector = protector)
        try {
            assertEquals(1, reopened.listConversations().size)
            assertEquals("Alice", reopened.getConversation("conv-1")?.title)
            assertEquals(listOf("m-old-undelivered"), reopened.listUndeliveredMessages(accountKey, "conv-1", 10).map { it.id })
            assertEquals(secretKeyB64, reopened.getMessage("conv-target", "target-msg")?.attachments?.first()?.decryptionKeyBase64)
        } finally {
            reopened.clearAll()
            reopened.close()
        }
    }

    @Test
    fun androidKeyStoreVaultReturnsNullOnCorruptedSessionFile() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val dir = File(context.noBackupFilesDir, "gmessages").apply { mkdirs() }
        val file = File(dir, "session.enc")
        // Write valid header version (1) + IV length (12) + corrupted ciphertext bytes
        val bogus = ByteArray(2 + 12 + 32) { 0x42 }
        bogus[0] = 1
        bogus[1] = 12
        file.writeBytes(bogus)

        val vault = AndroidKeyStoreGmVault(context)
        assertNull("Corrupted encrypted vault must return null instead of crashing", vault.load())
        vault.clear()
        assertFalse(file.exists())
    }

    @Test
    fun syncWorkerSchedulesConnectedPeriodicWorkAndCancelsOnLogout() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val config = Configuration.Builder()
            .setExecutor(SynchronousExecutor())
            .build()
        WorkManagerTestInitHelper.initializeTestWorkManager(context, config)

        GmSyncWorker.schedulePeriodicSync(context)
        val wm = WorkManager.getInstance(context)
        val scheduled = wm.getWorkInfosForUniqueWork(GmSyncWorker.UNIQUE_WORK_NAME).get()
        assertEquals(1, scheduled.size)
        assertEquals(WorkInfo.State.ENQUEUED, scheduled[0].state)
        assertEquals(NetworkType.CONNECTED, scheduled[0].constraints.requiredNetworkType)
        assertTrue(
            "Periodic sync must require battery not low",
            scheduled[0].constraints.requiresBatteryNotLow(),
        )

        GmSyncWorker.cancelPeriodicSync(context)
        val afterCancel = wm.getWorkInfosForUniqueWork(GmSyncWorker.UNIQUE_WORK_NAME).get()
        assertTrue(afterCancel.all { it.state == WorkInfo.State.CANCELLED })
    }

    @Test
    fun launchGoogleMessagesAppChecksPackageVisibilityAndStartsNewTaskIntent() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        // Not installed initially
        assertFalse(DittoGoogleMessagesPlugin.launchGoogleMessagesApp(context))

        // Register com.google.android.apps.messaging in Robolectric ShadowPackageManager
        val shadowPm = shadowOf(context.packageManager)
        val pkgInfo = PackageInfo().apply {
            packageName = DittoGoogleMessagesPlugin.GOOGLE_MESSAGES_PACKAGE
        }
        shadowPm.installPackage(pkgInfo)
        val launcherIntent = Intent(Intent.ACTION_MAIN).apply {
            addCategory(Intent.CATEGORY_LAUNCHER)
            `package` = DittoGoogleMessagesPlugin.GOOGLE_MESSAGES_PACKAGE
        }
        val resolveInfo = ResolveInfo().apply {
            activityInfo = ActivityInfo().apply {
                packageName = DittoGoogleMessagesPlugin.GOOGLE_MESSAGES_PACKAGE
                name = "${DittoGoogleMessagesPlugin.GOOGLE_MESSAGES_PACKAGE}.MainActivity"
            }
        }
        @Suppress("DEPRECATION")
        shadowPm.addResolveInfoForIntent(launcherIntent, resolveInfo)

        assertTrue(DittoGoogleMessagesPlugin.launchGoogleMessagesApp(context))
        val startedIntent = shadowOf(context as android.app.Application).nextStartedActivity
        assertNotNull(startedIntent)
        assertEquals(DittoGoogleMessagesPlugin.GOOGLE_MESSAGES_PACKAGE, startedIntent.component?.packageName)
        assertTrue((startedIntent.flags and Intent.FLAG_ACTIVITY_NEW_TASK) != 0)
    }

    @Test
    fun signInCoordinatorIgnoresSupersededAttemptCookiesAndCancellations() {
        val (attempt1, deferred1) = GmSignInCoordinator.registerAttemptForTest()
        val (attempt2, deferred2) = GmSignInCoordinator.registerAttemptForTest()

        assertTrue(deferred1.isCancelled)
        assertFalse(deferred2.isCompleted)

        // Superseded attempt delivering cookies or cancelling must NOT affect attempt2
        assertFalse(GmSignInCoordinator.deliverCookies(attempt1, mapOf("SID" to "stale")))
        GmSignInCoordinator.cancel(attempt1, "stale cancel")
        assertFalse(deferred2.isCompleted)
        assertFalse(deferred2.isCancelled)

        // Current attempt delivery succeeds
        assertTrue(GmSignInCoordinator.deliverCookies(attempt2, mapOf("SID" to "fresh")))
        assertTrue(deferred2.isCompleted)
        assertEquals("fresh", deferred2.getCompleted()["SID"])
    }

    @Test
    fun sqliteStoreEnforcesBoundedMediaCacheAndMessagePruningCaps() {
        assertTrue(
            "Mobile media cache default must stay <= 32 MiB",
            BoundedMediaCache.DEFAULT_MAX_BYTES <= 32L * 1024L * 1024L,
        )

        val context = ApplicationProvider.getApplicationContext<Context>()
        val store = SqliteGmStore(
            context = context,
            maxMessagesPerConversation = 4,
            maxTotalMessages = 6,
            maxSendClaims = 3,
            maxDeliveredRecords = 5,
        )
        store.clearAll()
        try {
            // Insert 7 messages in conv-a -> capped at 4 newest (m-4..m-7)
            val convAMsgs = (1..7).map { i ->
                GmMessageDto(
                    id = "a-$i",
                    conversationId = "conv-a",
                    accountId = "gm-1",
                    content = "A$i",
                    timestampMs = i * 1_000L,
                    timestampIso = "2026-12-05T10:00:0${i}Z",
                )
            }
            store.upsertMessages(convAMsgs)
            val retainedA = store.listMessages("conv-a", limit = 20)
            assertEquals(listOf("a-4", "a-5", "a-6", "a-7"), retainedA.map { it.id })

            // Insert 4 newer messages in conv-b -> global cap of 6 keeps 4 from conv-b + 2 newest from conv-a
            val convBMsgs = (1..4).map { i ->
                GmMessageDto(
                    id = "b-$i",
                    conversationId = "conv-b",
                    accountId = "gm-1",
                    content = "B$i",
                    timestampMs = 10_000L + i * 1_000L,
                    timestampIso = "2026-12-05T10:01:0${i}Z",
                )
            }
            store.upsertMessages(convBMsgs)
            val totalRetained = store.listMessages("conv-a", limit = 20).size +
                store.listMessages("conv-b", limit = 20).size
            assertEquals(6, totalRetained)
            assertEquals(listOf("a-6", "a-7"), store.listMessages("conv-a", limit = 20).map { it.id })
            assertEquals(listOf("b-1", "b-2", "b-3", "b-4"), store.listMessages("conv-b", limit = 20).map { it.id })

            // Verify send_claims and cloud_sync_delivered also stay bounded
            for (i in 1..5) {
                store.completeSendClaim("claim-$i", "conv-b", "{\"id\":\"b-$i\"}")
            }
            store.markMessagesDelivered(
                "acct-1",
                listOf(
                    "conv-a" to "a-1", // pruned from messages
                    "conv-a" to "a-2", // pruned from messages
                    "conv-a" to "a-6",
                    "conv-a" to "a-7",
                    "conv-b" to "b-1",
                    "conv-b" to "b-2",
                ),
            )
            // Delivered markers for still-present messages must remain intact while pruned ones are cleaned up
            assertTrue(store.isMessageDelivered("acct-1", "conv-a", "a-6"))
            assertTrue(store.isMessageDelivered("acct-1", "conv-b", "b-2"))
            assertFalse(store.isMessageDelivered("acct-1", "conv-a", "a-1"))
        } finally {
            store.clearAll()
            store.close()
        }
    }

    @Test
    fun signInFallbackExpiresOnlyGoogleCookiesAndConfiguresWebAuthenticationSupport() {
        val cm = CookieManager.getInstance()
        cm.removeAllCookies(null)
        cm.setCookie("https://assistant.heyditto.ai", "ditto_session=keep-me")
        cm.setCookie("https://messages.google.com", "SID=s1")
        cm.setCookie("https://messages.google.com", "OSID=o1")
        cm.setCookie("https://accounts.google.com", "LSID=l1")

        GmSignInActivity.expireGoogleCookiesOnly(cm)

        val dittoCookies = GmSignInActivity.parseCookieHeader(cm.getCookie("https://assistant.heyditto.ai"))
        assertEquals("Ditto cookies must never be cleared by fallback cleanup", "keep-me", dittoCookies["ditto_session"])
        assertTrue(GmSignInActivity.parseCookieHeader(cm.getCookie("https://messages.google.com")).isEmpty())
        assertTrue(GmSignInActivity.parseCookieHeader(cm.getCookie("https://accounts.google.com")).isEmpty())

        val context = ApplicationProvider.getApplicationContext<Context>()
        val settings = WebView(context).settings
        var appliedMode: Int? = null
        val enabled = GmSignInActivity.configureWebAuthenticationSupport(
            settings = settings,
            isSupported = { true },
            applySupport = { _, mode -> appliedMode = mode },
        )
        assertTrue(enabled)
        assertEquals(WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP_AND_BROWSER, appliedMode)

        var unsupportedCalled = false
        val disabled = GmSignInActivity.configureWebAuthenticationSupport(
            settings = settings,
            isSupported = { false },
            applySupport = { _, _ -> unsupportedCalled = true },
        )
        assertFalse(disabled)
        assertFalse(unsupportedCalled)
    }
}
