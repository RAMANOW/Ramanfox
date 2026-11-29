package io.github.diercohen.foxhole.ui

import io.github.diercohen.foxhole.R
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

/**
 * The sign-in screen (index.html #onboard, app.js renderOnboard): over the home screen, its sheets and dialogs, till
 * the account's signed in and its token got. A phone signs in on Mozilla's page in the app (SignIn.kt), or from
 * another device; a TV, from another device (its QR code and code here), or on Mozilla's page with the remote.
 */
@Composable
fun Onboard(s: State, nav: Nav) {
  val a = s.auth
  val on = a.stage != "ready"
  SideEffect { nav.overlay(on) }
  // shown only if the check takes a while (style.css .overlay.on.wait): it fades in after 1.2 s, if it's still on
  val fade = remember { Animatable(0f) }
  var shown by remember { mutableStateOf(false) }
  val waiting = a.stage == "checking"
  LaunchedEffect(on, waiting) {
    if (on) {
      if (waiting && fade.value == 0f) delay(1200)
      shown = true
      fade.keptTo(1f, tween(600, easing = Out)) // with Reduce Motion too, quicker
    } else {
      fade.keptTo(0f, tween(600, easing = Out))
      shown = false
    }
  }
  // as it fades out, what it said last stays (app.js: "ready" leaves the box as it was)
  var said by remember { mutableStateOf(a) }
  if (on) said = a
  if (!shown) return
  val screen = LocalScreen.current
  val p = LocalPalette.current
  val tv = LocalTv.current
  Box(
    Modifier.fillMaxSize().graphicsLayer { alpha = fade.value }
      // radial-gradient(900px 600px at 50% 30%, the fox's 10% → transparent 70%), on Android's solid ground
      .background(p.bg)
      .drawBehind {
        drawRect(radial(0.5f, 0.3f, Stop(p.fox.copy(alpha = 0.1f)), Stop(Color.Transparent, 0.7f), rx = 900.dp.toPx() / size.width, ry = 600.dp.toPx() / size.height))
      }
      .pointerInput(Unit) { detectTapGestures { } }, // the home screen under it isn't tapped
  )
  val pad = if (screen.phone) Modifier.windowInsetsPadding(WindowInsets.safeDrawing).padding(start = 12.dp, end = 12.dp, top = 16.dp, bottom = 12.dp)
  else Modifier.windowInsetsPadding(WindowInsets.safeDrawing).padding(start = 24.dp, end = 24.dp, top = 70.dp, bottom = 24.dp)
  BoxWithConstraints(Modifier.fillMaxSize().graphicsLayer { alpha = fade.value }.then(pad), contentAlignment = Alignment.Center) {
    val wide = tv && (said.stage == "choose" || said.stage == "expired")
    Column(
      Modifier.width(minOf(if (wide) 980.dp else 600.dp, maxWidth)).heightIn(max = maxHeight)
        .layer(nav, Layer.OVERLAY)
        .glass(p)
        .scrolls(rememberScrollState())
        .then(if (screen.phone) Modifier.padding(start = 20.dp, end = 20.dp, top = 30.dp, bottom = 26.dp) else Modifier.padding(start = 40.dp, end = 40.dp, top = 38.dp, bottom = 34.dp)),
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
      val w = LocalWords.current
      val html = onboardHtml(said, s, w, tv)
      val nodes = remember(html) { parseHtml(html) }
      val others = s.accounts.filter { !it.current }
      Blocks(nodes, BlockLook.OVERLAY, rise = said.stage, onTap = { signInTap(it, nav, tv) }) { e ->
        when {
          e.tag == "x-fox" -> ({ FoxHero() })
          e.tag == "div" && e.has("tvpair") -> ({ TvPair(e, s, relay = false, look = BlockLook.OVERLAY) { signInTap(it, nav, tv) } })
          e.tag == "div" && e.has("accounts") -> ({ Accounts(others) })
          else -> null
        }
      }
    }
  }
}

/**
 * What the sign-in screen says at each stage, as the window's HTML (app.js renderOnboard): a phone's and a TV's own
 * stages, then the ones they share, and under each, the other languages. Its fox, the TV's QR code and the accounts
 * are drawn apart (<x-fox>, .tvpair, .accounts).
 */
private fun onboardHtml(a: Auth, s: State, w: Words, tv: Boolean): String = stageHtml(a, s, w, tv) + langLink(w)

/** The sign-in screen's way to the other languages, before Settings can be reached (app.js langLink): each in itself. */
private fun langLink(w: Words) =
  """<p class="fine lang-link">""" + LANGS.filter { it != w.lang }.joinToString(" · ") { """<span class="link" data-lang="$it" lang="$it">${LANG_NAMES[it]}</span>""" } + "</p>"

