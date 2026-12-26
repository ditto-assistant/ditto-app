package ai.omniaura.ditto.wear

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.ColorScheme
import androidx.wear.compose.material3.CompactButton
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.Text

// Carbon dark from public/assets/brand-kit/themes-hex.json, on true black as
// Wear OS requires. Agents bring the color.
val DittoColors = ColorScheme(
    primary = Color(0xFFCFD1D6),
    onPrimary = Color(0xFF0C0D10),
    onSurface = Color(0xFFF1F2F4),
    onSurfaceVariant = Color(0xFFB5B7BD),
    surfaceContainer = Color(0xFF1E1F23),
    background = Color.Black,
    onBackground = Color(0xFFF1F2F4),
)

val OnPixel = Color(0xFF0C0D10)
val HangUpRed = Color(0xFFE5484D)

@Composable
fun Agent.displayName(): String = when {
    id == Agent.Main.id -> stringResource(R.string.main_agent)
    else -> name ?: stringResource(R.string.untitled_agent)
}

@Composable
fun Space.displayName(): String = name ?: stringResource(R.string.personal_space)

@StringRes
fun Problem.message() = when (this) {
    Problem.OFFLINE -> R.string.error_offline
    Problem.SESSION -> R.string.error_session
    Problem.CREDITS -> R.string.error_credits
    Problem.INTERRUPTED -> R.string.error_interrupted
    Problem.GENERIC -> R.string.error_generic
}

@Composable
fun SmallButton(@StringRes label: Int, onClick: () -> Unit) {
    CompactButton(onClick = onClick, colors = ButtonDefaults.childButtonColors()) {
        Text(stringResource(label))
    }
}

@Composable
fun Body(text: String, maxLines: Int = Int.MAX_VALUE) {
    Text(
        text,
        textAlign = TextAlign.Center,
        style = MaterialTheme.typography.bodyMedium,
        maxLines = maxLines,
        overflow = TextOverflow.Ellipsis,
    )
}

@Composable
fun Centered(content: @Composable ColumnScope.() -> Unit) {
    // Scrolls only when large text doesn't fit.
    val scroll = rememberScrollState()
    ScreenScaffold(scrollState = scroll) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            Column(
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(scroll)
                    .heightIn(min = maxHeight)
                    .padding(horizontal = 24.dp, vertical = 26.dp),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
                content = content,
            )
        }
    }
}
