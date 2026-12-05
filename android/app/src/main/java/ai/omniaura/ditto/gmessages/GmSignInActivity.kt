package ai.omniaura.ditto.gmessages

import android.annotation.SuppressLint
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
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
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
        val intent = Intent(context.applicationContext, GmSignInActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            putExtra(EXTRA_ATTEMPT_ID, attemptId)
        }
        context.applicationContext.startActivity(intent)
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
 * Strips `; wv` from the WebView User-Agent, polls CookieManager for required Google Messages
 * cookies (`SID`, `HSID`, `SSID`, `APISID`, `SAPISID`, `OSID`) on `https://messages.google.com`,
 * immediately clears all WebView cookies/storage/cache on capture or cancel, and finishes.
 */
class GmSignInActivity : AppCompatActivity() {
    private var webView: WebView? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private val finished = AtomicBoolean(false)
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

        val wv = WebView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f,
            )
        }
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

        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(wv, true)
        cookieManager.removeAllCookies {
            cookieManager.flush()
            configureAndLoadWebView(wv)
        }
    }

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
        val cm = CookieManager.getInstance()
        val messagesCookies = parseCookieHeader(cm.getCookie(MESSAGES_COOKIE_URL))
        val rootGoogleCookies = parseCookieHeader(cm.getCookie(GOOGLE_COOKIE_URL))
        val merged = LinkedHashMap<String, String>()
        merged.putAll(rootGoogleCookies)
        merged.putAll(messagesCookies)

        val hasAllRequired = REQUIRED_COOKIES.all { key -> !merged[key].isNullOrBlank() }
        if (hasAllRequired && finished.compareAndSet(false, true)) {
            mainHandler.removeCallbacks(pollRunnable)
            clearEphemeralWebViewState()
            GmSignInCoordinator.deliverCookies(attemptId, merged)
            finish()
        }
    }

    private fun cancelAndFinish(reason: String) {
        if (finished.compareAndSet(false, true)) {
            mainHandler.removeCallbacks(pollRunnable)
            clearEphemeralWebViewState()
            GmSignInCoordinator.cancel(attemptId, reason)
            finish()
        }
    }

    private fun clearEphemeralWebViewState() {
        runCatching {
            val cm = CookieManager.getInstance()
            cm.removeAllCookies(null)
            cm.flush()
        }
        runCatching {
            WebStorage.getInstance().deleteAllData()
        }
        webView?.let { wv ->
            runCatching {
                wv.stopLoading()
                wv.clearCache(true)
                wv.clearHistory()
                wv.clearFormData()
                wv.loadUrl("about:blank")
            }
        }
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(pollRunnable)
        clearEphemeralWebViewState()
        if (finished.compareAndSet(false, true)) {
            GmSignInCoordinator.cancel(attemptId, "Google sign-in dismissed")
        }
        webView?.destroy()
        webView = null
        super.onDestroy()
    }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            resources.displayMetrics,
        ).toInt()

    companion object {
        const val SIGN_IN_URL =
            "https://accounts.google.com/AccountChooser?continue=https://messages.google.com/web/config"
        const val MESSAGES_COOKIE_URL = "https://messages.google.com"
        const val GOOGLE_COOKIE_URL = "https://google.com"
        private const val COOKIE_POLL_INTERVAL_MS = 500L

        val REQUIRED_COOKIES: Set<String> = setOf("SID", "HSID", "SSID", "APISID", "SAPISID", "OSID")

        fun stripWebViewMarker(userAgent: String): String =
            userAgent.replace(Regex(";\\s*wv\\b"), "").trim()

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
