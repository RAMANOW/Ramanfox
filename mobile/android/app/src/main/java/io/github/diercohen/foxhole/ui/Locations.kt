package io.github.diercohen.foxhole.ui

import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.clickable
import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.absolutePadding
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.platform.LocalContext
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import io.github.diercohen.foxhole.R
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// The Locations (index.html #sheet-locations; app.js renderList, rowHtml, reveal): a sheet the Location card opens,
// its search, the relay's row, the countries; and the relay's two dialogs, what it is (#relay-modal) and Mozilla
// blocked here (#blocked-modal).

/**
 * A row of the list: a location, or the relay not set up yet (`intro`: dimmed, and a tap says what it is); `here`:
 * whether its servers answer on this network (Model.kt Here).
 */
private data class Spot(val code: String, val name: String, val en: String, val locked: Boolean, val available: Boolean, val intro: Boolean = false, val here: Here? = null, val to: String? = null, val score: Int? = null)

/** The Locations sheet's content (style.css .locations: a phone's from the bottom, a TV's from the side, 420 wide). */
@Composable
fun ColumnScope.Locations(s: State, nav: Nav) {
  val w = LocalWords.current
  val p = LocalPalette.current
  val screen = LocalScreen.current
  val q = nav.search.trim().lowercase()
  val context = LocalContext.current
  remember { Favourites.init(context) } // Raman Fox 2.2.0: the stars (LocRow)
  // the relay first, set up or not; none on a TV (its apps don't trust relay mode's certificate: controller.js NO_RELAY)
  val relay = if (screen.tv) null
  else s.countries.firstOrNull { it.code == RELAY }?.let { Spot(it.code, it.name, it.en, it.locked, it.available) }
    ?: Spot(RELAY, w.t("Relay"), "Relay", locked = false, available = false, intro = true)
  val count = s.countries.count { it.code != RELAY && it.code != FASTEST }
  // then "Fastest here" (the core sends it after the relay), then the countries
  val all = listOfNotNull(relay) + s.countries.filter { it.code != RELAY }.map { Spot(it.code, it.name, it.en, it.locked, it.available, here = it.here, to = it.to, score = it.score) }
  val focus = LocalFocusManager.current
  val shown = all.filter { q.isEmpty() || it.name.lowercase().contains(q) || it.en.lowercase().contains(q) || it.code.lowercase() == q }
  // the line goes under the last of the relay and "Fastest here" shown, when countries follow
  val lastHead = shown.indexOfLast { it.code == RELAY || it.code == FASTEST }
  Column(
    Modifier.weight(1f).fillMaxWidth().windowInsetsPadding(WindowInsets.ime)
      .then(if (screen.phone) Modifier.padding(start = 8.dp, end = 8.dp, top = 18.dp, bottom = 10.dp) else Modifier.padding(start = 14.dp, end = 14.dp, top = 22.dp, bottom = 14.dp)),
  ) {
    // .loc-head: the title, the count at the end, the close button
    Row(Modifier.fillMaxWidth().padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically) {
      CssText(w.t("Locations"), style = baseText().css(18f, 750, spacing = if (LocalType.current.rtl) 0f else -0.015f), maxLines = 1)
      Spacer(Modifier.weight(1f).padding(horizontal = 5.dp))
      if (count > 0) {
        // once their servers are looked at (servercheck.ts), how many answer here (app.js locCount)
        val sv = s.servers
        val none = sv != null && sv.looked && !sv.checking && sv.ok == 0
        val said = when {
          sv?.checking == true -> w.t("Checking {}/{}…", sv.done, sv.total)
          sv?.looked == true -> when (sv.ok) {
            sv.of -> w.t("All {} work here", sv.of)
            0 -> w.t("None work here")
            else -> w.t("{} of {} work here", sv.ok, sv.of)
          }
          else -> w.t("{} countries", count)
        }
        CssText(said, style = baseText().css(12f, color = if (none) BlockedText else p.ink3), maxLines = 1)
        CheckBtn(sv?.checking == true)
      }
      IconBtn(R.drawable.ic_close, w.t("Close")) { nav.close() }
    }
    Search(nav)
    val list = rememberLazyListState()
    SortSeg(s, list)
    Reveal(s, shown, list)
    LazyColumn(
      Modifier.weight(1f).fillMaxWidth().fades().focusProperties { canFocus = false },
      state = list,
      contentPadding = PaddingValues(start = 4.dp, end = 4.dp, top = 6.dp, bottom = 10.dp),
    ) {
      val connect = { c: Spot ->
        focus.clearFocus() // the search's keyboard doesn't come back over what's next
        if (c.intro) nav.show(DialogId.RELAY_INTRO)
        else {
          nav.close() // the orb behind it shows the connecting
          Client.fire("connect", c.code)
        }
      }
      when {
        // the relay still goes: it's for when Mozilla can't be reached
        s.listError != null -> {
          if (relay != null) item { LocRow(relay, s) { connect(relay) } }
          item { Empty(w.t("{}<div class=\"empty\"><b>Couldn't load the locations</b>{}<br><button class=\"btn\" data-act=\"reloadList\">{}Try again</button></div>", "", esc(s.listError), ""), retry = true) }
        }
        s.countries.isEmpty() -> items(7) { Skeleton() }
        shown.isEmpty() -> item { Empty(w.t("<div class=\"empty\"><b>No country matches “{}”</b>Try a name like Germany, or a code like DE.</div>", esc(nav.search.trim())), retry = false) }
        else -> {
          // none of Firefox VPN's answers here: the relay, over the list (app.js noneNote); a TV has none
          val sv = s.servers
          if (sv != null && sv.looked && !sv.checking && sv.ok == 0 && sv.of > 0 && !screen.tv) item(key = "none") { NoneNote(s, nav) }
          itemsIndexed(shown, key = { _, c -> c.code }) { i, c ->
            if (c.code == FASTEST) FastestRow(c, s) { connect(c) } else LocRow(c, s) { connect(c) }
            if (i == lastHead && shown.size > i + 1) Sep()
          }
        }
      }
    }
    Tip()
  }
}

