package io.github.diercohen.foxhole.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import io.github.diercohen.foxhole.R
import kotlinx.coroutines.delay

// Shield (index.html #sheet-shield; app.js renderShield): the block lists, laid out as Windscribe's R.O.B.E.R.T.,
// YouTube's ads, and the user's own rules, under Manage custom rules.

/** What's typed in Shield's field, and whether its custom rules are open (the window's <details>): kept while it's shut. */
class ShieldDraft {
  var typed by mutableStateOf("")
  var open by mutableStateOf(false)
}

/** Each list's icon and name, in the core's order (app.js LISTS_SHOWN). */
private val LISTS_SHOWN = mapOf(
  "malware" to (R.drawable.ic_bug to "Malware"),
  "ads" to (R.drawable.ic_eye to "Ads and trackers"),
  "social" to (R.drawable.ic_share to "Social networks"),
  "porn" to (R.drawable.ic_eggplant to "Porn"),
  "gambling" to (R.drawable.ic_dice to "Gambling"),
  "clickbait" to (R.drawable.ic_hook to "Clickbait and fake news"),
  "vpns" to (R.drawable.ic_lock to "Other VPNs and proxies"),
  "crypto" to (R.drawable.ic_coin to "Crypto miners"),
)

/** The sheet (index.html #sheet-shield). */
@Composable
fun ColumnScope.Shield(s: State, nav: Nav) {
  val p = LocalPalette.current
  val w = LocalWords.current
  val tv = LocalTv.current
  val sh = s.shield
  val draft = nav.shield
  SheetHead(R.drawable.ic_shield, w.t("Shield"), w.t("Blocks ads, trackers, malware and more before they load."), nav)
  // a TV's remote starts on the first list's switch: the window's first press lands on the first control in view
  LaunchedEffect(nav.opened) {
    if (!tv) return@LaunchedEffect
    delay(150)
    runCatching { nav.shieldFirst.requestFocus() }
  }
  SheetBody {
    val key = nav.opened
    Group(0, key) {
      // Smart DNS's line is a computer's (the core sends none on a phone)
      // in every app: Android has no Proxy only (the window's line says how each mode does)
      Info(w.t("Shield blocks the sites on the lists you turn on, in every app."))
      // YouTube's ads (youtube.ts): in browsers trusting Foxhole's certificate; never a TV's
      if (!tv) {
        val yt = sh.youtube
        val (status, tone) = when {
          !yt -> w.t("Allowing") to null
          s.caOk != true -> w.t("Needs Foxhole's certificate") to p.amber
          else -> w.t("Blocking in Chrome, not in YouTube's app") to p.mint
        }
        Rows(Modifier.padding(bottom = 10.dp)) {
          ListRow(R.drawable.ic_play, w.t("YouTube ads"), status, tone, yt, line = false, trust = yt && s.caOk != true) {
            Client.fire("setYoutubeAds", !yt)
          }
        }
      }
      Rows {
        sh.lists.forEachIndexed { i, l ->
          val (ico, name) = LISTS_SHOWN[l.id] ?: return@forEachIndexed
          val (status, tone) = when {
            !l.on -> w.t("Allowing") to null
            l.state == "ready" -> w.t("Blocking") to p.mint
            l.state == "failed" -> w.t("Couldn't get the list: trying again") to p.amber
            else -> w.t("Getting the list…") to null
          }
          ListRow(
            ico, w.t(name), status, tone, l.on, line = i > 0,
            switch = if (i == 0) Modifier.focusRequester(nav.shieldFirst) else Modifier,
          ) { Client.fire("setBlockList", l.id, !l.on) }
        }
      }
    }
    Group(1, key, line = false) { Custom(s, nav, draft) }
  }
}

/** What Shield does (style.css .shield-info): the shield in mint, and the words. */
@Composable
private fun Info(text: String) {
  val p = LocalPalette.current
  val shape = RoundedCornerShape(16.dp)
  Row(
    Modifier.fillMaxWidth().background(Color.White.copy(alpha = 0.035f), shape).insetShadow(shape, 0.dp, 0.dp, 1.dp, p.line)
      .padding(horizontal = 14.dp, vertical = 12.dp),
    horizontalArrangement = Arrangement.spacedBy(12.dp),
  ) {
    Ico(R.drawable.ic_shield, Modifier.padding(top = 1.dp), size = 20.dp, tint = p.mint)
    CssText(text, Modifier.weight(1f), style = baseText().css(12.5f, 400, p.ink2, lineHeight = 1.5f))
  }
}

/** The lists' box (style.css .shield-lists): its rows, a line between each. */
@Composable
private fun Rows(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
  val p = LocalPalette.current
  val shape = RoundedCornerShape(18.dp)
  Column(modifier.fillMaxWidth().background(Color.White.copy(alpha = 0.025f), shape).insetShadow(shape, 0.dp, 0.dp, 1.dp, p.line), content = content)
}

/**
 * A list's row (style.css .shield-row): its icon in a dot (mint while it's on), its name and how it is, in `tone`;
 * `trust`, YouTube's Trust it, asking for the certificate again; and its switch.
 */
