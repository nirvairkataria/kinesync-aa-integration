package dev.kineticron.kinesync.androidauto

import android.content.Context
import android.os.SystemClock
import android.util.Log
import java.util.concurrent.CopyOnWriteArraySet

/**
 * What the car screen shows, shared between KineSync's JS (through
 * KineSyncAndroidAutoModule) and the car screen (KineSyncCarAppService): the
 * latest lyrics and playback snapshots, whether a car is connected, and the
 * car's buttons going back to the app.
 */
object CarLyricsState {
  /** The app side: told when a car connects or disconnects, and of the car's buttons. */
  interface AppBridge {
    fun onCarConnectionChanged(connected: Boolean)
    /** KineSync's car screen came to the front of the car display, or another app (Waze, say) took it. */
    fun onCarScreenChanged(showing: Boolean)
    fun onTransportCommand(command: String, positionMs: Long?)
  }

  @Volatile var lyrics: CarLyricsData = CarLyricsData.EMPTY
    private set
  @Volatile var playback: CarPlayback = CarPlayback.EMPTY
    private set
  /** The cover art (http(s) URL or data: URI) for the car's blurred background; empty for none. */
  @Volatile var artwork = ""
    private set
  @Volatile var carConnected = false
    private set
  /** Whether the car display shows KineSync's lyrics now (not another app in front of them). */
  @Volatile var carShowing = false
    private set

  /** The car's text size, picked with its text size button: an index into TEXT_SCALES, kept between drives. */
  @Volatile var textSize = 0
    private set
  val textScale get() = TEXT_SCALES[textSize.coerceIn(0, TEXT_SCALES.size - 1)]

  fun loadTextSize(context: Context) {
    textSize = prefs(context).getInt(KEY_TEXT_SIZE, 0).coerceIn(0, TEXT_SCALES.size - 1)
  }

  /** The next size, round to the first after the largest. */
  fun cycleTextSize(context: Context) {
    textSize = (textSize + 1) % TEXT_SCALES.size
    prefs(context).edit().putInt(KEY_TEXT_SIZE, textSize).apply()
    changed()
  }

  private fun prefs(context: Context) = context.getSharedPreferences("kinesync_android_auto", Context.MODE_PRIVATE)

  /** The car screen: redraw (and refresh its buttons) when something changes. */
  private val listeners = CopyOnWriteArraySet<() -> Unit>()
  private val apps = CopyOnWriteArraySet<AppBridge>()

  fun addListener(listener: () -> Unit) { listeners.add(listener) }
  fun removeListener(listener: () -> Unit) { listeners.remove(listener) }
  /** Redraw the car screen: something it shows changed (a snapshot, or the cover finished loading). */
  fun changed() = listeners.forEach { it() }

  /** Whether KineSync's phone app (its JS) is running and feeding the car. */
  val appRunning get() = apps.isNotEmpty()

  fun attachApp(app: AppBridge) { apps.add(app) }
  fun detachApp(app: AppBridge) { apps.remove(app) }

  fun updateLyrics(json: String) {
    lyrics = try { CarLyricsData.parse(json) } catch (error: Exception) { Log.w(TAG, "Bad lyrics snapshot", error); return }
    changed()
  }

  fun updatePlayback(json: String) {
    playback = try { CarPlayback.parse(json, SystemClock.elapsedRealtime()) } catch (error: Exception) { Log.w(TAG, "Bad playback snapshot", error); return }
    changed()
  }

  /** After the car seeks: show the new position straight away, before the next snapshot confirms it. */
  fun previewSeek(positionMs: Long) {
    playback = playback.copy(positionMs = positionMs, receivedAtMs = SystemClock.elapsedRealtime())
    changed()
  }

  /** What the car shows before the phone app's first snapshot (while it starts, say). */
  fun showStatus(status: String) {
    if (playback.hasTrack) return
    playback = playback.copy(status = status)
    changed()
  }

  fun updateArtwork(uri: String) {
    if (uri == artwork) return
    artwork = uri
    changed()
  }

  fun setCarConnected(connected: Boolean) {
    if (carConnected == connected) return
    carConnected = connected
    if (!connected) setCarShowing(false)
    apps.forEach { it.onCarConnectionChanged(connected) }
    changed()
  }

  fun setCarShowing(showing: Boolean) {
    if (carShowing == showing) return
    carShowing = showing
    apps.forEach { it.onCarScreenChanged(showing) }
  }

  fun sendTransport(command: String, positionMs: Long? = null) {
    apps.forEach { it.onTransportCommand(command, positionMs) }
  }

  private const val TAG = "KineSyncAndroidAuto"
  private const val KEY_TEXT_SIZE = "textSize"
  private val TEXT_SCALES = floatArrayOf(1f, 1.2f, 1.4f, 0.85f)
}
