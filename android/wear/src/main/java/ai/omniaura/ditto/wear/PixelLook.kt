package ai.omniaura.ditto.wear

import androidx.compose.ui.graphics.Color
import org.json.JSONObject

// Which Pixel an agent gets. Mirrors pixelLookFor in
// src/components/shell/PixelAvatar.tsx, so an agent looks the same everywhere.

enum class PixelColor(val head: Color, val rim: Color, val core: Color) {
    TIDE(Color(0xFF44D7DF), Color(0xFF8CF7FA), Color(0xFF0B2236)),
    SIGNAL(Color(0xFF41D484), Color(0xFF86F7B8), Color(0xFF0A2E1D)),
    AMBER(Color(0xFFEEBA43), Color(0xFFFDE08D), Color(0xFF352408)),
    CORAL(Color(0xFFEB7B62), Color(0xFFFCB4A2), Color(0xFF381813)),
    VIOLET(Color(0xFF9B7DF2), Color(0xFFD0BFFF), Color(0xFF21163E)),
    SKY(Color(0xFF5AA8F5), Color(0xFFA3D4FF), Color(0xFF0E2240)),
    ROSE(Color(0xFFEC78AE), Color(0xFFFDB9D8), Color(0xFF381427)),
    SILVER(Color(0xFFA4B4C7), Color(0xFFE5EEF8), Color(0xFF1C232F)),
}

enum class PixelShape(val path: String) {
    ROUND("M 50 9 A 41 41 0 1 1 50 91 A 41 41 0 1 1 50 9 Z"),
    SQUIRCLE("M 50 10 C 78 10 90 19 90 50 C 90 81 78 90 50 90 C 22 90 10 81 10 50 C 10 19 22 10 50 10 Z"),
    TALL("M 50 4 C 72 4 83 22 83 51 C 83 78 71 95 50 95 C 29 95 17 78 17 51 C 17 22 28 4 50 4 Z"),
    WIDE("M 50 17 C 78 17 94 29 94 52 C 94 75 78 87 50 87 C 22 87 6 75 6 52 C 6 29 22 17 50 17 Z"),
    DROP("M 50 3 C 56 15 88 31 88 57 C 88 80 72 93 50 93 C 28 93 12 80 12 57 C 12 31 44 15 50 3 Z"),
    EARS("M 24 23 L 16 5 L 38 15 C 44 13 56 13 62 15 L 84 5 L 76 23 C 86 32 90 43 90 55 C 90 79 74 92 50 92 C 26 92 10 79 10 55 C 10 43 14 32 24 23 Z"),
    BEAN("M 57 9 C 80 9 91 26 89 52 C 87 79 72 93 46 92 C 22 91 9 77 11 56 C 13 38 22 31 27 22 C 32 13 41 9 57 9 Z"),
}

enum class PixelProp { NONE, HEADSET, READERS, BERET, CANSMAX, BOWTIE, SCHOLAR, TIE, HOODIE, TOQUE, HARDHAT }

data class PixelLook(val color: PixelColor, val shape: PixelShape, val prop: PixelProp = PixelProp.NONE)

private class Role(words: String, val prop: PixelProp, val color: PixelColor, val shape: PixelShape) {
    val pattern = Regex("\\b($words)\\b", RegexOption.IGNORE_CASE)
}

private val ROLES = listOf(
    Role("code|coder|dev|developer|engineer|engineering|debug|repo|git|cli|terminal|swe", PixelProp.HOODIE, PixelColor.SIGNAL, PixelShape.TALL),
    Role("write|writer|writing|editor|blog|draft|copy|docs?|notes?|journal|author", PixelProp.READERS, PixelColor.AMBER, PixelShape.SQUIRCLE),
    Role("inbox|mail|email|support|triage|comms?|helpdesk|concierge|dispatch", PixelProp.HEADSET, PixelColor.VIOLET, PixelShape.WIDE),
    Role("legal|law|lawyer|counsel|contract|tax|finance|accounting|cfo|compliance", PixelProp.TIE, PixelColor.SILVER, PixelShape.ROUND),
    Role("music|audio|dj|song|playlist|spotify|sound|podcast|beat", PixelProp.CANSMAX, PixelColor.CORAL, PixelShape.EARS),
    Role("study|learn|research|tutor|school|science|scholar|academic|teacher|read", PixelProp.SCHOLAR, PixelColor.SKY, PixelShape.DROP),
    Role("design|designer|art|brand|ui|ux|figma|creative|studio|visual|illustrator", PixelProp.BERET, PixelColor.ROSE, PixelShape.BEAN),
    Role("cook|cooking|chef|recipe|food|kitchen|meal|bake|nutrition", PixelProp.TOQUE, PixelColor.CORAL, PixelShape.ROUND),
    Role("build|builder|ops|devops|infra|infrastructure|architect|site|deploy", PixelProp.HARDHAT, PixelColor.AMBER, PixelShape.SQUIRCLE),
    Role("exec|executive|formal|brief|chief|assistant|schedule|calendar", PixelProp.BOWTIE, PixelColor.SKY, PixelShape.ROUND),
)

