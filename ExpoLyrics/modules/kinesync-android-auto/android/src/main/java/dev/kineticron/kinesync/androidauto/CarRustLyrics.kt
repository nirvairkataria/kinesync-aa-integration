package dev.kineticron.kinesync.androidauto

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.ColorSpace
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.RectF
import android.hardware.HardwareBuffer
import android.media.Image
import android.media.ImageReader
import android.os.Build
import android.os.SystemClock
import android.text.TextPaint
import android.util.Log
import android.view.Surface
import androidx.annotation.RequiresApi
import dev.kineticron.rustlyrics.RustSurfaceRenderer
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.max

/**
 * The car's lyric lines drawn by KineSync's Rust renderer, the phone's own:
 * the same look, motion and glow, from the same track packet the phone
 * prepares (CarLyricsData.rust).
 *
 * Rust draws into a buffer of its own (an ImageReader) the size of the list's
 * place, and that frame is drawn onto the car screen over the background and
 * song row (CanvasLyricsRenderer). Drawing straight onto the car's surface
 * would put lines under Android Auto's buttons, since Rust fills its whole
 * surface. Whenever Rust cannot draw (an older Android, no Rust packet, a
 * failure), draw returns null and the canvas renderer draws the lines.
 *
 * Runs on the car's render thread. RustSurfaceRenderer hands each call to the
 * Rust worker thread the phone's renderer uses, so the two never overlap.
 */
