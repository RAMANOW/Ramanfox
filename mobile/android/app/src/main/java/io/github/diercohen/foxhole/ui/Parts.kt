package io.github.diercohen.foxhole.ui

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.unit.Constraints
import kotlin.math.roundToInt
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import io.github.diercohen.foxhole.R

// The window's small parts, as style.css draws them on Android: its icons and flags, buttons, chips, the segmented
// switch, cards and their badges, and what the remote's focus looks like on a TV.

/** The text's color where it's drawn: an icon in it takes it, as CSS's currentColor. */
val LocalInk = staticCompositionLocalOf { Color.White }

/** A TV, driven by a remote: its focus is shown (style.css body.tv :focus). */
val LocalTv = staticCompositionLocalOf { false }

/** Composed only to be measured (the title bar's fit), never shown: nothing in it can be pressed or take the remote's focus. */
val LocalMeasuring = staticCompositionLocalOf { false }

/**
 * The controls in words that scroll under a TV's remote (Alerts.kt remoteScrolls): a post's links, its pictures that
 * link, its video. Each says where it is and whether the remote's on it, and the words' box takes the remote from one
 * to the next as it scrolls: Compose's own search never goes from a box the remote is on to what's in it.
 */
class Stops {
  class Stop(val focus: FocusRequester) {
    var at: LayoutCoordinates? = null
    var focused = false
  }

  val all = ArrayList<Stop>()
}

/** The words' controls a `tap` in them joins (null: it's in none, as everywhere but in a post's words). */
val LocalStops = staticCompositionLocalOf<Stops?> { null }

/**
 * One of index.html's icons (res/drawable/ic_*), its stroke in `tint`. The news' megaphone speaks the way the words
 * run (style.css's [dir="rtl"] rule for #i-news; the chevron's is Chevron's).
 */
@Composable
fun Ico(res: Int, modifier: Modifier = Modifier, size: Dp = 18.dp, tint: Color = LocalInk.current) {
  val turned = res == R.drawable.ic_news && LocalLayoutDirection.current == LayoutDirection.Rtl
  Image(painterResource(res), null, (if (turned) modifier.graphicsLayer { scaleX = -1f } else modifier).size(size), colorFilter = ColorFilter.tint(tint))
}

/** The window's focus on a TV: a pale orange outline 3 px out, in a soft orange band (body.tv :focus). */
fun DrawScope.focusRing(radius: Dp) {
  val o = 3.dp.toPx()
  val w = 3.dp.toPx()
  val band = 7.dp.toPx()
  val r = radius.toPx().coerceAtMost(minOf(size.width, size.height) / 2)
  // the band: box-shadow 0 0 0 7px, round the box
  drawRoundRect(Color(0x59ED2024), Offset(-band / 2, -band / 2), Size(size.width + band, size.height + band), CornerRadius(r + band / 2), style = Stroke(band))
  drawRoundRect(Color(0xFFFFE08A), Offset(-o - w / 2, -o - w / 2), Size(size.width + 2 * o + w, size.height + 2 * o + w), CornerRadius(r + o + w / 2), style = Stroke(w))
}

/**
 * A control: tapped (or OK on a remote), it calls `onClick`. Pressed, it shrinks to `pressed` (the window's :active) and
 * lightens; focused on a TV, it has the window's outline. `radius` is its corners' (999.dp: round ends).
 */
