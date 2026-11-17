package dev.kineticron.kinesync.androidauto

import android.content.ComponentName
import android.content.Context
import android.media.session.MediaController
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.provider.Settings
import android.util.Log

/**
 * What plays on the phone, through Android's media controls: play, pause,
 * skip and seek, the way KineSync's "follow the Spotify app" mode controls
 * Spotify (modules/kinesync-spotify-app). Android hands these out only to an
 * app with notification access, through its notification listener, so this
 * returns null without it.
 */
object CarMediaControl {
  /** KineSync's notification listener, in the kinesync-spotify-app module. */
  private const val LISTENER = "dev.kineticron.kinesync.spotifyapp.SpotifyAppListenerService"
  private const val SPOTIFY = "com.spotify.music"

  fun hasAccess(context: Context): Boolean {
    val enabled = Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners") ?: return false
    return enabled.split(':').any { ComponentName.unflattenFromString(it)?.packageName == context.packageName }
  }

  /** Spotify's media session, or else whatever is playing. */
  fun controller(context: Context): MediaController? {
    if (!hasAccess(context)) return null
    val manager = context.getSystemService(MediaSessionManager::class.java) ?: return null
    val sessions = try {
      manager.getActiveSessions(ComponentName(context.packageName, LISTENER))
    } catch (error: SecurityException) {
      Log.w("KineSyncAndroidAuto", "No media session access", error)
      return null
    }
    return sessions.firstOrNull { it.packageName == SPOTIFY }
      ?: sessions.firstOrNull { it.playbackState?.state == PlaybackState.STATE_PLAYING }
      ?: sessions.firstOrNull()
  }
}
