package io.github.diercohen.foxhole.ui

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.runtime.CompositionLocalProvider
import androidx.core.content.ContextCompat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import io.github.diercohen.foxhole.R
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// Settings (index.html #sheet-settings; app.js renderSettings, renderNet, renderDisguise, renderAccounts): the proxy,
// sharing it, the disguise, the VPN relay and its certificate, the accounts, and About.

/** On this network: hidden in the window for now (index.html #net-group, since 58fe932). */
const val SHOW_NET = false

/** What's typed in Settings' fields: it stays till it's saved, as the window's inputs; a change from elsewhere shows. */
class SettingsDraft {
  var port by mutableStateOf("")
  var username by mutableStateOf("")
  var password by mutableStateOf("")
  var reveal by mutableStateOf(false)
  var code by mutableStateOf("")
  var shake by mutableIntStateOf(0)
  var disguiseError by mutableStateOf<String?>(null)
  var relayId by mutableStateOf("")
  var relayKey by mutableStateOf("")
  var keyReveal by mutableStateOf(false)
  var idFocused = false
  var keyFocused = false
  var keySaved = false // the key field still shows the key it saved, having had focus: emptied once it's left

  /** The relay's test whose answer the fields were typed over since (it's shown no more), as app.js relayHidden. */
  var relayHidden by mutableIntStateOf(0)

  /** Check's own answer, where there was nothing to test (app.js relayInline). */
  var relayInline by mutableStateOf<Note?>(null)

  /** The relay's fields save themselves when typing stops (app.js relayTimer). */
  var relayTimer: Job? = null

  /** The account the sign-out's asked about (app.js askLogout). */
  var logout by mutableStateOf<String?>(null)
}

/** A Deployment ID, from itself or the web app's URL (app.js deploymentId); null if it's neither. */
fun deploymentId(text: String): String? {
  val t = text.trim()
  if (t.startsWith("https://", ignoreCase = true) && !t.contains("/macros/s/")) {
    val host = Regex("""^https://([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)(?::443)?(/[^?#\s]*)?$""", RegexOption.IGNORE_CASE).matchEntire(t)
    if (host != null && !Regex("""^[\d.]+$""").matches(host.groupValues[1])) {
      val path = host.groupValues[2].ifEmpty { "/" }
      return "https://${host.groupValues[1].lowercase()}$path"
    }
    return null
  }
  val id = (Regex("""/macros/s/([\w-]+)""").find(t)?.groupValues?.get(1) ?: t).trim()
  return id.takeIf { Regex("""^[\w-]{20,}$""").matches(it) }
}

/** The device as the window's texts name it (app.js DEVICE). */
@Composable
fun deviceWord(): String = if (LocalTv.current) LocalWords.current.t("TV") else LocalWords.current.t("phone")

/** Words of the window's page itself, written for a computer: a phone's say "this phone" (app.js setPlatform). */
@Composable
fun page(key: String): String {
  val w = LocalWords.current
  return w.t(key).replace(w.t("this computer"), w.t("this {}", deviceWord()))
}

/** The first element in `html` that `pick` picks, depth first. */
fun findEl(html: String, pick: (El) -> Boolean): El? {
  fun walk(nodes: List<Node>): El? {
    for (n in nodes) if (n is El) {
      if (pick(n)) return n
      walk(n.kids)?.let { return it }
    }
    return null
  }
  return walk(parseHtml(html))
}

/** The sheet (index.html #sheet-settings). */
@Composable
fun ColumnScope.Settings(s: State, nav: Nav) {
  val w = LocalWords.current
  val tv = LocalTv.current
  val d = nav.settings
  SheetHead(R.drawable.ic_sliders, w.t("Settings"), w.t("The proxy, sharing it, and your account."), nav)
  // typed values stay until saved; a change from elsewhere (a save) shows here
  LaunchedEffect(s.settings.port) { d.port = s.settings.port.toString() }
  LaunchedEffect(s.settings.username) { d.username = s.settings.username }
  LaunchedEffect(s.settings.password) { d.password = s.settings.password }
  LaunchedEffect(s.settings.relay?.deploymentId) { d.relayId = s.settings.relay?.deploymentId ?: "" }
  LaunchedEffect(s.disguise) { d.disguiseError = null }
  SheetBody {
    val key = nav.opened
    var i = 0
    Group(i++, key) {
      IconLabel(R.drawable.ic_globe, w.t("Language"))
      Seg(
        LANGS.map { null to LANG_NAMES.getValue(it) },
        LANGS.indexOf(s.settings.lang ?: DEFAULT_LANG),
        { Client.fire("setLang", LANGS[it]) },
        padX = 16.dp, padY = 7.dp, size = 12.5f,
        families = LANGS.map { if (it == "en") null else familyFor(it) }, // فارسی and Русский in their own fonts, as the window's
      )
    }
    s.motion?.let { m -> Group(i++, key) { ReduceMotion(m) } }
    Group(i++, key) { RegionPresetSection(s) }
    CollapsibleGroup(i++, key, R.drawable.ic_sliders, w.t("Appearance & Theme"), defaultOpen = false) { AppearanceSection(s) }
    CollapsibleGroup(i++, key, R.drawable.ic_shield, w.t("Anti-DPI & Fragmentation"), defaultOpen = true) { AntiDpiSection(s) }
    CollapsibleGroup(i++, key, R.drawable.ic_wifi, w.t("Operator profile"), defaultOpen = false) { OperatorSection(s) }
    CollapsibleGroup(i++, key, R.drawable.ic_relay, w.t("Outbound"), defaultOpen = false) { OutboundSection(s) }
    CollapsibleGroup(i++, key, R.drawable.ic_bolt, w.t("Speed test"), defaultOpen = false) { SpeedTestSection(s) }
    CollapsibleGroup(i++, key, R.drawable.ic_lock, w.t("Failover & Stability"), defaultOpen = false) {
      FailoverSection(s)
      StabilitySection(s)
    }
    CollapsibleGroup(i++, key, R.drawable.ic_bug, w.t("Diagnostics & Live Logs"), defaultOpen = false) {
      PostConnectSection(s)
      DiagnosticsSection(s)
      LiveLogViewer()
    }
    if (SHOW_NET && !tv) Group(i++, key) { Net(s) }
    val share = s.settings.share
    Group(i++, key, line = false, bottom = 0.dp) { AppsProxy(s) } // Raman Fox: off by default
    Group(i++, key, line = false, bottom = 0.dp) { Share(s) }
    if (share || s.settings.appsProxy) Group(i++, key, line = false, bottom = 0.dp) { Port(d) }
    if (share || s.settings.appsProxy) Group(i++, key) { Login(d) }
    if (!tv) Group(i++, key) { Disguise(s, d) }
    RelayZone(Modifier.groupRise(i++, key)) {
      Group(0, key, line = false, rise = false) { RelayForm(s, nav, d) }
      if (!tv && (s.settings.relay != null || s.caOk == true)) {
        val edge = Color(0x29F5C542)
        Box(Modifier.fillMaxWidth().drawBehind { drawLine(edge, Offset(0f, 0.5.dp.toPx()), Offset(size.width, 0.5.dp.toPx()), 1.dp.toPx()) })
        Group(0, key, line = false, rise = false) { Cert(s) }
      }
    }
    NoteLine(s.settingsNote)
    Group(i++, key) { Accounts(s, nav, d) }
    s.posts?.let { n -> Group(i++, key) { NewsCard(n, nav) } }
    // Raman Fox: Foxhole's Telegram channel card (Channel) isn't shown: its news and versions are Foxhole's
    Group(i, key, line = false) { About(s, nav) }
  }
}

/** A group's label with its icon (style.css .label, .label .i), and what follows it (a badge). */
@Composable
fun IconLabel(icon: Int, text: String, tint: Color = LocalPalette.current.ink3, after: @Composable () -> Unit = {}) {
  Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    Ico(icon, tint = tint)
    CssText(text, Modifier.weight(1f, fill = false), style = baseText().css(14f, 680), maxLines = 1)
    after()
  }
}

/** Reduce Motion (index.html #motion-group, app.js renderMotion): on or off from now on, whatever the device or Android say. */
@Composable
private fun ReduceMotion(m: MotionState) {
  val w = LocalWords.current
  val on = Motion.still
  val none = w.t("no 3D fox, blur or particles; only quick fades, and a spinner while you wait.")
  val hint = when {
    !on -> w.t("Turn on for less motion: {}", none)
    m.chosen == null && m.why == "device" -> w.t("On for this {}'s graphics: {}", deviceWord(), none)
    m.chosen == null && m.why == "system" -> w.t("On as your system asks for less motion: {}", none)
    else -> w.t("Less motion: {}", none)
  }
  SwitchLine({ IconLabel(R.drawable.ic_spark, w.t("Reduce Motion")) }, hint, on, w.t("Reduce Motion")) { Client.fire("setReduceMotion", !on) }
}

/** A label and its hint beside a switch (style.css .row-line). */
@Composable
fun SwitchLine(label: @Composable () -> Unit, hint: String, on: Boolean, name: String, onClick: () -> Unit) {
  Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
      label()
      Hint(hint)
    }
    Switch(on, name, onClick = onClick)
  }
}

