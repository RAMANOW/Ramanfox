package io.github.diercohen.foxhole.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import io.github.diercohen.foxhole.R
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.floor

/**
 * The dialogs (index.html's .modal). `high`: over the sign-in screen (style.css's z-index 80), as these are, which
 * it opens; the rest (phase 8) go under it.
 */
enum class DialogId(val high: Boolean) {
  /** Sign in from another device: this device's QR code and code (app.js tvModal), a TV's Add account. */
  TV_WAIT(true),

  /** Get the VPN relay from a computer or phone (app.js relayWait). */
  RELAY_WAIT(true),

  /** Why Foxhole would see the Wi-Fi's name, before Android asks (app.js askWifi). */
  WIFI(true),

  /** Mozilla's VPN service blocked here, or not offered: a relay gets around it (app.js sayBlocked). */
  BLOCKED(false),

  /** The Locations' Relay, not set up yet: what it is, and getting one (index.html #relay-modal). */
  RELAY_INTRO(false),

  /** Split tunneling's app picker: every app, found by name (index.html #apps-modal). */
  APPS(false),

  /** Trusting Foxhole's certificate, for relay mode or YouTube's ads (index.html #trust-modal): the core asks it. */
  TRUST(false),

  /** Settings' Add account: Mozilla's page, or a sign-in from another device (index.html #add-modal). */
  ADD(false),

  /** Signing an account out of Foxhole, asked first (index.html #logout-modal). */
  LOGOUT(false),

  /** Sign in a TV or phone, or send it the relay (index.html #tvsend-modal). */
  TVSEND(false),

  /** A notice, or the news (index.html #notice-modal): over the sign-in screen, as an account signed in to from there. */
  NOTICE(true),

  /** A new version's notes (index.html #notes-modal). */
  NOTES(false),

  /** The update's downloaded: install it (index.html #update-modal). */
  UPDATE(false),

  /** No internet, a connect waiting for it (index.html #offline-modal). */
  OFFLINE(false),

  /** Firefox's VPN not turned on for the account (index.html #unentitled-modal). */
  UNENTITLED(false),

  /** Data running low (index.html #low-modal). */
  LOW(false),

  /** A relay's test, as it's brought here (index.html #relaytest-modal). */
  RELAY_TEST(false),

  /** The Data sheet's Usage monitor turned off: till Foxhole restarts, or always (index.html #count-modal). */
  COUNT(false),

  /** A post of Foxhole's news (index.html #post-modal; News.kt). */
  POST(false),
  ;

  /** Back: closed, as its Cancel (the certificate's question, as its Not now: the core stops asking it). */
  fun dismiss(nav: Nav) {
    when (this) {
      TRUST -> Client.fire("dismissTrust")
      NOTICE -> return closeNotice(nav)
      POST -> return closePost(nav)
      // these go as the core says: they're open while it asks
      OFFLINE -> return Client.fire("cancelOffline")
      RELAY_TEST -> return Client.fire("closeRelayTest")
      else -> {}
    }
    nav.hide(this)
  }
}

/**
 * The dialogs open, each in its frame, those under the sign-in screen first (`high`: those over it); the last opened
 * on top (one closing, under them).
 */
@Composable
fun Dialogs(s: State, nav: Nav, high: Boolean) {
  for (d in DialogId.entries.sortedBy { nav.dialogs.indexOf(it) }) if (d.high == high) key(d) {
    when (d) {
      DialogId.TV_WAIT -> Frame(d, nav, width = 760.dp) { TvWait(s, nav) }
      DialogId.RELAY_WAIT -> Frame(d, nav, width = 760.dp, look = FrameLook.RELAY) { RelayWait(s, nav) }
      DialogId.WIFI -> Frame(d, nav) { Wifi(nav) }
      DialogId.BLOCKED -> Frame(d, nav) { Blocked(s, nav) }
      DialogId.RELAY_INTRO -> Frame(d, nav) { RelayIntro(nav) }
      // style.css .modal .box.picker: as tall as the window allows, left-aligned, its list scrolling
      DialogId.TRUST -> Frame(d, nav) { Trust(s, nav) }
      DialogId.ADD -> Frame(d, nav) { AddAccount(nav) }
      DialogId.LOGOUT -> Frame(d, nav) { Logout(s, nav) }
      DialogId.TVSEND -> Frame(d, nav) { TvSend(s, nav) }
      DialogId.NOTICE -> remember { FocusRequester() }.let { f -> Frame(d, nav, first = f) { NoticeDialog(nav, f) } }
      DialogId.NOTES -> remember { FocusRequester() }.let { f -> Frame(d, nav, width = 480.dp, first = f) { NotesDialog(s, nav, f) } }
      DialogId.UPDATE -> Frame(d, nav) { UpdateDialog(s, nav) }
      DialogId.OFFLINE -> remember { FocusRequester() }.let { f -> Frame(d, nav, first = f, shake = offlineShakes(s)) { OfflineDialog(s, f) } }
      DialogId.UNENTITLED -> Frame(d, nav) { UnentitledDialog(s, nav) }
      DialogId.LOW -> Frame(d, nav) { LowDialog(s, nav) }
      DialogId.RELAY_TEST -> remember { FocusRequester() }.let { f -> Frame(d, nav, first = f) { RelayTestDialog(s, f) } }
      DialogId.COUNT -> Frame(d, nav) { CountDialog(nav) }
      // style.css #post-modal .box: wider, its words scrolling between the title and the buttons, which stay (News.kt PostBox)
      DialogId.POST -> remember { FocusRequester() }.let { f ->
        Frame(d, nav, width = 540.dp, pad = PaddingValues(start = 28.dp, end = 28.dp, top = 24.dp, bottom = 24.dp), gap = 12.dp, first = f) { PostDialog(s, nav, f) }
      }
      DialogId.APPS -> Frame(d, nav, width = 460.dp, side = 32.dp, tall = 640.dp, pad = PaddingValues(start = 18.dp, end = 18.dp, top = 22.dp, bottom = 16.dp), gap = 10.dp) { Picker(s, nav) }
    }
  }
}

