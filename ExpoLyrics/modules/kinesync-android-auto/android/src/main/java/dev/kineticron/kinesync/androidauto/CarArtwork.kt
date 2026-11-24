package dev.kineticron.kinesync.androidauto

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.util.Log
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/**
 * The cover art behind the car's lyrics, as KineSync's phone screen has it:
 * the cover heavily blurred, slowly turning and drifting, darkened so the
 * words stay readable, and cross-fading when the song changes. Also the
 * sharp cover for the song heading. Images load on a thread of their own and
 * come back to the drawing thread (the car's render thread) that asked.
 */
class CarArtwork(private val onLoaded: () -> Unit) {
  private class Cover(val uri: String, val sharp: Bitmap, val blurred: Bitmap)

  /** The thread that draws (and asks for covers): loaded covers are handed back to it. */
  private var drawing: Handler? = null
  private val loader = Executors.newSingleThreadExecutor { work -> Thread(work, "KineSyncCarArtwork").apply { isDaemon = true } }
  private var requested = ""
  private var current: Cover? = null
  private var previous: Cover? = null
  private var changedAtMs = 0L

  private val coverPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
  private val backgroundPaint = Paint(Paint.FILTER_BITMAP_FLAG).apply {
    // A little more colour than the cover, as the phone's background has.
    colorFilter = ColorMatrixColorFilter(ColorMatrix().apply { setSaturation(1.5f) })
  }
  private val shade = Paint().apply { color = SHADE }
  private val base = Paint().apply { color = BASE }
  private val matrix = Matrix()

  /** Start loading `uri` if it is not the cover already shown or loading. */
  fun request(uri: String) {
    Looper.myLooper()?.let { if (drawing?.looper != it) drawing = Handler(it) }
    if (uri == requested) return
    requested = uri
    if (uri.isBlank()) {
      show(null)
      return
    }
    loader.execute {
      val cover = try { load(uri) } catch (error: Exception) { Log.w(TAG, "Could not load the cover", error); null }
      drawing?.post { if (requested == uri) show(cover) }
    }
  }

  private fun show(cover: Cover?) {
    if (cover === current) return
    previous = current
    current = cover
    changedAtMs = SystemClock.elapsedRealtime()
    onLoaded()
  }

  /** Whether the cover is still fading in. */
  fun fading(nowMs: Long) = nowMs - changedAtMs < FADE_MS

