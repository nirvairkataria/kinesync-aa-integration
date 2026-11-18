package dev.kineticron.kinesync.androidauto

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import androidx.car.app.connection.CarConnection
import androidx.lifecycle.LiveData
import androidx.lifecycle.Observer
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
   * Android Auto's connection, seen from the phone app even when Android Auto
   * has not opened the car screen: the car notification (CarLaunchNotification)
   * is the way in when the car's launcher leaves KineSync out.
   */
  private var carConnectionType: LiveData<Int>? = null
  private var carConnectionContext: Context? = null
  private val carConnectionObserver = Observer<Int> { type ->
    val context = carConnectionContext ?: return@Observer
    if (type == CarConnection.CONNECTION_TYPE_PROJECTION) {
      Log.i(TAG, "Android Auto connected: posting the car notification")
      CarLaunchNotification.show(context, alert = true)
    } else {
      CarLaunchNotification.hide(context)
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

    override fun onTransportCommand(command: String, positionMs: Long?) {
      sendEvent(EVENT_TRANSPORT, mapOf("command" to command, "positionMs" to positionMs?.toDouble()))
    }
  }

  override fun definition() = ModuleDefinition {
    Name("KineSyncAndroidAuto")

    Events(EVENT_CONNECTION, EVENT_TRANSPORT, EVENT_TIMER)

    OnCreate {
      CarLyricsState.attachApp(bridge)
      if (CarLyricsState.carConnected) updateKeepAlive(true)
      val context = appContext.reactContext?.applicationContext
      if (context != null) {
        carConnectionContext = context
        UiThreadUtil.runOnUiThread {
          try {
            carConnectionType = CarConnection(context).type.also { it.observeForever(carConnectionObserver) }
          } catch (error: Exception) {
            Log.w(TAG, "Could not watch the Android Auto connection", error)
          }
        }
      }
    }

    OnDestroy {
      UiThreadUtil.runOnUiThread { carConnectionType?.removeObserver(carConnectionObserver) }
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

    Function("isCarConnected") {
      CarLyricsState.carConnected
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
    // Must match ANDROID_AUTO_KEEP_ALIVE_TASK in lib/android-auto.ts.
    const val KEEP_ALIVE_TASK = "KineSyncAndroidAutoKeepAlive"
  }
}
