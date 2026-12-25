package ai.omniaura.ditto.wear

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class AskViewModelTest {
    @Before fun main() = Dispatchers.setMain(UnconfinedTestDispatcher())

    @After fun reset() = Dispatchers.resetMain()

    private val sent = mutableListOf<Pair<String, String>>()
    private var ids = 0

    private fun model(vararg replies: Flow<String>): AskViewModel {
        val queue = ArrayDeque(replies.toList())
        return AskViewModel(
            signedIn = true,
            ask = { text, id -> sent += text to id; queue.removeFirst() },
            newId = { "id-${++ids}" },
        )
    }

    private fun failing(problem: Problem, partial: String = "") = flow {
        if (partial.isNotEmpty()) emit(partial)
        throw DittoException(problem)
    }

    @Test fun `finishes with plain text`() {
        val model = model(flowOf("**Hi**"))
        model.ask("hello")
        assertEquals(AskState.Answered("hello", "Hi"), model.state.value)
    }

    @Test fun `retrying an unsent question reuses its id`() {
        val model = model(failing(Problem.OFFLINE), flowOf("ok"))
        model.ask("hello")
        model.retry()
        assertEquals(listOf("hello" to "id-1", "hello" to "id-1"), sent)
    }

    @Test fun `retrying an answered question uses a new id`() {
        val model = model(failing(Problem.GENERIC), flowOf("ok"))
        model.ask("hello")
        model.retry()
        assertEquals(listOf("hello" to "id-1", "hello" to "id-2"), sent)
    }

    @Test fun `keeps the partial answer when the link drops`() {
        val model = model(failing(Problem.INTERRUPTED, "Half an"))
        model.ask("hello")
        assertEquals(AskState.Failed(Problem.INTERRUPTED, "hello", "Half an"), model.state.value)
    }

    @Test fun `an ended session returns to sign in`() {
        val model = model(failing(Problem.SESSION))
        model.ask("hello")
        assertEquals(AskState.SignedOut(), model.state.value)
    }

    @Test fun `a new question replaces the one in progress`() {
        val model = model(flow { emit("old"); awaitCancellation() }, flowOf("new"))
        model.ask("first")
        model.ask("second")
        assertEquals(AskState.Answered("second", "new"), model.state.value)
    }
}
