package dev.kineticron.kinesync.androidauto

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.car.app.notification.CarAppExtender
import androidx.car.app.notification.CarPendingIntent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/**
 * A way into the car screen when Android Auto leaves KineSync out of the
 * car's launcher (it does for apps not installed by the Play Store, in a real
 * car). While Android Auto is connected, KineSync keeps a notification that
 * Android Auto shows on the car screen; tapping it there opens the lyrics.
 * Posted again (alerting) each time the lyrics screen is left, so a fresh
 * pop-up offers the way back.
 */
object CarLaunchNotification {
  private const val TAG = "KineSyncAndroidAuto"
  private const val CHANNEL_ID = "kinesync_car_lyrics"
  private const val NOTIFICATION_ID = 0x4b53 // "KS"

  fun show(context: Context, alert: Boolean) {
    if (Build.VERSION.SDK_INT >= 33 &&
      ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
      Log.w(TAG, "Car notification not shown: KineSync's notifications are off")
      return
    }
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    if (Build.VERSION.SDK_INT >= 26 && manager.getNotificationChannel(CHANNEL_ID) == null) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL_ID, "Lyrics in the car", NotificationManager.IMPORTANCE_HIGH).apply {
          description = "Opens KineSync's lyrics on the Android Auto screen"
          setShowBadge(false)
        },
      )
    }
    // Opens KineSync's car screen in Android Auto (not an activity on the phone).
    val open = CarPendingIntent.getCarApp(
      context,
      0,
      Intent(Intent.ACTION_VIEW).setComponent(ComponentName(context, KineSyncCarAppService::class.java)),
      0,
    )
    val title = "Lyrics"
    val text = "Tap to show the lyrics on the car screen"
    val notification = NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(R.drawable.ic_car_lyrics)
      .setContentTitle(title)
      .setContentText(text)
      .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setOngoing(true)
      .setOnlyAlertOnce(!alert)
      .setContentIntent(open)
      .extend(
        CarAppExtender.Builder()
          .setContentTitle(title)
          .setContentText(text)
          .setSmallIcon(R.drawable.ic_car_lyrics)
          .setContentIntent(open)
          .setImportance(NotificationManagerCompat.IMPORTANCE_HIGH)
          .build(),
      )
      .build()
    try {
      // Re-posting with a new alert needs the old one gone first.
      if (alert) NotificationManagerCompat.from(context).cancel(NOTIFICATION_ID)
      NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, notification)
      Log.i(TAG, "Car notification posted (alert $alert)")
    } catch (error: SecurityException) {
      Log.w(TAG, "Car notification not allowed", error)
    }
  }

  fun hide(context: Context) {
    NotificationManagerCompat.from(context).cancel(NOTIFICATION_ID)
  }
}
