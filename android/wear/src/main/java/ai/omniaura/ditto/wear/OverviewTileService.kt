package ai.omniaura.ditto.wear

import android.content.Context
import android.graphics.Bitmap
import androidx.annotation.DrawableRes
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.concurrent.futures.CallbackToFutureAdapter
import androidx.core.graphics.drawable.toBitmap
import androidx.wear.protolayout.ActionBuilders
import androidx.wear.protolayout.ColorBuilders.argb
import androidx.wear.protolayout.DimensionBuilders.dp
import androidx.wear.protolayout.DimensionBuilders.expand
import androidx.wear.protolayout.DimensionBuilders.sp
import androidx.wear.protolayout.LayoutElementBuilders
import androidx.wear.protolayout.LayoutElementBuilders.Box
import androidx.wear.protolayout.LayoutElementBuilders.Column
import androidx.wear.protolayout.LayoutElementBuilders.FontStyle
import androidx.wear.protolayout.LayoutElementBuilders.Image
import androidx.wear.protolayout.LayoutElementBuilders.LayoutElement
import androidx.wear.protolayout.LayoutElementBuilders.Row
import androidx.wear.protolayout.LayoutElementBuilders.Spacer
import androidx.wear.protolayout.LayoutElementBuilders.Text
import androidx.wear.protolayout.ModifiersBuilders.Background
import androidx.wear.protolayout.ModifiersBuilders.Clickable
import androidx.wear.protolayout.ModifiersBuilders.Corner
import androidx.wear.protolayout.ModifiersBuilders.Modifiers
import androidx.wear.protolayout.ModifiersBuilders.Padding
import androidx.wear.protolayout.ModifiersBuilders.Semantics
import androidx.wear.protolayout.ResourceBuilders
import androidx.wear.protolayout.TimelineBuilders.Timeline
import androidx.wear.tiles.RequestBuilders
import androidx.wear.tiles.TileBuilders.Tile
import androidx.wear.tiles.TileService
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.io.ByteArrayOutputStream

/**
 * Ditto at a glance: how much is waiting, and the last agent to message or call.
 * It shows counts and never message text, because anyone can see a wrist.
 */
class OverviewTileService : TileService() {
    private val app get() = application as DittoWearApp
    private val scope = MainScope()

    override fun onTileRequest(request: RequestBuilders.TileRequest): ListenableFuture<Tile> = scope.future {
        val signedIn = app.auth.signedIn
        val target = app.lastTarget.load()
        val overview = if (signedIn) loadOverview() else null
        val width = request.deviceConfiguration.screenWidthDp
        Tile.Builder()
            // The look is the version, so a new agent brings a new picture.
            .setResourcesVersion(target.agent.look.key())
            .setFreshnessIntervalMillis(FRESH_MS)
            .setTileTimeline(
                Timeline.fromLayoutElement(overviewTileLayout(this, signedIn, target, overview, app.tileKey, width)),
            )
            .build()
    }

    /** Null when Ditto can't be reached. The buttons still work then. */
    private suspend fun loadOverview(): Overview? = try {
        // The watch drops a tile that takes longer than ten seconds.
        withTimeoutOrNull(LOAD_MS) { app.client.overview() }
    } catch (_: DittoException) {
        null
    }

    override fun onTileResourcesRequest(
        request: RequestBuilders.ResourcesRequest,
    ): ListenableFuture<ResourceBuilders.Resources> = Futures.immediateFuture(overviewTileResources(this, request.version))

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        private const val FRESH_MS = 5 * 60_000L
        private const val LOAD_MS = 7_000L

        /** Redraws the tile after something it shows has changed. */
        fun refresh(context: Context) = getUpdater(context).requestUpdate(OverviewTileService::class.java)
    }
}