private fun stageHtml(a: Auth, s: State, w: Words, tv: Boolean): String {
  val fox = "<x-fox></x-fox>"
  val err = if (a.error != null) """<div class="err-box">${esc(a.error)}</div>""" else ""
  fun wait(text: String) = """<div class="waiting"><span class="spin"></span>$text</div>"""
  // the other accounts on the list, to use one of them instead
  val others = s.accounts.filter { !it.current }
  val rest = if (others.isNotEmpty()) w.t("""<p class="fine">Or use another account:</p><div class="accounts">{}</div>""", "") else ""
  // or a sign-in sent from a device that's signed in, as a TV gets its own (tvModal)
  val from = """<button class="btn" type="button" data-from>${icon("monitor")}${w.t("Sign in from another device")}</button>"""
  val fromToo = if (tv) "" else w.t("""<p class="fine">Or <span class="link" data-from>get the sign-in from another device</span> with Foxhole, signed in to it.</p>""")
  val email = esc(a.email ?: w.t("your account"))
  val checking = w.t("""{}<h2>Waking up the fox…</h2><p>Getting the VPN token from your Mozilla account.</p>{}""", fox, wait(w.t("One moment")))
  // a TV: signed in from a phone or computer on its network (tvPanel)
  if (tv) when (a.stage) {
    "checking" -> return checking
    "choose" -> return w.t(
      """<h2>Sign in to your Mozilla account</h2>
        <p>Foxhole uses Firefox's free VPN, which comes with a <b>Mozilla account</b>. Sign in to yours from your phone or computer, with Foxhole on it:</p>
        {}{}""",
      err, tvPanel(s, w, true),
    )
    "expired" -> return w.t(
      """<h2>Sign in again</h2>
        <p>The sign-in to <b>{}</b> has ended. Sign in again from your phone or computer, with Foxhole on it:</p>
        {}<div class="buttons"><button class="btn" data-act="removeAccount" data-arg="{}">{}Remove it</button></div>{}""",
      email, tvPanel(s, w, true), esc(a.id), icon("logout"), rest,
    )
  }
  // a phone: Mozilla's sign-in page opens in the app itself, no Firefox needed
  when (a.stage) {
    "choose" -> return w.t(
      """{}<h2>Sign in to your Mozilla account</h2>
        <p>Foxhole uses Firefox's free VPN, which comes with a <b>Mozilla account</b>: the one Firefox signs in with. Sign in with yours, or make one: it's free.</p>
        {}
        <div class="buttons"><button class="btn primary" data-act="addAccount" data-arg="mozilla">{}Sign in</button>{}</div>
        <p class="fine">You sign in on Mozilla's own page. Foxhole keeps the sign-in on this phone, to get the VPN's token with.</p>{}""",
      fox, err, icon("user"), from, "",
    )
    "expired" -> return w.t(
      """{}<h2>Sign in again</h2>
        <p>The sign-in to <b>{}</b> has ended: signed out elsewhere, or expired.</p>
        <div class="buttons"><button class="btn primary" data-act="addAccount" data-arg="mozilla">{}Sign in again</button>
        <button class="btn" data-act="removeAccount" data-arg="{}">{}Remove it</button></div>{}""",
      fox, email, icon("user"), esc(a.id), icon("logout"), fromToo + rest,
    )
    // blocked here with no relay set (guardian.ts mozillaFetch): a relay gets the token through, and set, it's tried at once
    "offline" -> return when {
      a.blocked != null -> w.t(
        """{}<h2>Mozilla's VPN service is blocked here</h2>
          <p>It seems your government or internet provider blocks Mozilla's server for the VPN (<b>{}</b>), so Foxhole can't get the VPN's token for <b>{}</b>.</p>""",
        fox, esc(a.blocked), email,
      ) +
        "<p>" + w.t("A relay gets around it: a free script on your own Google account that asks Mozilla for Foxhole, from Google. It's made on a computer, then brought here:") + "</p>" +
        """<div class="buttons"><button class="btn primary" id="onboard-relay">${icon("relay")}${if (tv) w.t("Get it from your phone or computer") else w.t("Get it from your computer")}</button>
          <button class="btn" data-act="retrySignIn">${icon("refresh")}${w.t("Try again")}</button></div>
          ${wait(w.t("Trying again in a moment…"))}$rest"""
      // no internet (controller.js #netOff): it signs in by itself once it's back
      a.net != null -> {
        val cut = a.net == "cut"
        val how = if (tv) w.t("Check the TV's Wi-Fi or its cable.") else w.t("Turn on Wi-Fi or mobile data.")
        "$fox<h2>${if (cut) w.t("International internet looks cut off") else w.t("You're offline")}</h2>" +
          "<p>${if (cut) w.t("Your country's own sites open, but nothing abroad does, so Foxhole can't reach Mozilla for the VPN's token. It isn't your Wi-Fi, nor Foxhole.") else w.t("Foxhole can't reach the internet, so it can't get the VPN's token for <b>{}</b> yet. {}", email, how)}</p>" +
          """<div class="buttons"><button class="btn primary" data-act="retrySignIn">${icon("refresh")}${w.t("Try again")}</button></div>""" +
          wait(if (cut) w.t("Waiting for it to come back… Foxhole signs in by itself as soon as it does.") else w.t("Waiting for the internet… Foxhole signs in by itself as soon as you're back online.")) + rest
      }
      else -> w.t(
        """{}<h2>Can't reach Mozilla</h2>
        <p>Foxhole couldn't get the VPN's token for <b>{}</b>.</p>{}
        <div class="buttons"><button class="btn primary" data-act="retrySignIn">{}Try again</button></div>
        {}{}{}""",
        fox, email, err, icon("refresh"), wait(w.t("Trying again in a moment…")), "", rest,
      )
    }
    // checking, and the desktop's stages (Firefox's sign-in), which a phone's core hasn't
    else -> return checking
  }
}

