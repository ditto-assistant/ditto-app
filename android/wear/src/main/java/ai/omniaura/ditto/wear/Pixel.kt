package ai.omniaura.ditto.wear

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.PathParser
import kotlinx.coroutines.delay

enum class PixelMood { CALM, THINKING, TALKING }

private val Ink = Color(0xFF191827)
private val Gold = Color(0xFFF5C451)
private val PaleGold = Color(0xFFFFF3C4)

/**
 * An agent's Pixel, drawn from the same shapes as PixelAvatar.tsx.
 * [mouth] opens it from 0 to 1 while it talks.
 */
@Composable
fun Pixel(
    look: PixelLook,
    modifier: Modifier = Modifier,
    mood: PixelMood = PixelMood.CALM,
    alive: Boolean = false,
    mouth: () -> Float = { 0f },
) {
    val eyes = remember { Animatable(1f) }
    if (alive) LaunchedEffect(look) {
        while (true) {
            delay(4_200)
            eyes.animateTo(0.14f, tween(110))
            eyes.animateTo(1f, tween(110))
        }
    }
    val bob = if (mood == PixelMood.THINKING) {
        rememberInfiniteTransition(label = "work").animateFloat(
            initialValue = -1f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(tween(775, easing = LinearEasing), RepeatMode.Reverse),
            label = "bob",
        )
    } else {
        null
    }
    Canvas(modifier) { drawPixel(look, mood, eyes.value, mouth(), bob?.value ?: 0f) }
}

fun DrawScope.drawPixel(
    look: PixelLook,
    mood: PixelMood = PixelMood.CALM,
    eyesOpen: Float = 1f,
    mouth: Float = 0f,
    sway: Float = 0f,
) {
    val head = HEADS.getOrPut(look.shape) { parse(look.shape.path) }
    val (back, front) = PROPS.getOrPut(look) { propLayers(look).partition { it.behind } }
    // The web app's detailed viewBox: "-14 -20 128 136".
    val unit = size.minDimension / 136f
    withTransform({
        translate((size.width - 100 * unit) / 2, 20 * unit)
        scale(unit, unit, Offset.Zero)
    }) {
        translate(top = -1.75f * (sway + 1)) {
            rotate(2.2f * sway, Offset(50f, 62f)) {
                back.forEach { draw(it) }
                drawPath(head, look.color.head)
                face(mood, eyesOpen, mouth, glasses = look.prop == PixelProp.READERS)
                front.forEach { draw(it) }
            }
        }
    }
}

private fun DrawScope.face(mood: PixelMood, eyesOpen: Float, mouth: Float, glasses: Boolean) {
    withTransform({
        // Looks slightly to the side. Glasses hold the eyes inside the lenses.
        if (glasses) {
            translate(1f, 1f)
            rotate(-3f, Offset(50f, 50f))
        } else {
            translate(if (mood == PixelMood.CALM) 11f else 0f, if (mood == PixelMood.CALM) -6f else 0f)
            rotate(if (mood == PixelMood.CALM) -10f else 0f, Offset(50f, 50f))
            scale(0.9f, 1f, Offset(50f, 50f))
        }
    }) {
        scale(1f, eyesOpen, Offset(50f, 50.5f)) {
            for (x in listOf(38f, 62f)) drawLine(Ink, Offset(x, 46f), Offset(x, 55f), 9f, StrokeCap.Round)
        }
        when (mood) {
            PixelMood.THINKING -> drawLine(Ink, Offset(47f, 66f), Offset(54f, 64f), 4f, StrokeCap.Round)
            PixelMood.TALKING -> {
                val open = 3f + 13f * mouth
                drawOval(
                    Ink,
                    Offset(42f, 69f - open / 2),
                    androidx.compose.ui.geometry.Size(16f, open),
                )
            }
            PixelMood.CALM -> drawPath(SMILE, Ink, style = Stroke(4f, cap = StrokeCap.Round))
        }
    }
}

// Parsing takes far longer than drawing, and the same few Pixels keep coming back.
private val HEADS = mutableMapOf<PixelShape, Path>()
private val PROPS = mutableMapOf<PixelLook, Pair<List<Layer>, List<Layer>>>()
private val SMILE = parse("M44 65q6 6 12 -1")

private class Layer(
    path: String,
    val fill: Color? = null,
    val line: Color? = null,
    val width: Float = 0f,
    val behind: Boolean = false,
) {
    val path = parse(path)
}

