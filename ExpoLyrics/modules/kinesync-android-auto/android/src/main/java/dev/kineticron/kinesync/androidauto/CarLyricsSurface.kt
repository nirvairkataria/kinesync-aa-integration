package dev.kineticron.kinesync.androidauto

import android.graphics.Rect
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.Surface
import androidx.car.app.SurfaceCallback
import androidx.car.app.SurfaceContainer

/** Draws the lyrics on the car screen. The placeholder is CanvasLyricsRenderer; the Rust renderer will be another. */
interface CarLyricsRenderer {
  /**
   * Draw one frame of `lyrics` at the song position `playback` gives for
   * `nowMs`, inside `area` (the part of the screen not covered by Android
   * Auto's own controls), over the cover art `artwork` (an http(s) URL or a
   * data: URI, empty for none). Returns true while it needs the next frame.
   */
  fun draw(surface: Surface, width: Int, height: Int, area: Rect, lyrics: CarLyricsData, playback: CarPlayback, artwork: String, nowMs: Long): Boolean
  fun release()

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
 * The car screen's drawing surface, from Android Auto, and the frame loop:
 * about 60 frames a second while the song plays and the screen is showing,
 * one frame when something changes otherwise. All on the main thread.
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
  private var surface: Surface? = null
  private var width = 0
  private var height = 0
  private var visibleArea: Rect? = null
  private var stableArea: Rect? = null
  private var latestArea: Rect? = null
  /** When the drawing area last changed, and the full screen's area (the largest seen). */
  private var areaAt = 0L
  private var fullArea: Rect? = null
  /** After a burst of area changes: ask Android Auto to refresh the screen (LyricsScreen invalidates its template). */
  var onAreaBurst: (() -> Unit)? = null
  /** Register this surface with Android Auto again (LyricsScreen), so it resends the current area. */
  var onReRegister: (() -> Unit)? = null
  private var reRegisteredAt = 0L
  private var visible = false
  private var scheduled = false
  private var lastFrameAt = 0L
  private val frame = Runnable { doFrame() }

  override fun onSurfaceAvailable(container: SurfaceContainer) = onMain {
    Log.i(TAG, "Surface ${container.width}x${container.height} (was ${width}x$height)")
    // A new size (split screen to full screen and back): the old areas no longer
    // fit it, so draw on the whole surface until Android Auto sends new ones.
    if (container.width != width || container.height != height) {
      visibleArea = null
      stableArea = null
      latestArea = null
      fullArea = null
    }
    surface = container.surface
    width = container.width
    height = container.height
    requestFrame()
  }

  override fun onVisibleAreaChanged(area: Rect) = onMain {
    visibleArea = Rect(area)
    areaChanged(area, "Visible")
  }

  /**
   * The latest area Android Auto sends is used. Its messages are not always
   * right (seen in its logs and a screen recording): it sends the same burst,
   * the full screen's area then the split-screen card's in the same instant,
   * both when going to split screen and when the card is tapped to go full
   * screen, and in the second case corrects it only about ten seconds later.
   * Two things help with that: after a burst it is asked to refresh the
   * screen (onAreaBurst), and a touch outside the card proves the screen is
   * full (see touchedAt).
   */
  private fun areaChanged(area: Rect, kind: String) {
    val now = SystemClock.uptimeMillis()
    val inBurst = now - areaAt <= AREA_BURST_MS
    areaAt = now
    // Just after a touch proved the screen full and the screen was registered
    // again: a smaller area then is Android Auto repeating its mistake.
    val full = fullArea
    if (full != null && latestArea == full && area != full && now - reRegisteredAt <= RE_REGISTER_TRUST_MS) {
      Log.i(TAG, "$kind area $area on ${width}x$height right after registering again: kept $full")
      return
    }
    latestArea = Rect(area)
    // The full screen: the largest area seen on this surface.
    if (full == null || area.width().toLong() * area.height() > full.width().toLong() * full.height()) fullArea = Rect(area)
    Log.i(TAG, "$kind area $area on ${width}x$height")
    if (inBurst && area != fullArea) {
      main.removeCallbacks(nudge)
      main.postDelayed(nudge, NUDGE_MS)
    }
    requestFrame()
  }

  private var lastNudgeAt = 0L
  private val nudge = Runnable {
    // At most one every few seconds, in case the refresh itself brings another burst.
    val now = SystemClock.uptimeMillis()
    if (now - lastNudgeAt < NUDGE_GAP_MS) return@Runnable
    lastNudgeAt = now
    Log.i(TAG, "Area burst: asking Android Auto to refresh the screen")
    onAreaBurst?.invoke()
  }

