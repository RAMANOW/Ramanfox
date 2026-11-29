package io.github.diercohen.foxhole.ui

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.SurfaceTexture
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLSurface
import android.opengl.GLES20
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import android.util.Log
import android.view.MotionEvent
import android.view.TextureView
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tan
import kotlin.random.Random

// The hero's fox (gui/renderer/fox3d.js), drawn natively: the app icon's low-poly fox head in 3D, with OpenGL ES 2 on
// a TextureView of its own over the orb, lit by the phase's colors and in a mood for each phase: asleep when off,
// searching while busy, awake when connected and watching where a finger is (the window's: the pointer), its eyes
// glowing in a ring of stars in whole-system mode; looking slowly about while connected with no internet; sad, in
// tears, when the account hasn't turned on Firefox's VPN. The model, the shaders and the moods are fox3d.js's, to the
// number. Where OpenGL can't start, the orb keeps its power sign.

// ── The model: [x, y, z], x right, y up, z toward the viewer; the left half, mirrored for the right ─────────────
// After the icon (its #fox symbol, 64 units across: x = (sx - 32) / 24, y = (32 - sy) / 24), given depth.

private typealias V = DoubleArray

private fun v(x: Double, y: Double, z: Double) = doubleArrayOf(x, y, z)
private fun lerp3(a: V, b: V, t: Double) = V(3) { a[it] + (b[it] - a[it]) * t }
private fun sub3(a: V, b: V) = V(3) { a[it] - b[it] }
private fun add3(a: V, b: V) = V(3) { a[it] + b[it] }
private fun times3(a: V, k: Double) = V(3) { a[it] * k }
private fun cross3(a: V, b: V) = v(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
private fun dot3(a: V, b: V) = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
private fun unit3(a: V) = times3(a, 1 / sqrt(dot3(a, a)))
private fun flip3(a: V) = v(-a[0], a[1], a[2])
private val WHITE = v(1.0, 1.0, 1.0)

private val P = mapOf(
  "T" to v(-0.92, 1.22, -0.3), "Eo" to v(-1.0, 0.46, -0.4), "Ei" to v(-0.3, 0.66, -0.05), "Eb" to v(-0.66, 0.7, -0.68), // the ear: tip, base, back
  "F" to v(0.0, 0.74, 0.12), "B" to v(0.0, 0.12, 0.52), "Bo" to v(-0.56, 0.32, 0.16), "Yo" to v(-0.52, 0.15, 0.27), "Yi" to v(-0.2, 0.0, 0.47),
  "Cw" to v(-1.04, 0.16, -0.3), "Ce" to v(-0.6, 0.0, 0.2), "Vl" to v(-0.25, -0.14, 0.56), "Sc" to v(0.0, -0.2, 0.68),
  "Nt" to v(0.0, -0.58, 0.9), "Nl" to v(-0.13, -0.66, 0.86), "N" to v(0.0, -0.76, 0.97), "Mo" to v(0.0, -0.9, 0.74), "Ms" to v(-0.21, -0.62, 0.7),
  "Cm" to v(-0.24, -0.86, 0.54), "Ch" to v(0.0, -1.06, 0.4), "Jw" to v(-0.5, -0.74, 0.16), "Ck" to v(-0.86, -0.32, -0.08),
  "Hb" to v(0.0, 0.52, -0.7), "Hs" to v(-0.8, 0.08, -0.62), "Hl" to v(-0.44, -0.62, -0.42), "Hc" to v(0.0, -0.04, -0.98), "Th" to v(0.0, -0.86, -0.22),
)

// Faces as "a b c kind": f fur, l the forehead's lighter fur, c cheeks, d dark (the nose)
private const val HEAD = """F Ei B l, Ei Bo B f, Ei Eo Bo f, F Hb Ei f, Ei Hb Eo f, Bo Yo Yi f, Bo Yi B f, B Yi Sc f, Yi Vl Sc f,
  Bo Eo Cw f, Bo Cw Yo f, Yo Cw Ce f, Yo Ce Yi f, Yi Ce Vl f, Vl Nt Sc f, Cw Ck Ce c, Ce Ck Jw c, Ce Jw Vl c, Vl Jw Ms c,
  Vl Ms Nt c, Nt Nl N d, Nl Mo N d, Nt Ms Nl c, Ms Cm Nl c, Nl Cm Mo c, Ms Jw Cm c, Jw Ch Cm c, Cm Ch Mo c, Jw Th Ch c,
  Ck Th Jw c, Eo Hs Cw f, Eo Hb Hs f, Cw Hs Ck f, Ck Hs Hl f, Hb Hc Hs f, Hs Hc Hl f, Hl Hc Th f, Ck Hl Th f"""

// The left eye, a slanted slit as on the icon, and the glint in it; shut, the lower lid meets the upper
private val EYE = listOf(v(-0.49, 0.15, 0.33), v(-0.21, 0.03, 0.51), v(-0.43, -0.03, 0.37))
private val LID = v(-0.36, 0.085, 0.43)
private val GLINT = v(-0.322, 0.04, 0.455)
// sad: the slit tipped the other way, its inner corner raised and its outer one drooping
private val EYE_SAD = listOf(v(-0.5, 0.0, 0.32), v(-0.2, 0.25, 0.52), v(-0.41, 0.03, 0.38))

private fun hex(h: String) = V(3) { Integer.parseInt(h.substring(1 + it * 2, 3 + it * 2), 16) / 255.0 }

/** The color at height y on a gradient of (y, color) stops, top first. */
private fun ramp(stops: List<Pair<Double, V>>, y: Double): V {
  for (i in 1 until stops.size)
    if (y >= stops[i].first) return lerp3(stops[i - 1].second, stops[i].second, (stops[i - 1].first - y) / (stops[i - 1].first - stops[i].first))
  return stops.last().second
}

// The icon's colors: its orange gradient (#g-fox), the cheeks' (#g-cheek), its dark plum
private val FUR = listOf(1.2 to hex("#ffc061"), 0.3 to hex("#ff7a1a"), -1.05 to hex("#ff3d5a"))
private val CREAM = listOf(0.3 to hex("#fff8ef"), -1.05 to hex("#ffd9c2"))
private val DARK = hex("#2a1430")

private fun tint(kind: String, y: Double): V = when (kind) {
  "d" -> DARK
  "c" -> ramp(CREAM, y)
  "l" -> lerp3(ramp(FUR, y), WHITE, 0.3)
  else -> ramp(FUR, y)
}

/**
 * A triangle: where it is, shut (the eyes) and sad, its color, its kind (0 lit, 1 eye, 2 glint), and the way it faces
 * (`out`; by default away from its part's middle).
 */
private class Tri(val p: List<V>, val color: V, val shut: List<V> = p, val sad: List<V> = p, val kind: Double = 0.0, val out: V? = null)

/** Floats per vertex: position, shut position, sad one, flat normal, color, kind. */
private const val STRIDE = 16

/** A part's triangles as one interleaved buffer's floats, each turned to face away from `center` (or toward its `out`). */
internal class FoxPart(val data: FloatArray, val count: Int)

private fun part(list: List<Tri>, center: V): FoxPart {
  val data = FloatArray(list.size * 3 * STRIDE)
  var at = 0
  for (f in list) {
    val a = f.p[0]
    var b = f.p[1]
    var c = f.p[2]
    val sa = f.shut[0]
    var sb = f.shut[1]
    var sc = f.shut[2]
    val da = f.sad[0]
    var db = f.sad[1]
    var dc = f.sad[2]
    var n = unit3(cross3(sub3(b, a), sub3(c, a)))
    val mid = V(3) { (a[it] + b[it] + c[it]) / 3 }
    if (dot3(n, f.out ?: sub3(mid, center)) < 0) { // counter-clockwise from outside
      b = c.also { c = b }
      sb = sc.also { sc = sb }
      db = dc.also { dc = db }
      n = times3(n, -1.0)
    }
    for ((pos, shut, sad) in listOf(Triple(a, sa, da), Triple(b, sb, db), Triple(c, sc, dc))) {
      for (x in pos) data[at++] = x.toFloat()
      for (x in shut) data[at++] = x.toFloat()
      for (x in sad) data[at++] = x.toFloat()
      for (x in n) data[at++] = x.toFloat()
      for (x in f.color) data[at++] = x.toFloat()
      data[at++] = f.kind.toFloat()
    }
  }
  return FoxPart(data, list.size * 3)
}

private fun faces(spec: String, pts: (String) -> V) = spec.split(",").map { f ->
  val (a, b, c, k) = f.trim().split(Regex("\\s+"))
  val p = listOf(pts(a), pts(b), pts(c))
  Tri(p, tint(k, (p[0][1] + p[1][1] + p[2][1]) / 3))
}

private fun both(spec: String) = faces(spec) { P.getValue(it) } + faces(spec) { flip3(P.getValue(it)) }

/** An ear, its front with the dark inside set in, and its back, turning on its base (`pivot`, about `axis`). side 1: the left, -1: the right. */
internal class FoxEar(val part: FoxPart, internal val pivot: DoubleArray, internal val axis: DoubleArray, val side: Int)

private fun ear(side: Int): FoxEar {
  val at: (V) -> V = if (side > 0) { x -> x } else { x -> flip3(x) }
  val (t, i, o, b) = listOf("T", "Ei", "Eo", "Eb").map { at(P.getValue(it)) }
  val mid = V(3) { (t[it] + i[it] + o[it]) / 3 }
  val front = times3(unit3(cross3(sub3(o, t), sub3(i, t))), side.toDouble()) // toward the viewer
  fun inset(x: V) = add3(lerp3(x, mid, 0.34), times3(front, -0.05)) // set back into the ear
  val ti = inset(t)
  val ii = inset(i)
  val oi = inset(o)
  fun fur(p: List<V>, out: V?) = Tri(p, tint("f", (p[0][1] + p[1][1] + p[2][1]) / 3), out = out)
  // the front's rim, its thin pieces turned to face the viewer (from the ear's middle they're seen edge on), then the back
  val list = listOf(listOf(t, i, ii), listOf(t, ii, ti), listOf(i, o, oi), listOf(i, oi, ii), listOf(o, t, ti), listOf(o, ti, oi)).map { fur(it, front) } +
    listOf(listOf(t, o, b), listOf(t, b, i), listOf(i, b, o)).map { fur(it, null) } +
    Tri(listOf(ti, ii, oi), DARK, out = front)
  val inside = V(3) { (t[it] + i[it] + o[it] + b[it]) / 4 }
  return FoxEar(part(list, inside), i, unit3(sub3(o, i)), side)
}

private fun eyes(): FoxPart {
  val list = ArrayList<Tri>()
  for (at in listOf<(V) -> V>({ it }, { flip3(it) })) {
    val (a, b, c) = EYE.map(at)
    val lid = at(LID)
    val g = at(GLINT)
    list += Tri(listOf(a, b, c), DARK, shut = listOf(a, b, lid), sad = EYE_SAD.map(at), kind = 1.0)
    val glint = listOf(v(-0.032, 0.012, 0.0), v(0.02, 0.018, 0.0), v(-0.004, -0.026, 0.0)).map { add3(g, at(it)) }
    list += Tri(glint, WHITE, shut = listOf(g, g, g), sad = glint.map { add3(it, v(0.0, 0.025, 0.004)) }, kind = 2.0)
  }
  return part(list, v(0.0, 0.0, -0.3))
}

/** The fox's parts, built once: the head, the ears, the eyes. */
internal object FoxModel {
  val head = part(both(HEAD), v(0.0, -0.05, -0.15))
  val earL = ear(1)
  val earR = ear(-1)
  val eyes = eyes()
  // the eyes' middles, for their glow
  internal val eyeMid = listOf(EYE, EYE.map { flip3(it) }).map { e -> V(3) { k -> (e[0][k] + e[1][k] + e[2][k]) / 3 + (if (k == 2) 0.06 else 0.0) } }
}

// ── Matrices, column-major ──────────────────────────────────────────────────────────────────────────────────────

private fun mul(a: DoubleArray, b: DoubleArray): DoubleArray {
  val o = DoubleArray(16)
  for (c in 0 until 4) for (r in 0 until 4) {
    var s = 0.0
    for (k in 0 until 4) s += a[k * 4 + r] * b[c * 4 + k]
    o[c * 4 + r] = s
  }
  return o
}

private fun move(x: Double, y: Double, z: Double) = doubleArrayOf(1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, x, y, z, 1.0)
private fun move(p: V) = move(p[0], p[1], p[2])
private fun grow(s: Double) = doubleArrayOf(s, 0.0, 0.0, 0.0, 0.0, s, 0.0, 0.0, 0.0, 0.0, s, 0.0, 0.0, 0.0, 0.0, 1.0)
private fun turn(axis: V, a: Double): DoubleArray {
  val (x, y, z) = axis
  val c = cos(a)
  val s = sin(a)
  val t = 1 - c
  return doubleArrayOf(
    t * x * x + c, t * x * y + s * z, t * x * z - s * y, 0.0, t * x * y - s * z, t * y * y + c, t * y * z + s * x, 0.0,
    t * x * z + s * y, t * y * z - s * x, t * z * z + c, 0.0, 0.0, 0.0, 0.0, 1.0,
  )
}
private fun place(m: DoubleArray, p: V) = V(3) { r -> m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r] }
private const val FOV = 0.46 // ≈ 26°, from CAM units away
private const val CAM = 7.0
private fun perspective(aspect: Double): DoubleArray {
  val f = 1 / tan(FOV / 2)
  val near = 0.1
  val far = 30.0
  return doubleArrayOf(f / aspect, 0.0, 0.0, 0.0, 0.0, f, 0.0, 0.0, 0.0, 0.0, (far + near) / (near - far), -1.0, 0.0, 0.0, (2 * far * near) / (near - far), 0.0)
}
private val X = v(1.0, 0.0, 0.0)
private val Y = v(0.0, 1.0, 0.0)
private val Z = v(0.0, 0.0, 1.0)

