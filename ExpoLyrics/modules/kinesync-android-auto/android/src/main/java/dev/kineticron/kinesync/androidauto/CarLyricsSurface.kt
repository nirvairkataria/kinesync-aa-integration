package dev.kineticron.kinesync.androidauto

import android.graphics.Rect
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.Process
import android.os.SystemClock
import android.util.Log
import android.view.Surface
import androidx.car.app.SurfaceCallback
import androidx.car.app.SurfaceContainer

/** Draws the lyrics on the car screen: CarRustLyricsRenderer (Rust lines over CanvasLyricsRenderer's background and song row). */
interface CarLyricsRenderer {
  /**
   * Draw one frame of `lyrics` at the song position `playback` gives for
   * `nowMs`, inside `area` (the part of the screen not covered by Android
   * Auto's own controls), over the cover art `artwork` (an http(s) URL or a
   * data: URI, empty for none). Returns true while it needs the next frame.
   */
  fun draw(surface: Surface, width: Int, height: Int, area: Rect, lyrics: CarLyricsData, playback: CarPlayback, artwork: String, nowMs: Long): Boolean
  fun release()

  /** How long to wait between frames while it needs them: 16 ms is about 60 frames a second. */
  fun frameIntervalMs(): Long = 16L

  // Touch on the car screen (optional for a renderer).
  /** The finger moved the lyrics by `dy` pixels (down is positive). */
  fun scrollBy(dy: Float, nowMs: Long) {}
  /** The finger let go moving at `velocityY` pixels a second. */
  fun fling(velocityY: Float, nowMs: Long) {}
  /** The lyric line drawn at (x, y) in the last frame, -1 for none. */
  fun lineAt(x: Float, y: Float): Int = -1
  /** Highlight a tapped line briefly (the first of a double tap). */
  fun markLine(index: Int, nowMs: Long) {}
  /** Stop scrolling and follow the song again (after a jump). */
  fun follow() {}
  /** Whether the lyrics are scrolled away from the song by hand (not following it). */
  fun isBrowsing(): Boolean = false
  /** The topmost lyric line on screen in the last frame, -1 for none. */
  fun topLine(): Int = -1
}

/**
 * Draws the lyric lines inside `rect`, the list's place under the song row,
 * for CanvasLyricsRenderer (which draws the background and the song row).
 * Returns whether it needs the next frame, or null when it cannot draw these
 * lyrics: the canvas renderer then draws them itself.
 */
interface CarLyricsLayer {
  fun draw(canvas: android.graphics.Canvas, rect: android.graphics.RectF, lyrics: CarLyricsData, playback: CarPlayback, nowMs: Long): Boolean?
}

/**
 * The car screen's drawing surface, from Android Auto, and the frame loop:
 * about 60 frames a second while the song plays and the screen is showing,
 * one frame when something changes otherwise.
 *
 * All of it runs on a thread of its own ("KineSyncCarRender"), not the main
 * thread: the phone app's UI, the Spotify web view and JS calls run there,
 * and a busy moment in them used to hold up car frames (lag). Callbacks that
 * need the main thread (the template, toasts) are posted back to it.
 *
 * The loop runs on its own timer, not the phone's Choreographer: that follows
 * the phone's display, which stops while the phone's screen is off, and the
 * car screen is a separate display anyway.
 */
class CarLyricsSurface(private val renderer: CarLyricsRenderer) : SurfaceCallback {
  /** A line double-tapped: jump the song there. */
  var onLineDoubleTapped: ((Int) -> Unit)? = null
  /** Any tap on the lyrics, on the main thread (the screen brings its buttons back). */
  var onTapped: (() -> Unit)? = null
  private var lastTapLine = -1
  private var lastTapAt = 0L
  private val main = Handler(Looper.getMainLooper())
  private val thread = HandlerThread("KineSyncCarRender", Process.THREAD_PRIORITY_DISPLAY).apply { start() }
  private val render = Handler(thread.looper)
  private var surface: Surface? = null
  private var width = 0
  private var height = 0
  private var visibleArea: Rect? = null
  private var stableArea: Rect? = null
  private var latestArea: Rect? = null
  private var visible = false
  private var scheduled = false
  private var lastFrameAt = 0L
  private val frame = Runnable { doFrame() }

  override fun onSurfaceAvailable(container: SurfaceContainer) = onRender {
    Log.i(TAG, "Surface ${container.width}x${container.height} (was ${width}x$height)")
    // A new size (split screen to full screen and back): the old areas no longer
    // fit it, so draw on the whole surface until Android Auto sends new ones.
    if (container.width != width || container.height != height) {
      visibleArea = null
      stableArea = null
      latestArea = null
    }
    surface = container.surface
    width = container.width
    height = container.height
    scheduleFrame()
  }

