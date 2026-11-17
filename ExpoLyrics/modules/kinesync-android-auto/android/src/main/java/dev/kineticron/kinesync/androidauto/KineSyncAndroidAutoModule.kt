package dev.kineticron.kinesync.androidauto

import android.util.Log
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

    Events(EVENT_CONNECTION, EVENT_TRANSPORT)

    OnCreate {
      CarLyricsState.attachApp(bridge)
      if (CarLyricsState.carConnected) updateKeepAlive(true)
    }

    OnDestroy {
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
    // Must match ANDROID_AUTO_KEEP_ALIVE_TASK in lib/android-auto.ts.
    const val KEEP_ALIVE_TASK = "KineSyncAndroidAutoKeepAlive"
  }
}