/** A selectable chip matching ChipBtn's pill styling, tinted with the active phase accent when selected. */
@Composable
private fun ChoiceChip(text: String, picked: Boolean, onClick: () -> Unit) {
  val p = LocalPalette.current
  val shape = RoundedCornerShape(999.dp)
  Row(
    Modifier.height(30.dp).tap(999.dp, pressed = 0.97f, label = text, onClick = onClick)
      .background(if (picked) mix(p.a1, 0.22f) else Color.White.copy(alpha = 0.05f), shape)
      .insetShadow(shape, 0.dp, 0.dp, 1.dp, if (picked) mix(p.a1, 0.55f) else p.line)
      .padding(horizontal = 12.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    CssText(text, style = baseText().css(12f, if (picked) 700 else 600, if (picked) p.ink else p.ink2, lineHeight = 1.2f), maxLines = 1)
  }
}

/** A subtle status card inside Settings for network check and live DPI diagnostic results. */
@Composable
private fun InfoBox(toneColor: Color, content: @Composable ColumnScope.() -> Unit) {
  val shape = RoundedCornerShape(14.dp)
  Column(
    Modifier.fillMaxWidth()
      .background(Color.White.copy(alpha = 0.04f), shape)
      .insetShadow(shape, 0.dp, 0.dp, 1.dp, toneColor.copy(alpha = 0.35f))
      .padding(horizontal = 12.dp, vertical = 10.dp),
    verticalArrangement = Arrangement.spacedBy(4.dp),
    content = content,
  )
}

private val REGION_PRESETS = listOf("ir", "ir-strict", "ru", "cn", "free")
private val THEMES = listOf("classic", "amoled", "ocean", "purple")

/** Clean collapsible settings section so the Settings sheet stays tidy and fast to navigate. */
@Composable
private fun CollapsibleGroup(
  index: Int,
  key: Int,
  icon: Int,
  title: String,
  defaultOpen: Boolean = false,
  content: @Composable ColumnScope.() -> Unit,
) {
  var open by remember(key) { mutableStateOf(defaultOpen) }
  val p = LocalPalette.current
  Group(index, key) {
    Row(
      Modifier.fillMaxWidth().tap(10.dp, pressed = 0.98f, label = title) { open = !open }.padding(vertical = 2.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.SpaceBetween,
    ) {
      IconLabel(icon, title)
      CssText(if (open) "▴" else "▾", style = baseText().css(14f, 700, p.ink3, lineHeight = 1.2f))
    }
    if (open) {
      Column(Modifier.fillMaxWidth().padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp), content = content)
    }
  }
}

/** Hiddify-style one-tap Region Presets (Iran, Iran Emergency, Russia, China, Free / Direct). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ColumnScope.RegionPresetSection(s: State) {
  val w = LocalWords.current
  val cur = s.settings.regionPreset
  IconLabel(R.drawable.ic_globe, w.t("Region preset"))
  Hint(w.t("One-tap optimal Anti-DPI, Smart Split Tunneling, and stability preset for your country."))
  val labels = mapOf(
    "ir" to w.t("Iran"),
    "ir-strict" to w.t("Iran (Emergency)"),
    "ru" to w.t("Russia"),
    "cn" to w.t("China"),
    "free" to w.t("Free / Direct"),
  )
  FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
    for (id in REGION_PRESETS) {
      ChoiceChip(labels.getValue(id), picked = cur == id) { Client.fire("applyRegionPreset", id) }
    }
  }
}

/** Selectable color themes (Classic, AMOLED, Ocean, Midnight Purple) + Home live speed bar switch. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ColumnScope.AppearanceSection(s: State) {
  val w = LocalWords.current
  val theme = s.settings.theme
  val labels = mapOf(
    "classic" to w.t("Classic"),
    "amoled" to w.t("AMOLED Black"),
    "ocean" to w.t("Ocean"),
    "purple" to w.t("Midnight Purple"),
  )
  Key(w.t("Color theme"))
  FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
    for (id in THEMES) {
      ChoiceChip(labels.getValue(id), picked = theme == id) { Client.fire("setTheme", id) }
    }
  }
  val bar = s.settings.showSpeedBar
  SwitchLine(
    { IconLabel(R.drawable.ic_bolt, w.t("Live speed bar on Home")) },
    w.t("Show real-time download/upload speed, session traffic, and speed sparkline on Home."),
    bar,
    w.t("Live speed bar on Home"),
  ) { Client.fire("setShowSpeedBar", !bar) }
}

/** Hiddify-style Live Log Viewer with level filter chips, refresh, copy, and clear. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ColumnScope.LiveLogViewer() {
  val w = LocalWords.current
  val p = LocalPalette.current
  var filter by remember { mutableStateOf("all") }
  var lines by remember { mutableStateOf<List<String>>(emptyList()) }
  fun reload() {
    Client.scope.launchCatching {
      val res = Client.act("logs")
      if (res is org.json.JSONArray) {
        lines = List(res.length()) { res.optString(it) }
      }
    }
  }
  LaunchedEffect(Unit) { reload() }
  Key(w.t("Live logs"), Modifier.padding(top = 6.dp))
  val filters = listOf("all" to w.t("All"), "dpi" to w.t("Anti-DPI"), "err" to w.t("Errors"))
  FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
    for ((id, lbl) in filters) ChoiceChip(lbl, picked = filter == id) { filter = id }
  }
  val shown = remember(lines, filter) {
    lines.filter { l ->
      when (filter) {
        "dpi" -> l.contains("anti-dpi", true) || l.contains("smart-ai", true) || l.contains("fragment", true) || l.contains("clean-ip", true) || l.contains("dpi", true) || l.contains("ping:", true)
        "err" -> l.contains("error", true) || l.contains("fail", true) || l.contains("blocked", true) || l.contains("watchdog", true)
        else -> true
      }
    }.takeLast(35)
  }
  InfoBox(p.ink3) {
    val text = if (shown.isEmpty()) w.t("No matching log entries.") else shown.joinToString("\n")
    CssText(text, style = baseText().css(11f, 400, p.ink2, lineHeight = 1.35f).copy(fontFamily = Mono), maxLines = 18)
  }
  RowBtns {
    Btn(w.t("Refresh"), icon = R.drawable.ic_refresh) { reload() }
    Btn(w.t("Copy logs"), icon = R.drawable.ic_copy) { Client.fire("copyLogs") }
    Btn(w.t("Clear logs"), icon = R.drawable.ic_close) {
      Client.scope.launchCatching {
        Client.act("clearLogs")
        lines = emptyList()
      }
    }
  }
}

private val OUTBOUND_MODES = listOf("mozilla", "shadowsocks", "chain")

/** Task 2: Outbound mode selector (Mozilla / Shadowsocks / Chain), ss:// import (paste & QR), and per-hop exit IP test. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ColumnScope.OutboundSection(s: State) {
  val w = LocalWords.current
  val p = LocalPalette.current
  val tv = LocalTv.current
  val ctx = LocalContext.current
  val mode = s.settings.outboundMode
  val ss = s.settings.shadowsocks
  var ssInput by remember { mutableStateOf("") }
  var scanning by remember { mutableStateOf(false) }
  var qrErr by remember { mutableStateOf<String?>(null) }
  val askCam = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
    if (ok) scanning = true else qrErr = w.t("Camera permission denied. Paste the ss:// link instead.")
  }

  val modeLabels = mapOf(
    "mozilla" to w.t("Mozilla only"),
    "shadowsocks" to w.t("Shadowsocks only"),
    "chain" to w.t("Chain (SS → Mozilla)"),
  )
  Key(w.t("Outbound mode"))
  FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
    for (id in OUTBOUND_MODES) {
      ChoiceChip(modeLabels.getValue(id), picked = mode == id) { Client.fire("setOutboundMode", id) }
    }
  }
  val modeHint = when (mode) {
    "shadowsocks" -> w.t("Traffic exits directly via your Shadowsocks server. Mozilla VPN is not used.")
    "chain" -> w.t("Connects to your Shadowsocks server first, then tunnels to Mozilla VPN. Censor sees only Shadowsocks; final exit IP is Mozilla.")
    else -> w.t("Default: traffic exits via Mozilla/Firefox VPN servers.")
  }
  Hint(modeHint)
  InfoBox(p.amber) {
    CssText(
      w.t("Privacy note: the Shadowsocks server operator can see which sites you connect to. Use your own server or a trusted provider."),
      style = baseText().css(12f, 500, p.ink2),
    )
  }

  if (ss != null) {
    val tag = ss.name?.takeIf { it.isNotBlank() }?.let { "$it · " } ?: ""
    val plug = when (ss.plugin) {
      "v2ray-ws" -> if (ss.pluginTls) " · WS+TLS (${ss.pluginHost ?: ss.host})" else " · WS (${ss.pluginHost ?: ss.host})"
      "obfs-http" -> " · HTTP-Obfs (${ss.pluginHost ?: ss.host})"
      else -> ""
    }
    InfoBox(MintText) {
      CssText("$tag${ss.host}:${ss.port} (${ss.method})$plug", style = baseText().css(12.5f, 650, MintText))
    }
  } else {
    Hint(w.t("No Shadowsocks server configured yet."))
  }

  if (!tv) {
    TextBox(ssInput, { ssInput = it; qrErr = null }, w.t("Paste ss:// link"), latin = true)
    RowBtns {
      Btn(w.t("Import ss://"), icon = R.drawable.ic_plus, primary = true) {
        val text = ssInput
        Client.scope.launchCatching {
          if (Client.act("importShadowsocks", text) == true) ssInput = ""
        }
      }
      if (!scanning) {
        Btn(w.t("Scan QR"), icon = R.drawable.ic_camera) {
          if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) scanning = true
          else askCam.launch(Manifest.permission.CAMERA)
        }
      } else {
        Btn(w.t("Stop camera"), icon = R.drawable.ic_close) { scanning = false }
      }
      if (ss != null) {
        Btn(w.t("Remove"), icon = R.drawable.ic_logout) { Client.fire("clearShadowsocks") }
      }
    }
    if (scanning) {
      Scanner { read ->
        scanning = false
        ssInput = read
        Client.fire("importShadowsocks", read)
      }
    }
    qrErr?.let { Hint(esc(it)) }
  }

  val ot = s.outboundTest
  val testing = ot?.running == true
  RowBtns {
    Btn(if (testing) w.t("Testing outbound…") else w.t("Test outbound"), icon = R.drawable.ic_plug, enabled = !testing) {
      Client.fire("testOutbound", mode)
    }
  }
  val res = ot?.result
  if (res != null && res.hops.isNotEmpty()) {
    val tone = if (res.ok) MintText else p.amber
    InfoBox(tone) {
      for (h in res.hops) {
        val hopLabel = when (h.hop) {
          "shadowsocks" -> w.t("Hop 1 (Shadowsocks)")
          "chain" -> w.t("Hop 2 (Chain → Mozilla)")
          else -> w.t("Mozilla exit")
        }
        val detail = if (h.ok) "${h.ip ?: "?"} (${h.country ?: "??"}) · ${h.ms} ms" else (h.error ?: w.t("Failed"))
        CssText("$hopLabel: $detail", style = baseText().css(12f, 600, if (h.ok) MintText else BlockedText))
      }
    }
  }
}

/** Task 3: Dedicated capped in-tunnel speed test (ping, jitter, download, upload, data used, local history). */
@Composable
private fun ColumnScope.SpeedTestSection(s: State) {
  val w = LocalWords.current
  val p = LocalPalette.current
  val st = s.speedTest
  val running = st?.running == true
  val connected = s.active != null
  Hint(w.t("Measures real ping, jitter, download, and upload strictly inside the active VPN tunnel (capped at ~5.5 MB so it will not burn quota)."))
  RowBtns {
    if (running) {
      Btn(w.t("Cancel"), icon = R.drawable.ic_close) { Client.fire("cancelSpeedTest") }
    } else {
      Btn(w.t("Run speed test"), icon = R.drawable.ic_play, primary = true, enabled = connected) { Client.fire("runSpeedTest") }
    }
    if (st != null && st.history.isNotEmpty() && !running) {
      Btn(w.t("Clear history"), icon = R.drawable.ic_refresh) { Client.fire("clearSpeedHistory") }
    }
  }
  if (!connected && !running) {
    Hint(w.t("Connect to VPN first to test tunnel speed."))
  }
  if (running && st?.progress != null) {
    val pr = st.progress
    val phaseText = when (pr.phase) {
      "ping" -> w.t("Measuring ping & jitter…")
      "download" -> w.t("Testing download…")
      "upload" -> w.t("Testing upload…")
      else -> w.t("Finishing…")
    }
    InfoBox(p.amber) {
      CssText("$phaseText (${pr.progress}%)", style = baseText().css(12.5f, 680, p.amber))
      val mb = "%.2f MB".format(pr.bytesUsed / 1_000_000.0)
      val liveLine = buildList {
        pr.pingMs?.let { add("Ping ${it}ms") }
        pr.jitterMs?.let { add("Jitter ${it}ms") }
        pr.downMbps?.let { add("↓ ${"%.1f".format(it)} Mbps") }
        pr.upMbps?.let { add("↑ ${"%.1f".format(it)} Mbps") }
        add(mb)
      }.joinToString(" · ")
      CssText(liveLine, style = baseText().css(11.5f, 500, p.ink2))
    }
  }
  st?.error?.let { err ->
    InfoBox(BlockedText) { CssText(err, style = baseText().css(12f, 500, BlockedText)) }
  }
  val fmt = remember { SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US) }
  val latest = st?.history?.firstOrNull()
  if (latest != null && !running) {
    InfoBox(MintText) {
      CssText(
        "↓ ${"%.2f".format(latest.downMbps)} Mbps · ↑ ${"%.2f".format(latest.upMbps)} Mbps",
        style = baseText().css(14f, 750, MintText),
      )
      CssText(
        "Ping ${latest.pingMs} ms · Jitter ${latest.jitterMs} ms · ${"%.2f".format(latest.bytesUsed / 1_000_000.0)} MB",
        style = baseText().css(12f, 500, p.ink2),
      )
      CssText(
        "${fmt.format(Date(latest.at))} · ${latest.location} (${latest.outboundMode})",
        style = baseText().css(11f, 400, p.ink3),
      )
    }
  }
  if (st != null && st.history.size > 1) {
    Key(w.t("Recent tests"), Modifier.padding(top = 4.dp))
    InfoBox(p.ink3) {
      for (h in st.history.drop(1).take(5)) {
        CssText(
          "${fmt.format(Date(h.at))} · ↓${"%.1f".format(h.downMbps)} ↑${"%.1f".format(h.upMbps)} Mbps · ${h.pingMs}ms (${h.location})",
          style = baseText().css(11f, 400, p.ink2),
        )
      }
    }
  }
}

