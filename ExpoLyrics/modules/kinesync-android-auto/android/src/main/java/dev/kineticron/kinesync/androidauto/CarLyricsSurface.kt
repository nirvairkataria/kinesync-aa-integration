package dev.kineticron.kinesync.androidauto

import android.graphics.Rect
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.Choreographer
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
}

/**
 * The car screen's drawing surface, from Android Auto, and the frame loop:
 * every display frame while the song plays and the screen is showing, one
 * frame when something changes otherwise. All on the main thread.
 */
class CarLyricsSurface(private val renderer: CarLyricsRenderer) : SurfaceCallback, Choreographer.FrameCallback {
  private val main = Handler(Looper.getMainLooper())
  private var surface: Surface? = null
  private var width = 0
  private var height = 0
  private var visibleArea: Rect? = null
  private var stableArea: Rect? = null
  private var visible = false
  private var scheduled = false

  override fun onSurfaceAvailable(container: SurfaceContainer) = onMain {
    surface = container.surface
    width = container.width
    height = container.height
    requestFrame()
  }

  override fun onVisibleAreaChanged(area: Rect) = onMain { visibleArea = Rect(area); requestFrame() }

  override fun onStableAreaChanged(area: Rect) = onMain { stableArea = Rect(area); requestFrame() }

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
    Choreographer.getInstance().postFrameCallback(this)
  }

  override fun doFrame(frameTimeNanos: Long) {
    scheduled = false
    val target = surface ?: return
    if (!visible || width <= 0 || height <= 0) return
    val area = visibleArea ?: stableArea ?: Rect(0, 0, width, height)
    val again = try {
      renderer.draw(target, width, height, area, CarLyricsState.lyrics, CarLyricsState.playback, CarLyricsState.artwork, SystemClock.elapsedRealtime())
    } catch (error: Exception) {
      Log.w("KineSyncAndroidAuto", "Car lyrics frame failed", error)
      false
    }
    if (again) requestFrame()
  }

  fun release() {
    Choreographer.getInstance().removeFrameCallback(this)
    scheduled = false
    surface = null
    renderer.release()
  }

  private fun onMain(work: () -> Unit) {
    if (Looper.myLooper() == Looper.getMainLooper()) work() else main.post(work)
  }
}
