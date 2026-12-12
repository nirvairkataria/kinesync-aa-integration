package dev.kineticron.kinesync.androidauto

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Handler
import android.os.PowerManager
import android.os.Looper
import android.util.Log
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * JS boundary for the Android Auto car screen. KineSync's JS publishes compact JSON snapshots
 * (playback + lyrics); Android Auto connection changes and car controls come
 * back as events.
 */
class KineSyncAndroidAutoModule : Module() {
  private var keepAliveTaskId: Int? = null

  /**
   * The phone screen turning on and off: JS keeps native backup timers only
   * while it is off (with a car connected), when React Native's own timers stop.
   */
  private var screenContext: Context? = null
  private val screenReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      sendEvent(EVENT_SCREEN, mapOf("off" to (intent.action == Intent.ACTION_SCREEN_OFF)))
    }
  }

  /** Backup timers for JS while a car is connected (lib/android-auto-timers.ts); only touched on `timerHandler`'s thread. */
  private val timerHandler = Handler(Looper.getMainLooper())
  private val timers = HashMap<Int, Runnable>()

  private val bridge = object : CarLyricsState.AppBridge {
    override fun onCarConnectionChanged(connected: Boolean) {
      sendEvent(EVENT_CONNECTION, mapOf("connected" to connected))
      updateKeepAlive(connected)
    }

    override fun onCarScreenChanged(showing: Boolean) {
      sendEvent(EVENT_CAR_SCREEN, mapOf("showing" to showing))
    }

    override fun onTransportCommand(command: String, positionMs: Long?) {
      sendEvent(EVENT_TRANSPORT, mapOf("command" to command, "positionMs" to positionMs?.toDouble()))
    }
  }

  override fun definition() = ModuleDefinition {
    Name("KineSyncAndroidAuto")

    Events(EVENT_CONNECTION, EVENT_TRANSPORT, EVENT_TIMER, EVENT_SCREEN, EVENT_CAR_SCREEN)

    OnCreate {
      CarLyricsState.attachApp(bridge)
      if (CarLyricsState.carConnected) updateKeepAlive(true)
      appContext.reactContext?.applicationContext?.let { context ->
        try {
          // System broadcasts still arrive with NOT_EXPORTED, which newer Android requires stating.
          ContextCompat.registerReceiver(context, screenReceiver, IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_SCREEN_OFF)
          }, ContextCompat.RECEIVER_NOT_EXPORTED)
          screenContext = context
        } catch (error: Exception) {
          Log.w(TAG, "Could not watch the screen turning on and off", error)
        }
      }
    }

    OnDestroy {
      try { screenContext?.unregisterReceiver(screenReceiver) } catch (_: Exception) {}
      screenContext = null
      timerHandler.post {
        timers.values.forEach { timerHandler.removeCallbacks(it) }
        timers.clear()
      }
      updateKeepAlive(false)
      CarLyricsState.detachApp(bridge)
    }

    Function("updatePlayback") { json: String ->
      CarLyricsState.updatePlayback(json)
    }

    Function("updateLyrics") { json: String ->
      CarLyricsState.updateLyrics(json)
    }

    Function("updateArtwork") { uri: String ->
      CarLyricsState.updateArtwork(uri)
    }

    // React Native's own timers fire on the phone's display frames, which stop
    // while the phone's screen is off. These run on a plain Handler instead.
    Function("startTimer") { id: Int, delayMs: Double, repeat: Boolean ->
      timerHandler.post {
        timers.remove(id)?.let { timerHandler.removeCallbacks(it) }
        val delay = delayMs.toLong().coerceAtLeast(0)
        val tick = object : Runnable {
          override fun run() {
            if (repeat) timerHandler.postDelayed(this, delay.coerceAtLeast(16)) else timers.remove(id)
            sendEvent(EVENT_TIMER, mapOf("id" to id))
          }
        }
        timers[id] = tick
        timerHandler.postDelayed(tick, delay)
      }
    }

    Function("stopTimer") { id: Int ->
      timerHandler.post { timers.remove(id)?.let { timerHandler.removeCallbacks(it) } }
    }

    // The car started the app (CarPhoneApp): true once, then the app goes to the
    // background so the phone stays as it was, while JS keeps running for the car.
    Function("consumeCarStart") {
      val activity = appContext.currentActivity ?: return@Function false
      val fromCar = activity.intent?.getBooleanExtra(CarPhoneApp.EXTRA_CAR_START, false) == true
      if (fromCar) activity.intent?.removeExtra(CarPhoneApp.EXTRA_CAR_START)
      fromCar
    }

    Function("moveAppToBack") {
      UiThreadUtil.runOnUiThread { appContext.currentActivity?.moveTaskToBack(true) }
    }

    Function("isScreenOff") {
      val power = appContext.reactContext?.getSystemService(Context.POWER_SERVICE) as? PowerManager
      power?.isInteractive == false
    }

    Function("isCarConnected") {
      CarLyricsState.carConnected
    }

    Function("isCarScreenShowing") {
      CarLyricsState.carShowing
    }
  }

  /**
   * React Native pauses JS timers when the app leaves the foreground unless a
   * headless JS task is running (JavaTimerManager). KineSync's track detection
   * and lyric fetching rely on timers, so hold one task open while Android Auto
   * is connected. JS resolves the task when the car disconnects.
   */
  private fun updateKeepAlive(active: Boolean) {
    UiThreadUtil.runOnUiThread {
      val reactContext = try {
        appContext.reactContext as? ReactContext
      } catch (_: Exception) {
        null
      } ?: return@runOnUiThread
      val tasks = HeadlessJsTaskContext.getInstance(reactContext)
      val running = keepAliveTaskId
      if (active) {
        if (running != null && tasks.isTaskRunning(running)) return@runOnUiThread
        keepAliveTaskId = try {
          tasks.startTask(
            HeadlessJsTaskConfig(KEEP_ALIVE_TASK, Arguments.createMap(), 0L, true),
          )
        } catch (error: Exception) {
          Log.w(TAG, "Could not start Android Auto keep-alive task", error)
          null
        }
      } else if (running != null) {
        keepAliveTaskId = null
        tasks.finishTask(running)
      }
    }
  }

  private companion object {
    const val TAG = "KineSyncAndroidAuto"
    const val EVENT_CONNECTION = "onCarConnectionChange"
    const val EVENT_TRANSPORT = "onTransportCommand"
    const val EVENT_TIMER = "onBackgroundTimer"
    const val EVENT_SCREEN = "onScreenChange"
    const val EVENT_CAR_SCREEN = "onCarScreenChange"
    // Must match ANDROID_AUTO_KEEP_ALIVE_TASK in lib/android-auto.ts.
    const val KEEP_ALIVE_TASK = "KineSyncAndroidAutoKeepAlive"
  }
}
