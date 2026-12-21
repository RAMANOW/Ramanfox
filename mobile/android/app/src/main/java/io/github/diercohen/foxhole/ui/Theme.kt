package io.github.diercohen.foxhole.ui

import androidx.compose.ui.graphics.addOutline
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.composed
import kotlin.math.ceil
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.BasicText
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.layout.layout
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.LinearGradientShader
import androidx.compose.ui.graphics.RadialGradientShader
import androidx.compose.ui.graphics.Shader
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.draw.innerShadow
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextMotion
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import io.github.diercohen.foxhole.R
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.sin

// The window's look on Android (gui/renderer/style.css, its .android rules: solid panels, no blur): its colors, its
// type, and CSS's gradients and box shadows as Compose draws them.

/**
 * style.css's :root colors; the account without Firefox's VPN turned on has them all in dark red (body[data-unentitled]).
 * The phase's two colors glide from one phase's to the next: they're read where they're drawn, so only what draws them
 * is drawn again as they do, not the screens.
 */
@Stable
class Palette(
  val unentitled: Boolean = false,
  a1: androidx.compose.runtime.State<Color> = mutableStateOf(Color(0xFFED2024)),
  a2: androidx.compose.runtime.State<Color> = mutableStateOf(Color(0xFF6E7378)),
  onInk: androidx.compose.runtime.State<Color> = mutableStateOf(Color.White),
  val theme: String = "classic",
) {
  private val g1 = a1
  private val g2 = a2
  private val on = onInk
  val bg = when {
    unentitled -> Color(0xFF0C0507)
    theme == "amoled" -> Color(0xFF000000)
    theme == "ocean" -> Color(0xFF040C14)
    theme == "purple" -> Color(0xFF090612)
    else -> Color(0xFF08090A)
  }
  val ink = Color(0xFFF5F6F4)
  val fox = when {
    unentitled -> Color(0xFFC0182F)
    theme == "ocean" -> Color(0xFF0EA5E9)
    theme == "purple" -> Color(0xFF8B5CF6)
    else -> Color(0xFFED2024)
  }
  val fox2 = when {
    unentitled -> Color(0xFF8E1024)
    theme == "ocean" -> Color(0xFF0284C7)
    theme == "purple" -> Color(0xFF6D28D9)
    else -> Color(0xFFB3121A)
  }
  val mint = when {
    unentitled -> Color(0xFFE0384F)
    theme == "ocean" -> Color(0xFF10B981)
    theme == "purple" -> Color(0xFFA855F7)
    else -> Color(0xFF34B356)
  }
  val sky = when {
    unentitled -> Color(0xFFA3142A)
    theme == "ocean" -> Color(0xFF38BDF8)
    theme == "purple" -> Color(0xFFC084FC)
    else -> Color(0xFF3FB866)
  }
  val violet = when {
    unentitled -> Color(0xFF8E1024)
    theme == "ocean" -> Color(0xFF0EA5E9)
    theme == "purple" -> Color(0xFF8B5CF6)
    else -> Color(0xFFED2024)
  }
  val amber = if (unentitled) Color(0xFFD9364A) else Color(0xFFFEBD11)
  val rose = if (unentitled) Color(0xFFE0384F) else Color(0xFFFF5A5E)

  /** The phase's two colors (body[data-phase]), gliding from one phase's to the next. */
  val a1: Color get() = g1.value
  val a2: Color get() = g2.value

  /** Text on the lit mode switch. */
  val onInk: Color get() = on.value

  val ink2 get() = ink.copy(alpha = 0.7f)
  val ink3 get() = ink.copy(alpha = 0.46f)
  val ink4 get() = ink.copy(alpha = 0.22f)
  val line get() = Color.White.copy(alpha = 0.075f)
  val line2 get() = Color.White.copy(alpha = 0.14f)
}

val LocalPalette = staticCompositionLocalOf { Palette() }

/** The type: the language's fonts, sizes in the window's px (its WebView ignored the system's font size: textZoom 100). */
@Immutable data class Type(val family: FontFamily, val rtl: Boolean)

val LocalType = staticCompositionLocalOf { Type(FontFamily.Default, false) }

/** The relay's purples, the window's .relay-zone and its buttons. */
object RelayColors {
  val a = Color(0xFFFEBD11)
  val b = Color(0xFFF2A30F)
  val light = Color(0xFFFFE08A)
  val ink = Color(0xFFFFD866)
  val text = Color(0xFFFFE7A3)
}

val MintText = Color(0xFF7EE09A)

/** CSS's cubic-bezier(0.16, 1, 0.3, 1), the window's --out, and its --spring. */
val Out = CubicBezierEasing(0.16f, 1f, 0.3f, 1f)
val Spring = CubicBezierEasing(0.2f, 0.9f, 0.25f, 1.2f)