/** A dialog's box: the window's (on Android, solid), or the relay's purple. */
enum class FrameLook { PLAIN, RELAY }

/** How tall a dialog's content can be before its box scrolls (Frame says); outside one, unspecified. */
val LocalRoom = staticCompositionLocalOf { Dp.Unspecified }

/**
 * A dialog (style.css .modal .box), over a dim backdrop: in from a little below and smaller, springing, and out the
 * same way. A TV's remote stays in it while it's the top one; it goes in as it opens, and back as one over it closes.
 */
@Composable
fun Frame(
  id: DialogId,
  nav: Nav,
  width: Dp = 420.dp,
  look: FrameLook = FrameLook.PLAIN,
  side: Dp = 40.dp,
  tall: Dp? = null,
  pad: PaddingValues = PaddingValues(start = 28.dp, end = 28.dp, top = 30.dp, bottom = 24.dp),
  gap: Dp = 14.dp,
  first: FocusRequester? = null,
  shake: Int = 0,
  content: @Composable ColumnScope.() -> Unit,
) {
  val open = id in nav.dialogs
  var shown by remember { mutableStateOf(false) }
  if (open) shown = true
  if (!shown) return
  val fade = remember { Animatable(0f) }
  val move = remember { Animatable(0f) }
  LaunchedEffect(open) {
    val to = if (open) 1f else 0f
    launch { move.animateTo(to, tween(600, easing = Spring)) }
    fade.keptTo(to, tween(350)) // with Reduce Motion, a fade in place (moved)
    if (!open) shown = false
  }
  val p = LocalPalette.current
  val shape = RoundedCornerShape(28.dp)
  Box(
    Modifier.fillMaxSize().graphicsLayer { alpha = fade.value }.background(Color(0x8C07060C))
      .then(if (open) Modifier.pointerInput(Unit) { detectTapGestures { } } else Modifier), // what's under it isn't tapped
  )
  BoxWithConstraints(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing), contentAlignment = Alignment.Center) {
    val bg: Brush = when (look) {
      // Firefox's VPN not turned on: dark red (style.css body[data-unentitled] .modal .box), solid over the backdrop
      FrameLook.PLAIN -> if (p.unentitled) linear(160f, Color(0xFF361119), Color(0xFF15070B)) else linear(160f, Color(0xFF261E38), Color(0xFF110E1C))
      FrameLook.RELAY -> RELAY_BOX
    }
    Column(
      Modifier.width(minOf(width, maxWidth - side))
        .then(if (tall != null) Modifier.height(minOf(tall, maxHeight - 48.dp)) else Modifier.heightIn(max = maxHeight - 24.dp))
        .graphicsLayer {
          alpha = fade.value
          translationY = (1f - moved(move.value)) * 24.dp.toPx()
          val k = 0.92f + 0.08f * moved(move.value)
          scaleX = k
          scaleY = k
        }
        .shake(shake)
        .layer(nav, id, first)
        .then(
          if (look == FrameLook.RELAY) Modifier.boxShadow(shape, 30.dp, 80.dp, (-30).dp, Color(0xCC9B4DFF))
          else Modifier.boxShadow(shape, 40.dp, 90.dp, (-40).dp, Color.Black.copy(alpha = 0.85f)),
        )
        .background(bg, shape)
        .then(
          if (look == FrameLook.RELAY) Modifier.insetShadow(shape, 0.dp, 0.dp, 1.dp, Color(0x47C996FF))
          else Modifier.insetShadow(shape, 1.dp, 0.dp, 0.dp, Color.White.copy(alpha = 0.07f)).insetShadow(shape, 0.dp, 0.dp, 1.dp, Color.White.copy(alpha = 0.06f)).litEdge(p, shape),
        )
        .clip(shape)
        .pointerInput(Unit) { detectTapGestures { } }
        .then(if (tall != null) Modifier else Modifier.scrolls(rememberScrollState())) // a tall one's list scrolls
        .padding(pad),
      horizontalAlignment = if (tall != null) Alignment.Start else Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.spacedBy(gap),
    ) {
      // how tall what's in it can be before the box scrolls: a part that scrolls by itself (a post's words) takes what's left of it
      val room = (if (tall != null) minOf(tall, this@BoxWithConstraints.maxHeight - 48.dp) else this@BoxWithConstraints.maxHeight - 24.dp) - pad.calculateTopPadding() - pad.calculateBottomPadding()
      CompositionLocalProvider(LocalRoom provides room) { content() }
    }
  }
}

