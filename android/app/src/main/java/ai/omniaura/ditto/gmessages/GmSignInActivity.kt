package ai.omniaura.ditto.gmessages

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.Profile
import androidx.webkit.ProfileStore
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import java.net.URI
import java.util.concurrent.atomic.AtomicBoolean

/**
 * In-memory coordinator delivering ephemeral Google cookies from [GmSignInActivity]
 * directly to the pairing flow without ever writing cookies to Intents, disk, or SharedPreferences.
 */
object GmSignInCoordinator {
    private val lock = Any()
    private var nextAttemptId = 0L
    private var pendingAttemptId = 0L
    private var pending: CompletableDeferred<Map<String, String>>? = null

    internal const val EXTRA_ATTEMPT_ID = "ai.omniaura.ditto.gmessages.EXTRA_ATTEMPT_ID"

    fun startSignIn(context: Context): CompletableDeferred<Map<String, String>> {
        val deferred = CompletableDeferred<Map<String, String>>()
        val attemptId = synchronized(lock) {
            pending?.cancel(CancellationException("Superseded by a new sign-in attempt"))
            val id = ++nextAttemptId
            pendingAttemptId = id
            pending = deferred
            id
        }
        val launchContext = if (context is Activity) context else context.applicationContext
        val intent = Intent(launchContext, GmSignInActivity::class.java).apply {
            if (launchContext !is Activity) {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            putExtra(EXTRA_ATTEMPT_ID, attemptId)
        }
        launchContext.startActivity(intent)
        return deferred
    }

    internal fun registerAttemptForTest(): Pair<Long, CompletableDeferred<Map<String, String>>> {
        val deferred = CompletableDeferred<Map<String, String>>()
        val attemptId = synchronized(lock) {
            pending?.cancel(CancellationException("Superseded by a new sign-in attempt"))
            val id = ++nextAttemptId
            pendingAttemptId = id
            pending = deferred
            id
        }
        return attemptId to deferred
    }

    internal fun deliverCookies(attemptId: Long, cookies: Map<String, String>): Boolean {
        val target = synchronized(lock) {
            if (attemptId != pendingAttemptId) return false
            val d = pending
            pending = null
            d
        }
        target?.complete(cookies)
        return target != null
    }

    internal fun cancel(attemptId: Long? = null, reason: String = "Google sign-in cancelled") {
        val target = synchronized(lock) {
            if (attemptId != null && attemptId != pendingAttemptId) return
            val d = pending
            pending = null
            d
        }
        target?.cancel(CancellationException(reason))
    }
}

/**
 * Ephemeral isolated WebView sign-in Activity for same-device Google Messages account pairing.
 *
 * Isolation & auth safety:
 * - When the WebView runtime supports [WebViewFeature.MULTI_PROFILE], attaches this WebView to a
 *   dedicated `"gm-signin"` profile via [WebViewCompat.setProfile] so its `CookieManager` and
 *   `WebStorage` are completely separate from Capacitor's default profile (preserving Ditto's
 *   Firebase Auth IndexedDB and `localStorage`). On completion/cancel/destroy, wipes and deletes
 *   only the `"gm-signin"` profile after destroying the WebView.
 * - On older WebView runtimes lacking `MULTI_PROFILE`, NEVER calls process-global
 *   `WebStorage.getInstance().deleteAllData()` or `CookieManager.getInstance().removeAllCookies()`;
 *   instead expires only Google cookies on `messages.google.com`, `google.com`, and
 *   `accounts.google.com`.
 * - Enables maximum supported WebView WebAuthn (`WEB_AUTHENTICATION_SUPPORT_FOR_APP_AND_BROWSER`)
 *   when [WebViewFeature.WEB_AUTHENTICATION] is supported.
 * - Strips `; wv` from the WebView User-Agent and polls for required Google Messages cookies
 *   (`SID`, `HSID`, `SSID`, `APISID`, `SAPISID`, `OSID`) on `https://messages.google.com`.
 */
class GmSignInActivity : AppCompatActivity() {
    private var webView: WebView? = null
    private var isolatedProfile: Profile? = null
    private var usingIsolatedProfile: Boolean = false
    private val mainHandler = Handler(Looper.getMainLooper())
    private val finished = AtomicBoolean(false)
    private val tornDown = AtomicBoolean(false)
    private var attemptId: Long = 0L

    private val pollRunnable = object : Runnable {
        override fun run() {
            if (finished.get()) return
            checkAndCaptureCookies()
            if (!finished.get()) {
                mainHandler.postDelayed(this, COOKIE_POLL_INTERVAL_MS)
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        attemptId = intent?.getLongExtra(GmSignInCoordinator.EXTRA_ATTEMPT_ID, 0L) ?: 0L

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            setBackgroundColor(Color.WHITE)
        }

        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            val padH = dp(12)
            val padV = dp(8)
            setPadding(padH, padV, padH, padV)
            setBackgroundColor(Color.parseColor("#F5F6F8"))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            )
        }