/** The list fades out over its top 10 and bottom 18 (style.css .list's mask). */
private fun Modifier.fades(): Modifier = graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }.drawWithContent {
  drawContent()
  val h = size.height
  if (h <= 0f) return@drawWithContent
  val top = (10.dp.toPx() / h).coerceAtMost(0.5f)
  val bottom = (1f - 18.dp.toPx() / h).coerceAtLeast(0.5f)
  drawRect(
    Brush.verticalGradient(0f to Color.Transparent, top to Color.Black, bottom to Color.Black, 1f to Color.Transparent),
    blendMode = BlendMode.DstIn,
  )
}

/**
 * The search (style.css .search): a field with its icon at the start. On a TV it's no field till OK, as the window's
 * is read-only till then (app.js typing): a field holds the keyboard's connection, and through it the keyboard takes
 * the remote's arrows, shown or not, so the remote would be stuck in it. OK puts the field in its place and the
 * keyboard up; once the keyboard's gone, or the field's left, it's back to what the remote moves through.
 */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
/** The search (style.css .search): what's typed stays as the sheet closes, as the window's field does. */
@Composable
private fun Search(nav: Nav) {
  val w = LocalWords.current
  val keyboard = LocalSoftwareKeyboardController.current
  Box(Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, top = 14.dp, bottom = 8.dp)) {
    TextBox(nav.search, { nav.search = it }, w.t("Search countries"), Modifier.fillMaxWidth(), icon = R.drawable.ic_search, ime = ImeAction.Search, onAction = { keyboard?.hide() })
  }
}

/**
 * Brings the country being connected to (then the one connected) into view (app.js reveal): at once as the sheet
 * opens, then smoothly, if it's under the list's faded edges.
 */
