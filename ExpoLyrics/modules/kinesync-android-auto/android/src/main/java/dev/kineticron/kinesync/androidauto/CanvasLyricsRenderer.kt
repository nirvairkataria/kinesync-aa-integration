package dev.kineticron.kinesync.androidauto

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffColorFilter
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils
import android.view.Surface
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min

/**
 * The placeholder car renderer, drawn to look like KineSync's lyrics on the
 * phone: the song's cover blurred behind everything, the whole song's lines
 * in a column that glides up as the song goes (lines below following a beat
 * later), the line being sung full size and lit with a soft-edged sweep
 * through each syllable, the others smaller and dimmer the further
 * away they are, and dots that fill up in instrumental breaks. Plain Android
 * drawing; KineSync's Rust renderer replaces it once its Android version is
 * ready.
 */
class CanvasLyricsRenderer(private val context: Context) : CarLyricsRenderer {
  private val density = context.resources.displayMetrics.density
  private val artwork = CarArtwork { CarLyricsState.changed() }

  private val bold = font("SF-Pro-Display-Bold.otf", Typeface.DEFAULT_BOLD)
  private val regular = font("SF-Pro-Display-Regular.otf", Typeface.DEFAULT)
  private fun font(asset: String, fallback: Typeface): Typeface =
    try { Typeface.createFromAsset(context.assets, asset) } catch (_: Exception) { fallback }

