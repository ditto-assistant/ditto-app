package ai.omniaura.ditto.wear

import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Bundle
import android.speech.RecognizerIntent
import android.util.Log
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.runtime.getValue
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val auth by lazy { DittoAuth() }
    private val speaker by lazy { Speaker(this) }
    private val model: AskViewModel by viewModels {
        viewModelFactory {
            initializer {
                val auth = DittoAuth()
                AskViewModel(auth.signedIn, DittoClient(BuildConfig.API_BASE, auth::token)::ask)
            }
        }
    }

    private val listen = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
            ?.firstOrNull()?.trim()?.takeIf { it.isNotEmpty() }
            ?.let(model::ask)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        speaker // Starts the voice engine now, so the first answer isn't delayed.
        setContent {
            val state by model.state.collectAsStateWithLifecycle()
            val speaking by speaker.speaking.collectAsStateWithLifecycle()
            AskScreen(
                state = state,
                speaking = speaking,
                onSignIn = ::signIn,
                onSignOut = ::signOut,
                onTalk = ::startListening,
                onRetry = model::retry,
                onSpeak = speaker::speak,
                onStopSpeaking = speaker::stop,
            )
        }
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                launch { model.finished.collect(speaker::speak) }
                // The screen must not sleep between asking and hearing the answer.
                launch {
                    model.state.collect { state ->
                        if (state is AskState.Answering) {
                            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                        } else {
                            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                        }
                    }
                }
            }
        }
        if (savedInstanceState == null) listenIfAsked(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        listenIfAsked(intent)
    }

    override fun onStop() {
        super.onStop()
        speaker.stop()
    }

    override fun onDestroy() {
        speaker.close()
        super.onDestroy()
    }

    /** The tile and the watch face shortcut go straight to listening. */
    private fun listenIfAsked(intent: Intent) {
        if (intent.getBooleanExtra(EXTRA_LISTEN, false) && auth.signedIn) startListening()
    }

    private fun startListening() {
        speaker.stop()
        try {
            listen.launch(
                Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    .putExtra(RecognizerIntent.EXTRA_PROMPT, getString(R.string.ask_ditto)),
            )
        } catch (_: ActivityNotFoundException) {
            model.speechInputMissing()
        }
    }

    private fun signIn() {
        model.signingIn()
        lifecycleScope.launch {
            try {
                auth.signIn(this@MainActivity)
                model.signInFinished(success = true)
            } catch (e: CancellationException) {
                throw e
            } catch (_: GetCredentialCancellationException) {
                model.signInFinished(success = false, cancelled = true)
            } catch (e: Exception) {
                Log.w("DittoWear", "Google sign-in failed: ${e.javaClass.simpleName}")
                model.signInFinished(success = false)
            }
        }
    }

    private fun signOut() {
        speaker.stop()
        model.signedOut()
        lifecycleScope.launch { auth.signOut(this@MainActivity) }
    }

    companion object {
        const val EXTRA_LISTEN = "ai.omniaura.ditto.wear.LISTEN"
    }
}