@Composable
private fun Reveal(s: State, shown: List<Spot>, list: LazyListState) {
  val code = s.connecting ?: s.active
  val first = remember { booleanArrayOf(true) }
  val d = LocalDensity.current.density
  val ready = s.countries.isNotEmpty() && s.listError == null
  LaunchedEffect(code, ready) {
    if (code == null || !ready) return@LaunchedEffect
    val at = shown.indexOfFirst { it.code == code }
    if (at < 0) return@LaunchedEffect
    delay(16) // laid out
    val info = list.layoutInfo
    val item = info.visibleItemsInfo.firstOrNull { it.index == at }
    val inView = item != null && item.offset >= info.viewportStartOffset + 10 * d && item.offset + item.size <= info.viewportEndOffset - 18 * d
    if (inView) return@LaunchedEffect
    val size = item?.size ?: info.visibleItemsInfo.firstOrNull()?.size ?: 0
    val by = -((info.viewportEndOffset - info.viewportStartOffset - size) / 2).toFloat()
    if (first[0]) {
      list.scrollToItem(at)
      list.scrollBy(by)
    } else {
      list.animateScrollToItem(at)
      list.animateScrollBy(by)
    }
    first[0] = false
  }
  LaunchedEffect(Unit) { delay(400); first[0] = false }
}

/**
 * A location's row (style.css .row): its flag, its name and code, its badges and the dot at its end; the one connected
 * lit in the phase's colors with a bar at its start, one being connected to with a spinner, one without servers dimmed.
 */
