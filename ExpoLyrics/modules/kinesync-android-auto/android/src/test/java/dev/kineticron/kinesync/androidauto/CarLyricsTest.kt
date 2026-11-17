package dev.kineticron.kinesync.androidauto

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CarLyricsTest {
  private val lyricsJson = """
    {"trackId":"t","timing":"synced","lines":[
      {"s":1000,"e":2000,"t":"Hold me close","tr":"","u":[[0,4,1000,1300],[5,7,1300,1500],[8,13,1500,2000]]},
      {"s":2100,"e":3000,"t":"We are","tr":"Nous sommes","u":[]},
      {"s":9000,"e":10000,"t":"After the break","tr":"","u":[[0,5,9000,10000]]}
    ]}
  """.trimIndent()

  @Test fun parsesTheSnapshot() {
    val lyrics = CarLyricsData.parse(lyricsJson)
    assertTrue(lyrics.synced)
    assertEquals(3, lyrics.lines.size)
    assertEquals(CarUnit(5, 7, 1300, 1500), lyrics.lines[0].units[1])
    assertEquals("Nous sommes", lyrics.lines[1].translation)
  }

  @Test fun theActiveLineIsTheLastStarted() {
    val lines = CarLyricsData.parse(lyricsJson).lines
    assertEquals(-1, CarLyricsTiming.activeLine(lines, 500))
    assertEquals(0, CarLyricsTiming.activeLine(lines, 1000))
    assertEquals(1, CarLyricsTiming.activeLine(lines, 2500))
    assertEquals(2, CarLyricsTiming.activeLine(lines, 9500))
  }

  @Test fun aLongGapIsABreak() {
    val lines = CarLyricsData.parse(lyricsJson).lines
    assertFalse("a short gap keeps the line", CarLyricsTiming.inBreak(lines, 0, 2050))
    assertTrue("6 s before the next line: a break", CarLyricsTiming.inBreak(lines, 1, 4000))
    assertFalse("during the line", CarLyricsTiming.inBreak(lines, 1, 2500))
  }

  @Test fun theSweepFollowsEachSyllable() {
    val line = CarLyricsData.parse(lyricsJson).lines[0]
    assertEquals(0.0, CarLyricsTiming.sungCharacters(line, 900), 1e-9)
    assertEquals(2.0, CarLyricsTiming.sungCharacters(line, 1150), 1e-9) // half of "Hold"
    assertEquals("just before \"Hold\" ends", 3.99, CarLyricsTiming.sungCharacters(line, 1299), 0.01)
    assertEquals("\"me\" starts as \"Hold\" ends: the space between them lights with it", 5.0, CarLyricsTiming.sungCharacters(line, 1300), 1e-9)
    assertEquals(6.0, CarLyricsTiming.sungCharacters(line, 1400), 1e-9) // half of "me"
    assertEquals(13.0, CarLyricsTiming.sungCharacters(line, 5000), 1e-9)
    val lineTimed = CarLyricsData.parse(lyricsJson).lines[1]
    assertEquals("line timing only: lit whole once it starts", 6.0, CarLyricsTiming.sungCharacters(lineTimed, 2100), 1e-9)
  }

  @Test fun theClockRunsBetweenSnapshots() {
    val playing = CarPlayback.parse("""{"track":{"title":"T","durationMs":10000},"isPlaying":true,"positionMs":1000}""", 50_000)
    assertEquals(1500L, playing.positionAt(50_500))
    assertEquals("never past the end", 10000L, playing.positionAt(80_000))
    val paused = CarPlayback.parse("""{"track":{"title":"T"},"isPlaying":false,"positionMs":1000}""", 50_000)
    assertEquals(1000L, paused.positionAt(60_000))
    assertFalse(CarPlayback.parse("""{"track":null,"isPlaying":false,"positionMs":0,"status":"Play a song in Spotify"}""", 0).hasTrack)
  }

  @Test fun inABreakTheScreenMovesOnToTheNextLine() {
    val lines = CarLyricsData.parse(lyricsJson).lines
    assertEquals("before the song: the first line", 0, CarLyricsTiming.focusLine(lines, -1, true))
    assertEquals("singing: that line", 1, CarLyricsTiming.focusLine(lines, 1, false))
    assertEquals("a break: the line coming up", 2, CarLyricsTiming.focusLine(lines, 1, true))
    assertEquals("after the last line: it stays", 2, CarLyricsTiming.focusLine(lines, 2, true))
    assertEquals(-1, CarLyricsTiming.focusLine(emptyList(), -1, false))
  }

  @Test fun theBreakDotsFillUpThroughTheBreak() {
    val lines = CarLyricsData.parse(lyricsJson).lines
    // Line 1 ends at 3000, line 2 starts at 9000.
    assertEquals(0.5, CarLyricsTiming.breakProgress(lines, 1, true, 6000)!!, 1e-9)
    assertEquals(null, CarLyricsTiming.breakProgress(lines, 1, false, 6000))
    assertEquals("no dots after the last line", null, CarLyricsTiming.breakProgress(lines, 2, true, 12000))
  }

  @Test fun theBlurSpreadsColourAndKeepsFlatAreas() {
    val flat = IntArray(16) { 0xFF336699.toInt() }
    assertEquals(flat.toList(), CarBlur.boxBlur(flat, 4, 4, 1, 3).toList())
    val dot = IntArray(25).also { it[12] = 0xFFFFFFFF.toInt() }.also { for (i in it.indices) if (i != 12) it[i] = 0xFF000000.toInt() }
    val blurred = CarBlur.boxBlur(dot, 5, 5, 1, 1)
    assertTrue("the centre dims", (blurred[12] and 255) < 255)
    assertTrue("its neighbours light up", (blurred[11] and 255) > 0)
    assertEquals("opaque", 0xFF, blurred[0] ushr 24)
  }
}
