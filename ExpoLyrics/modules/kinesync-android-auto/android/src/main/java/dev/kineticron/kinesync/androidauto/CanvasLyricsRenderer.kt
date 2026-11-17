package dev.kineticron.kinesync.androidauto

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.RenderEffect
import android.graphics.RenderNode
import android.graphics.Shader
import android.graphics.Typeface
import android.os.Build
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils
import android.view.Surface
import androidx.annotation.RequiresApi
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.min
import kotlin.math.sin

/**
 * The placeholder car renderer, drawn to look like KineSync's lyrics on the
 * phone: the song's cover blurred behind everything, the whole song's lines
 * in a column that glides up as the song goes (lines below following a beat
 * later), the line being sung full size and lit with a soft-edged sweep
 * through each syllable, the others smaller, dimmer and blurred the further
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
  private val titlePaint = textPaint(bold)
  private val artistPaint = textPaint(regular)
  private val messagePaint = textPaint(bold)
  private val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE }

  /** One lyric line laid out, and where it is on screen now (animated towards where it should be). */
  private class Block(val line: CarLine, val main: StaticLayout, val translation: StaticLayout?, val translationGap: Float) {
    val height = main.height + (translation?.let { translationGap + it.height } ?: 0f)
    var y = Float.NaN
    var scale = INACTIVE_SCALE
    var alpha = 0f
    var blur = 0f
    /** The line recorded once for drawing blurred (Android 12 and later). */
    var node: Any? = null
  }

  private var blocks: List<Block> = emptyList()
  private var builtFor: Triple<CarLyricsData, Int, Float>? = null
  private var lastFrameMs = 0L
  /** Time that runs while the song plays: turns the background. */
  private var clockMs = 0.0
  private var dotsAlpha = 0f
  private val headerRect = RectF()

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

    val margin = (area.width() * 0.045f).coerceAtLeast(12 * density)
    val left = area.left + margin
    val textWidth = (area.width() - 2 * margin).toInt().coerceAtLeast(1)
    // Sized to the car screen: large enough to read at a glance.
    val big = min(area.height() * 0.105f, area.width() * 0.06f).coerceAtLeast(18 * density)
    val tiny = big * 0.45f

    // The song at the top: its cover, title and artist, as on the phone.
    val headerTop = area.top + margin * 0.6f
    var listTop = headerTop
    if (playback.hasTrack) {
      val cover = big * 1.45f
      headerRect.set(left, headerTop, left + cover, headerTop + cover)
      val hasCover = artwork.drawCover(canvas, headerRect, cover * 0.14f, nowMs)
      val textLeft = if (hasCover) left + cover + big * 0.35f else left
      val headingWidth = (left + textWidth - textLeft).toInt().coerceAtLeast(1)
      titlePaint.textSize = tiny * 1.12f
      artistPaint.textSize = tiny
      val title = cached(playback.title, titlePaint, headingWidth, 1)
      val artist = cached(playback.artist, artistPaint, headingWidth, 1)
      val textHeight = title.height + if (playback.artist.isNotBlank()) artist.height + tiny * 0.1f else 0f
      val blockHeight = if (hasCover) cover else textHeight
      var y = headerTop + (blockHeight - textHeight) / 2f
      titlePaint.alpha = 255
      drawLayout(canvas, title, textLeft, y)
      if (playback.artist.isNotBlank()) {
        y += title.height + tiny * 0.1f
        artistPaint.alpha = 170
        drawLayout(canvas, artist, textLeft, y)
      }
      listTop = headerTop + blockHeight + big * 0.45f
    }
    val listBottom = area.bottom.toFloat()

    if (!playback.hasTrack || lyrics.lines.isEmpty() || !lyrics.synced) {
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
    val focus = CarLyricsTiming.focusLine(lines, active, inBreak)
    val singing = if (active >= 0 && !inBreak) active else -1
    val breakProgress = CarLyricsTiming.breakProgress(lines, active, inBreak, position)
    val next = lines.getOrNull(active + 1)
    val showDots = breakProgress != null && next != null && next.startMs - position > DOTS_EXIT_MS

    // The line in focus sits a third of the way down; the lines before it fill the space above.
    val anchor = listTop + (listBottom - listTop) * 0.3f
    val gap = big * 0.5f
    val dotsSpace = big * 1.1f
    val fadeStep = 1f - exp(-dt / FADE_SECONDS)
    dotsAlpha += ((if (showDots) 1f else 0f) - dotsAlpha) * (if (dt == 0f) 1f else fadeStep)
    if (abs(dotsAlpha - (if (showDots) 1f else 0f)) > 0.01f) moving = true

    // Where each line should be: stacked from the one in focus, room for the dots above it in a break.
    var offset = 0f
    val focusBlock = blocks[focus]
    val targets = FloatArray(blocks.size)
    targets[focus] = anchor + dotsSpace * dotsAlpha
    for (i in focus - 1 downTo 0) {
      offset -= blocks[i].height + gap
      targets[i] = anchor + offset
    }
    offset = focusBlock.height + gap
    for (i in focus + 1 until blocks.size) {
      targets[i] = targets[focus] + offset
      offset += blocks[i].height + gap
    }

    canvas.save()
    canvas.clipRect(area.left.toFloat(), listTop - big * 0.2f, area.right.toFloat(), listBottom)
    val fadeTop = big * 1.2f
    val fadeBottom = big * 2f
    for ((i, block) in blocks.withIndex()) {
      val target = targets[i]
      val distance = abs(i - focus)
      // Lines further below follow a little later, so the column ripples up as on the phone.
      val lag = if (i > focus) 1f + 0.18f * min(distance, 6) else 1f
      val lineStep = if (dt == 0f) 1f else 1f - exp(-dt / (MOVE_SECONDS * lag))
      if (block.y.isNaN() || abs(target - block.y) > (listBottom - listTop) * 3f) block.y = target
      else block.y += (target - block.y) * lineStep
      val isSinging = i == singing
      val targetScale = if (isSinging) 1f else INACTIVE_SCALE
      val targetAlpha = if (isSinging) 1f else ((if (i < focus) 0.36f else 0.46f) - 0.06f * (distance - 1)).coerceAtLeast(0.16f)
      val targetBlur = if (isSinging || i == focus) 0f else min(distance * 1.3f, 5f) * density
      if (block.alpha == 0f && dt == 0f) {
        block.scale = targetScale
        block.alpha = targetAlpha
        block.blur = targetBlur
      } else {
        block.scale += (targetScale - block.scale) * fadeStep
        block.alpha += (targetAlpha - block.alpha) * fadeStep
        block.blur += (targetBlur - block.blur) * fadeStep
      }
      if (abs(target - block.y) > 0.5f || abs(targetScale - block.scale) > 0.002f || abs(targetAlpha - block.alpha) > 0.01f) moving = true

      val top = block.y
      val bottom = block.y + block.height
      if (bottom < listTop - big || top > listBottom) continue
      // Lines fade out at the top and bottom edges of the list.
      val edge = min(((top - listTop) / fadeTop + 1f).coerceIn(0f, 1f), ((listBottom - bottom) / fadeBottom + 1f).coerceIn(0f, 1f))
      if (edge <= 0f) continue
      canvas.save()
      canvas.translate(left, top)
      // Scaled from the line's left edge, as the phone does.
      canvas.scale(block.scale, block.scale, 0f, block.height / 2f)
      if (isSinging) drawSinging(canvas, block, position, big, edge)
      else drawResting(canvas, block, block.alpha * edge, block.blur)
      canvas.restore()
    }
    if (dotsAlpha > 0.01f) drawDots(canvas, left, targets[focus] - dotsSpace * 0.55f, big, breakProgress ?: 1.0, dotsAlpha)
    canvas.restore()
    return moving
  }

  /** The line being sung: dim, with its sung part lit, fading into the unsung part over a short feather. */
  private fun drawSinging(canvas: Canvas, block: Block, position: Long, big: Float, edge: Float) {
    val layout = block.main
    linePaint.shader = null
    linePaint.alpha = (UNSUNG_ALPHA * 255 * edge).toInt()
    layout.draw(canvas)
    val sung = CarLyricsTiming.sungCharacters(block.line, position)
    val feather = big * 0.55f
    linePaint.alpha = (255 * edge).toInt()
    for (l in 0 until layout.lineCount) {
      val start = layout.getLineStart(l)
      val end = layout.getLineVisibleEnd(l)
      if (sung <= start) break
      val lineLeft = layout.getLineLeft(l)
      val lineRight = layout.getLineRight(l)
      if (sung >= end) {
        linePaint.shader = null
      } else {
        val char = floor(sung).toInt().coerceIn(start, end - 1)
        val from = layout.getPrimaryHorizontal(char)
        val to = if (char + 1 < end) layout.getPrimaryHorizontal(char + 1) else lineRight
        val x = from + (to - from) * (sung - char).toFloat()
        linePaint.shader = LinearGradient(x - feather * 0.6f, 0f, x + feather * 0.4f, 0f, Color.WHITE, Color.TRANSPARENT, Shader.TileMode.CLAMP)
      }
      canvas.save()
      // Exact between wrapped lines, so one line's sweep does not light the next; open above the first and below the last.
      val clipTop = if (l == 0) -big else layout.getLineTop(l).toFloat()
      val clipBottom = if (l == layout.lineCount - 1) layout.height + big else layout.getLineBottom(l).toFloat()
      canvas.clipRect(lineLeft - big, clipTop, lineRight + big, clipBottom)
      layout.draw(canvas)
      canvas.restore()
    }
    linePaint.shader = null
    block.translation?.let {
      translationPaint.alpha = (200 * edge).toInt()
      canvas.save()
      canvas.translate(0f, layout.height + block.translationGap)
      it.draw(canvas)
      canvas.restore()
    }
  }

  /** Any other line: dimmed, and blurred by its distance where Android can (12 and later). */
  private fun drawResting(canvas: Canvas, block: Block, alpha: Float, blur: Float) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && blur > 0.4f && canvas.isHardwareAccelerated) {
      BlurredLine.draw(canvas, block, alpha, blur, linePaint, translationPaint)
      return
    }
    linePaint.shader = null
    linePaint.alpha = (255 * alpha).toInt()
    block.main.draw(canvas)
    block.translation?.let {
      translationPaint.alpha = (255 * alpha * 0.8f).toInt()
      canvas.save()
      canvas.translate(0f, block.main.height + block.translationGap)
      it.draw(canvas)
      canvas.restore()
    }
  }

  /** Three dots that light up one after another through the break, breathing. */
  private fun drawDots(canvas: Canvas, left: Float, centerY: Float, big: Float, progress: Double, alpha: Float) {
    val radius = big * 0.13f
    val breathe = 1f + 0.12f * sin(clockMs / 450.0).toFloat()
    for (i in 0..2) {
      val lit = (progress * 3 - i).toFloat().coerceIn(0f, 1f)
      dotPaint.alpha = (255 * alpha * (0.3f + 0.7f * lit)).toInt()
      canvas.drawCircle(left + radius + i * radius * 3.2f, centerY, radius * breathe * alpha.coerceAtLeast(0.6f), dotPaint)
    }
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
    blocks = lyrics.lines.map { line ->
      Block(
        line,
        build(line.text, linePaint, width, 4),
        line.translation.takeIf { it.isNotBlank() }?.let { build(it, translationPaint, width, 2) },
        size * 0.18f,
      )
    }
    // The same song laid out again (a resize, a translation turned on): keep the lines where they are.
    if (sameSong) blocks.forEachIndexed { i, block ->
      block.y = previous[i].y
      block.scale = previous[i].scale
      block.alpha = previous[i].alpha
      block.blur = previous[i].blur
    } else {
      lastFrameMs = 0L
    }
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

  override fun release() {
    artwork.release()
    blocks = emptyList()
    builtFor = null
    headings.clear()
    lastFrameMs = 0L
  }

  /** Android 12+: the line recorded once as a RenderNode, drawn through a blur that changes without re-recording. */
  @RequiresApi(Build.VERSION_CODES.S)
  private object BlurredLine {
    fun draw(canvas: Canvas, block: Block, alpha: Float, blur: Float, linePaint: TextPaint, translationPaint: TextPaint) {
      val node = (block.node as? RenderNode) ?: record(block, linePaint, translationPaint).also { block.node = it }
      val radius = (blur * 4f).toInt() / 4f
      node.setRenderEffect(RenderEffect.createBlurEffect(radius, radius, Shader.TileMode.DECAL))
      node.setAlpha(alpha)
      canvas.drawRenderNode(node)
    }

    private fun record(block: Block, linePaint: TextPaint, translationPaint: TextPaint): RenderNode {
      val pad = 24
      val node = RenderNode("KineSyncCarLine")
      node.setPosition(-pad, -pad, block.main.width + pad, block.height.toInt() + pad)
      val recording = node.beginRecording()
      recording.translate(pad.toFloat(), pad.toFloat())
      linePaint.shader = null
      linePaint.alpha = 255
      block.main.draw(recording)
      block.translation?.let {
        translationPaint.alpha = 204
        recording.translate(0f, block.main.height + block.translationGap)
        it.draw(recording)
      }
      node.endRecording()
      return node
    }
  }

  private companion object {
    const val INACTIVE_SCALE = 0.94f
    const val UNSUNG_ALPHA = 0.35f
    /** How quickly lines glide to their places, and fade or grow (seconds to cover about two-thirds of the way). */
    const val MOVE_SECONDS = 0.16f
    const val FADE_SECONDS = 0.2f
    /** The dots go just before the next line starts, so it is in place to be sung. */
    const val DOTS_EXIT_MS = 350L
  }
}
