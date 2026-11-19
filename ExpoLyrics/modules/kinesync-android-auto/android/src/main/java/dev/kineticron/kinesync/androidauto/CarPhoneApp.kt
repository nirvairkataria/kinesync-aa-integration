package dev.kineticron.kinesync.androidauto

import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.util.Log

/**
 * Starts KineSync's phone app when the car screen opens without it: the
 * lyrics, detection and playback all come from the phone app. It opens and
 * goes straight to the background (lib/android-auto.ts asks it to, through
 * consumeCarStart), so the phone stays as it was.
 *
 * Android only lets an app open itself from the background in some cases. One
 * is "Display over other apps" allowed for it, which KineSync's floating
 * lyrics card already asks for. Without it the car says to open KineSync.
 */
object CarPhoneApp {
  private const val TAG = "KineSyncAndroidAuto"
  const val EXTRA_CAR_START = "dev.kineticron.kinesync.CAR_START"
  private const val WAIT_MS = 10_000L
  private val main = Handler(Looper.getMainLooper())

  fun startIfNeeded(context: Context) {
    if (CarLyricsState.appRunning) return
    val intent = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)
    intent.putExtra(EXTRA_CAR_START, true)
    try {
      context.applicationContext.startActivity(intent)
      Log.i(TAG, "Started the phone app for the car")
      CarLyricsState.showStatus("Starting KineSync on your phone…")
    } catch (error: Exception) {
      Log.w(TAG, "Could not start the phone app", error)
    }
    // Android refuses quietly when it does not allow it: say so if nothing came up.
    main.postDelayed({
      if (!CarLyricsState.appRunning) CarLyricsState.showStatus("Open KineSync on your phone (or allow it to display over other apps, so it can start itself)")
    }, WAIT_MS)
  }
}
