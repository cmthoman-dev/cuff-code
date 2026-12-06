package dev.cuffcode

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.media.ExifInterface
import java.io.ByteArrayInputStream
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Pictures from the bridge, made ready to show. A bridge on Windows (or with ImageMagick) sends a
 * small JPEG already; elsewhere it sends the picture as it is, so here it is read at a fraction of its
 * size (inSampleSize), turned the way its EXIF orientation says, made [SIDE] pixels at most on its
 * longer side, and laid on white, so a dark drawing on a see-through background still shows.
 */
object Pictures {
    const val SIDE = 360

    fun decode(bytes: ByteArray, side: Int = SIDE): Bitmap {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw Exception("The watch can't read this kind of picture")
        var sample = 1
        while (max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= side) sample *= 2
        val read = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
            ?: throw Exception("The watch can't read this picture")
        val scale = min(1f, side.toFloat() / max(read.width, read.height))
        val m = turn(orientation(bytes))
        m.postScale(scale, scale)
        val box = RectF(0f, 0f, read.width.toFloat(), read.height.toFloat())
        m.mapRect(box)
        m.postTranslate(-box.left, -box.top)
        val out = Bitmap.createBitmap(max(1, box.width().roundToInt()), max(1, box.height().roundToInt()), Bitmap.Config.ARGB_8888)
        Canvas(out).apply {
            drawColor(Color.WHITE)
            drawBitmap(read, m, Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG))
        }
        if (read !== out) read.recycle()
        return out
    }

    /** The EXIF orientation of a JPEG, WebP or HEIF picture; 1 (as it is) for others or when it can't tell. */
    private fun orientation(bytes: ByteArray): Int = try {
        ExifInterface(ByteArrayInputStream(bytes)).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
    } catch (e: Exception) {
        ExifInterface.ORIENTATION_NORMAL
    }

    /** What turns a picture with EXIF [orientation] upright. */
    private fun turn(orientation: Int) = Matrix().apply {
        when (orientation) {
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> setScale(-1f, 1f)
            ExifInterface.ORIENTATION_ROTATE_180 -> setRotate(180f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> setScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> { setRotate(90f); postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_ROTATE_90 -> setRotate(90f)
            ExifInterface.ORIENTATION_TRANSVERSE -> { setRotate(-90f); postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_ROTATE_270 -> setRotate(-90f)
        }
    }
}
