package ai.omniaura.ditto.wear

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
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
import androidx.wear.compose.material3.AppScaffold
import androidx.wear.compose.material3.Button
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.CircularProgressIndicator
import androidx.wear.compose.material3.ColorScheme
import androidx.wear.compose.material3.CompactButton
import androidx.wear.compose.material3.Icon
import androidx.wear.compose.material3.IconButton
import androidx.wear.compose.material3.IconButtonDefaults
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.Text

// Carbon dark from public/assets/brand-kit/themes-hex.json, on true black as
// Wear OS requires.
private val Colors = ColorScheme(
    primary = Color(0xFFCFD1D6),
    onPrimary = Color(0xFF0C0D10),
    onSurface = Color(0xFFF1F2F4),
    onSurfaceVariant = Color(0xFFB5B7BD),
    surfaceContainer = Color(0xFF1E1F23),
    background = Color.Black,
    onBackground = Color(0xFFF1F2F4),
)

@Composable
fun AskScreen(
    state: AskState,
    speaking: Boolean,
    onSignIn: () -> Unit,
    onSignOut: () -> Unit,
    onTalk: () -> Unit,
    onRetry: () -> Unit,
    onSpeak: (String) -> Unit,
    onStopSpeaking: () -> Unit,
) {
    MaterialTheme(colorScheme = Colors) {
        AppScaffold {
            when (state) {
                is AskState.SignedOut -> SignIn(state, onSignIn)
                AskState.Ready -> Ready(onTalk, onSignOut)
                is AskState.Answering ->
                    if (state.answer.isEmpty()) Thinking(state.question)
                    else Conversation(state.question, state.answer)
                is AskState.Answered -> Conversation(
                    question = state.question,
                    answer = state.answer.ifEmpty { stringResource(R.string.empty_answer) },
                ) {
                    item { TalkAgain(onTalk) }
                    if (state.answer.isNotEmpty()) item {
                        SmallButton(
                            if (speaking) R.string.stop_reading else R.string.read_aloud,
                        ) { if (speaking) onStopSpeaking() else onSpeak(state.answer) }
                    }
                }
                is AskState.Failed -> Conversation(
                    question = state.question,
                    answer = listOf(state.partial, stringResource(state.problem.message()))
                        .filter { it.isNotEmpty() }.joinToString("\n\n"),
                ) {
                    // Asking again would cost another answer when this one may
                    // already be finished on the phone.
                    if (state.problem == Problem.OFFLINE || state.problem == Problem.GENERIC) item {
                        SmallButton(R.string.try_again, onRetry)
                    }
                    item { TalkAgain(onTalk) }
                }
                AskState.NoSpeechInput -> Centered { Body(stringResource(R.string.error_no_speech)) }
            }
        }
    }
}

@StringRes
private fun Problem.message() = when (this) {
    Problem.OFFLINE -> R.string.error_offline
    Problem.SESSION -> R.string.error_session
    Problem.CREDITS -> R.string.error_credits
    Problem.INTERRUPTED -> R.string.error_interrupted
    Problem.GENERIC -> R.string.error_generic
}

@Composable
private fun SignIn(state: AskState.SignedOut, onSignIn: () -> Unit) = Centered {
    DittoSymbol()
    Spacer(Modifier.height(10.dp))
    Body(stringResource(if (state.failed) R.string.error_sign_in else R.string.sign_in_intro))
    Spacer(Modifier.height(12.dp))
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

@Composable
private fun Ready(onTalk: () -> Unit, onSignOut: () -> Unit) = Centered {
    // Balances the sign-out button below, so the talk button sits dead center.
    Spacer(Modifier.height(52.dp))
    IconButton(
        onClick = onTalk,
        modifier = Modifier.size(84.dp),
        colors = IconButtonDefaults.filledIconButtonColors(),
    ) {
        Icon(painterResource(R.drawable.ic_mic), stringResource(R.string.tap_to_talk), Modifier.size(40.dp))
    }
    Spacer(Modifier.height(4.dp))
    SmallButton(R.string.sign_out, onSignOut)
}

@Composable
private fun Thinking(question: String) = Centered {
    CircularProgressIndicator(Modifier.size(36.dp))
    Spacer(Modifier.height(10.dp))
    Body(question, maxLines = 3)
    Text(
        stringResource(R.string.thinking),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.bodySmall,
    )
}

@Composable
private fun Conversation(
    question: String?,
    answer: String,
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
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (question != null) item {
                Text(
                    question,
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp),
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
                    // Clears the curve of the screen for the first lines.
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp),
                    style = MaterialTheme.typography.bodyLarge,
                )
            }
            actions()
        }
    }
}

@Composable
private fun TalkAgain(onTalk: () -> Unit) {
    Button(
        onClick = onTalk,
        modifier = Modifier.fillMaxWidth(),
        icon = { Icon(painterResource(R.drawable.ic_mic), null) },
        label = { Text(stringResource(R.string.ask_again)) },
    )
}

@Composable
private fun SmallButton(@StringRes label: Int, onClick: () -> Unit) {
    CompactButton(onClick = onClick, colors = ButtonDefaults.childButtonColors()) {
        Text(stringResource(label))
    }
}

@Composable
private fun DittoSymbol() {
    Icon(painterResource(R.drawable.ditto_symbol), stringResource(R.string.app_name), Modifier.size(28.dp))
}

@Composable
private fun Body(text: String, maxLines: Int = Int.MAX_VALUE) {
    Text(
        text,
        textAlign = TextAlign.Center,
        style = MaterialTheme.typography.bodyMedium,
        maxLines = maxLines,
        overflow = TextOverflow.Ellipsis,
    )
}

@Composable
private fun Centered(content: @Composable ColumnScope.() -> Unit) {
    ScreenScaffold {
        Box(Modifier.fillMaxSize().padding(horizontal = 24.dp), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, content = content)
        }
    }
}
