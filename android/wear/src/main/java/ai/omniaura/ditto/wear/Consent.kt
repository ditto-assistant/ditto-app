package ai.omniaura.ditto.wear

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.material3.Button
import androidx.wear.compose.material3.CircularProgressIndicator
import androidx.wear.compose.material3.ListHeader
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.Text
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/** What an account has still to agree to. [termsId] is null once the current Terms are accepted. */
data class ConsentGap(val termsId: Long?, val ai: Boolean) {
    val any get() = termsId != null || ai
}

sealed interface ConsentState {
    data object Given : ConsentState
    data class Checking(val problem: Problem? = null) : ConsentState
    data class Needed(val gap: ConsentGap, val saving: Boolean = false, val failed: Boolean = false) : ConsentState
}

/** Which accounts are known to have agreed, so a watch without a connection still opens. */
interface ConsentMemory {
    fun given(userId: String): Boolean
    fun remember(userId: String, given: Boolean)
}

/**
 * The Terms and the AI processing notice. An account that agreed in the phone
 * app or on the web is never asked again, because all of them share one record.
 */
class ConsentViewModel(
    private val userId: () -> String?,
    private val gap: suspend (userId: String) -> ConsentGap,
    private val accept: suspend (userId: String, gap: ConsentGap) -> Unit,
    private val memory: ConsentMemory,
    private val onGiven: () -> Unit = {},
    private val onSessionEnded: () -> Unit = {},
) : ViewModel() {
    private val _state = MutableStateFlow(remembered())
    val state: StateFlow<ConsentState> = _state.asStateFlow()
    private var work: Job? = null

    private fun remembered(): ConsentState =
        if (userId()?.let(memory::given) == true) ConsentState.Given else ConsentState.Checking()

    /** Also run for an account that has agreed, since new Terms ask again. */
    fun check() {
        val user = userId() ?: return
        val now = _state.value
        if (now is ConsentState.Needed && now.saving) return
        // A question already on screen stays there while it is checked again.
        if (now !is ConsentState.Needed) _state.value = remembered()
        work?.cancel()
        work = viewModelScope.launch {
            try {
                val missing = gap(user)
                settle(user, missing)
            } catch (e: DittoException) {
                if (e.problem == Problem.SESSION) onSessionEnded()
                else if (_state.value != ConsentState.Given) _state.value = ConsentState.Checking(e.problem)
            }
        }
    }

    fun agree() {
        val user = userId() ?: return
        val asked = _state.value as? ConsentState.Needed ?: return
        if (asked.saving) return
        _state.value = asked.copy(saving = true, failed = false)
        // A check still on its way would answer from before this.
        work?.cancel()
        work = viewModelScope.launch {
            try {
                accept(user, asked.gap)
                settle(user, ConsentGap(null, ai = false))
            } catch (_: DittoException) {
                // Part of it may have been saved, and the server refuses the same
                // Terms twice, so find out again what is missing.
                val left = try {
                    gap(user)
                } catch (_: DittoException) {
                    asked.gap
                }
                settle(user, left, failed = true)
            }
        }
    }

    fun signedOut() {
        work?.cancel()
        _state.value = ConsentState.Checking()
    }

    private fun settle(user: String, gap: ConsentGap, failed: Boolean = false) {
        val given = _state.value == ConsentState.Given
        memory.remember(user, !gap.any)
        _state.value = if (gap.any) ConsentState.Needed(gap, failed = failed) else ConsentState.Given
        if (!gap.any && !given) onGiven()
    }
}

@Composable
fun ConsentScreen(state: ConsentState, onAgree: () -> Unit, onRetry: () -> Unit, onSignOut: () -> Unit) {
    if (state !is ConsentState.Needed) {
        val problem = (state as? ConsentState.Checking)?.problem
        return Centered {
            if (problem == null) {
                CircularProgressIndicator()
            } else {
                Body(stringResource(problem.message()))
                SmallButton(R.string.try_again, onRetry)
            }
        }
    }
    val list = rememberScalingLazyListState(initialCenterItemIndex = 0)
    ScreenScaffold(scrollState = list) { padding ->
        ScalingLazyColumn(
            Modifier.fillMaxSize(),
            list,
            contentPadding = padding,
            autoCentering = null,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            item { ListHeader { Text(stringResource(R.string.consent_title)) } }
            item { Paragraph(R.string.consent_agreement) }
            item { Paragraph(R.string.consent_data) }
            item { Paragraph(R.string.consent_providers) }
            item { Paragraph(R.string.consent_links) }
            if (state.failed) item { Body(stringResource(R.string.consent_failed)) }
            item {
                if (state.saving) CircularProgressIndicator() else Button(onAgree, Modifier.fillMaxWidth()) {
                    Text(stringResource(R.string.consent_agree), Modifier.fillMaxWidth(), textAlign = TextAlign.Center)
                }
            }
            item { SmallButton(R.string.sign_out, onSignOut) }
        }
    }
}

@Composable
private fun Paragraph(text: Int) = Text(
    stringResource(text),
    Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 4.dp),
    style = MaterialTheme.typography.bodySmall,
)
