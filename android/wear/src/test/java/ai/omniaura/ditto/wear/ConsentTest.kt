package ai.omniaura.ditto.wear

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ConsentTest {
    @Before fun main() = Dispatchers.setMain(UnconfinedTestDispatcher())

    @After fun reset() = Dispatchers.resetMain()

    private val known = mutableMapOf<String, Boolean>()
    private var opened = 0
    private var gap: suspend () -> ConsentGap = { ConsentGap(null, ai = false) }
    private var accept: () -> Unit = {}

    private fun model() = ConsentViewModel(
        userId = { "u" },
        gap = { gap() },
        accept = { _, _ -> accept() },
        memory = object : ConsentMemory {
            override fun given(userId: String) = known[userId] == true
            override fun remember(userId: String, given: Boolean) {
                known[userId] = given
            }
        },
        onGiven = { opened++ },
    ).apply { check() }

    private fun offline(): Nothing = throw DittoException(Problem.OFFLINE)

    @Test fun `an account that agreed elsewhere is not asked`() {
        assertEquals(ConsentState.Given, model().state.value)
        assertEquals(1, opened)
    }

    @Test fun `stays shut until it knows`() {
        gap = { offline() }
        assertEquals(ConsentState.Checking(Problem.OFFLINE), model().state.value)
        assertEquals(0, opened)
    }

    @Test fun `opens offline once an account has agreed`() {
        known["u"] = true
        gap = { offline() }
        assertEquals(ConsentState.Given, model().state.value)
    }

    @Test fun `new Terms ask again`() {
        known["u"] = true
        gap = { ConsentGap(2, ai = false) }
        assertEquals(ConsentState.Needed(ConsentGap(2, ai = false)), model().state.value)
        assertEquals(false, known["u"])
    }

    @Test fun `agreeing opens the app`() {
        gap = { ConsentGap(1, ai = true) }
        val model = model()
        model.agree()
        assertEquals(ConsentState.Given, model.state.value)
        assertEquals(1, opened)
    }

    @Test fun `an older check cannot undo agreeing`() {
        gap = { ConsentGap(1, ai = true) }
        val model = model()
        val slow = CompletableDeferred<ConsentGap>()
        gap = { slow.await() }
        model.check()
        model.agree()
        slow.complete(ConsentGap(1, ai = true))
        assertEquals(ConsentState.Given, model.state.value)
        assertEquals(true, known["u"])
    }

    @Test fun `a half-saved agreement asks only for the rest`() {
        gap = { ConsentGap(1, ai = true) }
        val model = model()
        accept = { gap = { ConsentGap(null, ai = true) }; offline() }
        model.agree()
        assertEquals(ConsentState.Needed(ConsentGap(null, ai = true), failed = true), model.state.value)
        assertEquals(0, opened)
    }
}
