package expo.modules.trailerservice

import android.content.Intent
import android.util.Log
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Starts and stops the "Connected to <trailer>" foreground service from JS (HANDOFF D31). */
class TrailerServiceModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("TrailerService")

    /**
     * Shows (or renames) the persistent notification. Returns false if Android refused, e.g. when the
     * app isn't in the foreground: Android 8+ doesn't let background apps start services.
     */
    Function("start") { trailerName: String ->
      val context = appContext.reactContext ?: return@Function false
      val intent = Intent(context, TrailerConnectionService::class.java)
        .putExtra(TrailerConnectionService.EXTRA_TRAILER_NAME, trailerName)
      try {
        // startService, not startForegroundService: the app is in the foreground when it connects, and
        // this way a refused startForeground() can't crash the app with a missed 5-second deadline.
        context.startService(intent)
        true
      } catch (e: Exception) {
        Log.w(TAG, "Couldn't start the trailer connection service", e)
        false
      }
    }

    Function("stop") {
      val context = appContext.reactContext ?: return@Function null
      context.stopService(Intent(context, TrailerConnectionService::class.java))
      null
    }
  }

  companion object {
    private const val TAG = "TrailerService"
  }
}
