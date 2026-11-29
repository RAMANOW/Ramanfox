package io.github.diercohen.foxhole.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import io.github.diercohen.foxhole.R

// The other dialogs (phase 8): the update and its notes, no internet, Firefox's VPN not turned on, data running low, a
// notice (or the news), and a relay's test as it's brought here (app.js showNotes, startUpdate, renderOffline,
// renderEntitled, renderAccounts' low, renderNotice, renderNews, renderRelayTest). Most open as the state says.

/** What the notice dialog says (#notice-modal): a notice's, or the news's (`news`, said once its OK's pressed). */
@Immutable
data class Alert(val kind: String?, val title: String, val text: String, val news: String? = null) {
  /** Motion reduced by itself (app.js renderMotion): said seen once its OK or Settings is pressed. */
  val motion get() = kind == "motion"

  /** An account's (signed in, or already on the list): its OK asks for the newest state (app.js accountNotice). */
  val account get() = news == null && kind != "relay" && !motion
}

/** The notice's OK, or Back (app.js noticeClose): the news said seen; after an account's, the newest state asked for. */
fun closeNotice(nav: Nav) {
  nav.hide(DialogId.NOTICE)
  val a = nav.alert ?: return
  a.news?.let { Client.fire("newsShown", it) }
  if (a.motion) Client.fire("motionNoticeSeen")
  if (a.account) Client.scope.launchCatching { Client.refresh() }
}

/** The dialogs that open as the state says (the window's render functions for them). */
@Composable
fun AlertsFromState(s: State, nav: Nav) {
  val w = LocalWords.current
  // a notice, once for each (renderNotice): the news waits for the next start; a sign-in from another device is done
  LaunchedEffect(s.notice?.id) {
    val n = s.notice ?: return@LaunchedEffect
    if (nav.alert?.motion == true && DialogId.NOTICE in nav.dialogs) nav.motionSaid = false // in its place: it comes again after
    nav.alert = Alert(n.kind, n.title, n.text)
    nav.show(DialogId.NOTICE)
    nav.hide(DialogId.TV_WAIT)
  }
  // the news from Foxhole's developer (renderNews), till its OK
  LaunchedEffect(s.news) {
    val n = s.news ?: return@LaunchedEffect
    if (nav.alert?.news == n && DialogId.NOTICE in nav.dialogs) return@LaunchedEffect
    if (nav.alert?.motion == true && DialogId.NOTICE in nav.dialogs) nav.motionSaid = false
    nav.alert = Alert("news", w.t("News from Foxhole"), n, news = n)
    nav.show(DialogId.NOTICE)
  }
  // motion reduced by itself (renderMotion): once nothing else is in the dialog, till its OK (not again for a state
  // still on its way from before the core heard it: motionSaid, till the core's notice is gone)
  val noticeOpen = DialogId.NOTICE in nav.dialogs
  LaunchedEffect(s.motion?.notice, noticeOpen) {
    if (s.motion?.notice == null) nav.motionSaid = false
    if (s.motion?.notice == null || noticeOpen || nav.motionSaid) return@LaunchedEffect
    nav.motionSaid = true
    nav.alert = Alert("motion", "", "") // its words as it's drawn (NoticeDialog), in the language then
    nav.show(DialogId.NOTICE)
  }
  // a post of Foxhole's news, by itself (app.js renderPosts): signed in, with nothing else on screen or under way, Reduce
  // Motion's own notice said first (the device not looked at yet: it may follow), and so for a moment, as the window
  // waits out its opening. A post closed here isn't brought up again by a state from before the core knew.
  val up = s.posts?.popup?.takeIf { it.id !in nav.postsClosed }
  val calm = s.signedIn && !s.busy && !s.restoring && nav.top == null && s.motion.let { m -> m == null || (m.notice == null && (m.device || m.chosen != null)) }
  LaunchedEffect(up?.id, up?.lang, calm) {
    if (up == null || !calm) return@LaunchedEffect
    delay(900)
    nav.showPost(up)
  }
  // no internet: open while a connect waits for it
  LaunchedEffect(s.offline != null) {
    if (s.offline != null) nav.show(DialogId.OFFLINE) else nav.hide(DialogId.OFFLINE)
  }
  // Firefox's VPN not turned on: again each time the core asks (a connect tried)
  LaunchedEffect(s.entitled == false, s.unentitledAsk) {
    if (s.entitled == false) nav.show(DialogId.UNENTITLED) else nav.hide(DialogId.UNENTITLED)
  }
  // data running low: once for each account and amount
  LaunchedEffect(s.low) {
    val low = s.low ?: return@LaunchedEffect nav.hide(DialogId.LOW)
    val key = "${low.email} ${low.left}"
    if (nav.lowShown != key) nav.show(DialogId.LOW)
    nav.lowShown = key
  }
  // a relay's test as it's brought here (from another device, imported, or set up): behind a notice, till its OK. The
  // relay's wait goes as it shows, whichever of the two the state brought first (WaitFor's count may come after): a
  // relay's here, and its "Getting a code…" would stay over the test.
  val r = s.relayTest
  val test = r != null && !r.closed && r.via in setOf("wizard", "device", "import") && DialogId.NOTICE !in nav.dialogs
  LaunchedEffect(test) {
    if (!test) return@LaunchedEffect nav.hide(DialogId.RELAY_TEST)
    nav.hide(DialogId.RELAY_WAIT)
    nav.show(DialogId.RELAY_TEST)
  }
}

