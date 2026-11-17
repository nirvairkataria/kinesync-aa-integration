package dev.kineticron.kinesync.androidauto

import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * The phone's Spicy word and break-dot animation, ported from
 * components/lyrics/native/reference-motion.ts, reference-word-motion.ts and
 * native-interlude-motion.ts with the same curves, springs and constants:
 * each syllable grows, lifts and glows as it is sung, while its fill sweeps
 * through it; a long syllable (a held note) does the same letter by letter.
 * No Android drawing here, so it is unit-tested on the JVM.
 */
object SpicyMotion {
  /** A cubic spline through (xs, ys) with the slopes `ks`, as the cubic-spline package gives them. */
  class Curve(private val xs: DoubleArray, private val ys: DoubleArray, private val ks: DoubleArray) {
    fun at(x: Double): Double {
      var i = 1
      while (i < xs.size - 1 && xs[i] < x) i++
      val dx = xs[i] - xs[i - 1]
      val t = (x - xs[i - 1]) / dx
      val dy = ys[i] - ys[i - 1]
      val a = ks[i - 1] * dx - dy
      val b = -ks[i] * dx + dy
      return (1 - t) * ys[i - 1] + t * ys[i] + t * (1 - t) * (a * (1 - t) + b * t)
    }
  }

  private fun curve(xs: DoubleArray, ys: DoubleArray, ks: DoubleArray) = Curve(xs, ys, ks)
  val SCALE = curve(doubleArrayOf(0.0, 0.7, 1.0), doubleArrayOf(0.95, 1.0505, 1.0), doubleArrayOf(0.25273809523809526, -0.07476190476190467, -0.21511904761904757))
  val LETTER_SCALE = curve(doubleArrayOf(0.0, 0.7, 1.0), doubleArrayOf(0.95, 1.175, 1.0), doubleArrayOf(0.6380952380952383, -0.3119047619047619, -0.719047619047619))
  val Y = curve(doubleArrayOf(0.0, 0.9, 1.0), doubleArrayOf(0.01, -1.0 / 60, 0.0), doubleArrayOf(-0.11796296296296298, 0.14703703703703708, 0.17648148148148154))
  val LETTER_Y = curve(doubleArrayOf(0.0, 0.9, 1.0), doubleArrayOf(0.01, -1.0 / 56, 0.0), doubleArrayOf(-0.12523809523809526, 0.15761904761904771, 0.18904761904761908))
  val GLOW = curve(doubleArrayOf(0.0, 0.15, 0.6, 1.0), doubleArrayOf(0.0, 1.0, 1.0, 0.0), doubleArrayOf(7.500000000000002, 4.999999999999998, -2.499999999999999, -2.4999999999999996))
  val DOT_SCALE = curve(doubleArrayOf(0.0, 0.7, 1.0), doubleArrayOf(0.75, 1.05, 1.0), doubleArrayOf(0.6369047619047621, 0.011904761904761843, -0.2559523809523811))
  val DOT_Y = curve(doubleArrayOf(0.0, 0.9, 1.0), doubleArrayOf(0.0, -0.12, 0.0), doubleArrayOf(-0.7333333333333336, 1.066666666666667, 1.2666666666666668))
  val DOT_GLOW = curve(doubleArrayOf(0.0, 0.6, 1.0), doubleArrayOf(0.0, 1.0, 1.0), doubleArrayOf(2.166666666666667, 0.6666666666666663, -0.3333333333333332))
  val DOT_OPACITY = curve(doubleArrayOf(0.0, 0.6, 1.0), doubleArrayOf(0.35, 1.0, 1.0), doubleArrayOf(1.4083333333333334, 0.4333333333333333, -0.21666666666666665))

  /** A spring's position and velocity. */
  class Spring(var p: Double, var v: Double = 0.0) {
    /** Spicy's underdamped spring step towards `goal`. */
    fun step(goal: Double, frequency: Double, damping: Double, dt: Double) {
      val o = p - goal
      if (v * v <= 1e-4 && o * o <= (1.0 / 3840) * (1.0 / 3840)) { p = goal; v = 0.0; return }
      val f = frequency * 2 * Math.PI
      val q = exp(-damping * f * dt)
      val c = sqrt(1 - damping * damping)
      val i = cos(dt * f * c)
      val j = sin(dt * f * c)
      val z = j / c
      val y = j / (f * c)
      val nextP = (o * (i + z * damping) + v * y) * q + goal
      val nextV = (v * (i - z * damping) - o * z * f) * q
      p = nextP
      v = nextV
    }

    fun snap(goal: Double) { p = goal; v = 0.0 }
    val settled get() = v == 0.0
  }

  fun clamp01(x: Double) = x.coerceIn(0.0, 1.0)

  /** A syllable's (or letter's) motion: scale, lift (in font sizes, negative is up), glow and fill (-0.2 to 1). */
  class Motion {
    val scale = Spring(0.95)
    val y = Spring(0.01)
    val glow = Spring(0.0)
    var fill = -0.2

    fun step(scaleGoal: Double, yGoal: Double, glowGoal: Double, dt: Double, snap: Boolean) {
      if (snap) { scale.snap(scaleGoal); y.snap(yGoal); glow.snap(glowGoal); return }
      scale.step(scaleGoal, 0.88, 0.64, dt)
      y.step(yGoal, 1.45, 0.4, dt)
      glow.step(glowGoal, 1.18, 0.56, dt)
    }

