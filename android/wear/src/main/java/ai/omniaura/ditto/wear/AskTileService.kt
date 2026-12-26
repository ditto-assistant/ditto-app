package ai.omniaura.ditto.wear

import androidx.wear.protolayout.ActionBuilders
import androidx.wear.protolayout.ColorBuilders.argb
import androidx.wear.protolayout.DimensionBuilders.dp
import androidx.wear.protolayout.DimensionBuilders.expand
import androidx.wear.protolayout.DimensionBuilders.sp
import androidx.wear.protolayout.LayoutElementBuilders.Box
import androidx.wear.protolayout.LayoutElementBuilders.ColorFilter
import androidx.wear.protolayout.LayoutElementBuilders.Column
import androidx.wear.protolayout.LayoutElementBuilders.FontStyle
import androidx.wear.protolayout.LayoutElementBuilders.Image
import androidx.wear.protolayout.LayoutElementBuilders.LayoutElement
import androidx.wear.protolayout.LayoutElementBuilders.Spacer
import androidx.wear.protolayout.LayoutElementBuilders.Text
import androidx.wear.protolayout.ModifiersBuilders.Background
import androidx.wear.protolayout.ModifiersBuilders.Clickable
import androidx.wear.protolayout.ModifiersBuilders.Corner
import androidx.wear.protolayout.ModifiersBuilders.Modifiers
import androidx.wear.protolayout.ModifiersBuilders.Semantics
import androidx.wear.protolayout.ResourceBuilders
import androidx.wear.protolayout.TimelineBuilders.Timeline
import androidx.wear.tiles.RequestBuilders
import androidx.wear.tiles.TileBuilders.Tile
import androidx.wear.tiles.TileService
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture

/** One big button, a swipe from the watch face, that opens Ditto already listening. */
class AskTileService : TileService() {
    override fun onTileRequest(request: RequestBuilders.TileRequest): ListenableFuture<Tile> =
        Futures.immediateFuture(
            Tile.Builder()
                .setResourcesVersion(RESOURCES_VERSION)
                .setTileTimeline(Timeline.fromLayoutElement(askTileLayout(packageName, getString(R.string.ask_ditto), (application as DittoWearApp).tileKey)))
                .build(),
        )

    override fun onTileResourcesRequest(
        request: RequestBuilders.ResourcesRequest,
    ): ListenableFuture<ResourceBuilders.Resources> = Futures.immediateFuture(
        ResourceBuilders.Resources.Builder()
            .setVersion(RESOURCES_VERSION)
            .addIdToImageMapping(
                MIC,
                ResourceBuilders.ImageResource.Builder()
                    .setAndroidResourceByResId(
                        ResourceBuilders.AndroidImageResourceByResId.Builder()
                            .setResourceId(R.drawable.ic_mic)
                            .build(),
                    )
                    .build(),
            )
            .build(),
    )
}

private const val RESOURCES_VERSION = "1"
private const val MIC = "mic"

fun askTileLayout(packageName: String, label: String, key: String): LayoutElement {
    val listen = Clickable.Builder()
        .setId("ask")
        .setOnClick(
            ActionBuilders.LaunchAction.Builder()
                .setAndroidActivity(
                    ActionBuilders.AndroidActivity.Builder()
                        .setPackageName(packageName)
                        .setClassName(MainActivity::class.java.name)
                        .addKeyToExtraMapping(MainActivity.EXTRA_LISTEN, ActionBuilders.booleanExtra(true))
                        .addKeyToExtraMapping(MainActivity.EXTRA_KEY, ActionBuilders.stringExtra(key))
                        .build(),
                )
                .build(),
        )
        .build()
    val button = Box.Builder()
        .setWidth(dp(84f))
        .setHeight(dp(84f))
        .setModifiers(
            Modifiers.Builder()
                .setBackground(
                    Background.Builder()
                        .setColor(argb(0xFFCFD1D6.toInt()))
                        .setCorner(Corner.Builder().setRadius(dp(42f)).build())
                        .build(),
                )
                .build(),
        )
        .addContent(
            Image.Builder()
                .setResourceId(MIC)
                .setWidth(dp(40f))
                .setHeight(dp(40f))
                .setColorFilter(
                    ColorFilter.Builder()
                        .setTint(argb(0xFF0C0D10.toInt()))
                        .build(),
                )
                .build(),
        )
        .build()
    return Box.Builder()
        .setWidth(expand())
        .setHeight(expand())
        .setModifiers(
            Modifiers.Builder()
                .setClickable(listen)
                .setSemantics(Semantics.Builder().setContentDescription(label).build())
                .build(),
        )
        .addContent(
            Column.Builder()
                .addContent(button)
                .addContent(Spacer.Builder().setHeight(dp(10f)).build())
                .addContent(
                    Text.Builder()
                        .setText(label)
                        .setFontStyle(
                            FontStyle.Builder().setSize(sp(16f)).setColor(argb(0xFFF1F2F4.toInt())).build(),
                        )
                        .build(),
                )
                .build(),
        )
        .build()
}