/** The other accounts, to use one of them instead (.accounts): a tap on one puts it in use. */
@Composable
private fun Accounts(others: List<Account>) {
  Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
    for (x in others) AccountRow(x) { Client.fire("useAccount", x.id) }
  }
}

/** An account's row (app.js accountRow): its picture, its email and how it is, and its data left as a ring. */
@Composable
fun AccountRow(x: Account, remove: (() -> Unit)? = null, onClick: () -> Unit) {
  val p = LocalPalette.current
  val w = LocalWords.current
  val shape = RoundedCornerShape(14.dp)
  val left = x.usage?.let { if (it.unlimited) w.t("Unlimited") else w.t("{} left", it.left) } ?: ""
  val what = listOf(if (x.current) w.t("In use") else "", x.error ?: left, if (x.firefox) w.t("Firefox's sign-in") else "").filter { it.isNotEmpty() }.joinToString(" · ")
  Row(
    Modifier.fillMaxWidth()
      .then(if (x.current) Modifier.background(Color(0x14FF7A1A), shape).insetShadow(shape, 0.dp, 0.dp, 1.dp, Color(0x52FF7A1A)) else Modifier)
      .tap(14.dp, enabled = !x.current, pressed = 0.99f, onClick = onClick)
      .padding(start = 10.dp, end = 8.dp, top = 8.dp, bottom = 8.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(14.dp),
  ) {
    Avatar(x.email, 42.dp, 14.dp)
    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
      Line(x.email ?: if (x.firefox) w.t("Firefox's account") else w.t("Mozilla account"), baseText().css(14f, 700))
      if (what.isNotEmpty()) CssText(what, style = baseText().css(12.5f, color = p.ink3))
    }
    x.usage?.let { Gauge(it, Modifier.padding(horizontal = 4.dp)) }
    // its button signs it out of Foxhole (app.js accountRow, data-logout)
    if (remove != null) IconBtn(R.drawable.ic_logout, if (x.firefox) w.t("Stop using Firefox's sign-in (Firefox stays signed in)") else w.t("Sign out of this account"), size = 36.dp, onClick = remove)
  }
}

/** Data left as a ring (app.js gauge): the title bar's, small; its label, what's left this month. */
@Composable
fun Gauge(u: Usage, modifier: Modifier = Modifier, size: androidx.compose.ui.unit.Dp = 28.dp) {
  val p = LocalPalette.current
  val w = LocalWords.current
  val fraction = if (u.unlimited) 1f else u.fraction
  val shown by animateFloatAsState(fraction, tween(1400, easing = Out), label = "gauge")
  val label = if (u.unlimited) w.t("Unlimited data") else w.t("{} of {} left this month{}", u.left, u.max, if (u.reset != null) w.t(" · resets {}", u.reset) else "")
  Canvas(modifier.size(size).semantics { contentDescription = label }) {
    val k = this.size.width / 36f
    val sw = 3.4f * k
    val rad = 15f * k
    drawCircle(Color.White.copy(alpha = 0.08f), rad, style = Stroke(sw))
    if (shown > 0.001f) {
      val brush = if (p.unentitled) androidx.compose.ui.graphics.SolidColor(Color(0xFFE0384F)) else linear(135f, Color(0xFF2EF2B0), Color(0xFF45B6FF))
      drawArc(brush, -90f, 360f * shown, false, Offset(center.x - rad, center.y - rad), Size(2 * rad, 2 * rad), style = Stroke(sw, cap = StrokeCap.Round))
    }
  }
}