    val settled get() = scale.settled && y.settled && glow.settled
  }

  /** A syllable held this long (ms) is sung letter by letter, as the phone does. */
  const val EMPHASIS_MS = 1000L

  /** One syllable's motion state on the line being sung. */
  class Word(val startMs: Long, val endMs: Long, letterCount: Int) {
    val emphasized = endMs - startMs >= EMPHASIS_MS && letterCount > 1
    val motion = Motion()
    val letters = if (emphasized) List(letterCount) { Motion() } else emptyList()

    /** Advance to song time `time` by `dt` seconds; `snap` jumps straight there (a seek, a new line). */
    fun advance(time: Long, dt: Double, snap: Boolean) {
      val end = if (emphasized) endMs - 250 else endMs
      val p = clamp01((time - startMs).toDouble() / (end - startMs).coerceAtLeast(1))
      motion.step(SCALE.at(p), Y.at(p), GLOW.at(p), dt, snap)
      motion.fill = -0.2 + 1.2 * p
      if (!emphasized) return
      val letterDuration = (end - startMs).toDouble() / letters.size
      val active = if (time in startMs until end) minOf(letters.size - 1, floor((time - startMs) / letterDuration).toInt()) else -1
      val activeProgress = if (active >= 0) clamp01((time - startMs - active * letterDuration) / letterDuration) else 0.0
      for ((i, letter) in letters.withIndex()) {
        val letterStart = startMs + i * letterDuration
        val sung = time >= letterStart + letterDuration
        val notSung = time < letterStart
        var scale = 0.95
        var y = 0.01
        var glow = 0.0
        if (time >= end) { scale = 1.0; y = 0.0 }
        else if (active >= 0 && !notSung) {
          val distance = kotlin.math.abs(i - active).toDouble()
          val falloff = 1 / (1 + Math.pow(distance, 2.8))
          scale += (LETTER_SCALE.at(activeProgress) - 0.95) * falloff
          y += (LETTER_Y.at(activeProgress) - 0.01) * falloff
          glow = GLOW.at(activeProgress) / (1 + distance * 0.9)
        }
        letter.step(scale, y, glow, dt, snap)
        letter.fill = when {
          notSung -> -0.2
          sung -> 1.0
          i == active -> -0.2 + 1.2 * sin(activeProgress * Math.PI / 2)
          else -> -0.2
        }
      }
    }

    val settled get() = motion.settled && letters.all { it.settled }
  }

  /** The three dots of a break: when each fills, as the phone splits the break between them. */
  fun dotTiming(start: Long, end: Long): List<Pair<Long, Long>> {
    val duration = (end - start).coerceAtLeast(1).toDouble()
    val base = duration / 3
    val padding = -550.0 / 3
    val first = maxOf(start.toDouble(), start + base + padding)
    val second = maxOf(first, start + base * 2 + padding * 2)
    return listOf(start to first.toLong(), first.toLong() to second.toLong(), second.toLong() to maxOf(second, end - 550.0).toLong())
  }

  /** One break dot: scale, lift, glow and opacity springs. */
  class Dot {
    val scale = Spring(0.75)
    val y = Spring(0.0)
    val glow = Spring(0.0)
    val opacity = Spring(0.35)

    fun advance(time: Long, start: Long, end: Long, dt: Double, snap: Boolean) {
      val p = clamp01((time - start).toDouble() / (end - start).coerceAtLeast(1))
      if (snap) {
        scale.snap(DOT_SCALE.at(p)); y.snap(DOT_Y.at(p)); glow.snap(DOT_GLOW.at(p)); opacity.snap(DOT_OPACITY.at(p))
        return
      }
      scale.step(DOT_SCALE.at(p), 0.7, 0.6, dt)
      y.step(DOT_Y.at(p), 1.25, 0.4, dt)
      glow.step(DOT_GLOW.at(p), 1.0, 0.5, dt)
      opacity.step(DOT_OPACITY.at(p), 1.0, 0.5, dt)
    }
  }

  /** Spicy's dot-group exit (a CSS linear() curve): it swells a little, then shrinks away. */
  fun dotExitEasing(progress: Double): Double {
    val xs = doubleArrayOf(0.0, 0.094, 0.18, 0.433, 0.514, 0.559, 0.6, 0.639, 0.676, 0.723, 0.767, 0.85, 0.927, 1.0)
    val ys = doubleArrayOf(0.0, -0.006, -0.029, -0.157, -0.185, -0.189, -0.182, -0.163, -0.133, -0.074, 0.006, 0.238, 0.566, 1.0)
    val p = clamp01(progress)
    var i = 1
    while (i < xs.size - 1 && xs[i] < p) i++
    return ys[i - 1] + (ys[i] - ys[i - 1]) * (p - xs[i - 1]) / (xs[i] - xs[i - 1])
  }

  /** The dot group's scale at song time `time` in a break from `start` to `end`: grows in, then swells and shrinks out 500 ms before the next line. */
  fun dotGroupScale(time: Long, start: Long, end: Long): Double {
    val hideAt = end - 500
    if (time < start) return 0.0
    if (time < hideAt) {
      val t = clamp01((time - start) / 300.0)
      return 1 - (1 - t) * (1 - t) * (1 - t)
    }
    return (1 - dotExitEasing((time - hideAt) / 400.0)).coerceAtLeast(0.0)
  }
}
