package ai.omniaura.ditto.wear

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.speech.RecognizerIntent
import android.util.Log
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import androidx.wear.compose.material3.AppScaffold
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.SwipeToDismissBox
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch

private enum class Page { DIAL, SPACES, AGENTS, WAITING }

class MainActivity : ComponentActivity() {
    private val app get() = application as DittoWearApp
    private val asking: AskViewModel by viewModels {
        viewModelFactory { initializer { AskViewModel(app.auth.signedIn, app.client::ask) } }
    }
    private val home: HomeViewModel by viewModels {
        viewModelFactory {
            initializer {
                HomeViewModel(app.client::spaces, app.client::agents, app.lastTarget, asking::signedOut)
            }
        }
    }

    private val consent: ConsentViewModel by viewModels {
        viewModelFactory {
            initializer {
                ConsentViewModel(
                    app.auth::userId, app.client::consentGap, app.client::agree, app.consents,
                    onGiven = home::load, onSessionEnded = asking::signedOut,
                )
            }
        }
    }

    private var reporting by mutableStateOf<Reportable?>(null)
    private var page by mutableStateOf(Page.DIAL)
    private var micRefused by mutableStateOf(false)
    /** Who the open voice prompt or permission question is for. */
    private var waiting = Target()

    private val listen = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
            ?.firstOrNull()?.trim()?.takeIf { it.isNotEmpty() }
            ?.let { asking.ask(waiting, it) }
    }

    private val askForMic = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        // Notifications only add an End button outside the app, so a call works without them.
        if (granted[Manifest.permission.RECORD_AUDIO] == true) call(waiting) else micRefused = true
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        setContent { MaterialTheme(colorScheme = DittoColors) { AppScaffold { Content() } } }
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                launch { asking.finished.collect(app.readAloud::read) }
                launch {
                    // The screen must not sleep between asking and hearing the answer.
                    combine(asking.state, app.readAloud.state, app.call.state) { state, reading, call ->
                        call != null || state is AskState.Answering ||
                            reading == ReadingState.LOADING || reading == ReadingState.READING
                    }.distinctUntilChanged().collect { awake ->
                        if (awake) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    }
                }
            }
        }
        if (savedInstanceState == null) openWhatWasAsked(intent)
    }

    @Composable
    private fun Content() {
        val state by asking.state.collectAsStateWithLifecycle()
        val dial by home.state.collectAsStateWithLifecycle()
        val call by app.call.state.collectAsStateWithLifecycle()
        val level = app.call.level.collectAsStateWithLifecycle()
        val callProblem by app.call.problem.collectAsStateWithLifecycle()
        val agreed by consent.state.collectAsStateWithLifecycle()
        val over by app.call.over.collectAsStateWithLifecycle()
        val reading by app.readAloud.state.collectAsStateWithLifecycle()

        val live = call
        val signedOut = state as? AskState.SignedOut
        when {
            live != null -> CallScreen(
                live, level::value, SystemClock::elapsedRealtime,
                onMute = app.call::toggleMute,
                onHangUp = app.call::hangUp,
                onApproval = app.call::answerApproval,
            )
            signedOut != null -> SignInScreen(signedOut, ::signIn)
            agreed != ConsentState.Given -> ConsentScreen(agreed, consent::agree, consent::check, ::signOut)
            else -> {
                val notice = if (micRefused) R.string.error_mic else callProblem?.callMessage()
                val report = reporting
                val ended = over
                val top: Any? = notice ?: report ?: ended ?: state.takeIf { it != AskState.Ready }?.let { "talk" }
                    ?: page.takeIf { it != Page.DIAL }
                val dismiss = {
                    when {
                        notice != null -> clearNotice()
                        report != null -> closeReport()
                        ended != null -> app.call.clearOver()
                        state != AskState.Ready -> closeTalk()
                        else -> page = Page.DIAL
                    }
                }
                val dialScreen = @Composable {
                    HomeScreen(
                        dial,
                        onSelect = home::select,
                        onSpaces = { page = Page.SPACES },
                        onAgents = { page = Page.AGENTS },
                        onTalk = { startListening(dial.target) },
                        onLive = { startCall(dial.target) },
                        onRetry = home::load,
                    )
                }
                if (top == null) {
                    dialScreen()
                } else {
                    // A swipe right goes back to the dial, as everywhere on the watch.
                    SwipeToDismissBox(onDismissed = dismiss, backgroundKey = Page.DIAL, contentKey = top) { behind ->
                        when {
                            behind -> dialScreen()
                            notice != null -> NoticeScreen(notice, ::clearNotice)
                            report != null -> ReportScreen(
                                send = { app.client.report(app.auth.userId.orEmpty(), report, it) },
                                onDone = ::closeReport,
                            )
                            ended != null -> CallEndedScreen(
                                onReport = { reporting = ended },
                                onDone = app.call::clearOver,
                            )
                            state != AskState.Ready -> TalkScreen(
                                state, reading,
                                onTalk = { startListening(state.target() ?: dial.target) },
                                onLive = { startCall(state.target() ?: dial.target) },
                                onRetry = asking::retry,
                                onRead = app.readAloud::read,
                                onStopReading = app.readAloud::stop,
                                onReport = { reporting = it },
                            )
                            page == Page.SPACES -> SpacesScreen(
                                dial,
                                onOpen = { page = Page.DIAL; if (it != dial.space) home.openSpace(it) },
                                onSignOut = { page = Page.DIAL; signOut() },
                            )
                            page == Page.WAITING -> WaitingScreen(app.client::overview)
                            else -> AgentsScreen(dial, onOpen = { page = Page.DIAL; home.turnTo(it) })
                        }
                    }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        openWhatWasAsked(intent)
    }

    override fun onStart() {
        super.onStart()
        // Agents and Spaces change on the phone too.
        if (!app.auth.signedIn || asking.state.value != AskState.Ready) return
        if (consent.state.value == ConsentState.Given) home.load()
        consent.check()
    }

    override fun onStop() {
        super.onStop()
        app.readAloud.stop()
        OverviewTileService.refresh(this)
    }

    /** The tiles and the watch face shortcut go straight to what was tapped. */
    private fun openWhatWasAsked(intent: Intent) {
        if (!app.auth.signedIn || app.call.state.value != null) return
        if (consent.state.value != ConsentState.Given) return
        // Any app can open this screen, but only Ditto's own shortcuts may turn on the microphone.
        if (intent.getStringExtra(EXTRA_KEY) != app.tileKey) return
        if (intent.getBooleanExtra(EXTRA_LISTEN, false)) startListening(Target())
        when (intent.getStringExtra(EXTRA_OPEN)) {
            OPEN_TALK -> startListening(app.lastTarget.load())
            OPEN_LIVE -> startCall(app.lastTarget.load())
            OPEN_WAITING -> {
                closeTalk()
                page = Page.WAITING
            }
        }
    }

    private fun startListening(to: Target) {
        app.readAloud.stop()
        waiting = to
        try {
            listen.launch(
                Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    .putExtra(RecognizerIntent.EXTRA_PROMPT, to.agent.name ?: getString(R.string.ask_ditto)),
            )
        } catch (_: ActivityNotFoundException) {
            asking.speechInputMissing()
        }
    }

    private fun startCall(to: Target) {
        app.readAloud.stop()
        waiting = to
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            call(to)
        } else {
            askForMic.launch(
                buildList {
                    add(Manifest.permission.RECORD_AUDIO)
                    if (Build.VERSION.SDK_INT >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
                }.toTypedArray(),
            )
        }
    }

    private fun call(to: Target) {
        app.call.start(to)
        if (app.call.state.value != null) CallService.start(this)
    }

    private fun closeTalk() {
        app.readAloud.stop()
        asking.close()
    }

    private fun closeReport() {
        reporting = null
        app.call.clearOver()
    }

    private fun clearNotice() {
        micRefused = false
        app.call.clearProblem()
    }

    private fun signIn() {
        asking.signingIn()
        lifecycleScope.launch {
            try {
                app.auth.signIn(this@MainActivity)
                asking.signInFinished(success = true)
                consent.check()
            } catch (e: CancellationException) {
                throw e
            } catch (_: GetCredentialCancellationException) {
                asking.signInFinished(success = false, cancelled = true)
            } catch (e: Exception) {
                Log.w("DittoWear", "Google sign-in failed: ${e.javaClass.simpleName}")
                asking.signInFinished(success = false)
            }
        }
    }

    private fun signOut() {
        app.readAloud.stop()
        asking.signedOut()
        consent.signedOut()
        home.reset()
        lifecycleScope.launch { app.auth.signOut(this@MainActivity) }
    }

    companion object {
        const val EXTRA_LISTEN = "ai.omniaura.ditto.wear.LISTEN"
        const val EXTRA_OPEN = "ai.omniaura.ditto.wear.OPEN"
        const val EXTRA_KEY = "ai.omniaura.ditto.wear.KEY"
        const val OPEN_TALK = "talk"
        const val OPEN_LIVE = "live"
        const val OPEN_WAITING = "waiting"
    }
}

private fun AskState.target(): Target? = when (this) {
    is AskState.Answering -> to
    is AskState.Answered -> to
    is AskState.Failed -> to
    else -> null
}

private fun Problem.callMessage() = when (this) {
    Problem.INTERRUPTED -> R.string.error_call_dropped
    Problem.GENERIC -> R.string.error_call
    else -> message()
}

@Composable
private fun NoticeScreen(message: Int, onDone: () -> Unit) = Centered {
    Body(androidx.compose.ui.res.stringResource(message))
    SmallButton(R.string.done, onDone)
}
