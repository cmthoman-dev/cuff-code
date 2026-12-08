package dev.cuffcode

import android.graphics.Bitmap
import android.graphics.Color
import android.util.Base64
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.ByteArrayOutputStream

/** Pictures as a bridge without a way to make them small sends them: made small, upright and on white here. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34])
class PicturesTest {
    private fun png(w: Int, h: Int, color: (Int, Int) -> Int): ByteArray {
        val b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        for (y in 0 until h) for (x in 0 until w) b.setPixel(x, y, color(x, y))
        return ByteArrayOutputStream().also { b.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    }

    @Test fun aSeeThroughBackgroundComesOutWhite() {
        // A dark square on a clear background, as a diagram might be drawn.
        val bytes = png(100, 100) { x, y -> if (x in 30 until 70 && y in 30 until 70) Color.rgb(20, 20, 20) else Color.TRANSPARENT }
        val shown = Pictures.decode(bytes)
        assertEquals(100, shown.width)
        assertEquals(Color.WHITE, shown.getPixel(3, 3))
        assertTrue(Color.red(shown.getPixel(50, 50)) < 60)
    }

    @Test fun aBigPictureIsMadeSmallKeepingItsShape() {
        val shown = Pictures.decode(png(2000, 1000) { x, _ -> if (x < 1000) Color.RED else Color.BLUE })
        assertEquals(360, shown.width)
        assertEquals(180, shown.height)
    }

    @Test fun aPhotoIsTurnedTheWayItsCameraSaid() {
        // 80x40, red on the left half and blue on the right, EXIF orientation 6 (turn a quarter clockwise).
        val shown = Pictures.decode(Base64.decode(TURNED_JPEG, Base64.DEFAULT))
        assertEquals(40, shown.width)
        assertEquals(80, shown.height)
        val top = shown.getPixel(20, 10)
        val bottom = shown.getPixel(20, 70)
        assertTrue("red at the top", Color.red(top) > 150 && Color.blue(top) < 100)
        assertTrue("blue at the bottom", Color.blue(bottom) > 150 && Color.red(bottom) < 100)
    }

    @Test(expected = Exception::class) fun notAPictureSaysSo() {
        Pictures.decode("not a picture".toByteArray())
    }

    private companion object {
        const val TURNED_JPEG = "/9j/4AAQSkZJRgABAQAAAQABAAD/4QAiRXhpZgAATU0AKgAAAAgAAQESAAMAAAABAAYAAAAAAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAoAFADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDmaKKK8o+/CiiigArGrZrGr6rhn/l7/wBu/qfNcQ/8u/n+gUUUV9UfNhRRRQBs0UUV+Vn6SFFFFABWNWzWNX1XDP8Ay9/7d/U+a4h/5d/P9Aooor6o+bCiiigDZooor8rP0kKKKKACsaiivquGf+Xv/bv6nzXEP/Lv5/oFFFFfVHzYUUUUAf/Z"
    }
}