  override fun onVisibleAreaChanged(area: Rect) = onRender {
    visibleArea = Rect(area)
    areaChanged(area, "Visible")
  }

  /**
   * The latest area Android Auto sends is used. Its messages are not always
   * right (seen in its logs and a screen recording): it sends the same burst,
   * the full screen's area then the split-screen card's in the same instant,
   * both when going to split screen and when the card is tapped to go full
   * screen, and in the second case corrects it only about ten seconds later.
   * The area is never overridden from touches (that left Android Auto out of
   * step), but areas echoed back right after KineSync refreshed its own
   * template (the play/pause button) are kept out: they are not a layout
   * change, and the burst could shrink the full screen's layout.
   */
  private fun areaChanged(area: Rect, kind: String) {
    if (SystemClock.uptimeMillis() - refreshedAt < REFRESH_ECHO_MS) {
      Log.i(TAG, "$kind area $area right after a template refresh: kept $latestArea")
      return
    }
    latestArea = Rect(area)
    Log.i(TAG, "$kind area $area on ${width}x$height")
    scheduleFrame()
  }

  /** When KineSync last refreshed its template (LyricsScreen), from any thread. */
  @Volatile private var refreshedAt = 0L
  fun templateRefreshed() { refreshedAt = SystemClock.uptimeMillis() }

  // Touch, as Android Auto passes it to a navigation app's screen (a map's pan and taps).
  override fun onScroll(distanceX: Float, distanceY: Float) = onRender {
    // distanceY is how far the content scrolled up: the lyrics follow the finger.
    renderer.scrollBy(-distanceY, SystemClock.elapsedRealtime())
    jumpWhenSettled(SETTLE_MS)
    scheduleFrame()
  }

  override fun onFling(velocityX: Float, velocityY: Float) = onRender {
    renderer.fling(velocityY, SystemClock.elapsedRealtime())
    // A fling carries on for a moment after the finger leaves.
    jumpWhenSettled(SETTLE_MS + FLING_MS)
    scheduleFrame()
  }

  /**
   * Scrolling picks the place in the song: once the lyrics have rested for a
   * moment after the last scroll (a double tap is hard to hit on a car
   * screen), the song jumps to the topmost line on screen and the lyrics
   * follow it from there. Scrolled back to where the song is (following
   * again), nothing happens.
   */
  private val settled = Runnable {
    if (!renderer.isBrowsing()) return@Runnable
    val line = renderer.topLine()
    Log.i(TAG, "Scrolled and rested: jump to line $line")
    if (line < 0) return@Runnable
    lastTapLine = -1
    renderer.follow()
    main.post { onLineDoubleTapped?.invoke(line) }
    scheduleFrame()
  }

  private fun jumpWhenSettled(delayMs: Long) {
    render.removeCallbacks(settled)
    render.postDelayed(settled, delayMs)
  }

  /**
   * A tap marks a line (it lights up); tapping it again within a few seconds
   * jumps the song there. Android Auto reports only finished taps (no press
   * length), so the second tap stands in for a long press against bumps in
   * the road. It need not be quick: a fast double tap on a navigation screen
   * can reach the app as a zoom instead (the map gesture), which counts too.
   */
  override fun onClick(x: Float, y: Float) = onRender {
    val line = renderer.lineAt(x, y)
    Log.i(TAG, "Tap at $x,$y on line $line")
    main.post { onTapped?.invoke() }
    tapLine(line)
  }

  override fun onScale(focusX: Float, focusY: Float, scaleFactor: Float) = onRender {
    val line = renderer.lineAt(focusX, focusY)
    Log.i(TAG, "Zoom $scaleFactor at $focusX,$focusY on line $line")
    // Only as the second tap on a marked line: a zoom never marks one.
    if (line >= 0 && line == lastTapLine && SystemClock.elapsedRealtime() - lastTapAt <= CONFIRM_MS) tapLine(line)
  }

  private fun tapLine(line: Int) {
    if (line < 0) return
    val now = SystemClock.elapsedRealtime()
    if (line == lastTapLine && now - lastTapAt <= CONFIRM_MS) {
      lastTapLine = -1
      renderer.follow()
      main.post { onLineDoubleTapped?.invoke(line) }
    } else {
      lastTapLine = line
      lastTapAt = now
      renderer.markLine(line, now)
    }
    scheduleFrame()
  }