/** The relay's dialog (style.css #relaywait-modal .box): pink and violet glows on a deep purple. */
private val RELAY_BOX = object : androidx.compose.ui.graphics.ShaderBrush() {
  override fun createShader(size: androidx.compose.ui.geometry.Size): android.graphics.Shader {
    val shaders = listOf(
      radial(1f, 0f, Stop(Color(0x29FF6BD6)), Stop(Color.Transparent, 0.58f), rx = 1.2f, ry = 0.8f),
      radial(0f, 1f, Stop(Color(0x3D7C5CFF)), Stop(Color.Transparent, 0.62f), rx = 1f, ry = 0.7f),
      linear(160f, Color(0xEB2B1158), Color(0xF012072A)),
    ).map { (it as androidx.compose.ui.graphics.ShaderBrush).createShader(size) }
    return android.graphics.ComposeShader(
      android.graphics.ComposeShader(shaders[2], shaders[1], android.graphics.PorterDuff.Mode.SRC_OVER),
      shaders[0],
      android.graphics.PorterDuff.Mode.SRC_OVER,
    )
  }
}

/**
 * A layer that holds a TV's remote while it's on top (`me`: a dialog, the sign-in screen, a sheet): it stays inside,
 * goes in as the layer comes up (to `first` if it has one), and back to what opened the one over it as that goes.
 */
@Composable
fun Modifier.layer(nav: Nav, me: Any, first: FocusRequester? = null): Modifier {
  val tv = LocalTv.current
  val group = remember { FocusRequester() }
  val top = nav.top == me
  val window = LocalWindowInfo.current.isWindowFocused
  // whether the remote's in it: it can lose it while on top (what had it went, as a stage's words change), and it's
  // got back, as Compose would otherwise start from the first control on the screen, which can be under it
  var has by remember { mutableStateOf(false) }
  LaunchedEffect(tv, top, window, has) {
    if (!tv || !top || !window || has) return@LaunchedEffect
    fun take(r: FocusRequester?) = r != null && runCatching { r.requestFocus() }.getOrDefault(false)
    val back = nav.backTo(me)
    // laid out, its controls there to take it: some come a frame or two after (a text's links, once it's laid out)
    for (i in 0 until 12) {
      delay(50)
      if (take(back) || take(first) || take(group)) break
    }
  }
  return focusRequester(group).onFocusChanged { has = it.hasFocus }
    // a remote's held in it; a finger needn't be, and a field's focus has to be let go as the keyboard goes
    .focusProperties { onExit = { if (tv && nav.top == me) cancelFocusChange() } }.focusGroup()
}

// ── A sign-in, or a relay, from another device (app.js tvPanel, relayPanel) ─────────────────────────────────

/** This device's network, for the other device to be on it: its name (or that it's hidden), its address. */
private fun showName(s: State, w: Words) =
  if (s.net?.endsWith("name hidden") == true) w.t(""" · <span class="link" data-wifi>Show the name</span>""") else ""

/** The device as the window names it in its texts (app.js DEVICE). */
private fun device(w: Words, tv: Boolean) = if (tv) w.t("TV") else w.t("phone")

/**
 * A device waiting for a sign-in from another on its network (app.js tvPanel): its QR code and code, how to send it,
 * and its network; as HTML, the window's, its QR code <x-qr>.
 */