// ── Moods: where each phase takes the fox; what's drawn eases toward it ─────────────────────────────────────────

private const val PITCH = 0
private const val ROLL = 1
private const val EAR = 2
private const val OPEN = 3
private const val SAT = 4
private const val LIGHT = 5
private const val RIM = 6
private const val GLOW = 7
private const val SCAN = 8
private const val SEARCH = 9
private const val WATCH = 10
private const val GATHER = 11
private const val DRIFT = 12
private const val STARS = 13
private const val BREATHE = 14
private const val LIFT = 15
private const val TEARS = 16

/** The moods, as fox3d.js's MOODS: pitch, roll, ear, open, sat, light, rim, glow, scan, search, watch, gather, drift, stars, breathe, lift, tears. */
enum class FoxMood(vararg val goal: Double) {
  OFF(-0.34, 0.13, -0.55, 0.0, 0.14, 0.72, 0.55, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.06, 0.0),
  BUSY(0.03, 0.0, 0.35, 1.0, 1.0, 1.0, 0.9, 0.15, 1.0, 1.0, 0.2, 1.0, 0.0, 0.0, 0.3, 0.02, 0.0),
  ON(0.0, 0.0, 0.12, 1.0, 1.0, 1.0, 0.8, 0.0, 0.0, 0.0, 1.0, 0.0, 1.0, 0.0, 0.5, 0.0, 0.0),
  GLOBAL(0.07, 0.0, 0.2, 1.0, 1.08, 1.06, 1.15, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.5, 0.03, 0.0),
  /** bowed, its ears flat back, its eyes half shut, sighing, in tears */
  SAD(-0.6, -0.12, -1.6, 1.0, 0.85, 0.8, 0.85, 0.0, 0.0, 0.0, 0.12, 0.0, 0.0, 0.0, 1.8, -0.05, 1.0),
  /** connected, with no internet: its ears up, looking slowly about for it */
  LOST(0.02, 0.0, 0.5, 1.0, 0.9, 0.94, 0.85, 0.0, 0.45, 0.55, 0.25, 0.0, 0.0, 0.0, 0.7, 0.02, 0.0),
}

