package ai.omniaura.ditto.wear

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class HomeViewModelTest {
    @Before fun main() = Dispatchers.setMain(UnconfinedTestDispatcher())

    @After fun reset() = Dispatchers.resetMain()

    private val team = Space("app_1_o", "Team")
    private val code = Agent("a1", "t1", "Code", Agent.Main.look)
    private val writer = Agent("a2", "t2", "Writer", Agent.Main.look)

    private class Last(var target: Target = Target()) : LastTarget {
        override fun load() = target
        override fun save(target: Target) {
            this.target = target
        }
    }

    private fun model(
        last: Last = Last(),
        spaces: suspend () -> List<Space> = { listOf(Space.Personal, team) },
        agents: suspend (Space) -> List<Agent> = { listOf(Agent.Main, code, writer) },
        onSessionEnded: () -> Unit = {},
    ) = HomeViewModel(spaces, agents, last, onSessionEnded).apply { load() }

    @Test fun `opens where it was left`() {
        assertEquals(Target(team, writer), model(Last(Target(team, writer))).state.value.target)
    }

    @Test fun `is ready for the last agent before anything loads`() {
        val model = model(Last(Target(team, writer)), spaces = { awaitCancellation() })
        assertEquals(Target(team, writer), model.state.value.target)
    }

    @Test fun `an agent picked while loading stays picked`() {
        val slow = CompletableDeferred<List<Agent>>()
        val model = model(Last(Target(agent = writer)), agents = { slow.await() })
        model.select(Agent.Main)
        slow.complete(listOf(Agent.Main, code, writer))
        assertEquals(Agent.Main, model.state.value.agent)
    }

    @Test fun `falls back when the last Space and agent are gone`() {
        val last = Last(Target(Space("app_9_o", "Gone"), code.copy(id = "a9")))
        assertEquals(Target(), model(last).state.value.target)
        assertEquals(Target(), last.load())
    }

    @Test fun `always has an agent to talk to`() {
        assertEquals(listOf(Agent.Main), model(agents = { emptyList() }).state.value.agents)
    }

    @Test fun `a new Space starts at its Main Agent`() {
        val last = Last(Target(agent = writer))
        val model = model(last)
        model.openSpace(team)
        assertEquals(Target(team, Agent.Main), model.state.value.target)
        assertEquals(Target(team), last.load())
    }

    @Test fun `never offers the agents of one Space while another loads`() {
        val slow = CompletableDeferred<List<Agent>>()
        val model = model(agents = { if (it == team) slow.await() else listOf(Agent.Main, code) })
        model.select(code)
        model.openSpace(team)
        assertEquals(listOf(Agent.Main), model.state.value.agents)
        assertEquals(Target(team, Agent.Main), model.state.value.target)
        slow.complete(listOf(Agent.Main, writer))
        assertEquals(listOf(Agent.Main, writer), model.state.value.agents)
    }

    @Test fun `Main Agent still works when the list fails to load`() {
        val state = model(spaces = { throw DittoException(Problem.OFFLINE) }).state.value
        assertEquals(Problem.OFFLINE, state.problem)
        assertEquals(Target(), state.target)
    }

    @Test fun `an ended session is reported`() {
        var ended = false
        model(spaces = { throw DittoException(Problem.SESSION) }, onSessionEnded = { ended = true })
        assertTrue(ended)
    }
}