private val ANTI_DPI_MODES = listOf("smart", "auto", "standard", "strong", "off")
private val FRAG_STRATEGIES = listOf("auto", "tlshello", "tlshello-sni-split", "tlshello-ch-split", "tlshello-stealth", "tlshello-padded", "tlshello-stealth-padded", "tlshello-iran2026", "tcp")
private val OPERATOR_CHOICES = listOf("auto", "irancell", "mci", "rightel", "shatel", "tci", "mobinnet")
private val FAILOVER_ORDERS = listOf("direct-relay-fronting", "direct-fronting-relay", "relay-fronting-direct")

private fun modeLabel(id: String, w: Words): String = when (id) {
  "smart" -> w.t("Smart Learning (AI)")
  "auto" -> w.t("Auto")
  "standard" -> w.t("Standard")
  "strong" -> w.t("Strong")
  "off" -> w.t("Off")
  else -> id
}

private fun strategyLabel(id: String?, w: Words): String = when (id) {
  "auto", null -> w.t("Auto")
  "tlshello" -> w.t("TLS Hello")
  "tlshello-micro" -> w.t("TLS Micro")
  "tlshello-sni-split" -> w.t("SNI Split")
  "tlshello-ch-split" -> w.t("Header Split")
  "tlshello-stealth" -> w.t("Stealth")
  "tlshello-stealth-fast" -> w.t("Stealth Fast")
  "tlshello-padded" -> w.t("TLS Padded")
  "tlshello-stealth-padded" -> w.t("Stealth Padded")
  "tlshello-iran2026" -> w.t("Iran 2026 Stealth")
  "tcp", "tcp-micro" -> w.t("TCP Split")
  "relay-fronting" -> w.t("Relay + Fronting")
  "off" -> w.t("Off")
  else -> id
}

private fun operatorChoiceLabel(id: String, w: Words): String = when (id) {
  "auto" -> w.t("Auto")
  "irancell" -> w.t("Irancell")
  "mci" -> w.t("Hamrah-e Aval")
  "rightel" -> w.t("Rightel")
  "shatel" -> w.t("Shatel")
  "tci" -> w.t("Mokhaberat")
  "mobinnet" -> w.t("Mobinnet")
  else -> id
}

