package dev.kineticron.kinesync.androidauto

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import java.util.concurrent.CopyOnWriteArraySet

/**
 * Process-wide meeting point between KineSync's JS runtime (through
 * [KineSyncAndroidAutoModule]) and Android Auto (through
 * [KineSyncLyricsBrowserService]). Both live in the KineSync app process.
 */
internal object CarLyricsState {
  fun interface Listener {
    fun onCarLyricsStateChanged()
  }

  /** Implemented by the Expo module while KineSync's JS runtime is alive. */
  interface AppBridge {
    fun onCarConnectionChanged(connected: Boolean)
    fun onTransportCommand(command: String, positionMs: Long?)
  }

  private val mainHandler = Handler(Looper.getMainLooper())
  private val listeners = CopyOnWriteArraySet<Listener>()

  /** Null until KineSync's JS publishes, and again after its runtime goes away. */
  @Volatile
  var playback: CarPlayback? = null
    private set

  @Volatile
  var lyrics: CarLyrics = CarLyrics.EMPTY
    private set

  @Volatile
  var carConnected: Boolean = false
    private set

  @Volatile
  private var appBridge: AppBridge? = null

  val isAppAttached: Boolean
    get() = appBridge != null

  fun now(): Long = SystemClock.elapsedRealtime()

  fun addListener(listener: Listener) {
    listeners.add(listener)
  }

  fun removeListener(listener: Listener) {
    listeners.remove(listener)
  }

  fun updatePlayback(json: String) {
    playback = CarLyricsTimeline.parsePlayback(json, now())
    notifyListeners()
  }

  fun updateLyrics(json: String) {
    lyrics = CarLyricsTimeline.parseLyrics(json)
    notifyListeners()
  }

  /** Lyrics only count when they belong to the track that is currently playing. */
  fun lyricsFor(track: CarTrack?): CarLyrics {
    val current = lyrics
    return if (track != null && current.trackId == track.id) current else CarLyrics.EMPTY
  }

  fun attachApp(bridge: AppBridge) {
    appBridge = bridge
    notifyListeners()
  }

  fun detachApp(bridge: AppBridge) {
    if (appBridge !== bridge) return
    appBridge = null
    playback = null
    lyrics = CarLyrics.EMPTY
    notifyListeners()
  }

  fun setCarConnected(connected: Boolean) {
    if (carConnected == connected) return
    carConnected = connected
    appBridge?.onCarConnectionChanged(connected)
    notifyListeners()
  }

  /** Forwards an Android Auto control to KineSync. Returns false when KineSync's JS is not running. */
  fun dispatchTransport(command: String, positionMs: Long? = null): Boolean {
    val bridge = appBridge ?: return false
    bridge.onTransportCommand(command, positionMs)
    return true
  }

  private fun notifyListeners() {
    mainHandler.post {
      for (listener in listeners) {
        listener.onCarLyricsStateChanged()
      }
    }
  }
}
