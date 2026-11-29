package io.github.diercohen.foxhole.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.absoluteOffset
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.sin

// The power button (style.css .orb-wrap): a glass orb in the phase's colors, its halo breathing, ripples going out
// while connected, a dial of 72 ticks that sweeps like a radar while busy (and slowly while the internet's gone), the
// comet circling it while busy, and a shock ring at each tap. Android's look: no blurred glows, no inner swirl.
// On it, the fox in 3D (Fox.kt), the orb gone to dark glass behind it; where OpenGL can't start, the power sign.

private val POWER = listOf(PathParser().parsePathString("M12 3v8.5").toPath(), PathParser().parsePathString("M6.3 6.8a8 8 0 1 0 11.4 0").toPath())

/** The orb's measures: a phone's, or a TV's and a short window's (style.css @media max-height 730px); `labelFox`: the label's bottom under the fox. */
data class OrbSize(val d: Dp, val power: Dp, val labelBottom: Dp, val label: Float, val labelFox: Dp)

@Composable
fun Orb(
  phase: Phase,
  lost: Boolean,
  label: String,
  enabled: Boolean,
  size: OrbSize,
  focus: FocusRequester,
  onClick: () -> Unit,
) {
  val p = LocalPalette.current
  val clock = LocalClock.current
  val off = phase == Phase.OFF
  val busy = phase == Phase.BUSY
  val shocks = remember { mutableStateListOf<Float>() }
  // the fox, unless OpenGL couldn't start (style.css .has-fox), or with Reduce Motion (and till that's known)
  var foxless by remember { mutableStateOf(false) }
  val still = Motion.still
  val fox = !foxless && Motion.known && !still
  Box(Modifier.size(size.d), contentAlignment = Alignment.Center) {
    // around it: the halo, the ripples, the dial (then the comet, and the shocks)
    Canvas(Modifier.fillMaxSize()) {
      val t = clock.value
      val c = center
      val d = this.size.width
      // the halo: breathing, brighter as it works
      val haloPeriod = if (busy) 1.4f else if (lost) 3.2f else 5f
      val breathe = cycle(t, haloPeriod / 2, alternate = true) { EaseInOut.transform(it) }
      val hr = 1.84f * d * 0.7071f * (0.9f + 0.17f * breathe)
      val haloAlpha = when {
        lost && !busy -> 0.45f
        off -> 0.26f
        busy -> 0.75f
        phase == Phase.GLOBAL -> 0.85f
        else -> 0.55f
      }
      drawCircle(Brush.radialGradient(0f to mix(p.a1, 0.75f), 0.36f to mix(p.a2, 0.35f), 0.64f to Color.Transparent, center = c, radius = hr), hr * 0.64f, c, alpha = haloAlpha)
      // the ripples: connected, and online
      if ((phase == Phase.ON || phase == Phase.GLOBAL) && !lost && !still) {
        for (k in 0 until 3) {
          val f = cycle(t, 4.5f, delay = 1.5f * k)
          if (t < 1.5f * k) continue
          val e = Out.transform(f)
          val s = 1f + 1.05f * e
          val a = 0.6f * (1f - e)
          val r = d / 2 * s
          val glow = 11.dp.toPx() * s
          drawCircle(Brush.radialGradient(0f to Color.Transparent, ((r - glow) / (r + glow)).coerceAtLeast(0f) to Color.Transparent, r / (r + glow) to p.a1.copy(alpha = 0.32f), 1f to Color.Transparent, center = c, radius = r + glow), r + glow, c, alpha = a)
          drawCircle(mix(p.a1, 0.85f), r - 0.75.dp.toPx() * s, c, alpha = a, style = Stroke(1.5.dp.toPx() * s))
        }
      }
      // the dial: 72 ticks, every 6th longer; while busy it turns, a light sweeping it, and while lost the light sweeps slowly
      val k = (d + 88.dp.toPx()) / 300f
      val sweep = if (still) 0f else if (busy) 1.1f else if (lost) 2.6f else 0f
      rotate(if (busy) -t / 120f * 360f else 0f, c) {
        for (i in 0 until 72) {
          val a = i / 72f * 2 * PI.toFloat()
          val major = i % 6 == 0
          val r1 = (if (major) 128f else 132f) * k
          val r2 = 140f * k
          var alpha = if (major) 0.2f else 0.12f
          var color = p.ink
          if (sweep > 0f) {
            val f = (t / sweep - i / 72f).let { it - floor(it) }
            val q = (f / 0.35f).coerceAtMost(1f)
            alpha = 1f + (0.14f - 1f) * q
            color = lerp(p.a1, p.ink, q)
          }
          val dir = Offset(sin(a), -cos(a))
          drawLine(color, c + dir * r1, c + dir * r2, (if (major) 2.4f else 1.6f) * k, StrokeCap.Round, alpha = alpha)
        }
      }
    }
    // the comet: a bright tail circling, while busy; with Reduce Motion too, on a clock of its own (it says it's working)
    if (busy) Comet(size.d)
    // a tap's shock ring
    if (shocks.isNotEmpty()) Canvas(Modifier.fillMaxSize()) {
      val t = clock.value
      val c = center
      val d = this.size.width
      for (start in shocks) {
        val f = ((t - start) / 0.9f).coerceIn(0f, 1f)
        val e = Out.transform(f)
        val r = d / 2 * (0.96f + 0.64f * e)
        val a = 0.9f * (1f - e)
        val glow = 30.dp.toPx()
        drawCircle(Brush.radialGradient(0f to Color.Transparent, ((r - glow) / (r + glow)) to Color.Transparent, r / (r + glow) to p.a1.copy(alpha = 0.5f), 1f to Color.Transparent, center = c, radius = r + glow), r + glow, c, alpha = a)
        drawCircle(p.a1, r - 1.dp.toPx(), c, alpha = a, style = Stroke(2.dp.toPx()))
      }
    }
    // the shocks that are over go
    androidx.compose.runtime.LaunchedEffect(shocks.size) {
      if (shocks.isNotEmpty()) {
        kotlinx.coroutines.delay(1000)
        shocks.removeAll { clock.value - it > 0.9f }
      }
    }
    // the orb itself
    val unentitled = p.unentitled
    Box(
      Modifier.fillMaxSize()
        .then(
          if (off) Modifier.boxShadow(CircleShape, 30.dp, 70.dp, (-26).dp, if (unentitled) Color(0x8CC0182F) else Color(0x8C8B5CFF))
          else Modifier.boxShadow(CircleShape, 34.dp, 80.dp, (-20).dp, mix(p.a1, 0.8f)).boxShadow(CircleShape, 0.dp, 110.dp, (-14).dp, mix(p.a2, 0.6f)),
        )
        .focusRequester(focus)
        // pressed only when it can be (not while busy), but focusable all along: a TV's remote stays on it
        .tap(999.dp, pressed = if (enabled) 0.95f else 1f, label = label) {
          if (enabled) {
            if (!still) shocks += clock.value
            onClick()
          }
        }
        .drawBehind {
          val d = this.size.width
          if (fox && !(off && unentitled)) {
            drawCircle(linear(160f, Color(0xFF261C3B), Color(0xFF0C0915)))
            drawCircle(radialFar(0.5f, 1.18f, d, Stop(mix(p.a1, 0.6f)), Stop(Color.Transparent, 0.64f)))
            drawCircle(radialFar(0.32f, 0.22f, d, Stop(Color.White.copy(alpha = 0.2f)), Stop(Color.White.copy(alpha = 0.03f), 0.28f), Stop(Color.Transparent, 0.52f)))
          } else if (off) {
            drawCircle(linear(150f, if (unentitled) Color(0xFF3A1219) else Color(0xFF2A2140), if (unentitled) Color(0xFF12060A) else Color(0xFF0F0C19)))
            drawCircle(radialFar(0.5f, 1.25f, d, Stop(if (unentitled) Color(0x73C0182F) else Color(0x738B5CFF)), Stop(Color.Transparent, 0.62f)))
            drawCircle(radialFar(0.32f, 0.24f, d, Stop(Color.White.copy(alpha = if (unentitled) 0.2f else 0.24f)), Stop(Color.White.copy(alpha = 0.04f), 0.28f), Stop(Color.Transparent, 0.52f)))
          } else {
            drawCircle(linear(150f, lerp(Color(0xFF140D22), p.a1, 0.88f), lerp(Color(0xFF07060C), p.a2, 0.72f)))
            drawCircle(radialFar(0.5f, 1.25f, d, Stop(mix(p.a2, 0.8f)), Stop(Color.Transparent, 0.62f)))
            drawCircle(radialFar(0.32f, 0.24f, d, Stop(Color.White.copy(alpha = 0.42f)), Stop(Color.White.copy(alpha = 0.08f), 0.26f), Stop(Color.Transparent, 0.5f)))
          }
        }
        .insetShadow(CircleShape, 0.dp, 0.dp, 1.dp, Color.White.copy(alpha = if (off) 0.12f else 0.16f))
        .insetShadow(CircleShape, (-26).dp, 46.dp, (-14).dp, Color.Black.copy(alpha = if (off) 0.6f else 0.55f))
        .insetShadow(CircleShape, 16.dp, 30.dp, (-12).dp, Color.White.copy(alpha = if (off) 0.12f else 0.22f)),
      contentAlignment = Alignment.Center,
    ) {
      // the power sign: throbbing while busy
      if (!fox) Canvas(
        Modifier.size(size.power).graphicsLayer {
          if (busy) {
            val f = cycle(clock.value, 0.55f, alternate = true) { EaseInOut.transform(it) }
            scaleX = 1f - 0.1f * f
            scaleY = scaleX
            alpha = 1f - 0.3f * f
          }
        },
      ) {
        val s = this.size.width / 24f
        scale(s, s, Offset.Zero) {
          for (path in POWER) drawPath(path, Color.White.copy(alpha = if (off) 0.78f else 1f), style = Stroke(2.1f, cap = StrokeCap.Round))
        }
      }
      val rtl = LocalType.current.rtl
      CssText(
        if (rtl) label else label.uppercase(),
        Modifier.align(Alignment.BottomCenter).padding(bottom = if (fox) size.labelFox else size.labelBottom),
        style = baseText().css(size.label, 700, Color.White.copy(alpha = 0.75f), spacing = if (rtl) 0f else 0.26f),
        maxLines = 1,
      )
      // over it all, its ears out over the rim; a press on it is the orb's
      if (fox) Fox(foxMood(phase, lost, unentitled), Modifier.offset(y = -size.d * 0.04f).requiredSize(size.d * 1.5f)) { foxless = true }
    }
    if (fox && off && !unentitled) Zzz(Modifier.align(AbsoluteAlignment.TopRight).absoluteOffset(x = size.d * 0.04f, y = size.d * 0.08f).size(44.dp, 64.dp))
  }
}

