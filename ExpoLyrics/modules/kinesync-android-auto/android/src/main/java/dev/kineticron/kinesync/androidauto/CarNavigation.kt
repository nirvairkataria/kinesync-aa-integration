package dev.kineticron.kinesync.androidauto

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.os.Build
import android.util.Log
import androidx.core.content.ContextCompat

/** Google Maps' current turn-by-turn step, from its navigation notification. */
data class CarDirections(
  /** The instruction: "Turn left onto Grange Rd", "Head toward Grange Rd". */
  val instruction: String,
  /** More of the step, when Maps gives it (often the distance). */
  val detail: String,
  /** The arrival time: "Arrive 12:00". */
  val arrival: String,
  /** The turn arrow, drawn in black on clear (tinted for the car). */
  val arrow: Bitmap?,
)

/**
 * Turn-by-turn directions on the car screen, while Google Maps navigates.
 *
 * KineSync's notification listener (kinesync-spotify-app's
 * SpotifyAppListenerService, which has the notification access) reads Maps'
 * navigation notification, and only while this asks it to: from the car
 * screen's start (start) to its end (stop). The two modules do not depend on
 * each other, so they talk with broadcasts kept inside the app (setPackage,
 * not exported). The names here must match SpotifyAppListenerService's.
 */
object CarNavigation {
  private const val ACTION_WATCH = "dev.kineticron.kinesync.NAVIGATION_WATCH"
  private const val ACTION_UPDATE = "dev.kineticron.kinesync.NAVIGATION_UPDATE"
  private const val ACTION_READY = "dev.kineticron.kinesync.NAVIGATION_READY"

  private var context: Context? = null

  private val receiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      when (intent.action) {
        // The listener (re)connected after start: ask it again.
        ACTION_READY -> { Log.i(TAG, "Notification listener ready: asking for directions"); watch(context, true) }
        ACTION_UPDATE -> {
          val directions = read(intent)
          Log.i(TAG, "Directions: ${directions?.instruction ?: "none"} (arrow ${directions?.arrow != null})")
          CarLyricsState.updateDirections(directions)
        }
      }
    }
  }

  /** The car screen started: watch Maps' directions until stop(). */
  fun start(car: Context) {
    val app = car.applicationContext
    if (context != null) return
    context = app
    try {
      ContextCompat.registerReceiver(app, receiver, IntentFilter().apply {
        addAction(ACTION_UPDATE)
        addAction(ACTION_READY)
      }, ContextCompat.RECEIVER_NOT_EXPORTED)
    } catch (error: Exception) {
      Log.w(TAG, "Could not listen for directions", error)
    }
    Log.i(TAG, "Car screen started: asking for directions")
    watch(app, true)
  }

  fun stop() {
    val app = context ?: return
    context = null
    watch(app, false)
    try { app.unregisterReceiver(receiver) } catch (_: Exception) {}
    CarLyricsState.updateDirections(null)
  }

  private fun watch(app: Context, on: Boolean) {
    app.sendBroadcast(Intent(ACTION_WATCH).setPackage(app.packageName).putExtra("on", on))
  }

  private fun read(intent: Intent): CarDirections? {
    if (intent.getBooleanExtra("ended", false)) return null
    val instruction = intent.getStringExtra("title").orEmpty()
    if (instruction.isBlank()) return null
    @Suppress("DEPRECATION")
    val arrow = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra("arrow", Bitmap::class.java)
      else intent.getParcelableExtra<Bitmap>("arrow")
    return CarDirections(instruction, intent.getStringExtra("text").orEmpty(), intent.getStringExtra("subText").orEmpty(), arrow)
  }

  private const val TAG = "KineSyncAndroidAuto"
}
