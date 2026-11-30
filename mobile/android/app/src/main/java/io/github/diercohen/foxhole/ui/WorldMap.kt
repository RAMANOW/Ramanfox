package io.github.diercohen.foxhole.ui

import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PointMode
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.unit.dp
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

// Raman Fox 2.1.0: the home screen's map (UI only). A dotted world, each location Firefox's VPN offers as a dot on it,
// and the one shown (connected, connecting, or picked) as a pin in the state's color: Kurdistan's green connected, its
// sun's gold while connecting (with the sun's 21 rays round it once connected), its red while not. The map slides to
// that pin. With Reduce Motion the clock stands (Backdrop.kt), so nothing pulses and the slide is short; what says it's
// working (the connecting ring) keeps turning on rememberSpinClock, as the app's spinners do.

/** Kurdistan's flag: its red, white, green, and the sun's gold. */
object Kurdistan {
  val red = Color(0xFFED2024)
  val white = Color(0xFFFFFFFF)
  val green = Color(0xFF278E43)
  val gold = Color(0xFFFEBD11)
  /** Its green a step lighter: for a glow or a ring on the dark ground, where the flag's own is too deep to read. */
  val greenLight = Color(0xFF3FB866)
  /** Its red a step deeper: a gradient's far end. */
  val redDeep = Color(0xFFB3121A)
}

/** The land, 100 by 40 cells: 180°W to 180°E, 82°N to 58°S (Natural Earth's 1:110m land, public domain). */
private val LAND = arrayOf(
  ".......................#######################.......####......#............##......................",
  "................####.#######..###############.........#............##.......#####.......##..........",
  "...............######.#######.....##########....................##...#..##############...##.........",
  "#...###########################....#########...........#####.....###################################",
  "###.#######################.#####..######..###.......###############################################",
  "....#####################.######....###............#################################################",
  "....#####.##############....#####..................####.#####################################.##....",
  ".....#.......##############.######..............##..####################################.....##.....",
  "..............#####################............###########################################...#......",
  "...............####################..............#########################################..........",
  "...............##################................#######################################.#..........",
  "...............################................####.############.######################..#..........",
  "................#############..................###..#.#.########.#####################..##..........",
  "................#############...................#####......#########################.####...........",
  ".................###########...................#####################################..#.............",
  "..................#####....#..................######################################................",
  "...................####....#.................######################.################................",
  "......#.............###..#..#................######################..############...................",
  ".....................#####....#..............#####################....###...####...#................",
  "........................###..................###################......###....####..##...............",
  "..........................#..####.............##################.......#.....#.#....#...............",
  "............................#######...........##################........#....#....#.#...............",
  "............................########................###########..............##..##.................",
  "...........................##########...............##########...............##.####................",
  "...........................#############.............########.................##.#.#.#.###..#.......",
  "............................#############............########..................###......####........",
  "............................############.............########............................#.#........",
  ".............................###########.............#########.#.....................###.#..........",
  "..............................#########..............########.##....................#######.........",
  "..............................#########..............#######..##..................##########........",
  "..............................#######.................######..#..................############.......",
  "..............................#######.................#####......................############.......",
  "..............................######...................###........................###########.......",
  "..............................#####....................#..........................#.....####........",
  ".............................#####.......................................................##.......##",
  ".............................###..........................................................#......##.",
  ".............................###................................................................##..",
  ".............................###....................................................................",
  ".............................##.....................................................................",
  "....................................................................................................",
)

private const val COLS = 100
private const val ROWS = 40
private const val LAT_TOP = 82f
private const val LAT_BOTTOM = -58f

