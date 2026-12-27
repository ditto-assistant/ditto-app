package ai.omniaura.ditto.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import java.io.IOException
import kotlin.concurrent.thread

class GrowingAudioTest {
    private val audio = GrowingAudio()

    private fun readAll(): Int {
        val chunk = ByteArray(1_000)
        var total = 0
        while (true) {
            val count = audio.read(total.toLong(), chunk, 0, chunk.size)
            if (count < 0) return total
            repeat(count) { assertEquals(((total + it) % 100).toByte(), chunk[it]) }
            total += count
        }
    }

    @Test(timeout = 5_000) fun `reads sound while it is still arriving`() {
        val sound = ByteArray(200_000) { (it % 100).toByte() }
        thread {
            for (at in sound.indices step 5_000) audio.append(sound.copyOfRange(at, at + 5_000), 5_000)
            audio.finish()
        }
        assertEquals(sound.size, readAll())
    }

    @Test(timeout = 5_000) fun `a lost connection ends the reading with an error`() {
        audio.append(ByteArray(10), 10)
        audio.fail(IOException("lost"))
        assertEquals(10, audio.read(0, ByteArray(20), 0, 20))
        assertThrows(IOException::class.java) { audio.read(10, ByteArray(20), 0, 20) }
    }
}
