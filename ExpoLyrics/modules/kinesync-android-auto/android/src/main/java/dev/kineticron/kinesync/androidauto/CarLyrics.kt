package dev.kineticron.kinesync.androidauto

import org.json.JSONObject

/**
 * The lyrics and playback the car screen shows, parsed from the snapshots
 * KineSync's JS publishes (lib/android-auto-snapshot.ts), and the timing the
 * renderers need: which line is being sung, and how far into its text the
 * singing has got. No Android drawing here, so it is unit-tested on the JVM.
 */
data class CarUnit(val from: Int, val to: Int, val startMs: Long, val endMs: Long)

data class CarLine(
  val startMs: Long,
  val endMs: Long,
  val text: String,
  val translation: String,
  val units: List<CarUnit>,
  /** Background vocals (ad-libs), a smaller line under this one, and their syllables in that text. */
  val background: String = "",
  val backgroundUnits: List<CarUnit> = emptyList(),
)

/**
 * The car's lyrics. `rust` is the same lines as the Rust renderer's track packet
 * (the phone's prepareRustTrack JSON, sent while a car is connected), empty when
 * there is none: the car then draws them itself (CanvasLyricsRenderer).
 */
data class CarLyricsData(val trackId: String, val synced: Boolean, val lines: List<CarLine>, val rust: String = "") {
  companion object {
    val EMPTY = CarLyricsData("", false, emptyList())

    fun parse(json: String): CarLyricsData {
      val root = JSONObject(json)
      val lines = root.optJSONArray("lines")
      val parsed = ArrayList<CarLine>(lines?.length() ?: 0)
      for (i in 0 until (lines?.length() ?: 0)) {
        val line = lines!!.getJSONObject(i)
        parsed.add(CarLine(line.optLong("s"), line.optLong("e"), line.optString("t"), line.optString("tr"), units(line.optJSONArray("u")),
          line.optString("b"), units(line.optJSONArray("bu"))))
      }
      return CarLyricsData(root.optString("trackId"), root.optString("timing") == "synced", parsed, root.optString("rust"))
    }

    private fun units(json: org.json.JSONArray?): List<CarUnit> {
      val units = ArrayList<CarUnit>(json?.length() ?: 0)
      for (k in 0 until (json?.length() ?: 0)) {
        val unit = json!!.getJSONArray(k)
        units.add(CarUnit(unit.getInt(0), unit.getInt(1), unit.getLong(2), unit.getLong(3)))
      }
      return units
    }
  }
}

data class CarPlayback(
  val title: String,
  val artist: String,
  val hasTrack: Boolean,
  val playing: Boolean,
  /** Song position when the snapshot arrived, and when that was (SystemClock.elapsedRealtime). */
  val positionMs: Long,
  val receivedAtMs: Long,
  val durationMs: Long,
  val status: String,
  /** The car's buttons go through KineSync to the Desktop Bridge; otherwise they send media keys on the phone. */
  val desktopControls: Boolean = false,
) {
  /** The song position now: the snapshot's, plus the time since while playing. */
  fun positionAt(nowMs: Long): Long {
    val position = positionMs + if (playing) (nowMs - receivedAtMs).coerceAtLeast(0) else 0
    return if (durationMs > 0) position.coerceAtMost(durationMs) else position
  }

  companion object {
    val EMPTY = CarPlayback("", "", false, false, 0, 0, 0, "Open KineSync on your phone")

    fun parse(json: String, receivedAtMs: Long): CarPlayback {
      val root = JSONObject(json)
      val track = root.optJSONObject("track")
      return CarPlayback(
        title = track?.optString("title").orEmpty(),
        artist = track?.optString("artist").orEmpty(),
        hasTrack = track != null,
        playing = root.optBoolean("isPlaying"),
        positionMs = root.optLong("positionMs"),
        receivedAtMs = receivedAtMs,
        durationMs = track?.optLong("durationMs") ?: 0,
        status = root.optString("status"),
        desktopControls = root.optString("controls") == "desktop",
      )
    }
  }
}

object CarLyricsTiming {
  /** After a line ends, a gap this long shows the next line coming up instead (an instrumental break). */
  const val BREAK_MS = 3000L

  /** The line being sung at `positionMs`: the last one started, or -1 before the first. */
  fun activeLine(lines: List<CarLine>, positionMs: Long): Int {
    var active = -1
    for (i in lines.indices) {
      if (lines[i].startMs <= positionMs) active = i else break
    }
    return active
  }

  /** In a break: the active line ended a while ago and the next one has not started. */
  fun inBreak(lines: List<CarLine>, active: Int, positionMs: Long): Boolean {
    if (active < 0) return lines.isNotEmpty() && lines[0].startMs - positionMs > BREAK_MS
    val line = lines[active]
    val next = lines.getOrNull(active + 1)
    return positionMs > line.endMs && (next == null || next.startMs - line.endMs >= BREAK_MS)
  }

  /** When a line's singing ends: its end, or its last syllable's (background vocals too) if later. */
  fun endOf(line: CarLine): Long =
    maxOf(line.endMs, line.units.maxOfOrNull { it.endMs } ?: 0L, line.backgroundUnits.maxOfOrNull { it.endMs } ?: 0L)

  /**
   * The lines being sung at `positionMs`, earliest first: every line started
   * and not yet ended. Usually one; two when a line starts before the one
   * before it ends (overlapping voices), and the phone lights both.
   */
  fun singingLines(lines: List<CarLine>, positionMs: Long): List<Int> {
    val singing = ArrayList<Int>(2)
    for (i in lines.indices) {
      if (lines[i].startMs > positionMs) break
      if (positionMs < endOf(lines[i])) singing.add(i)
    }
    return singing
  }

  /**
   * The line the screen scrolls to: the one being sung or, in a break and
   * before the first line, the one coming up. -1 with no lines.
   */
  fun focusLine(lines: List<CarLine>, active: Int, inBreak: Boolean): Int {
    if (lines.isEmpty()) return -1
    if (active < 0) return 0
    return if (inBreak && active + 1 < lines.size) active + 1 else active
  }

  /**
   * How far through a break (0 to 1) the song is, for the dots that fill up
   * as it goes: from the end of the line before (or the song's start) to the
   * next line. Null outside a break, and after the last line.
   */
  fun breakProgress(lines: List<CarLine>, active: Int, inBreak: Boolean, positionMs: Long): Double? {
    if (!inBreak) return null
    val next = lines.getOrNull(active + 1) ?: return null
    val start = if (active < 0) 0L else lines[active].endMs
    val span = (next.startMs - start).coerceAtLeast(1)
    return ((positionMs - start).toDouble() / span).coerceIn(0.0, 1.0)
  }

  /**
   * How much of the line's text is sung: a character count with a fraction,
   * so the highlight sweeps through each syllable over its time. A line
   * without syllable timing lights up whole once it starts.
   */
  fun sungCharacters(line: CarLine, positionMs: Long): Double {
    if (positionMs < line.startMs) return 0.0
    if (line.units.isEmpty()) return line.text.length.toDouble()
    var sung = 0.0
    for (unit in line.units) {
      if (unit.startMs > positionMs) continue
      val span = (unit.endMs - unit.startMs).coerceAtLeast(1)
      val progress = ((positionMs - unit.startMs).toDouble() / span).coerceIn(0.0, 1.0)
      sung = maxOf(sung, unit.from + (unit.to - unit.from) * progress)
    }
    return sung.coerceAtMost(line.text.length.toDouble())
  }
}