class CarRustLyrics(context: Context) : CarLyricsLayer {
  private val rust = RustSurfaceRenderer(context.applicationContext)
  private var reader: ImageReader? = null
  private var readerWidth = 0
  private var readerHeight = 0
  private var image: Image? = null
  private var frame: Bitmap? = null
  private val framePaint = Paint(Paint.FILTER_BITMAP_FLAG)
  private val hintPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xE6FFFFFF.toInt() }

  /** Logical units per pixel: the list reads like the phone in landscape (about this many logical units tall). */
  private var scale = 1f
  private var packet = ""
  private var textScale = 0f
  private var generation = 0L
  private var sequence = 0L
  private var sentPlayback: CarPlayback? = null
  private var following = true
  private var lastTouchMs = 0L
  private var markedAtMs = 0L
  private var failures = 0
  private var retryAtMs = 0L
  private var pendingWidth = 0
  private var pendingHeight = 0
  private var pendingSinceMs = 0L
  private val rect = RectF()
  /** Whether the last frame's lines were Rust's: touch goes to Rust then. */
  @Volatile var drawing = false
    private set

  override fun draw(canvas: Canvas, rect: RectF, lyrics: CarLyricsData, playback: CarPlayback, nowMs: Long): Boolean? {
    drawing = false
    if (Build.VERSION.SDK_INT < 29 || lyrics.rust.isEmpty()) return null
    // After a failure, the canvas draws the lines for a moment, then Rust is tried again.
    if (nowMs < retryAtMs) return null
    val width = rect.width().toInt()
    val height = rect.height().toInt()
    if (width < 32 || height < 32) return null
    this.rect.set(rect)
    // Split screen and full screen: Android Auto sends a few sizes in a row. Rust's
    // buffer is rebuilt once the size has held, and the last frame is shown scaled meanwhile.
    if (reader != null && (width != readerWidth || height != readerHeight)) {
      if (width != pendingWidth || height != pendingHeight) {
        pendingWidth = width
        pendingHeight = height
        pendingSinceMs = nowMs
      }
      if (nowMs - pendingSinceMs < RESIZE_SETTLE_MS) {
        frame?.let { canvas.drawBitmap(it, null, rect, framePaint) }
        drawing = true
        return true
      }
    }
    // Split screen: the list is much narrower than the car screen, or the car
    // gives this app a surface of its own that is about as tall as it is wide.
    val split = width < canvas.width * SPLIT_WIDTH_SHARE || canvas.width < canvas.height * WIDE_SCREEN_RATIO
    if (!prepare(width, height, canvas.height, split)) return null
    if (!sendTrack(lyrics.rust)) return null
    sendPlayback(playback, nowMs)
    // Scrolled away: follow the song again after a few seconds without touch.
    if (!following && nowMs - lastTouchMs > FOLLOW_AFTER_MS) {
      rust.setFollowing(true)
      following = true
    }
    // Show the frame Rust finished since the last car frame, then start the next
    // one, for the next car frame's time. Taking whatever was newest right after
    // asking for it showed a fresh frame some times and the previous one other
    // times: uneven, a microstutter. This way every car frame is one Rust frame
    // behind, always.
    takeFrame()
    frame?.let { canvas.drawBitmap(it, null, rect, framePaint) }
    drawHint(canvas, rect, nowMs)
    // nowMs is this frame's planned time (CarLyricsSurface); Rust's clock is another.
    val nextFrameMs = RustSurfaceRenderer.nowMs() + (nowMs - SystemClock.elapsedRealtime()) + FRAME_AHEAD_MS
    rust.render(nextFrameMs)
    if (rust.failed) return fail("render")
    failures = 0
    drawing = true
    return rust.animating || !following || nowMs - markedAtMs < MARK_MS || frame == null
  }

  /** A buffer the list's size, with Rust drawing into it. A new size starts over. */
  @RequiresApi(Build.VERSION_CODES.Q)
  private fun prepare(width: Int, height: Int, screenHeight: Int, split: Boolean): Boolean {
    // From the car screen's height, which split screen keeps, so the size does
    // not jump with the layout. Split screen has less room, so its text is a
    // little smaller than full screen's, about as many lines showing.
    val nextScale = max(MIN_SCALE, screenHeight / LOGICAL_SCREEN_HEIGHT * if (split) SPLIT_TEXT_SHARE else 1f)
    if (reader != null && width == readerWidth && height == readerHeight && nextScale == scale) return true
    releaseReader()
    scale = nextScale
    pendingWidth = 0
    pendingHeight = 0
    val next = try {
      ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 3,
        HardwareBuffer.USAGE_GPU_SAMPLED_IMAGE or HardwareBuffer.USAGE_GPU_COLOR_OUTPUT)
    } catch (error: Exception) {
      Log.w(TAG, "No buffer for the Rust renderer", error)
      return fail("buffer") ?: false
    }
    reader = next
    readerWidth = width
    readerHeight = height
    if (!rust.attach(next.surface, width, height, scale)) return fail("attach") ?: false
    Log.i(TAG, "Rust renderer on the car screen: ${width}x$height at scale $scale")
    packet = ""
    sentPlayback = null
    following = true
    return true
  }

  /** The phone's packet, with the car's text size. A new packet is a new generation. */
  private fun sendTrack(json: String): Boolean {
    val size = CarLyricsState.textScale
    if (json == packet && size == textScale) return true
    val adjusted = try {
      val root = JSONObject(json)
      generation++
      root.put("generation", generation)
      root.optJSONObject("settings")?.let {
        it.put("font_scale", (it.optDouble("font_scale", 1.0) * size).coerceIn(0.5, 2.0))
        // The car's layout: lines across the whole width, closer together (this fork's Rust setting).
        it.put("compact", true)
      }
      root.toString()
    } catch (error: Exception) {
      Log.w(TAG, "Bad Rust packet", error)
      return false
    }
    if (!rust.setTrack(adjusted)) return fail("track") ?: false
    packet = json
    textScale = size
    sentPlayback = null
    following = true
    return true
  }

  /** The song clock, in Rust's clock: the snapshot's position, at the moment it arrived. */
  private fun sendPlayback(playback: CarPlayback, nowMs: Long) {
    val previous = sentPlayback
    if (previous === playback) return
    val nativeMs = RustSurfaceRenderer.nowMs() - (SystemClock.elapsedRealtime() - playback.receivedAtMs)
    // A seek (the position somewhere the clock did not run to) jumps instead of gliding.
    val snap = previous == null || abs(playback.positionMs - previous.positionAt(playback.receivedAtMs)) > SNAP_MS
    rust.setAnchor(generation, ++sequence, playback.positionMs.toDouble(), nativeMs, playback.playing, snap)
    sentPlayback = playback
  }

  /** The newest frame Rust finished. The one before it is let go only once replaced. */
  @RequiresApi(Build.VERSION_CODES.Q)
  private fun takeFrame() {
    val next = try { reader?.acquireLatestImage() } catch (_: Exception) { null } ?: return
    val buffer = next.hardwareBuffer
    val bitmap = buffer?.let { Bitmap.wrapHardwareBuffer(it, ColorSpace.get(ColorSpace.Named.SRGB)) }
    buffer?.close()
    if (bitmap == null) {
      next.close()
      return
    }
    image?.close()
    image = next
    frame = bitmap
  }

  /** After the first tap on a line: how to jump there (Rust has no line highlight to show it). */
  private fun drawHint(canvas: Canvas, rect: RectF, nowMs: Long) {
    if (nowMs - markedAtMs >= MARK_MS) return
    hintPaint.textSize = rect.height() * 0.06f
    val text = "Tap the line again to jump there"
    canvas.drawText(text, rect.left + (rect.width() - hintPaint.measureText(text)) / 2f, rect.bottom - hintPaint.textSize * 0.8f, hintPaint)
  }

  fun scrollBy(fingerDy: Float, nowMs: Long) {
    lastTouchMs = nowMs
    if (following) { rust.setFollowing(false); following = false }
    rust.scrollBy(-fingerDy / scale.toDouble())
  }

  fun fling(fingerVelocityY: Float, nowMs: Long) {
    lastTouchMs = nowMs
    if (rust.fling(-fingerVelocityY / scale / 1000.0)) following = true
  }

  fun lineAt(x: Float, y: Float): Int {
    if (!rect.contains(x, y)) return -1
    return rust.hitTest(((x - rect.left) / scale).toDouble(), ((y - rect.top) / scale).toDouble())
  }

  fun markLine(nowMs: Long) {
    markedAtMs = nowMs
    lastTouchMs = nowMs
  }

  fun follow() {
    markedAtMs = 0L
    rust.setFollowing(true)
    following = true
  }

  /** Scrolled away from the song by hand. */
  val browsing get() = !following

  /**
   * The topmost line on screen: the line under a point a little below the
   * list's top (a line cut off at the top edge does not count when the next
   * one is clearly there), looking further down past gaps between lines.
   */
  fun topLine(): Int {
    if (rect.isEmpty) return -1
    val x = rect.left + rect.width() * 0.3f
    var y = rect.top + rect.height() * 0.08f
    while (y < rect.top + rect.height() * 0.5f) {
      val line = lineAt(x, y)
      if (line >= 0) return line
      y += 8f * scale
    }
    return -1
  }

  private fun fail(what: String): Boolean? {
    failures++
    // Try again shortly, and less often if it keeps failing.
    val waitMs = RETRY_MS * failures.coerceAtMost(5)
    retryAtMs = SystemClock.elapsedRealtime() + waitMs
    Log.w(TAG, "Rust renderer failed ($what, $failures in a row): the car draws the lyrics itself, Rust again in $waitMs ms")
    releaseReader()
    return null
  }

  private fun releaseReader() {
    rust.detach()
    frame = null
    image?.close()
    image = null
    reader?.close()
    reader = null
    readerWidth = 0
    readerHeight = 0
  }

  fun release() {
    releaseReader()
    packet = ""
    drawing = false
    // A new car surface gets a fresh start.
    failures = 0
    retryAtMs = 0L
  }

  private companion object {
    const val TAG = "KineSyncAndroidAuto"
    /** The car screen's height in Rust's units: smaller is bigger text (the car is read from further away). */
    const val LOGICAL_SCREEN_HEIGHT = 320f
    /** Narrower than this share of the car screen is split screen. */
    const val SPLIT_WIDTH_SHARE = 0.8f
    /** A car screen at least this much wider than tall is a full screen. */
    const val WIDE_SCREEN_RATIO = 1.45f
    /** Split screen's text size against full screen's. */
    const val SPLIT_TEXT_SHARE = 0.8f
    const val MIN_SCALE = 0.5f
    /** One car frame ahead: the Rust frame started now is shown at the next car frame. */
    const val FRAME_AHEAD_MS = 16.0
    /** Scrolled away: follow the song again after this long without touch (the jump to the top line comes first, CarLyricsSurface). */
    const val FOLLOW_AFTER_MS = 5000L
    const val MARK_MS = 3000L
    const val SNAP_MS = 1000L
    const val RETRY_MS = 2000L
    const val RESIZE_SETTLE_MS = 300L
  }
}