fun Modifier.tap(
  radius: Dp,
  enabled: Boolean = true,
  pressed: Float = 1f,
  label: String? = null,
  role: Role = Role.Button,
  onClick: () -> Unit,
) = composed {
  if (LocalMeasuring.current) return@composed Modifier
  val source = remember { MutableInteractionSource() }
  val me = remember { FocusRequester() }
  val down by source.collectIsPressedAsState()
  val focused by source.collectIsFocusedAsState()
  val tv = LocalTv.current
  // in words the remote scrolls (LocalStops): one of their controls
  val stops = if (tv) LocalStops.current else null
  val stop = remember(stops) { stops?.let { Stops.Stop(me) } }
  if (stops != null && stop != null) {
    DisposableEffect(stops) {
      stops.all += stop
      onDispose { stops.all -= stop }
    }
  }
  val scale by animateFloatAsState(if (down) pressed else 1f, tween(if (down) 120 else 450, easing = Spring), label = "press")
  val lit by animateFloatAsState(if (down) 1f else 0f, tween(if (down) 60 else 300), label = "lit")
  var m = Modifier.graphicsLayer {
    scaleX = scale
    scaleY = scale
  }
    .drawWithContent {
      drawContent()
      if (lit > 0f) {
        val r = radius.toPx().coerceAtMost(minOf(size.width, size.height) / 2)
        drawRoundRect(Color.White.copy(alpha = 0.06f * lit), cornerRadius = CornerRadius(r))
      }
      if (focused && tv) focusRing(radius)
    }
    .focusRequester(me)
    // one turned off while the remote's on it (Try again, checking) keeps it, doing nothing: else the focus would fall
    // to the next control, which OK, pressed again, would press
    .clickable(source, null, enabled || focused, role = role) {
      if (!enabled) return@clickable
      Pressed.last = me
      onClick()
    }
  if (label != null) m = m.semantics { contentDescription = label }
  if (!enabled) m = m.semantics { disabled() }
  if (stop != null) m = Modifier.onGloballyPositioned { stop.at = it }.onFocusChanged { stop.focused = it.isFocused }.then(m)
  m
}

/**
 * A column that scrolls, the remote's focus going to what's in it, not to it: Compose's scrollable takes the focus
 * itself where there's no touch (a TV), and then the remote's arrows scroll it and OK does nothing.
 */
fun Modifier.scrolls(state: androidx.compose.foundation.ScrollState): Modifier =
  focusProperties { canFocus = false }.verticalScroll(state)

/** The control last pressed: where a TV's remote goes back to as the sheet it opened closes. */
object Pressed {
  var last: FocusRequester? = null
}

/** A location's flag, round (style.css .flag): a glass bead, ringed in the phase's color when it's the one connected. */
@Composable
fun Flag(code: String?, size: Dp = 36.dp, active: Boolean = false, modifier: Modifier = Modifier) {
  val p = LocalPalette.current
  val res = code?.let { FLAGS[it.uppercase()] }
  val ring = if (active) Modifier.boxShadow(CircleShape, 0.dp, 20.dp, (-2).dp, p.a1).boxShadow(CircleShape, 0.dp, 0.dp, 2.dp, p.a1)
  else Modifier.boxShadow(CircleShape, 0.dp, 0.dp, 1.5.dp, Color.White.copy(alpha = 0.14f))
  Box(
    modifier.size(size).boxShadow(CircleShape, 8.dp, 18.dp, (-8).dp, Color.Black.copy(alpha = 0.95f)).then(ring).clip(CircleShape)
      .background(
        when {
          code == RELAY -> linear(135f, Stop(Color(0xFFFFD866)), Stop(Color(0xFFD9930B), 0.55f), Stop(Color(0xFFF57F17)))
          code == FASTEST -> linear(135f, p.mint, p.sky) // the Fastest sort's colors (Locations.kt SortSeg)
          res == null -> linear(135f, Color(0xFF2B2F31), Color(0xFF161819))
          else -> androidx.compose.ui.graphics.SolidColor(Color(0xFF1B1E1F))
        },
      ),
    contentAlignment = Alignment.Center,
  ) {
    when {
      code == RELAY -> Ico(R.drawable.ic_relay, size = size * 0.5f, tint = Color.White)
      code == FASTEST -> Ico(R.drawable.ic_bolt, size = size * 0.53f, tint = Color(0xFF08100D))
      res == null -> CssText(code.orEmpty(), style = baseText().css(12f * size.value / 36f, 800, p.ink2, spacing = 0.04f))
      else -> {
        Image(painterResource(res), null, Modifier.fillMaxSize().graphicsLayer { scaleX = 1.04f; scaleY = 1.04f })
        // light from the top left, shade underneath, a bright rim
        Box(
          Modifier.fillMaxSize()
            .background(radial(0.32f, 0.10f, Stop(Color.White.copy(alpha = 0.62f)), Stop(Color.White.copy(alpha = 0.1f), 0.46f), Stop(Color.Transparent, 0.62f), rx = 0.9f, ry = 0.6f))
            .background(radial(0.5f, 1.18f, Stop(Color.Black.copy(alpha = 0.5f)), Stop(Color.Transparent, 0.6f), rx = 1.2f, ry = 0.7f))
            .insetShadow(CircleShape, 0.dp, 0.dp, 1.dp, Color.White.copy(alpha = 0.3f))
            .insetShadow(CircleShape, 2.dp, 3.dp, 0.dp, Color.White.copy(alpha = 0.3f))
            .insetShadow(CircleShape, (-3).dp, 6.dp, 0.dp, Color.Black.copy(alpha = 0.4f)),
        )
      }
    }
  }
}

