package dev.kineticron.kinesync.androidauto

import android.content.Intent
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
  /** The play state the buttons show; a change refreshes them. */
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
        carContext.getCarService(AppManager::class.java).setSurfaceCallback(surface)
        CarLyricsState.addListener(onChange)
      }
      override fun onStart(owner: LifecycleOwner) = surface.setVisible(true)
      override fun onStop(owner: LifecycleOwner) = surface.setVisible(false)
      override fun onDestroy(owner: LifecycleOwner) {
        CarLyricsState.removeListener(onChange)
        surface.release()
      }
    })
  }

  override fun onGetTemplate(): Template {
    val playing = CarLyricsState.playback.playing
    shownPlaying = playing
    val strip = ActionStrip.Builder()
      .addAction(button(R.drawable.ic_car_previous) { CarLyricsState.sendTransport("previous") })
      .addAction(button(if (playing) R.drawable.ic_car_pause else R.drawable.ic_car_play) { CarLyricsState.sendTransport("toggle") })
      .addAction(button(R.drawable.ic_car_next) { CarLyricsState.sendTransport("next") })
      .build()
    return NavigationTemplate.Builder().setActionStrip(strip).build()
  }

  private fun button(icon: Int, onClick: () -> Unit): Action =
    Action.Builder()
      .setIcon(CarIcon.Builder(IconCompat.createWithResource(carContext, icon)).build())
      .setOnClickListener { onClick() }
      .build()
}