/** `v`, or what it last was: a dialog keeps what it said while it goes (its state gone with it), as the window's does. */
@Composable
fun <T> lastOf(v: T?): T? {
  val last = remember { arrayOfNulls<Any>(1) }
  if (v != null) last[0] = v
  @Suppress("UNCHECKED_CAST")
  return last[0] as T?
}

/** Two buttons side by side, as wide as each other (.modal .actions .btn: flex 1). */
@Composable
private fun Actions(content: @Composable (Modifier) -> Unit) {
  Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) { content(Modifier.weight(1f)) }
}

/** A dialog's line (.modal p): centered. */
@Composable
private fun Para(text: String, modifier: Modifier = Modifier) {
  CssText(text, modifier, style = blockText(BlockLook.DIALOG, null).copy(textAlign = TextAlign.Center))
}

// ── The update ─────────────────────────────────────────────────────────────────────────────

/** A new version's changelog (#notes-modal): each version's notes, newest first; Later, or the button that gets it. */
@Composable
fun ColumnScope.NotesDialog(s: State, nav: Nav, first: FocusRequester) {
  val w = LocalWords.current
  val up = lastOf(s.update) ?: return
  LockOrb(R.drawable.ic_up)
  Title(w.t("Foxhole {} is out", up.version), BlockLook.DIALOG)
  val notes = up.notes.orEmpty()
  if (notes.any { it.blocks.isNotEmpty() }) Notes(notes)
  else Rich(w.t("""<p>See what's new on the <span class="link" data-open="releases">download page</span>.</p>"""), Modifier.fillMaxWidth(), style = blockText(BlockLook.DIALOG, null), onTap = { t -> t.open?.let(Client::open) })
  // Raman Fox: no line for Foxhole's Telegram channel under the update's notes
  Actions { m ->
    Btn(w.t("Later"), m) { nav.hide(DialogId.NOTES) }
    Btn(if (up.auto) w.t("Update now") else w.t("Download"), m.focusRequester(first), primary = true) {
      nav.hide(DialogId.NOTES)
      if (up.auto) nav.startUpdate() else Client.open("releases")
    }
  }
}

/**
 * The notes (style.css .notes): left to right in Persian too, as GitHub has them; as tall as 340 dp or half the screen,
 * scrolling past that.
 */
@Composable
private fun Notes(notes: List<Notes>) {
  val p = LocalPalette.current
  val screen = LocalScreen.current
  val many = notes.size > 1
  val body = baseText().css(13.5f, 400, p.ink2, lineHeight = 1.55f).copy(textAlign = TextAlign.Left, textDirection = TextDirection.Ltr)
  val scroll = rememberScrollState()
  CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
    Column(
      Modifier.fillMaxWidth().heightIn(max = minOf(340.dp, screen.h / 2)).remoteScrolls(scroll).scrolls(scroll).padding(end = 6.dp),
    ) {
      var firstOne = true
      for (n in notes) {
        if (many) {
          NoteLine("<b>${esc(n.version)}</b>", body.merge(TextStyle(fontSize = baseText().css(13f).fontSize)), if (firstOne) 0 else 14, p.ink)
          firstOne = false
        }
        for (b in n.blocks) {
          NoteBlock(b, body, if (firstOne) 0 else if (b.kind == "h") 10 else 6)
          firstOne = false
        }
      }
    }
  }
}