const val RELAY = "RELAY"

/** "Fastest here" (src/servercheck.ts FASTEST_CODE): whichever location answers here quickest, picked as it connects. */
const val FASTEST = "FASTEST"

/** A small flag inside a line of text (style.css .flag-i), 1.2 of the text's height. */
@Composable
fun FlagInline(code: String, size: Dp) {
  val res = FLAGS[code.uppercase()] ?: return
  Image(
    painterResource(res), null,
    Modifier.size(size).boxShadow(CircleShape, 2.dp, 8.dp, 0.dp, Color.Black.copy(alpha = 0.55f)).boxShadow(CircleShape, 0.dp, 0.dp, 1.dp, Color.White.copy(alpha = 0.28f)).clip(CircleShape),
  )
}

/** The title bar's square button (style.css .icon-btn; a phone's a little smaller): an icon, its label read out. */
@Composable
fun IconBtn(
  res: Int,
  label: String,
  size: Dp = if (LocalScreen.current.phone) 38.dp else 40.dp,
  radius: Dp = if (LocalScreen.current.phone) 13.dp else 14.dp,
  onClick: () -> Unit,
) {
  val p = LocalPalette.current
  val shape = RoundedCornerShape(radius)
  Box(
    Modifier.size(size).tap(radius, label = label, onClick = onClick).background(Color.White.copy(alpha = 0.045f), shape).insetShadow(shape, 0.dp, 0.dp, 1.dp, p.line),
    contentAlignment = Alignment.Center,
  ) { Ico(res, tint = p.ink2) }
}

/** A chip of the title bar (style.css .chip; a phone's a little smaller): what's in it in a row. */
@Composable
fun Chip(label: String, start: Dp, end: Dp, onClick: () -> Unit, content: @Composable RowScope.() -> Unit) {
  val p = LocalPalette.current
  val phone = LocalScreen.current.phone
  val r = if (phone) 13.dp else 14.dp
  val shape = RoundedCornerShape(r)
  Row(
    Modifier.height(if (phone) 38.dp else 40.dp).tap(r, label = label, onClick = onClick).background(Color.White.copy(alpha = 0.045f), shape)
      .insetShadow(shape, 0.dp, 0.dp, 1.dp, p.line).padding(start = start, end = end),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(if (phone) 6.dp else 10.dp),
    content = content,
  )
}

/**
 * A badge (style.css .tier): free, on, the relay's, off, a card's New or Updated (Home.kt CardBadge); and a location's paid (struck through)
 * and no servers (plain words), neither on a ground.
 */
enum class TierKind { FREE, ON, RELAY, OFF, NEW, PAID, NONE }

