package dev.kineticron.kinesync.androidauto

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

  /** The car screen: redraw (and refresh its buttons) when something changes. */
  private val listeners = CopyOnWriteArraySet<() -> Unit>()
  private val apps = CopyOnWriteArraySet<AppBridge>()

  fun addListener(listener: () -> Unit) { listeners.add(listener) }
  fun removeListener(listener: () -> Unit) { listeners.remove(listener) }
  /** Redraw the car screen: something it shows changed (a snapshot, or the cover finished loading). */
  fun changed() = listeners.forEach { it() }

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

  fun updateArtwork(uri: String) {
    if (uri == artwork) return
    artwork = uri
    changed()
  }

  fun setCarConnected(connected: Boolean) {
    if (carConnected == connected) return
    carConnected = connected
    apps.forEach { it.onCarConnectionChanged(connected) }
    changed()
  }

  fun sendTransport(command: String, positionMs: Long? = null) {
    apps.forEach { it.onTransportCommand(command, positionMs) }
  }

  private const val TAG = "KineSyncAndroidAuto"
}