  /**
   * A touch at (x, y): Android Auto only passes the app touches on its part
   * of the screen, so one outside the area in use (left of the split-screen
   * card, say) means the screen is really full. Returns true when that
   * changed the area, and the touch should do nothing else.
   */
  private fun touchedAt(x: Float, y: Float): Boolean {
    val area = latestArea ?: return false
    val full = fullArea ?: return false
    if (area == full || area.contains(x.toInt(), y.toInt()) || !full.contains(x.toInt(), y.toInt())) return false
    Log.i(TAG, "Touch at $x,$y outside $area: the screen is full, using $full")
    latestArea = Rect(full)
    // Android Auto still thinks the card's area is in use, so going back to split
    // screen would send nothing. Registering the screen again (as reopening the app
    // does) makes it send the current area afresh, so both agree from here.
    reRegisteredAt = SystemClock.uptimeMillis()
    onReRegister?.invoke()
    requestFrame()
    return true
  }

  // Touch, as Android Auto passes it to a navigation app's screen (a map's pan and taps).
  override fun onScroll(distanceX: Float, distanceY: Float) = onMain {
    // distanceY is how far the content scrolled up: the lyrics follow the finger.
    renderer.scrollBy(-distanceY, SystemClock.elapsedRealtime())
    requestFrame()
  }

  override fun onFling(velocityX: Float, velocityY: Float) = onMain {
    renderer.fling(velocityY, SystemClock.elapsedRealtime())
    requestFrame()
  }

  /**
   * A tap marks a line (it lights up); tapping it again within a few seconds
   * jumps the song there. Android Auto reports only finished taps (no press
   * length), so the second tap stands in for a long press against bumps in
   * the road. It need not be quick: a fast double tap on a navigation screen
   * can reach the app as a zoom instead (the map gesture), which counts too.
   */
  override fun onClick(x: Float, y: Float) = onMain {
    if (touchedAt(x, y)) return@onMain
    val line = renderer.lineAt(x, y)
    Log.i(TAG, "Tap at $x,$y on line $line")
    tapLine(line)
  }

  override fun onScale(focusX: Float, focusY: Float, scaleFactor: Float) = onMain {
    if (touchedAt(focusX, focusY)) return@onMain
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
      onLineDoubleTapped?.invoke(line)
    } else {
      lastTapLine = line
      lastTapAt = now
      renderer.markLine(line, now)
    }
    requestFrame()
  }

  override fun onStableAreaChanged(area: Rect) = onMain {
    stableArea = Rect(area)
    areaChanged(area, "Stable")
  }

  override fun onSurfaceDestroyed(container: SurfaceContainer) = onMain {
    surface = null
    renderer.release()
  }

  fun setVisible(value: Boolean) {
    visible = value
    if (value) requestFrame()
  }

  fun requestFrame() {
    if (scheduled || !visible || surface == null) return
    scheduled = true
    val wait = (lastFrameAt + FRAME_MS - SystemClock.uptimeMillis()).coerceIn(0L, FRAME_MS)
    main.postDelayed(frame, wait)
  }

  private fun doFrame() {
    scheduled = false
    val target = surface ?: return
    if (!visible || width <= 0 || height <= 0) return
    lastFrameAt = SystemClock.uptimeMillis()
    val whole = Rect(0, 0, width, height)
    // An area that does not fit the surface is from its previous size.
    val area = listOfNotNull(latestArea, visibleArea, stableArea).firstOrNull { !it.isEmpty && whole.contains(it) } ?: whole
    val again = try {
      renderer.draw(target, width, height, area, CarLyricsState.lyrics, CarLyricsState.playback, CarLyricsState.artwork, SystemClock.elapsedRealtime())
    } catch (error: Exception) {
      Log.w("KineSyncAndroidAuto", "Car lyrics frame failed", error)
      false
    }
    if (again) requestFrame()
  }

  fun release() {
    main.removeCallbacks(frame)
    scheduled = false
    surface = null
    renderer.release()
  }

  private companion object {
    const val FRAME_MS = 16L
    /** How long a marked line waits for the tap that jumps to it (the renderer keeps it lit as long). */
    const val CONFIRM_MS = 3000L
    const val AREA_BURST_MS = 150L
    const val NUDGE_MS = 300L
    const val NUDGE_GAP_MS = 3000L
    const val RE_REGISTER_TRUST_MS = 1000L
    const val TAG = "KineSyncAndroidAuto"
  }

  private fun onMain(work: () -> Unit) {
    if (Looper.myLooper() == Looper.getMainLooper()) work() else main.post(work)
  }
}
