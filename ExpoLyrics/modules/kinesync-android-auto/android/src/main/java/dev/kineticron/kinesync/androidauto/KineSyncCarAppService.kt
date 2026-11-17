package dev.kineticron.kinesync.androidauto

import android.content.Intent
import android.media.AudioManager
import android.util.Log
import android.view.KeyEvent
import android.os.Handler
import android.os.Looper
import androidx.car.app.AppManager
import androidx.car.app.CarAppService
import androidx.car.app.CarContext
import androidx.car.app.Screen
import androidx.car.app.Session
import androidx.car.app.model.Action
import androidx.car.app.model.ActionStrip
import androidx.car.app.model.CarIcon
import androidx.car.app.model.Template
import androidx.car.app.navigation.model.NavigationTemplate
import androidx.car.app.validation.HostValidator
import androidx.core.graphics.drawable.IconCompat
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner

/**
 * KineSync's car screen in Android Auto: the lyrics KineSync is following on
 * the phone, drawn on the screen a navigation app gets (CarLyricsSurface),
 * with play/pause, previous and next. Registered as a navigation app because
 * only those may draw their own screen, so it is for sideloaded use: Android
 * Auto lists it with "Unknown sources" on in its developer settings.
 */
class KineSyncCarAppService : CarAppService() {
  // Sideloaded use, tested with the Desktop Head Unit too: any Android Auto host.
  override fun createHostValidator(): HostValidator = HostValidator.ALLOW_ALL_HOSTS_VALIDATOR

  @Suppress("DEPRECATION")
  override fun onCreateSession(): Session = LyricsSession()
}

/** One car connection. While it lasts, KineSync's JS keeps running in the background (KineSyncAndroidAutoModule). */
class LyricsSession : Session() {
  init {
    lifecycle.addObserver(object : DefaultLifecycleObserver {
      override fun onCreate(owner: LifecycleOwner) = CarLyricsState.setCarConnected(true)
      override fun onDestroy(owner: LifecycleOwner) = CarLyricsState.setCarConnected(false)
    })
  }

  override fun onCreateScreen(intent: Intent): Screen = LyricsScreen(carContext)
}

class LyricsScreen(carContext: CarContext) : Screen(carContext) {
  // The placeholder renderer. KineSync's Rust renderer replaces it once its
  // Android version is ready: it draws onto any Surface, as this one does.
  private val surface = CarLyricsSurface(CanvasLyricsRenderer(carContext))
  private val main = Handler(Looper.getMainLooper())
  /** The play state the play/pause button shows; a change refreshes the buttons. */
  private var shownPlaying: Boolean? = null
  private val onChange: () -> Unit = {
    main.post {
      surface.requestFrame()
      if (CarLyricsState.playback.playing != shownPlaying) invalidate()
    }
  }

  init {
    lifecycle.addObserver(object : DefaultLifecycleObserver {
      override fun onCreate(owner: LifecycleOwner) {
        CarLyricsState.loadTextSize(carContext)
        carContext.getCarService(AppManager::class.java).setSurfaceCallback(surface)
        CarLyricsState.addListener(onChange)
      }
      override fun onStart(owner: LifecycleOwner) = surface.setVisible(true)
      override fun onStop(owner: LifecycleOwner) = surface.setVisible(false)
      // Tapping the lyrics card in split screen makes the screen full size, but
      // Android Auto can take seconds to send the new drawing area. Asking for
      // the template again when the screen comes to the front prompts it.
      override fun onResume(owner: LifecycleOwner) {
        Log.i(TAG, "Screen resumed")
        invalidate()
        surface.requestFrame()
      }
      override fun onPause(owner: LifecycleOwner) {
        Log.i(TAG, "Screen paused")
      }
      override fun onDestroy(owner: LifecycleOwner) {
        CarLyricsState.removeListener(onChange)
        surface.release()
      }
    })
  }

  // Previous, play/pause and next beside the text size button (a navigation
  // screen's button row holds up to four).
  override fun onGetTemplate(): Template {
    val playing = CarLyricsState.playback.playing
    shownPlaying = playing
    val strip = ActionStrip.Builder()
      .addAction(button(R.drawable.ic_car_previous) { transport("previous") })
      .addAction(button(if (playing) R.drawable.ic_car_pause else R.drawable.ic_car_play) { transport(if (playing) "pause" else "play") })
      .addAction(button(R.drawable.ic_car_next) { transport("next") })
      .addAction(button(R.drawable.ic_car_text_size) { CarLyricsState.cycleTextSize(carContext) })
      .build()
    return NavigationTemplate.Builder().setActionStrip(strip).build()
  }

  /**
   * A car button. With the Desktop Bridge it goes through KineSync, which
   * sends it to the PC. Otherwise it is a media key on the phone, as a
   * headset's buttons are: it reaches Spotify directly, with no need for
   * KineSync's own Spotify controls (which can be unavailable in the background).
   */
  private fun transport(command: String) {
    if (CarLyricsState.playback.desktopControls) {
      CarLyricsState.sendTransport(command)
      return
    }
    val key = when (command) {
      "previous" -> KeyEvent.KEYCODE_MEDIA_PREVIOUS
      "next" -> KeyEvent.KEYCODE_MEDIA_NEXT
      "pause" -> KeyEvent.KEYCODE_MEDIA_PAUSE
      "play" -> KeyEvent.KEYCODE_MEDIA_PLAY
      else -> KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
    }
    val audio = carContext.getSystemService(AudioManager::class.java) ?: return
    audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, key))
    audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, key))
    Log.i(TAG, "Car button: $command as media key $key")
  }

  private fun button(icon: Int, onClick: () -> Unit): Action =
    Action.Builder()
      .setIcon(CarIcon.Builder(IconCompat.createWithResource(carContext, icon)).build())
      .setOnClickListener { onClick() }
      .build()
}

private const val TAG = "KineSyncAndroidAuto"