@Composable
private fun ListRow(
  icon: Int,
  name: String,
  status: String,
  tone: Color?,
  on: Boolean,
  line: Boolean,
  trust: Boolean = false,
  switch: Modifier = Modifier,
  onClick: () -> Unit,
) {
  val p = LocalPalette.current
  val w = LocalWords.current
  val ink by animateColorAsState(if (on) p.mint else p.ink3, tween(300), label = "dot")
  val back by animateColorAsState(if (on) p.mint.copy(alpha = 0.12f) else Color.White.copy(alpha = 0.06f), tween(300), label = "dot back")
  Row(
    Modifier.fillMaxWidth()
      .then(if (line) Modifier.drawBehind { drawLine(p.line, Offset(0f, 0.5.dp.toPx()), Offset(size.width, 0.5.dp.toPx()), 1.dp.toPx()) } else Modifier)
      .padding(horizontal = 14.dp, vertical = 11.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(14.dp),
  ) {
    Box(Modifier.size(36.dp).background(back, CircleShape), contentAlignment = Alignment.Center) { Ico(icon, tint = ink) }
    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
      CssText(name, style = baseText().css(13.5f, 650, p.ink))
      CssText(status, style = baseText().css(12f, 400, tone ?: p.ink3))
      if (trust) InlineLink(w.t("Trust it")) { Client.fire("setYoutubeAds", true) }
    }
    Switch(on, name, switch, onClick = onClick)
  }
}

/** A link in a line of words (style.css .link): a small grey pill, the words' size. */
@Composable
private fun InlineLink(text: String, onClick: () -> Unit) {
  val p = LocalPalette.current
  val shape = RoundedCornerShape(999.dp)
  CssText(
    text,
    Modifier.tap(999.dp, pressed = 0.97f, onClick = onClick)
      .background(Color.White.copy(alpha = 0.06f), shape).insetShadow(shape, 0.dp, 0.dp, 1.dp, p.line)
      .padding(horizontal = 9.dp, vertical = 1.dp),
    style = baseText().css(12f, 650, p.ink2),
    maxLines = 1,
  )
}

/** Manage custom rules (index.html #shield-custom): opened by its label; the field, Allow and Block, the rules. */
@Composable
private fun ColumnScope.Custom(s: State, nav: Nav, draft: ShieldDraft) {
  val p = LocalPalette.current
  val w = LocalWords.current
  val sh = s.shield
  val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
  val turn by animateFloatAsState(if (draft.open) 90f else 0f, tween(300, easing = Out), label = "chevron")
  Row(
    Modifier.fillMaxWidth().tap(10.dp, pressed = 1f, label = w.t("Manage custom rules")) { draft.open = !draft.open },
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(8.dp),
  ) {
    Ico(R.drawable.ic_sliders, tint = p.ink3)
    CssText(w.t("Manage custom rules"), style = baseText().css(14f, 680), maxLines = 1)
    if (sh.rules.isNotEmpty()) CssText("(${sh.rules.size})", Modifier.padding(start = 2.dp), style = baseText().css(12f, 600, p.ink3), maxLines = 1)
    Box(Modifier.weight(1f))
    // the chevron turns down as it opens (in Persian, from pointing left)
    Ico(R.drawable.ic_chevron, Modifier.graphicsLayer { scaleX = if (rtl) -1f else 1f; rotationZ = if (rtl) -turn else turn }, tint = p.ink3)
  }
  if (!draft.open) return
  fun add(via: String) = Client.scope.launchCatching {
    if (Client.act("addBlockRule", draft.typed, via) == true) draft.typed = ""
  }
  // what's under its label, as Chrome 131 and later lay it out (::details-content: a block, the label's 10 dp above it;
  // older ones leave out the gap): the form, the rules right under it, then the fine print
  Column {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
      Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        TextBox(draft.typed, { draft.typed = it }, "ads.example.com", Modifier.weight(1f), latin = true, ime = ImeAction.Done, onAction = { add("block") })
        Btn(w.t("Allow"), label = w.t("Let it through, whatever list has it")) { add("allow") }
        Btn(w.t("Block"), Modifier.focusRequester(nav.shieldAdd), icon = R.drawable.ic_plus, primary = true) { add("block") }
      }
      NoteLine(s.shieldNote)
    }
    RuleList(
      sh.rules, { it.match },
      w.t("<div class=\"empty\"><b>No rules yet</b>Block a site no list has, or allow one a list blocks.</div>"),
      nav.shieldAdd, "removeBlockRule",
    ) { r, mod ->
      val block = r.via == "block"
      RuleRow(mod, way = {
        Via(
          if (block) w.t("Block") else w.t("Allow"), !block, { Client.fire("toggleBlockRule", r.match) },
          ink = if (block) Color(0xFFFF9AAA) else null, tone = if (block) p.rose else null,
        )
      }) { RuleSite(r.match) }
    }
    CssText(
      w.t("A rule covers the site's subdomains, and the most specific one wins: block a site no list has, or allow one a list blocks. Changes apply to new connections."),
      Modifier.padding(top = 16.dp), style = baseText().css(12f, 400, p.ink3, lineHeight = 1.55f),
    )
  }
}
