package dev.kineticron.kinesync.androidauto

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Log
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Loads the album art URL KineSync already resolved into a small bitmap for the
 * Android Auto now-playing card. Media metadata travels over Binder, so keep it
 * well below the 1 MB transaction limit.
 */
internal class CarArtworkLoader(private val onLoaded: () -> Unit) {
  private val executor: ExecutorService = Executors.newSingleThreadExecutor()

  @Volatile private var requestedUrl = ""
  @Volatile private var loadedUrl = ""
  @Volatile private var loadedBitmap: Bitmap? = null

  /** Returns the bitmap for [url] if already loaded; otherwise starts loading it. */
  fun bitmapFor(url: String): Bitmap? {
    if (url.isBlank()) return null
    if (url == loadedUrl) return loadedBitmap
    if (url != requestedUrl) {
      requestedUrl = url
      executor.execute { load(url) }
    }
    return null
  }

  fun shutdown() {
    executor.shutdownNow()
  }

  private fun load(url: String) {
    if (url != requestedUrl) return
    val bitmap = try {
      decode(url)
    } catch (error: Exception) {
      Log.w(TAG, "Could not load artwork", error)
      null
    }
    if (url != requestedUrl) return
    loadedBitmap = bitmap
    loadedUrl = url
    onLoaded()
  }

  private fun decode(url: String): Bitmap? {
    val bytes = when (Uri.parse(url).scheme?.lowercase()) {
      "http", "https" -> download(url)
      "file" -> Uri.parse(url).path?.let { java.io.File(it).readBytes() }
      else -> null
    } ?: return null

    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    var sample = 1
    while (bounds.outWidth / (sample * 2) >= MAX_SIZE_PX && bounds.outHeight / (sample * 2) >= MAX_SIZE_PX) {
      sample *= 2
    }
    val decoded = BitmapFactory.decodeByteArray(
      bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample },
    ) ?: return null
    val largest = maxOf(decoded.width, decoded.height)
    if (largest <= MAX_SIZE_PX) return decoded
    val scale = MAX_SIZE_PX.toFloat() / largest
    return Bitmap.createScaledBitmap(
      decoded,
      (decoded.width * scale).toInt().coerceAtLeast(1),
      (decoded.height * scale).toInt().coerceAtLeast(1),
      true,
    )
  }

  private fun download(url: String): ByteArray? {
    val connection = URL(url).openConnection() as HttpURLConnection
    connection.connectTimeout = TIMEOUT_MS
    connection.readTimeout = TIMEOUT_MS
    try {
      if (connection.responseCode !in 200..299) return null
      connection.inputStream.use { input ->
        val output = ByteArrayOutputStream()
        val buffer = ByteArray(16 * 1024)
        while (true) {
          val read = input.read(buffer)
          if (read < 0) break
          output.write(buffer, 0, read)
          if (output.size() > MAX_DOWNLOAD_BYTES) return null
        }
        return output.toByteArray()
      }
    } finally {
      connection.disconnect()
    }
  }

  private companion object {
    const val TAG = "KineSyncAndroidAuto"
    const val MAX_SIZE_PX = 320
    const val TIMEOUT_MS = 8_000
    const val MAX_DOWNLOAD_BYTES = 8 * 1024 * 1024
  }
}