@Composable
fun Tier(text: String, kind: TierKind, modifier: Modifier = Modifier) {
  val p = LocalPalette.current
  val (ink, bg, edge) = when (kind) {
    TierKind.FREE -> if (p.unentitled) Triple(Color(0xFFFF8A99), Color(0x1AE0384F), Color(0x47E0384F)) else Triple(MintText, Color(0x1A34B356), Color(0x3D34B356))
    TierKind.ON -> Triple(MintText, Color(0x1A34B356), Color(0x3D34B356))
    TierKind.RELAY -> Triple(RelayColors.text, Color(0x1FFEBD11), Color(0x4DFEBD11))
    TierKind.OFF -> Triple(p.ink3, Color.White.copy(alpha = 0.05f), p.line2)
    TierKind.NEW -> Triple(Color(0xFFFF8F91), Color(0xFF2A1212), Color(0x52ED2024))
    TierKind.PAID, TierKind.NONE -> Triple(p.ink3, Color.Transparent, Color.Transparent)
  }
  val shape = RoundedCornerShape(999.dp)
  val rtl = LocalType.current.rtl
  if (kind == TierKind.PAID || kind == TierKind.NONE) {
    val paid = kind == TierKind.PAID
    CssText(
      if (rtl || !paid) text else text.uppercase(),
      modifier.padding(horizontal = if (paid) 2.dp else 8.dp, vertical = 4.dp),
      style = baseText().css(if (paid) 10f else 11.5f, if (paid) 800 else 600, ink, spacing = if (rtl) 0f else if (paid) 0.1f else 0.04f)
        .copy(textDecoration = if (paid) androidx.compose.ui.text.style.TextDecoration.LineThrough else null),
    )
    return
  }
  val small = kind == TierKind.NEW
  CssText(
    if (LocalType.current.rtl) text else text.uppercase(),
    modifier.background(bg, shape).insetShadow(shape, 0.dp, 0.dp, 1.dp, edge).padding(horizontal = if (small) 7.dp else 8.dp, vertical = if (small) 3.dp else 4.dp),
    style = baseText().css(if (small) 9f else 10f, 800, ink, spacing = if (LocalType.current.rtl) 0f else 0.1f),
  )
}

/** A label above a value (style.css .k): small capitals, spaced (Persian's letters aren't spaced: they join). */
@Composable
fun Key(text: String, modifier: Modifier = Modifier, color: Color = LocalPalette.current.ink3, size: Float = 10.5f, lineHeight: Float = 1.45f, spacing: Float = 0.13f) {
  val rtl = LocalType.current.rtl
  CssText(
    if (rtl) text else text.uppercase(), modifier,
    style = baseText().css(size, 650, color, lineHeight = lineHeight, spacing = if (rtl) 0f else spacing), maxLines = 1, overflow = TextOverflow.Ellipsis,
  )
}

/**
 * The segmented switch (style.css .seg): its options side by side in columns as wide as the widest, the picked one under
 * a thumb in the phase's colors that slides to it (`dim`: a grey thumb, the window's while off; `picked` -1: none).
 * `fill`: as wide as it's let be, its columns sharing it.
 */