private fun DrawScope.draw(layer: Layer) {
    layer.fill?.let { drawPath(layer.path, it) }
    layer.line?.let {
        drawPath(layer.path, it, style = Stroke(layer.width, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}

private fun parse(data: String): Path = PathParser().parsePathString(data).toPath()

private fun circle(x: Float, y: Float, r: Float) =
    "M ${x - r} $y a $r $r 0 1 1 ${2 * r} 0 a $r $r 0 1 1 ${-2 * r} 0 Z"

private fun pill(x: Float, y: Float, w: Float, h: Float): String {
    val r = w / 2
    return "M $x ${y + r} a $r $r 0 0 1 $w 0 v ${h - w} a $r $r 0 0 1 ${-w} 0 Z"
}

private fun propLayers(look: PixelLook): List<Layer> = when (look.prop) {
    PixelProp.NONE -> emptyList()
    PixelProp.HEADSET -> listOf(
        Layer("M 11 50 C 11 10 89 10 89 50", line = Gold, width = 4.2f),
        Layer(pill(4f, 42f, 11f, 22f), fill = Gold),
        Layer(pill(85f, 42f, 11f, 22f), fill = Gold),
        Layer("M 10 61 Q 18 76 34 75", line = Gold, width = 3f),
        Layer(circle(35f, 75f, 3.4f), fill = PaleGold),
    )
    PixelProp.READERS -> listOf(
        Layer(circle(36f, 52f, 11.5f), line = Gold, width = 2.8f),
        Layer(circle(64f, 52f, 11.5f), line = Gold, width = 2.8f),
        Layer("M 47.5 52 Q 50 49.5 52.5 52", line = Gold, width = 2.6f),
    )
    PixelProp.BERET -> listOf(
        Layer(
            "M 17 20 C 16 4 46 -4 76 4 C 89 8 92 17 82 21 C 62 18 35 18 17 20 Z",
            Color(0xFF6D4EC9), Color(0xFFC4ABFF), 2f,
        ),
        Layer("M 49 2 L 52 -5", line = Color(0xFFC4ABFF), width = 3f),
    )
    PixelProp.CANSMAX -> listOf(
        Layer("M 10 50 C 10 6 90 6 90 50", line = Color(0xFFF1F5F9), width = 5f),
        Layer(pill(2f, 38f, 13f, 27f), Color(0xFFF8FAFC), Color(0xFFCBD5E1), 1.5f),
        Layer(pill(85f, 38f, 13f, 27f), Color(0xFFF8FAFC), Color(0xFFCBD5E1), 1.5f),
    )
    PixelProp.BOWTIE -> listOf(
        Layer(
            "M 35 89 L 48 95 L 35 101 Z M 65 89 L 52 95 L 65 101 Z",
            Color(0xFFF489B8), Color(0xFFFFE4F1), 1.5f,
        ),
        Layer(circle(50f, 95f, 4f), fill = Color(0xFFFFE4F1)),
    )
    PixelProp.SCHOLAR -> {
        val tassel = Color(0xFFFAD270)
        listOf(
            Layer("M 50 -8 L 87 7 L 50 20 L 13 7 Z", Color(0xFF283552), tassel, 2.2f),
            Layer("M 79 11 L 79 25", line = tassel, width = 2.4f),
            Layer(circle(79f, 26f, 3f), fill = tassel),
            Layer(circle(36f, 52f, 11f), line = tassel, width = 2.6f),
            Layer(circle(64f, 52f, 11f), line = tassel, width = 2.6f),
            Layer("M 47 52 L 53 52", line = tassel, width = 2.4f),
        )
    }
    PixelProp.TIE -> listOf(
        Layer("M 35 88 L 46 95 L 50 90 L 54 95 L 65 88", line = Color.White, width = 3f),
        Layer("M 46 93 L 54 93 L 57 108 L 50 113 L 43 108 Z", Color(0xFF6D5CE7), Color(0xFFE2E8F0), 1.6f),
    )
    PixelProp.HOODIE -> listOf(
        Layer(
            "M 10 64 C 6 36 16 1 50 1 C 84 1 94 36 90 64 C 87 82 76 96 50 97 C 24 96 13 82 10 64 Z",
            look.color.core.copy(alpha = 0.72f), look.color.rim.copy(alpha = 0.7f), 2.2f, behind = true,
        ),
        Layer("M 37 91 L 34 108 M 63 91 L 66 108", line = look.color.rim, width = 2.8f),
        Layer(circle(34f, 109f, 2.2f), fill = Color.White),
        Layer(circle(66f, 109f, 2.2f), fill = Color.White),
    )
    PixelProp.TOQUE -> listOf(
        Layer(
            "M 27 14 C 19 8 23 -6 36 -5 C 40 -14 60 -14 64 -5 C 77 -6 81 8 73 14 L 71 22 L 29 22 Z",
            Color(0xFFF8FAFC), Color(0xFFCBD5E1), 1.8f,
        ),
        Layer("M 34 89 Q 50 100 66 89 L 50 104 Z", Color(0xFFF26B5B), Color(0xFFFFD6D0), 1.4f),
    )
    PixelProp.HARDHAT -> listOf(
        Layer("M 18 22 C 20 -2 80 -2 82 22 Z", Gold, Color(0xFFFFE89E), 2f),
        Layer("M 11 22 L 89 22", line = Gold, width = 5f),
        Layer("M 45 2 L 45 19 M 55 2 L 55 19", line = Color(0xFFC4841B), width = 2f),
    )
}