/**
 * A TV's remote stops on words that scroll (#notes-body's tabindex), its Up and Down scrolling them till their end;
 * `always`: on ones that don't, too (a post's: the remote starts on its words, not on a button that opens a site).
 * `stops`: the controls in the words (a post's links, its video: Parts.kt Stops, which the words provide). Down goes to
 * the next of them once it's in view, Up to the one before, and on from it the same way; where the next isn't in view
 * yet the words take the remote back and scroll on. Without this the remote never got to them: Compose's search
 * doesn't go from a box it's on to what's in the box, and Down went from the words straight to the dialog's buttons.
 */
@Composable
fun Modifier.remoteScrolls(scroll: ScrollState, always: Boolean = false, stops: Stops? = null): Modifier {
  val tv = LocalTv.current
  val scope = rememberCoroutineScope()
  val source = remember { MutableInteractionSource() }
  val focused by source.collectIsFocusedAsState()
  val step = with(LocalDensity.current) { 120.dp.toPx() }
  val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
  val own = remember { FocusRequester() }
  val box = remember { arrayOfNulls<LayoutCoordinates>(1) }
  val past = remember(stops) { intArrayOf(0) } // how many of its controls the remote has gone by, on its way down
  if (!tv || (scroll.maxValue == 0 && !always)) return this
  return onGloballyPositioned { box[0] = it }
    .onKeyEvent { e ->
      if (e.type != KeyEventType.KeyDown) return@onKeyEvent false
      val down = when (e.key) {
        Key.DirectionDown -> true
        Key.DirectionUp -> false
        else -> return@onKeyEvent false
      }
      val inside = stopsInOrder(stops, rtl)
      val on = inside.indexOfFirst { it.focused }
      if (!focused && on < 0) return@onKeyEvent false
      if (on >= 0) past[0] = if (down) on + 1 else on
      val next = inside.getOrNull(if (down) past[0] else past[0] - 1)
      if (next != null && inView(next.at, box[0])) {
        next.focus.requestFocus()
        return@onKeyEvent true
      }
      if (if (down) scroll.value >= scroll.maxValue else scroll.value <= 0) return@onKeyEvent false // their end: the remote goes on
      if (on >= 0) own.requestFocus() // the words take it back, and scroll on
      scope.launch { scroll.animateScrollBy(if (down) step else -step) }
      true
    }
    .focusRequester(own)
    .focusable(interactionSource = source)
    .drawWithContent {
      drawContent()
      if (focused) focusRing(8.dp)
    }
}

/** The words' controls as they're read: down the words, and along a line the way the words run. */
private fun stopsInOrder(stops: Stops?, rtl: Boolean): List<Stops.Stop> {
  val there = stops?.all.orEmpty().filter { it.at?.isAttached == true }
  return there.sortedWith(compareBy({ it.at!!.positionInRoot().y }, { it.at!!.positionInRoot().x * if (rtl) -1 else 1 }))
}

/** Whether a control of the words is where the remote can go to it: half of it inside the words' box (of the box, where it's the taller). */
private fun inView(at: LayoutCoordinates?, box: LayoutCoordinates?): Boolean {
  if (at == null || !at.isAttached) return false
  if (box == null || !box.isAttached) return true
  val top = at.positionInRoot().y
  val boxTop = box.positionInRoot().y
  val seen = minOf(top + at.size.height, boxTop + box.size.height) - maxOf(top, boxTop)
  return seen >= minOf(at.size.height, box.size.height) / 2f
}

/**
 * A block of words (update.ts Block): a heading (in `head`'s type), a code block (left to right, whichever way the
 * rest runs), a list's item or a paragraph, in `body`'s type, `top` dp under what's before it; a link in it goes to
 * `open`, its words breaking across lines with the rest where `wrapLinks` (a post's). A post's picture or video isn't
 * words: News.kt draws those.
 */
@Composable
fun NoteBlock(b: Block, body: TextStyle, top: Int, head: TextStyle = body, wrapLinks: Boolean = false, open: (String) -> Unit = Client::open) {
  val p = LocalPalette.current
  val html = b.spans.joinToString("") { noteSpan(it) }
  val tap = { t: Tap -> t.open?.let(open) ?: Unit }
  when (b.kind) {
    "h" -> NoteLine("<b>$html</b>", head, top, p.ink, wrapLinks, tap)
    "pre" -> CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
      Box(Modifier.padding(top = top.dp).fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(Color.White.copy(alpha = 0.06f)).padding(horizontal = 10.dp, vertical = 8.dp)) {
        Rich(
          html, style = body.copy(fontFamily = Mono, fontSize = baseText().css(13f).fontSize, textAlign = TextAlign.Left, textDirection = TextDirection.Ltr),
          bold = p.ink, onTap = tap,
        )
      }
    }
    "li" -> Row(Modifier.padding(top = top.dp).padding(start = em(b.depth * 1.1f, body))) {
      CssText(b.mark, Modifier.widthIn(min = em(0.65f, body)), style = body.copy(color = p.ink3))
      Box(Modifier.width(em(0.45f, body)))
      Rich(html, Modifier.weight(1f), style = body, bold = p.ink, wrapLinks = wrapLinks, onTap = tap)
    }
    "img", "video" -> {}
    else -> Rich(html, Modifier.padding(top = top.dp).padding(start = em(b.depth * 1.1f, body)), style = body, bold = p.ink, wrapLinks = wrapLinks, onTap = tap)
  }
}