private fun <T : Any> CoroutineScope.future(block: suspend () -> T): ListenableFuture<T> =
    CallbackToFutureAdapter.getFuture { completer ->
        val job = launch {
            try {
                completer.set(block())
            } catch (e: CancellationException) {
                completer.setCancelled()
                throw e
            } catch (e: Exception) {
                completer.setException(e)
            }
        }
        completer.addCancellationListener({ job.cancel() }, Runnable::run)
        "Ditto overview"
    }

private const val PIXEL = "pixel"
private const val TALK = "talk"
private const val LIVE = "live"
private const val PIXEL_PX = 160
private const val ICON_PX = 96

// Raise this when the icons change, so watches ask for them again.
private const val ICONS = 2

private fun PixelLook.key() = "$color-$shape-$prop-$ICONS"

private fun lookOf(key: String): PixelLook = key.split("-").let { (color, shape, prop) ->
    PixelLook(PixelColor.valueOf(color), PixelShape.valueOf(shape), PixelProp.valueOf(prop))
}

fun overviewTileResources(context: Context, version: String): ResourceBuilders.Resources {
    val look = if (version.isEmpty()) Agent.Main.look else lookOf(version)
    return ResourceBuilders.Resources.Builder()
        .setVersion(version)
        .addIdToImageMapping(PIXEL, inline(pixelPng(look), PIXEL_PX))
        .addIdToImageMapping(TALK, tileIcon(context, R.drawable.ic_mic, DittoColors.onSurface))
        .addIdToImageMapping(LIVE, tileIcon(context, R.drawable.ic_live, OnPixel))
        .build()
}

/**
 * Sent as a picture, not a resource number: the watch keeps a tile across an
 * update, and the same number can be another icon in the new build.
 */
fun tileIcon(context: Context, @DrawableRes id: Int, color: Color): ResourceBuilders.ImageResource =
    inline(context.getDrawable(id)!!.apply { setTint(color.toArgb()) }.toBitmap(ICON_PX, ICON_PX).png(), ICON_PX)

private fun inline(png: ByteArray, side: Int) = ResourceBuilders.ImageResource.Builder()
    .setInlineResource(
        ResourceBuilders.InlineImageResource.Builder().setData(png).setWidthPx(side).setHeightPx(side).build(),
    )
    .build()

