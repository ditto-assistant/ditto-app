package ai.omniaura.ditto.wear

import org.json.JSONObject

/** A Space. [kgId] is null for the Personal Space, which the API addresses by leaving `kg` out. */
data class Space(val kgId: String?, val name: String?, val organization: String? = null, val canCall: Boolean = true) {
    companion object {
        val Personal = Space(kgId = null, name = null)
    }
}

/** An agent. [threadId] is its main thread, which is what messages and calls address. */
data class Agent(val id: String, val threadId: String, val name: String?, val look: PixelLook) {
    companion object {
        /** Every Space answers to `main`, so talking works before the list has loaded. */
        val Main = Agent("main", "main", name = null, look = PixelLook(PixelColor.TIDE, PixelShape.ROUND))
    }
}

/** Who the next message or call goes to. */
data class Target(val space: Space = Space.Personal, val agent: Agent = Agent.Main)

fun parseSpaces(json: String): List<Space> {
    val rows = JSONObject(json).getJSONArray("knowledgeGraphs")
    val spaces = (0 until rows.length()).map(rows::getJSONObject).mapNotNull { row ->
        val canWrite = row.optBoolean("canWrite")
        when {
            row.optBoolean("isMain") -> Space.Personal
            // A read-only Space has nobody to talk to.
            !row.optBoolean("canChat", canWrite) -> null
            else -> Space(
                kgId = row.getString("kgID"),
                name = row.text("name") ?: row.getString("alias"),
                organization = row.text("companyName"),
                canCall = canWrite,
            )
        }
    }
    return listOf(Space.Personal) + spaces.filter { it != Space.Personal }
}

fun parseAgents(json: String): List<Agent> {
    val rows = JSONObject(json).getJSONArray("agents")
    val agents = (0 until rows.length()).map(rows::getJSONObject).map { row ->
        val id = row.getString("id")
        val main = id == "main"
        val metadata = row.optJSONObject("metadata")
        val name = row.text("name")
        Agent(
            id = id,
            threadId = if (main) "main" else row.text("mainThreadId") ?: id,
            name = if (main) null else name,
            look = pixelLookFor(id, main, name.orEmpty(), metadata?.text("description").orEmpty(), metadata?.optJSONObject("avatar")),
        )
    }
    val main = agents.firstOrNull { it.id == "main" } ?: Agent.Main
    return listOf(main) + agents.filter { it.id != "main" }
}

private fun JSONObject.text(key: String): String? =
    (opt(key) as? String)?.trim()?.takeIf { it.isNotEmpty() }
