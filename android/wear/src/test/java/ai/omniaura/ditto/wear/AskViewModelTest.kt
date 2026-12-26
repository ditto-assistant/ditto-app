package ai.omniaura.ditto.wear

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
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
    private val to = Target()

    private fun model(vararg replies: Flow<Reply>): AskViewModel {
        val queue = ArrayDeque(replies.toList())
        return AskViewModel(
            signedIn = true,
            ask = { _, text, id -> sent += text to id; queue.removeFirst() },
            newId = { "id-${++ids}" },
        )
    }

    private fun failing(problem: Problem, partial: String = "") = flow {
        if (partial.isNotEmpty()) emit(Reply(partial))
        throw DittoException(problem)
    }

    @Test fun `finishes with plain text`() {
        val model = model(flowOf(Reply("**Hi**"), Reply("**Hi**", "pair-1")))
        model.ask(to, "hello")
        assertEquals(AskState.Answered(to, "hello", "Hi", "pair-1"), model.state.value)
    }

    @Test fun `retrying an unsent question reuses its id`() {
        val model = model(failing(Problem.OFFLINE), flowOf(Reply("ok")))
        model.ask(to, "hello")
        model.retry()
        assertEquals(listOf("hello" to "id-1", "hello" to "id-1"), sent)
    }

    @Test fun `retrying an answered question uses a new id`() {
        val model = model(failing(Problem.GENERIC), flowOf(Reply("ok")))
        model.ask(to, "hello")
        model.retry()
        assertEquals(listOf("hello" to "id-1", "hello" to "id-2"), sent)
    }

    @Test fun `keeps the partial answer when the link drops`() {
        val model = model(failing(Problem.INTERRUPTED, "Half an"))
        model.ask(to, "hello")
        assertEquals(AskState.Failed(to, Problem.INTERRUPTED, "hello", "Half an"), model.state.value)
    }

    @Test fun `an ended session returns to sign in`() {
        val model = model(failing(Problem.SESSION))
        model.ask(to, "hello")
        assertEquals(AskState.SignedOut(), model.state.value)
    }

    @Test fun `a new question replaces the one in progress`() {
        val model = model(flow { emit(Reply("old")); awaitCancellation() }, flowOf(Reply("new")))
        model.ask(to, "first")
        model.ask(to, "second")
        assertEquals(AskState.Answered(to, "second", "new", null), model.state.value)
    }

    @Test fun `offers a saved reply for reading once`() = runTest(UnconfinedTestDispatcher()) {
        val model = model(flowOf(Reply("Hi", "pair-1")), flowOf(Reply("", "pair-2")))
        val read = mutableListOf<String>()
        val job = launch { model.finished.collect(read::add) }
        model.ask(to, "hello")
        model.ask(to, "an answer without words")
        assertEquals(listOf("pair-1"), read)
        job.cancel()
    }
}
