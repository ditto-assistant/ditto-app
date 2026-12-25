package ai.omniaura.ditto.wear

import kotlinx.coroutines.CompletableDeferred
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

    private class Last(var kgId: String? = null, var agentId: String = "main") : LastTarget {
        override fun load() = kgId to agentId
        override fun save(kgId: String?, agentId: String) {
            this.kgId = kgId
            this.agentId = agentId
        }
    }

    private fun model(
        last: Last = Last(),
        spaces: suspend () -> List<Space> = { listOf(Space.Personal, team) },
        agents: suspend (Space) -> List<Agent> = { listOf(Agent.Main, code, writer) },
        onSessionEnded: () -> Unit = {},
    ) = HomeViewModel(spaces, agents, last, onSessionEnded).apply { load() }

    @Test fun `opens where it was left`() {
        assertEquals(Target(team, writer), model(Last(team.kgId, "a2")).state.value.target)
    }

    @Test fun `falls back when the last Space and agent are gone`() {
        val last = Last("app_9_o", "a9")
        assertEquals(Target(), model(last).state.value.target)
        assertEquals(null to "main", last.load())
    }

    @Test fun `a new Space starts at its Main Agent`() {
        val last = Last(null, "a2")
        val model = model(last)
        model.openSpace(team)
        assertEquals(Target(team, Agent.Main), model.state.value.target)
        assertEquals(team.kgId to "main", last.load())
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