@Composable
fun Seg(
  options: List<Pair<Int?, String>>,
  picked: Int,
  onPick: (Int) -> Unit,
  modifier: Modifier = Modifier,
  enabled: Boolean = true,
  dim: Boolean = false,
  padX: Dp = 22.dp,
  padY: Dp = 10.dp,
  size: Float = 13.5f,
  thumb: Brush? = null,
  thumbGlow: Color? = null,
  pickedInk: Color? = null,
  fill: Boolean = false,
  glowY: Dp = 8.dp,
  glowBlur: Dp = 26.dp,
  families: List<FontFamily?>? = null, // an option's own font (null: the language's)
) {
  val p = LocalPalette.current
  val shape = RoundedCornerShape(999.dp)
  // with Reduce Motion too, short and without a bounce (keptFloatAsState)
  val at by keptFloatAsState(picked.coerceAtLeast(0).toFloat(), tween(600, easing = Spring))
  val shown by keptFloatAsState(if (picked >= 0) 1f else 0f, tween(300))
  val each = remember(options.size) { List(options.size) { FocusRequester() } }
  Layout(
    content = {
      Box(
        Modifier.graphicsLayer { alpha = shown }
          .then(
            if (dim) Modifier.background(Color.White.copy(alpha = 0.1f), shape).insetShadow(shape, 1.dp, 0.dp, 0.dp, Color.White.copy(alpha = 0.12f))
            else Modifier.dropShadow(shape) {
              radius = glowBlur.toPx()
              spread = (-6).dp.toPx()
              offset = Offset(0f, glowY.toPx())
              color = thumbGlow ?: mix(p.a1, 0.75f)
            }.background(thumb ?: linear(135f, p.a1, p.a2), shape).insetShadow(shape, 1.dp, 0.dp, 0.dp, Color.White.copy(alpha = 0.4f)),
          ),
      )
      options.forEachIndexed { i, (icon, label) ->
        val on = i == picked
        val ink = when {
          on && !dim -> pickedInk ?: p.onInk
          on || (dim && i == 0) -> p.ink
          else -> p.ink3
        }
        Row(
          Modifier.focusRequester(each[i]).tap(999.dp, enabled = enabled, label = label, role = Role.RadioButton) { if (!on) onPick(i) }.padding(horizontal = padX, vertical = padY),
          horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
          verticalAlignment = Alignment.CenterVertically,
        ) {
          if (icon != null) Ico(icon, size = 17.dp, tint = ink)
          val style = baseText().css(size, 650, ink, lineHeight = 1.2f)
          CssText(label, style = families?.getOrNull(i)?.let { style.copy(fontFamily = it) } ?: style, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
      }
    },
    // a remote coming into it lands on the one picked, as a radio group's does (not on the nearest: OK there would change it)
    modifier = modifier.focusProperties { onEnter = { if (picked in each.indices) runCatching { each[picked].requestFocus() } } }.focusGroup()
      .graphicsLayer { alpha = if (enabled) 1f else 0.6f }.background(Color.Black.copy(alpha = 0.22f), shape)
      .insetShadow(shape, 0.dp, 0.dp, 1.dp, p.line).insetShadow(shape, 2.dp, 6.dp, 0.dp, Color.Black.copy(alpha = 0.35f)).padding(4.dp),
  ) { all, c ->
    val opts = all.drop(1)
    val room = if (c.hasBoundedWidth) c.maxWidth / opts.size else Int.MAX_VALUE
    val each = if (fill && c.hasBoundedWidth) room else minOf(room, opts.maxOf { it.maxIntrinsicWidth(Constraints.Infinity) })
    val placed = opts.map { it.measure(Constraints.fixedWidth(each)) }
    val h = placed.maxOf { it.height }
    val th = all[0].measure(Constraints.fixed(each, h))
    layout(each * opts.size, h) {
      th.placeRelative((each * at).roundToInt(), 0)
      placed.forEachIndexed { i, o -> o.placeRelative(each * i, 0) }
    }
  }
}

/** A card of the home screen (style.css .card): a flag or icon, a label, a value, a line under it, and what's at its end. */
@Composable
fun Card(
  lead: @Composable () -> Unit,
  key: String,
  value: @Composable () -> Unit,
  sub: @Composable () -> Unit,
  modifier: Modifier = Modifier,
  onClick: (() -> Unit)? = null,
  end: @Composable RowScope.() -> Unit = {},
) {
  val p = LocalPalette.current
  val shape = RoundedCornerShape(18.dp)
  Row(
    modifier
      .then(if (onClick != null) Modifier.tap(18.dp, onClick = onClick) else Modifier)
      .background(linear(160f, Color.White.copy(alpha = 0.05f), Color.White.copy(alpha = 0.02f)), shape)
      .insetShadow(shape, 0.dp, 0.dp, 1.dp, p.line)
      .padding(horizontal = 14.dp, vertical = LocalCardPad.current),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(13.dp),
  ) {
    lead()
    Column(Modifier.weight(1f)) {
      Key(key)
      Box(Modifier.padding(top = 3.dp)) { value() }
      Box(Modifier.padding(top = 1.dp)) { sub() }
    }
    end()
  }
}

/** The cards' room above and below their words (a TV's and a short screen's is less). */
val LocalCardPad = staticCompositionLocalOf { 12.dp }

/** A card's icon (style.css .card .ico): in a tile of the phase's colors, or of the card's own (`a1`, `a2`: the news'). */
@Composable
fun CardIcon(res: Int, a1: Color = LocalPalette.current.a1, a2: Color = LocalPalette.current.a2) {
  val shape = RoundedCornerShape(13.dp)
  Box(
    Modifier.size(40.dp).boxShadow(shape, 10.dp, 24.dp, (-12).dp, a1)
      .background(linear(135f, mix(a1, 0.3f), mix(a2, 0.14f)), shape).insetShadow(shape, 0.dp, 0.dp, 1.dp, Color.White.copy(alpha = 0.08f)),
    contentAlignment = Alignment.Center,
  ) { Ico(res, size = 19.dp, tint = lerpWhite(a1, 0.55f)) }
}

/** color-mix(in oklab, c p, #fff): `c` lightened toward white. */
fun lerpWhite(c: Color, p: Float) = androidx.compose.ui.graphics.lerp(Color.White, c, p)

/** A card's small square button (style.css .mini): an icon, its label read out; `done` lights it in mint for a moment. */
@Composable
fun Mini(res: Int, label: String, done: Boolean = false, modifier: Modifier = Modifier, onClick: () -> Unit) {
  val p = LocalPalette.current
  val shape = RoundedCornerShape(10.dp)
  Box(
    modifier.size(32.dp).tap(10.dp, label = label, onClick = onClick)
      .then(if (done) Modifier.boxShadow(shape, 0.dp, 16.dp, (-4).dp, p.mint) else Modifier)
      .background(Color.White.copy(alpha = 0.05f), shape)
      .insetShadow(shape, 0.dp, 0.dp, 1.dp, if (done) p.mint.copy(alpha = 0.4f) else p.line),
    contentAlignment = Alignment.Center,
  ) { Ico(if (done) R.drawable.ic_check else res, size = 16.dp, tint = if (done) p.mint else p.ink2) }
}

/** The window's chevron, pointing the way the text runs. */
@Composable
fun Chevron(tint: Color = LocalPalette.current.ink3) {
  val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
  Ico(R.drawable.ic_chevron, Modifier.graphicsLayer { scaleX = if (rtl) -1f else 1f }, tint = tint)
}

/** A line of text in the window's base style. */
@Composable
fun Line(text: String, style: TextStyle, modifier: Modifier = Modifier, maxLines: Int = 1, align: TextAlign? = null) {
  CssText(text, modifier, style = if (align != null) style.merge(TextStyle(textAlign = align)) else style, maxLines = maxLines, overflow = TextOverflow.Ellipsis)
}

/** Ink for what's inside: icons drawn in it unless told otherwise. */
@Composable
fun Inked(color: Color, content: @Composable () -> Unit) = CompositionLocalProvider(LocalInk provides color, content = content)

/**
 * A button (style.css .btn): grey, or the fox's colors (`primary`); `done` lights it in mint for a moment, as the
 * window's flash does. `wrap`: its words go on to a second line and a third where one hasn't the room, the button as
 * tall as they need (a post's own buttons, #post-modal .actions .btn: their words aren't Foxhole's to fit).
 */
@Composable
fun Btn(
  text: String,
  modifier: Modifier = Modifier,
  icon: Int? = null,
  primary: Boolean = false,
  done: Boolean = false,
  enabled: Boolean = true,
  relay: Boolean = false,
  label: String = text,
  padX: Dp = 17.dp,
  height: Dp = 42.dp,
  size: Float = 13.5f,
  radius: Dp = 14.dp,
  wrap: Boolean = false,
  onClick: () -> Unit,
) {
  val p = LocalPalette.current
  val shape = RoundedCornerShape(radius)
  val ink = when {
    done -> Color(0xFF03150F)
    primary && relay -> Color(0xFF1D1200) // Raman Fox 2.1.0: dark on the relay's gold
    primary -> Color.White
    else -> p.ink
  }
  Row(
    modifier.then(if (wrap) Modifier.heightIn(min = height) else Modifier.height(height)).graphicsLayer { alpha = if (enabled) 1f else 0.55f }
      .tap(radius, enabled = enabled, pressed = 0.97f, label = label, onClick = onClick)
      .then(
        when {
          done -> Modifier.boxShadow(shape, 10.dp, 28.dp, (-12).dp, p.mint).background(linear(135f, p.mint, p.sky), shape)
          primary -> Modifier.boxShadow(shape, 12.dp, 30.dp, (-12).dp, p.fox2).background(if (relay) linear(135f, RelayColors.a, RelayColors.b) else linear(135f, p.fox, p.fox2), shape)
            .insetShadow(shape, 1.dp, 0.dp, 0.dp, Color.White.copy(alpha = 0.35f))
          else -> Modifier.background(Color.White.copy(alpha = 0.06f), shape).insetShadow(shape, 0.dp, 0.dp, 1.dp, p.line2)
        },
      )
      .padding(horizontal = padX, vertical = if (wrap) 8.dp else 0.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.Center,
  ) {
    // on one line (.btn's white-space: nowrap), the icon and words centered at their own width: words a little too
    // wide run into the padding on both sides, not onto a hidden line
    Row(
      if (wrap) Modifier else Modifier.wrapContentWidth(unbounded = true),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      if (done) Ico(R.drawable.ic_check, tint = ink) else if (icon != null) Ico(icon, tint = ink)
      val style = baseText().css(size, 650, ink, lineHeight = 1.2f)
      if (text.isEmpty()) return@Row
      if (wrap) CssText(text, style = style.copy(textAlign = TextAlign.Center), maxLines = 3, overflow = TextOverflow.Ellipsis)
      else CssText(text, style = style, maxLines = 1, softWrap = false)
    }
  }
}

/**
 * An on/off switch (style.css .switch): grey, or lit in mint and sky with a glow; its knob slides to the end that
 * says which, springing (with Reduce Motion, short and without a bounce).
 */
@Composable
fun Switch(on: Boolean, label: String, modifier: Modifier = Modifier, enabled: Boolean = true, relay: Boolean = false, onClick: () -> Unit) {
  val p = LocalPalette.current
  val shape = RoundedCornerShape(999.dp)
  val at by keptFloatAsState(if (on) 1f else 0f, tween(500, easing = Spring))
  val lit by keptFloatAsState(if (on) 1f else 0f, tween(400))
  val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
  Box(
    modifier.size(50.dp, 30.dp).graphicsLayer { alpha = if (enabled) 1f else 0.55f }
      .tap(999.dp, enabled = enabled, label = label, role = Role.Switch, onClick = onClick)
      .then(if (on) Modifier.boxShadow(shape, 0.dp, 22.dp, (-4).dp, p.mint) else Modifier)
      .background(Color.White.copy(alpha = 0.1f), shape)
      // the relay's (#tvsend-relay.on): violet to pink
      .drawBehind { if (lit > 0f) drawRoundRect(if (relay) linear(135f, RelayColors.a, RelayColors.b) else linear(135f, p.mint, p.sky), alpha = lit, cornerRadius = CornerRadius(size.height / 2)) }
      .insetShadow(shape, 0.dp, 0.dp, 1.dp, p.line2.copy(alpha = p.line2.alpha * (1f - lit))),
  ) {
    Box(
      Modifier.padding(4.dp).graphicsLayer { translationX = at * 20.dp.toPx() * (if (rtl) -1f else 1f) }
        .size(22.dp).boxShadow(CircleShape, 3.dp, 8.dp, 0.dp, Color.Black.copy(alpha = 0.45f)).background(Color.White, CircleShape),
    )
  }
}
