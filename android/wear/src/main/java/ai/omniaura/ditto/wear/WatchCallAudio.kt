package ai.omniaura.ditto.wear

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.os.Build
import android.util.Log
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlin.math.sqrt

/** The watch's microphone and speaker, or a headset when one is connected. */
class WatchCallAudio(context: Context) : CallAudio {
    private val manager = context.getSystemService(AudioManager::class.java)
    private val _speaking = MutableStateFlow(false)
    override val speaking: StateFlow<Boolean> = _speaking.asStateFlow()
    private val _level = MutableStateFlow(0f)
    override val level: StateFlow<Float> = _level.asStateFlow()

    @Volatile override var muted = false

    private var session: Session? = null
    private var focus: AudioFocusRequest? = null

    override fun start(onSound: (ByteArray) -> Unit, onLost: () -> Unit, onFailed: () -> Unit) {
        stop()
        manager.mode = AudioManager.MODE_IN_COMMUNICATION
        if (Build.VERSION.SDK_INT >= 31) {
            manager.availableCommunicationDevices
                .firstOrNull { it.type == AudioDeviceInfo.TYPE_BLE_HEADSET || it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO }
                ?.let(manager::setCommunicationDevice)
        }
        focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
            .setAudioAttributes(VOICE)
            .setOnAudioFocusChangeListener { change ->
                // A real phone call takes the microphone: stop listening until asked again.
                if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) onLost()
            }
            .build()
            .also(manager::requestAudioFocus)
        session = Session(onSound, onFailed)
    }

    override fun play(sound: ByteArray) {
        session?.queue?.put(sound)
    }

    override fun hush() {
        session?.run {
            queue.clear()
            hushed = true
        }
    }

    override fun stop() {
        session?.open = false
        session = null
        // Without a request, no call has touched the audio routing.
        focus?.let(manager::abandonAudioFocusRequest) ?: return
        focus = null
        if (Build.VERSION.SDK_INT >= 31) manager.clearCommunicationDevice()
        manager.mode = AudioManager.MODE_NORMAL
        _speaking.value = false
        _level.value = 0f
    }

    /** One call's threads. Each owns and releases its own device. */
    private inner class Session(private val onSound: (ByteArray) -> Unit, private val onFailed: () -> Unit) {
        @Volatile var open = true
        @Volatile var hushed = false
        val queue = LinkedBlockingQueue<ByteArray>()

        init {
            // Opened here, so a refused microphone fails the call instead of a thread.
            val recorder = openRecorder()
            val echo = if (AcousticEchoCanceler.isAvailable()) AcousticEchoCanceler.create(recorder.audioSessionId) else null
            echo?.enabled = true
            // Without echo cancellation Ditto would hear and interrupt itself, so
            // the microphone waits while it speaks.
            val canInterrupt = echo?.enabled == true
            Log.i("DittoWear", "Call audio started: echoCancellation=$canInterrupt")
            run("ditto-mic") {
                try {
                    listen(recorder, canInterrupt)
                } finally {
                    echo?.release()
                    recorder.release()
                }
            }
            run("ditto-voice") { speak() }
        }

        /** Sound that stops before the call does, for any reason, ends the call. */
        private fun run(name: String, work: () -> Unit) = thread(name = name) {
            try {
                work()
            } catch (e: RuntimeException) {
                Log.w("DittoWear", "$name stopped: ${e.javaClass.simpleName}")
            }
            if (open) onFailed()
        }

        @SuppressLint("MissingPermission") // MainActivity asks before starting a call.
        private fun openRecorder(): AudioRecord {
            val minimum = AudioRecord.getMinBufferSize(MIC_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            val recorder = AudioRecord(
                MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                MIC_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                maxOf(minimum, MIC_CHUNK * 8),
            )
            if (recorder.state != AudioRecord.STATE_INITIALIZED) {
                recorder.release()
                throw IllegalStateException("microphone unavailable")
            }
            recorder.startRecording()
            return recorder
        }

        private fun listen(recorder: AudioRecord, canInterrupt: Boolean) {
            val samples = ShortArray(MIC_CHUNK)
            var quiet = 0
            var lastSpoke = 0L
            while (open) {
                val count = recorder.read(samples, 0, samples.size)
                if (count <= 0) break
                val now = System.nanoTime()
                if (_speaking.value) lastSpoke = now
                val waiting = !canInterrupt && now - lastSpoke < ECHO_TAIL_NS
                if (muted || waiting) {
                    if (!_speaking.value) _level.value = 0f
                    // The server needs to hear silence to know a sentence ended.
                    if (quiet++ < TRAILING_SILENCE_CHUNKS) onSound(ByteArray(count * 2))
                    continue
                }
                quiet = 0
                if (!_speaking.value) _level.value = loudness(samples, count)
                onSound(samples.toBytes(count))
            }
        }

        private fun speak() {
            val lead = VOICE_RATE * LEAD_MS / 1000
            val track = AudioTrack.Builder()
                .setAudioAttributes(VOICE)
                .setAudioFormat(
                    AudioFormat.Builder()
                        .setSampleRate(VOICE_RATE)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .build(),
                )
                .setBufferSizeInBytes(
                    maxOf(
                        lead * 2 * 2,
                        AudioTrack.getMinBufferSize(VOICE_RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT),
                    ),
                )
                .build()
            // Waits for a little sound first, so an uneven network doesn't stutter.
            if (Build.VERSION.SDK_INT >= 31) track.setStartThresholdInFrames(lead)
            try {
                track.play()
                var written = 0
                var padded = false
                while (open) {
                    if (hushed) {
                        hushed = false
                        track.restart()
                        written = 0
                        _speaking.value = false
                    }
                    val sound = queue.poll(POLL_MS, TimeUnit.MILLISECONDS)
                    if (sound == null) {
                        if (written == 0) continue
                        if (!padded) {
                            // Pushes a reply shorter than the lead out of the buffer.
                            written += track.write(ByteArray(lead * 2 * 2), 0, lead * 2 * 2).coerceAtLeast(0) / 2
                            padded = true
                        } else if (track.playbackHeadPosition >= written) {
                            track.restart()
                            written = 0
                            _speaking.value = false
                        }
                        continue
                    }
                    padded = false
                    _speaking.value = true
                    var at = 0
                    while (open && !hushed && at < sound.size - 1) {
                        val size = minOf(VOICE_SLICE, sound.size - at) and 1.inv()
                        val count = track.write(sound, at, size)
                        if (count <= 0) return
                        _level.value = loudness(sound, at, count)
                        at += count
                        written += count / 2
                    }
                }
            } finally {
                track.release()
                _speaking.value = false
            }
        }

        private fun AudioTrack.restart() {
            pause()
            flush()
            play()
        }
    }

    private companion object {
        val VOICE: AudioAttributes = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        const val MIC_RATE = 16_000
        const val MIC_CHUNK = MIC_RATE / 10
        const val VOICE_RATE = 24_000
        const val VOICE_SLICE = VOICE_RATE * 2 / 50
        const val LEAD_MS = 120
        const val POLL_MS = 100L
        const val TRAILING_SILENCE_CHUNKS = 15
        const val ECHO_TAIL_NS = 400_000_000L
    }
}

private fun ShortArray.toBytes(count: Int) = ByteArray(count * 2) { i ->
    (this[i / 2].toInt() shr (if (i % 2 == 0) 0 else 8)).toByte()
}

private fun loudness(samples: ShortArray, count: Int): Float {
    var sum = 0.0
    for (i in 0 until count) sum += samples[i].toDouble() * samples[i]
    return scaled(sum, count)
}

private fun loudness(bytes: ByteArray, offset: Int, count: Int): Float {
    var sum = 0.0
    for (i in offset until offset + count - 1 step 2) {
        val sample = (bytes[i].toInt() and 0xFF or (bytes[i + 1].toInt() shl 8)).toDouble()
        sum += sample * sample
    }
    return scaled(sum, count / 2)
}

// Ordinary speech sits near a tenth of full scale, so it is stretched to fill the meter.
private fun scaled(sum: Double, count: Int): Float =
    if (count == 0) 0f else (sqrt(sum / count) / Short.MAX_VALUE * 6).toFloat().coerceIn(0f, 1f)