/** `f` em of `style`'s size, in dp. */
@Composable
private fun em(f: Float, style: TextStyle) = with(LocalDensity.current) { (style.fontSize * f).toDp() }

/** A heading of the notes (.notes h3, h4): bold, white; a link in it goes to `onTap`. */
@Composable
private fun NoteLine(html: String, style: TextStyle, top: Int, ink: Color, wrapLinks: Boolean = false, onTap: (Tap) -> Unit = {}) {
  Rich(html, Modifier.padding(top = top.dp), style = style, bold = ink, wrapLinks = wrapLinks, onTap = onTap)
}

/** A run of the notes' text (app.js noteSpan): code, bold, italic, struck through; a link into the repo opens it. */
private fun noteSpan(s: Span): String {
  var h = esc(s.text)
  if (s.code) h = "<code>$h</code>"
  if (s.b) h = "<b>$h</b>"
  if (s.i) h = "<i>$h</i>"
  if (s.s) h = "<s>$h</s>"
  return if (s.href != null) """<span class="link" data-open="${esc(s.href)}">$h</span>""" else h
}

/**
 * The update's downloaded (#update-modal, as a phone has it): Android's installer asks, and Foxhole closes while it
 * does; why it didn't go in last time, if it didn't.
 */
@Composable
fun ColumnScope.UpdateDialog(s: State, nav: Nav) {
  val w = LocalWords.current
  LockOrb(R.drawable.ic_up)
  Title(w.t("The update is downloaded"), BlockLook.DIALOG)
  val err = lastOf(s.update)?.error
  Para(if (err != null) w.t("It didn't install: {}.", err) else w.t("Android asks you to install it. Foxhole closes while it does, and the VPN with it: open Foxhole again after."))
  Actions { m ->
    Btn(w.t("Later"), m) { nav.hide(DialogId.UPDATE) }
    // Android's installer asks first: the dialog goes, to come back if the user says no there
    Btn(w.t("Install"), m, primary = true) {
      nav.hide(DialogId.UPDATE)
      Client.fire("restartToUpdate")
    }
  }
}

// ── No internet ────────────────────────────────────────────────────────────────────────────

/** The offline dialog's orb (style.css #offline-modal .lock-orb): amber. */
private val AMBER_ORB = listOf(Color(0xFFFFE08A), Color(0xFFFFC14D), Color(0xFFFF9F1A))

/**
 * No internet (#offline-modal): a connect waits for it, and goes on by itself once it's back (or Iran's international
 * internet is cut); Try again, Cancel, or Connect anyway.
 */
@Composable
fun ColumnScope.OfflineDialog(s: State, first: FocusRequester) {
  val w = LocalWords.current
  val p = LocalPalette.current
  val tv = LocalTv.current
  val o = lastOf(s.offline) ?: return
  LockOrb(R.drawable.ic_wifi_off, colors = listOf(AMBER_ORB[0], p.amber, AMBER_ORB[2]))
  val cut = o.why == "cut"
  Title(if (cut) w.t("International internet looks cut off") else w.t("You're offline"), BlockLook.DIALOG)
  val how = if (tv) w.t("Check the TV's Wi-Fi or its cable.") else w.t("Turn on Wi-Fi or mobile data.")
  Para(if (cut) w.t("Your country's own sites open, but nothing abroad does, so the VPN can't connect. It isn't your Wi-Fi, nor Foxhole.") else w.t("Foxhole can't reach the internet. {}", how))
  val c = s.country(o.code)
  val where = if (c == null) "" else if (c.code == RELAY) w.t("your relay") else where(c)
  val still = if (cut) (if (o.tries > 0) w.t("Still cut off.") else w.t("Waiting for it to come back…")) else if (o.tries > 0) w.t("Still offline.") else w.t("Waiting for the internet…")
  val then = if (cut) {
    if (where.isNotEmpty()) w.t("Foxhole connects to {} as soon as it's back.", where) else w.t("Foxhole connects as soon as it's back.")
  } else if (where.isNotEmpty()) w.t("Foxhole connects to {} as soon as you're back online.", where) else w.t("Foxhole connects as soon as you're back online.")
  // .waiting: centered, its words from the start; the spinner amber
  Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
    Spinner(color = p.amber)
    FlagText(if (o.checking) w.t("Checking…") else "$still $then", baseText().css(13f, 400, p.ink3), maxLines = Int.MAX_VALUE)
  }
  Actions { m ->
    Btn(w.t("Cancel"), m) { Client.fire("cancelOffline") }
    // OK (Enter) tries again
    Btn(w.t("Try again"), m.focusRequester(first), icon = R.drawable.ic_refresh, primary = true, enabled = !o.checking) { Client.fire("retryOffline") }
  }
  LinkPill(w.t("Connect anyway")) { Client.fire("connectAnyway") }
}