        val title = TextView(this).apply {
            text = "Sign in to Google Messages"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            setTextColor(Color.parseColor("#111827"))
            layoutParams = LinearLayout.LayoutParams(
                0,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                1f,
            )
        }

        val cancelBtn = Button(this).apply {
            text = "Cancel"
            setOnClickListener { cancelAndFinish("Google sign-in cancelled") }
        }

        header.addView(title)
        header.addView(cancelBtn)
        root.addView(header)

        // Construct WebView with Activity context (needed by Android Credential Manager UI).
        val wv = WebView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f,
            )
        }
        // Attach isolated multi-profile BEFORE touching settings or loading any URL.
        attachIsolatedProfileIfSupported(wv)

        webView = wv
        root.addView(wv)
        setContentView(root)
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    val currentWebView = webView
                    if (currentWebView != null && currentWebView.canGoBack()) {
                        currentWebView.goBack()
                    } else {
                        cancelAndFinish("Google sign-in cancelled")
                    }
                }
            }
        )

        val cookieManager = activeCookieManager()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(wv, true)
        if (usingIsolatedProfile) {
            runCatching { isolatedProfile?.webStorage?.deleteAllData() }
            cookieManager.removeAllCookies {
                cookieManager.flush()
                if (!isFinishing && !isDestroyed) {
                    configureAndLoadWebView(wv)
                }
            }
        } else {
            // Fallback on older WebView runtimes: never wipe default WebStorage or all cookies.
            expireGoogleCookiesOnly(cookieManager)
            configureAndLoadWebView(wv)
        }
    }

    private fun attachIsolatedProfileIfSupported(wv: WebView) {
        val supported = runCatching {
            WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)
        }.getOrDefault(false)
        if (!supported) {
            usingIsolatedProfile = false
            isolatedProfile = null
            return
        }
        runCatching {
            WebViewCompat.setProfile(wv, SIGN_IN_PROFILE_NAME)
            val profile = ProfileStore.getInstance().getOrCreateProfile(SIGN_IN_PROFILE_NAME)
            isolatedProfile = profile
            usingIsolatedProfile = true
        }.onFailure {
            isolatedProfile = null
            usingIsolatedProfile = false
        }
    }

    private fun activeCookieManager(): CookieManager =
        isolatedProfile?.cookieManager ?: CookieManager.getInstance()

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureAndLoadWebView(wv: WebView) {
        val settings: WebSettings = wv.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.setSupportMultipleWindows(false)
        // Strip `; wv` token so Google Account login accepts the WebView user-agent.
        val defaultUa = settings.userAgentString.orEmpty()
        settings.userAgentString = stripWebViewMarker(defaultUa)
        // Enable the highest WebView WebAuthn support level available on this runtime.
        configureWebAuthenticationSupport(settings)

        wv.webChromeClient = WebChromeClient()
        wv.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                return false
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                super.onPageStarted(view, url, favicon)
                checkAndCaptureCookies()
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                checkAndCaptureCookies()
            }

            override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
                super.doUpdateVisitedHistory(view, url, isReload)
                checkAndCaptureCookies()
            }
        }

        wv.loadUrl(SIGN_IN_URL)
        mainHandler.postDelayed(pollRunnable, COOKIE_POLL_INTERVAL_MS)
    }

    private fun checkAndCaptureCookies() {
        if (finished.get()) return
        val cm = activeCookieManager()
        val messagesCookies = parseCookieHeader(cm.getCookie(MESSAGES_COOKIE_URL))
        val rootGoogleCookies = parseCookieHeader(cm.getCookie(GOOGLE_COOKIE_URL))
        val merged = LinkedHashMap<String, String>()
        merged.putAll(rootGoogleCookies)
        merged.putAll(messagesCookies)

        val hasAllRequired = REQUIRED_COOKIES.all { key -> !merged[key].isNullOrBlank() }
        if (hasAllRequired && finished.compareAndSet(false, true)) {
            mainHandler.removeCallbacks(pollRunnable)
            // Deliver cookies immediately so startGaiaPairing runs while the Activity closes cleanly.
            GmSignInCoordinator.deliverCookies(attemptId, LinkedHashMap(merged))
            teardownWebViewAndClearState()
            finish()
        }
    }

    private fun cancelAndFinish(reason: String) {
        if (finished.compareAndSet(false, true)) {
            mainHandler.removeCallbacks(pollRunnable)
            teardownWebViewAndClearState()
            GmSignInCoordinator.cancel(attemptId, reason)
            finish()
        }
    }

    private fun teardownWebViewAndClearState() {
        if (!tornDown.compareAndSet(false, true)) return
        val profile = isolatedProfile
        val isIsolated = usingIsolatedProfile && profile != null

        if (usingIsolatedProfile && profile != null) {
            runCatching {
                val cm = profile.cookieManager
                cm.removeAllCookies(null)
                cm.flush()
            }
            runCatching {
                profile.webStorage.deleteAllData()
            }
        } else {
            // Never call WebStorage.getInstance().deleteAllData() or CookieManager.getInstance().removeAllCookies()
            // on the shared default profile, because Capacitor's main WebView stores Ditto's Firebase Auth
            // session in IndexedDB (firebaseLocalStorageDb) and localStorage on that default profile.
            runCatching {
                expireGoogleCookiesOnly(CookieManager.getInstance())
            }
        }

        val wv = webView
        webView = null
        if (wv != null) {
            runCatching {
                wv.stopLoading()
                // Only clear disk cache when bound to the isolated profile so Capacitor's cache is untouched.
                wv.clearCache(isIsolated)
                wv.clearHistory()
                wv.clearFormData()
                wv.loadUrl("about:blank")
                (wv.parent as? ViewGroup)?.removeView(wv)
                wv.destroy()
            }
        }

        // ProfileStore.deleteProfile requires all WebViews using the profile to be destroyed first.
        if (isIsolated) {
            isolatedProfile = null
            usingIsolatedProfile = false
            runCatching {
                ProfileStore.getInstance().deleteProfile(SIGN_IN_PROFILE_NAME)
            }
        }
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(pollRunnable)
        teardownWebViewAndClearState()
        if (finished.compareAndSet(false, true)) {
            GmSignInCoordinator.cancel(attemptId, "Google sign-in dismissed")
        }
        super.onDestroy()
    }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            resources.displayMetrics,
        ).toInt()

    companion object {
        const val SIGN_IN_PROFILE_NAME = "gm-signin"
        const val SIGN_IN_URL =
            "https://accounts.google.com/AccountChooser?continue=https://messages.google.com/web/config"
        const val MESSAGES_COOKIE_URL = "https://messages.google.com"
        const val GOOGLE_COOKIE_URL = "https://google.com"
        const val ACCOUNTS_COOKIE_URL = "https://accounts.google.com"
        val GOOGLE_COOKIE_ORIGINS: List<String> = listOf(
            MESSAGES_COOKIE_URL,
            GOOGLE_COOKIE_URL,
            ACCOUNTS_COOKIE_URL,
        )
        private const val COOKIE_POLL_INTERVAL_MS = 500L

        val REQUIRED_COOKIES: Set<String> = setOf("SID", "HSID", "SSID", "APISID", "SAPISID", "OSID")

        fun stripWebViewMarker(userAgent: String): String =
            userAgent.replace(Regex(";\\s*wv\\b"), "").trim()

        internal fun configureWebAuthenticationSupport(
            settings: WebSettings,
            isSupported: () -> Boolean = {
                runCatching {
                    WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION)
                }.getOrDefault(false)
            },
            applySupport: (WebSettings, Int) -> Unit = { s, mode ->
                WebSettingsCompat.setWebAuthenticationSupport(s, mode)
            },
        ): Boolean {
            if (!isSupported()) return false
            return runCatching {
                applySupport(
                    settings,
                    WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP_AND_BROWSER,
                )
                true
            }.getOrDefault(false)
        }

        internal fun expireGoogleCookiesOnly(
            cookieManager: CookieManager,
            origins: List<String> = GOOGLE_COOKIE_ORIGINS,
        ) {
            for (origin in origins) {
                val names = parseCookieHeader(cookieManager.getCookie(origin)).keys
                val host = runCatching { URI(origin).host.orEmpty() }.getOrDefault("")
                for (name in names) {
                    cookieManager.setCookie(
                        origin,
                        "$name=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/; Secure",
                    )
                    cookieManager.setCookie(
                        origin,
                        "$name=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/",
                    )
                    if (host.isNotEmpty()) {
                        cookieManager.setCookie(
                            origin,
                            "$name=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Domain=.$host; Path=/",
                        )
                    }
                    if (host == "google.com" || host.endsWith(".google.com")) {
                        cookieManager.setCookie(
                            origin,
                            "$name=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Domain=.google.com; Path=/",
                        )
                    }
                }
            }
            cookieManager.flush()
        }

        fun parseCookieHeader(raw: String?): Map<String, String> {
            if (raw.isNullOrBlank()) return emptyMap()
            val out = LinkedHashMap<String, String>()
            for (part in raw.split(';')) {
                val trimmed = part.trim()
                val eq = trimmed.indexOf('=')
                if (eq <= 0) continue
                val name = trimmed.substring(0, eq).trim()
                val value = trimmed.substring(eq + 1).trim()
                if (name.isNotEmpty() && value.isNotEmpty()) {
                    out[name] = value
                }
            }
            return out
        }
    }
}