/**
 * What the screens tell the fox each frame: its mood, the phase's colors (ARGB), whether animations are off (Android's
 * Remove animations: it holds the mood's pose), and where to look (-1..1 around it) and how much to perk its ears.
 */
class FoxInput(val mood: FoxMood, val a1: Int, val a2: Int, val still: Boolean, val lookX: Double = 0.0, val lookY: Double = 0.0, val perk: Double = 0.0)

/** The most points of light drawn at once: 30 gathering, 14 drifting, 32 stars, 2 eyes' glows, 6 tears, 26 of a burst. */
private const val MAX_POINTS = 110

/** One frame, as the GPU draws it. */
class FoxFrame {
  val view = FloatArray(16)
  val head = FloatArray(16)
  val earL = FloatArray(16)
  val earR = FloatArray(16)
  var open = 1f
  val rim = FloatArray(3)
  val fill = FloatArray(3)
  val glow = FloatArray(3)
  var sat = 1f
  var light = 1f
  var rimAmt = 0f
  var glowAmt = 0f
  var red = 0f
  var scan = 0f
  var scanY = 0f
  var px = 1f
  /** Each point: position, color and alpha, size, spark. */
  val points = FloatArray(MAX_POINTS * 9)
  var pointCount = 0
}

private fun DoubleArray.into(o: FloatArray) {
  for (i in indices) o[i] = this[i].toFloat()
}