  private fun textPaint(typeface: Typeface) = TextPaint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply {
    color = Color.WHITE
    this.typeface = typeface
  }
  /** Shared by every line's layout: a layout reads its paint when it draws, so each draw sets the alpha it needs. */
  private val linePaint = textPaint(bold)
  private val translationPaint = textPaint(regular)
  /** Background vocals (ad-libs): a smaller line under the main one, as on the phone. */
  private val backgroundPaint = textPaint(bold)
  private val titlePaint = textPaint(bold)
  private val artistPaint = textPaint(regular)
  private val messagePaint = textPaint(bold)
  private val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE }

  /** One lyric line laid out, and where it is on screen now (animated towards where it should be). */
  private class Block(val line: CarLine, val main: StaticLayout, val background: StaticLayout?, val translation: StaticLayout?, gap: Float) {
    /** The background vocals' line just under the main one, then the translation. */
    val backgroundTop = main.height + gap * 0.4f
    val translationTop = (background?.let { backgroundTop + it.height } ?: main.height.toFloat()) + gap
    val height = translation?.let { translationTop + it.height } ?: background?.let { backgroundTop + it.height } ?: main.height.toFloat()
    var y = Float.NaN
    var scale = INACTIVE_SCALE
    var alpha = 0f
    /** Its text cut into syllables and the text between them, placed on the layout's lines (built when first sung). */
    var pieces: List<Piece>? = null
    var backgroundPieces: List<Piece>? = null
    /** Where it was drawn in the last frame (screen pixels), for taps; NaN when it was not drawn. */
    var drawnTop = Float.NaN
    var drawnBottom = Float.NaN
  }

  /**
   * A run of a line's text on one layout line: a syllable (`unit` >= 0), or
   * text between syllables (`unit` -1), which lights up with the syllable
   * before it (`after`, -1 for none: with the line).
   */
  private class Piece(val unit: Int, val after: Int, val start: Int, val end: Int, val x0: Float, val x1: Float, val baseline: Float) {
    /** Each letter's left edge, then the right edge of the last (for syllables sung letter by letter). */
    var letterX: FloatArray? = null
    /**
     * The whole word this syllable belongs to (syllables touching on one layout
     * line): syllables grow and shrink around the word's centre, not their own,
     * so the word stays joined instead of gaping between unsung syllables.
     */
    var wordX0 = x0
    var wordX1 = x1
  }

  private var blocks: List<Block> = emptyList()
  private var builtFor: Triple<CarLyricsData, Int, Float>? = null
  private var lastFrameMs = 0L
  /** Time that runs while the song plays: turns the background. */
  private var clockMs = 0.0
  /** The syllables' motion on each line being sung (two at once when voices overlap). */
  private class LineMotion(line: CarLine) {
    val words = line.units.map { SpicyMotion.Word(it.startMs, it.endMs, it.to - it.from) }
    val background = line.backgroundUnits.map { SpicyMotion.Word(it.startMs, it.endMs, it.to - it.from) }
  }
  private val motions = HashMap<Block, LineMotion>()
  /** The song time the motion was last advanced to. */
  private var lastPosition = -1L
  /** The break dots: their motion, the break they belong to, and how open their slot is (0 to 1). */
  private val dots = List(3) { SpicyMotion.Dot() }
  private var dotsBreak: Pair<Long, Long>? = null
  private var dotsSlot = 0f
  /** Touch scrolling: how far the finger has moved the lyrics, the fling's speed, and the last touch. */
  private var userOffset = 0f
  private var flingVelocity = 0f
  private var lastTouchMs = 0L
  /** A tapped line, lit up briefly (the first tap of a double tap). */
  private var markedLine = -1
  private var markedAtMs = 0L
  private var drawnLeft = 0f
  private var drawnRight = 0f
  private val headerRect = RectF()
  /** Where each line should be, reused between frames. */
  private var targetsBuffer = FloatArray(0)

  override fun draw(surface: Surface, width: Int, height: Int, area: Rect, lyrics: CarLyricsData, playback: CarPlayback, artwork: String, nowMs: Long): Boolean {
    val canvas = surface.lockHardwareCanvas()
    val again = try {
      paint(canvas, width, height, area, lyrics, playback, artwork, nowMs)
    } finally {
      surface.unlockCanvasAndPost(canvas)
    }
    return again || playback.playing
  }

  /** Returns true while something is still moving. */
  private fun paint(canvas: Canvas, width: Int, height: Int, area: Rect, lyrics: CarLyricsData, playback: CarPlayback, artworkUri: String, nowMs: Long): Boolean {
    val dt = if (lastFrameMs == 0L) 0f else ((nowMs - lastFrameMs) / 1000f).coerceIn(0f, 0.1f)
    lastFrameMs = nowMs
    if (playback.playing) clockMs += dt * 1000.0

    artwork.request(if (playback.hasTrack) artworkUri else "")
    artwork.drawBackground(canvas, width, height, clockMs, nowMs)
    var moving = artwork.fading(nowMs)

    // Split screen (a card beside the media card) or the whole screen.
    val compact = area.width() < area.height() * 1.45f
    val margin = (area.width() * 0.045f).coerceAtLeast(12 * density)
    val left = area.left + margin
    val textWidth = (area.width() - 2 * margin).toInt().coerceAtLeast(1)
    // Sized to read at a glance in the car, times the size picked with the car's text size button.
    val base = min(area.height() * 0.15f, area.width() * (if (compact) 0.085f else 0.075f))
    val big = (base * CarLyricsState.textScale).coerceAtLeast(18 * density)
    val tiny = base * 0.4f

    // The song at the top on the whole screen: its cover, title and artist, as
    // on the phone. Split screen leaves it out: the media card beside it has it.
    // Android Auto keeps a row clear at the top for its button (the area starts
    // below it), so the song goes in that row, left of the button, and the
    // lyrics get the whole area. While Google Maps navigates, its step takes the
    // song's place there: the turn arrow, the instruction and the arrival time.
    val directions = CarLyricsState.directions
    val band = area.top.toFloat()
    val inBand = band >= tiny * 2.6f
    var listTop = area.top + margin * (if (inBand) 0.35f else 0.6f)
    if ((playback.hasTrack || directions != null) && !compact) {
      val cover = if (inBand) min(tiny * 3.2f, band * 0.74f) else tiny * 3.2f
      val headTiny = if (inBand) min(tiny, cover / 2.5f) else tiny
      val headerTop = if (inBand) (band - cover) / 2f else area.top + margin * 0.6f
      // In the row, stop short of the buttons on the right (four, each about a row's height wide).
      val right = if (inBand) area.right - band * 4.6f else (left + textWidth)
      headerRect.set(left, headerTop, left + cover, headerTop + cover)
      val hasImage = if (directions != null) drawArrow(canvas, directions, headerRect)
        else artwork.drawCover(canvas, headerRect, cover * 0.14f, nowMs)
      val heading = directions?.instruction ?: playback.title
      val subheading = if (directions != null) listOf(directions.detail, directions.arrival).filter { it.isNotBlank() }.joinToString("  ·  ")
        else playback.artist
      val textLeft = if (hasImage) left + cover + headTiny * 0.8f else left
      val headingWidth = (right - textLeft).toInt().coerceAtLeast(1)
      titlePaint.textSize = headTiny * 1.12f
      artistPaint.textSize = headTiny
      val title = cached(heading, titlePaint, headingWidth, 1)
      val artist = cached(subheading, artistPaint, headingWidth, 1)
      val textHeight = title.height + if (subheading.isNotBlank()) artist.height + headTiny * 0.1f else 0f
      val blockHeight = if (hasImage) cover else textHeight
      var y = headerTop + (blockHeight - textHeight) / 2f
      titlePaint.alpha = 255
      drawLayout(canvas, title, textLeft, y)
      if (subheading.isNotBlank()) {
        y += title.height + headTiny * 0.1f
        artistPaint.alpha = 170
        drawLayout(canvas, artist, textLeft, y)
      }
      if (!inBand) listTop = headerTop + blockHeight + big * 0.3f
    } else if (directions != null) {
      // Split screen: one slim line above the lyrics, the arrow and the instruction.
      val size = tiny * 1.9f
      headerRect.set(left, listTop, left + size, listTop + size)
      val hasArrow = drawArrow(canvas, directions, headerRect)
      val textLeft = if (hasArrow) left + size + tiny * 0.6f else left
      titlePaint.textSize = tiny * 1.12f
      titlePaint.alpha = 255
      val line = cached(directions.instruction, titlePaint, (area.right - margin - textLeft).toInt().coerceAtLeast(1), 1)
      drawLayout(canvas, line, textLeft, listTop + (size - line.height) / 2f)
      listTop += size + tiny * 0.8f
    }
    val listBottom = area.bottom.toFloat()

    // A screen with nothing to sync (a status message): only the background moves,
    // so half the frame rate is plenty there.
    messageScreen = !playback.hasTrack || lyrics.lines.isEmpty() || !lyrics.synced
    if (messageScreen) {
      blocks = emptyList()
      builtFor = null
      val message = when {
        playback.hasTrack && lyrics.lines.isNotEmpty() -> "These lyrics have no timing"
        else -> playback.status.ifBlank { if (playback.hasTrack) "No lyrics for this song" else "Play a song in Spotify" }
      }
      messagePaint.textSize = big * 0.7f
      messagePaint.alpha = 200
      val layout = cached(message, messagePaint, textWidth, 3)
      drawLayout(canvas, layout, left, (listTop + listBottom) / 2f - layout.height / 2f)
      return moving
    }

    rebuild(lyrics, textWidth, big)
    val position = playback.positionAt(nowMs)
    val lines = lyrics.lines
    val active = CarLyricsTiming.activeLine(lines, position)
    val inBreak = CarLyricsTiming.inBreak(lines, active, position)
    // Every line still being sung is lit; the screen stays on the earliest, so
    // a line ending under the next one stays in view with the next below it.
    val singing = if (inBreak) emptyList() else CarLyricsTiming.singingLines(lines, position).ifEmpty { if (active >= 0) listOf(active) else emptyList() }
    val focus = singing.firstOrNull() ?: CarLyricsTiming.focusLine(lines, active, inBreak)
    val breakProgress = CarLyricsTiming.breakProgress(lines, active, inBreak, position)
    val next = lines.getOrNull(active + 1)
    // A seek or a new line: the motion jumps to where it should be instead of springing there.
    val jumped = lastPosition < 0 || position < lastPosition - 50 || abs(position - lastPosition) > 1000
    lastPosition = position

    // The sung line's syllables: grow, lift and glow as they are sung (the phone's Spicy motion).
    motions.keys.retainAll { block -> singing.any { blocks.getOrNull(it) === block } }
    for (index in singing) {
      val block = blocks.getOrNull(index) ?: continue
      var fresh = false
      val motion = motions.getOrPut(block) { fresh = true; LineMotion(block.line) }
      for (word in motion.words) {
        word.advance(position, dt.toDouble(), jumped || fresh)
        if (!word.settled) moving = true
      }
      for (word in motion.background) {
        word.advance(position, dt.toDouble(), jumped || fresh)
        if (!word.settled) moving = true
      }
    }

    // A break: three dots that fill one after another, as on the phone.
    val breakSpan = if (breakProgress != null && next != null) (if (active < 0) 0L else lines[active].endMs) to next.startMs else null
    if (breakSpan != null && breakSpan != dotsBreak) dotsBreak = breakSpan
    val shownBreak = dotsBreak
    val dotsOpen = breakSpan != null && position < breakSpan.second - 500
    val fadeStep = 1f - exp(-dt / FADE_SECONDS)
    dotsSlot += ((if (dotsOpen) 1f else 0f) - dotsSlot) * (if (dt == 0f) 1f else 1f - exp(-dt / 0.13f))
    if (abs(dotsSlot - (if (dotsOpen) 1f else 0f)) > 0.005f) moving = true
    if (shownBreak != null) {
      SpicyMotion.dotTiming(shownBreak.first, shownBreak.second).forEachIndexed { i, (start, end) ->
        dots[i].advance(position, start, end, dt.toDouble(), jumped)
      }
    }

    // The line in focus sits at the top of the list, so the lyrics fill the
    // screen from there down; earlier lines glide up and fade out above it.
    val anchor = listTop
    val gap = big * 0.45f
    val dotsSpace = big * 1.0f

    // Where each line should be: stacked from the one in focus, room for the dots above it in a break.
    var offset = 0f
    val focusBlock = blocks[focus]
    if (targetsBuffer.size < blocks.size) targetsBuffer = FloatArray(blocks.size)
    val targets = targetsBuffer
    targets[focus] = anchor + dotsSpace * dotsSlot
    for (i in focus - 1 downTo 0) {
      offset -= blocks[i].height + gap
      targets[i] = anchor + offset
    }
    offset = focusBlock.height + gap
    for (i in focus + 1 until blocks.size) {
      targets[i] = targets[focus] + offset
      offset += blocks[i].height + gap
    }

    // Touch scrolling: the finger moves the lyrics, a fling carries on and slows,
    // and a few seconds after the last touch they glide back to the song.
    if (flingVelocity != 0f) {
      userOffset += flingVelocity * dt
      flingVelocity *= exp(-dt * 4f)
      if (abs(flingVelocity) < 30f) flingVelocity = 0f
      lastTouchMs = nowMs
    }
    if (userOffset != 0f && flingVelocity == 0f && nowMs - lastTouchMs > FOLLOW_AFTER_MS) {
      userOffset += -userOffset * (if (dt == 0f) 1f else 1f - exp(-dt / 0.2f))
      if (abs(userOffset) < 0.5f) userOffset = 0f
    }
    // No further than the first line at the top or the last line at the top.
    userOffset = userOffset.coerceIn(anchor - targets[blocks.size - 1], max(0f, anchor - targets[0]))
    if (userOffset != 0f || flingVelocity != 0f) moving = true
    drawnLeft = area.left.toFloat()
    drawnRight = area.right.toFloat()
    val marked = if (nowMs - markedAtMs < MARK_MS) markedLine else -1
    val browsing = userOffset != 0f || flingVelocity != 0f
    if (marked >= 0) moving = true

    canvas.save()
    canvas.clipRect(area.left.toFloat(), max(listTop - big * 0.2f, area.top.toFloat()), area.right.toFloat(), listBottom)
    // Short: a line leaving at the top is gone by the time it is half out of view.
    val fadeTop = big * 0.6f
    val fadeBottom = big * 2f
    for ((i, block) in blocks.withIndex()) {
      val target = targets[i]
      val distance = abs(i - focus)
      // Lines further below follow a little later, so the column ripples up as on the phone.
      val lag = if (i > focus) 1f + 0.18f * min(distance, 6) else 1f
      val lineStep = if (dt == 0f) 1f else 1f - exp(-dt / (MOVE_SECONDS * lag))
      if (block.y.isNaN() || abs(target - block.y) > (listBottom - listTop) * 3f) block.y = target
      else block.y += (target - block.y) * lineStep
      val isSinging = i in singing
      val targetScale = if (isSinging) 1f else INACTIVE_SCALE
      // While the lyrics are being scrolled, every line is clear and evenly lit, to read
      // (as on the phone); following the song, they dim with distance.
      val targetAlpha = when {
        isSinging -> 1f
        browsing -> BROWSE_ALPHA
        else -> ((if (i < focus) 0.36f else 0.46f) - 0.06f * (distance - 1)).coerceAtLeast(0.16f)
      }
      if (block.alpha == 0f && dt == 0f) {
        block.scale = targetScale
        block.alpha = targetAlpha
      } else {
        block.scale += (targetScale - block.scale) * fadeStep
        block.alpha += (targetAlpha - block.alpha) * fadeStep
      }
      if (abs(target - block.y) > 0.5f || abs(targetScale - block.scale) > 0.002f || abs(targetAlpha - block.alpha) > 0.01f) moving = true

      val top = block.y + userOffset
      val bottom = top + block.height
      block.drawnTop = Float.NaN
      block.drawnBottom = Float.NaN
      if (bottom < listTop - big || top > listBottom) continue
      // Lines fade out at the top and bottom edges of the list.
      val edge = min(((top - listTop) / fadeTop + 1f).coerceIn(0f, 1f), ((listBottom - bottom) / fadeBottom + 1f).coerceIn(0f, 1f))
      if (edge <= 0f) continue
      block.drawnTop = max(top, listTop)
      block.drawnBottom = bottom
      canvas.save()
      canvas.translate(left, top)
      // Scaled from the line's left edge, as the phone does.
      canvas.scale(block.scale, block.scale, 0f, block.height / 2f)
      val motion = motions[block]
      if (isSinging && motion != null) drawSinging(canvas, block, motion, position, edge)
      // A tapped line lights up until the second tap (or it times out).
      else if (i == marked) drawResting(canvas, block, 0.9f * edge)
      else drawResting(canvas, block, block.alpha * edge)
      canvas.restore()
    }
    if (shownBreak != null && dotsSlot > 0.01f) drawDots(canvas, left, anchor + dotsSpace * dotsSlot * 0.42f, big, position, shownBreak)
    canvas.restore()
    return moving
  }

  /**
   * The line being sung, as the phone's Spicy style draws it: each syllable
   * fills from dim to bright with a short soft edge over its time, growing,
   * lifting and glowing as it goes; a held syllable does it letter by letter.
   * Its background vocals do the same on their smaller line under it.
   */
  private fun drawSinging(canvas: Canvas, block: Block, motion: LineMotion, position: Long, edge: Float) {
    val line = block.line
    val main = block.pieces ?: piecesOf(block.main, line.text, line.units).also { block.pieces = it }
    drawVoice(canvas, block.main, line.text, line.units, main, motion.words, position, line.startMs, edge, 1f, SPICY_DARK)
    block.background?.let { layout ->
      val pieces = block.backgroundPieces ?: piecesOf(layout, line.background, line.backgroundUnits).also { block.backgroundPieces = it }
      val start = line.backgroundUnits.firstOrNull()?.startMs ?: line.startMs
      canvas.save()
      canvas.translate(0f, block.backgroundTop)
      drawVoice(canvas, layout, line.background, line.backgroundUnits, pieces, motion.background, position, start, edge, BACKGROUND_BRIGHT, BACKGROUND_DARK)
      canvas.restore()
    }
    block.translation?.let {
      translationPaint.alpha = (200 * edge).toInt()
      canvas.save()
      canvas.translate(0f, block.translationTop)
      it.draw(canvas)
      canvas.restore()
    }
  }

  /** One voice (the main line or its background vocals) on the sung line, syllable by syllable. */
  private fun drawVoice(canvas: Canvas, layout: StaticLayout, text: String, units: List<CarUnit>, pieces: List<Piece>, motion: List<SpicyMotion.Word>,
    position: Long, start: Long, edge: Float, brightAlpha: Float, darkAlpha: Float) {
    val paint = layout.paint
    val size = paint.textSize
    val glowScale = size / 40f
    val bright = Color.argb((255 * brightAlpha * edge).toInt(), 255, 255, 255)
    val dark = Color.argb((255 * darkAlpha * edge).toInt(), 255, 255, 255)
    paint.alpha = 255
    for (piece in pieces) {
      val word = motion.getOrNull(piece.unit)
      if (word == null) {
        // Text between syllables (or a line without them): lit once the syllable before it is sung.
        val lit = if (piece.after >= 0) position >= units[piece.after].endMs else position >= start
        paint.shader = null
        paint.color = if (lit) bright else dark
        canvas.drawText(text, piece.start, piece.end, piece.x0, piece.baseline, paint)
        continue
      }
      canvas.save()
      val m = word.motion
      val cy = piece.baseline - size * 0.35f
      canvas.translate(0f, (m.y.p * size).toFloat())
      canvas.scale(m.scale.p.toFloat(), m.scale.p.toFloat(), (piece.wordX0 + piece.wordX1) / 2f, cy)
      if (word.emphasized) {
        val xs = letterX(paint, text, piece)
        val unitFrom = units[piece.unit].from
        for (c in piece.start until piece.end) {
          val letter = word.letters.getOrNull(c - unitFrom) ?: continue
          val x0 = xs[c - piece.start]
          val x1 = xs[c - piece.start + 1]
          canvas.save()
          canvas.translate(0f, (letter.y.p * size).toFloat())
          canvas.scale(letter.scale.p.toFloat(), letter.scale.p.toFloat(), (x0 + x1) / 2f, cy)
          val glow = SpicyMotion.clamp01(letter.glow.p * 1.85) * 0.5
          drawFilled(canvas, paint, text, c, c + 1, x0, x1, piece.baseline, letter.fill, bright, dark, glow, (4 + 12 * letter.glow.p) / 2 * glowScale)
          canvas.restore()
        }
      } else {
        val glow = SpicyMotion.clamp01(m.glow.p * 0.35) * 0.5
        drawFilled(canvas, paint, text, piece.start, piece.end, piece.x0, piece.x1, piece.baseline, m.fill, bright, dark, glow, (4 + 2 * m.glow.p) / 2 * glowScale)
      }
      canvas.restore()
    }
    paint.shader = null
    paint.clearShadowLayer()
    paint.color = Color.WHITE
  }

  /**
   * The soft fill edge: one gradient from 0 to 1, placed with its local matrix,
   * instead of a new gradient per syllable per frame (garbage collection pauses).
   * Rebuilt only when its colours change.
   */
  private var fillGradient: LinearGradient? = null
  private var fillColors = 0L
  private val fillMatrix = Matrix()
  private fun fillShader(x: Float, span: Float, bright: Int, dark: Int): Shader {
    val key = (bright.toLong() shl 32) or (dark.toLong() and 0xffffffffL)
    val gradient = fillGradient?.takeIf { fillColors == key }
      ?: LinearGradient(0f, 0f, 1f, 0f, bright, dark, Shader.TileMode.CLAMP).also { fillGradient = it; fillColors = key }
    fillMatrix.setScale(span.coerceAtLeast(0.01f), 1f)
    fillMatrix.postTranslate(x, 0f)
    gradient.setLocalMatrix(fillMatrix)
    return gradient
  }

  /** Text from `start` to `end`, bright up to `fill` of its width and dim after, with a soft edge a fifth of its width; glowing by `glow`. */
  private fun drawFilled(canvas: Canvas, paint: TextPaint, text: String, start: Int, end: Int, x0: Float, x1: Float, baseline: Float, fill: Double, bright: Int, dark: Int, glow: Double, radius: Double) {
    val width = (x1 - x0).coerceAtLeast(1f)
    val x = x0 + width * fill.toFloat()
    if (fill >= 1.0 || fill <= -0.2) {
      paint.shader = null
      paint.color = if (fill >= 1.0) bright else dark
    } else {
      paint.color = Color.WHITE
      paint.shader = fillShader(x, width * 0.2f, bright, dark)
    }
    if (glow > 0.002 && radius > 0.05) paint.setShadowLayer(radius.toFloat(), 0f, 0f, Color.argb((255 * glow).toInt(), 255, 255, 255))
    else paint.clearShadowLayer()
    canvas.drawText(text, start, end, x0, baseline, paint)
  }

  /** Cut a voice's text into syllables and the text between them, each run on one layout line. */
  private fun piecesOf(layout: StaticLayout, text: String, units: List<CarUnit>): List<Piece> {
    val paint = layout.paint
    data class Run(val from: Int, val to: Int, val unit: Int, val after: Int)
    val runs = ArrayList<Run>()
    var cursor = 0
    var last = -1
    for ((u, unit) in units.withIndex()) {
      val from = unit.from.coerceIn(cursor, text.length)
      val to = unit.to.coerceIn(from, text.length)
      if (from > cursor) runs.add(Run(cursor, from, -1, last))
      if (to > from) {
        runs.add(Run(from, to, u, u))
        last = u
      }
      cursor = maxOf(cursor, to)
    }
    if (cursor < text.length) runs.add(Run(cursor, text.length, -1, last))

    val pieces = ArrayList<Piece>()
    // Text past an ellipsis (a line longer than the layout's lines) is not drawn.
    val lastLine = layout.lineCount - 1
    val visibleEnd = if (layout.getEllipsisCount(lastLine) > 0) layout.getLineStart(lastLine) + layout.getEllipsisStart(lastLine) else text.length
    for (run in runs) {
      var from = run.from
      val to = minOf(run.to, visibleEnd)
      while (from < to) {
        val line = layout.getLineForOffset(from)
        val end = minOf(to, layout.getLineEnd(line))
        if (end <= from) break
        val x0 = layout.getPrimaryHorizontal(from)
        val x1 = x0 + paint.measureText(text, from, end)
        pieces.add(Piece(run.unit, run.after, from, end, x0, x1, layout.getLineBaseline(line).toFloat()))
        from = end
      }
    }
    // Join syllables that touch (no text between them, same line) into words.
    var first = 0
    while (first < pieces.size) {
      var last = first
      while (last + 1 < pieces.size && pieces[last].unit >= 0 && pieces[last + 1].unit >= 0 &&
        pieces[last + 1].start == pieces[last].end && pieces[last + 1].baseline == pieces[last].baseline) last++
      for (k in first..last) {
        pieces[k].wordX0 = pieces[first].x0
        pieces[k].wordX1 = pieces[last].x1
      }
      first = last + 1
    }
    return pieces
  }

  private fun letterX(paint: TextPaint, text: String, piece: Piece): FloatArray {
    piece.letterX?.let { return it }
    val xs = FloatArray(piece.end - piece.start + 1)
    xs[0] = piece.x0
    for (c in piece.start until piece.end) xs[c - piece.start + 1] = piece.x0 + paint.measureText(text, piece.start, c + 1)
    piece.letterX = xs
    return xs
  }

  /**
   * Any other line: dimmed by its distance. (No per-line blur: drawing each line
   * once into a cached blurred layer could leave a line invisible for the rest
   * of the song, and on a car screen the dimming does most of the work.)
   */
  private fun drawResting(canvas: Canvas, block: Block, alpha: Float) {
    linePaint.shader = null
    linePaint.alpha = (255 * alpha).toInt()
    block.main.draw(canvas)
    block.background?.let {
      backgroundPaint.shader = null
      backgroundPaint.alpha = (255 * alpha * BACKGROUND_BRIGHT).toInt()
      canvas.save()
      canvas.translate(0f, block.backgroundTop)
      it.draw(canvas)
      canvas.restore()
    }
    block.translation?.let {
      translationPaint.alpha = (255 * alpha * 0.8f).toInt()
      canvas.save()
      canvas.translate(0f, block.translationTop)
      it.draw(canvas)
      canvas.restore()
    }
  }

  /**
   * The break dots, as the phone's Spicy style draws them: the group grows in,
   * each dot brightens, grows, hops and glows over its third of the break, and
   * the group swells and shrinks away half a second before the next line.
   */
  private fun drawDots(canvas: Canvas, left: Float, centerY: Float, size: Float, position: Long, span: Pair<Long, Long>) {
    val (start, end) = span
    val group = SpicyMotion.dotGroupScale(position, start, end).toFloat()
    val hideAt = end - 500
    val opacity = if (position < hideAt) ((position - start) / 140f).coerceIn(0f, 1f) else (1f - (position - hideAt) / 140f).coerceIn(0f, 1f)
    if (group <= 0.001f || opacity <= 0f) return
    val radius = size * 0.2f
    val step = radius * 2f + size * 0.12f
    val groupCenter = left + radius + step
    canvas.save()
    canvas.scale(group, group, groupCenter, centerY)
    for ((i, dot) in dots.withIndex()) {
      val cx = left + radius + i * step
      val cy = centerY + (dot.y.p * size).toFloat()
      val glow = dot.glow.p.coerceIn(0.0, 1.0)
      dotPaint.alpha = (255 * 0.85 * dot.opacity.p.coerceIn(0.0, 1.0) * opacity).toInt()
      if (glow > 0.002) dotPaint.setShadowLayer(((4 + 6 * glow) / 2 * size / 40f).toFloat(), 0f, 0f, Color.argb((255 * minOf(1.0, glow * 0.9) * opacity).toInt(), 255, 255, 255))
      else dotPaint.clearShadowLayer()
      canvas.drawCircle(cx, cy, radius * dot.scale.p.toFloat(), dotPaint)
    }
    dotPaint.clearShadowLayer()
    canvas.restore()
  }

  /** Lay out the song's lines again when the lyrics, the width or the size changes. */
  private fun rebuild(lyrics: CarLyricsData, width: Int, size: Float) {
    val key = Triple(lyrics, width, size)
    if (builtFor == key) return
    val sameSong = builtFor?.first?.trackId == lyrics.trackId && blocks.size == lyrics.lines.size
    val previous = blocks
    builtFor = key
    linePaint.textSize = size
    translationPaint.textSize = size * 0.5f
    backgroundPaint.textSize = size * BACKGROUND_SIZE
    motions.clear()
    blocks = lyrics.lines.map { line ->
      Block(
        line,
        build(line.text, linePaint, width, 4),
        line.background.takeIf { it.isNotBlank() }?.let { build(it, backgroundPaint, width, 2) },
        line.translation.takeIf { it.isNotBlank() }?.let { build(it, translationPaint, width, 2) },
        size * 0.18f,
      )
    }
    // The same song laid out again (a resize, a translation turned on): keep the lines where they are.
    if (sameSong) blocks.forEachIndexed { i, block ->
      block.y = previous[i].y
      block.scale = previous[i].scale
      block.alpha = previous[i].alpha
    } else {
      // A new song: follow it from the start.
      lastFrameMs = 0L
      follow()
    }
  }

  /** Maps' turn arrow in `rect`, white for the dark screen. Returns false with no arrow. */
  private fun drawArrow(canvas: Canvas, directions: CarDirections, rect: RectF): Boolean {
    val bitmap = directions.arrow?.takeIf { !it.isRecycled } ?: return false
    canvas.drawBitmap(bitmap, null, rect, arrowPaint)
    return true
  }
  private val arrowPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
    colorFilter = PorterDuffColorFilter(Color.WHITE, PorterDuff.Mode.SRC_IN)
  }

  private fun build(text: String, paint: TextPaint, width: Int, maxLines: Int): StaticLayout =
    StaticLayout.Builder.obtain(text, 0, text.length, paint, width)
      .setAlignment(Layout.Alignment.ALIGN_NORMAL)
      .setLineSpacing(0f, 1.0f)
      .setIncludePad(false)
      .setMaxLines(maxLines)
      .setEllipsize(TextUtils.TruncateAt.END)
      .build()

  /** The heading and messages, laid out once while their text, paint, width and size stay. */
  private data class TextKey(val paint: Int, val text: String, val width: Int, val size: Float, val maxLines: Int)
  private val headings = HashMap<TextKey, StaticLayout>()
  private fun cached(text: String, paint: TextPaint, width: Int, maxLines: Int): StaticLayout {
    val key = TextKey(System.identityHashCode(paint), text, width, paint.textSize, maxLines)
    headings[key]?.let { return it }
    if (headings.size > 8) headings.clear()
    return build(text, paint, width, maxLines).also { headings[key] = it }
  }

  private fun drawLayout(canvas: Canvas, layout: StaticLayout, x: Float, y: Float) {
    canvas.save()
    canvas.translate(x, y)
    layout.draw(canvas)
    canvas.restore()
  }

  override fun scrollBy(dy: Float, nowMs: Long) {
    userOffset += dy
    flingVelocity = 0f
    lastTouchMs = nowMs
  }

  override fun fling(velocityY: Float, nowMs: Long) {
    flingVelocity = velocityY
    lastTouchMs = nowMs
  }

  override fun lineAt(x: Float, y: Float): Int {
    if (x < drawnLeft || x > drawnRight) return -1
    // The gap between lines counts as the nearer line.
    var best = -1
    var bestDistance = Float.MAX_VALUE
    for ((i, block) in blocks.withIndex()) {
      if (block.drawnTop.isNaN()) continue
      val distance = if (y < block.drawnTop) block.drawnTop - y else if (y > block.drawnBottom) y - block.drawnBottom else 0f
      if (distance < bestDistance) { best = i; bestDistance = distance }
    }
    return if (bestDistance <= linePaint.textSize * 0.4f) best else -1
  }

  override fun markLine(index: Int, nowMs: Long) {
    markedLine = index
    markedAtMs = nowMs
    lastTouchMs = nowMs
  }

  override fun follow() {
    userOffset = 0f
    flingVelocity = 0f
    markedLine = -1
  }

  private var messageScreen = false
  override fun frameIntervalMs(): Long = if (messageScreen) 33L else 16L

  override fun release() {
    artwork.release()
    blocks = emptyList()
    builtFor = null
    headings.clear()
    lastFrameMs = 0L
  }

  private companion object {
    const val INACTIVE_SCALE = 0.94f
    /** Unsung text on the sung line, as the phone's Spicy style has it. */
    const val SPICY_DARK = 0.45f
    /** Background vocals: smaller and fainter than the line, as on the phone. */
    const val BACKGROUND_SIZE = 0.7f
    const val BACKGROUND_BRIGHT = 0.7f
    const val BACKGROUND_DARK = 0.28f
    /** How quickly lines glide to their places, and fade or grow (seconds to cover about two-thirds of the way). */
    const val MOVE_SECONDS = 0.16f
    const val FADE_SECONDS = 0.2f
    /** After the last touch, the lyrics glide back to the song. */
    const val FOLLOW_AFTER_MS = 3000L
    /** A tapped line stays lit this long, waiting for the tap that jumps to it (CarLyricsSurface.CONFIRM_MS). */
    const val MARK_MS = 3000L
    /** Every line's brightness while scrolling. */
    const val BROWSE_ALPHA = 0.6f
  }
}
