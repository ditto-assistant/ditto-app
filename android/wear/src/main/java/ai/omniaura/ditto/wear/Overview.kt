package ai.omniaura.ditto.wear

import org.json.JSONArray
import org.json.JSONObject

/** Something Ditto can't go on with until the person answers it. */
data class Waiting(val title: String, val detail: String?)

/** What the overview tile sums up. */
data class Overview(val needsYou: List<Waiting> = emptyList(), val chatsWithReplies: Int = 0)

/**
 * [inbox] is `GET /api/v5/notifications?includePending=true` and [approvals] is
 * `GET /api/v5/tool-approvals`. An inbox row about an approval stays after the
 * approval is settled, so those count only from the approvals list, as in
 * useNotificationInbox.ts.
 */
fun parseOverview(inbox: String, approvals: String): Overview {
    val rows = JSONObject(inbox).getJSONArray("items").objects()
    val decisions = rows
        .filter { it.optBoolean("actionable") && it.optString("resourceType") != "tool_approval" }
        .map { Waiting(it.text("title") ?: UNNAMED, it.text("body")) }
    val held = JSONObject(approvals).getJSONArray("approvals").objects()
        // Others in this list were approved and wait on a second row of their own.
        .filter { it.optString("status") == "pending" }
        .map { Waiting(it.text("toolTitle") ?: it.text("toolName") ?: UNNAMED, it.text("summary")) }
    val replies = rows
        .filter { it.optString("type") == "turn_completed" && !it.optBoolean("read") }
        .distinctBy { it.text("agentId") ?: it.getString("id") }
    return Overview(held + decisions, replies.size)
}

private const val UNNAMED = "Ditto needs you"

private fun JSONArray.objects() = (0 until length()).map(::getJSONObject)