private fun rgb(argb: Int) = v(((argb shr 16) and 0xFF) / 255.0, ((argb shr 8) and 0xFF) / 255.0, (argb and 0xFF) / 255.0)

// the stars' two rings, tilted each its way; the right eye's lower corner; a tear's color
private val RINGS = listOf(turn(v(1.0, 0.0, -0.3), -0.42), turn(v(1.0, 0.0, 0.3), 0.5))
private val EYE_LOW_R = flip3(EYE[2])
private val TEAR = v(0.7, 0.85, 1.0)

private fun hash(i: Int) = ((sin(i * 127.1 + 311.7) * 43758.5453) % 1 + 1) % 1

/** The fox's mind: its mood easing toward the phase's, its look, blinks, twitches and the pop on connecting, a frame at a time. */
class FoxMind(private val random: Random = Random.Default) {
  private var mood: FoxMood? = null
  private val cur = DoubleArray(FoxMood.OFF.goal.size)
  private var t = 0.0
  // where it looks, easing toward where it's told; perk: its ears up
  private var lookX = 0.0
  private var lookY = 0.0
  private var perk = 0.0
  // one-offs: a blink, an ear's twitch, the pop and burst of light on connecting
  private var blink = -9.0
  private var nextBlink = 1.5
  private var twitch = -9.0
  private var twitchEar = 0
  private var nextTwitch = 3.0
  internal var pop = 0.0
  private var popV = 0.0
  internal var burst = -9.0
  val frame = FoxFrame()

  fun step(dtIn: Double, input: FoxInput, w: Int, h: Int): FoxFrame {
    val still = input.still
    val dt = if (still) 0.0 else dtIn
    t += dt
    val now = input.mood
    val was = mood
    if (was == null) now.goal.copyInto(cur)
    else if (now != was && (was == FoxMood.BUSY || was == FoxMood.LOST) && (now == FoxMood.ON || now == FoxMood.GLOBAL) && !still) {
      popV += 7 // connected, or the internet back
      burst = t
    }
    mood = now
    val goal = now.goal
    val k = if (still) 1.0 else 1 - exp(-dt / 0.45)
    for (i in cur.indices) cur[i] += (goal[i] - cur[i]) * k
    val kl = 1 - exp(-dt / 0.2)
    if (still) {
      lookX = 0.0 // facing ahead, not following the finger
      lookY = 0.0
      perk = 0.0
    }
    lookX += (input.lookX - lookX) * kl
    lookY += (input.lookY - lookY) * kl
    perk += (input.perk - perk) * kl
    popV += (-140 * pop - 11 * popV) * dt // a spring
    pop += popV * dt
    if (t > nextBlink) {
      blink = t
      nextBlink = t + 2.4 + random.nextDouble() * 3.6
    }
    // listening while it searches: its ears twitch more often
    if (t > nextTwitch) {
      twitch = t
      twitchEar = if (random.nextDouble() < 0.5) 0 else 1
      nextTwitch = t + if (cur[SEARCH] > 0.5) 0.9 + random.nextDouble() * 1.4 else 3 + random.nextDouble() * 5
    }
    fun pulse(since: Double, len: Double) = if (since >= 0 && since < len) sin(since / len * PI) else 0.0
    val open = cur[OPEN] * (1 - pulse(t - blink, 0.17))
    val twitched = pulse(t - twitch, 0.32) * (0.3 + 0.2 * cur[OPEN])

    // the head: searching side to side, or turned to the finger; asleep, bowed and breathing
    val search = cur[SEARCH] * sin(t * 2.1) * 0.52
    val yaw = search + cur[WATCH] * lookX * 0.5 + sin(t * 0.6) * 0.05
    val pitch = cur[PITCH] - cur[WATCH] * lookY * 0.3 + sin(t * 0.8) * 0.025 + pop * -0.12
    val roll = cur[ROLL] - yaw * 0.18 + cur[SEARCH] * sin(t * 2.1 + 0.7) * 0.07
    val size = (1 + sin(t * 1.25) * 0.016 * cur[BREATHE]) * (1 + pop * 0.07)
    val head = mul(mul(mul(mul(move(0.0, 0.14 + cur[LIFT] + sin(t * 1.1) * 0.03, 0.0), turn(Y, yaw)), turn(X, -pitch)), turn(Z, roll)), grow(size * 0.92))
    // an ear turns on its base: up and forward for more, back for less
    fun earM(e: FoxEar, extra: Double) =
      mul(head, mul(mul(move(e.pivot), turn(e.axis, (cur[EAR] + perk * 0.3 * cur[OPEN] + extra) * -e.side)), move(times3(e.pivot, -1.0))))

    val f = frame
    val view = mul(perspective(w.toDouble() / h), move(0.0, 0.0, -CAM))
    view.into(f.view)
    head.into(f.head)
    earM(FoxModel.earL, if (twitchEar == 0) twitched else 0.0).into(f.earL)
    earM(FoxModel.earR, if (twitchEar == 1) twitched else 0.0).into(f.earR)
    f.open = open.toFloat()
    val a1 = rgb(input.a1)
    val a2 = rgb(input.a2)
    a1.into(f.rim)
    lerp3(a2, WHITE, 0.55).into(f.fill)
    lerp3(a2, v(1.0, 0.85, 0.9), 0.45).into(f.glow)
    f.sat = cur[SAT].toFloat()
    f.light = cur[LIGHT].toFloat()
    f.rimAmt = (cur[RIM] * (1 + 0.15 * cur[GLOW] * sin(t * 2.4))).toFloat() // in whole-system mode its light breathes
    f.glowAmt = cur[GLOW].toFloat()
    f.red = cur[TEARS].toFloat()
    f.scan = cur[SCAN].toFloat()
    f.scanY = (((t * 0.9) % 1.6) * 2.4 - 1.4).toFloat()
    f.px = (h / (2 * tan(FOV / 2))).toFloat()

    // points of light: gathering in while busy, drifting up while connected, orbiting in whole-system mode (made of
    // numbers, not arrays: up to 110 a frame)
    f.pointCount = 0
    fun put(x: Double, y: Double, z: Double, c: V, alpha: Double, size: Double, spark: Double = 0.0) {
      if (alpha <= 0.004 || f.pointCount >= MAX_POINTS) return
      var at = f.pointCount++ * 9
      val o = f.points
      o[at++] = x.toFloat()
      o[at++] = y.toFloat()
      o[at++] = z.toFloat()
      o[at++] = c[0].toFloat()
      o[at++] = c[1].toFloat()
      o[at++] = c[2].toFloat()
      o[at++] = min(alpha, 1.0).toFloat()
      o[at++] = size.toFloat()
      o[at] = spark.toFloat()
    }
    if (cur[GATHER] > 0.01) for (i in 0 until 30) {
      val s = hash(i)
      val p = (t * 0.42 + s) % 1
      val r = 1.9 * (1 - p) + 0.55
      val a = s * 19 + p * 3.4
      put(r * cos(a), (hash(i + 50) - 0.5) * 1.9 * (1 - p) + 0.1, r * sin(a) * 0.75, a1, sin(p * PI) * cur[GATHER], 0.07 + 0.06 * (1 - p))
    }
    if (cur[DRIFT] > 0.01) {
      val c = lerp3(a1, WHITE, 0.3)
      for (i in 0 until 14) {
        val s = hash(i + 9)
        val p = (t * 0.09 + s) % 1
        val a = s * 23 + t * 0.22
        val r = 1.28 + sin(t + i) * 0.12
        put(r * cos(a), -1.25 + p * 2.7, r * sin(a) * 0.6, c, sin(p * PI) * 0.75 * cur[DRIFT], 0.06)
      }
    }
    if (cur[STARS] > 0.01) for (i in 0 until 32) {
      val ring = i % 2
      val th = (i / 32.0) * PI * 2 * 2 + t * (if (ring == 1) -0.5 else 0.62)
      val m = RINGS[ring]
      val x = 1.4 * cos(th)
      val z = 1.4 * sin(th)
      val tw = 0.5 + 0.5 * sin(t * 3.1 + i * 1.7)
      put(m[0] * x + m[8] * z, m[1] * x + m[9] * z + 0.12, m[2] * x + m[10] * z, if (i % 3 == 0) WHITE else if (i % 3 == 1) a1 else a2, (0.35 + 0.65 * tw) * cur[STARS], 0.09 + 0.07 * tw, tw * tw)
    }
    if (cur[GLOW] * open > 0.004) {
      val c = lerp3(a2, WHITE, 0.4)
      for (e in FoxModel.eyeMid) place(head, e).let { put(it[0], it[1], it[2], c, cur[GLOW] * open * 0.85, 0.55) }
    }
    // tears: from each eye's lower corner, welling up, then running down and falling
    if (cur[TEARS] > 0.01) for (i in 0 until 6) {
      val side = i % 2
      val p = (t * 0.32 + hash(i + 70)) % 1
      val from = place(head, if (side == 1) EYE_LOW_R else EYE[2])
      val fall = maxOf(0.0, p - 0.25) / 0.75
      put(
        from[0] + (if (side == 1) 1 else -1) * fall * 0.08, from[1] - 0.02 - fall * fall * 1.6, from[2] + 0.06, TEAR,
        cur[TEARS] * min(1.0, p * 6) * (1 - fall), 0.09 + 0.06 * min(1.0, p * 4), 0.3,
      )
    }
    val b = (t - burst) / 1.1
    if (b >= 0 && b < 1) {
      val c = lerp3(a1, WHITE, 0.3)
      for (i in 0 until 26) {
        val a = (i / 26.0) * PI * 2
        val r = 0.7 + b * 1.4
        put(r * cos(a), r * sin(a) * 0.9 + 0.1, 0.2, c, (1 - b) * (1 - b), 0.11, 0.4)
      }
    }
    return f
  }
}

