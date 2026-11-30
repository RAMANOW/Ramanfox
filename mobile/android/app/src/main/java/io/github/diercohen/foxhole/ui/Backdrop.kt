package io.github.diercohen.foxhole.ui

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.ImageShader
import androidx.compose.ui.graphics.PointMode
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import kotlin.math.max
import kotlin.math.sqrt
import kotlin.random.Random

// The backdrop (style.css .bg): two deep glows, the phase's colors as three slow aurora blobs, a dot grid that fades
// out from the middle, embers rising, and grain. On a Canvas, without the blur Android's window has none of either.

/** Seconds since the screens were first drawn, a frame at a time: what the endless animations are drawn from. */
val LocalClock = staticCompositionLocalOf<State<Float>> { error("no clock") }

/**
 * The frame clock: it stops while the app isn't on screen (Compose pauses its frames), and the animations with it.
 * With Reduce Motion (`still`, Motion.kt) it stands at 0, each endless animation at its start.
 */
@Composable
fun rememberClock(still: Boolean): State<Float> = produceState(0f, still) {
  value = 0f
  if (still) return@produceState
  var start = -1L
  while (true) androidx.compose.runtime.withFrameMillis {
    if (start < 0) start = it
    value = (it - start) / 1000f
  }
}

/**
 * The clock what says it's working turns by (a spinner, the comet round the orb while connecting): the screens' own,
 * and with Reduce Motion, where that stands, one of its own while it's drawn and `on`. Those keep turning; nothing
 * else moves, and once they're gone no frame's drawn.
 */
@Composable
fun rememberSpinClock(on: Boolean = true): State<Float> {
  val own = rememberClock(still = !(Motion.still && on))
  return if (Motion.still) own else LocalClock.current
}

/** CSS's ease-in-out. */
val EaseInOut = CubicBezierEasing(0.42f, 0f, 0.58f, 1f)

/** An animation's progress at `t` seconds: `period` long, `delay` in, back and forth when `alternate`, each way eased. */
fun cycle(t: Float, period: Float, delay: Float = 0f, alternate: Boolean = false, ease: (Float) -> Float = { it }): Float {
  val x = (t - delay) / period
  val n = kotlin.math.floor(x)
  var f = x - n
  if (alternate && n.toInt() % 2 != 0) f = 1f - f
  return ease(f)
}

private class Ember(val x: Float, val s: Float, val t: Float, val d: Float, val dx: Float, val o: Float)

private val embers = Random(7).let { r ->
  fun rnd(a: Float, b: Float) = a + r.nextFloat() * (b - a)
  List(26) { Ember(rnd(0f, 1f), rnd(1.5f, 4f), rnd(14f, 30f), -rnd(0f, 30f), rnd(-80f, 80f), rnd(0.25f, 0.8f)) }
}

/** Grain (style.css .noise): a tile of random greys, drawn faintly over everything behind. */
private val grain: ImageBitmap by lazy {
  val n = 192
  val r = Random(11)
  val px = IntArray(n * n) { val v = r.nextInt(256); (0xFF shl 24) or (v shl 16) or (v shl 8) or v }
  android.graphics.Bitmap.createBitmap(px, n, n, android.graphics.Bitmap.Config.ARGB_8888).asImageBitmap()
}

