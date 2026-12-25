package ai.omniaura.ditto.wear

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.RoborazziTaskType
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Renders every screen on small and large round watches into build/screens/. */
@OptIn(ExperimentalRoborazziApi::class)
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = android.app.Application::class, sdk = [34])
class AskScreenshotTest(private val size: Int, private val name: String, private val state: AskState) {
    @get:Rule val compose = createComposeRule()

    @Test fun render() {
        RuntimeEnvironment.setQualifiers("w${size}dp-h${size}dp-small-notlong-round-watch-xhdpi-keyshidden-nonav")
        compose.mainClock.autoAdvance = false
        compose.setContent {
            AskScreen(state, speaking = false, {}, {}, {}, {}, {}, {})
        }
        compose.mainClock.advanceTimeBy(1_500)
        compose.onRoot().captureRoboImage(
            "build/screens/$name-$size.png",
            RoborazziOptions(
                taskType = RoborazziTaskType.Record,
                recordOptions = RoborazziOptions.RecordOptions(applyDeviceCrop = true),
            ),
        )
    }

    companion object {
        private const val QUESTION = "What did I say I'd get Sam for their birthday?"
        private const val ANSWER = "You said you'd get Sam the blue enamel camping mug.\n\n" +
            "You also mentioned wrapping it with the trail map from your trip in June."

        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{1}-{0}")
        fun cases() = listOf(192, 227).flatMap { size ->
            listOf(
                "sign-in" to AskState.SignedOut(),
                "ready" to AskState.Ready,
                "thinking" to AskState.Answering(QUESTION),
                "answer" to AskState.Answered(QUESTION, ANSWER),
                "short-answer" to AskState.Answered("Remember my locker is 214", "Got it, locker 214."),
                "offline" to AskState.Failed(Problem.OFFLINE, QUESTION),
            ).map { (name, state) -> arrayOf(size, name, state) }
        }
    }
}