/** color-mix(in oklab, a p, b): with transparent, a at that alpha. */
fun mix(a: Color, p: Float, b: Color = Color.Transparent): Color =
  if (b.alpha == 0f) a.copy(alpha = a.alpha * p) else lerp(b, a, p)

private val variable = intArrayOf(400, 450, 500, 550, 600, 650, 700, 750, 800, 850, 900)

/** Persian in Vazirmatn (its letters only, as the window's: the rest in the system's font), Russian in Golos Text. */
private val vazirmatn = FontFamily(variable.map { w -> Font(R.font.vazirmatn, FontWeight(w), variationSettings = FontVariation.Settings(FontVariation.weight(w))) })
private val golos = FontFamily(variable.map { w -> Font(R.font.golos_text, FontWeight(w), variationSettings = FontVariation.Settings(FontVariation.weight(w))) })

/** A language's own font (the language switch's names are each in theirs). */
fun familyFor(lang: String) = when (lang) {
  "fa", "ckb" -> vazirmatn // Raman Fox: Kurdish Sorani in Vazirmatn too
  "ru" -> golos
  else -> FontFamily.Default
}

val Mono = FontFamily.Monospace

/** The phase's colors (style.css body[data-phase], data-relay, data-lost, data-unentitled), each gliding over 1.4 s. */
@Composable
fun phasePalette(s: State?): Palette {
  val ph = s?.phase ?: Phase.OFF
  val lost = s?.lost != null && ph != Phase.BUSY
  val unentitled = s?.entitled == false
  val relay = s?.relayOn == true
  val theme = s?.settings?.theme ?: "classic"
  // Raman Fox 2.4.0: selectable themes (classic, amoled, ocean, purple) with phase transitions. Not connected: its red with a neutral grey; connecting (and offline, waiting
  // to reconnect): the sun's gold; connected (whole system, Android's way, or the proxy): its green; the relay: gold
  // into green. The account without Firefox's VPN keeps its dark red.
  val (a1, a2, on) = when {
    unentitled -> Triple(Color(0xFFC0182F), Color(0xFF7A0F1F), Color.White)
    lost -> Triple(Color(0xFFFEBD11), Color(0xFFF2A30F), Color(0xFF1D1200))
    ph == Phase.BUSY -> Triple(Color(0xFFFEBD11), Color(0xFFE39A0C), Color(0xFF1D1200))
    ph == Phase.ON && relay -> Triple(Color(0xFFFEBD11), Color(0xFF34B356), Color(0xFF1D1200))
    ph == Phase.GLOBAL && relay -> Triple(Color(0xFFFEBD11), Color(0xFF278E43), Color(0xFF1D1200))
    ph == Phase.ON && theme == "ocean" -> Triple(Color(0xFF10B981), Color(0xFF0EA5E9), Color(0xFF03150F))
    ph == Phase.GLOBAL && theme == "ocean" -> Triple(Color(0xFF38BDF8), Color(0xFF10B981), Color(0xFF03150F))
    ph == Phase.ON && theme == "purple" -> Triple(Color(0xFFA855F7), Color(0xFF6366F1), Color.White)
    ph == Phase.GLOBAL && theme == "purple" -> Triple(Color(0xFFC084FC), Color(0xFF7C3AED), Color.White)
    ph == Phase.ON -> Triple(Color(0xFF34B356), Color(0xFF278E43), Color(0xFF03150F))
    ph == Phase.GLOBAL -> Triple(Color(0xFF3FB866), Color(0xFF278E43), Color(0xFF03150F))
    theme == "ocean" -> Triple(Color(0xFF0EA5E9), Color(0xFF334155), Color.White)
    theme == "purple" -> Triple(Color(0xFF8B5CF6), Color(0xFF4C1D95), Color.White)
    else -> Triple(Color(0xFFED2024), Color(0xFF6E7378), Color.White)
  }
  // with Reduce Motion a little quicker, eased out (style.css's still body)
  val glide = tween<Color>(1400, easing = Out)
  val g1 = keptColorAsState(a1, glide, stillTween(500))
  val g2 = keptColorAsState(a2, glide, stillTween(500))
  val ink = rememberUpdatedState(on)
  return remember(unentitled, theme) { Palette(unentitled, g1, g2, ink, theme) }
}