@Composable
fun Backdrop(phase: Phase, modifier: Modifier = Modifier) {
  val p = LocalPalette.current
  val clock = LocalClock.current
  val d = LocalDensity.current.density
  Box(modifier.fillMaxSize()) {
    // the two deep glows, and the dot grid: still
    Canvas(
      Modifier.fillMaxSize().drawWithCache {
        val w = size.width
        val h = size.height
        val top = if (p.unentitled) Color(0xFF2E0A12) else Color(0xFF2A0E10)
        val bottom = if (p.unentitled) Color(0xFF24070D) else Color(0xFF0B2414)
        val g1 = radial(0.18f, -0.12f, Stop(top), Stop(Color.Transparent, 0.62f), rx = 1100 * d / w, ry = 760 * d / h)
        val g2 = radial(1.12f, 1.12f, Stop(bottom), Stop(Color.Transparent, 0.6f), rx = 900 * d / w, ry = 700 * d / h)
        // the dots, by how far the mask (an ellipse 65% by 60% at 32% 42%: whole to 15%, gone at 72%) lets them show
        val tile = 26 * d
        val buckets = Array(8) { ArrayList<Offset>() }
        var y = tile / 2
        while (y < h) {
          var x = tile / 2
          while (x < w) {
            val dx = (x - 0.32f * w) / (0.65f * w)
            val dy = (y - 0.42f * h) / (0.6f * h)
            val r = sqrt(dx * dx + dy * dy)
            val m = if (r <= 0.15f) 1f else if (r >= 0.72f) 0f else 1f - (r - 0.15f) / 0.57f
            if (m > 0.02f) buckets[(m * 7.99f).toInt()].add(Offset(x, y))
            x += tile
          }
          y += tile
        }
        onDrawBehind {
          drawRect(p.bg)
          drawRect(g1)
          drawRect(g2)
          buckets.forEachIndexed { i, pts ->
            if (pts.isNotEmpty()) drawPoints(pts, PointMode.Points, Color.White.copy(alpha = 0.075f * (i + 0.5f) / 8f), 2.3f * d, StrokeCap.Round)
          }
        }
      },
    ) {}
    // the blobs, drifting
    Canvas(Modifier.fillMaxSize().graphicsLayer()) {
      val t = clock.value
      val v = max(size.width, size.height)
      blob(t, Offset(15 * v / 100, 5 * v / 100), 58 * v / 100, p.a1, 0.42f, 28f) { f -> Triple(16 * f, 10 * f, 1f + 0.15f * f) }
      blob(t, Offset(size.width - 12 * v / 100, size.height), 56 * v / 100, p.a2, 0.38f, 34f) { f -> Triple(-14 * f, -12 * f, 1f + 0.1f * f) }
      val c3 = Offset(0.3f * size.width + 18 * v / 100, 0.26f * size.height + 18 * v / 100)
      blob(t, c3, 36 * v / 100, if (p.unentitled) Color(0xFF8E1024) else Color(0xFFD4A017), 0.2f, 42f, ease = { it }) { f ->
        // 0 → 50%: (-10, 8) ×1.25 → 100%: (12, -6) ×0.9, each half eased
        if (f < 0.5f) {
          val e = EaseInOut.transform(f * 2)
          Triple(-10 * e, 8 * e, 1f + 0.25f * e)
        } else {
          val e = EaseInOut.transform((f - 0.5f) * 2)
          Triple(-10 + 22 * e, 8 - 14 * e, 1.25f - 0.35f * e)
        }
      }
    }
    // the embers, rising (fainter while off); none with Reduce Motion, nor grain
    if (!Motion.still) Canvas(Modifier.fillMaxSize().graphicsLayer { alpha = if (phase == Phase.OFF) 0.45f else 1f }) {
      val t = clock.value
      val core = lerpWhite(p.a1, 0.75f)
      for (e in embers) {
        val f = cycle(t, e.t, e.d)
        val o = when {
          f < 0.12f -> e.o * f / 0.12f
          f < 0.75f -> e.o * (1f - 0.5f * (f - 0.12f) / 0.63f)
          else -> e.o * 0.5f * (1f - (f - 0.75f) / 0.25f)
        }
        if (o <= 0.01f) continue
        val r = e.s * d / 2
        val c = Offset(e.x * size.width + e.dx * d * f + r, size.height + 12 * d - r - f * 1.02f * size.height)
        val glow = r + 12 * d
        drawCircle(Brush.radialGradient(0f to p.a1.copy(alpha = 0.65f), (r + 2 * d) / glow to p.a1.copy(alpha = 0.65f * 0.8f), 1f to Color.Transparent, center = c, radius = glow), glow, c, alpha = o)
        drawCircle(core, r, c, alpha = o)
      }
    }
    // grain
    val brush = remember { ShaderBrush(ImageShader(grain, TileMode.Repeated, TileMode.Repeated)) }
    if (!Motion.still) Canvas(Modifier.fillMaxSize()) { drawRect(brush, alpha = 0.06f) }
  }
}

/**
 * A blob (style.css .b1, .b2, .b3): a round glow of `color` at `center`, `size` across, drifting `period` seconds one
 * way and back; `drift` its offset (in vmax hundredths) and scale at a point of the way.
 */
private inline fun DrawScope.blob(
  t: Float,
  center: Offset,
  size: Float,
  color: Color,
  alpha: Float,
  period: Float,
  noinline ease: (Float) -> Float = { EaseInOut.transform(it) },
  drift: (Float) -> Triple<Float, Float, Float>,
) {
  val f = cycle(t, period, alternate = true, ease = ease)
  val (dx, dy, s) = drift(f)
  val v = max(this.size.width, this.size.height) / 100
  val c = Offset(center.x + dx * v, center.y + dy * v)
  // radial-gradient(circle, color, transparent 64%), its circle reaching the box's corners: 0.707 of its width
  val r = size * 0.7071f * s
  drawCircle(Brush.radialGradient(0f to color, 0.64f to Color.Transparent, center = c, radius = r), r * 0.64f, c, alpha = alpha)
}