private fun Bitmap.png() = ByteArrayOutputStream().also { compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()

private fun pixelPng(look: PixelLook): ByteArray {
    val image = ImageBitmap(PIXEL_PX, PIXEL_PX)
    val size = androidx.compose.ui.geometry.Size(PIXEL_PX.toFloat(), PIXEL_PX.toFloat())
    CanvasDrawScope().draw(Density(1f), LayoutDirection.Ltr, Canvas(image), size) { drawPixel(look) }
    return image.asAndroidBitmap().png()
}

/** [overview] is null when it couldn't be loaded. */
fun overviewTileLayout(
    context: Context,
    signedIn: Boolean,
    target: Target,
    overview: Overview?,
    key: String,
    screenWidth: Int,
): LayoutElement {
    fun open(what: String?) = Clickable.Builder()
        .setId(what ?: "open")
        .setOnClick(
            ActionBuilders.LaunchAction.Builder()
                .setAndroidActivity(
                    ActionBuilders.AndroidActivity.Builder()
                        .setPackageName(context.packageName)
                        .setClassName(MainActivity::class.java.name)
                        .apply {
                            if (what != null) {
                                addKeyToExtraMapping(MainActivity.EXTRA_OPEN, ActionBuilders.stringExtra(what))
                                addKeyToExtraMapping(MainActivity.EXTRA_KEY, ActionBuilders.stringExtra(key))
                            }
                        }
                        .build(),
                )
                .build(),
        )
        .build()

    val name = if (target.agent.id == Agent.Main.id) context.getString(R.string.main_agent)
    else target.agent.name ?: context.getString(R.string.untitled_agent)
    // Drawn for the smallest watch and enlarged to fill the others.
    val scale = screenWidth / 192f
    val needs = overview?.needsYou?.size ?: 0
    val replies = overview?.chatsWithReplies ?: 0
    val res = context.resources
    val headline = when {
        !signedIn -> context.getString(R.string.sign_in)
        overview == null -> context.getString(R.string.tile_offline)
        needs > 0 -> res.getQuantityString(R.plurals.need_you, needs, needs)
        replies > 0 -> res.getQuantityString(R.plurals.new_replies, replies, replies)
        else -> context.getString(R.string.all_caught_up)
    }
    // Shown only under a decision; otherwise replies are the headline.
    val second = if (needs > 0 && replies > 0) res.getQuantityString(R.plurals.new_replies, replies, replies) else null

    val summary = Column.Builder()
        .setWidth(expand())
        .setModifiers(
            Modifiers.Builder()
                .setClickable(open(if (needs > 0) MainActivity.OPEN_WAITING else null))
                .setSemantics(
                    Semantics.Builder()
                        .setContentDescription(listOfNotNull(headline, second).joinToString(". "))
                        .build(),
                )
                .build(),
        )
        .addContent(Image.Builder().setResourceId(PIXEL).setWidth(dp(60f * scale)).setHeight(dp(60f * scale)).build())
        .addContent(text(headline, 17f * scale, DittoColors.onSurface.toArgb(), bold = true))
        .apply { second?.let { addContent(text(it, 13f * scale, DittoColors.onSurfaceVariant.toArgb())) } }
        .build()

    val column = Column.Builder().setWidth(expand()).addContent(summary)
    if (signedIn) {
        // Narrow enough for the round corners of the smallest watch.
        val width = screenWidth * 0.29f
        val buttons = Row.Builder().addContent(
            button(TALK, context.getString(R.string.talk_to, name), width, DittoColors.surfaceContainer.toArgb(), open(MainActivity.OPEN_TALK)),
        )
        if (target.space.canCall) {
            buttons
                .addContent(Spacer.Builder().setWidth(dp(6f)).build())
                .addContent(
                    button(LIVE, context.getString(R.string.call_agent, name), width, target.agent.look.color.head.toArgb(), open(MainActivity.OPEN_LIVE)),
                )
        }
        column
            .addContent(Spacer.Builder().setHeight(dp(8f)).build())
            .addContent(buttons.build())
            .addContent(Spacer.Builder().setHeight(dp(3f)).build())
            .addContent(
                Box.Builder()
                    .setWidth(dp(screenWidth * 0.5f))
                    .addContent(text(name, 12f * scale, DittoColors.onSurfaceVariant.toArgb()))
                    .build(),
            )
    }
    return Box.Builder().setWidth(expand()).setHeight(expand()).addContent(column.build()).build()
}

private fun text(value: String, size: Float, color: Int, bold: Boolean = false) = Text.Builder()
    .setText(value)
    .setMaxLines(1)
    .setOverflow(LayoutElementBuilders.TEXT_OVERFLOW_ELLIPSIZE)
    .setFontStyle(
        FontStyle.Builder()
            .setSize(sp(size))
            .setColor(argb(color))
            .apply { if (bold) setWeight(LayoutElementBuilders.FONT_WEIGHT_BOLD) }
            .build(),
    )
    .setModifiers(
        Modifiers.Builder().setPadding(Padding.Builder().setStart(dp(8f)).setEnd(dp(8f)).build()).build(),
    )
    .build()

private fun button(icon: String, description: String, width: Float, container: Int, onClick: Clickable) =
    Box.Builder()
        .setWidth(dp(width))
        .setHeight(dp(width * 0.86f))
        .setModifiers(
            Modifiers.Builder()
                .setClickable(onClick)
                .setSemantics(Semantics.Builder().setContentDescription(description).build())
                .setBackground(
                    Background.Builder()
                        .setColor(argb(container))
                        .setCorner(Corner.Builder().setRadius(dp(width / 2)).build())
                        .build(),
                )
                .build(),
        )
        .addContent(
            Image.Builder()
                .setResourceId(icon)
                .setWidth(dp(24f))
                .setHeight(dp(24f))
                .build(),
        )
        .build()