// ── OpenGL ES 2 ─────────────────────────────────────────────────────────────────────────────────────────────────

private const val MESH_VS = """
  attribute vec3 aPos, aShut, aSad, aNormal, aColor; attribute float aKind;
  uniform mat4 uModel, uView; uniform mediump float uOpen, uRed; // mediump: the fragment shader's precision, as it uses it too
  varying vec3 vNormal, vColor, vWorld; varying float vKind;
  void main() {
    vec4 w = uModel * vec4(mix(aShut, mix(aPos, aSad, uRed), uOpen), 1.0);
    vWorld = w.xyz; vNormal = (uModel * vec4(aNormal, 0.0)).xyz; vColor = aColor; vKind = aKind;
    gl_Position = uView * w;
  }"""

// Flat facets: a warm key light from the top left, the phase's second color filling from the right, a rim of its
// first color, a glint of specular; asleep, the colors drain away (uSat).
private const val MESH_FS = """
  precision mediump float;
  varying vec3 vNormal, vColor, vWorld; varying float vKind;
  uniform vec3 uRim, uFill, uGlow;
  uniform float uSat, uLight, uRimAmt, uGlowAmt, uScan, uScanY, uOpen, uRed;
  void main() {
    vec3 n = normalize(vNormal), v = normalize(vec3(0.0, 0.0, 7.0) - vWorld);
    vec3 key = normalize(vec3(-0.55, 0.8, 0.9)), fill = normalize(vec3(0.9, -0.15, 0.5));
    float d1 = max(dot(n, key), 0.0), d2 = max(dot(n, fill), 0.0);
    float spec = pow(max(dot(n, normalize(key + v)), 0.0), 36.0);
    float rim = pow(1.0 - max(dot(n, v), 0.0), 2.2);
    vec3 base = mix(vec3(dot(vColor, vec3(0.3, 0.59, 0.11))), vColor, uSat);
    base = mix(base, dot(base, vec3(0.5, 0.35, 0.15)) * vec3(0.78, 0.1, 0.14), uRed); // sad: its fur gone dark red
    vec3 c = base * (0.3 + 0.8 * d1 * vec3(1.0, 0.95, 0.88) + 0.45 * d2 * uFill) * uLight;
    c += spec * 0.22 * uLight + rim * uRim * uRimAmt;
    c += uRim * uScan * smoothstep(0.22, 0.0, abs(vWorld.y - uScanY)) * 0.55;
    if (vKind > 1.5) c = vec3(uOpen);
    else if (vKind > 0.5) c = mix(c, uGlow, uGlowAmt);
    gl_FragColor = vec4(c, 1.0);
  }"""