fun tvPanel(s: State, w: Words, tv: Boolean): String {
  val t = s.tvWait
  if (t?.error != null) return """<div class="err-box">${esc(t.error)}</div>"""
  if (t == null || t.want == "relay") return w.t("""<div class="waiting"><span class="spin"></span>Getting a code…</div>""")
  val on = listOf(icon("wifi"), esc(w.tr(s.net) ?: w.t("a network")), esc(t.host), showName(s, w))
  val net = if (t.host == null) {
    if (tv) w.t("""<div class="tv-net warn">{}<span>This TV isn't on a network: connect it to the Wi-Fi or a cable first.</span></div>""", icon("wifi"))
    else w.t("""<div class="tv-net warn">{}<span>This {} isn't on a network: connect it to the Wi-Fi first.</span></div>""", icon("wifi"), device(w, tv))
  } else {
    if (tv) w.t("""<div class="tv-net">{}<span>This TV is on <b>{}</b> · {}{}. The phone or computer must be on it too.</span></div>""", *on.toTypedArray())
    else w.t("""<div class="tv-net">{}<span>This {} is on <b>{}</b> · {}{}. The other device must be on it too.</span></div>""", on[0], device(w, tv), on[1], on[2], on[3])
  }
  val qr = if (t.qr != null) "<x-qr></x-qr>" else ""
  val where = if (tv) w.t("""<li><span>On your phone or computer, open <b>Foxhole</b>, then <b>Settings</b> → <b>Sign in a TV or phone</b>.</span></li>""")
  else w.t("""<li><span>On your computer, or a phone or TV that's signed in, open <b>Foxhole</b>, then <b>Settings</b> → <b>Sign in a TV or phone</b>.</span></li>""")
  val relayToo = if (tv) w.t("""<p class="fine relay-note">Where Mozilla is blocked or refuses your country, the VPN relay on your phone or computer comes along with the sign-in.</p>""")
  else w.t("""<p class="fine relay-note">Where Mozilla is blocked or refuses your country, the other device's VPN relay comes along with the sign-in.</p>""")
  val remote = if (tv) w.t("""<p class="fine">Or <span class="link" data-act="addAccount" data-arg="mozilla">sign in on the TV, with the remote</span>.</p>""") else ""
  return """<div class="tvpair">$qr<div class="tv-how">
    <ol class="steps">$where${w.t("""<li><span>Scan this QR code, or type this code:</span></li>""")}</ol>
    <div class="tv-code">${esc(t.code.take(3))} ${esc(t.code.drop(3))}</div>
    $net
    $remote
  </div></div>$relayToo"""
}

/** A TV or phone waiting for a relay from a computer or phone (app.js relayPanel): as HTML, its QR code <x-qr>. */
fun relayPanel(s: State, w: Words, tv: Boolean): String {
  val t = s.tvWait?.takeIf { it.want == "relay" }
  val intro = w.t("""<p>Make the relay on a computer, where Foxhole shows each click: <b>Settings</b> → <b>VPN relay</b> → <b>Set up step by step</b>. Then send it here from that computer, or from a phone that has it.</p>""")
  if (t?.error != null) return """$intro<div class="err-box">${esc(t.error)}</div>"""
  if (t == null) return intro + w.t("""<div class="waiting"><span class="spin"></span>Getting a code…</div>""")
  val net = if (t.host != null) {
    w.t("""<div class="tv-net">{}<span>This {} is on <b>{}</b> · {}{}. The computer or phone must be on it too.</span></div>""", icon("wifi"), device(w, tv), esc(w.tr(s.net) ?: w.t("a network")), esc(t.host), showName(s, w))
  } else w.t("""<div class="tv-net warn">{}<span>This {} isn't on a network: connect it to the Wi-Fi first.</span></div>""", icon("wifi"), device(w, tv))
  val qr = if (t.qr != null) "<x-qr></x-qr>" else ""
  return intro + w.t(
    """<div class="tvpair">{}<div class="tv-how">
    <ol class="steps">
      <li><span>On that computer or phone, open <b>Foxhole</b>, then <b>Settings</b> → <b>VPN relay</b> → <b>Send to a TV or phone</b>.</span></li>
      <li><span>Scan this QR code, or type this code:</span></li>
    </ol>
    <div class="tv-code">{} {}</div>
    {}
  </div></div>""",
    qr, esc(t.code.take(3)), esc(t.code.drop(3)), net,
  )
}

/**
 * The QR code and the code beside it (.tvpair), side by side; on a narrow screen (style.css max-width 640px), one over
 * the other. `relay`: in the relay's purple.
 */
