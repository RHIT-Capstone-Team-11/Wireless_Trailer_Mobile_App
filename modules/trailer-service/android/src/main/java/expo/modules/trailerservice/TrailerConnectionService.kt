package expo.modules.trailerservice

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log

/**
 * A connected-device foreground service. It does no work itself: while it runs, Android keeps the app's
 * process (and so the JS Bluetooth connection and its alert notifications) alive in the background, and
 * shows the permanent "Connected to <trailer>" notification Android requires (HANDOFF D31, 9.7).
 */
class TrailerConnectionService : Service() {
  private var trailerName = "your trailer"

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    intent?.getStringExtra(EXTRA_TRAILER_NAME)?.let { trailerName = it }
    try {
      val notification = buildNotification(trailerName)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
    } catch (e: Exception) {
      // E.g. Android 12+ refusing a start from the background, or Android 14+ without Bluetooth permission.
      Log.w(TAG, "Couldn't run in the foreground; stopping", e)
      stopSelf()
    }
    // Not restarted by Android if killed: only the app can reopen the Bluetooth connection.
    return START_NOT_STICKY
  }

  /**
   * The app was swiped away while connected. Its JS (and so the Bluetooth connection) is gone, so say
   * that alerts are paused instead of leaving "Connected to" up, then stop.
   */
  override fun onTaskRemoved(rootIntent: Intent?) {
    try {
      val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      manager.notify(PAUSED_NOTIFICATION_ID, buildPausedNotification())
    } catch (e: Exception) {
      Log.w(TAG, "Couldn't show the alerts-paused notification", e)
    }
    stopSelf()
    super.onTaskRemoved(rootIntent)
  }

  private fun buildPausedNotification(): Notification {
    val text = "Wire[Less] was closed, so it's no longer connected to $trailerName. Open the app to keep watching."
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      ensurePausedChannel()
      Notification.Builder(this, PAUSED_CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this).setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL)
    }
    return builder
      .setSmallIcon(smallIcon())
      .setContentTitle("Trailer alerts paused")
      .setContentText(text)
      .setStyle(Notification.BigTextStyle().bigText(text))
      .setAutoCancel(true)
      .setCategory(Notification.CATEGORY_STATUS)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .apply { openAppIntent()?.let { setContentIntent(it) } }
      .build()
  }

  /**
   * The JS "Trailer connection" channel (src/notifications/policy.ts CHANNELS.connection), so the
   * driver controls connected / lost / paused in one place. Created here too in case JS hasn't yet.
   */
  private fun ensurePausedChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (manager.getNotificationChannel(PAUSED_CHANNEL_ID) != null) return
    val channel = NotificationChannel(PAUSED_CHANNEL_ID, "Trailer connection", NotificationManager.IMPORTANCE_HIGH)
    channel.description = "When the phone connects to a trailer or loses the connection."
    manager.createNotificationChannel(channel)
  }

  private fun buildNotification(trailerName: String): Notification {
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      ensureChannel()
      Notification.Builder(this, CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this).setPriority(Notification.PRIORITY_LOW)
    }
    return builder
      .setSmallIcon(smallIcon())
      .setContentTitle("Connected to $trailerName")
      .setContentText("Watching for trailer alerts")
      .setOngoing(true)
      .setShowWhen(false)
      .setCategory(Notification.CATEGORY_SERVICE)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .apply { openAppIntent()?.let { setContentIntent(it) } }
      .apply {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        }
      }
      .build()
  }

  private fun ensureChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (manager.getNotificationChannel(CHANNEL_ID) != null) return
    // Low importance: always visible, never makes a sound.
    val channel = NotificationChannel(CHANNEL_ID, "Trailer connection status", NotificationManager.IMPORTANCE_LOW)
    channel.description = "Shown while the phone is connected to a trailer, so alerts keep arriving in the background."
    channel.setShowBadge(false)
    manager.createNotificationChannel(channel)
  }

  /** The white notification icon from the expo-notifications config plugin, or the app icon. */
  private fun smallIcon(): Int {
    @Suppress("DiscouragedApi")
    val id = resources.getIdentifier("notification_icon", "drawable", packageName)
    return if (id != 0) id else applicationInfo.icon
  }

  private fun openAppIntent(): PendingIntent? {
    val launch = packageManager.getLaunchIntentForPackage(packageName) ?: return null
    return PendingIntent.getActivity(
      this,
      0,
      launch,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
  }

  companion object {
    const val EXTRA_TRAILER_NAME = "trailerName"
    private const val CHANNEL_ID = "trailer-connection-status"
    private const val NOTIFICATION_ID = 7301
    private const val PAUSED_NOTIFICATION_ID = 7302
    /** Must match CHANNELS.connection.id in src/notifications/policy.ts. */
    private const val PAUSED_CHANNEL_ID = "trailer-connection"
    private const val TAG = "TrailerService"
  }
}