// Points of light: a bright core in a soft halo, and for a star (aSpark), four rays
private const val DOT_VS = """
  attribute vec3 aPos; attribute vec4 aColor; attribute float aSize, aSpark;
  uniform mat4 uView; uniform float uPx;
  varying vec4 vColor; varying float vSpark;
  void main() { vec4 p = uView * vec4(aPos, 1.0); gl_Position = p; gl_PointSize = aSize * uPx / p.w; vColor = aColor; vSpark = aSpark; }"""

private const val DOT_FS = """
  precision mediump float;
  varying vec4 vColor; varying float vSpark;
  void main() {
    vec2 c = (gl_PointCoord - 0.5) * 2.0;
    float d = dot(c, c);
    float a = exp(-d * 16.0) + exp(-d * 3.5) * 0.4;
    a += vSpark * (exp(-abs(c.x) * 26.0 - abs(c.y) * 2.8) + exp(-abs(c.y) * 26.0 - abs(c.x) * 2.8));
    a *= smoothstep(1.0, 0.7, max(abs(c.x), abs(c.y))) * vColor.a;
    gl_FragColor = vec4(vColor.rgb * a, a * 0.75);
  }"""

private class Program(vs: String, fs: String) {
  val id = GLES20.glCreateProgram()
  private val locs = HashMap<String, Int>()

  init {
    for ((type, src) in listOf(GLES20.GL_VERTEX_SHADER to vs, GLES20.GL_FRAGMENT_SHADER to fs)) {
      val s = GLES20.glCreateShader(type)
      GLES20.glShaderSource(s, src)
      GLES20.glCompileShader(s)
      val ok = IntArray(1)
      GLES20.glGetShaderiv(s, GLES20.GL_COMPILE_STATUS, ok, 0)
      if (ok[0] == 0) error(GLES20.glGetShaderInfoLog(s))
      GLES20.glAttachShader(id, s)
    }
    GLES20.glLinkProgram(id)
    val ok = IntArray(1)
    GLES20.glGetProgramiv(id, GLES20.GL_LINK_STATUS, ok, 0)
    if (ok[0] == 0) error(GLES20.glGetProgramInfoLog(id))
  }

  fun at(name: String) = locs.getOrPut(name) { if (name[0] == 'a') GLES20.glGetAttribLocation(id, name) else GLES20.glGetUniformLocation(id, name) }

  /** Each attribute (name, floats, offset in floats) from the bound buffer, `stride` floats a vertex. */
  fun attributes(stride: Int, vararg list: Triple<String, Int, Int>) {
    for ((name, size, off) in list) {
      val l = at(name)
      if (l < 0) continue
      GLES20.glEnableVertexAttribArray(l)
      GLES20.glVertexAttribPointer(l, size, GLES20.GL_FLOAT, false, stride * 4, off * 4)
    }
  }

  fun done(vararg list: Triple<String, Int, Int>) {
    for ((name) in list) at(name).let { if (it >= 0) GLES20.glDisableVertexAttribArray(it) }
  }
}

private val MESH_ATTRS = arrayOf(Triple("aPos", 3, 0), Triple("aShut", 3, 3), Triple("aSad", 3, 6), Triple("aNormal", 3, 9), Triple("aColor", 3, 12), Triple("aKind", 1, 15))
private val DOT_ATTRS = arrayOf(Triple("aPos", 3, 0), Triple("aColor", 4, 3), Triple("aSize", 1, 7), Triple("aSpark", 1, 8))

