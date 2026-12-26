package ai.omniaura.ditto.wear

import android.content.Context
import android.graphics.Color
import android.os.Looper
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.wear.protolayout.LayoutElementBuilders.Layout
import androidx.wear.protolayout.LayoutElementBuilders.LayoutElement
import androidx.wear.protolayout.ResourceBuilders.Resources
import androidx.wear.tiles.renderer.TileRenderer
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.RoborazziTaskType
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.Robolectric
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Renders the overview tile with the watch's own tile renderer into build/screens/. */
@OptIn(ExperimentalRoborazziApi::class)
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = android.app.Application::class, sdk = [34])
class TileScreenshotTest(
    private val size: Int,
    private val name: String,
    private val signedIn: Boolean,
    private val target: Target,
    private val overview: Overview?,
) {
    @Test fun render() {
        RuntimeEnvironment.setQualifiers("w${size}dp-h${size}dp-small-notlong-round-watch-xhdpi-keyshidden-nonav")
        val look = target.agent.look
        capture(
            "tile-$name-$size",
            { overviewTileLayout(it, signedIn, target, overview, "key", size) },
            { overviewTileResources(it, "${look.color}-${look.shape}-${look.prop}") },
        )
        // The picture the watch shows when choosing tiles.
        if (name == "clear") capture("tile-ask-$size", { askTileLayout(it.packageName, "Ask Ditto", "key") }, ::askTileResources)
    }

    private fun capture(file: String, layout: (Context) -> LayoutElement, resources: (Context) -> Resources) {
        val activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
        val root = FrameLayout(activity).apply { setBackgroundColor(Color.BLACK) }
        activity.setContentView(root)
        val tile = TileRenderer(activity, Runnable::run) {}.inflateAsync(
            Layout.fromLayoutElement(layout(activity)),
            resources(activity),
            root,
        )
        shadowOf(Looper.getMainLooper()).idle()
        tile.get()
        root.captureRoboImage(
            "build/screens/$file.png",
            RoborazziOptions(
                taskType = RoborazziTaskType.Record,
                recordOptions = RoborazziOptions.RecordOptions(applyDeviceCrop = true),
            ),
        )
    }

    companion object {
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{1}-{0}")
        fun cases(): List<Array<Any?>> = listOf(192, 227).flatMap { size ->
            val growth = Space("app_1_o", "Growth")
            val planner = "Weekly newsletter planner"
                .let { Agent(it, it, it, PixelLook(PixelColor.AMBER, PixelShape.SQUIRCLE, PixelProp.READERS)) }
            val waiting = List(3) { Waiting("Send an email", null) }
            listOf(
                arrayOf(size, "needs-you", true, Target(), Overview(waiting, 2)),
                arrayOf(size, "replies", true, Target(growth, planner), Overview(chatsWithReplies = 1)),
                arrayOf(size, "clear", true, Target(growth.copy(canCall = false), planner), Overview()),
                arrayOf(size, "offline", true, Target(), null),
                arrayOf(size, "signed-out", false, Target(), null),
            )
        }
    }
}