@Composable
fun TvPair(e: El, s: State, relay: Boolean, look: BlockLook, onTap: (Tap) -> Unit) {
  val screen = LocalScreen.current
  val narrow = screen.w <= 640.dp
  val how: @Composable ColumnScope.() -> Unit = {
    for (k in e.elements) if (k.tag == "div" && k.has("tv-how")) Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
      for (n in k.kids) {
        if (n !is El) continue
        when {
          n.tag == "ol" -> Steps(n.elements.map { li -> li.elements.firstOrNull { it.tag == "span" }?.inner ?: li.inner }, margin = 0.dp, relay = relay, onTap = onTap)
          n.has("tv-code") -> TvCode(plain(n.inner), narrow, relay)
          n.has("tv-net") -> TvNet(n, relay, onTap)
          n.tag == "p" -> Rich(n.inner, pMargin(look, n), style = blockText(look, n).copy(textAlign = if (narrow) TextAlign.Center else TextAlign.Start), onTap = onTap)
          else -> Rich(n.html(), onTap = onTap)
        }
      }
    }
  }
  val qr = s.tvWait?.qr
  if (narrow) {
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(18.dp)) {
      if (qr != null && e.elements.any { it.tag == "x-qr" }) QrCode(qr, 236.dp, relay)
      how()
    }
  } else {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(30.dp)) {
      if (qr != null && e.elements.any { it.tag == "x-qr" }) QrCode(qr, 236.dp, relay)
      Column(Modifier.weight(1f)) { how() }
    }
  }
}

/** The code to type (.tv-code): big, in mono, glowing; in line with the steps' words, or centered on a narrow screen. */
@Composable
private fun TvCode(code: String, narrow: Boolean, relay: Boolean) {
  val glow = if (relay) Color(0xCCB76BFF) else Color(0x99FF7A1A)
  CssText(
    code,
    Modifier.fillMaxWidth().padding(start = if (narrow) 0.dp else 38.dp),
    style = TextStyle(
      fontFamily = Mono, color = Color.White,
      shadow = androidx.compose.ui.graphics.Shadow(glow, Offset.Zero, 24f * 2.6f),
      textAlign = if (narrow) TextAlign.Center else TextAlign.Start,
    ).css(40f, 800, Color.White, lineHeight = 1f, spacing = 0.14f),
  )
}

/** This device's network (.tv-net): a Wi-Fi icon and what it says; amber when there's none. */
@Composable
private fun TvNet(e: El, relay: Boolean, onTap: (Tap) -> Unit) {
  val p = LocalPalette.current
  val warn = e.has("warn")
  val shape = RoundedCornerShape(12.dp)
  val text = e.elements.firstOrNull { it.tag == "span" }?.inner ?: e.inner
  Row(
    Modifier.fillMaxWidth()
      .background(if (relay) Color(0x0FB76BFF) else Color.White.copy(alpha = 0.04f), shape)
      .insetShadow(shape, 0.dp, 0.dp, 1.dp, if (relay) Color(0x33C996FF) else p.line)
      .padding(horizontal = 12.dp, vertical = 10.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(10.dp),
  ) {
    Ico(R.drawable.ic_wifi, size = 18.dp, tint = if (relay) Color(0xFFD9A0FF) else p.fox)
    Rich(text, Modifier.weight(1f), style = baseText().css(12.5f, color = if (warn) p.amber else p.ink2, lineHeight = 1.45f), bold = if (warn) Color.Unspecified else p.ink, onTap = onTap)
  }
}

/**
 * A QR code as the core drew it (qr.ts): its modules whole pixels each, black on white, so a camera reads it off the
 * screen; in a rounded box, glowing in the fox's colors (`relay`: the relay's violet).
 */
@Composable
fun QrCode(qr: Qr, size: Dp, relay: Boolean = false, label: String? = null, radius: Dp = 16.dp, glow: Boolean = true) {
  val w = LocalWords.current
  val path = remember(qr.path) { PathParser().parsePathString(qr.path).toPath() }
  val shape = RoundedCornerShape(radius)
  val text = label ?: if (relay) w.t("The QR code to send the relay with") else w.t("The QR code to sign in with")
  Canvas(
    Modifier.size(size).then(if (glow) Modifier.boxShadow(shape, 14.dp, 50.dp, (-10).dp, if (relay) Color(0xB3B76BFF) else Color(0x73FF7A1A)) else Modifier)
      .clip(shape).semantics { contentDescription = text },
  ) {
    drawRect(Color.White)
    val cell = floor(this.size.width / qr.size)
    val off = floor((this.size.width - cell * qr.size) / 2)
    translate(off, off) { scale(cell, cell, Offset.Zero) { drawPath(path, Color.Black) } }
  }
}

/** A template with a device's code in it (tvPanel, relayPanel), drawn: its .tvpair as TvPair, the rest as blocks. */
@Composable
fun ColumnScope.Panel(html: String, s: State, relay: Boolean, look: BlockLook, rise: Any?, onTap: (Tap) -> Unit) {
  val nodes = remember(html) { parseHtml(html) }
  Blocks(nodes, look, rise, onTap) { e -> if (e.tag == "div" && e.has("tvpair")) ({ TvPair(e, s, relay, look, onTap) }) else null }
}

// ── The dialogs ─────────────────────────────────────────────────────────────────────────────────

/** What a tap on a button or link in the sign-in's words does (app.js's click handler, the parts of it they use). */
fun signInTap(t: Tap, nav: Nav, tv: Boolean) {
  when {
    t["data-lang"] != null -> Client.fire("setLang", t["data-lang"]!!) // the sign-in screen's other languages (langLink)
    t["data-from"] != null -> nav.show(DialogId.TV_WAIT) // Sign in from another device
    t["data-wifi"] != null -> nav.show(DialogId.WIFI)
    t["id"] == "onboard-relay" -> nav.show(DialogId.RELAY_WAIT) // a phone's: the relay from a computer
    t.act != null -> {
      if (t.act == "addAccount" && tv) nav.hide(DialogId.TV_WAIT)
      val act = t.act!!
      if (t.arg == null) Client.fire(act) else Client.fire(act, t.arg)
    }
    t.open != null -> Client.open(t.open!!)
  }
}

/** Sign in from another device (app.js tvModal): a phone's way from the sign-in screen; a TV's Add account. */
@Composable
private fun ColumnScope.TvWait(s: State, nav: Nav) {
  val w = LocalWords.current
  val tv = LocalTv.current
  Title(if (tv) w.t("Add a Mozilla account") else w.t("Sign in from another device"), BlockLook.DIALOG)
  // its body (#tvwait-body): a block, its lines one under another, each with its own margin
  Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
    Panel(tvPanel(s, w, tv), s, relay = false, look = BlockLook.DIALOG, rise = null) { signInTap(it, nav, tv) }
  }
  LinkPill(w.t("Cancel")) { nav.hide(DialogId.TV_WAIT) }
}

