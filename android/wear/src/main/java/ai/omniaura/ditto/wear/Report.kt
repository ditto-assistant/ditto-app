package ai.omniaura.ditto.wear

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.items
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.material3.Button
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.CircularProgressIndicator
import androidx.wear.compose.material3.ListHeader
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.Text

/** Something an agent said that a person can report. */
sealed interface Reportable {
    data class Answer(val to: Target, val pairId: String) : Reportable

    /** A call has no saved reply to point at, so the report quotes the end of it. */
    data class Call(val to: Target, val lastWords: String) : Reportable
}

/** The same reasons as FeedbackFlagDialog.tsx. */
enum class ReportReason(val value: String, @StringRes val label: Int) {
    INAPPROPRIATE("inappropriate", R.string.report_inappropriate),
    HARMFUL("harmful", R.string.report_harmful),
    OFFENSIVE("offensive", R.string.report_offensive),
    OTHER("other", R.string.report_other),
}

@Composable
fun ReportScreen(send: suspend (ReportReason) -> Unit, onDone: () -> Unit) {
    var sending by remember { mutableStateOf<ReportReason?>(null) }
    var sent by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<Problem?>(null) }
    LaunchedEffect(sending) {
        val reason = sending ?: return@LaunchedEffect
        try {
            send(reason)
            sent = true
        } catch (e: DittoException) {
            problem = e.problem
        }
        sending = null
    }
    val failed = problem
    when {
        sent -> Centered {
            Body(stringResource(R.string.report_sent))
            SmallButton(R.string.done, onDone)
        }
        sending != null -> Centered { CircularProgressIndicator() }
        failed != null -> Centered {
            Body(stringResource(if (failed == Problem.GENERIC) R.string.report_failed else failed.message()))
            SmallButton(R.string.try_again) { problem = null }
        }
        else -> {
            val list = rememberScalingLazyListState()
            ScreenScaffold(scrollState = list) { padding ->
                ScalingLazyColumn(Modifier.fillMaxSize(), list, contentPadding = padding) {
                    item { ListHeader { Text(stringResource(R.string.report_title)) } }
                    items(ReportReason.entries) { reason ->
                        Button(
                            onClick = { sending = reason },
                            modifier = Modifier.fillMaxWidth(),
                            colors = ButtonDefaults.filledTonalButtonColors(),
                        ) { Text(stringResource(reason.label)) }
                    }
                    item { Body(stringResource(R.string.report_note)) }
                }
            }
        }
    }
}

/** Shown once after a call, which is the only time it can be reported. */
@Composable
fun CallEndedScreen(onReport: () -> Unit, onDone: () -> Unit) = Centered {
    Body(stringResource(R.string.call_ended))
    SmallButton(R.string.done, onDone)
    SmallButton(R.string.report, onReport)
}