/** The comet (style.css .ring): a bright tail round the orb (`d` across), a turn each 0.95 s; turned as a layer, not redrawn. */
@Composable
private fun Comet(d: Dp) {
  val p = LocalPalette.current
  val spin = rememberSpinClock()
  Canvas(Modifier.requiredSize(d + 30.dp).graphicsLayer { rotationZ = spin.value / 0.95f * 360f - 90f }) {
    val r = d.toPx() / 2 + 13.dp.toPx()
    val w = 2.75.dp.toPx()
    drawCircle(
      Brush.sweepGradient(0f to Color.Transparent, 0.52f to Color.Transparent, 0.8f to mix(p.a2, 0.75f), 0.985f to p.a1, 1f to Color.Transparent, center = center),
      r - w / 2, center, style = Stroke(w),
    )
  }
}

/** Asleep (style.css .zzz): z's drifting up from beside its ear, one after another, each 4.2 s, a third of that apart. */
@Composable
private fun Zzz(modifier: Modifier) {
  val p = LocalPalette.current
  val clock = LocalClock.current
  val glow = with(LocalDensity.current) { 12.dp.toPx() }
  Box(modifier) {
    for ((i, px) in listOf(15f, 19f, 24f).withIndex()) {
      CssText(
        "z",
        Modifier.align(AbsoluteAlignment.BottomLeft).graphicsLayer {
          val t = clock.value - 1.4f * i
          if (t < 0f) {
            alpha = 0f
            return@graphicsLayer
          }
          val f = cycle(t, 4.2f)
          val e = EaseInOut.transform(f)
          translationX = 30.dp.toPx() * e
          translationY = -54.dp.toPx() * e
          rotationZ = -12f + 22f * e
          scaleX = 0.5f + 0.6f * e
          scaleY = scaleX
          // 0 → 0.9 at 15% → 0.6 at 70% → 0, each step eased
          alpha = when {
            f < 0.15f -> 0.9f * EaseInOut.transform(f / 0.15f)
            f < 0.7f -> 0.9f - 0.3f * EaseInOut.transform((f - 0.15f) / 0.55f)
            else -> 0.6f * (1f - EaseInOut.transform((f - 0.7f) / 0.3f))
          }
        },
        style = baseText().css(px, 800, lerp(Color.White, p.a1, 0.4f), lineHeight = 1f).copy(shadow = Shadow(p.a1, Offset.Zero, glow)),
        maxLines = 1,
      )
    }
  }
}

/** radial-gradient(circle at x y, …): its circle reaching the box's farthest corner, as CSS's (a square box `d` wide). */
private fun radialFar(cx: Float, cy: Float, d: Float, vararg stops: Stop): Brush {
  val fx = maxOf(cx, 1f - cx)
  val fy = maxOf(cy, 1f - cy)
  return radial(cx, cy, *stops, radiusPx = d * kotlin.math.sqrt(fx * fx + fy * fy))
}