private fun direct(n: Int): FloatBuffer = ByteBuffer.allocateDirect(n * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()

/** The fox's GPU side, on the GL thread with its context current: the parts' buffers, the two programs, a frame drawn. */
private class FoxGl {
  private val mesh = Program(MESH_VS, MESH_FS)
  private val dots = Program(DOT_VS, DOT_FS)
  private val parts = listOf(FoxModel.head, FoxModel.earL.part, FoxModel.earR.part, FoxModel.eyes)
  private val buffers = IntArray(parts.size + 1)
  private val dotData = direct(MAX_POINTS * 9)

  init {
    GLES20.glGenBuffers(buffers.size, buffers, 0)
    for ((i, p) in parts.withIndex()) {
      GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, buffers[i])
      GLES20.glBufferData(GLES20.GL_ARRAY_BUFFER, p.data.size * 4, direct(p.data.size).put(p.data).position(0), GLES20.GL_STATIC_DRAW)
    }
    GLES20.glEnable(GLES20.GL_DEPTH_TEST)
    GLES20.glEnable(GLES20.GL_CULL_FACE)
  }

  fun draw(f: FoxFrame, w: Int, h: Int) {
    GLES20.glViewport(0, 0, w, h)
    // depth writes back on first: the points left them off, and a clear doesn't clear what's masked (WebGL's depth
    // buffer starts each frame cleared; this one is kept, and the head would fail the depth test against the last)
    GLES20.glDepthMask(true)
    GLES20.glClearColor(0f, 0f, 0f, 0f)
    GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT or GLES20.GL_DEPTH_BUFFER_BIT)

    val m = mesh
    GLES20.glUseProgram(m.id)
    GLES20.glDisable(GLES20.GL_BLEND)
    GLES20.glUniformMatrix4fv(m.at("uView"), 1, false, f.view, 0)
    GLES20.glUniform3fv(m.at("uRim"), 1, f.rim, 0)
    GLES20.glUniform3fv(m.at("uFill"), 1, f.fill, 0)
    GLES20.glUniform3fv(m.at("uGlow"), 1, f.glow, 0)
    GLES20.glUniform1f(m.at("uSat"), f.sat)
    GLES20.glUniform1f(m.at("uLight"), f.light)
    GLES20.glUniform1f(m.at("uRimAmt"), f.rimAmt)
    GLES20.glUniform1f(m.at("uGlowAmt"), f.glowAmt)
    GLES20.glUniform1f(m.at("uRed"), f.red)
    GLES20.glUniform1f(m.at("uScan"), f.scan)
    GLES20.glUniform1f(m.at("uScanY"), f.scanY)
    val models = arrayOf(f.head, f.earL, f.earR, f.head)
    for ((i, p) in parts.withIndex()) {
      GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, buffers[i])
      m.attributes(STRIDE, *MESH_ATTRS)
      GLES20.glUniformMatrix4fv(m.at("uModel"), 1, false, models[i], 0)
      GLES20.glUniform1f(m.at("uOpen"), if (i == 3) f.open else 1f)
      GLES20.glDrawArrays(GLES20.GL_TRIANGLES, 0, p.count)
    }
    m.done(*MESH_ATTRS)

    if (f.pointCount == 0) return
    val d = dots
    GLES20.glUseProgram(d.id)
    GLES20.glEnable(GLES20.GL_BLEND)
    GLES20.glBlendFunc(GLES20.GL_ONE, GLES20.GL_ONE_MINUS_SRC_ALPHA)
    GLES20.glDepthMask(false)
    GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, buffers[parts.size])
    dotData.clear()
    dotData.put(f.points, 0, f.pointCount * 9).position(0)
    GLES20.glBufferData(GLES20.GL_ARRAY_BUFFER, f.pointCount * 9 * 4, dotData, GLES20.GL_DYNAMIC_DRAW)
    d.attributes(9, *DOT_ATTRS)
    GLES20.glUniformMatrix4fv(d.at("uView"), 1, false, f.view, 0)
    GLES20.glUniform1f(d.at("uPx"), f.px)
    GLES20.glDrawArrays(GLES20.GL_POINTS, 0, f.pointCount)
    d.done(*DOT_ATTRS)
  }
}

/** An OpenGL ES 2 context drawing to a SurfaceTexture: with 4× multisampling (fox3d.js's antialias) where there's one. */
private class Egl(texture: SurfaceTexture) {
  private val display: EGLDisplay = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
  private var context: EGLContext = EGL14.EGL_NO_CONTEXT
  private var surface: EGLSurface = EGL14.EGL_NO_SURFACE

  init {
    try {
      val version = IntArray(2)
      check(EGL14.eglInitialize(display, version, 0, version, 1)) { "eglInitialize: ${EGL14.eglGetError()}" }
      val config = choose(4) ?: choose(0) ?: error("no EGL config")
      context = EGL14.eglCreateContext(display, config, EGL14.EGL_NO_CONTEXT, intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE), 0)
      check(context != EGL14.EGL_NO_CONTEXT) { "eglCreateContext: ${EGL14.eglGetError()}" }
      surface = EGL14.eglCreateWindowSurface(display, config, texture, intArrayOf(EGL14.EGL_NONE), 0)
      check(surface != EGL14.EGL_NO_SURFACE) { "eglCreateWindowSurface: ${EGL14.eglGetError()}" }
      check(EGL14.eglMakeCurrent(display, surface, surface, context)) { "eglMakeCurrent: ${EGL14.eglGetError()}" }
    } catch (e: Exception) {
      release()
      throw e
    }
  }

  private fun choose(samples: Int): EGLConfig? {
    val attrs = intArrayOf(
      EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_ALPHA_SIZE, 8, EGL14.EGL_DEPTH_SIZE, 16,
      EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT, EGL14.EGL_SAMPLE_BUFFERS, if (samples > 0) 1 else 0, EGL14.EGL_SAMPLES, samples,
      EGL14.EGL_NONE,
    )
    val configs = arrayOfNulls<EGLConfig>(1)
    val n = IntArray(1)
    return if (EGL14.eglChooseConfig(display, attrs, 0, configs, 0, 1, n, 0) && n[0] > 0) configs[0] else null
  }

  /** Shows what was drawn; false if the context is lost. */
  fun swap() = EGL14.eglSwapBuffers(display, surface)

  // Not eglTerminate: the display is the process's, which Android's own drawing uses too
  fun release() {
    EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
    if (surface != EGL14.EGL_NO_SURFACE) EGL14.eglDestroySurface(display, surface)
    if (context != EGL14.EGL_NO_CONTEXT) EGL14.eglDestroyContext(display, context)
    surface = EGL14.EGL_NO_SURFACE
    context = EGL14.EGL_NO_CONTEXT
  }
}

/**
 * The fox's view: a see-through TextureView, drawn on a thread of its own ("fox"), a frame for each of the screens'
 * (frame()), so it stops with them when the app's off the screen. `failed` is told, on the main thread, when OpenGL
 * can't start.
 */
class FoxView(context: Context, private val failed: () -> Unit) : TextureView(context), TextureView.SurfaceTextureListener {
  private val thread = HandlerThread("fox").also { it.start() }
  private val gl = Handler(thread.looper)
  @Volatile private var input: FoxInput? = null
  @Volatile private var nanos = 0L
  private val queued = AtomicBoolean()
  // the GL thread's
  private var texture: SurfaceTexture? = null
  private var egl: Egl? = null
  private var gpu: FoxGl? = null
  private var w = 0
  private var h = 0
  private var last = 0L
  private val mind = FoxMind()
  private var drawn: Any? = null // with animations off: what the last frame showed, so it's drawn again only when that changes