/** Anti-DPI mode (Smart Learning (AI) / Auto / Standard / Strong / Off) and fragmentation strategy picker. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ColumnScope.AntiDpiSection(s: State) {
  val w = LocalWords.current
  val mode = s.settings.antiDpiMode
  val strategy = s.settings.fragmentStrategy
  IconLabel(R.drawable.ic_shield, w.t("Anti-DPI & Fragmentation"))
  val hint = when (mode) {
    "smart" -> w.t("Smart Learning (AI): learns the best fragmentation, fronting, and route on this device with no cloud calls.")
    "off" -> w.t("Off: TLS handshakes are sent without fragmentation.")
    "standard" -> w.t("Standard: splits TLS ClientHello and SNI for fast, reliable bypass.")
    "strong" -> w.t("Strong: micro-splits SNI with wide randomized timing jitter against stateful DPI.")
    else -> w.t("Auto: learns and escalates the best fragmentation strategy for each network.")
  }
  Hint(hint)
  FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
    for (id in ANTI_DPI_MODES) {
      ChoiceChip(modeLabel(id, w), picked = mode == id) { Client.fire("setAntiDpiMode", id) }
    }
  }
  if (mode != "off") {
    Key(w.t("Fragmentation strategy"), Modifier.padding(top = 4.dp))
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
      for (id in FRAG_STRATEGIES) {
        ChoiceChip(strategyLabel(id, w), picked = strategy == id) { Client.fire("setFragmentStrategy", id) }
      }
    }
    var fragLen by remember(s.settings.customFragLength) { mutableStateOf(s.settings.customFragLength) }
    var fragIv by remember(s.settings.customFragInterval) { mutableStateOf(s.settings.customFragInterval) }
    Key(w.t("Custom TLS fragment (optional)"), Modifier.padding(top = 6.dp))
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      TextBox(fragLen, { fragLen = it }, w.t("Length (e.g. 10-40)"), Modifier.weight(1f), latin = true)
      TextBox(fragIv, { fragIv = it }, w.t("Interval ms (5-15)"), Modifier.weight(1f), latin = true)
    }
    RowBtns {
      Btn(w.t("Apply custom"), icon = R.drawable.ic_check) { Client.fire("setCustomFragment", fragLen, fragIv) }
      if (s.settings.customFragLength.isNotEmpty() || s.settings.customFragInterval.isNotEmpty()) {
        Btn(w.t("Clear"), icon = R.drawable.ic_close) {
          fragLen = ""
          fragIv = ""
          Client.fire("setCustomFragment", "", "")
        }
      }
    }
  }
  val btls = s.settings.browserTls
  SwitchLine(
    { IconLabel(R.drawable.ic_shield, w.t("Browser TLS fingerprint")) },
    w.t("Mimic modern Chrome/Firefox TLS ciphers and curves to evade JA3/JA4 DPI fingerprinting."),
    btls,
    w.t("Browser TLS fingerprint"),
  ) { Client.fire("setBrowserTls", !btls) }
}

/** Per-operator Anti-DPI profile: shows active operator, best strategy, success rate & tries, manual selection and reset. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ColumnScope.OperatorSection(s: State) {
  val w = LocalWords.current
  val op = s.operator
  val picked = s.settings.operatorOverride
  IconLabel(R.drawable.ic_wifi, w.t("Operator profile"))
  val opName = op?.label ?: w.t("Default")
  val learned = op?.learnedStrategy?.let { strategyLabel(it, w) } ?: w.t("Learning automatically")
  val front = op?.learnedFront?.let { " · Fronting: $it" } ?: ""
  Hint(w.t("Current network: {} · Learned method: {}{}", esc(opName), esc(learned), esc(front)))
  if (op != null && op.tries > 0 && op.successRate != null) {
    val msText = op.avgHandshakeMs?.let { " · " + w.t("{} ms", it) } ?: ""
    Hint(w.t("Success rate: {}% · {} tries{}", op.successRate, op.tries, esc(msText)))
  }
  FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
    for (id in OPERATOR_CHOICES) {
      ChoiceChip(operatorChoiceLabel(id, w), picked = picked == id) { Client.fire("setOperator", id) }
    }
  }
  op?.cleanIps?.let { ci ->
    val parts = buildList {
      ci.fastly?.let { add("Fastly ${it.ip} (${it.ms}ms)") }
      ci.google?.let { add("Google ${it.ip} (${it.ms}ms)") }
      ci.cloudflare?.let { add("Cloudflare ${it.ip} (${it.ms}ms)") }
    }
    if (parts.isNotEmpty()) Hint(w.t("Clean IPs: {}", esc(parts.joinToString(" · "))))
  }
  val scanning = s.cleanIp?.running == true
  RowBtns {
    Btn(if (scanning) w.t("Scanning…") else w.t("Scan Clean IPs"), icon = R.drawable.ic_bolt, enabled = !scanning) { Client.fire("scanCleanIps") }
    Btn(w.t("Reset profile"), icon = R.drawable.ic_refresh) { Client.fire("resetOperatorProfile") }
  }
  RowBtns {
    Btn(w.t("Export profiles"), icon = R.drawable.ic_share) { Client.fire("exportOperatorProfiles") }
    Btn(w.t("Import profiles"), icon = R.drawable.ic_copy) { Client.fire("importOperatorProfiles") }
  }
  val autoClean = s.settings.autoCleanIp
  SwitchLine(
    { IconLabel(R.drawable.ic_bolt, w.t("Auto-scan Clean IPs")) },
    w.t("Automatically scan for faster Fastly, Google, and Cloudflare IPs when switching networks."),
    autoClean,
    w.t("Auto-scan Clean IPs"),
  ) { Client.fire("setAutoCleanIp", !autoClean) }
}

/** Auto-failover toggle and preferred route order (Direct, Relay, Domain Fronting). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ColumnScope.FailoverSection(s: State) {
  val w = LocalWords.current
  val on = s.settings.autoFailover
  val order = s.settings.failoverOrder
  SwitchLine(
    { IconLabel(R.drawable.ic_relay, w.t("Auto-failover")) },
    w.t("Automatically switch to Relay and Domain Fronting if direct VPN servers are blocked."),
    on,
    w.t("Auto-failover"),
  ) { Client.fire("setAutoFailover", !on) }
  Key(w.t("Route order"), Modifier.padding(top = 2.dp))
  val labels = mapOf(
    "direct-relay-fronting" to w.t("Direct → Relay → Fronting"),
    "direct-fronting-relay" to w.t("Direct → Fronting → Relay"),
    "relay-fronting-direct" to w.t("Relay → Fronting → Direct"),
  )
  FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
    for (id in FAILOVER_ORDERS) {
      ChoiceChip(labels.getValue(id), picked = order == id) { Client.fire("setFailoverOrder", id) }
    }
  }
}

/** Connection stability switches: Kill Switch and Auto-reconnect. */
@Composable
private fun ColumnScope.StabilitySection(s: State) {
  val w = LocalWords.current
  val ks = s.settings.killSwitch
  val ar = s.settings.autoReconnect
  SwitchLine(
    { IconLabel(R.drawable.ic_lock, w.t("Kill Switch")) },
    w.t("Keep the VPN tunnel locked during switches so traffic never leaks unprotected."),
    ks,
    w.t("Kill Switch"),
  ) { Client.fire("setKillSwitch", !ks) }
  SwitchLine(
    { IconLabel(R.drawable.ic_bolt, w.t("Auto-reconnect")) },
    w.t("Verify and reconnect automatically when your connection drops or the network changes."),
    ar,
    w.t("Auto-reconnect"),
  ) { Client.fire("setAutoReconnect", !ar) }
  val wd = s.settings.tunnelWatchdog
  SwitchLine(
    { IconLabel(R.drawable.ic_shield, w.t("Dead-tunnel watchdog")) },
    w.t("Detect silent ISP blackholes on idle tunnels and reconnect automatically."),
    wd,
    w.t("Dead-tunnel watchdog"),
  ) { Client.fire("setTunnelWatchdog", !wd) }
  val boot = s.settings.startOnBoot
  SwitchLine(
    { IconLabel(R.drawable.ic_bolt, w.t("Auto-connect on boot")) },
    w.t("Connect Raman Fox automatically after your phone restarts."),
    boot,
    w.t("Auto-connect on boot"),
  ) { Client.fire("setStartOnBoot", !boot) }
}

/** Automatic post-connect network check toggle, manual trigger button, and last check report. */
@Composable
private fun ColumnScope.PostConnectSection(s: State) {
  val w = LocalWords.current
  val p = LocalPalette.current
  val on = s.settings.postConnectCheck
  val nc = s.netCheck
  val running = nc?.running == true
  SwitchLine(
    { IconLabel(R.drawable.ic_check, w.t("Post-connect network check")) },
    w.t("Check open sites, filtering status, and IP/DNS leaks right after connecting."),
    on,
    w.t("Post-connect network check"),
  ) { Client.fire("setPostConnectCheck", !on) }
  RowBtns {
    Btn(
      if (running) w.t("Checking network…") else w.t("Run network check"),
      icon = R.drawable.ic_refresh,
      enabled = !running && s.active != null,
    ) { Client.fire("runNetworkCheck") }
  }
  val r = nc?.report
  if (r != null) {
    val tone = when (r.status) {
      "ok" -> MintText
      "degraded" -> p.amber
      else -> BlockedText
    }
    val statusText = when (r.status) {
      "ok" -> w.t("Network OK")
      "degraded" -> w.t("Route degraded")
      "leak" -> w.t("Leak detected")
      else -> w.t("Route blocked")
    }
    val leakText = when (r.leakStatus) {
      "clean" -> w.t("No IP/DNS leak")
      "leak" -> w.t("Leak detected")
      else -> w.t("Leak check unavailable")
    }
    InfoBox(tone) {
      CssText("$statusText · ${w.t("{}/{} sites open", r.ok, r.total)}", style = baseText().css(13f, 680, tone))
      val metrics = buildList {
        if (r.avgMs > 0) add(w.t("{} ms", r.avgMs))
        if (r.speedKbps > 0) add("${r.speedKbps} KB/s")
        add(leakText)
      }.joinToString(" · ")
      CssText(metrics, style = baseText().css(12f, 400, p.ink2))
      CssText(w.t("Active Anti-DPI: {}", strategyLabel(r.dpiStrategy, w)), style = baseText().css(11.5f, 400, p.ink3))
    }
  } else if (s.active == null) {
    Hint(w.t("Connect to run a network check."))
  }
}