  /**
   * Fill the screen: the blurred cover, turning with `clockMs` (time that
   * runs while the song plays), under a dark shade.
   */
  fun drawBackground(canvas: Canvas, width: Int, height: Int, clockMs: Double, nowMs: Long) {
    canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), base)
    val fade = ((nowMs - changedAtMs).toFloat() / FADE_MS).coerceIn(0f, 1f)
    previous?.takeIf { fade < 1f }?.let { drawBlurred(canvas, it.blurred, width, height, clockMs, 1f - fade) }
    current?.let { drawBlurred(canvas, it.blurred, width, height, clockMs, fade) }
    if (fade >= 1f) previous = null
    canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), shade)
  }

  /** Two copies of the blurred cover, turning opposite ways and drifting: a slowly moving wash of its colours. */
  private fun drawBlurred(canvas: Canvas, bitmap: Bitmap, width: Int, height: Int, clockMs: Double, alpha: Float) {
    if (alpha <= 0f) return
    val seconds = clockMs / 1000.0
    val cover = max(width, height).toFloat() / bitmap.width
    val cx = width / 2f
    val cy = height / 2f
    fun layer(scale: Float, degrees: Float, dx: Float, dy: Float, opacity: Float) {
      matrix.reset()
      matrix.postTranslate(-bitmap.width / 2f, -bitmap.height / 2f)
      matrix.postScale(cover * scale, cover * scale)
      matrix.postRotate(degrees)
      matrix.postTranslate(cx + dx, cy + dy)
      backgroundPaint.alpha = (255 * opacity * alpha).toInt().coerceIn(0, 255)
      canvas.drawBitmap(bitmap, matrix, backgroundPaint)
    }
    val turn = (seconds * 7.0 % 360.0).toFloat()
    layer(1.9f, turn, 0f, 0f, 1f)
    layer(1.4f, -turn * 1.4f + 120f, (sin(seconds * 0.21) * width * 0.18).toFloat(), (cos(seconds * 0.17) * height * 0.2).toFloat(), 0.65f)
  }

  /** The sharp cover in `rect`, with rounded corners, for the song heading. Returns false with no cover. */
  fun drawCover(canvas: Canvas, rect: RectF, radius: Float, nowMs: Long): Boolean {
    val cover = current ?: return false
    val bitmap = cover.sharp
    val shader = BitmapShader(bitmap, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)
    matrix.reset()
    val scale = max(rect.width() / bitmap.width, rect.height() / bitmap.height)
    matrix.postScale(scale, scale)
    matrix.postTranslate(rect.left, rect.top)
    shader.setLocalMatrix(matrix)
    coverPaint.shader = shader
    coverPaint.alpha = (255 * ((nowMs - changedAtMs).toFloat() / FADE_MS).coerceIn(0f, 1f)).toInt()
    canvas.drawRoundRect(rect, radius, radius, coverPaint)
    coverPaint.shader = null
    return true
  }

  fun release() {
    requested = ""
    current = null
    previous = null
  }

  private fun load(uri: String): Cover? {
    val bytes = read(uri) ?: return null
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    var sample = 1
    while (min(bounds.outWidth, bounds.outHeight) / (sample * 2) >= SHARP_SIZE) sample *= 2
    val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return null
    val sharp = Bitmap.createScaledBitmap(decoded, SHARP_SIZE, SHARP_SIZE, true)
    val small = Bitmap.createScaledBitmap(sharp, BLUR_SIZE, BLUR_SIZE, true)
    val pixels = IntArray(BLUR_SIZE * BLUR_SIZE)
    small.getPixels(pixels, 0, BLUR_SIZE, 0, 0, BLUR_SIZE, BLUR_SIZE)
    val blurred = Bitmap.createBitmap(CarBlur.boxBlur(pixels, BLUR_SIZE, BLUR_SIZE, BLUR_RADIUS, 3), BLUR_SIZE, BLUR_SIZE, Bitmap.Config.ARGB_8888)
    return Cover(uri, sharp, blurred)
  }

  private fun read(uri: String): ByteArray? {
    if (uri.startsWith("data:")) {
      val comma = uri.indexOf(',')
      if (comma < 0 || !uri.substring(0, comma).endsWith(";base64")) return null
      return Base64.decode(uri.substring(comma + 1), Base64.DEFAULT)
    }
    if (!uri.startsWith("https://") && !uri.startsWith("http://")) return null
    val connection = URL(uri).openConnection() as HttpURLConnection
    return try {
      connection.connectTimeout = 8000
      connection.readTimeout = 8000
      if (connection.responseCode !in 200..299) null
      else connection.inputStream.use { input ->
        val bytes = input.readBytes()
        bytes.takeIf { it.size <= MAX_BYTES }
      }
    } finally {
      connection.disconnect()
    }
  }

  private companion object {
    const val TAG = "KineSyncAndroidAuto"
    const val FADE_MS = 700L
    const val SHARP_SIZE = 256
    const val BLUR_SIZE = 96
    const val BLUR_RADIUS = 7
    const val MAX_BYTES = 12 * 1024 * 1024
    val BASE = Color.rgb(12, 12, 18)
    val SHADE = Color.argb(120, 0, 0, 0)
  }
}

/** A box blur on ARGB pixels, repeated (three passes look close to a Gaussian). Plain arrays, so it is unit-tested on the JVM. */
object CarBlur {
  fun boxBlur(pixels: IntArray, width: Int, height: Int, radius: Int, passes: Int): IntArray {
    require(pixels.size == width * height)
    var a = pixels.copyOf()
    var b = IntArray(a.size)
    repeat(passes) {
      pass(a, b, width, height, radius, horizontal = true)
      pass(b, a, width, height, radius, horizontal = false)
    }
    return a
  }

  private fun pass(src: IntArray, dst: IntArray, width: Int, height: Int, radius: Int, horizontal: Boolean) {
    val length = if (horizontal) width else height
    val rows = if (horizontal) height else width
    val window = 2 * radius + 1
    for (row in 0 until rows) {
      fun at(i: Int): Int {
        val k = i.coerceIn(0, length - 1)
        return if (horizontal) src[row * width + k] else src[k * width + row]
      }
      var r = 0
      var g = 0
      var bl = 0
      for (i in -radius..radius) {
        val p = at(i)
        r += (p shr 16) and 255
        g += (p shr 8) and 255
        bl += p and 255
      }
      for (i in 0 until length) {
        val out = (0xFF shl 24) or ((r / window) shl 16) or ((g / window) shl 8) or (bl / window)
        if (horizontal) dst[row * width + i] = out else dst[i * width + row] = out
        val add = at(i + radius + 1)
        val drop = at(i - radius)
        r += ((add shr 16) and 255) - ((drop shr 16) and 255)
        g += ((add shr 8) and 255) - ((drop shr 8) and 255)
        bl += (add and 255) - (drop and 255)
      }
    }
  }
}
