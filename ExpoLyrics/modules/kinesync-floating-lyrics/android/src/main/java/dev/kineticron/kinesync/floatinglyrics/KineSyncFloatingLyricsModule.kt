package dev.kineticron.kinesync.floatinglyrics

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * JS side of floating lyrics: the overlay permission, starting and stopping
 * [FloatingLyricsService], and its state ("hidden", "bubble" or "card").
 */
class KineSyncFloatingLyricsModule : Module() {
  private val context: Context?
    get() = try {
      appContext.reactContext?.applicationContext
    } catch (_: Exception) {
      null
    }

  override fun definition() = ModuleDefinition {
    Name("KineSyncFloatingLyrics")

    Events(EVENT_STATE)

    OnCreate {
      FloatingLyricsService.listener = { state -> sendEvent(EVENT_STATE, state) }
    }

    OnDestroy {
      FloatingLyricsService.listener = null
    }

    Function("canDrawOverlays") {
      context?.let { FloatingLyricsService.canDraw(it) } ?: false
    }

    Function("openOverlaySettings") {
      val ctx = context ?: return@Function false
      val intent = if (Build.VERSION.SDK_INT >= 23) {
        Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${ctx.packageName}"))
      } else {
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${ctx.packageName}"))
      }
      try {
        ctx.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
      } catch (_: ActivityNotFoundException) {
        false
      }
    }

    // Returns false when the overlay permission is missing.
    Function("start") {
      val ctx = context ?: return@Function false
      if (!FloatingLyricsService.canDraw(ctx)) return@Function false
      if (FloatingLyricsService.instance == null) FloatingLyricsService.start(ctx)
      true
    }

    Function("stop") {
      context?.let { FloatingLyricsService.stop(it) }
    }

    Function("getState") {
      FloatingLyricsService.instance?.state() ?: Bundle().apply {
        putString("mode", "hidden")
        putBoolean("appVisible", true)
      }
    }
  }

  companion object {
    private const val EVENT_STATE = "onState"
  }
}