/** Dedicated Diagnostics section: Live DPI test (with ECH & Iran DNS poisoning check) and shareable sanitized report. */
@Composable
private fun ColumnScope.DiagnosticsSection(s: State) {
  val w = LocalWords.current
  val p = LocalPalette.current
  val dt = s.dpiTest
  val running = dt?.running == true
  var copied by remember { mutableStateOf(false) }
  IconLabel(R.drawable.ic_bug, w.t("DPI test & diagnostics"))
  Hint(w.t("Test live SNI filtering, ECH, and DNS poisoning on your current network, or copy a private report without tokens."))
  RowBtns {
    Btn(
      if (running) w.t("Testing DPI…") else w.t("Run live DPI test"),
      icon = R.drawable.ic_play,
      enabled = !running,
    ) { Client.fire("runDpiTest") }
    Btn(
      if (copied) w.t("Report copied") else w.t("Copy diagnostic report"),
      icon = if (copied) R.drawable.ic_check else R.drawable.ic_copy,
      done = copied,
    ) {
      Client.scope.launchCatching {
        if (Client.act("copyDiagnostics") == true) {
          copied = true
          delay(1800)
          copied = false
        }
      }
    }
  }
  val r = dt?.report
  if (r != null) {
    val tone = when (r.verdict) {
      "clean" -> MintText
      "sni-dpi" -> p.amber
      else -> BlockedText
    }
    val verdictText = when (r.verdict) {
      "clean" -> w.t("No SNI DPI detected")
      "sni-dpi" -> w.t("SNI DPI detected")
      else -> w.t("Direct connection blocked")
    }
    InfoBox(tone) {
      CssText("$verdictText · ${w.t("Recommended: {}", strategyLabel(r.recommended, w))}", style = baseText().css(13f, 680, tone))
      val echText = if (r.echAvailable) w.t("ECH available") else w.t("ECH unavailable")
      val dnsText = if (r.dnsPoisoned) w.t("DNS poisoning detected") else w.t("DNS clean")
      CssText("$echText · $dnsText", style = baseText().css(12f, 400, p.ink2))
      if (r.results.isNotEmpty()) {
        val summary = r.results.joinToString(" · ") { row ->
          val mark = if (row.ok) "✓" else "✕"
          val time = if (row.ok) " ${row.ms}ms" else ""
          "${strategyLabel(row.strategy, w)} $mark$time"
        }
        CssText(summary, style = baseText().css(11.5f, 400, p.ink3))
      }
    }
  }
}

/** On this network (app.js renderNet): what joining it does, and the other networks' rules. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ColumnScope.Net(s: State) {
  val w = LocalWords.current
  val dev = deviceWord()
  val net = s.net
  val rule = net?.let { s.netRules[it] } ?: ""
  val known = net != null && !Regex("^(Wi-Fi|Wi-Fi · name hidden|Online)$").matches(net) // settings.ts ruleable
  IconLabel(R.drawable.ic_wifi, w.t("On this network"))
  val hint = when {
    net == null -> w.t("Not on a network.")
    !known -> w.t("Foxhole can't see this Wi-Fi's name, so it can't tell it from another.{}", if (net.endsWith("name hidden")) w.t(""" · <span class="link" data-wifi>Show the name</span>""") else "")
    else -> "<b>${esc(w.tr(net))}</b>: " + when (rule) {
      "connect" -> w.t("Foxhole connects when this {} joins it, in the mode last picked.", dev)
      "pause" -> w.t("Foxhole disconnects when this {} joins it, and connects again as before when it leaves.", dev)
      else -> w.t("Foxhole can connect by itself when this {} joins it, or pause here (say, at home, where the router has a VPN) and connect again when it leaves.", dev)
    }
  }
  Hint(hint)
  val rules = listOf("", "connect", "pause")
  Seg(
    listOf(null to w.t("Nothing"), null to w.t("Connect"), null to w.t("Pause")),
    rules.indexOf(rule),
    { if (net != null) Client.fire("setNetRule", net, rules[it].ifEmpty { null }) },
    Modifier.padding(top = 0.dp).graphicsLayer { alpha = if (known) 1f else 0.6f },
    enabled = known, padX = 16.dp, padY = 7.dp, size = 12.5f,
  )
  val others = s.netRules.filterKeys { it != net }
  if (others.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
    Key(plain(w.t("""<span class="k">Other networks</span>{}""", "")), Modifier.fillMaxWidth().padding(bottom = 2.dp))
    for ((n, r) in others) ChipBtn("$n · ${if (r == "connect") w.t("Connect") else w.t("Pause")} ✕") { Client.fire("setNetRule", n, null) }
  }
}

/**
 * Raman Fox: the proxy for other apps on this phone (the core's setAppsProxy). Off, the default: it's whole-system mode's
 * alone, at a port of its own with a login of its own, and no other app finds it; on: at its port (Proxy port, below),
 * for apps set to use a proxy (Telegram's, a browser's).
 */
@Composable
private fun ColumnScope.AppsProxy(s: State) {
  val w = LocalWords.current
  val dev = deviceWord()
  val on = s.settings.appsProxy
  SwitchLine(
    { IconLabel(R.drawable.ic_plug, w.t("Proxy for other apps on this {}", dev)) },
    if (on) w.t("Apps set to use a proxy can use the VPN at {}.", "127.0.0.1:${s.settings.port}") else w.t("Off: only whole-system mode uses it, straight to Firefox's servers; no other app on this {} can reach it.", dev),
    on, w.t("Proxy for other apps on this {}", dev),
  ) { Client.fire("setAppsProxy", !on) }
}

/** Share with devices on this network (app.js renderSettings): its switch, and how another device uses it. */
@Composable
private fun ColumnScope.Share(s: State) {
  val w = LocalWords.current
  val p = LocalPalette.current
  val dev = deviceWord()
  val on = s.settings.share
  SwitchLine(
    { IconLabel(R.drawable.ic_phone, w.t("Share with devices on this network")) },
    if (on) w.t("Other devices on this Wi-Fi can use the VPN through this {}.", dev) else w.t("Only this {} can use the proxy.", dev),
    on, w.t("Share with devices on this network"),
  ) { Client.fire("setShare", !on) }
  // the share box (#share-box): its texts from the window's template, each in its place
  if (!on) {
    Hint(plain(w.t("""<div class="hint">Turn on to use the VPN from {}, on the same Wi-Fi.</div>""", w.t("a computer or another phone"))))
    return
  }
  val addr = "${s.lanIp ?: w.t("this {}'s IP", dev)}:${s.settings.port}"
  val box = w.t(
    """<div class="hint">Set {} Wi-Fi proxy to</div> <div class="addr"><span class="mono">{}</span><button class="mini" data-copy="{}" title="Copy">{}</button></div> {} {} {}""",
    w.t("the other device's"), esc(addr), esc(addr), "", "", "", "",
  )
  Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    findEl(box) { it.has("hint") }?.let { Hint(it.inner) }
    Addr(addr, findEl(box) { it.has("mini") }?.get("title").orEmpty())
    s.shareTg?.let { TgShare(it) }
    s.fwHint?.let { cmds ->
      Hint(plain(w.t("""<div class="hint">If they can't connect, open the port in the firewall:</div>{}""", "")))
      for (c in cmds) Cmd(c)
    }
    if (s.settings.username.isNotEmpty() || s.settings.password.isNotEmpty()) Hint(plain(w.t("""<div class="hint">Devices sign in with the username and password below.</div>""")))
    else CssText(plain(w.t("""<div class="warn-line">No password: anyone on this network can use it. Set one below.</div>""")), style = baseText().css(12.5f, 400, p.amber))
  }
}

/** A Mini's copy, lit in mint for a moment once it's copied. */
@Composable
private fun CopyMini(text: String, label: String) {
  var copied by remember { mutableStateOf(false) }
  LaunchedEffect(copied) {
    if (copied) {
      delay(1400)
      copied = false
    }
  }
  Mini(R.drawable.ic_copy, label, done = copied) {
    Client.fire("copy", text)
    copied = true
  }
}