private val HASH_COLORS = listOf(
    PixelColor.SIGNAL, PixelColor.AMBER, PixelColor.CORAL, PixelColor.VIOLET,
    PixelColor.SKY, PixelColor.ROSE, PixelColor.SILVER, PixelColor.TIDE,
)

// No costumes that name a job: those are only for agents with that job.
private val HASH_PROPS = List(5) { PixelProp.NONE } + listOf(
    PixelProp.READERS, PixelProp.HEADSET, PixelProp.HOODIE, PixelProp.CANSMAX, PixelProp.BERET,
    PixelProp.READERS, PixelProp.BOWTIE, PixelProp.TIE, PixelProp.CANSMAX, PixelProp.HOODIE,
)

// Looks saved before Pixel replaced the paper avatars.
private val PAPER_COLORS =
    listOf(PixelColor.TIDE, PixelColor.SIGNAL, PixelColor.CORAL, PixelColor.AMBER, PixelColor.SILVER)

private fun paperProp(avatar: JSONObject): PixelProp? {
    val headwear = avatar.optInt("headwear")
    return when {
        avatar.optInt("extra") == 1 -> PixelProp.CANSMAX
        headwear == 2 || headwear == 3 -> PixelProp.HOODIE
        headwear == 4 -> PixelProp.BOWTIE
        headwear == 6 -> PixelProp.SCHOLAR
        avatar.optInt("eyewear") in 1..2 -> PixelProp.READERS
        else -> null
    }
}

private inline fun <reified T : Enum<T>> named(value: String): T? =
    enumValues<T>().firstOrNull { it.name.equals(value, ignoreCase = true) }

// JSON may write a whole number as 4.0.
private fun JSONObject.index(key: String): Int? =
    (opt(key) as? Number)?.toDouble()?.takeIf { it >= 0 && it % 1 == 0.0 }?.toInt()

private fun fnv1a(text: String): Long {
    var hash = 0x811C9DC5.toInt()
    for (char in text) hash = (hash xor char.code) * 16777619
    return hash.toLong() and 0xFFFFFFFFL
}

fun pixelLookFor(id: String, main: Boolean, name: String, description: String, avatar: JSONObject?): PixelLook {
    val color = avatar?.let { named<PixelColor>(it.optString("color")) }
    val shape = avatar?.let { named<PixelShape>(it.optString("shape")) }
    if (main) return PixelLook(color ?: PixelColor.TIDE, shape ?: PixelShape.ROUND)
    val hash = fnv1a(id.ifEmpty { "agent" })
    val role = ROLES.firstOrNull { it.pattern.containsMatchIn("$name $description") }
    // Only a one-word name such as "Code" sets the body; longer ones just add a prop.
    val named = role?.takeIf { name.isNotEmpty() && name.none(Char::isWhitespace) }
    return PixelLook(
        color = color ?: avatar?.index("tint")?.let { PAPER_COLORS[it % PAPER_COLORS.size] }
            ?: named?.color ?: HASH_COLORS[((hash shr 3) % HASH_COLORS.size).toInt()],
        shape = shape ?: avatar?.index("body")?.let { PixelShape.entries[it % PixelShape.entries.size] }
            ?: named?.shape ?: PixelShape.entries[(hash % PixelShape.entries.size).toInt()],
        prop = avatar?.let { named<PixelProp>(it.optString("outfit")) } ?: avatar?.let(::paperProp)
            ?: role?.prop ?: HASH_PROPS[((hash shr 7) % HASH_PROPS.size).toInt()],
    )
}