/** Counts the offline dialog's Try again's that found it still offline, while it's open: each one more shakes it. */
@Composable
fun offlineShakes(s: State): Int {
  var count by remember { mutableIntStateOf(0) }
  var tries by remember { mutableStateOf<Int?>(null) }
  val now = s.offline?.tries
  LaunchedEffect(now) {
    val was = tries
    if (now != null && was != null && now > was) count++
    tries = now
  }
  return count
}

// ── Firefox's VPN not turned on ─────────────────────────────────────────────────────────────

/** The account in use hasn't turned on Firefox's VPN (#unentitled-modal): how to, in Firefox, and Check again. */
@Composable
fun ColumnScope.UnentitledDialog(s: State, nav: Nav) {
  val w = LocalWords.current
  val p = LocalPalette.current
  var checking by remember { mutableStateOf(false) }
  Title(w.t("Turn on Firefox's VPN"), BlockLook.DIALOG)
  val who = """<b id="unentitled-email"></b>"""
  val html = w.t("""<b id="unentitled-email"></b> can't use the VPN yet. It's free, but each account turns it on once, in Firefox signed in to it: click the <b>VPN</b> button in Firefox's toolbar, then <b>Get started</b>.""")
    .replace(who, "<b>${esc(s.email ?: w.t("This account"))}</b>")
  Rich(html, Modifier.fillMaxWidth(), style = blockText(BlockLook.DIALOG, null).copy(textAlign = TextAlign.Center), bold = p.ink)
  // .howto: 240 dp or 70% wide, rounded, a shadow under it
  BoxWithConstraints(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
    val shape = RoundedCornerShape(14.dp)
    Image(
      painterResource(R.drawable.firefox_vpn),
      w.t("Firefox's VPN panel, opened from the VPN button at the toolbar's right, with its Get started button"),
      Modifier.width(minOf(240.dp, maxWidth * 0.7f)).boxShadow(shape, 10.dp, 40.dp, 0.dp, Color.Black.copy(alpha = 0.5f)).clip(shape),
      contentScale = ContentScale.FillWidth,
    )
  }
  Actions { m ->
    Btn(w.t("Close"), m) { nav.hide(DialogId.UNENTITLED) }
    Btn(w.t("Check again"), m, icon = R.drawable.ic_check, primary = true, enabled = !checking) {
      checking = true
      Client.scope.launchCatching {
        try {
          Client.act("checkEntitled")
        } finally {
          checking = false
        }
      }
    }
  }
}

// ── Data running low ───────────────────────────────────────────────────────────────────────

/** Data's running low (#low-modal): the other accounts to switch to, or Add account; Later says it's seen. */
@Composable
fun ColumnScope.LowDialog(s: State, nav: Nav) {
  val w = LocalWords.current
  val tv = LocalTv.current
  val low = lastOf(s.low)
  LockOrb(R.drawable.ic_user)
  Title(w.t("Data is running low"), BlockLook.DIALOG)
  if (low != null) Para(w.t("{} has {} left this month. Switch to another account, or add one, to carry on without a break.", low.email ?: w.t("This account"), low.left))
  val others = s.accounts.filter { !it.current }
  if (others.isNotEmpty()) Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
    for (a in others) AccountRow(a) {
      nav.hide(DialogId.LOW)
      Client.fire("useAccount", a.id)
    }
  }
  Actions { m ->
    Btn(w.t("Later"), m) {
      nav.hide(DialogId.LOW)
      Client.fire("dismissLow")
    }
    // a TV waits for a sign-in from another device; else the choice
    Btn(w.t("Add account"), m, icon = R.drawable.ic_plus, primary = true) {
      nav.hide(DialogId.LOW)
      nav.show(if (tv) DialogId.TV_WAIT else DialogId.ADD)
    }
  }
}