/** The window's text as it's set: 14px, 1.45 high, the line's room shared above and below as CSS does. */
fun TextStyle.css(size: Float, weight: Int = 400, color: Color = Color.Unspecified, lineHeight: Float = 1.45f, spacing: Float = 0f): TextStyle =
  merge(
    TextStyle(
      fontSize = size.sp, fontWeight = FontWeight(weight), color = color, lineHeight = lineHeight.em,
      letterSpacing = spacing.em,
      lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None),
      platformStyle = PlatformTextStyle(includeFontPadding = false),
    ),
  )

/**
 * Text as CSS lays it out: each line its style's line height, and the box no taller. Compose pads a line shorter than
 * its font to the font's height, so no glyph is cut (most of Persian's: Vazirmatn's is 1.56 em, the window's lines
 * mostly 1.45; a big code's, at 1); CSS lets the glyphs stand out of the line instead.
 */
@Composable
fun CssText(
  text: AnnotatedString,
  modifier: Modifier = Modifier,
  style: TextStyle = TextStyle.Default,
  onTextLayout: ((TextLayoutResult) -> Unit)? = null,
  overflow: TextOverflow = TextOverflow.Clip,
  softWrap: Boolean = true,
  maxLines: Int = Int.MAX_VALUE,
  minLines: Int = 1,
  inlineContent: Map<String, InlineTextContent> = mapOf(),
) {
  val lines = remember { IntArray(1) }
  BasicText(
    text, modifier.cssLines(style, lines), style, { lines[0] = it.lineCount; onTextLayout?.invoke(it) },
    overflow, softWrap, maxLines, minLines, inlineContent,
  )
}

@Composable
fun CssText(
  text: String,
  modifier: Modifier = Modifier,
  style: TextStyle = TextStyle.Default,
  onTextLayout: ((TextLayoutResult) -> Unit)? = null,
  overflow: TextOverflow = TextOverflow.Clip,
  softWrap: Boolean = true,
  maxLines: Int = Int.MAX_VALUE,
  minLines: Int = 1,
) = CssText(remember(text) { AnnotatedString(text) }, modifier, style, onTextLayout, overflow, softWrap, maxLines, minLines)

/**
 * A text's box as CSS has it (CssText): `lines` lines, as its layout last had (its onTextLayout), each the style's
 * line height; the padding Compose added above and below cut off, the glyphs where CSS draws them.
 */
fun Modifier.cssLines(style: TextStyle, lines: IntArray): Modifier = layout { m, c ->
  val p = m.measure(c.copy(minHeight = 0, maxHeight = Constraints.Infinity))
  val lh = style.lineHeight
  val fs = style.fontSize
  val line = when {
    lh.isSp -> lh.toPx()
    lh.isEm && fs.isSp -> fs.toPx() * lh.value
    else -> 0f
  }
  // each line ceil(line) high, as Compose's line height sets it; what's over that is its padding, the top's the bigger half
  val css = lines[0] * ceil(line).toInt()
  val extra = p.height - css
  if (lines[0] == 0 || line <= 0f || extra <= 0) layout(p.width, p.height.coerceIn(c.minHeight, c.maxHeight)) { p.place(0, 0) }
  else {
    val h = css.coerceIn(c.minHeight, c.maxHeight)
    layout(p.width, h) { p.place(0, (h - css) / 2 - (extra + 1) / 2) }
  }
}

/**
 * The base text: the language's font, the window's ink. Its glyphs aren't hinted (TextMotion.Animated), as Chrome's
 * aren't: hinted, they're narrower at small sizes (about 1% at 12px), and lines would break elsewhere than the window's.
 */
@Composable
fun baseText(): TextStyle =
  TextStyle(fontFamily = LocalType.current.family, color = LocalPalette.current.ink, textMotion = TextMotion.Animated).css(14f)

/** The language, its font and its way (right to left in Persian), and the window's text sizes, for what's inside. */
@Composable
fun Themed(words: Words, palette: Palette, content: @Composable () -> Unit) {
  val d = LocalDensity.current
  CompositionLocalProvider(
    LocalPalette provides palette,
    LocalType provides Type(familyFor(words.lang), words.rtl),
    LocalWords provides words,
    LocalLayoutDirection provides if (words.rtl) LayoutDirection.Rtl else LayoutDirection.Ltr,
    LocalDensity provides Density(d.density, 1f),
    content = content,
  )
}

val LocalWords = staticCompositionLocalOf { Words.EN }

// ── CSS's gradients ─────────────────────────────────────────────────────────────────────────────────────────

/** A color stop: where (0 to 1; null: spread between its neighbors, as CSS does), and its color. */
data class Stop(val color: Color, val at: Float? = null)

