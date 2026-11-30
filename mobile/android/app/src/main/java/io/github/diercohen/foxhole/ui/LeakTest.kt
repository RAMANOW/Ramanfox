package io.github.diercohen.foxhole.ui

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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.diercohen.foxhole.R
import org.json.JSONArray
import org.json.JSONObject

// Raman Fox 2.2.0: the leak test (Home → under the state, while connected). The core asks ipleak.net, Cloudflare's trace
// and bash.ws's DNS test what they see, through the VPN's own path (src/leaktest.ts, mobile/node/main.mjs leak()), and
// says whether the IP or a DNS server is in Iran, or the IP isn't in the country connected to. It only looks: the
// connection, the tunnel and DNS are left as they are.

/** One IP a service saw, with where it is. */
data class LeakSeen(val ip: String, val country: String, val countryName: String, val asn: String) {
  companion object {
    fun of(o: JSONObject?): LeakSeen? = o?.let { LeakSeen(it.optString("ip"), it.optString("country"), it.optString("countryName"), it.optString("asn")) }
  }
}

/** The core's answer (src/leaktest.ts LeakResult); `code`: the location connected to as the test began. */
data class LeakResult(
  val status: String, // ok, leak, error
  val expected: String?,
  val ip: LeakSeen?,
  val ipFrom: List<String>,
  val dns: List<LeakSeen>,
  val dnsChecked: Boolean,
  val reasons: List<String>,
  val errors: List<String>,
  val code: String?,
) {
  companion object {
    fun of(o: JSONObject, code: String?): LeakResult {
      fun strings(a: JSONArray?) = if (a == null) emptyList() else (0 until a.length()).map { a.optString(it) }
      val dns = o.optJSONArray("dns")
      return LeakResult(
        o.optString("status", "error"),
        o.optString("expected").takeIf { it.isNotEmpty() && !o.isNull("expected") },
        LeakSeen.of(o.optJSONObject("ip")),
        strings(o.optJSONArray("ipFrom")),
        if (dns == null) emptyList() else (0 until dns.length()).mapNotNull { LeakSeen.of(dns.optJSONObject(it)) },
        o.optBoolean("dnsChecked"),
        strings(o.optJSONArray("reasons")),
        strings(o.optJSONArray("errors")),
        code,
      )
    }
  }
}

/** The last test, kept while the app runs (the home screen's pill says it too), and whether one is running. */
object LeakTestRun {
  var result by mutableStateOf<LeakResult?>(null)
  var running by mutableStateOf(false)
  var failed by mutableStateOf<String?>(null)

  fun start(code: String?) {
    if (running) return
    running = true
    failed = null
    Client.scope.launchCatching {
      try {
        val v = Client.act("leakTest") as? JSONObject
        result = if (v != null) LeakResult.of(v, code) else null
        if (v == null) failed = "no answer"
      } catch (e: ActError) {
        failed = e.message
      } finally {
        running = false
      }
    }
  }
}

/** The sheet. */
@Composable
fun ColumnScope.LeakTest(s: State, nav: Nav) {
  val p = LocalPalette.current
  val w = LocalWords.current
  SheetHead(R.drawable.ic_shield, w.t("Leak test"), w.t("What the internet sees while you're connected: your IP and DNS."), nav)
  val code = s.global ?: s.active
  val on = (s.phase == Phase.ON || s.phase == Phase.GLOBAL) && s.lost == null && code != null
  val run = LeakTestRun
  val r = run.result?.takeIf { it.code == code }
  SheetBody {
    val key = nav.opened
    Group(0, key) {
      if (!on) {
        Hint(w.t("Connect first, then run the test."))
      } else if (run.running) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
          Spinner(18.dp, Kurdistan.gold)
          CssText(w.t("Testing…"), style = baseText().css(14f, 650, p.ink2), maxLines = 1)
        }
      } else if (r != null) {
        Verdict(r, s)
      } else if (run.failed != null) {
        Verdict(null, s)
      } else if (run.result != null) {
        Hint(w.t("The connection changed: run the test again."))
      }
      Btn(
        if (r != null || run.failed != null) w.t("Run again") else w.t("Run the test"),
        Modifier.fillMaxWidth(), icon = R.drawable.ic_refresh, primary = r == null, enabled = on && !run.running,
      ) { LeakTestRun.start(code) }
    }
    if (r != null && !run.running) {
      Group(1, key) { Details(r, s) }
    }
    Group(2, key, line = false) {
      Hint(w.t("Asked through the VPN from ipleak.net, Cloudflare and bash.ws. Nothing about you is sent."))
    }
  }
}

