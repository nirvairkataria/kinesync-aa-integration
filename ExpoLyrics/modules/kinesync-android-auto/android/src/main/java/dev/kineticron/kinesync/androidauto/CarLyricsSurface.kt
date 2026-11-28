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
    scheduleFrame()
  }

  override fun onFling(velocityX: Float, velocityY: Float) = onRender {
    renderer.fling(velocityY, SystemClock.elapsedRealtime())
    scheduleFrame()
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
    lastFrameAt = SystemClock.uptimeMillis()
    whole.set(0, 0, width, height)
    // An area that does not fit the surface is from its previous size.
    val area = fitting(latestArea) ?: fitting(visibleArea) ?: fitting(stableArea) ?: whole
    val again = try {
      renderer.draw(target, width, height, area, CarLyricsState.lyrics, CarLyricsState.playback, CarLyricsState.artwork, SystemClock.elapsedRealtime())
    } catch (error: Exception) {
      Log.w("KineSyncAndroidAuto", "Car lyrics frame failed", error)
      false
    }
    if (again) scheduleFrame()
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
    /** Areas this soon after KineSync's own template refresh are its echo. */
    const val REFRESH_ECHO_MS = 1500L
    const val TAG = "KineSyncAndroidAuto"
  }

  /** The whole surface, reused between frames. */
  private val whole = Rect()
  private fun fitting(area: Rect?) = area?.takeIf { !it.isEmpty && whole.contains(it) }

  private fun onRender(work: () -> Unit) {
    if (Looper.myLooper() == thread.looper) work() else render.post(work)
  }
}
