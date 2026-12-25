package ai.omniaura.ditto.wear

import android.util.Log
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

/**
 * What an agent on a call may ask this device to do. The server sends each as a
 * `client_action` and waits for one result, as in liveClientActions.ts. A watch
 * can message another agent. It has no app screens to open.
 */
class CallActions(
    private val agents: suspend (Space) -> List<Agent>,
    private val ask: (to: Target, text: String, clientMessageId: String) -> Flow<Reply>,
    private val replyCapMs: Long = 75_000,
) {
    /** Runs one action for the call with [on] and returns its `client_action_result`. */
    suspend fun run(on: Target, id: String, action: JSONObject?): JSONObject {
        val outcome = when (action?.optString("kind")) {
            "prompt_agent" -> message(on, id, action.text("agentId"), action.text("text"))
            else -> Outcome("Only messages to agents work from the watch, not opening screens or chats.", "unsupported")
        }
        Log.i("DittoWear", "Call action ${action?.optString("kind")}: ${outcome.error ?: "ok"}")
        return JSONObject()
            .put("type", "client_action_result")
            .put("id", id)
            .put("ok", outcome.error == null)
            .put("summary", outcome.summary)
            .put("error", outcome.error ?: JSONObject.NULL)
            .put("reply", outcome.reply?.take(MAX_REPLY) ?: JSONObject.NULL)
    }

    private class Outcome(val summary: String, val error: String? = null, val reply: String? = null)

    /** Without an [agentId], the message is for the agent on the call. */
    private suspend fun message(on: Target, id: String, agentId: String?, text: String?): Outcome {
        if (text == null) return Outcome("That message was empty.", "unsupported")
        val agent = try {
            when (agentId) {
                null, on.agent.id -> on.agent
                else -> agents(on.space).firstOrNull { it.id == agentId }
            }
        } catch (_: DittoException) {
            return Outcome("The watch couldn't look up that agent, so nothing was sent.", "send_failed")
        } ?: return Outcome("I couldn't find that agent.", "unknown_agent")
        val name = agent.name ?: "Main Agent"
        var reply = ""
        try {
            // The action's own id keeps a repeated request from posting twice.
            val finished = withTimeoutOrNull(replyCapMs) {
                ask(Target(on.space, agent), text, "wear-live-$id").collect { reply = it.text }
                true
            }
            if (finished == null) {
                return Outcome("$name got your message and is still working on it.", reply = reply.ifEmpty { null })
            }
        } catch (e: DittoException) {
            return when (e.problem) {
                Problem.OFFLINE -> Outcome("The message to $name didn't send.", "send_failed")
                Problem.INTERRUPTED -> Outcome("$name got your message. Its answer is in its chat.")
                Problem.CREDITS -> Outcome("$name can't answer because the account is out of credits.", "not_allowed")
                else -> Outcome("$name couldn't answer that message.", "send_failed")
            }
        }
        return Outcome("$name answered.", reply = reply.ifEmpty { null })
    }

    private fun JSONObject.text(key: String): String? = (opt(key) as? String)?.trim()?.ifEmpty { null }

    private companion object {
        const val MAX_REPLY = 4_000
    }
}