// ── A notice, or the news ───────────────────────────────────────────────────────────────────

/** A notice (#notice-modal): an account's (signed in, signed out), a relay's (in its purple), or the news; and OK. */
@Composable
fun ColumnScope.NoticeDialog(nav: Nav, first: FocusRequester) {
  val w = LocalWords.current
  val a = nav.alert ?: return
  val relay = a.kind == "relay"
  LockOrb(
    when {
      relay -> R.drawable.ic_relay
      a.news != null || a.motion -> R.drawable.ic_spark
      a.kind == "signedOut" -> R.drawable.ic_logout
      else -> R.drawable.ic_user
    },
    relay = relay,
  )
  Title(if (a.motion) w.t("Motion reduced") else a.title, BlockLook.DIALOG)
  Para(if (a.motion) w.t("Motion and animations have been reduced for your device. You can turn them back on in Settings > Reduce Motion.") else a.text)
  Actions { m ->
    if (a.motion) Btn(w.t("Settings"), m) { closeNotice(nav).also { nav.open(SheetId.SETTINGS) } }
    Btn(w.t("OK"), m.focusRequester(first), primary = true, relay = relay) { closeNotice(nav) }
  }
}

// ── A relay's test ─────────────────────────────────────────────────────────────────────────

/**
 * A relay's test as it's brought here (#relaytest-modal): where it came from, its steps as they go, and what it found;
 * Check again, and Done. A phone or TV can't update an old script: that's done on a computer, and sent here again.
 */
@Composable
fun ColumnScope.RelayTestDialog(s: State, first: FocusRequester) {
  val w = LocalWords.current
  val p = LocalPalette.current
  val r = lastOf(s.relayTest) ?: return
  // the orb in the test's tone: mint's glow once it works, amber or rose if it doesn't quite
  when (r.tone) {
    "warn" -> LockOrb(R.drawable.ic_relay, colors = listOf(AMBER_ORB[0], p.amber, AMBER_ORB[2]))
    "error" -> LockOrb(R.drawable.ic_relay, colors = listOf(Color(0xFFFF8A9B), p.rose, Color(0xFFD9364A)))
    "ok" -> LockOrb(R.drawable.ic_relay, relay = true, glow = p.mint)
    else -> LockOrb(R.drawable.ic_relay, relay = true, pulse = true)
  }
  Title(if (r.tone != null) w.tr(r.title) ?: "" else w.t("Checking your relay…"), BlockLook.DIALOG)
  Para(
    when (r.via) {
      "device" -> if (r.from != null) w.t("Your VPN relay came from {}. First, Foxhole checks that it works, and how steadily.", r.from)
      else w.t("Your VPN relay came from another device. First, Foxhole checks that it works, and how steadily.")
      "import" -> w.t("Your VPN relay came with the settings you imported. First, Foxhole checks that it works, and how steadily.")
      else -> w.t("Your VPN relay is set up. First, Foxhole checks that it works, and how steadily.")
    },
  )
  // #relaytest-modal .relay-steps: in a faint box, as wide as the dialog
  val shape = RoundedCornerShape(18.dp)
  RelaySteps(
    r,
    Modifier.padding(vertical = 2.dp).background(Color.White.copy(alpha = 0.035f), shape).insetShadow(shape, 0.dp, 0.dp, 1.dp, p.line)
      .padding(horizontal = 14.dp, vertical = 12.dp),
  )
  val text = when {
    r.tone == null -> ""
    r.old -> w.t("Update the script on a computer (Settings → VPN relay → Update the script step by step), then send the relay here again.")
    else -> w.tr(r.text) ?: ""
  }
  if (text.isNotEmpty()) Para(text)
  Actions { m ->
    // an old script: its update's the way on (a check again would find it as old)
    if (r.tone != null && r.tone != "ok" && !r.old) Btn(w.t("Check again"), m, icon = R.drawable.ic_refresh) {
      Client.fire("checkRelay", s.settings.relay?.deploymentId ?: "", "", r.via)
    }
    Btn(if (r.tone != null) w.t("Done") else w.t("Close"), m.focusRequester(first), primary = true) { Client.fire("closeRelayTest") }
  }
}
