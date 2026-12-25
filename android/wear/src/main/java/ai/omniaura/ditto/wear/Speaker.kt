package ai.omniaura.ditto.wear

import android.content.Context
import android.media.AudioAttributes
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** Reads answers with the watch's own voice. */
class Speaker(private val context: Context) {
    private val _speaking = MutableStateFlow(false)
    val speaking: StateFlow<Boolean> = _speaking.asStateFlow()

    private var ready = false
    private var pending: String? = null
    private val tts: TextToSpeech = TextToSpeech(context) { status ->
        ready = status == TextToSpeech.SUCCESS
        pending?.takeIf { ready }?.let(::speak)
        pending = null
    }

    init {
        tts.setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ASSISTANT)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build(),
        )
        tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String?) {
                _speaking.value = true
            }

            override fun onDone(id: String?) {
                _speaking.value = false
            }

            @Deprecated("Deprecated in Java")
            override fun onError(id: String?) {
                _speaking.value = false
            }

            override fun onStop(id: String?, interrupted: Boolean) {
                _speaking.value = false
            }
        })
    }

    fun speak(answer: String) {
        if (answer.isBlank()) return
        if (!ready) {
            pending = answer
            return
        }
        val (part, cut) = spokenPart(answer)
        val text = if (cut) "$part ${context.getString(R.string.rest_on_screen)}" else part
        tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "answer")
    }

    fun stop() {
        pending = null
        tts.stop()
        _speaking.value = false
    }

    fun close() = tts.shutdown()
}