/** Get the VPN relay from a computer or phone (app.js relayWait), in the relay's purple. */
@Composable
private fun ColumnScope.RelayWait(s: State, nav: Nav) {
  val w = LocalWords.current
  val tv = LocalTv.current
  LockOrb(R.drawable.ic_relay, relay = true)
  Title(w.t("Get your VPN relay"), BlockLook.DIALOG)
  // its body (#relaywait-body): its how-to, then the code, 14px apart
  Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp)) {
    Panel(relayPanel(s, w, tv), s, relay = true, look = BlockLook.DIALOG, rise = null) { signInTap(it, nav, tv) }
  }
  LinkPill(w.t("Cancel")) { nav.hide(DialogId.RELAY_WAIT) }
}

/** Why Foxhole would see the Wi-Fi's name, before Android asks (app.js askWifi, wifiAsk). */
@Composable
private fun ColumnScope.Wifi(nav: Nav) {
  val w = LocalWords.current
  val p = LocalPalette.current
  val scope = rememberCoroutineScope()
  var asking by remember { mutableStateOf(false) }
  var note by remember { mutableStateOf<Pair<Color, String>?>(null) }
  LockOrb(R.drawable.ic_wifi)
  Title(w.t("Show your Wi-Fi's name?"), BlockLook.DIALOG)
  val text = blockText(BlockLook.DIALOG, null).copy(textAlign = TextAlign.Center)
  CssText(w.t("{} shows apps the Wi-Fi's name only if they're allowed Location, as a Wi-Fi's name can tell where you are.", "Android"), style = text)
  CssText(w.t("Foxhole reads only the name, to show it here, so you can see which network you're on. It never reads where you are, and the name stays on this device."), style = text)
  CssText(w.t("Android asks you once: choose Precise and While using the app. You can change it any time in Android's settings."), style = text)
  note?.let { (color, said) -> CssText(said, style = baseText().css(12.5f, 600, color).copy(textAlign = TextAlign.Center)) }
  Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
    Btn(w.t("Not now"), Modifier.weight(1f)) { nav.hide(DialogId.WIFI) }
    Btn(if (asking) w.t("One moment…") else w.t("Continue"), Modifier.weight(1f), primary = true, enabled = !asking) {
      asking = true
      scope.launch {
        val how = try {
          Client.act("showWifiName") as? String
        } catch (e: ActError) {
          note = p.rose to (w.tr(e.message) ?: "")
          null
        }
        asking = false
        when (how) {
          null -> {}
          "approximate" -> note = p.amber to w.t("Android gives apps the Wi-Fi's name only with Precise location: Continue, and choose Precise.")
          "denied" -> note = p.amber to w.t("Not allowed, so the name stays hidden. You can allow it here any time.")
          else -> nav.hide(DialogId.WIFI) // allowed (the name shows within seconds), or it's turned on in Settings
        }
      }
    }
  }
}