/** The address to set on the other device (style.css .addr): in mono, mint on a mint glow, with its copy. */
@Composable
private fun Addr(addr: String, label: String) {
  val shape = RoundedCornerShape(14.dp)
  Row(
    Modifier.fillMaxWidth().background(linear(135f, Color(0x1A34B356), Color(0x0F3FB866)), shape).insetShadow(shape, 0.dp, 0.dp, 1.dp, Color(0x3D34B356))
      .padding(start = 14.dp, end = 10.dp, top = 10.dp, bottom = 10.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(10.dp),
  ) {
    CssText(addr, Modifier.weight(1f), style = baseText().css(14f, 600, Color(0xFFC2F0CF)).copy(fontFamily = Mono, textDirection = androidx.compose.ui.text.style.TextDirection.Ltr))
    CopyMini(addr, label)
  }
}

/** A command to paste (style.css .cmd): in mono, on black, with its copy. */
@Composable
private fun Cmd(cmd: String) {
  val p = LocalPalette.current
  val shape = RoundedCornerShape(12.dp)
  Row(
    Modifier.fillMaxWidth().background(Color.Black.copy(alpha = 0.3f), shape).insetShadow(shape, 0.dp, 0.dp, 1.dp, p.line)
      .padding(start = 12.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(10.dp),
  ) {
    CssText(cmd, Modifier.weight(1f), style = baseText().css(12.5f, 400, p.ink2).copy(fontFamily = Mono), maxLines = 1)
    // the copy button's title, as the window's .addr template says it
    val w = LocalWords.current
    val copy = findEl(w.t("""<div class="addr"><span class="mono">{}</span><button class="mini" data-copy="{}" title="Copy">{}</button></div>""", "", "", "")) { it.has("mini") }?.get("title").orEmpty()
    CopyMini(cmd, copy)
  }
}

/** Telegram's QR code for this proxy, for another phone (app.js tgShare): scanned, Telegram asks to use it. */
@Composable
private fun TgShare(tg: ShareTg) {
  val w = LocalWords.current
  val p = LocalPalette.current
  val html = w.t(
    """<div class="tg-share"><svg class="tg-qr" viewBox="0 0 {} {}" role="img" aria-label="Telegram's QR code for this proxy"><rect width="100%" height="100%" fill="#fff"/><path d="{}"/></svg> <div><b>{}Telegram on {}</b><span>Scan this with its camera: Telegram asks to use this proxy, with its sign-in.</span><button class="mini" data-copy="{}" title="Copy the link">{}</button></div></div>""",
    "", "", "", "", w.t("another phone"), "", "",
  )
  val label = findEl(html) { it.tag == "svg" }?.get("aria-label") ?: ""
  Row(Modifier.fillMaxWidth().padding(top = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
    tg.qr?.let { QrCode(it, 112.dp, label = label, radius = 12.dp, glow = false) }
    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Ico(R.drawable.ic_telegram, tint = p.ink)
        CssText(plain(findEl(html) { it.tag == "b" }?.inner ?: ""), style = baseText().css(13.5f, 700, p.ink))
      }
      CssText(plain(findEl(html) { it.tag == "span" }?.inner ?: ""), style = baseText().css(12.5f, 400, p.ink3))
      CopyMini(tg.link, findEl(html) { it.has("mini") }?.get("title") ?: "")
    }
  }
}

/** A button's Saved, lit in mint for a moment (app.js flash). */
@Composable
private fun rememberFlash(): androidx.compose.runtime.MutableState<Boolean> {
  val on = remember { mutableStateOf(false) }
  LaunchedEffect(on.value) {
    if (on.value) {
      delay(1400)
      on.value = false
    }
  }
  return on
}

/** The proxy's port (#port-form): digits only, saved with Save. */
@Composable
private fun ColumnScope.Port(d: SettingsDraft) {
  val w = LocalWords.current
  var saved by rememberFlash()
  fun save() = Client.scope.launchCatching { if (Client.act("setPort", d.port.toIntOrNull() ?: 0) == true) saved = true }
  IconLabel(R.drawable.ic_plug, w.t("Proxy port"))
  Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
    TextBox(d.port, { v -> d.port = v.filter { it.isDigit() }.take(5) }, "", Modifier.weight(1f), latin = true, keys = KeyboardType.Number, onAction = { save() })
    Btn(if (saved) w.t("{}Saved", "") else w.t("Save"), done = saved) { save() }
  }
  Hint(w.t("One port serves SOCKS5 and HTTP. Default 1080."))
}

/** The login other devices give (#login-form), shown with sharing on: saved with Save. */
@Composable
private fun ColumnScope.Login(d: SettingsDraft) {
  val w = LocalWords.current
  var saved by rememberFlash()
  fun save() = Client.scope.launchCatching { if (Client.act("setLogin", d.username, d.password) == true) saved = true }
  IconLabel(R.drawable.ic_lock, w.t("Login for other devices"))
  TextBox(d.username, { d.username = it }, w.t("Username (optional)"), latin = true, ime = ImeAction.Next)
  Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
    TextBox(
      d.password, { d.password = it }, w.t("Password (optional)"), Modifier.weight(1f), latin = true, hidden = !d.reveal, onAction = { save() },
      end = { Mini(if (d.reveal) R.drawable.ic_eye_off else R.drawable.ic_eye, w.t("Show")) { d.reveal = !d.reveal } },
    )
    Btn(if (saved) w.t("{}Saved", "") else w.t("Save"), done = saved) { save() }
  }
  RowBtns {
    Btn(w.t("Copy credentials"), icon = R.drawable.ic_copy) { Client.fire("copyProxyLogin") }
    Btn(w.t("Regenerate"), icon = R.drawable.ic_refresh) { Client.fire("regenerateProxyLogin") }
  }
  Hint(page("Asked from other devices when sharing is on; apps on this computer don't need it. Empty means no login."))
}

/** Look like a calculator (app.js renderDisguise; Disguise.kt): the code to pick, or the way back. */
@Composable
private fun ColumnScope.Disguise(s: State, d: SettingsDraft) {
  val w = LocalWords.current
  val code = s.disguise
  IconLabel(R.drawable.ic_calc, w.t("Look like a calculator"))
  Hint(
    d.disguiseError ?: if (code != null) w.t("On: once you leave Foxhole, it's <b>Calculator</b> among your apps, and works as one. To open Foxhole, type <b>{}</b> in it, then <b>=</b>. While connected, Android still shows Foxhole's VPN, so disconnect before a search, and remove Foxhole's widget and tile if you added them. Forgot the code? Clearing Foxhole's storage in Android's Settings ends this, and signs you out.", esc(code))
    else w.t("For when your phone may be searched: Foxhole's icon and name become a calculator's, one that works, and the code you pick here, then =, opens Foxhole. Android's own Settings still list Foxhole."),
  )
  if (code != null) {
    Btn(w.t("Show Foxhole again"), Modifier.fillMaxWidth()) { Client.fire("disguise", null) }
    return
  }
  fun go() {
    if (!Regex("""^\d{4,12}$""").matches(d.code)) return run { d.shake++ }
    Client.scope.launch {
      try {
        Client.act("disguise", d.code)
        d.code = ""
      } catch (e: ActError) {
        d.disguiseError = w.tr(e.message) // Android refused
      }
    }
  }
  Row(Modifier.shake(d.shake), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
    TextBox(d.code, { v -> d.code = v.filter { it.isDigit() }.take(12) }, w.t("A code of 4 to 12 digits"), Modifier.weight(1f), latin = true, keys = KeyboardType.NumberPassword, onAction = { go() })
    Btn(w.t("Disguise"), primary = true) { go() }
  }
}

/** Shaken side to side at each count past the first (style.css @keyframes shake, 0.4 s). */
@Composable
fun Modifier.shake(count: Int): Modifier {
  val x = remember { Animatable(0f) }
  LaunchedEffect(count) {
    if (count == 0) return@LaunchedEffect
    x.animateTo(0f, keyframes { durationMillis = 400; -9f at 80; 9f at 160; -9f at 240; 9f at 320; 0f at 400 })
  }
  return graphicsLayer { translationX = x.value.dp.toPx() }
}

/**
 * Settings' relay part (style.css .relay-zone): one card in a deep purple, a little wider than the groups, its own
 * groups in it, a line between them.
 */
@Composable
private fun RelayZone(modifier: Modifier, content: @Composable ColumnScope.() -> Unit) {
  val shape = RoundedCornerShape(22.dp)
  Column(
    modifier.padding(vertical = 14.dp)
      .layout { m, c ->
        // margin: 14px -8px
        val extra = 16.dp.roundToPx()
        val p = m.measure(c.copy(minWidth = c.minWidth + extra, maxWidth = if (c.hasBoundedWidth) c.maxWidth + extra else Constraints.Infinity))
        layout(p.width - extra, p.height) { p.place(-extra / 2, 0) }
      }
      .dropShadow(shape) {
        radius = 50.dp.toPx()
        spread = (-26).dp.toPx()
        offset = Offset(0f, 22.dp.toPx())
        color = Color(0xB3D9930B)
      }
      .background(ZONE, shape)
      .insetShadow(shape, 0.dp, 0.dp, 1.dp, Color(0x3DF5C542))
      .insetShadow(shape, 1.dp, 0.dp, 0.dp, Color.White.copy(alpha = 0.1f))
      .padding(horizontal = 18.dp),
    content = content,
  )
}

/** The relay zone's ground: pink and violet glows on a deep purple. */
private val ZONE = object : androidx.compose.ui.graphics.ShaderBrush() {
  override fun createShader(size: androidx.compose.ui.geometry.Size): android.graphics.Shader {
    val shaders = listOf(
      radial(1f, 0f, Stop(Color(0x29F2A30F)), Stop(Color.Transparent, 0.58f), rx = 1.2f, ry = 0.8f),
      radial(0f, 1f, Stop(Color(0x3DE8A317)), Stop(Color.Transparent, 0.62f), rx = 1f, ry = 0.7f),
      linear(160f, Stop(Color(0xFF3A1518)), Stop(Color(0xFF1E1416), 0.52f), Stop(Color(0xFF160E0F))),
    ).map { (it as androidx.compose.ui.graphics.ShaderBrush).createShader(size) }
    return android.graphics.ComposeShader(
      android.graphics.ComposeShader(shaders[2], shaders[1], android.graphics.PorterDuff.Mode.SRC_OVER),
      shaders[0],
      android.graphics.PorterDuff.Mode.SRC_OVER,
    )
  }
}

