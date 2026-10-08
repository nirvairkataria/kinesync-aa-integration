package dev.kineticron.kinesync.androidauto

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

class CarLyricsModelTest {
  private val lines = listOf(
    CarLyricLine(1000, 4000, "one", ""),
    CarLyricLine(4000, 6000, "two", "dos"),
    CarLyricLine(12000, 15000, "three", ""),
  )

  private fun cursor(position: Long, source: List<CarLyricLine> = lines) =
    CarLyricsTimeline.cursorFor(source, position)

  @Test
  fun activeLineFollowsLineStarts() {
    assertEquals(CarLyricsCursor(-1, true), cursor(0))
    assertEquals(CarLyricsCursor(0, false), cursor(1000))
    assertEquals(CarLyricsCursor(0, false), cursor(3999))
    assertEquals(CarLyricsCursor(1, false), cursor(4000))
    assertEquals(CarLyricsCursor(2, false), cursor(12000))
    assertEquals(-1, cursor(5000, emptyList()).index)
  }

  @Test
  fun longGapsShowAnInterludeUntilTheNextLine() {
    assertEquals(CarLyricsCursor(1, false), cursor(6500))
    assertEquals(CarLyricsCursor(1, true), cursor(7500))
    assertEquals(CarLyricsCursor(1, true), cursor(11999))
    assertEquals(CarLyricsCursor(2, true), cursor(99000))
    val tight = listOf(CarLyricLine(0, 1000, "a", ""), CarLyricLine(3000, 4000, "b", ""))
    assertEquals(CarLyricsCursor(0, false), cursor(2500, tight))
    assertEquals(CarLyricsCursor(0, false), cursor(9000, listOf(CarLyricLine(0, 0, "x", ""))))
  }

  @Test
  fun playbackPositionAdvancesFromTheSnapshot() {
    val playback = CarLyricsTimeline.parsePlayback(
      """{"track":{"id":"t1","title":"Song","artist":"A","album":"","artworkUrl":"","durationMs":10000},""" +
        """"isPlaying":true,"positionMs":2500.4,"status":"ok","source":"Spicy"}""",
      receivedAtMs = 100_000,
    )
    assertEquals("Song", playback.track?.title)
    assertEquals(2500L, playback.positionAt(100_000))
    assertEquals(3500L, playback.positionAt(101_000))
    assertEquals(2500L, playback.positionAt(99_000))
    assertEquals(10000L, playback.positionAt(200_000))

    val paused = CarLyricsTimeline.parsePlayback("""{"track":{"id":"t1","title":"S"},"isPlaying":false,"positionMs":700}""", 0)
    assertEquals(700L, paused.positionAt(50_000))

    val idle = CarLyricsTimeline.parsePlayback("""{"track":null,"isPlaying":true,"positionMs":5}""", 0)
    assertNull(idle.track)
    assertFalse(idle.isPlaying)
    assertNull(CarLyricsTimeline.parsePlayback("""{"track":{"id":""},"isPlaying":true}""", 0).track)
  }

  @Test
  fun lyricsParseIntoSortedLines() {
    val lyrics = CarLyricsTimeline.parseLyrics(
      """{"trackId":"t1","timing":"synced","lines":[{"s":5000,"e":6000,"t":"b","tr":""},{"s":1000,"e":2000,"t":"a","tr":"x"}]}""",
    )
    assertEquals(CarLyricsTiming.SYNCED, lyrics.timing)
    assertEquals(listOf("a", "b"), lyrics.lines.map { it.text })
    assertEquals("x", lyrics.lines[0].translation)
    assertEquals(CarLyricsTiming.NONE, CarLyricsTimeline.parseLyrics("""{"trackId":"t1","timing":"synced","lines":[]}""").timing)
    assertEquals(
      CarLyricsTiming.STATIC,
      CarLyricsTimeline.parseLyrics("""{"trackId":"t1","timing":"static","lines":[{"s":0,"e":0,"t":"p","tr":""}]}""").timing,
    )
  }
}