/**
 * A dialog's icon in a glowing tile (.lock-orb), its glow pulsing; the relay's in violet and pink, its glow steady, or
 * in `glow`. `pulse`: the icon fades and shrinks a little, and back (style.css relay-pulse, a relay's test going).
 */
@Composable
fun LockOrb(res: Int, relay: Boolean = false, colors: List<Color>? = null, glow: Color? = null, pulse: Boolean = false) {
  val p = LocalPalette.current
  val clock = LocalClock.current
  val shape = RoundedCornerShape(22.dp)
  val fill = colors ?: if (relay) listOf(Color(0xFFE6B3FF), Color(0xFFB76BFF), Color(0xFFFF6BD6)) else listOf(p.amber, p.fox, p.fox2)
  val lit = glow ?: if (relay) Color(0xFFB76BFF) else if (colors != null) colors[1] else p.fox
  Box(
    Modifier.padding(bottom = 2.dp).size(66.dp)
      .dropShadow(shape) {
        // glowPulse: 0 18 44 -12 the fox's, then 0 8 34 -4 its rose, and back (relay's: steady)
        val f = if (relay) 0f else cycle(clock.value, 1.3f, alternate = true) { EaseInOut.transform(it) }
        radius = (44f - 10f * f).dp.toPx()
        spread = (-12f + 8f * f).dp.toPx()
        offset = Offset(0f, (18f - 10f * f).dp.toPx())
        color = androidx.compose.ui.graphics.lerp(lit, p.fox2, f)
      }
      .background(linear(135f, Stop(fill[0]), Stop(fill[1], 0.55f), Stop(fill[2])), shape)
      .insetShadow(shape, 1.dp, 0.dp, 0.dp, Color.White.copy(alpha = 0.45f)),
    contentAlignment = Alignment.Center,
  ) {
    Ico(
      res,
      if (!pulse) Modifier else Modifier.graphicsLayer {
        val f = cycle(clock.value, 0.8f, alternate = true) { EaseInOut.transform(it) }
        alpha = 1f - 0.55f * f
        scaleX = 1f - 0.1f * f
        scaleY = scaleX
      },
      size = 28.dp, tint = Color.White,
    )
  }
}

// ── The relay's way through Mozilla's block (app.js sayBlocked, the phone's texts in setPlatform) ───────────

/** A phone's or TV's relay is made on a computer, then brought here (app.js relayWait): its button's words. */
@Composable
private fun getRelay(): String = if (LocalTv.current) LocalWords.current.t("Get it from your phone or computer") else LocalWords.current.t("Get it from your computer")

/**
 * Mozilla's VPN service blocked here (#blocked-modal), or not offered in the country: why, and how a relay gets
 * around it, made on a computer and brought here; in the relay's purple.
 */
@Composable
private fun ColumnScope.Blocked(s: State, nav: Nav) {
  val w = LocalWords.current
  val tv = LocalTv.current
  val text = blockText(BlockLook.DIALOG, null).copy(textAlign = TextAlign.Center)
  LockOrb(R.drawable.ic_shield, relay = true)
  Title(if (s.blockedRegion) w.t("Firefox VPN isn't offered in your country") else w.t("Mozilla's VPN service is blocked here"), BlockLook.DIALOG)
  CssText(
    when {
      s.blockedRegion -> w.t("Mozilla turns away the VPN's sign-ins from your country's addresses.")
      s.blockedHost == "vpn.mozilla.org" -> w.t("It seems your government or internet provider blocks Firefox's VPN service (vpn.mozilla.org) in your country.")
      else -> w.t("It seems your government or internet provider blocks Mozilla's server for the VPN ({}) in your country.", s.blockedHost)
    },
    style = text,
  )
  CssText(w.t("A relay gets around it: a free script on your own Google account that asks Mozilla for Foxhole, from Google. It's made on a computer, then brought here:"), style = text)
  val steps = w.t("<li><span>On a computer with Foxhole (Windows, Mac or Linux): <b>Settings</b> → <b>VPN relay</b> → <b>Set up step by step</b>. It takes a few minutes, and Foxhole shows each click.</span></li>") +
    if (tv) w.t("<li><span>Pick <b>Get it from your phone or computer</b>: this TV shows a QR code and a 6-character code. On the computer, or a phone that has the relay, open <b>Settings</b> → <b>VPN relay</b> → <b>Send to a TV or phone</b>, then scan the QR code or type the code.</span></li>")
    else w.t("<li><span>Tap <b>Get it from your computer</b>: this phone shows a 6-character code. On the computer, open <b>Settings</b> → <b>VPN relay</b> → <b>Send to a TV or phone</b>, and type it.</span></li>")
  Steps(parseHtml(steps).filterIsInstance<El>().map { li -> li.elements.firstOrNull { it.tag == "span" }?.inner ?: li.inner }, relay = true)
  WrapActions(
    { Btn(w.t("Not now"), it) { nav.hide(DialogId.BLOCKED) } },
    {
      Btn(getRelay(), it, icon = R.drawable.ic_relay, primary = true, relay = true) {
        nav.hide(DialogId.BLOCKED)
        nav.show(DialogId.RELAY_WAIT)
      }
    },
  )
}

