package ai.omniaura.ditto.wear

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.ScalingLazyListScope
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.material3.Button
import androidx.wear.compose.material3.CircularProgressIndicator
import androidx.wear.compose.material3.Icon
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.Text

/** One message to an agent and its answer. */
@Composable
fun TalkScreen(
    state: AskState,
    reading: ReadingState,
    onTalk: () -> Unit,
    onLive: () -> Unit,
    onRetry: () -> Unit,
    onRead: (String) -> Unit,
    onStopReading: () -> Unit,
    onReport: (Reportable) -> Unit,
) = when (state) {
    is AskState.Answering ->
        if (state.answer.isEmpty()) Thinking(state) else Conversation(state.to, state.question, state.answer)
    is AskState.Answered -> Conversation(
        to = state.to,
        question = state.question,
        answer = state.answer.ifEmpty { stringResource(R.string.empty_answer) },
        speaking = reading == ReadingState.READING,
    ) {
        if (reading == ReadingState.FAILED) item { Body(stringResource(R.string.error_read_aloud)) }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                val quiet = MaterialTheme.colorScheme.surfaceContainer
                if (state.pairId != null && state.answer.isNotEmpty()) {
                    val busy = reading == ReadingState.READING || reading == ReadingState.LOADING
                    RoundAction(
                        icon = if (busy) R.drawable.ic_stop else R.drawable.ic_read_aloud,
                        label = null,
                        description = stringResource(if (busy) R.string.stop_reading else R.string.read_aloud),
                        size = 48.dp, container = quiet, content = Color.White,
                        onClick = { if (busy) onStopReading() else onRead(state.pairId) },
                    )
                }
                Actions(state.to, onTalk, onLive)
            }
        }
        if (state.pairId != null) item {
            SmallButton(R.string.report) { onReport(Reportable.Answer(state.to, state.pairId)) }
        }
    }
    is AskState.Failed -> Conversation(
        to = state.to,
        question = state.question,
        answer = listOf(state.partial, stringResource(state.problem.message()))
            .filter { it.isNotEmpty() }.joinToString("\n\n"),
    ) {
        // Asking again would cost another answer when this one may already be
        // finished on the phone.
        if (state.problem == Problem.OFFLINE || state.problem == Problem.GENERIC) item {
            SmallButton(R.string.try_again, onRetry)
        }
        item { Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { Actions(state.to, onTalk, onLive) } }
    }
    AskState.NoSpeechInput -> Centered { Body(stringResource(R.string.error_no_speech)) }
    AskState.Ready, is AskState.SignedOut -> Unit
}

@Composable
private fun Actions(to: Target, onTalk: () -> Unit, onLive: () -> Unit) {
    val name = to.agent.displayName()
    RoundAction(
        R.drawable.ic_mic, null, stringResource(R.string.talk_to, name), 48.dp,
        container = MaterialTheme.colorScheme.primary, content = OnPixel, onClick = onTalk,
    )
    if (to.space.canCall) RoundAction(
        R.drawable.ic_live, null, stringResource(R.string.call_agent, name), 48.dp,
        container = to.agent.look.color.head, content = OnPixel, onClick = onLive,
    )
}

@Composable
private fun Thinking(state: AskState.Answering) = Centered {
    Pixel(state.to.agent.look, Modifier.size(76.dp), PixelMood.THINKING, alive = true)
    Spacer(Modifier.height(6.dp))
    Body(state.question, maxLines = 3)
    Text(
        stringResource(R.string.thinking),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.bodySmall,
    )
}

@Composable
private fun Conversation(
    to: Target,
    question: String,
    answer: String,
    speaking: Boolean = false,
    actions: ScalingLazyListScope.() -> Unit = {},
) {
    // Starts at the question and stays there while the answer grows, so the
    // text doesn't move while it is being read.
    val list = rememberScalingLazyListState(initialCenterItemIndex = 0)
    ScreenScaffold(scrollState = list) { padding ->
        ScalingLazyColumn(
            modifier = Modifier.fillMaxSize(),
            state = list,
            contentPadding = padding,
            autoCentering = null,
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            item {
                Pixel(to.agent.look, Modifier.size(36.dp), if (speaking) PixelMood.TALKING else PixelMood.CALM, mouth = { 0.5f })
            }
            item {
                Text(
                    question,
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodySmall,
                    textAlign = TextAlign.Center,
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            // One item per paragraph: a single tall item would be scaled down
            // as a whole at the screen edge.
            val paragraphs = answer.split("\n").filter { it.isNotBlank() }
            items(paragraphs.size) { index ->
                Text(
                    paragraphs[index],
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp),
                    style = MaterialTheme.typography.bodyLarge,
                )
            }
            actions()
        }
    }
}

@Composable
fun SignInScreen(state: AskState.SignedOut, onSignIn: () -> Unit) = Centered {
    Pixel(Agent.Main.look, Modifier.size(52.dp), alive = true)
    Spacer(Modifier.height(4.dp))
    Body(stringResource(if (state.failed) R.string.error_sign_in else R.string.sign_in_intro))
    Spacer(Modifier.height(10.dp))
    if (state.busy) {
        CircularProgressIndicator(Modifier.size(32.dp))
    } else {
        Button(onClick = onSignIn, modifier = Modifier.fillMaxWidth()) {
            Text(
                stringResource(R.string.sign_in_google),
                modifier = Modifier.fillMaxWidth(),
                textAlign = TextAlign.Center,
            )
        }
    }
}