/**
 * The car screen's renderer: CanvasLyricsRenderer for the background, the
 * song row and messages, with the lyric lines from the Rust renderer
 * (CarRustLyrics), and the canvas lines whenever Rust cannot draw them.
 */
class CarRustLyricsRenderer(context: Context) : CarLyricsRenderer {
  private val canvasRenderer = CanvasLyricsRenderer(context)
  private val rust = CarRustLyrics(context).also { canvasRenderer.layer = it }

  override fun draw(surface: Surface, width: Int, height: Int, area: Rect, lyrics: CarLyricsData, playback: CarPlayback, artwork: String, nowMs: Long) =
    canvasRenderer.draw(surface, width, height, area, lyrics, playback, artwork, nowMs)

  override fun frameIntervalMs() = canvasRenderer.frameIntervalMs()

  override fun scrollBy(dy: Float, nowMs: Long) = if (rust.drawing) rust.scrollBy(dy, nowMs) else canvasRenderer.scrollBy(dy, nowMs)
  override fun fling(velocityY: Float, nowMs: Long) = if (rust.drawing) rust.fling(velocityY, nowMs) else canvasRenderer.fling(velocityY, nowMs)
  override fun lineAt(x: Float, y: Float) = if (rust.drawing) rust.lineAt(x, y) else canvasRenderer.lineAt(x, y)
  override fun markLine(index: Int, nowMs: Long) = if (rust.drawing) rust.markLine(nowMs) else canvasRenderer.markLine(index, nowMs)
  override fun follow() { rust.follow(); canvasRenderer.follow() }
  override fun isBrowsing() = if (rust.drawing) rust.browsing else canvasRenderer.isBrowsing()
  override fun topLine() = if (rust.drawing) rust.topLine() else canvasRenderer.topLine()

  override fun release() {
    rust.release()
    canvasRenderer.release()
  }
}
