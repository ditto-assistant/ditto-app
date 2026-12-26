package ai.omniaura.ditto.wear

import android.app.PendingIntent
import android.content.Intent
import android.graphics.drawable.Icon
import androidx.wear.watchface.complications.data.ComplicationData
import androidx.wear.watchface.complications.data.ComplicationType
import androidx.wear.watchface.complications.data.MonochromaticImage
import androidx.wear.watchface.complications.data.MonochromaticImageComplicationData
import androidx.wear.watchface.complications.data.PlainComplicationText
import androidx.wear.watchface.complications.data.ShortTextComplicationData
import androidx.wear.watchface.complications.datasource.ComplicationRequest
import androidx.wear.watchface.complications.datasource.SuspendingComplicationDataSourceService

/** A watch face shortcut that opens Ditto already listening. */
class AskComplicationService : SuspendingComplicationDataSourceService() {
    override fun getPreviewData(type: ComplicationType): ComplicationData? = shortcut(type)

    override suspend fun onComplicationRequest(request: ComplicationRequest): ComplicationData? =
        shortcut(request.complicationType)

    private fun shortcut(type: ComplicationType): ComplicationData? {
        val label = PlainComplicationText.Builder(getString(R.string.ask_ditto)).build()
        val name = PlainComplicationText.Builder(getString(R.string.app_name)).build()
        val icon = MonochromaticImage.Builder(Icon.createWithResource(this, R.drawable.ic_mic)).build()
        val listen = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java)
                .putExtra(MainActivity.EXTRA_LISTEN, true)
                .putExtra(MainActivity.EXTRA_KEY, (application as DittoWearApp).tileKey),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        return when (type) {
            ComplicationType.SHORT_TEXT -> ShortTextComplicationData.Builder(name, label)
                .setMonochromaticImage(icon)
                .setTapAction(listen)
                .build()
            ComplicationType.MONOCHROMATIC_IMAGE -> MonochromaticImageComplicationData.Builder(icon, label)
                .setTapAction(listen)
                .build()
            else -> null
        }
    }
}