@Composable
private fun LocRow(c: Spot, s: State, onClick: () -> Unit) {
  val w = LocalWords.current
  val p = LocalPalette.current
  val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
  val active = c.code == s.active
  val connecting = c.code == s.connecting
  val off = !c.available && !c.locked
  val relay = c.code == RELAY
  val here = if (relay) null else c.here
  val blocked = here?.blocked == true && !active // its server doesn't answer on this network: dimmed, still there to try
  val shape = RoundedCornerShape(16.dp)
  val label = when {
    active -> w.t("Connected")
    c.intro -> w.t("What's Relay? Set it up")
    relay -> w.t("Browse through your own relay")
    blocked -> w.t("{} is blocked on this network · try it anyway", c.name)
    here?.ok == true && here.ms > 0 -> w.t("Connect to {} · it answers here in {} ms", c.name, here.ms)
    else -> w.t("Connect to {}", c.name)
  }
  Box(Modifier.padding(bottom = 3.dp).fillMaxWidth().graphicsLayer { alpha = if (off) 0.42f else if (blocked) 0.5f else 1f }) {
    Row(
      Modifier.fillMaxWidth().tap(16.dp, pressed = 0.985f, label = label, onClick = onClick)
        .then(
          if (active) Modifier.boxShadow(shape, 14.dp, 34.dp, (-18).dp, p.a1)
            .background(linear(if (rtl) 270f else 90f, mix(p.a1, 0.17f), Color.White.copy(alpha = 0.025f)), shape)
            .insetShadow(shape, 0.dp, 0.dp, 1.dp, mix(p.a1, 0.4f))
          else Modifier,
        )
        // the window's height (its name's and code's lines, 14 × 1.45 + 1 + 11 × 1.45, and 9 above and below): Compose
        // rounds each line up to a pixel, and the rows would come out taller, a little more each
        .height(55.25.dp)
        .absolutePadding(left = 10.dp, right = 12.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
      Flag(c.code, 36.dp, active = active)
      Column(Modifier.weight(1f)) {
        CssText(c.name, style = baseText().css(14f, 640), maxLines = 1, overflow = TextOverflow.Ellipsis)
        CssText(
          when {
            c.intro -> AnnotatedString(w.t("Not set up yet"))
            relay -> AnnotatedString(w.t("via Google · your Apps Script"))
            else -> codeLine(c.code, here, c.score, blocked, w, p.ink3, p.ink4, p.amber)
          },
          Modifier.padding(top = 1.dp),
          style = baseText().css(11f, color = p.ink3, spacing = if (LocalType.current.rtl) 0f else 0.08f), maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
      }
      Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
        for ((kind, text) in tiers(w, c)) Tier(text, kind)
      }
      // Raman Fox 2.2.0: a country's star, for the home screen's Locations card (Favourites.kt)
      if (!relay && !c.intro && c.code != FASTEST) {
        val favs by Favourites.favourites.collectAsState()
        StarBtn(c.code, c.name, c.code in favs)
      }
      Box(Modifier.width(14.dp), contentAlignment = Alignment.Center) { StateDot(active, connecting) }
    }
    // the bar at its start (.row.active::before)
    if (active) BarAtStart(RoundedCornerShape(3.dp))
  }
}

/** Soft red: a location blocked here, and none answering (style.css .here.no, #loc-count.none). */
/** What says a location is blocked here: its row, the Locations' head, the home screen's Location card (Home.kt). */
internal val BlockedText = Color(0xFFFF8A99)

/**
 * A country's code, then how quickly it answers here (plus smart server score 1–100 when measured),
 * or that it doesn't, or that it's being looked at (app.js rowHtml's .here).
 */
private fun codeLine(code: String, here: Here?, score: Int?, blocked: Boolean, w: Words, ink3: Color, ink4: Color, amber: Color): AnnotatedString = buildAnnotatedString {
  append(code)
  val (said, color) = when {
    here?.ok == true && here.ms > 0 -> w.t("{} ms", here.ms) to ink3
    blocked -> w.t("blocked here") to BlockedText
    here?.checking == true -> w.t("checking…") to ink4
    else -> return@buildAnnotatedString
  }
  // isolated (FSI … PDI, as style.css .here's unicode-bidi): "NL · 124 ms · ★95" in a right-to-left line too
  append("\u2068")
  withStyle(SpanStyle(color = ink4, letterSpacing = 0.em)) { append(" · ") }
  withStyle(SpanStyle(color = color, letterSpacing = 0.02.em)) { append(said) }
  if (here?.ok == true && score != null && score > 0) {
    val scoreColor = when {
      score >= 80 -> MintText
      score >= 50 -> amber
      else -> BlockedText
    }
    withStyle(SpanStyle(color = ink4, letterSpacing = 0.em)) { append(" · ") }
    withStyle(SpanStyle(color = scoreColor, fontWeight = FontWeight.SemiBold, letterSpacing = 0.02.em)) { append("★$score") }
  }
  append("\u2069")
}

/** The minute now, drawn again as it changes: what says how long ago a look was. */
@Composable
internal fun rememberMinute(): Long {
  val minute by androidx.compose.runtime.produceState(System.currentTimeMillis() / 60_000) {
    while (true) {
      delay(10_000)
      value = System.currentTimeMillis() / 60_000
    }
  }
  return minute
}

/** How long ago a look ended (`at`, ms since 1970), in words: nothing under a minute (app.js ago). */
internal fun ago(at: Long?, w: Words): String? {
  val min = if (at == null) 0L else (System.currentTimeMillis() - at) / 60_000
  return when {
    min < 1 -> null
    min < 60 -> w.t("{} min ago", min)
    else -> w.t("{} h ago", min / 60)
  }
}

/**
 * "Fastest here"'s line (app.js fastestLine; its row and the Location card): where it goes now, how quickly that answers
 * and its smart score; or that it's looking, or that none answers.
 */
internal fun fastestLine(c: Country?, s: State, w: Words): String {
  val to = s.country(c?.to)
  if (to == null) return when {
    c?.here?.checking == true -> w.t("checking…")
    c?.here?.blocked == true -> w.t("None work here")
    else -> w.t("The quickest location here")
  }
  val h = c?.here
  val ms = if (h?.ok == true && h.ms > 0) " · " + w.t("{} ms", h.ms) else ""
  val sc = if (h?.ok == true && (c.score ?: 0) > 0) " · ★${c.score}" else ""
  val age = ago(s.servers?.at, w)?.let { " · $it" } ?: ""
  // its flag (where: FlagText draws it), and isolated (FSI … PDI): "Netherlands · 124 ms · ★95" in a right-to-left line too
  return "${where(to)}\u2068$ms$sc$age\u2069"
}

/** "Fastest here"'s row (app.js fastestRow): lit while it's what's connected, its line where it goes. */
@Composable
private fun FastestRow(c: Spot, s: State, onClick: () -> Unit) {
  val w = LocalWords.current
  val p = LocalPalette.current
  val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
  rememberMinute()
  val picked = s.selected == FASTEST
  val active = picked && s.active != null
  val connecting = picked && s.busy && s.connecting != null
  val to = s.country(c.to)
  val shape = RoundedCornerShape(16.dp)
  val label = when {
    active -> w.t("Connected")
    to != null -> w.t("Connect to the quickest location here, now {}", to.name)
    else -> w.t("Connect to the quickest location here")
  }
  Box(Modifier.padding(bottom = 3.dp).fillMaxWidth()) {
    Row(
      Modifier.fillMaxWidth().tap(16.dp, pressed = 0.985f, label = label, onClick = onClick)
        .then(
          if (active) Modifier.boxShadow(shape, 14.dp, 34.dp, (-18).dp, p.a1)
            .background(linear(if (rtl) 270f else 90f, mix(p.a1, 0.17f), Color.White.copy(alpha = 0.025f)), shape)
            .insetShadow(shape, 0.dp, 0.dp, 1.dp, mix(p.a1, 0.4f))
          else Modifier,
        )
        .height(55.25.dp)
        .absolutePadding(left = 10.dp, right = 12.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
      Flag(FASTEST, 36.dp, active = active)
      Column(Modifier.weight(1f)) {
        CssText(c.name, style = baseText().css(14f, 640), maxLines = 1, overflow = TextOverflow.Ellipsis)
        FlagText(
          fastestLine(s.country(FASTEST), s, w),
          baseText().css(11f, color = if (c.here?.blocked == true) BlockedText else p.ink3, spacing = 0.02f), Modifier.padding(top = 1.dp),
        )
      }
      Box(Modifier.width(14.dp), contentAlignment = Alignment.Center) { StateDot(active, connecting) }
    }
    if (active) BarAtStart(RoundedCornerShape(3.dp))
  }
}

/** None of Firefox VPN's locations answers here (app.js noneNote, style.css .loc-note): the relay, its setup if there's none yet. */
@Composable
private fun NoneNote(s: State, nav: Nav) {
  val w = LocalWords.current
  val p = LocalPalette.current
  val set = s.settings.relay != null
  val shape = RoundedCornerShape(16.dp)
  val html = w.t(
    "<div class=\"loc-note\"><div><b>Firefox VPN is blocked on this network</b>None of its locations answer here. Relay goes through Google instead.</div><button class=\"btn\" data-go=\"{}\">{}</button></div>",
    if (set) "relay" else "setupRelay", if (set) w.t("Use Relay") else w.t("Set up Relay"),
  )
  val div = parseHtml(html).filterIsInstance<El>().firstOrNull { it.has("loc-note") }
  val text = div?.elements?.firstOrNull { it.tag == "div" }
  val head = text?.elements?.firstOrNull { it.tag == "b" }
  val rest = text?.kids?.filter { it !== head }?.joinToString("") { it.html() } ?: ""
  val button = div?.elements?.firstOrNull { it.tag == "button" }
  Row(
    Modifier.padding(start = 4.dp, end = 4.dp, top = 2.dp, bottom = 8.dp).fillMaxWidth()
      .background(linear(135f, Color(0x1AFF5A78), Color(0x1AD9930B)), shape)
      .insetShadow(shape, 0.dp, 0.dp, 1.dp, Color(0x38FF8A99))
      .padding(start = 14.dp, end = 12.dp, top = 11.dp, bottom = 11.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(12.dp),
  ) {
    Column(Modifier.weight(1f)) {
      CssText(plain(head?.inner ?: ""), Modifier.padding(bottom = 2.dp), style = baseText().css(13f, 700, Color(0xFFFFB3BD)))
      CssText(plain(rest).trim(), style = baseText().css(12f, color = p.ink3, lineHeight = 1.45f))
    }
    Btn(plain(button?.inner ?: "").trim(), height = 32.dp, padX = 12.dp, size = 12f, radius = 11.dp) {
      if (!set) return@Btn nav.show(DialogId.RELAY_INTRO)
      nav.close() // the orb behind it shows the connecting
      Client.fire("connect", RELAY)
    }
  }
}

/** How the list's sorted (index.html #loc-sort): the core sends it in that order (controller.js setSort). */
private val SORTS = listOf("free", "name", "speed")

/** The sort's switch under the search, as wide as it; a pick shows the list from its top, where the sort puts what's asked for. */
@Composable
private fun SortSeg(s: State, list: LazyListState) {
  val w = LocalWords.current
  val p = LocalPalette.current
  val scope = rememberCoroutineScope()
  val checking = s.servers?.checking == true
  Column(Modifier.fillMaxWidth()) {
  Seg(
    listOf(null to w.t("Free first"), null to w.t("A–Z"), null to w.t("Fastest")), SORTS.indexOf(s.settings.sort).coerceAtLeast(0),
    {
      Client.fire("setSort", SORTS[it])
      scope.launch { list.animateScrollToItem(0) }
    },
    Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, bottom = 6.dp),
    padX = 8.dp, padY = 6.dp, size = 12f, fill = true,
    thumb = linear(135f, p.mint, p.sky), thumbGlow = p.mint, pickedInk = Color(0xFF08100D), glowY = 6.dp, glowBlur = 18.dp,
  )
  Row(Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, bottom = 6.dp), horizontalArrangement = Arrangement.End) {
    Btn(if (checking) w.t("Testing servers…") else w.t("Test & sort all"), icon = R.drawable.ic_bolt, enabled = !checking) {
      Client.fire("setSort", "speed")
      Client.fire("checkServers", true)
      scope.launch { list.animateScrollToItem(0) }
    }
  }
  }
}

/** The look's button beside the count (index.html #loc-check): which locations answer here, looked at again now; its icon turns while it looks. */
@Composable
private fun CheckBtn(checking: Boolean) {
  val w = LocalWords.current
  val p = LocalPalette.current
  val clock = rememberSpinClock(on = checking) // turning while it checks, with Reduce Motion too
  Box(
    Modifier.size(38.dp).tap(12.dp, enabled = !checking, label = w.t("Check which locations work on this network")) { Client.fire("checkServers", true) },
    contentAlignment = Alignment.Center,
  ) {
    Ico(R.drawable.ic_refresh, Modifier.graphicsLayer { if (checking) rotationZ = 360f * cycle(clock.value, 1f) }, size = 15.dp, tint = p.ink3)
  }
}

/** .row.active::before: 3 wide, from 22% to 78% of the row's height, the phase's colors downward, glowing. */
@Composable
private fun androidx.compose.foundation.layout.BoxScope.BarAtStart(shape: RoundedCornerShape) {
  val p = LocalPalette.current
  Layout(
    content = { Box(Modifier.boxShadow(shape, 0.dp, 12.dp, 0.dp, p.a1).background(linear(180f, p.a1, p.a2), shape)) },
    modifier = Modifier.matchParentSize().padding(bottom = 3.dp),
  ) { m, c ->
    val h = c.maxHeight
    val top = (h * 0.22f).toInt()
    val bar = m[0].measure(Constraints.fixed(3.dp.roundToPx(), h - 2 * top))
    layout(c.maxWidth, h) { bar.placeRelative(0, top) }
  }
}

/** The row's badges (app.js rowHtml's tiers), their words as the language has them. */
private fun tiers(w: Words, c: Spot): List<Pair<TierKind, String>> {
  val html = when {
    c.code == RELAY -> w.t("<span class=\"tier relay\">relay</span>")
    !c.available && !c.locked -> w.t("<span class=\"tier none\">no servers</span>")
    c.locked -> w.t("<span class=\"tier paid\">paid</span><span class=\"tier free\">free</span>")
    else -> w.t("<span class=\"tier free\">free</span>")
  }
  return parseHtml(html).filterIsInstance<El>().map { e ->
    val kind = when {
      e.has("relay") -> TierKind.RELAY
      e.has("none") -> TierKind.NONE
      e.has("paid") -> TierKind.PAID
      else -> TierKind.FREE
    }
    kind to plain(e.inner)
  }
}

/** The dot at a row's end (.state-dot): grey; the one connected's lit and pulsing; one being connected to, a spinner. */
@Composable
private fun StateDot(active: Boolean, connecting: Boolean) {
  val p = LocalPalette.current
  val clock = LocalClock.current
  when {
    connecting -> Spinner(14.dp, p.a1, mix(p.a1, 0.25f))
    active -> Box(
      Modifier.size(9.dp).drawBehind {
        // pulse: 0 0 0 4px of the phase's color at 22%, and a 14px glow; at the half, 7px at 8%, and 20px
        val f = cycle(clock.value, 1.1f, alternate = true) { EaseInOut.transform(it) }
        val r = size.minDimension / 2
        val glow = (14f + 6f * f).dp.toPx()
        drawCircle(Brush.radialGradient(0f to mix(p.a1, 0.3f), 1f to Color.Transparent, center = center, radius = r + glow), r + glow)
        drawCircle(mix(p.a1, 0.22f - 0.14f * f), r + (4f + 3f * f).dp.toPx())
        drawCircle(p.a1, r)
      },
    )
    else -> Box(Modifier.size(9.dp).background(Color.White.copy(alpha = 0.12f), CircleShape))
  }
}

/**
 * The line between the relay and the countries (.list .sep): violet, faded at its ends. Its 8 above takes in the row's
 * 3 under it (CSS's margins collapse).
 */
@Composable
private fun Sep() {
  val c = Color(0x52F5C542)
  Box(
    Modifier.padding(start = 14.dp, end = 14.dp, top = 5.dp, bottom = 10.dp).fillMaxWidth().height(1.dp)
      .background(linear(90f, Stop(Color.Transparent), Stop(c, 0.22f), Stop(c, 0.78f), Stop(Color.Transparent))),
  )
}

/** A row while the list loads (.row.skeleton): a grey flag, and a bar of shimmer for the name (.skel). */
@Composable
private fun Skeleton() {
  val clock = LocalClock.current
  Row(
    Modifier.padding(bottom = 3.dp).fillMaxWidth().height(55.25.dp).absolutePadding(left = 10.dp, right = 12.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(12.dp),
  ) {
    Box(Modifier.size(36.dp).background(Color.White.copy(alpha = 0.06f), CircleShape))
    val shape = RoundedCornerShape(6.dp)
    Box(
      Modifier.width(119.dp).height(13.3.dp).drawWithContent {
        // shimmer: a band 200% wide, sliding left a whole width in 1.3s
        val t = cycle(clock.value, 1.3f)
        val wd = size.width
        val x0 = -2f * wd * t
        val dim = Color.White.copy(alpha = 0.05f)
        val lit = Color.White.copy(alpha = 0.16f)
        val brush = Brush.horizontalGradient(
          0f to dim, 0.5f to lit, 1f to dim,
          startX = x0, endX = x0 + 2f * wd, tileMode = androidx.compose.ui.graphics.TileMode.Repeated,
        )
        drawRoundRect(brush, cornerRadius = androidx.compose.ui.geometry.CornerRadius(6.dp.toPx()))
      },
    )
  }
}

/** No locations to show (.empty): what's wrong in bold, then why; Try again under a load that failed. */
@Composable
private fun Empty(html: String, retry: Boolean) {
  val p = LocalPalette.current
  val w = LocalWords.current
  val div = parseHtml(html).filterIsInstance<El>().firstOrNull { it.has("empty") } ?: return
  val head = div.elements.firstOrNull { it.tag == "b" }
  val button = div.elements.firstOrNull { it.tag == "button" }
  val rest = div.kids.filter { it !== head && it !== button && !(it is El && it.tag == "br") }.joinToString("") { it.html() }
  Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 30.dp), horizontalAlignment = Alignment.CenterHorizontally) {
    if (head != null) CssText(plain(head.inner), Modifier.padding(bottom = 4.dp), style = baseText().css(14f, 700, p.ink2).copy(textAlign = TextAlign.Center))
    CssText(plain(rest).trim(), style = baseText().css(14f, color = p.ink3).copy(textAlign = TextAlign.Center))
    if (retry) Btn(plain(button?.inner ?: w.t("Try again")).trim(), Modifier.padding(top = 14.dp), icon = R.drawable.ic_refresh) { Client.fire("reloadList") }
  }
}