/**
 * VPN relay (#relay-form): what it is, whether it's on, its fields (not a TV's), getting one from another device,
 * Check, Send to a TV or phone (a TV's Remove), and the check's answer.
 */
@Composable
private fun ColumnScope.RelayForm(s: State, nav: Nav, d: SettingsDraft) {
  val w = LocalWords.current
  val tv = LocalTv.current
  val r = s.settings.relay
  IconLabel(R.drawable.ic_shield, w.t("VPN relay"), tint = RelayColors.ink) {
    Tier(if (r != null) w.t("enabled") else w.t("disabled"), if (r != null) TierKind.ON else TierKind.OFF)
  }
  Hint(
    if (tv) w.t("Where Mozilla is blocked or refuses your country (e.g. Iran), your own free Google Apps Script reaches it for Foxhole, so Firefox VPN works on this TV. Make the relay on a computer, then get it here.")
    else w.t("Where Mozilla is blocked or refuses your country (e.g. Iran), your own free Google Apps Script reaches it for Foxhole. Once it's set up, <b>Relay</b>, first in Locations, can also carry your browsing when nothing else gets through. Make the relay on a computer, where Foxhole shows each click, then get it here."),
  )
  Hint(
    when {
      r == null -> w.t("<strong>Off:</strong> Foxhole talks to Mozilla directly.")
      tv -> w.t("<strong>On:</strong> Firefox VPN goes through it when Mozilla can't be reached or refuses your country.")
      else -> w.t("<strong>On:</strong> Firefox VPN goes through it when Mozilla can't be reached or refuses your country, and <b>Relay</b> is first in Locations.")
    },
  )
  // the fields save themselves when typing stops, once there's a Deployment ID and a key (typed, or else the saved
  // one: the screens never get it); the ID field left empty turns the relay off
  suspend fun save() {
    d.relayTimer?.cancel()
    d.relayTimer = null
    val key = d.relayKey
    if (Client.act("setRelay", d.relayId, key) != true) return
    if (d.keyFocused) d.keySaved = d.relayKey == key
    else if (d.relayKey == key) d.relayKey = "" // the key isn't kept on screen
    d.relayInline = null
  }
  fun typed() {
    d.relayHidden = s.relayTest?.id ?: 0
    d.relayInline = null
    d.keySaved = false
    d.relayTimer?.cancel()
    val ready = deploymentId(d.relayId) != null && (d.relayKey.isNotBlank() || s.settings.relay?.set == true)
    d.relayTimer = if (ready) Client.scope.launchCatching { delay(800); save() } else null
  }
  if (!tv) {
    TextBox(
      d.relayId, { d.relayId = it; typed() }, w.t("Apps Script deployment ID"),
      // left (not as it's first laid out, unfocused): what's typed is saved now
      Modifier.onFocusChanged { f ->
        val was = d.idFocused
        d.idFocused = f.hasFocus
        if (f.hasFocus || !was) return@onFocusChanged
        if (d.relayTimer != null) Client.scope.launchCatching { save() } // left before it saved: now
        else if (d.relayId.isBlank() && s.settings.relay != null) Client.scope.launchCatching { save() } // left empty: the relay off
      },
      latin = true, ime = ImeAction.Next,
    )
    TextBox(
      d.relayKey, { d.relayKey = it; typed() }, if (r?.set == true) w.t("•••••••• — type to replace") else w.t("Auth key"),
      Modifier.onFocusChanged { f ->
        val was = d.keyFocused
        d.keyFocused = f.hasFocus
        if (f.hasFocus || !was) return@onFocusChanged
        if (d.relayTimer != null) Client.scope.launchCatching { save() }
        else if (d.keySaved) d.relayKey = ""
        d.keySaved = false
      },
      latin = true, hidden = !d.keyReveal,
      end = { Mini(if (d.keyReveal) R.drawable.ic_eye_off else R.drawable.ic_eye, w.t("Show")) { d.keyReveal = !d.keyReveal } },
    )
  }
  // Get it (a phone's or TV's: made on a computer), and Check; a TV's Remove hands the remote to Get it, shown again
  val get = remember { FocusRequester() }
  var toGet by remember { mutableStateOf(false) }
  LaunchedEffect(r == null, toGet) {
    if (r == null && toGet) {
      delay(16)
      runCatching { get.requestFocus() }
      toGet = false
    }
  }
  Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
    if (r == null) Btn(if (tv) w.t("Get it from your phone or computer") else w.t("Get it from your computer"), Modifier.focusRequester(get), icon = R.drawable.ic_relay, primary = true, relay = true) { nav.show(DialogId.RELAY_WAIT) }
    if (!(tv && r == null)) Btn(w.t("Check"), icon = R.drawable.ic_plug) {
      d.relayInline = null
      d.relayHidden = 0
      Client.scope.launch {
        val v = try {
          Client.act("checkRelay", d.relayId, d.relayKey)
        } catch (e: ActError) {
          org.json.JSONObject().put("tone", "error").put("text", e.message)
        }
        // nothing to test (the ID or key missing): the answer's own; else the test's, in the state
        if (v is org.json.JSONObject && !v.has("steps")) d.relayInline = Note.of(v)
      }
    }
  }
  if (!tv) RowBtns {
    Btn(w.t("Copy Cloudflare Worker"), icon = R.drawable.ic_copy) { Client.fire("copyWorkerScript", d.relayKey) }
  }
  if (r != null) RowBtns {
    if (!tv) Btn(w.t("Send to a TV or phone"), icon = R.drawable.ic_share) { nav.sendOpen(null, "relay") }
    // Remove goes with the relay: the remote carries on from Get it, shown again (app.js relay-remove)
    if (tv) Btn(w.t("Remove"), icon = R.drawable.ic_logout) {
      toGet = true
      Client.fire("setRelay", "", "")
    }
  }
  RelayCheck(s, d)
}

/** The latest answer under Check (#relay-check-state), till the fields are typed over (app.js renderRelayTest). */
@Composable
private fun RelayCheck(s: State, d: SettingsDraft) {
  val w = LocalWords.current
  val p = LocalPalette.current
  d.relayInline?.let { return NoteLine(Note(it.tone, w.tr(it.text) ?: "")) }
  val r = s.relayTest ?: return
  if (r.id == d.relayHidden) return
  val color = toneColor(r.tone ?: "") ?: p.ink
  val style = baseText().css(12.5f, 600, color)
  Column {
    val head = if (r.tone != null) "<b>${esc(w.tr(r.title))}</b>" + (if (r.unsaved && r.tone != "error") " " + w.t("Not saved yet.") else "") else esc(w.t("Checking your relay…"))
    Rich(head, style = style, bold = color)
    RelaySteps(r, Modifier.padding(top = 8.dp, bottom = 6.dp), size = 12.5f, weight = 600)
    if (r.tone != null) CssText(w.tr(r.text) ?: "", style = style)
  }
}

/** A relay test's steps (style.css .relay-steps): each one's mark (done, a problem, failed, going, waiting) and words. */
@Composable
fun RelaySteps(r: RelayTest, modifier: Modifier = Modifier, size: Float = 13.5f, weight: Int = 400) {
  val w = LocalWords.current
  val p = LocalPalette.current
  val now = if (r.tone != null) -1 else r.steps.indexOfFirst { it.tone == null }
  Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
    r.steps.forEachIndexed { i, x ->
      val tone = x.tone?.takeIf { it in setOf("ok", "warn", "error") } ?: if (i == now) "busy" else "wait"
      Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        StepMark(tone)
        CssText(w.tr(x.text) ?: "", Modifier.weight(1f), style = baseText().css(size, weight, if (tone == "wait") p.ink3 else p.ink2, lineHeight = 1.4f))
      }
    }
  }
}

/** A step's mark (style.css .relay-steps .mark): ✓, ! or ✕ in its tone, a turning ring, or a dot. */
@Composable
private fun StepMark(tone: String) {
  val p = LocalPalette.current
  when (tone) {
    "busy" -> {
      val clock = rememberSpinClock() // with Reduce Motion too
      val line = p.line2
      Canvas(Modifier.padding(start = 2.dp, end = 2.dp, top = 3.dp).size(14.dp)) {
        val sw = 2.dp.toPx()
        val inset = sw / 2
        val box = androidx.compose.ui.geometry.Size(size.width - sw, size.height - sw)
        drawArc(line, 0f, 360f, false, Offset(inset, inset), box, style = Stroke(sw))
        rotate(360f * cycle(clock.value, 0.8f)) { drawArc(RelayColors.a, -135f, 90f, false, Offset(inset, inset), box, style = Stroke(sw)) }
      }
    }
    "wait" -> Box(Modifier.padding(top = 1.dp).size(18.dp), contentAlignment = Alignment.Center) { Box(Modifier.size(6.dp).background(p.ink4, CircleShape)) }
    else -> {
      val (c, mark) = when (tone) {
        "ok" -> p.mint to "✓"
        "warn" -> p.amber to "!"
        else -> p.rose to "✕"
      }
      Box(Modifier.padding(top = 1.dp).size(18.dp).background(c.copy(alpha = 0.22f), CircleShape), contentAlignment = Alignment.Center) {
        CssText(mark, style = baseText().css(11f, 800, c, lineHeight = 1f).copy(textAlign = TextAlign.Center))
      }
    }
  }
}