/** Where a location's dot goes: its longitude and latitude, roughly its capital's. */
val MAP_SPOTS: Map<String, Pair<Float, Float>> = mapOf(
  "AR" to (-64.0f to -34.0f),
  "AT" to (14.5f to 47.5f),
  "AU" to (134.0f to -25.0f),
  "BE" to (4.5f to 50.8f),
  "BG" to (25.0f to 42.7f),
  "BR" to (-51.0f to -12.0f),
  "CA" to (-100.0f to 55.0f),
  "CL" to (-71.0f to -33.0f),
  "CO" to (-74.0f to 4.6f),
  "DE" to (10.4f to 51.0f),
  "DK" to (10.0f to 56.0f),
  "ES" to (-3.7f to 40.4f),
  "FI" to (25.7f to 62.0f),
  "FR" to (2.3f to 46.6f),
  "GB" to (-2.0f to 53.0f),
  "GH" to (-1.0f to 7.9f),
  "IE" to (-8.0f to 53.4f),
  "IR" to (53.0f to 32.4f),
  "IT" to (12.5f to 42.8f),
  "JP" to (138.0f to 36.2f),
  "KR" to (127.8f to 36.5f),
  "MX" to (-102.0f to 23.6f),
  "MY" to (102.0f to 4.0f),
  "NL" to (5.3f to 52.1f),
  "NO" to (9.0f to 61.0f),
  "NZ" to (174.0f to -41.0f),
  "PE" to (-75.0f to -9.2f),
  "PH" to (122.0f to 12.9f),
  "PT" to (-8.2f to 39.4f),
  "RU" to (37.6f to 55.75f),
  "SE" to (16.0f to 62.0f),
  "SG" to (103.8f to 1.35f),
  "TH" to (101.0f to 15.9f),
  "US" to (-98.0f to 39.0f),
  "ZA" to (24.0f to -29.0f),
  "CH" to (8.2f to 46.8f),
  "CZ" to (15.5f to 49.8f),
  "PL" to (19.1f to 51.9f),
  "HU" to (19.5f to 47.2f),
  "RO" to (25.0f to 45.9f),
  "RS" to (21.0f to 44.0f),
  "HR" to (15.2f to 45.1f),
  "SI" to (14.8f to 46.1f),
  "SK" to (19.7f to 48.7f),
  "GR" to (22.0f to 39.0f),
  "TR" to (35.0f to 39.0f),
  "UA" to (31.0f to 49.0f),
  "MD" to (28.4f to 47.4f),
  "AL" to (20.0f to 41.0f),
  "BA" to (17.7f to 43.9f),
  "MK" to (21.7f to 41.6f),
  "EE" to (25.0f to 58.6f),
  "LV" to (24.6f to 56.9f),
  "LT" to (23.9f to 55.2f),
  "LU" to (6.1f to 49.8f),
  "IS" to (-19.0f to 64.9f),
  "CY" to (33.4f to 35.1f),
  "IL" to (34.9f to 31.0f),
  "AE" to (54.0f to 24.0f),
  "SA" to (45.0f to 24.0f),
  "IN" to (78.9f to 21.0f),
  "HK" to (114.2f to 22.3f),
  "TW" to (121.0f to 23.7f),
  "ID" to (113.9f to -0.8f),
  "VN" to (108.3f to 14.1f),
  "CN" to (104.0f to 35.0f),
  "EG" to (30.8f to 26.8f),
  "NG" to (8.7f to 9.0f),
  "KE" to (37.9f to 0.0f),
  "MA" to (-7.0f to 31.8f),
  "AZ" to (47.6f to 40.1f),
  "GE" to (43.4f to 42.3f),
  "AM" to (45.0f to 40.0f),
  "KZ" to (66.9f to 48.0f),
  "IQ" to (43.7f to 33.2f),
  "CR" to (-84.0f to 9.7f),
  "PA" to (-80.0f to 8.5f),
)

/** The location a pin is for: "Fastest here" stands for where it goes. */
fun pinCode(c: Country?): String? = if (c == null) null else if (c.code == FASTEST) c.to else c.code

