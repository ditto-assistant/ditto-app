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
    data class Answering(val to: Target, val question: String, val answer: String = "") : AskState
    data class Answered(val to: Target, val question: String, val answer: String, val pairId: String?) : AskState
    data class Failed(val to: Target, val problem: Problem, val question: String, val partial: String = "") : AskState
    data object NoSpeechInput : AskState
}

class AskViewModel(
    signedIn: Boolean,
    private val ask: (to: Target, text: String, clientMessageId: String) -> Flow<Reply>,
    private val newId: () -> String = { "wear-${UUID.randomUUID()}" },
) : ViewModel() {
    private val _state = MutableStateFlow(if (signedIn) AskState.Ready else AskState.SignedOut())
    val state: StateFlow<AskState> = _state.asStateFlow()

    private val _finished = MutableSharedFlow<String>(extraBufferCapacity = 1)

    /** Each saved reply's id, once, so a wake-up never re-reads it. */
    val finished: SharedFlow<String> = _finished.asSharedFlow()

    private var turn: Job? = null
    private var turnId = ""

    fun ask(to: Target, question: String) = run(to, question, newId())

    /** Sends the failed question again under the same id, so it cannot be posted twice. */
    fun retry() {
        val failed = _state.value as? AskState.Failed ?: return
        // OFFLINE means the send itself never got a reply. Any later failure
        // means the server already has the message and needs a new one.
        run(failed.to, failed.question, if (failed.problem == Problem.OFFLINE) turnId else newId())
    }

    /** Back to the dial. A turn still running finishes in the thread without the watch. */
    fun close() {
        turn?.cancel()
        if (_state.value !is AskState.SignedOut) _state.value = AskState.Ready
    }

    private fun run(to: Target, question: String, id: String) {
        turn?.cancel()
        turnId = id
        _state.value = AskState.Answering(to, question)
        turn = viewModelScope.launch {
            var answer = ""
            var pairId: String? = null
            try {
                ask(to, question, id).collect {
                    answer = plainText(it.text)
                    pairId = it.pairId
                    _state.value = AskState.Answering(to, question, answer)
                }
                _state.value = AskState.Answered(to, question, answer, pairId)
                pairId?.takeIf { answer.isNotEmpty() }?.let { _finished.emit(it) }
            } catch (e: DittoException) {
                _state.value =
                    if (e.problem == Problem.SESSION) AskState.SignedOut(failed = false)
                    else AskState.Failed(to, e.problem, question, answer)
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
