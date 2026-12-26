package ai.omniaura.ditto.wear

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.Text
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest

/** A live call: the agent's Pixel talks, and the edge of the watch glows with whoever is speaking. */
@Composable
fun CallScreen(
    state: CallState,
    level: () -> Float,
    now: () -> Long,
    onMute: () -> Unit,
    onHangUp: () -> Unit,
    onApproval: (Boolean) -> Unit,
) {
    val approval = state.approval
    if (approval != null) Approval(approval, onApproval) else Call(state, level, now, onMute, onHangUp)
}

@Composable
private fun Call(state: CallState, level: () -> Float, now: () -> Long, onMute: () -> Unit, onHangUp: () -> Unit) = ScreenScaffold(timeText = {}) {
    val color = state.to.agent.look.color.head
    val speaking = state.phase == CallPhase.SPEAKING
    // Read only while drawing: sound changes many times a second.
    val loud = remember { Animatable(0f) }
    LaunchedEffect(loud) { snapshotFlow(level).collectLatest { loud.animateTo(it, tween(90)) } }
    Canvas(Modifier.fillMaxSize().clearAndSetSemantics { }) {
        val width = (3 + 9 * loud.value).dp.toPx()
        // White while the person talks, the agent's color while it does.
        val ring = if (speaking) color else Color.White
        drawCircle(
            ring.copy(alpha = if (state.startedAt == null || state.muted && !speaking) 0.15f else 0.3f + 0.7f * loud.value),
            radius = size.minDimension / 2 - width / 2,
            style = Stroke(width),
        )
    }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val side = maxWidth
        val seconds by produceState(0L, state.startedAt) {
            val start = state.startedAt ?: return@produceState
            while (true) {
                value = (now() - start) / 1000
                delay(1_000)
            }
        }
        val status = when {
            state.phase == CallPhase.CONNECTING -> stringResource(R.string.connecting)
            state.phase == CallPhase.RECONNECTING -> stringResource(R.string.reconnecting)
            state.phase == CallPhase.WORKING -> stringResource(R.string.working)
            state.muted -> stringResource(R.string.muted)
            else -> "%d:%02d".format(seconds / 60, seconds % 60)
        }
        Text(
            state.to.agent.displayName(),
            Modifier.align(Alignment.TopCenter).padding(top = side * 0.075f).widthIn(max = side * 0.5f),
            style = MaterialTheme.typography.titleSmall,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Text(
            status,
            Modifier.align(Alignment.TopCenter).padding(top = side * 0.16f),
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.labelSmall,
        )
        Pixel(
            state.to.agent.look,
            Modifier.align(Alignment.TopCenter).padding(top = side * 0.225f).size(side * 0.30f),
            mood = when {
                speaking -> PixelMood.TALKING
                state.phase == CallPhase.LISTENING -> PixelMood.CALM
                else -> PixelMood.THINKING
            },
            alive = true,
            mouth = { loud.value },
        )
        // The end of what was said matters most, so long text loses its start.
        Text(
            tail(state.caption, (CAPTION_CHARS / LocalDensity.current.fontScale).toInt()),
            Modifier.align(Alignment.TopCenter).padding(top = side * 0.52f).fillMaxWidth(0.8f),
            color = if (state.captionIsMine) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
            style = MaterialTheme.typography.bodySmall,
            textAlign = TextAlign.Center,
            maxLines = 2,
        )
        Row(
            Modifier.align(Alignment.TopCenter).padding(top = side * 0.705f),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            val size = side * 0.21f
            RoundAction(
                icon = if (state.muted) R.drawable.ic_mic_off else R.drawable.ic_mic,
                label = null,
                description = stringResource(if (state.muted) R.string.unmute else R.string.mute),
                size = size,
                container = if (state.muted) Color.White else MaterialTheme.colorScheme.surfaceContainer,
                content = if (state.muted) OnPixel else Color.White,
                onClick = onMute,
            )
            RoundAction(
                R.drawable.ic_hang_up, null, stringResource(R.string.end_call), size,
                container = HangUpRed, content = Color.White, onClick = onHangUp,
            )
        }
    }
}

private const val CAPTION_CHARS = 48

/** The last words of [text], from a word boundary. */
fun tail(text: String, chars: Int = CAPTION_CHARS): String {
    val clean = text.trim()
    if (clean.length <= chars) return clean
    val end = clean.takeLast(chars)
    return "…" + end.substringAfter(' ', end)
}

@Composable
private fun Approval(approval: CallApproval, onAnswer: (Boolean) -> Unit) {
    val list = rememberScalingLazyListState(initialCenterItemIndex = 0)
    ScreenScaffold(scrollState = list) { padding ->
        ScalingLazyColumn(
            Modifier.fillMaxSize(),
            list,
            contentPadding = padding,
            autoCentering = null,
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            item {
                Text(
                    stringResource(R.string.approval_title),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.labelSmall,
                )
            }
            item { Text(approval.what, textAlign = TextAlign.Center, style = MaterialTheme.typography.titleMedium) }
            if (approval.detail != null) item {
                Text(approval.detail, Modifier.padding(horizontal = 14.dp), textAlign = TextAlign.Center, style = MaterialTheme.typography.bodySmall)
            }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    RoundAction(
                        R.drawable.ic_close, null, stringResource(R.string.decline), 52.dp,
                        container = MaterialTheme.colorScheme.surfaceContainer, content = Color.White,
                        onClick = { onAnswer(false) },
                    )
                    RoundAction(
                        R.drawable.ic_check, null, stringResource(R.string.approve), 52.dp,
                        container = MaterialTheme.colorScheme.primary, content = OnPixel,
                        onClick = { onAnswer(true) },
                    )
                }
            }
        }
    }
}