/** The map, sized by its modifier (its height sets the scale; the world repeats sideways), slid to `pin`. */
@Composable
fun WorldMap(s: State, pin: String?, modifier: Modifier = Modifier) {
  val clock = LocalClock.current
  val ph = s.phase
  val busy = ph == Phase.BUSY
  val on = (ph == Phase.ON || ph == Phase.GLOBAL) && s.lost == null
  val spin = rememberSpinClock(busy)
  val at = pin?.let { MAP_SPOTS[it.uppercase()] }
  // the middle of what's shown: the pin's longitude (Europe's at first)
  val lon by keptFloatAsState(at?.first ?: 20f, tween(900, easing = Out))
  val spots = remember(s.countries) { s.countries.mapNotNull { c -> MAP_SPOTS[c.code.uppercase()] } }
  val pinColor = when {
    busy -> Kurdistan.gold
    on -> Kurdistan.greenLight
    s.lost != null -> Kurdistan.gold
    else -> Kurdistan.red
  }
  Spacer(
    modifier.clip(RoundedCornerShape(20.dp)).drawWithCache {
      val cell = size.height / ROWS
      val mapW = cell * COLS
      // the land's dots, once for this size
      val land = ArrayList<Offset>(1800)
      for (y in 0 until ROWS) {
        val row = LAND[y]
        for (x in 0 until COLS) if (row[x] == '#') land += Offset((x + 0.5f) * cell, (y + 0.5f) * cell)
      }
      val dot = cell * 0.5f
      val sky = Brush.verticalGradient(listOf(Color.White.copy(alpha = 0.035f), Color.Transparent))
      onDrawBehind {
        drawRect(sky)
        val x0 = size.width / 2f - (lon + 180f) / 360f * mapW
        fun xOf(lo: Float) = x0 + (lo + 180f) / 360f * mapW
        fun yOf(la: Float) = (LAT_TOP - la) / (LAT_TOP - LAT_BOTTOM) * size.height
        for (k in -1..1) {
          val dx = k * mapW
          if (x0 + dx > size.width || x0 + dx + mapW < 0f) continue
          translate(left = x0 + dx, top = 0f) {
            drawPoints(land, PointMode.Points, Color.White.copy(alpha = 0.16f), strokeWidth = dot, cap = StrokeCap.Round)
          }
          for (sp in spots) {
            val c = Offset(xOf(sp.first) + dx, yOf(sp.second))
            drawCircle(Color.White.copy(alpha = 0.55f), cell * 0.42f, c)
            drawCircle(Color.Black.copy(alpha = 0.35f), cell * 0.42f, c, style = Stroke(1.dp.toPx()))
          }
        }
        if (at != null) {
          // the pin's copy nearest the middle
          var px = xOf(at.first)
          while (px < 0f) px += mapW
          while (px > size.width) px -= mapW
          val c = Offset(px, yOf(at.second))
          val t = clock.value
          val r = cell * 0.9f
          if (on) {
            // the sun's 21 rays, turning slowly, and a glow breathing out from the pin
            sunRays(c, r * 1.9f, r * 3.6f, Kurdistan.gold.copy(alpha = 0.55f), t * 6f)
            val f = cycle(t, 2.6f)
            drawCircle(Kurdistan.greenLight.copy(alpha = 0.45f * (1f - f)), r * (1.4f + 2.4f * f), c, style = Stroke(1.5.dp.toPx()))
            drawCircle(Brush.radialGradient(listOf(Kurdistan.greenLight.copy(alpha = 0.55f), Color.Transparent), c, r * 3.2f), r * 3.2f, c)
          } else if (busy) {
            drawCircle(Brush.radialGradient(listOf(Kurdistan.gold.copy(alpha = 0.4f), Color.Transparent), c, r * 3f), r * 3f, c)
            val a = 360f * cycle(spin.value, 1.1f)
            val rr = r * 2f
            drawArc(Kurdistan.gold, a, 100f, false, Offset(c.x - rr, c.y - rr), Size(2 * rr, 2 * rr), style = Stroke(2.dp.toPx(), cap = StrokeCap.Round))
          } else {
            drawCircle(Brush.radialGradient(listOf(pinColor.copy(alpha = 0.35f), Color.Transparent), c, r * 2.6f), r * 2.6f, c)
          }
          drawCircle(Color.White, r * 1.05f, c)
          drawCircle(pinColor, r * 0.72f, c)
        }
      }
    },
  )
}

/** The Kurdish sun's rays (21, as the flag's) round `c`, from `inner` to `outer`, turned `deg` degrees. */
fun DrawScope.sunRays(c: Offset, inner: Float, outer: Float, color: Color, deg: Float = 0f) {
  val n = 21
  val half = (PI / n * 0.5).toFloat()
  val path = Path()
  for (i in 0 until n) {
    val a = (deg / 180f * PI.toFloat()) + i * 2f * PI.toFloat() / n
    path.moveTo(c.x + inner * cos(a - half), c.y + inner * sin(a - half))
    path.lineTo(c.x + outer * cos(a), c.y + outer * sin(a))
    path.lineTo(c.x + inner * cos(a + half), c.y + inner * sin(a + half))
    path.close()
  }
  drawPath(path, color)
}
