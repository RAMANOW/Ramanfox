package io.github.diercohen.foxhole.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import io.github.diercohen.foxhole.R
import kotlinx.coroutines.delay

// The blocks of a screen whose words are one of the window's templates (the sign-in's: app.js renderOnboard), its
// HTML read (parseHtml) and drawn as style.css draws it: a title, lines, buttons, steps, a waiting line. What isn't
// words (the fox, a QR code, the accounts) goes in as an element of its own, <x-…>, drawn by the screen.

/** An icon in a template, where the window's icon() puts an SVG: <ico n="user"></ico>. */
fun icon(name: String) = """<ico n="$name"></ico>"""

/** The icons a template can name (index.html's symbols, as drawables). */
fun iconRes(name: String?): Int? = when (name) {
  "user" -> R.drawable.ic_user
  "monitor" -> R.drawable.ic_monitor
  "phone" -> R.drawable.ic_phone
  "logout" -> R.drawable.ic_logout
  "relay" -> R.drawable.ic_relay
  "refresh" -> R.drawable.ic_refresh
  "spark" -> R.drawable.ic_spark
  "wifi" -> R.drawable.ic_wifi
  "external" -> R.drawable.ic_external
  "copy" -> R.drawable.ic_copy
  "check" -> R.drawable.ic_check
  "lock" -> R.drawable.ic_lock
  "tv" -> R.drawable.ic_tv
  "globe" -> R.drawable.ic_globe
  "shield" -> R.drawable.ic_shield
  "plus" -> R.drawable.ic_plus
  else -> null
}

/** How the blocks look where they are: a full-screen overlay's (style.css .overlay), or a dialog's (.modal). */
enum class BlockLook { OVERLAY, DIALOG }

/**
 * A template's blocks, top to bottom, each rising in as the overlay's do (`rise`: what starts it again; null: none).
 * `own` has the screen draw an element itself (its own, <x-…>, or one it draws its way): what draws it, or null;
 * `onTap` hears a button's or link's tap.
 */
@Composable
fun ColumnScope.Blocks(
  nodes: List<Node>,
  look: BlockLook,
  rise: Any?,
  onTap: (Tap) -> Unit,
  own: (El) -> (@Composable () -> Unit)? = { null },
) {
  var i = 0
  for (n in nodes) {
    val m = if (rise != null) Modifier.rise(i++, rise) else Modifier
    if (n is Txt) {
      Rich(n.raw, m, style = blockText(look, null), onTap = onTap)
      continue
    }
    val e = n as El
    val drawn = own(e)
    when {
      drawn != null -> Box(m, contentAlignment = Alignment.Center) { drawn() }
      e.tag.startsWith("x-") -> {}
      e.tag == "h2" -> Title(e.inner, look, m)
      e.tag == "p" -> Rich(
        e.inner, m.then(pMargin(look, e)).then(if (look == BlockLook.OVERLAY) Modifier.widthIn(max = 480.dp) else Modifier),
        style = blockText(look, e).copy(textAlign = TextAlign.Center),
        onTap = onTap,
      )
      e.tag == "div" && e.has("err-box") -> ErrBox(plain(e.inner), m)
      e.tag == "div" && e.has("waiting") -> Waiting(e.kids.filterNot { it is El && it.has("spin") }.joinToString("") { it.html() }, m)
      e.tag == "div" && e.has("buttons") -> Buttons(e, m, onTap)
      e.tag == "ol" && e.has("steps") -> Steps(e.elements.filter { it.tag == "li" }.map { li -> li.elements.firstOrNull { it.tag == "span" }?.inner ?: li.inner }, m, onTap = onTap)
      else -> Rich(e.html(), m, style = blockText(look, null), onTap = onTap)
    }
  }
}

/**
 * A line's text: style.css's .overlay p, or .modal p. They outrank .fine and .relay-note (one class), so a line of
 * those looks as the others there; .overlay p.warn is amber.
 */
@Composable
fun blockText(look: BlockLook, e: El?): TextStyle {
  val p = LocalPalette.current
  return when (look) {
    BlockLook.OVERLAY -> baseText().css(14f, color = if (e?.has("warn") == true) p.amber else p.ink2, lineHeight = 1.6f)
    BlockLook.DIALOG -> baseText().css(13.5f, color = p.ink2, lineHeight = 1.55f)
  }
}

/** A line's margin above it: a .fine one's in a dialog (.fine's 16px; .overlay .fine has none). */
fun pMargin(look: BlockLook, e: El): Modifier = if (look == BlockLook.DIALOG && e.has("fine")) Modifier.padding(top = 16.dp) else Modifier

/**
 * A title: the overlay's, big, white into the fox's peach (.overlay h2); a dialog's (.modal h2). Both are as high as
 * the body's lines (1.45), and in Persian, not drawn tighter (letter-spacing: normal).
 */
@Composable
fun Title(html: String, look: BlockLook, modifier: Modifier = Modifier) {
  val screen = LocalScreen.current
  val text = plain(html)
  if (look == BlockLook.DIALOG) {
    CssText(text, modifier, style = baseText().css(20f, 760).copy(textAlign = TextAlign.Center))
    return
  }
  val brush = linear(92f, Stop(Color.White, 0.2f), Stop(Color(0xFFFFE08A), 0.6f), Stop(Color(0xFFFF6B6E)))
  CssText(
    text, modifier,
    style = baseText().css(if (screen.phone) 23f else 26f, 780, spacing = if (LocalType.current.rtl) 0f else -0.025f).copy(brush = brush, textAlign = TextAlign.Center),
  )
}

