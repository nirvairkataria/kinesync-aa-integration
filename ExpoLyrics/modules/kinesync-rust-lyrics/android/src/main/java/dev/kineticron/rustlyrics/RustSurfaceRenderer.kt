package dev.kineticron.rustlyrics

import android.content.Context
import android.os.Looper
import android.view.Surface
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * The Rust lyrics renderer on a plain Surface, for this fork's Android Auto car
 * screen (modules/kinesync-android-auto). The phone's lyrics view
 * (KineSyncRustLyricsView, RustOwner) is unchanged.
 *
 * Every Rust call runs on RustOwner's shared worker thread, as the phone's do,
 * and each method waits for it, so a caller on another thread (the car's
 * render thread) can use it like a synchronous renderer. A call that cannot
 * finish in time counts as a failure, and the caller falls back.
 *
 * Positions and sizes are in logical units (pixels divided by `scale`), as
 * the phone's view passes them.
 */
class RustSurfaceRenderer(private val context: Context) {
  private var handle = 0L
  private val sample = FrameSample()
  private var track = ""

  /** Set when Rust failed: the caller should stop using it. */
  @Volatile var failed = false
    private set
  /** Whether the last frame wants the next one (motion still running). */
  @Volatile var animating = false
    private set

  /** Draw onto `surface` (width x height pixels). Returns false when Rust is unavailable. */
  fun attach(surface: Surface, width: Int, height: Int, scale: Float): Boolean = call(false, SETUP_TIMEOUT_MS) {
    if (handle != 0L) { RustBridge.destroy(handle); handle = 0L }
    // A new surface starts afresh: an earlier failure was about the old one.
    failed = false
    track = ""
    if (RustBridge.abiVersion() != ABI_VERSION) return@call fail()
    handle = RustBridge.create(surface, width.coerceIn(1, 8192), height.coerceIn(1, 8192), scale)
    if (handle == 0L) return@call fail()
    val fonts = RustOwner.loadFonts(context) ?: return@call fail()
    if (RustBridge.setFonts(handle, fonts.first, fonts.second) < 0) return@call fail()
    true
  }

  fun resize(width: Int, height: Int, scale: Float): Boolean = command { RustBridge.resize(it, width.coerceIn(1, 8192), height.coerceIn(1, 8192), scale) }

  /** The track packet (the phone's prepareRustTrack JSON). Unchanged packets are skipped. */
  fun setTrack(json: String): Boolean = call(false) {
    val h = handle
    if (h == 0L || failed) return@call false
    if (json == track) return@call true
    if (RustBridge.setTrack(h, json.toByteArray(Charsets.UTF_8)) < 0) return@call fail()
    track = json
    true
  }

  /** Where the song is: `positionMs` at `nativeMs` (nowMs's clock). */
  fun setAnchor(generation: Long, sequence: Long, positionMs: Double, nativeMs: Double, playing: Boolean, snap: Boolean): Boolean =
    command { RustBridge.setAnchor(it, generation, sequence, positionMs, nativeMs, nowMs(), playing, 1.0, snap) }

  fun setFollowing(following: Boolean): Boolean = command { RustBridge.setFollowing(it, following) }
  fun scrollBy(dyLogical: Double): Boolean = command { RustBridge.scrollBy(it, dyLogical) }

  /** Release a drag at `velocity` logical units per ms. Returns true when Rust took the follow back (near the line). */
  fun fling(velocityLogicalPerMs: Double): Boolean = call(false) {
    val h = handle
    if (h == 0L || failed) return@call false
    val result = RustBridge.fling(h, velocityLogicalPerMs, nowMs())
    if (result < 0) fail() else result == 1
  }

  /** The lyric row at a logical point, or -1. */
  fun hitTest(xLogical: Double, yLogical: Double): Int = call(-1) {
    val h = handle
    if (h == 0L || failed) -1 else RustBridge.hitTest(h, xLogical, yLogical).let { if (it < 0) -1 else it }
  }

  /** Draw the frame for `targetMs` (nowMs's clock). Returns true when a new frame was presented. */
  fun render(targetMs: Double): Boolean = call(false) {
    val h = handle
    if (h == 0L || failed) return@call false
    val sampled = nowMs()
    val status = RustBridge.render(h, maxOf(targetMs, sampled), sampled, 0.0)
    if (status < 0) return@call fail()
    if (!sample.read(h)) return@call fail()
    animating = sample.animating
    status == 0
  }

  /** Destroy the renderer before the Surface goes. */
  fun detach() {
    // The caller releases the Surface next: wait until Rust has let go of it.
    call(Unit, SETUP_TIMEOUT_MS) {
      if (handle != 0L) { RustBridge.destroy(handle); handle = 0L }
      track = ""
    }
  }

  private fun fail(): Boolean { failed = true; return false }

  private fun command(block: (Long) -> Int): Boolean = call(false) {
    val h = handle
    if (h == 0L || failed) false else if (block(h) < 0) fail() else true
  }

  private fun <T> call(fallback: T, timeoutMs: Long = CALL_TIMEOUT_MS, block: () -> T): T {
    if (Looper.myLooper() == RustOwner.worker.looper) return block()
    var result = fallback
    val done = CountDownLatch(1)
    RustOwner.worker.post {
      try { result = block() } catch (_: Throwable) { failed = true } finally { done.countDown() }
    }
    if (!done.await(timeoutMs, TimeUnit.MILLISECONDS)) { failed = true; return fallback }
    return result
  }

  companion object {
    private const val ABI_VERSION = 11
    private const val CALL_TIMEOUT_MS = 500L
    /** Creating and destroying a Vulkan surface can take a while (a size change). */
    private const val SETUP_TIMEOUT_MS = 5000L
    /** The clock Rust's anchors and frames use (CLOCK_MONOTONIC). */
    fun nowMs(): Double = RustBridge.nowMs()
  }
}
