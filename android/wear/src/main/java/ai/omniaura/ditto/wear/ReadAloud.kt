package ai.omniaura.ditto.wear

import android.content.Context
import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.BaseDataSource
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.IOException

enum class ReadingState { IDLE, LOADING, READING, FAILED }

/** Plays Ditto's own read-aloud, in the voice chosen in the Ditto app. */
@OptIn(UnstableApi::class)
class ReadAloud(
    context: Context,
    private val client: DittoClient,
    private val userId: () -> String?,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(ReadingState.IDLE)
    val state: StateFlow<ReadingState> = _state.asStateFlow()

    private var loading: Job? = null
    // Built for the first reading: it would otherwise slow every app start.
    private val lazyPlayer = lazy { ExoPlayer.Builder(context).build().apply {
        setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_SPEECH)
                .build(),
            true,
        )
        addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                when (playbackState) {
                    Player.STATE_READY -> _state.value = ReadingState.READING
                    Player.STATE_ENDED -> _state.value = ReadingState.IDLE
                }
            }

            override fun onPlayerError(error: PlaybackException) {
                _state.value = ReadingState.FAILED
            }
        })
    } }
    private val player by lazyPlayer

    fun read(pairId: String) {
        stop()
        val user = userId() ?: return
        _state.value = ReadingState.LOADING
        loading = scope.launch {
            val audio = GrowingAudio()
            try {
                client.readAloud(user, pairId) { response ->
                    val body = response.body!!
                    if (body.contentType()?.subtype == "json") {
                        val url = JSONObject(body.string()).getString("url")
                        withContext(Dispatchers.Main) { play(DefaultHttpDataSource.Factory(), Uri.parse(url)) }
                    } else {
                        // Plays from the first bytes while the rest is still being spoken.
                        withContext(Dispatchers.Main) { play({ GrowingAudioSource(audio) }, Uri.parse("ditto:reading")) }
                        val source = body.source()
                        val chunk = ByteArray(8 * 1024)
                        while (true) {
                            val count = source.read(chunk)
                            if (count < 0) break
                            audio.append(chunk, count)
                        }
                        audio.finish()
                    }
                }
            } catch (e: CancellationException) {
                audio.fail(IOException("stopped"))
                throw e
            } catch (e: Exception) {
                audio.fail(IOException(e))
                // Stopping closes the stream, which ends a waiting read the same way.
                ensureActive()
                _state.value = ReadingState.FAILED
            }
        }
    }

    fun stop() {
        loading?.cancel()
        if (lazyPlayer.isInitialized()) player.stop()
        _state.value = ReadingState.IDLE
    }

    private fun play(source: DataSource.Factory, uri: Uri) {
        player.setMediaSource(ProgressiveMediaSource.Factory(source).createMediaSource(MediaItem.fromUri(uri)))
        player.prepare()
        player.play()
    }
}

/** Bytes that are still arriving. Readers wait for the part they need. */
class GrowingAudio {
    private val lock = Object()
    private var bytes = ByteArray(64 * 1024)
    private var size = 0
    private var finished = false
    private var error: IOException? = null

    fun append(chunk: ByteArray, count: Int) = synchronized(lock) {
        if (size + count > bytes.size) bytes = bytes.copyOf(maxOf(bytes.size * 2, size + count))
        chunk.copyInto(bytes, size, 0, count)
        size += count
        lock.notifyAll()
    }

    fun finish() = synchronized(lock) {
        finished = true
        lock.notifyAll()
    }

    fun fail(cause: IOException) = synchronized(lock) {
        if (!finished) error = cause
        lock.notifyAll()
    }

    /** Returns how many bytes were copied, or -1 at the end. */
    fun read(position: Long, into: ByteArray, offset: Int, length: Int): Int = synchronized(lock) {
        while (position >= size) {
            error?.let { throw it }
            if (finished) return -1
            // The player interrupts its loading thread when it is stopped.
            lock.wait()
        }
        val count = minOf(length, size - position.toInt())
        bytes.copyInto(into, offset, position.toInt(), position.toInt() + count)
        count
    }
}

@OptIn(UnstableApi::class)
private class GrowingAudioSource(private val audio: GrowingAudio) : BaseDataSource(true) {
    private var uri: Uri? = null
    private var position = 0L

    override fun open(dataSpec: DataSpec): Long {
        transferInitializing(dataSpec)
        uri = dataSpec.uri
        position = dataSpec.position
        transferStarted(dataSpec)
        return C.LENGTH_UNSET.toLong()
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        if (length == 0) return 0
        val count = try {
            audio.read(position, buffer, offset, length)
        } catch (e: InterruptedException) {
            Thread.currentThread().interrupt()
            throw java.io.InterruptedIOException().initCause(e)
        }
        if (count < 0) return C.RESULT_END_OF_INPUT
        position += count
        bytesTransferred(count)
        return count
    }

    override fun getUri(): Uri? = uri

    override fun close() {
        if (uri != null) {
            uri = null
            transferEnded()
        }
    }
}