/** The tip under the list (.tip): a twinkling spark, and why to pick a paid location; a short screen's is smaller. */
@Composable
private fun Tip() {
  val p = LocalPalette.current
  val w = LocalWords.current
  val clock = LocalClock.current
  val short = LocalScreen.current.short && !LocalScreen.current.phone
  val shape = RoundedCornerShape(18.dp)
  val html = w.t("Claude, ChatGPT, Gemini, Netflix, YouTube Music, Spotify and banks often block shared VPN IPs: pick a <b>paid</b> location for them. Foxhole made the paid servers <em>free</em> for you.")
  val em = if (p.unentitled) Color(0xFFFF8A99) else MintText
  val text = remember(html, p.ink2, em) { tipText(html, p.ink2, em) }
  Row(
    Modifier.padding(start = 4.dp, end = 4.dp, top = 6.dp).fillMaxWidth()
      .background(linear(135f, Color(0x1AED2024), Color(0x0FB3121A)), shape)
      .insetShadow(shape, 0.dp, 0.dp, 1.dp, Color(0x29ED2024))
      .padding(horizontal = if (short) 12.dp else 14.dp, vertical = if (short) 11.dp else 13.dp),
    horizontalArrangement = Arrangement.spacedBy(12.dp),
  ) {
    Ico(
      R.drawable.ic_spark,
      Modifier.padding(top = 1.dp).graphicsLayer {
        // twinkle: at the half, dimmer, smaller and turned
        val f = cycle(clock.value, 1.5f, alternate = true) { EaseInOut.transform(it) }
        alpha = 1f - 0.45f * f
        scaleX = 1f - 0.12f * f
        scaleY = scaleX
        rotationZ = 12f * f
      },
      tint = Color(0xFFFF8F91),
    )
    CssText(text, Modifier.weight(1f), style = baseText().css(if (short) 11.5f else 12f, color = p.ink3, lineHeight = 1.5f))
  }
}

