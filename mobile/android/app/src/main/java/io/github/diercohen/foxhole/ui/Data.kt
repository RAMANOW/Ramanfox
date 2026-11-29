package io.github.diercohen.foxhole.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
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
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import io.github.diercohen.foxhole.R
import kotlinx.coroutines.delay
import org.json.JSONObject

// The Data sheet (index.html #sheet-data, app.js drawData): the month's data left, and the sites that spent the VPN's,
// asked of the core every 2 s while it's open (controller.js traffic), as the counts climb while sites load.

/** A site in the list (controller.js traffic): its VPN data, and what can be done with it. */
@Immutable
data class SiteUse(val site: String, val vpn: Double, val size: String, val rule: String?, val stuck: Boolean, val hidden: Boolean)

/**
 * The core's answer: Usage monitor ("on", "paused" till Foxhole restarts, "off" for good), since when, what went
 * direct, whether "Send direct" makes sense, how many are hidden, the sites (none, not on).
 */
@Immutable
data class Traffic(val counting: String, val since: String, val direct: String, val canSend: Boolean, val hidden: Int, val sites: List<SiteUse>) {
  val on get() = counting == "on"

  companion object {
    fun of(o: JSONObject) = Traffic(
      o.optString("counting", "on"),
      o.optString("since"),
      o.optString("direct"),
      o.optBoolean("canSend"),
      o.optInt("hidden"),
      o.optJSONArray("sites")?.let { a ->
        (0 until a.length()).mapNotNull { i -> a.optJSONObject(i) }.map {
          SiteUse(it.optString("site"), it.optDouble("vpn", 0.0), it.optString("size"), it.str("rule"), it.optBoolean("stuck"), it.optBoolean("hidden"))
        }
      } ?: emptyList(),
    )
  }
}