/**
 * Trusting Foxhole's certificate (#trust-modal, app.js renderTrust): why, for relay mode (in its purple) or YouTube's
 * ads, and how Android has it installed; Not now, or Trust it.
 */
@Composable
private fun ColumnScope.Trust(s: State, nav: Nav) {
  val w = LocalWords.current
  val yt = s.trustAsk == "youtube"
  val text = blockText(BlockLook.DIALOG, null).copy(textAlign = TextAlign.Center)
  LockOrb(R.drawable.ic_lock, relay = !yt)
  Title(w.t("One more step: trust Foxhole's certificate"), BlockLook.DIALOG)
  CssText(
    if (yt) w.t("To take out YouTube's ads, Foxhole opens YouTube's encryption here, with certificates from its own authority: made here, and never sent anywhere.")
    else w.t("The relay can only fetch web pages, so Foxhole opens each site's encryption on this computer to carry it, with certificates from its own authority: made on this computer, and never sent anywhere."),
    style = text,
  )
  CssText(w.t("Android has you install it yourself: Foxhole opens the screen for it and says what to tap there. Chrome trusts it then; most other apps don't."), style = text)
  Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
    Btn(w.t("Not now"), Modifier.weight(1f)) { DialogId.TRUST.dismiss(nav) }
    Btn(w.t("Trust it"), Modifier.weight(1f), icon = R.drawable.ic_shield, primary = true, relay = !yt) { Client.fire("trustCa") }
  }
}

/** The Locations' Relay, not set up (#relay-modal): what it is, and getting one made on a computer. */
@Composable
private fun ColumnScope.RelayIntro(nav: Nav) {
  val w = LocalWords.current
  val text = blockText(BlockLook.DIALOG, null).copy(textAlign = TextAlign.Center)
  LockOrb(R.drawable.ic_relay, relay = true)
  Title(w.t("Relay: your own way through"), BlockLook.DIALOG)
  CssText(w.t("A free script on your own Google account fetches the web for you. Your internet provider sees only a visit to Google, so Relay gets through where Firefox VPN is blocked (e.g. Iran), and lets Foxhole reach Firefox VPN there too."), style = text)
  CssText(w.t("It carries web pages only, and sites can still see your IP. Make it on a computer, where Foxhole shows each click, then send it to this phone."), style = text)
  WrapActions(
    { Btn(w.t("Not now"), it) { nav.hide(DialogId.RELAY_INTRO) } },
    {
      Btn(getRelay(), it, icon = R.drawable.ic_spark, primary = true, relay = true) {
        nav.hide(DialogId.RELAY_INTRO)
        nav.show(DialogId.RELAY_WAIT)
      }
    },
  )
}

/**
 * A dialog's two buttons that may not fit side by side (style.css :is(#blocked-modal, #relay-modal, #count-modal)
 * .actions): each as wide as its words and the room left shared; where they don't fit, one over the other, the second
 * (the primary: the relay's) on top (wrap-reverse).
 */
@Composable
fun WrapActions(first: @Composable (Modifier) -> Unit, second: @Composable (Modifier) -> Unit) {
  androidx.compose.ui.layout.Layout(
    content = {
      first(Modifier)
      second(Modifier)
    },
    modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
  ) { m, c ->
    val gap = 10.dp.roundToPx()
    val wa = m[0].maxIntrinsicWidth(c.maxHeight)
    val wb = m[1].maxIntrinsicWidth(c.maxHeight)
    if (wa + wb + gap <= c.maxWidth) {
      val extra = (c.maxWidth - wa - wb - gap) / 2
      val a = m[0].measure(androidx.compose.ui.unit.Constraints.fixedWidth(wa + extra))
      val b = m[1].measure(androidx.compose.ui.unit.Constraints.fixedWidth(c.maxWidth - gap - a.width))
      layout(c.maxWidth, maxOf(a.height, b.height)) {
        a.placeRelative(0, 0)
        b.placeRelative(a.width + gap, 0)
      }
    } else {
      val a = m[0].measure(androidx.compose.ui.unit.Constraints.fixedWidth(c.maxWidth))
      val b = m[1].measure(androidx.compose.ui.unit.Constraints.fixedWidth(c.maxWidth))
      layout(c.maxWidth, a.height + gap + b.height) {
        b.placeRelative(0, 0)
        a.placeRelative(0, b.height + gap)
      }
    }
  }
}
