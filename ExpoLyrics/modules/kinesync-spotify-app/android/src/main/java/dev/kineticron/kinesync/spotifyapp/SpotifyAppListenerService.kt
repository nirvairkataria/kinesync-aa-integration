package dev.kineticron.kinesync.spotifyapp

import android.app.Notification
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Build
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.Log

/**
 * Exists so the user can grant KineSync notification access, which Android
 * requires before MediaSessionManager.getActiveSessions() returns other apps'
 * media sessions.
 *
 * It reads one kind of notification, and only while Android Auto shows
 * KineSync's car screen (the car screen turns it on and off with
 * ACTION_NAVIGATION_WATCH): Google Maps' turn-by-turn navigation notification,
 * whose instruction, arrival time and turn arrow it passes to the car screen
 * (ACTION_NAVIGATION_UPDATE). Every other notification is ignored.
 */
class SpotifyAppListenerService : NotificationListenerService() {
  private var watching = false

  private val control = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      watching = intent.getBooleanExtra(EXTRA_ON, false)
      if (watching) {
        val active = try { activeNotifications?.toList().orEmpty() } catch (error: Exception) { Log.w(TAG, "Could not list notifications", error); emptyList() }
        active.filter { it.packageName == MAPS }.forEach { describe("Maps notification showing", it) }
        val current = active.firstOrNull { isNavigation(it) }
        Log.i(TAG, "Car screen asks for directions: Maps navigating ${current != null}")
        if (current != null) forward(current) else clear()
      } else {
        Log.i(TAG, "Car screen stopped asking for directions")
        clear()
      }
    }
  }

  override fun onListenerConnected() {
    Log.i(TAG, "Notification listener connected")
    val filter = IntentFilter(ACTION_NAVIGATION_WATCH)
    try {
      // Only KineSync itself sends this (setPackage); newer Android requires stating it.
      if (Build.VERSION.SDK_INT >= 33) registerReceiver(control, filter, Context.RECEIVER_NOT_EXPORTED)
      else registerReceiver(control, filter)
    } catch (error: Exception) {
      Log.w(TAG, "Could not listen for the car screen", error)
    }
    // A car screen already showing asks again (its earlier ask came before this connected).
    sendBroadcast(Intent(ACTION_NAVIGATION_READY).setPackage(packageName))
  }

  override fun onListenerDisconnected() {
    try { unregisterReceiver(control) } catch (_: Exception) {}
    watching = false
  }

  override fun onNotificationPosted(sbn: StatusBarNotification) {
    if (!watching || sbn.packageName != MAPS) return
    describe("Maps notification posted", sbn)
    if (isNavigation(sbn)) forward(sbn)
  }

  override fun onNotificationRemoved(sbn: StatusBarNotification) {
    if (watching && isNavigation(sbn)) clear()
  }

  /** What a Maps notification is (never its text beyond the title), to see why directions do or do not show. */
  private fun describe(what: String, sbn: StatusBarNotification) {
    val n = sbn.notification
    Log.i(TAG, "$what: category=${n.category} channel=${n.channelId} ongoing=${sbn.isOngoing} " +
      "title=${n.extras.getCharSequence(Notification.EXTRA_TITLE)} arrow=${n.getLargeIcon() != null}")
  }

  private fun isNavigation(sbn: StatusBarNotification) =
    sbn.packageName == MAPS && sbn.notification.category == Notification.CATEGORY_NAVIGATION

  private fun forward(sbn: StatusBarNotification) {
    val extras = sbn.notification.extras
    val intent = Intent(ACTION_NAVIGATION_UPDATE).setPackage(packageName)
      .putExtra(EXTRA_TITLE, extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty())
      .putExtra(EXTRA_TEXT, extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty())
      .putExtra(EXTRA_SUBTEXT, extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString().orEmpty())
    arrow(sbn.notification)?.let { intent.putExtra(EXTRA_ARROW, it) }
    sendBroadcast(intent)
  }

  private fun clear() {
    sendBroadcast(Intent(ACTION_NAVIGATION_UPDATE).setPackage(packageName).putExtra(EXTRA_ENDED, true))
  }

  /** The turn arrow (the notification's large icon), small enough to pass along. */
  private fun arrow(notification: Notification): Bitmap? = try {
    val drawable = notification.getLargeIcon()?.loadDrawable(this)
    if (drawable == null) null else {
      val size = 96
      val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
      drawable.setBounds(0, 0, size, size)
      drawable.draw(Canvas(bitmap))
      bitmap
    }
  } catch (error: Exception) {
    Log.w(TAG, "Could not read the turn arrow", error)
    null
  }

  companion object {
    private const val TAG = "KineSyncSpotifyApp"
    private const val MAPS = "com.google.android.apps.maps"
    // Must match CarNavigation.kt in the kinesync-android-auto module.
    const val ACTION_NAVIGATION_WATCH = "dev.kineticron.kinesync.NAVIGATION_WATCH"
    const val ACTION_NAVIGATION_UPDATE = "dev.kineticron.kinesync.NAVIGATION_UPDATE"
    const val ACTION_NAVIGATION_READY = "dev.kineticron.kinesync.NAVIGATION_READY"
    const val EXTRA_ON = "on"
    const val EXTRA_TITLE = "title"
    const val EXTRA_TEXT = "text"
    const val EXTRA_SUBTEXT = "subText"
    const val EXTRA_ARROW = "arrow"
    const val EXTRA_ENDED = "ended"
  }
}