private fun placed(stops: List<Stop>): Pair<List<Color>, List<Float>> {
  val at = stops.map { it.at }.toMutableList()
  if (at.first() == null) at[0] = 0f
  if (at.last() == null) at[at.lastIndex] = 1f
  var i = 0
  while (i < at.size) {
    if (at[i] != null) {
      i++
      continue
    }
    val from = i - 1
    var to = i
    while (at[to] == null) to++
    for (k in i until to) at[k] = at[from]!! + (at[to]!! - at[from]!!) * (k - from) / (to - from)
    i = to
  }
  // CSS: a stop before the one ahead of it is moved up to it
  for (k in 1 until at.size) if (at[k]!! < at[k - 1]!!) at[k] = at[k - 1]
  return stops.map { it.color } to at.map { it!! }
}

/** linear-gradient(<angle>deg, …): 0 up, 90 to the right (the inline end's way: `rtl` mirrors it, as --end does). */
fun linear(angle: Float, vararg stops: Stop): Brush = object : ShaderBrush() {
  override fun createShader(size: Size): Shader {
    val a = angle * PI.toFloat() / 180f
    val dx = sin(a)
    val dy = -cos(a)
    val half = (abs(size.width * dx) + abs(size.height * dy)) / 2f // the gradient line's half length, as CSS has it
    val c = Offset(size.width / 2f, size.height / 2f)
    val (colors, at) = placed(stops.toList())
    return LinearGradientShader(c - Offset(dx * half, dy * half), c + Offset(dx * half, dy * half), colors, at)
  }

  override fun equals(other: Any?) = other is ShaderBrush && other.toString() == toString()
  override fun hashCode() = toString().hashCode()
  override fun toString() = "linear($angle, ${stops.toList()})"
}

fun linear(angle: Float, a: Color, b: Color) = linear(angle, Stop(a), Stop(b))

/**
 * radial-gradient(circle at x y, …) or an ellipse's (`rx`, `ry`: its radii, as fractions of the box; by default the
 * circle reaching the farthest corner, as CSS's). The center as fractions of the box.
 */
fun radial(cx: Float, cy: Float, vararg stops: Stop, rx: Float? = null, ry: Float? = null, radiusPx: Float? = null): Brush = object : ShaderBrush() {
  override fun createShader(size: Size): Shader {
    val c = Offset(size.width * cx, size.height * cy)
    val far = max(
      max(hypot(c.x, c.y), hypot(size.width - c.x, c.y)),
      max(hypot(c.x, size.height - c.y), hypot(size.width - c.x, size.height - c.y)),
    )
    val (colors, at) = placed(stops.toList())
    if (rx != null && ry != null) {
      // an ellipse: a circle of its width, squeezed to its height
      val r = rx * size.width
      val m = android.graphics.Matrix().apply { setScale(1f, ry * size.height / r, c.x, c.y) }
      return android.graphics.RadialGradient(c.x, c.y, r, colors.map { it.toArgb() }.toIntArray(), at.toFloatArray(), android.graphics.Shader.TileMode.CLAMP).apply { setLocalMatrix(m) }
    }
    return RadialGradientShader(c, radiusPx ?: far, colors, at)
  }

  override fun equals(other: Any?) = other is ShaderBrush && other.toString() == toString()
  override fun hashCode() = toString().hashCode()
  override fun toString() = "radial($cx, $cy, ${stops.toList()}, $rx, $ry, $radiusPx)"
}


// ── CSS's box shadows ───────────────────────────────────────────────────────────────────────────────────────

/**
 * box-shadow: x y blur spread color. Only outside the shape, as CSS draws it: Compose's dropShadow draws under the shape
 * too, and through a see-through background it would show (a lit row, a focused field), where the window's doesn't.
 */
fun Modifier.boxShadow(shape: Shape, y: Dp, blur: Dp, spread: Dp, color: Color, x: Dp = 0.dp): Modifier = composed {
  val graphics = androidx.compose.ui.platform.LocalGraphicsContext.current
  val painter = remember(shape, y, blur, spread, color, x) {
    graphics.shadowContext.createDropShadowPainter(shape, Shadow(radius = blur, color = color, spread = spread, offset = DpOffset(x, y)))
  }
  drawWithCache {
    val inside = androidx.compose.ui.graphics.Path().apply { addOutline(shape.createOutline(size, layoutDirection, this@drawWithCache)) }
    onDrawBehind {
      clipPath(inside, androidx.compose.ui.graphics.ClipOp.Difference) { with(painter) { draw(size) } }
    }
  }
}

/** box-shadow: inset x y blur spread color. */
fun Modifier.insetShadow(shape: Shape, y: Dp, blur: Dp, spread: Dp, color: Color, x: Dp = 0.dp): Modifier =
  innerShadow(shape, Shadow(radius = blur, color = color, spread = spread, offset = DpOffset(x, y)))