/** The tip's words: <b> in the brighter ink, <em> upright in mint (.tip b, .tip em). */
private fun tipText(html: String, b: Color, em: Color): AnnotatedString = buildAnnotatedString {
  for (n in parseHtml(html)) when {
    n is El && n.tag == "b" -> withStyle(SpanStyle(fontWeight = FontWeight.Bold, color = b)) { append(plain(n.inner)) }
    n is El && n.tag == "em" -> withStyle(SpanStyle(fontWeight = FontWeight(650), color = em)) { append(plain(n.inner)) }
    else -> append(plain(n.html()))
  }
}

/**
 * Raman Fox 2.2.0: a location's star, on its own row's end (here and on the home screen): starred, it's a favourite,
 * first on the home screen's Locations card; tapped again, not. It doesn't connect (the row's own tap does).
 */
@Composable
internal fun StarBtn(code: String, name: String, on: Boolean) {
  val w = LocalWords.current
  val p = LocalPalette.current
  Box(
    Modifier.size(34.dp).tap(999.dp, pressed = 0.9f, label = if (on) w.t("Remove {} from favourites", name) else w.t("Add {} to favourites", name)) { Favourites.toggle(code) },
    contentAlignment = Alignment.Center,
  ) { Ico(if (on) R.drawable.ic_star_fill else R.drawable.ic_star, size = 18.dp, tint = if (on) Kurdistan.gold else p.ink3) }
}
