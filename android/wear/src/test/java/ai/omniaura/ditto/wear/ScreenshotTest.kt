package ai.omniaura.ditto.wear

import androidx.compose.runtime.Composable
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.wear.compose.material3.AppScaffold
import androidx.wear.compose.material3.MaterialTheme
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
class ScreenshotTest(private val size: Int, private val font: Float, private val name: String, private val screen: @Composable () -> Unit) {
    @get:Rule val compose = createComposeRule()

    @Test fun render() {
        RuntimeEnvironment.setQualifiers("w${size}dp-h${size}dp-small-notlong-round-watch-xhdpi-keyshidden-nonav")
        RuntimeEnvironment.setFontScale(font)
        compose.mainClock.autoAdvance = false
        compose.setContent {
            MaterialTheme(colorScheme = DittoColors) { AppScaffold { screen() } }
        }
        compose.mainClock.advanceTimeBy(1_500)
        compose.onRoot().captureRoboImage(
            "build/screens/$name-$size${if (font > 1f) "-large" else ""}.png",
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

        private val team = Space("app_1_o", "Growth", "Omni Aura")
        private val agents = listOf(Agent.Main) + listOf("Code", "Writer", "Weekly newsletter planner", "Music")
            .map { Agent(it, it, it, pixelLookFor(it, main = false, it, "", avatar = null)) }
        private val home = HomeState(listOf(Space.Personal, team), Space.Personal, agents, agents[0])
        private val live = CallState(
            Target(team, agents[2]), CallPhase.SPEAKING, startedAt = 0,
            caption = "Your newsletter goes out Friday, and two sections still need a draft.",
        )

        private fun talk(state: AskState, reading: ReadingState = ReadingState.IDLE): @Composable () -> Unit =
            { TalkScreen(state, reading, {}, {}, {}, {}, {}, {}) }

        private fun dial(state: HomeState): @Composable () -> Unit = { HomeScreen(state, {}, {}, {}, {}, {}, {}) }

        private fun call(state: CallState, level: Float): @Composable () -> Unit =
            { CallScreen(state, { level }, { 83_000 }, {}, {}, {}) }

        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{2}-{0}-{1}")
        // The last is the smallest watch with the largest text Wear OS offers.
        fun cases() = listOf(192 to 1f, 227 to 1f, 192 to 1.24f).flatMap { (size, font) ->
            val to = Target(team, agents[1])
            listOf<Pair<String, @Composable () -> Unit>>(
                "sign-in" to { SignInScreen(AskState.SignedOut(), {}) },
                "dial" to dial(home),
                "dial-agent" to dial(home.copy(space = team, agent = agents[3])),
                "dial-offline" to dial(HomeState(problem = Problem.OFFLINE)),
                "dial-read-only" to dial(home.copy(space = team.copy(canCall = false), agent = agents[1])),
                "spaces" to { SpacesScreen(home, {}, {}) },
                "agents" to { AgentsScreen(home, {}) },
                "needs-you" to {
                    WaitingScreen {
                        Overview(listOf(Waiting("Send an email", "To sam@example.com: Friday plan"), Waiting("Weekly report", "Which week should it cover?")))
                    }
                },
                "consent" to { ConsentScreen(ConsentState.Needed(ConsentGap(1, ai = true)), {}, {}, {}) },
                "report" to { ReportScreen({}, {}) },
                "call-ended" to { CallEndedScreen({}, {}) },
                "thinking" to talk(AskState.Answering(to, QUESTION)),
                "answer" to talk(AskState.Answered(to, QUESTION, ANSWER, "p"), ReadingState.READING),
                "short-answer" to talk(AskState.Answered(to, "Remember my locker is 214", "Got it, locker 214.", "p")),
                "offline" to talk(AskState.Failed(to, Problem.OFFLINE, QUESTION)),
                "call-connecting" to call(CallState(Target()), 0f),
                "call-listening" to call(live.copy(phase = CallPhase.LISTENING, caption = "What's left for Friday?", captionIsMine = true), 0.4f),
                "call-speaking" to call(live, 0.8f),
                "call-muted" to call(live.copy(phase = CallPhase.LISTENING, muted = true), 0f),
                "call-approval" to call(live.copy(approval = CallApproval("1", "Send an email", "To sam@example.com: Friday plan")), 0f),
            ).map { (name, screen) -> arrayOf(size, font, name, screen) }
        }
    }
}