/** The sheet. */
@Composable
fun ColumnScope.Data(s: State, nav: Nav) {
  val p = LocalPalette.current
  val w = LocalWords.current
  SheetHead(R.drawable.ic_chart, w.t("Data"), w.t("This month's VPN data, and the sites that spend it."), nav)
  // the switch is off each time the sheet opens; `ask` asks again at once, after a change (nav.counted: Count's dialog's)
  var showHidden by remember(nav.opened) { mutableStateOf(false) }
  var ask by remember { mutableIntStateOf(0) }
  var tf by remember(nav.opened) { mutableStateOf<Traffic?>(null) }
  LaunchedEffect(nav.opened, showHidden, ask, nav.counted) {
    while (true) {
      runCatching { (Client.act("traffic", showHidden) as? JSONObject)?.let { tf = Traffic.of(it) } }
      delay(2000)
    }
  }
  fun then(name: String, vararg args: Any?) = Client.scope.launchCatching {
    Client.act(name, *args)
    ask++
  }
  SheetBody {
    val key = nav.opened
    val u = s.usage
    // ── what's left, and how fast it goes
    Group(0, key) {
      Left(
        when {
          u == null -> w.t("Not known yet <small>till connected</small>")
          u.unlimited -> w.t("Unlimited")
          else -> w.t("{} left <small>of {}{}</small>", esc(u.left), esc(u.max), if (u.reset != null) w.t(" · resets {}", esc(u.reset)) else "")
        },
      )
      val pace = when {
        u?.runsOut != null && tf?.on == false -> w.t("At this rate it runs out around {}.", u.runsOut) // no list below
        u?.runsOut != null -> w.t("At this rate it runs out around {}: send big sites direct below.", u.runsOut)
        u?.reset != null -> w.t("At this rate it lasts till it resets.")
        else -> ""
      }
      // an empty hint is still there, as the window's empty div: the group's gap stays
      if (pace.isEmpty()) Spacer(Modifier) else CssText(pace, style = baseText().css(12.5f, 400, if (u?.runsOut != null) p.amber else p.ink3))
    }
    // ── the sites, while they're counted
    if (tf?.on != false) Group(1, key) {
      Label(w.t("Through the VPN"), tf?.let { w.t("since {}", w.tr(it.since) ?: it.since) } ?: "")
      val t = tf
      if (t != null) {
        if (t.sites.isEmpty()) Empty(w.t("""<div class="empty"><b>Nothing through the VPN yet</b>Sites show here as they load.</div>"""), Modifier.padding(top = 10.dp))
        else Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
          val top = t.sites.first().vpn.takeIf { it > 0 } ?: 1.0
          for (x in t.sites) SiteRow(x, top, t.canSend, direct = { then("addRule", x.site) }, hide = { then("hideSite", x.site, !x.hidden) })
        }
      }
      if (t == null || t.direct.isEmpty()) Spacer(Modifier) else Hint(w.t("Direct this month: {}, none of it the VPN's data.", t.direct))
    }
    // ── the hidden ones, when there are
    if (tf?.on == true && (tf!!.hidden > 0 || showHidden)) Group(2, key) {
      SwitchLine(
        { IconLabel(R.drawable.ic_eye, w.t("Show hidden sites")) },
        w.t("Hidden: {}", tf!!.hidden), showHidden, w.t("Show hidden sites"),
      ) { showHidden = !showHidden }
    }
    // ── Usage monitor: off asks till when (CountDialog), on is at once
    tf?.let { t ->
      Group(3, key) {
        SwitchLine(
          { IconLabel(R.drawable.ic_chart, w.t("Usage monitor")) },
          when (t.counting) {
            "on" -> page("Which sites spend the VPN's data, kept on this computer for the month.")
            "paused" -> w.t("Paused till Foxhole restarts.")
            else -> w.t("Off: Foxhole keeps no list of the sites.")
          },
          t.on, w.t("Usage monitor"),
        ) { if (t.on) nav.show(DialogId.COUNT) else then("setCounting", "on") }
      }
    }
    // .fine: under the groups, 16 px down; the list's, so not while it's not counted
    if (tf?.on != false) CssText(
      page("Counted by Foxhole on this computer, the sites' own data only. Your other devices on this account spend the same month's data."),
      Modifier.padding(top = 16.dp),
      style = baseText().css(12f, 400, p.ink3, lineHeight = 1.55f),
    )
  }
}

/** The data left (style.css .data-left): big, what's in its <small> small and grey. */
@Composable
private fun Left(html: String) {
  val p = LocalPalette.current
  val m = Regex("(.*?)<small>(.*?)</small>(.*)", RegexOption.DOT_MATCHES_ALL).find(html)
  val text = buildAnnotatedString {
    if (m == null) append(plain(html))
    else {
      append(plain(m.groupValues[1]))
      withStyle(SpanStyle(fontSize = 13.sp, fontWeight = FontWeight(500), color = p.ink3, letterSpacing = 0.em)) { append(plain(m.groupValues[2])) }
      append(plain(m.groupValues[3]))
    }
  }
  CssText(text, style = baseText().css(22f, 700, p.ink).copy(letterSpacing = (-0.01).em))
}

/**
 * A site (style.css .site-row): its name, a bar of its share of the biggest, its size, Send direct (or why not), and
 * hide it. A phone's columns are narrower (the window's max-width 520 px). A hidden one's faint, but for its button.
 * Laid out as in English in Persian too, as most sites' names are Latin ([dir="rtl"] .site-row).
 */
