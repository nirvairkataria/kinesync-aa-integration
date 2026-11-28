package dev.kineticron.kinesync.androidauto

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CarLyricsTest {
  private val lyricsJson = """
    {"trackId":"t","timing":"synced","lines":[
      {"s":1000,"e":2000,"t":"Hold me close","tr":"","u":[[0,4,1000,1300],[5,7,1300,1500],[8,13,1500,2000]]},
      {"s":2100,"e":3000,"t":"We are","tr":"Nous sommes","u":[],"b":"Ah, ah","bu":[[0,3,2200,2400],[4,6,2400,2800]]},
      {"s":9000,"e":10000,"t":"After the break","tr":"","u":[[0,5,9000,10000]]}
    ]}
  """.trimIndent()

  @Test fun parsesTheSnapshot() {
    val lyrics = CarLyricsData.parse(lyricsJson)
    assertTrue(lyrics.synced)
    assertEquals(3, lyrics.lines.size)
    assertEquals(CarUnit(5, 7, 1300, 1500), lyrics.lines[0].units[1])
    assertEquals("Nous sommes", lyrics.lines[1].translation)
    assertEquals("ad-libs: their own line and syllables", "Ah, ah", lyrics.lines[1].background)
    assertEquals(CarUnit(4, 6, 2400, 2800), lyrics.lines[1].backgroundUnits[1])
    assertEquals("", lyrics.lines[0].background)
  }

  @Test fun carriesTheRustPacketWhenSent() {
    val withRust = CarLyricsData.parse("""{"trackId":"t","timing":"synced","lines":[],"rust":"{\"generation\":1}"}""")
    assertEquals("{\"generation\":1}", withRust.rust)
    assertEquals("", CarLyricsData.parse("""{"trackId":"t","timing":"synced","lines":[]}""").rust)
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

  @Test fun theMotionCurvesMatchThePhones() {
    // Values from the app's own curves (cubic-spline, as reference-motion.ts builds them).
    assertEquals(0.95, SpicyMotion.SCALE.at(0.0), 1e-9)
    assertEquals(1.0505, SpicyMotion.SCALE.at(0.7), 1e-9)
    assertEquals(SCALE_AT_035, SpicyMotion.SCALE.at(0.35), 1e-9)
    assertEquals(GLOW_AT_03, SpicyMotion.GLOW.at(0.3), 1e-9)
  }

  @Test fun aSyllableGrowsLiftsAndSettlesAsItIsSung() {
    val word = SpicyMotion.Word(1000, 1400, 4)
    assertFalse("short syllables move as one", word.emphasized)
    word.advance(900, 0.0, snap = true)
    assertEquals("before: small and dim", 0.95, word.motion.scale.p, 1e-9)
    assertEquals(-0.2, word.motion.fill, 1e-9)
    var t = 900L
    while (t < 5000) { t += 16; word.advance(t, 0.016, snap = false) }
    assertEquals("after: full size", 1.0, word.motion.scale.p, 1e-3)
    assertEquals("and lit", 1.0, word.motion.fill, 1e-9)
    assertTrue(word.settled)
  }

  @Test fun aHeldSyllableIsSungLetterByLetter() {
    val word = SpicyMotion.Word(0, 2000, 4)
    assertTrue(word.emphasized)
    word.advance(500, 0.0, snap = true)
    // 1750 ms over 4 letters: at 500 ms the second letter is being sung.
    assertEquals(1.0, word.letters[0].fill, 1e-9)
    assertTrue(word.letters[1].fill > -0.2 && word.letters[1].fill < 1.0)
    assertEquals(-0.2, word.letters[3].fill, 1e-9)
    assertTrue("the sung letter grows most", word.letters[1].scale.p > word.letters[3].scale.p)
  }

  @Test fun theBreakDotsComeAndGoLikeThePhones() {
    val timing = SpicyMotion.dotTiming(0, 6000)
    assertEquals(3, timing.size)
    assertEquals(0L, timing[0].first)
    assertEquals(timing[0].second, timing[1].first)
    assertEquals(0.0, SpicyMotion.dotGroupScale(-1, 0, 6000), 1e-9)
    assertEquals(1.0, SpicyMotion.dotGroupScale(3000, 0, 6000), 1e-9)
    assertTrue("swells before it goes", SpicyMotion.dotGroupScale(5500 + 220, 0, 6000) > 1.0)
    assertEquals(0.0, SpicyMotion.dotGroupScale(5950, 0, 6000), 1e-9)
  }

  @Test fun overlappingLinesAreSungTogether() {
    val lines = CarLyricsData.parse("""
      {"trackId":"t","timing":"synced","lines":[
        {"s":0,"e":3000,"t":"First line","tr":"","u":[[0,5,0,1000],[6,10,1000,3000]]},
        {"s":2500,"e":5000,"t":"Second","tr":"","u":[[0,6,2500,5000]]},
        {"s":5000,"e":6000,"t":"Third","tr":"","u":[],"bu":[[0,2,5000,6500]],"b":"Oh"}
      ]}
    """.trimIndent()).lines
    assertEquals(listOf(0), CarLyricsTiming.singingLines(lines, 1000))
    assertEquals("the next line starts before this one ends: both", listOf(0, 1), CarLyricsTiming.singingLines(lines, 2700))
    assertEquals(listOf(1), CarLyricsTiming.singingLines(lines, 3200))
    assertEquals("background vocals running on keep a line sung", listOf(2), CarLyricsTiming.singingLines(lines, 6200))
    assertEquals(6500L, CarLyricsTiming.endOf(lines[2]))
  }

  private companion object {
    const val SCALE_AT_035 = 1.02890625
    const val GLOW_AT_03 = 1.4166666666666665
  }
}