/** Green «No leak», red «Leak found», or grey: couldn't; and why, in a line or two. */
@Composable
private fun Verdict(r: LeakResult?, s: State) {
  val p = LocalPalette.current
  val w = LocalWords.current
  val red = Color(0xFFFF5A5E)
  val (color, title) = when (r?.status) {
    "ok" -> Kurdistan.greenLight to w.t("No leak")
    "leak" -> red to w.t("Leak found")
    else -> p.ink3 to w.t("Couldn't run the test")
  }
  val shape = RoundedCornerShape(18.dp)
  Column(
    Modifier.fillMaxWidth().background(color.copy(alpha = 0.12f), shape).insetShadow(shape, 0.dp, 0.dp, 1.dp, color.copy(alpha = 0.5f))
      .padding(horizontal = 16.dp, vertical = 14.dp),
    verticalArrangement = Arrangement.spacedBy(6.dp),
  ) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
      Box(Modifier.size(12.dp).boxShadow(CircleShape, 0.dp, 10.dp, 0.dp, color).background(color, CircleShape))
      CssText(title, style = baseText().css(18f, 760, color, lineHeight = 1.25f), maxLines = 1)
    }
    val place = { c: String? -> if (c == null) "" else s.country(c)?.name ?: w.country(c, c) }
    val expected = r?.expected
    val lines = when (r?.status) {
      "ok" -> listOf(if (expected != null) w.t("Your IP is in {} and your DNS servers are outside Iran.", place(expected)) else w.t("Your IP and DNS servers are outside Iran."))
      "leak" -> r?.reasons.orEmpty().map {
        when (it) {
          "ip-iran" -> w.t("Your IP is in Iran")
          "ip-not-exit" -> w.t("Your IP isn't in {}", place(expected))
          "dns-iran" -> w.t("A DNS server in Iran looked up your sites")
          else -> it
        }
      }
      else -> listOf(w.t("The services didn't answer. Try again in a moment."))
    }
    for (l in lines) CssText(l, style = baseText().css(13f, 600, p.ink2))
    if (r != null && !r.dnsChecked) CssText(w.t("Couldn't check DNS"), style = baseText().css(12.5f, 400, p.ink3))
  }
}

/** What each service saw. */
@Composable
private fun Details(r: LeakResult, s: State) {
  val p = LocalPalette.current
  val w = LocalWords.current
  val ip = r.ip
  if (ip != null) {
    InfoRow(w.t("Public IP"), ip.ip, ip.country)
    if (ip.country.isNotEmpty()) InfoRow(w.t("Country"), s.country(ip.country)?.name ?: w.country(ip.country, ip.countryName.ifEmpty { ip.country }), ip.country, bad = ip.country == "IR")
    if (ip.asn.isNotEmpty()) InfoRow(w.t("Network"), ip.asn, null)
  }
  r.expected?.let { InfoRow(w.t("Connected to"), s.country(it)?.name ?: w.country(it, it), it) }
  if (r.dns.isNotEmpty()) {
    Label(w.t("DNS servers"), r.dns.size.toString())
    for (d in r.dns.take(8)) {
      val where = if (d.country.isNotEmpty()) w.country(d.country, d.countryName.ifEmpty { d.country }) else ""
      InfoRow(d.ip, listOf(where, d.asn).filter { it.isNotEmpty() }.joinToString(" · "), d.country.ifEmpty { null }, bad = d.country == "IR")
    }
  }
  if (r.errors.isNotEmpty()) CssText(r.errors.joinToString("\n"), style = baseText().css(11f, 400, p.ink4))
}

/** A label and its value, the value's flag before it. */
@Composable
private fun InfoRow(label: String, value: String, flag: String?, bad: Boolean = false) {
  val p = LocalPalette.current
  val shape = RoundedCornerShape(14.dp)
  Row(
    Modifier.fillMaxWidth().background(Color.White.copy(alpha = 0.03f), shape).insetShadow(shape, 0.dp, 0.dp, 1.dp, if (bad) Color(0xFFFF5A5E).copy(alpha = 0.6f) else p.line)
      .padding(horizontal = 12.dp, vertical = 10.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(10.dp),
  ) {
    if (flag != null && FLAGS.containsKey(flag.uppercase())) Flag(flag, 22.dp)
    Column(Modifier.weight(1f)) {
      CssText(label, style = baseText().css(11.5f, 500, p.ink3), maxLines = 1, overflow = TextOverflow.Ellipsis)
      CssText(value, style = baseText().css(13.5f, 640, if (bad) Color(0xFFFF8A99) else p.ink), maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
  }
}