@Composable
private fun SiteRow(x: SiteUse, top: Double, canSend: Boolean, direct: () -> Unit, hide: () -> Unit) = CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
  val p = LocalPalette.current
  val w = LocalWords.current
  val phone = LocalScreen.current.phone
  val shape = RoundedCornerShape(14.dp)
  val faint = if (x.hidden) 0.45f else 1f
  Row(
    Modifier.fillMaxWidth().heightIn(min = 46.dp).background(Color.White.copy(alpha = 0.035f), shape).insetShadow(shape, 0.dp, 0.dp, 1.dp, p.line)
      .padding(start = if (phone) 12.dp else 14.dp, end = 8.dp, top = 8.dp, bottom = 8.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(if (phone) 8.dp else 10.dp),
  ) {
    CssText(
      x.site, Modifier.weight(1f).alpha(faint),
      style = baseText().css(13f, 400, p.ink).copy(fontFamily = Mono, textDirection = TextDirection.Ltr, textAlign = TextAlign.Left),
      maxLines = 1, overflow = TextOverflow.Ellipsis,
    )
    val share = maxOf(3, Math.round(x.vpn / top * 100).toInt()).coerceAtMost(100) / 100f
    Box(Modifier.width(if (phone) 40.dp else 90.dp).height(6.dp).alpha(faint).clip(RoundedCornerShape(3.dp)).background(Color.White.copy(alpha = 0.06f))) {
      Box(Modifier.fillMaxHeight().fillMaxWidth(share).align(Alignment.CenterStart).clip(RoundedCornerShape(3.dp)).background(Brush.horizontalGradient(listOf(p.mint, p.sky))))
    }
    CssText(
      x.size, Modifier.width(if (phone) 56.dp else 64.dp).alpha(faint),
      style = baseText().css(12.5f, 400, p.ink2).merge(TextStyle(fontFeatureSettings = "tnum", textAlign = TextAlign.End)), maxLines = 1,
    )
    // Send direct, or a word on why not: the bars line up either way
    Box(Modifier.width(if (phone) 100.dp else 112.dp).alpha(faint), contentAlignment = Alignment.CenterEnd) {
      when {
        x.rule == "direct" -> Tag(plain(w.t("""<span class="tag-direct">Direct now</span>""")))
        canSend && x.rule == null && !x.stuck -> {
          val html = w.t("""<button class="btn" data-direct="{}" title="New connections to it skip the VPN">Send direct</button>""", esc(x.site))
          val b = findEl(html) { it.tag == "button" }
          Btn(plain(html), height = 30.dp, padX = 12.dp, size = 12.5f, radius = 10.dp, label = b?.get("title") ?: plain(html), onClick = direct)
        }
        x.stuck -> Tag(w.t("Blocked here"))
      }
    }
    IconBtn(
      if (x.hidden) R.drawable.ic_eye else R.drawable.ic_eye_off,
      if (x.hidden) w.t("Show it in this list again") else w.t("Hide it from this list"),
      size = 32.dp, onClick = hide,
    )
  }
}

/** A word in the action's place (style.css .site-row .tag-direct): amber. */
@Composable
private fun Tag(text: String) {
  CssText(text, Modifier.padding(horizontal = 6.dp), style = baseText().css(12f, 400, LocalPalette.current.amber), maxLines = 1)
}

/**
 * Usage monitor turned off (#count-modal): till Foxhole restarts, or always, which forgets the month's list too;
 * Keep it on, as Back, leaves it on.
 */
@Composable
fun ColumnScope.CountDialog(nav: Nav) {
  val w = LocalWords.current
  val text = blockText(BlockLook.DIALOG, null).copy(textAlign = TextAlign.Center)
  fun off(how: String) {
    nav.hide(DialogId.COUNT)
    Client.scope.launchCatching {
      Client.act("setCounting", how)
      nav.counted++
    }
  }
  LockOrb(R.drawable.ic_chart)
  Title(w.t("Turn off the usage monitor?"), BlockLook.DIALOG)
  CssText(page("Foxhole stops counting which sites spend the VPN's data on this computer. Data left still shows: it's Mozilla's own count."), style = text)
  CssText(w.t("Always also forgets this month's list. You can turn it back on here any time."), style = text)
  WrapActions(
    { Btn(w.t("Till Foxhole restarts"), it) { off("paused") } },
    { Btn(w.t("Always"), it, primary = true) { off("off") } },
  )
  LinkPill(w.t("Keep it on")) { nav.hide(DialogId.COUNT) }
}
