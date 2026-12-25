package ai.omniaura.ditto.wear

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.util.UUID

sealed interface AskState {
    data class SignedOut(val busy: Boolean = false, val failed: Boolean = false) : AskState
    data object Ready : AskState
    data class Answering(val question: String, val answer: String = "") : AskState
    data class Answered(val question: String, val answer: String) : AskState
    data class Failed(val problem: Problem, val question: String?, val partial: String = "") : AskState
    data object NoSpeechInput : AskState
}

class AskViewModel(
    signedIn: Boolean,
    private val ask: (text: String, clientMessageId: String) -> Flow<String>,
    private val newId: () -> String = { "wear-${UUID.randomUUID()}" },
) : ViewModel() {
    private val _state = MutableStateFlow(if (signedIn) AskState.Ready else AskState.SignedOut())
    val state: StateFlow<AskState> = _state.asStateFlow()

    private val _finished = MutableSharedFlow<String>(extraBufferCapacity = 1)

    /** Each completed answer, once, so a rotation or wake-up never re-reads it. */
    val finished: SharedFlow<String> = _finished.asSharedFlow()

    private var turn: Job? = null
    private var turnId = ""

    fun ask(question: String) = run(question, newId())

    /** Sends the failed question again under the same id, so it cannot be posted twice. */
    fun retry() {
        val failed = _state.value as? AskState.Failed ?: return
        val question = failed.question ?: return
        // OFFLINE means the send itself never got a reply. Any later failure
        // means the server already has the message and needs a new one.
        run(question, if (failed.problem == Problem.OFFLINE) turnId else newId())
    }

    private fun run(question: String, id: String) {
        turn?.cancel()
        turnId = id
        _state.value = AskState.Answering(question)
        turn = viewModelScope.launch {
            var answer = ""
            try {
                ask(question, id).collect {
                    answer = plainText(it)
                    _state.value = AskState.Answering(question, answer)
                }
                _state.value = AskState.Answered(question, answer)
                _finished.emit(answer)
            } catch (e: DittoException) {
                _state.value =
                    if (e.problem == Problem.SESSION) AskState.SignedOut(failed = false)
                    else AskState.Failed(e.problem, question, answer)
            }
        }
    }

    fun signingIn() {
        _state.value = AskState.SignedOut(busy = true)
    }

    fun signInFinished(success: Boolean, cancelled: Boolean = false) {
        _state.value = if (success) AskState.Ready else AskState.SignedOut(failed = !cancelled)
    }

    fun signedOut() {
        turn?.cancel()
        _state.value = AskState.SignedOut()
    }

    fun speechInputMissing() {
        _state.value = AskState.NoSpeechInput
    }
}