  init {
    isOpaque = false
    surfaceTextureListener = this
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO // a picture: the orb says what it does (fox3d.js's aria-hidden)
  }

  /** A frame of the screens' at `nanos` (Compose's frame time): drawn on the fox's thread, at most one waiting. */
  fun frame(nanos: Long, input: FoxInput) {
    this.input = input
    this.nanos = nanos
    if (queued.compareAndSet(false, true)) gl.post {
      queued.set(false)
      render()
    }
  }

  private fun start() {
    val st = texture ?: return
    try {
      egl = Egl(st)
      gpu = FoxGl()
      drawn = null
      render()
    } catch (e: Exception) {
      Log.w("Foxhole", "fox: $e")
      stop()
      texture = null
      post { failed() }
    }
  }

  private fun stop() {
    gpu = null
    egl?.release()
    egl = null
  }

  private fun render() {
    val e = egl ?: return
    val g = gpu ?: return
    val i = input ?: return
    if (w <= 0 || h <= 0) return
    val n = nanos
    val dt = if (last == 0L) 0.0 else ((n - last) / 1e9).coerceIn(0.0, 0.05)
    last = n
    if (i.still) {
      val shows = listOf(i.mood, i.a1, i.a2, w, h)
      if (shows == drawn) return
      drawn = shows
    } else drawn = null
    g.draw(mind.step(dt, i, w, h), w, h)
    if (!e.swap()) {
      // the context lost (EGL_CONTEXT_LOST): made anew, on the same surface
      Log.w("Foxhole", "fox: eglSwapBuffers: ${EGL14.eglGetError()}")
      stop()
      start()
    }
  }

  override fun onSurfaceTextureAvailable(st: SurfaceTexture, width: Int, height: Int) {
    gl.post {
      texture = st
      w = width
      h = height
      start()
    }
  }

  override fun onSurfaceTextureSizeChanged(st: SurfaceTexture, width: Int, height: Int) {
    gl.post {
      w = width
      h = height
      drawn = null
      render()
    }
  }

  // The surface goes once the GL thread's done with it
  override fun onSurfaceTextureDestroyed(st: SurfaceTexture): Boolean {
    val done = CountDownLatch(1)
    val posted = gl.post {
      stop()
      texture = null
      done.countDown()
    }
    if (posted) done.await(1, TimeUnit.SECONDS)
    return true
  }

  override fun onSurfaceTextureUpdated(st: SurfaceTexture) {}

  /** For good: its context and its thread go. */
  fun release() {
    gl.post {
      stop()
      thread.quitSafely()
    }
  }
}

/**
 * Where a finger is on the screen (FoxholeActivity's touches, in the screen's pixels): what the fox, awake, looks
 * toward, as the window's does the pointer, for a moment after the finger's lifted too.
 */
object Gaze {
  @Volatile var x = 0f
    private set
  @Volatile var y = 0f
    private set
  @Volatile var down = false
    private set
  @Volatile private var upAt = 0L

  fun touched(e: MotionEvent) {
    when (e.actionMasked) {
      MotionEvent.ACTION_DOWN, MotionEvent.ACTION_MOVE -> {
        x = e.rawX
        y = e.rawY
        down = true
      }
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
        down = false
        upAt = SystemClock.uptimeMillis()
      }
    }
  }

  /** Whether the fox still looks where the finger was: while it's down, and 1.2 s after. */
  val looking get() = down || SystemClock.uptimeMillis() - upAt < 1200
}

/**
 * The fox, over the orb (style.css .fox3d: 150% of the orb, centered, 4% higher), in its `mood`, in the palette's
 * colors. `failed`: OpenGL couldn't start (the orb shows its power sign instead).
 */
@Composable
fun Fox(mood: FoxMood, modifier: Modifier, failed: () -> Unit) {
  val p = LocalPalette.current
  val ctx = LocalContext.current
  val mood by rememberUpdatedState(mood)
  val failed by rememberUpdatedState(failed)
  val view = remember { FoxView(ctx) { failed() } }
  DisposableEffect(view) { onDispose { view.release() } }
  AndroidView({ view }, modifier)
  LaunchedEffect(view) {
    val at = IntArray(2)
    val screen = ctx.resources.displayMetrics
    while (true) withFrameNanos { n ->
      var lookX = 0.0
      var lookY = 0.0
      var perk = 0.0
      if (Gaze.looking && view.width > 0) {
        view.getLocationOnScreen(at)
        val cx = at[0] + view.width / 2f
        val cy = at[1] + view.height / 2f
        // across the screen (the window's: 420 px and 320 px from it, in a window about 900 by 800)
        lookX = ((Gaze.x - cx) / (screen.widthPixels / 2f)).coerceIn(-1f, 1f).toDouble()
        lookY = ((Gaze.y - cy) / (screen.heightPixels * 0.4f)).coerceIn(-1f, 1f).toDouble()
        // a finger on the orb (its middle 4% of it below the view's), as the pointer over it
        val d = view.width / 1.5f
        if (Gaze.down && kotlin.math.hypot(Gaze.x - cx, Gaze.y - (cy + d * 0.04f)) < d / 2) perk = 1.0
      }
      view.frame(n, FoxInput(mood, p.a1.toArgb(), p.a2.toArgb(), !ValueAnimator.areAnimatorsEnabled(), lookX, lookY, perk))
    }
  }
}

/** The fox's mood for the orb's phase: sad without Firefox's VPN, lost with no internet (fox3d.js phaseNow). */
fun foxMood(phase: Phase, lost: Boolean, unentitled: Boolean) = when {
  phase == Phase.OFF && unentitled -> FoxMood.SAD
  (phase == Phase.ON || phase == Phase.GLOBAL) && lost -> FoxMood.LOST
  phase == Phase.BUSY -> FoxMood.BUSY
  phase == Phase.ON -> FoxMood.ON
  phase == Phase.GLOBAL -> FoxMood.GLOBAL
  else -> FoxMood.OFF
}