/** An error, in a rose box (.err-box): its lines as they are. */
@Composable
fun ErrBox(text: String, modifier: Modifier = Modifier) {
  val shape = RoundedCornerShape(14.dp)
  CssText(
    text,
    modifier.fillMaxWidth().background(Color(0x14FF5A5E), shape).insetShadow(shape, 0.dp, 0.dp, 1.dp, Color(0x40FF5A5E))
      .padding(horizontal = 14.dp, vertical = 12.dp),
    style = baseText().css(12.5f, color = Color(0xFFFFB3C0), lineHeight = 1.5f),
  )
}

/** Waiting for something: a spinner and what for (.waiting). */
@Composable
fun Waiting(html: String, modifier: Modifier = Modifier, color: Color = LocalPalette.current.fox) {
  val p = LocalPalette.current
  Row(modifier.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
    Spinner(color = color)
    Rich(html, style = baseText().css(13f, color = p.ink3))
  }
}

/** The window's spinner (.spin): a ring, its top in `color`, turning (with Reduce Motion too: rememberSpinClock). */
@Composable
fun Spinner(size: Dp = 16.dp, color: Color = LocalPalette.current.fox, track: Color = Color.White.copy(alpha = 0.14f)) {
  val clock = rememberSpinClock()
  Canvas(Modifier.size(size).graphicsLayer { rotationZ = 360f * cycle(clock.value, 0.8f) }) {
    val w = 2.dp.toPx()
    val r = (this.size.minDimension - w) / 2
    val tl = Offset(center.x - r, center.y - r)
    drawCircle(track, r, style = Stroke(w))
    // a border's top: a quarter, centered on the top, its ends cut as a border's corners are
    drawArc(color, -135f, 90f, false, tl, Size(2 * r, 2 * r), style = Stroke(w, cap = StrokeCap.Butt))
  }
}

/** The buttons of a template (.buttons): wrapped, centered; a button's icon is its <ico>, its words the rest. */
@Composable
private fun Buttons(e: El, modifier: Modifier, onTap: (Tap) -> Unit) {
  FlowRow(
    modifier.padding(top = 6.dp),
    horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally),
    verticalArrangement = Arrangement.spacedBy(10.dp),
  ) {
    for (b in e.elements) {
      if (b.tag != "button") continue
      val ico = b.elements.firstOrNull { it.tag == "ico" }
      val words = plain(b.kids.filterNot { it === ico }.joinToString("") { it.html() }).trim()
      Btn(words, icon = iconRes(ico?.get("n")), primary = b.has("primary")) { onTap(Tap("button", b.attrs)) }
    }
  }
}

/**
 * Numbered steps (.steps): a badge in the fox's colors with each one's number (`relay`: the relay's violet and pink),
 * and its words; `margin` above and below.
 */
@Composable
fun Steps(items: List<String>, modifier: Modifier = Modifier, margin: Dp = 4.dp, relay: Boolean = false, onTap: (Tap) -> Unit = {}) {
  val p = LocalPalette.current
  Column(modifier.fillMaxWidth().padding(vertical = margin), verticalArrangement = Arrangement.spacedBy(10.dp)) {
    items.forEachIndexed { i, html ->
      Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        val shape = RoundedCornerShape(9.dp)
        Box(
          Modifier.size(26.dp).boxShadow(shape, 6.dp, 16.dp, (-6).dp, if (relay) RelayColors.a else p.fox2)
            .background(if (relay) linear(135f, RelayColors.a, RelayColors.b) else linear(135f, p.fox, p.fox2), shape),
          contentAlignment = Alignment.Center,
        ) { CssText("${i + 1}", style = baseText().css(12f, 800, if (relay) Color(0xFF1D1200) else Color.White, lineHeight = 1f)) }
        Rich(html, Modifier.weight(1f), style = baseText().css(13.5f, color = p.ink2, lineHeight = 1.55f), bold = p.ink, onTap = onTap)
      }
    }
  }
}

/**
 * A dialog's way out under its buttons (Cancel, Close): the grey pill, bigger (.link.fine). Its words are the box's
 * size (.link's font: inherit outranks .fine's), and it has no margin (.link's outranks .fine's too).
 */
@Composable
fun LinkPill(text: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
  val p = LocalPalette.current
  val shape = RoundedCornerShape(999.dp)
  CssText(
    text,
    modifier.tap(999.dp, pressed = 0.97f, onClick = onClick)
      .background(Color.White.copy(alpha = 0.06f), shape).insetShadow(shape, 0.dp, 0.dp, 1.dp, p.line)
      .padding(horizontal = 14.dp, vertical = 6.dp),
    style = baseText().css(14f, 650, p.ink2),
  )
}

/** The fox, floating (.fox-hero; no glow on Android, as the window there: style.css's filters are off). */
@Composable
fun FoxHero(size: Dp = 104.dp, modifier: Modifier = Modifier) {
  val clock = LocalClock.current
  Image(
    painterResource(R.drawable.fox), null,
    modifier.size(size).graphicsLayer {
      val f = cycle(clock.value, 2.25f, alternate = true) { EaseInOut.transform(it) }
      translationY = -9.dp.toPx() * f
      rotationZ = -2f * f
    },
  )
}

/** The blocks rise in, one after another (.overlay.on .box > *): 70 ms apart, the sixth and on together. */
@Composable
fun Modifier.rise(index: Int, key: Any): Modifier {
  val a = remember(key) { Animatable(0f) }
  LaunchedEffect(key) {
    delay(70L * minOf(index, 5))
    a.animateTo(1f, tween(900, easing = Out))
  }
  return graphicsLayer {
    val v = a.value
    alpha = v
    translationY = (1f - v) * 18.dp.toPx()
    val k = 0.985f + 0.015f * v
    scaleX = k
    scaleY = k
  }
}
