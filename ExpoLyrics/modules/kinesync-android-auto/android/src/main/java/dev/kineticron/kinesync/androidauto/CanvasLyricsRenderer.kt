package dev.kineticron.kinesync.androidauto

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.Typeface
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils
import android.view.Surface
import kotlin.math.floor
import kotlin.math.min
import kotlin.math.sin

/**
 * The placeholder car renderer: the line being sung, large, with a karaoke
 * sweep through its words (each syllable lights up over its own time), the
 * line before it above and the next one below, the translation under it, and
 * dots in instrumental breaks. Plain Android drawing; KineSync's Rust
 * renderer replaces it once its Android version is ready.
 */
class CanvasLyricsRenderer(context: Context) : CarLyricsRenderer {
  private val density = context.resources.displayMetrics.density

  private val background = Paint().apply { color = BACKGROUND }
  private val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE }
  private fun textPaint(color: Int, bold: Boolean) = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
    this.color = color
    typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
  }
  private val dim = textPaint(DIM, true)
  private val bright = textPaint(Color.WHITE, true)
  private val aside = textPaint(CONTEXT, true)
  private val small = textPaint(SMALL, false)

  /** Laid-out text, kept between frames: rebuilt only when the text, width or size changes. */
  private data class Key(val text: String, val width: Int, val size: Float, val color: Int, val maxLines: Int)
  private val layouts = LinkedHashMap<Key, StaticLayout>(16, 0.75f, true)

  override fun draw(surface: Surface, width: Int, height: Int, area: Rect, lyrics: CarLyricsData, playback: CarPlayback, nowMs: Long): Boolean {
    val canvas = surface.lockHardwareCanvas()
    try {
      paint(canvas, width, height, area, lyrics, playback, nowMs)
    } finally {
      surface.unlockCanvasAndPost(canvas)
    }
    return playback.playing && lyrics.lines.isNotEmpty()
  }

  private fun paint(canvas: Canvas, width: Int, height: Int, area: Rect, lyrics: CarLyricsData, playback: CarPlayback, nowMs: Long) {
    canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), background)
    val margin = (area.width() * 0.05f).coerceAtLeast(12 * density)
    val left = area.left + margin
    val textWidth = (area.width() - 2 * margin).toInt().coerceAtLeast(1)
    // Sized to the car screen: large enough to read at a glance.
    val big = min(area.height() * 0.12f, area.width() * 0.065f).coerceAtLeast(18 * density)
    val medium = big * 0.62f
    val tiny = big * 0.45f

    // The song, small, at the top.
    var top = area.top + margin * 0.6f
    if (playback.hasTrack) {
      val heading = listOf(playback.title, playback.artist).filter { it.isNotBlank() }.joinToString(" · ")
      top += drawText(canvas, heading, left, top, textWidth, tiny, small, 1) + tiny * 0.6f
    }

    if (!playback.hasTrack || lyrics.lines.isEmpty()) {
      val message = playback.status.ifBlank { if (playback.hasTrack) "No lyrics for this song" else "Play a song in Spotify" }
      val layout = layout(message, textWidth, medium, aside.color, 3)
      drawLayout(canvas, layout, left, area.exactCenterY() - layout.height / 2f)
      return
    }
    if (!lyrics.synced) {
      val layout = layout("These lyrics have no timing", textWidth, medium, aside.color, 2)
      drawLayout(canvas, layout, left, area.exactCenterY() - layout.height / 2f)
      return
    }

    val position = playback.positionAt(nowMs)
    val lines = lyrics.lines
    val active = CarLyricsTiming.activeLine(lines, position)
    val inBreak = CarLyricsTiming.inBreak(lines, active, position)
    val centerY = (top + area.bottom) / 2f

    if (active < 0 || inBreak) {
      // An instrumental break: three dots breathing, and the next line coming up.
      val dotY = centerY - big * 0.4f
      val radius = big * 0.13f
      for (i in 0..2) {
        val phase = sin((nowMs / 260.0) - i * 0.9).toFloat()
        dotPaint.alpha = (150 + 90 * phase).toInt().coerceIn(60, 255)
        canvas.drawCircle(left + radius + i * radius * 3.4f, dotY, radius * (1f + 0.15f * phase), dotPaint)
      }
      lines.getOrNull(active + 1)?.let { next ->
        drawLayout(canvas, layout(next.text, textWidth, medium, aside.color, 2), left, dotY + big * 0.7f)
      }
      return
    }

    val line = lines[active]
    val sung = CarLyricsTiming.sungCharacters(line, position)
    val current = layout(line.text, textWidth, big, dim.color, 3)
    val lit = layout(line.text, textWidth, big, bright.color, 3)
    val translation = line.translation.takeIf { it.isNotBlank() }?.let { layout(it, textWidth, tiny, small.color, 2) }
    val blockHeight = current.height + (translation?.let { it.height + tiny * 0.5f } ?: 0f)
    var y = centerY - blockHeight / 2f

    // The line before, above it.
    lines.getOrNull(active - 1)?.let { previous ->
      val layout = layout(previous.text, textWidth, medium, aside.color, 2)
      val previousTop = y - big * 0.5f - layout.height
      if (previousTop >= top) drawLayout(canvas, layout, left, previousTop)
    }

    drawSwept(canvas, current, lit, sung, left, y)
    y += current.height
    translation?.let {
      y += tiny * 0.5f
      drawLayout(canvas, it, left, y)
      y += it.height
    }

    // The next line, below it.
    lines.getOrNull(active + 1)?.let { next ->
      val layout = layout(next.text, textWidth, medium, aside.color, 2)
      if (y + big * 0.5f + layout.height <= area.bottom) drawLayout(canvas, layout, left, y + big * 0.5f)
    }
  }

  /**
   * The line dim, then lit up to `sung` characters: each layout line is
   * clipped at the point the singing has reached, part-way through a letter
   * when a syllable is still being sung.
   */
  private fun drawSwept(canvas: Canvas, dimLayout: StaticLayout, litLayout: StaticLayout, sung: Double, x: Float, y: Float) {
    canvas.save()
    canvas.translate(x, y)
    dimLayout.draw(canvas)
    for (l in 0 until litLayout.lineCount) {
      val start = litLayout.getLineStart(l)
      val end = litLayout.getLineVisibleEnd(l)
      if (sung <= start) break
      val right = if (sung >= end) {
        litLayout.getLineRight(l) + 2
      } else {
        val char = floor(sung).toInt().coerceIn(start, end - 1)
        val from = litLayout.getPrimaryHorizontal(char)
        val to = if (char + 1 < end) litLayout.getPrimaryHorizontal(char + 1) else litLayout.getLineRight(l)
        from + (to - from) * (sung - char).toFloat()
      }
      canvas.save()
      canvas.clipRect(litLayout.getLineLeft(l) - 2, litLayout.getLineTop(l).toFloat(), right, litLayout.getLineBottom(l).toFloat())
      litLayout.draw(canvas)
      canvas.restore()
    }
    canvas.restore()
  }

  private fun drawText(canvas: Canvas, text: String, x: Float, y: Float, width: Int, size: Float, paint: TextPaint, maxLines: Int): Float {
    val layout = layout(text, width, size, paint.color, maxLines)
    drawLayout(canvas, layout, x, y)
    return layout.height.toFloat()
  }

  private fun drawLayout(canvas: Canvas, layout: StaticLayout, x: Float, y: Float) {
    canvas.save()
    canvas.translate(x, y)
    layout.draw(canvas)
    canvas.restore()
  }

  private fun layout(text: String, width: Int, size: Float, color: Int, maxLines: Int): StaticLayout {
    val key = Key(text, width, size, color, maxLines)
    layouts[key]?.let { return it }
    val paint = TextPaint(if (color == small.color) small else if (color == aside.color) aside else if (color == bright.color) bright else dim).apply { textSize = size }
    val layout = StaticLayout.Builder.obtain(text, 0, text.length, paint, width)
      .setAlignment(Layout.Alignment.ALIGN_NORMAL)
      .setLineSpacing(0f, 1.05f)
      .setIncludePad(false)
      .setMaxLines(maxLines)
      .setEllipsize(TextUtils.TruncateAt.END)
      .build()
    layouts[key] = layout
    // A few lines' worth: the current, previous and next lines, in two sizes.
    while (layouts.size > 24) layouts.remove(layouts.keys.first())
    return layout
  }

  override fun release() {
    layouts.clear()
  }

  private companion object {
    val BACKGROUND = Color.rgb(10, 11, 17)
    val DIM = Color.argb(90, 255, 255, 255)
    val CONTEXT = Color.argb(110, 255, 255, 255)
    val SMALL = Color.argb(170, 255, 255, 255)
  }
}
