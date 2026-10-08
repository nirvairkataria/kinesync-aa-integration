package dev.kineticron.kinesync.androidauto

import org.json.JSONObject

/*
 * Plain data published by KineSync's JavaScript playback store. The JS side is
 * the source of truth for track identity, lyric content and timing; native code
 * only projects the playback position forward and picks the active line.
 * Kept free of android.* imports so the logic can be checked on a plain JVM.
 */

internal data class CarTrack(
  val id: String,
  val title: String,
  val artist: String,
  val album: String,
  val artworkUrl: String,
  val durationMs: Long,
)

internal data class CarPlayback(
  val track: CarTrack?,
  val isPlaying: Boolean,
  /** Position at [receivedAtMs], already latency-corrected by KineSync. */
  val positionMs: Long,
  /** SystemClock.elapsedRealtime() when native received this snapshot. */
  val receivedAtMs: Long,
  val status: String,
  val source: String,
) {
  fun positionAt(nowMs: Long): Long {
    val elapsed = if (isPlaying) (nowMs - receivedAtMs).coerceAtLeast(0L) else 0L
    val raw = (positionMs + elapsed).coerceAtLeast(0L)
    val duration = track?.durationMs ?: 0L
    return if (duration > 0L) raw.coerceAtMost(duration) else raw
  }
}

internal enum class CarLyricsTiming { SYNCED, STATIC, NONE }

internal data class CarLyricLine(
  val startMs: Long,
  val endMs: Long,
  val text: String,
  val translation: String,
)

internal data class CarLyrics(
  val trackId: String,
  val timing: CarLyricsTiming,
  val lines: List<CarLyricLine>,
) {
  companion object {
    val EMPTY = CarLyrics("", CarLyricsTiming.NONE, emptyList())
  }
}

/** [index] is the last line whose start has passed, or -1 before the first line. */
internal data class CarLyricsCursor(val index: Int, val interlude: Boolean)

internal object CarLyricsTimeline {
  /** A line counts as finished this long after its end time. */
  private const val INTERLUDE_GRACE_MS = 1_000L
  /** Only show an instrumental marker for gaps between lines at least this long. */
  private const val INTERLUDE_MIN_GAP_MS = 2_500L

  fun cursorFor(lines: List<CarLyricLine>, positionMs: Long): CarLyricsCursor {
    var low = 0
    var high = lines.size - 1
    var index = -1
    while (low <= high) {
      val mid = (low + high) ushr 1
      if (lines[mid].startMs <= positionMs) {
        index = mid
        low = mid + 1
      } else {
        high = mid - 1
      }
    }
    if (index < 0) {
      return CarLyricsCursor(-1, true)
    }
    val line = lines[index]
    val next = lines.getOrNull(index + 1)
    val ended = line.endMs > line.startMs && positionMs >= line.endMs + INTERLUDE_GRACE_MS
    // Judge the gap itself, not the time left in it, so the marker stays put
    // until the next line actually starts.
    val longGap = next == null || next.startMs - line.endMs >= INTERLUDE_MIN_GAP_MS
    return CarLyricsCursor(index, ended && longGap)
  }

  fun parsePlayback(json: String, receivedAtMs: Long): CarPlayback {
    val root = JSONObject(json)
    val trackJson = root.optJSONObject("track")
    val track = trackJson?.let {
      CarTrack(
        id = it.optString("id"),
        title = it.optString("title"),
        artist = it.optString("artist"),
        album = it.optString("album"),
        artworkUrl = it.optString("artworkUrl"),
        durationMs = it.optDouble("durationMs", 0.0).toLongOrZero(),
      )
    }?.takeIf { it.id.isNotEmpty() }
    return CarPlayback(
      track = track,
      isPlaying = track != null && root.optBoolean("isPlaying", false),
      positionMs = root.optDouble("positionMs", 0.0).toLongOrZero(),
      receivedAtMs = receivedAtMs,
      status = root.optString("status"),
      source = root.optString("source"),
    )
  }

  fun parseLyrics(json: String): CarLyrics {
    val root = JSONObject(json)
    val timing = when (root.optString("timing")) {
      "synced" -> CarLyricsTiming.SYNCED
      "static" -> CarLyricsTiming.STATIC
      else -> CarLyricsTiming.NONE
    }
    val array = root.optJSONArray("lines")
    val lines = ArrayList<CarLyricLine>(array?.length() ?: 0)
    if (array != null) {
      for (i in 0 until array.length()) {
        val line = array.optJSONObject(i) ?: continue
        lines.add(
          CarLyricLine(
            startMs = line.optDouble("s", 0.0).toLongOrZero(),
            endMs = line.optDouble("e", 0.0).toLongOrZero(),
            text = line.optString("t"),
            translation = line.optString("tr"),
          ),
        )
      }
    }
    if (timing == CarLyricsTiming.SYNCED) {
      // KineSync renders lines in order; the binary search needs sorted starts.
      lines.sortBy { it.startMs }
    }
    return CarLyrics(
      trackId = root.optString("trackId"),
      timing = if (lines.isEmpty()) CarLyricsTiming.NONE else timing,
      lines = lines,
    )
  }

  private fun Double.toLongOrZero(): Long = if (isFinite()) toLong().coerceAtLeast(0L) else 0L
}