/** Relay certificate (#cert-group): why, whether it's trusted on this device, and Trust it or Remove. */
@Composable
private fun ColumnScope.Cert(s: State) {
  val w = LocalWords.current
  val p = LocalPalette.current
  val ok = s.caOk == true
  IconLabel(R.drawable.ic_lock, w.t("Relay certificate"), tint = RelayColors.ink)
  Hint(page("The relay can only fetch web pages, so Foxhole opens each site's encryption on this computer, with certificates from its own authority: made here, and never sent anywhere. Browsers and apps trust it once."))
  Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
    CssText(
      if (ok) w.t("Trusted on this {}", deviceWord()) else w.t("Not trusted yet: sites won't open through the relay"),
      Modifier.weight(1f), style = baseText().css(14f, 600, if (ok) MintText else p.amber),
    )
    if (ok) Btn(w.t("Remove")) { Client.fire("untrustCa") } else Btn(w.t("Trust it"), primary = true, relay = true) { Client.fire("trustCa") }
  }
}

/** Mozilla accounts (#accounts): each one's row, tapped to use it, its button to sign out; adding one, signing in another device. */
@Composable
private fun ColumnScope.Accounts(s: State, nav: Nav, d: SettingsDraft) {
  val w = LocalWords.current
  val tv = LocalTv.current
  IconLabel(R.drawable.ic_user, w.t("Mozilla accounts"))
  Hint(w.t("The VPN uses the one in use, from now on too. Tap another to switch to it."))
  if (s.accounts.isEmpty()) Hint(plain(w.t("""<div class="hint">None yet.</div>""")))
  else Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
    for (a in s.accounts) AccountRow(a, remove = {
      d.logout = a.id
      nav.show(DialogId.LOGOUT)
    }) { Client.fire("useAccount", a.id) }
  }
  val autoSwitch = s.settings.autoAccountSwitch
  SwitchLine(
    { IconLabel(R.drawable.ic_refresh, w.t("Auto-switch on quota limit")) },
    w.t("Automatically switch to another signed-in account when your monthly VPN data runs out."),
    autoSwitch,
    w.t("Auto-switch on quota limit"),
  ) { Client.fire("setAutoAccountSwitch", !autoSwitch) }
  RowBtns {
    // a TV waits for a sign-in from another device; else the choice
    Btn(w.t("Add account"), icon = R.drawable.ic_plus) { nav.show(if (tv) DialogId.TV_WAIT else DialogId.ADD) }
    Btn(w.t("Sign in a TV or phone"), icon = R.drawable.ic_tv) { nav.sendOpen(null) }
  }
}

/** Telegram's blue (style.css .tg-card), whichever the phase. */
private val TG = Color(0xFF2AABEE)

/** Foxhole's Telegram channel (index.html .tg-card): a card as the home screen's, Telegram's logo its tile. */
@Composable
private fun Channel() {
  val w = LocalWords.current
  val p = LocalPalette.current
  Card(
    { Image(painterResource(R.drawable.ic_telegram_logo), null, Modifier.size(40.dp).boxShadow(CircleShape, 10.dp, 24.dp, (-12).dp, TG)) },
    "Telegram",
    { Line("Fox Knocks", baseText().css(15f, 680)) },
    { Line(w.t("Foxhole's news and new versions"), baseText().css(12f, 400, p.ink3)) },
    Modifier.fillMaxWidth(), onClick = { Client.open("telegram") }, end = { Chevron() },
  )
}

/** About (.about): the fox, the version and whether there's a newer one, and the repo. */
@Composable
private fun About(s: State, nav: Nav) {
  val w = LocalWords.current
  val p = LocalPalette.current
  val up = s.update
  val via = when (up?.via) {
    "vpn" -> w.t("through Firefox VPN")
    "relay" -> w.t("through your relay")
    "direct" -> w.t("directly")
    else -> ""
  }
  val v = esc(up?.version)
  val page = w.t("""<span class="link" data-open="releases">download page</span>""")
  val text = when {
    up == null -> w.t("Firefox's free VPN for your whole system. Unofficial, not affiliated with Mozilla.")
    !up.auto -> w.t("""Version {} is out. <span class="link" id="get-update">Download it</span>""", v)
    up.ready -> w.t(
      """Version {} is downloaded{}. <span class="link" id="get-update">{}</span>""", v,
      if (up.error != null) w.t(", but couldn't be installed: {}", esc(up.error)) else "", if (up.error != null) w.t("Try again") else w.t("Install it"),
    )
    up.phase == "downloading" && via.isNotEmpty() -> w.t("Downloading version {} {} · {}%…", v, via, up.progress ?: 0)
    up.phase == "downloading" -> w.t("Downloading version {} · {}%…", v, up.progress ?: 0)
    up.phase == "installing" -> w.t("Installing version {}…", v)
    up.error != null && up.file != null -> w.t("""Couldn't update to {} by itself: {}. <span class="link" id="get-update">Install it yourself</span>""", v, esc(up.error))
    up.error != null -> w.t("""Couldn't update to {}: {}. <span class="link" id="get-update">Try again</span> or get it from the {}.""", v, esc(up.error), page)
    else -> w.t("""Version {} is out. <span class="link" id="get-update">Update now</span>""", v)
  }
  Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
    Image(
      painterResource(R.drawable.fox), null,
      // drop-shadow(0 6px 16px), the fox's shape's: a little inside its box
      Modifier.size(40.dp).dropShadow(CircleShape) {
        radius = 16.dp.toPx()
        spread = (-8).dp.toPx()
        offset = Offset(0f, 6.dp.toPx())
        color = Color(0x59ED2024)
      },
    )
    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
      // <b>Foxhole <span>version</span></b>: the version, as .about span, small and grey; one Latin run, left to right
      // in Persian too
      CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        Row {
          CssText("$BRAND_LATIN ", Modifier.alignByBaseline(), style = baseText().css(14f, 700, p.ink))
          CssText(s.version, Modifier.alignByBaseline(), style = baseText().css(12.5f, 700, p.ink3))
        }
      }
      Rich(text, style = baseText().css(12.5f, 400, p.ink3)) { t ->
        when {
          t["id"] == "get-update" -> nav.update(up)
          t.open != null -> Client.open(t.open!!)
        }
      }
      // Raman Fox: the credit Foxhole VPN's MIT license asks for (never renamed: Words.credit)
      CssText(w.credit("Based on Foxhole VPN by Diercohen (MIT License)"), style = baseText().css(11.5f, 400, p.ink3))
    }
    Btn("GitHub", icon = R.drawable.ic_github) { Client.open("repo") }
  }
}

/**
 * Buttons side by side, sharing the width (style.css .row-btns: wrapped, each flex 1): those that don't fit on a line
 * go to the next, each line's sharing it, none narrower than its words.
 */
@Composable
fun RowBtns(modifier: Modifier = Modifier, gap: Dp = 10.dp, content: @Composable () -> Unit) {
  Layout(content, modifier.fillMaxWidth()) { ms, c ->
    val g = gap.roundToPx()
    val width = c.maxWidth
    val mins = ms.map { it.maxIntrinsicWidth(c.maxHeight) }
    // the lines, as a wrapping flex row fills them
    val lines = ArrayList<MutableList<Int>>()
    var used = 0
    for (i in ms.indices) {
      if (lines.isEmpty() || used + g + mins[i] > width) {
        lines += mutableListOf(i)
        used = mins[i]
      } else {
        lines.last() += i
        used += g + mins[i]
      }
    }
    // each line's share (flex: 1, from 0): equal, but none under its words
    val placed = lines.map { line ->
      val room = width - g * (line.size - 1)
      var free = line.toMutableList()
      var left = room
      val widths = IntArray(ms.size)
      while (true) {
        val share = if (free.isEmpty()) 0 else left / free.size
        val under = free.filter { mins[it] > share }
        if (under.isEmpty()) {
          free.forEachIndexed { k, i -> widths[i] = share + if (k < left - share * free.size) 1 else 0 }
          break
        }
        for (i in under) {
          widths[i] = mins[i]
          left -= mins[i]
        }
        free = free.filterNot { it in under }.toMutableList()
      }
      line.map { i -> ms[i].measure(Constraints.fixedWidth(widths[i].coerceAtMost(width))) }
    }
    val height = placed.sumOf { l -> l.maxOf { it.height } } + g * (placed.size - 1).coerceAtLeast(0)
    layout(width, height) {
      var y = 0
      for (l in placed) {
        var x = 0
        for (pl in l) {
          pl.placeRelative(x, y)
          x += pl.width + g
        }
        y += l.maxOf { it.height } + g
      }
    }
  }
}