  override fun onStableAreaChanged(area: Rect) = onRender {
    stableArea = Rect(area)
    areaChanged(area, "Stable")
  }

  override fun onSurfaceDestroyed(container: SurfaceContainer) = onRender {
    surface = null
    renderer.release()
  }

  fun setVisible(value: Boolean) = onRender {
    visible = value
    if (value) scheduleFrame()
  }

  /** Draw a frame soon (from any thread). */
  fun requestFrame() = onRender { scheduleFrame() }

  private fun scheduleFrame() {
    if (scheduled || !visible || surface == null) return
    scheduled = true
    val interval = renderer.frameIntervalMs()
    val wait = (lastFrameAt + interval - SystemClock.uptimeMillis()).coerceIn(0L, interval)
    render.postDelayed(frame, wait)
  }

  private fun doFrame() {
    scheduled = false
    val target = surface ?: return
    if (!visible || width <= 0 || height <= 0) return
    val started = SystemClock.uptimeMillis()
    lastFrameAt = started
    // Motion is drawn for the frame's place on a steady grid, not for whenever
    // this run happened to start: a frame that runs a few ms late would
    // otherwise move too far, and the next too little (microstutter).
    val interval = renderer.frameIntervalMs()
    val now = SystemClock.elapsedRealtime()
    val planned = lastPlannedMs + interval
    val frameMs = if (lastPlannedMs > 0 && now >= planned && now - planned < interval) planned else now
    lastPlannedMs = frameMs
    whole.set(0, 0, width, height)
    // An area that does not fit the surface is from its previous size.
    val area = fitting(latestArea) ?: fitting(visibleArea) ?: fitting(stableArea) ?: whole
    val again = try {
      renderer.draw(target, width, height, area, CarLyricsState.lyrics, CarLyricsState.playback, CarLyricsState.artwork, frameMs)
    } catch (error: Exception) {
      Log.w("KineSyncAndroidAuto", "Car lyrics frame failed", error)
      false
    }
    stats.frame(started, SystemClock.uptimeMillis(), interval)
    if (again) scheduleFrame() else lastPlannedMs = 0L
  }

  /** The planned time of the last frame (SystemClock.elapsedRealtime), 0 when the loop rested. */
  private var lastPlannedMs = 0L
  private val stats = FrameStats()

  /**
   * Every few seconds of drawing, a line in the log: the frame rate, frames
   * that came late, and how long a frame takes to draw (adb logcat -s
   * KineSyncAndroidAuto). Android Auto's own video stream to the car can be
   * slower (often 30 frames a second): that limits what the car shows.
   */
  private class FrameStats {
    private var since = 0L
    private var last = 0L
    private var frames = 0
    private var late = 0
    private var drawTotal = 0L
    private var drawMax = 0L

    fun frame(started: Long, finished: Long, interval: Long) {
      if (since == 0L || started - last > 1000) { since = started; frames = 0; late = 0; drawTotal = 0; drawMax = 0 }
      else if (started - last > interval * 3 / 2) late++
      last = started
      frames++
      val drawn = finished - started
      drawTotal += drawn
      if (drawn > drawMax) drawMax = drawn
      val span = finished - since
      if (span >= REPORT_MS) {
        Log.i(TAG, "Car screen: %.1f fps, %d late, draw %.1f ms (max %d ms)".format(frames * 1000f / span, late, drawTotal.toFloat() / frames, drawMax))
        since = finished; frames = 0; late = 0; drawTotal = 0; drawMax = 0
      }
    }
  }

  fun release() = onRender {
    render.removeCallbacks(frame)
    scheduled = false
    surface = null
    renderer.release()
    thread.quitSafely()
  }

  private companion object {
    /** How long a marked line waits for the tap that jumps to it (the renderer keeps it lit as long). */
    const val CONFIRM_MS = 3000L
    /** How long the lyrics rest after scrolling before the song jumps to the top line. */
    const val SETTLE_MS = 750L
    /** A fling's extra time to come to rest. */
    const val FLING_MS = 1000L
    /** Areas this soon after KineSync's own template refresh are its echo. */
    const val REFRESH_ECHO_MS = 1500L
    const val TAG = "KineSyncAndroidAuto"
    const val REPORT_MS = 5000L
  }

  /** The whole surface, reused between frames. */
  private val whole = Rect()
  private fun fitting(area: Rect?) = area?.takeIf { !it.isEmpty && whole.contains(it) }

  private fun onRender(work: () -> Unit) {
    if (Looper.myLooper() == thread.looper) work() else render.post(work)
  }
}
