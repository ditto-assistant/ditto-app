package ai.omniaura.ditto.wear

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class HomeState(
    val spaces: List<Space> = listOf(Space.Personal),
    val space: Space = Space.Personal,
    val agents: List<Agent> = listOf(Agent.Main),
    val agent: Agent = Agent.Main,
    val loading: Boolean = false,
    val problem: Problem? = null,
    /** Counts picks made away from the dial, which it has to turn to. */
    val turns: Int = 0,
) {
    val target: Target get() = Target(space, agent)
}

/** Remembers who was last on the dial, so the watch opens where it was left. */
interface LastTarget {
    fun load(): Pair<String?, String>
    fun save(kgId: String?, agentId: String)
}

/** The Spaces and agents on the dial. */
class HomeViewModel(
    private val spaces: suspend () -> List<Space>,
    private val agents: suspend (Space) -> List<Agent>,
    private val last: LastTarget,
    private val onSessionEnded: () -> Unit = {},
) : ViewModel() {
    private val _state = MutableStateFlow(HomeState())
    val state: StateFlow<HomeState> = _state.asStateFlow()
    private var loading: Job? = null

    fun load() {
        val (kgId, agentId) = last.load()
        run {
            val all = spaces()
            // A Space the account has since lost falls back to the Personal one.
            val space = all.firstOrNull { it.kgId == kgId } ?: Space.Personal
            _state.update { it.copy(spaces = all) }
            show(space, agentId)
        }
    }

    fun openSpace(space: Space) {
        // Saved first, so a reload before the agents arrive stays in this Space.
        last.save(space.kgId, Agent.Main.id)
        run { show(space, Agent.Main.id) }
    }

    fun select(agent: Agent) {
        _state.update { it.copy(agent = agent) }
        last.save(_state.value.space.kgId, agent.id)
    }

    /** An agent picked from the list instead of by turning the dial. */
    fun turnTo(agent: Agent) {
        _state.update { it.copy(turns = it.turns + 1) }
        select(agent)
    }

    fun reset() {
        loading?.cancel()
        last.save(null, Agent.Main.id)
        _state.value = HomeState()
    }

    private suspend fun show(space: Space, agentId: String) {
        // Main Agent answers in every Space, so the dial is usable while the rest load.
        _state.update {
            if (it.space == space) it else it.copy(space = space, agents = listOf(Agent.Main), agent = Agent.Main)
        }
        val list = agents(space)
        _state.update { now ->
            // Keep an agent picked while the list was loading.
            val wanted = if (now.agent.id != Agent.Main.id) now.agent.id else agentId
            now.copy(agents = list, agent = list.firstOrNull { it.id == wanted } ?: list.first())
        }
        last.save(space.kgId, _state.value.agent.id)
    }

    private fun run(block: suspend () -> Unit) {
        loading?.cancel()
        _state.update { it.copy(loading = true, problem = null) }
        loading = viewModelScope.launch {
            try {
                block()
                _state.update { it.copy(loading = false) }
            } catch (e: DittoException) {
                _state.update { it.copy(loading = false, problem = e.problem) }
                if (e.problem == Problem.SESSION) onSessionEnded()
            }
        }
    }
}
