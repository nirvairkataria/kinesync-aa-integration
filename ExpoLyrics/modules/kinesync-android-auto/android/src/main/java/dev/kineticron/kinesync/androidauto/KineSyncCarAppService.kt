package dev.kineticron.kinesync.androidauto

import android.content.Intent
import android.media.AudioManager
import android.util.Log
import android.view.KeyEvent
import androidx.car.app.CarToast
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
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
      override fun onCreate(owner: LifecycleOwner) {
        CarLyricsState.setCarConnected(true)
        // The lyrics come from the phone app: start it if it is not running.
        CarPhoneApp.startIfNeeded(carContext)
      }
      override fun onDestroy(owner: LifecycleOwner) = CarLyricsState.setCarConnected(false)
    })
  }

  override fun onCreateScreen(intent: Intent): Screen = LyricsScreen(carContext)
}

class LyricsScreen(carContext: CarContext) : Screen(carContext) {
  // The lyric lines come from KineSync's Rust renderer (the phone's), over the
  // background and song row the canvas renderer draws; the canvas draws the
  // lines too whenever Rust cannot (CarRustLyrics).
  private val surface = CarLyricsSurface(CarRustLyricsRenderer(carContext)).also {
    it.onLineDoubleTapped = ::jumpToLine
    it.onTapped = ::showButtons
  }
  private var buttonsShownAt = 0L
  private val main = Handler(Looper.getMainLooper())
  /** The play state the play/pause button shows; a change refreshes the buttons. */
  private var shownPlaying: Boolean? = null
  /**
   * Refreshing the buttons makes Android Auto send its drawing areas again,
   * sometimes the split-screen card's in full screen (its bug), which shrank
   * the text until a tap. So the buttons refresh only once the play state has
   * held for a moment (it flickers as a song changes), and the surface keeps
   * its layout through the areas that echo back (templateRefreshed).
   */
  private val refreshButtons = Runnable {
    if (CarLyricsState.playback.playing != shownPlaying) {
      surface.templateRefreshed()
      invalidate()
    }
  }
  private val onChange: () -> Unit = {
    main.post {
      surface.requestFrame()
      if (CarLyricsState.playback.playing != shownPlaying) {
        main.removeCallbacks(refreshButtons)
        main.postDelayed(refreshButtons, BUTTONS_SETTLE_MS)
      }
    }
  }

  init {
    lifecycle.addObserver(object : DefaultLifecycleObserver {
      override fun onCreate(owner: LifecycleOwner) {
        CarLyricsState.loadTextSize(carContext)
        carContext.getCarService(AppManager::class.java).setSurfaceCallback(surface)
        CarLyricsState.addListener(onChange)
      }
      override fun onStart(owner: LifecycleOwner) {
        surface.setVisible(true)
        CarLyricsState.setCarShowing(true)
      }
      override fun onStop(owner: LifecycleOwner) {
        surface.setVisible(false)
        CarLyricsState.setCarShowing(false)
      }
      override fun onResume(owner: LifecycleOwner) {
        Log.i(TAG, "Screen resumed")
        surface.requestFrame()
      }
      override fun onPause(owner: LifecycleOwner) {
        Log.i(TAG, "Screen paused")
      }
      override fun onDestroy(owner: LifecycleOwner) {
        main.removeCallbacks(refreshButtons)
        CarLyricsState.setCarShowing(false)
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
      .addAction(button(R.drawable.ic_car_translate) { translate() })
      .build()
    // The top row holds at most four buttons, so text size sits with the map
    // buttons on the right (car API level 2 and up; older cars go without it).
    // The pan button: dragging the lyrics can put Android Auto in pan mode, which
    // hides the buttons, and a tap does not always end it. With the pan button
    // there the car shows its own button to leave pan mode (and the buttons return).
    val textSize = ActionStrip.Builder()
      .addAction(button(R.drawable.ic_car_text_size) { CarLyricsState.cycleTextSize(carContext) })
      .addAction(Action.PAN)
      .build()
    return NavigationTemplate.Builder()
      .setActionStrip(strip)
      .apply { if (carContext.carAppApiLevel >= 2) setMapActionStrip(textSize) }
      // Listening for pan mode tells Android Auto the screen takes drags (the lyrics scroll).
      .setPanModeListener { panning -> Log.i(TAG, "Pan mode $panning") }
      .build()
  }

  /** The translate button: KineSync's phone app translates the lyrics, as its own translate button does. */
  private fun translate() {
    if (!CarLyricsState.appRunning) {
      CarToast.makeText(carContext, "Open KineSync on your phone to translate", CarToast.LENGTH_LONG).show()
      return
    }
    if (CarLyricsState.lyrics.lines.isEmpty()) {
      CarToast.makeText(carContext, "No lyrics to translate yet", CarToast.LENGTH_SHORT).show()
      return
    }
    CarLyricsState.sendTransport("translate")
    CarToast.makeText(carContext, "Translating lyrics…", CarToast.LENGTH_SHORT).show()
    Log.i(TAG, "Car button: translate")
  }

  /**
   * A tap on the lyrics. In full screen Android Auto fades the buttons after a
   * while and does not always bring them back on a tap (the split-screen
   * round trip did), so a tap sends the template again, which shows them. At
   * most every few seconds, and the surface keeps its layout through the
   * drawing areas that echo back (templateRefreshed).
   */
  private fun showButtons() {
    val now = SystemClock.uptimeMillis()
    if (now - buttonsShownAt < BUTTONS_TAP_REFRESH_MS) return
    buttonsShownAt = now
    surface.templateRefreshed()
    invalidate()
    Log.i(TAG, "Tap: buttons shown again")
  }

  /** A double-tapped line: the song jumps to its start. */
  private fun jumpToLine(index: Int) {
    val line = CarLyricsState.lyrics.lines.getOrNull(index) ?: return
    val target = line.startMs
    if (CarLyricsState.playback.desktopControls) {
      CarLyricsState.sendTransport("seek", target)
      CarLyricsState.previewSeek(target)
      return
    }
    val controller = CarMediaControl.controller(carContext)
    if (controller == null) {
      // Media keys cannot seek, and KineSync's web controls are unreliable in the background.
      CarToast.makeText(carContext, "To jump to a line, allow KineSync notification access on the phone", CarToast.LENGTH_LONG).show()
      return
    }
    controller.transportControls.seekTo(target)
    CarLyricsState.previewSeek(target)
    Log.i(TAG, "Jumped to line $index at $target ms")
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
    // Android's media controls when KineSync has notification access (exact
    // play or pause), media keys otherwise.
    CarMediaControl.controller(carContext)?.transportControls?.let { controls ->
      when (command) {
        "previous" -> controls.skipToPrevious()
        "next" -> controls.skipToNext()
        "pause" -> controls.pause()
        else -> controls.play()
      }
      Log.i(TAG, "Car button: $command through media controls")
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

/** How long the play state must hold before the car's play/pause button is refreshed. */
private const val BUTTONS_SETTLE_MS = 700L

/** The least time between two taps that send the template again (showButtons). */
private const val BUTTONS_TAP_REFRESH_MS = 3000L
