package ai.omniaura.ditto.wear

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.material3.CircularProgressIndicator
import androidx.wear.compose.material3.ListHeader
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.Text

/** The decisions counted on the overview tile. Answering them stays on the phone. */
@Composable
fun WaitingScreen(load: suspend () -> Overview) {
    var waiting by remember { mutableStateOf<List<Waiting>?>(null) }
    var problem by remember { mutableStateOf<Problem?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(attempt) {
        problem = null
        try {
            waiting = load().needsYou
        } catch (e: DittoException) {
            problem = e.problem
        }
    }
    val rows = waiting
    val failed = problem
    when {
        failed != null -> Centered {
            Body(stringResource(failed.message()))
            SmallButton(R.string.try_again) { attempt++ }
        }
        rows == null -> Centered { CircularProgressIndicator() }
        rows.isEmpty() -> Centered { Body(stringResource(R.string.all_caught_up)) }
        else -> WaitingList(rows)
    }
}

@Composable
private fun WaitingList(rows: List<Waiting>) {
    val list = rememberScalingLazyListState(initialCenterItemIndex = 0)
    ScreenScaffold(scrollState = list) { padding ->
        ScalingLazyColumn(Modifier.fillMaxSize(), list, contentPadding = padding, autoCentering = null) {
            item { ListHeader { Text(stringResource(R.string.needs_you)) } }
            items(rows.size) { index ->
                val row = rows[index]
                Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp)) {
                    Text(row.title, style = MaterialTheme.typography.titleSmall)
                    row.detail?.let {
                        Text(
                            it,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            style = MaterialTheme.typography.bodySmall,
                            maxLines = 3,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
            item { Body(stringResource(R.string.answer_on_phone)) }
        }
    }
}
