package io.github.diercohen.foxhole.ui

import androidx.compose.runtime.Immutable
import org.json.JSONArray
import org.json.JSONObject

// The core's state (gui/controller.js state(), with node/main.mjs view()'s paused and disguise), read into
// immutable classes: Compose compares them by value, so a screen is drawn again only when what it shows changed (as
// app.js's section() does). Only what the screens show is read.

/** A string, or null where it's missing or null. */
internal fun JSONObject.str(key: String): String? = if (isNull(key)) null else opt(key)?.toString()

/** An error the core says, or null: none, or empty (the core starts the sign-in's with ""), as the window's tests of it. */
internal fun JSONObject.err(key: String): String? = str(key)?.ifEmpty { null }

internal fun JSONObject.obj(key: String): JSONObject? = optJSONObject(key)

internal fun <T> JSONArray?.map(each: (JSONObject) -> T): List<T> =
  if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it)?.let(each) }

internal fun JSONArray?.strings(): List<String> = if (this == null) emptyList() else (0 until length()).map { optString(it) }

@Immutable data class Note(val tone: String, val text: String) {
  companion object {
    fun of(o: JSONObject?) = o?.let { Note(it.optString("tone"), it.optString("text")) }
  }
}

/** The toast's message (controller.js #message); `act`, what its button does, if it has one. */
@Immutable data class Message(val id: Int, val tone: String, val text: String, val line: String?, val act: Act? = null)

/**
 * A message's button (controller.js #message's act): "connect" to `code` (a location that works here, `from` the one
 * blocked), "relay" (connect through it) or "setupRelay" (what it is, and its setup): none of Firefox VPN's answers here.
 */
@Immutable data class Act(val kind: String, val code: String?, val from: String?)

@Immutable
data class Usage(
  val unlimited: Boolean,
  val left: String = "",
  val max: String = "",
  val reset: String? = null,
  val fraction: Float = 0f,
  val runsOut: String? = null,
) {
  companion object {
    fun of(o: JSONObject?) = o?.let {
      if (it.optBoolean("unlimited")) Usage(true)
      else Usage(false, it.optString("left"), it.optString("max"), it.str("reset"), it.optDouble("fraction", 0.0).toFloat(), it.str("runsOut"))
    }
  }
}

/**
 * A location; `here`: whether its servers answer on this network (src/servercheck.ts Here), null for the relay and
 * while not known. "Fastest here" (FASTEST): `to`, where it goes now (its pick, or the one it's connected to), `here` its.
 */
@Immutable data class Country(val code: String, val name: String, val en: String, val locked: Boolean, val available: Boolean, val here: Here? = null, val to: String? = null, val score: Int? = null)

/** Whether a location's servers answer here: "ok" (`ms`: its quickest's, 0 when a connect heard it, not a look), "blocked", "checking". */
@Immutable data class Here(val s: String, val ms: Int = 0) {
  val ok: Boolean get() = s == "ok"
  val blocked: Boolean get() = s == "blocked"
  val checking: Boolean get() = s == "checking"
}

/**
 * The Locations' head (src/servercheck.ts HereSummary): a look under way, `done` of its `total` servers heard so far;
 * once one's ended (`looked`), how many of the `of` locations answer (`ok`), and when it ended (`at`, ms since 1970).
 */
@Immutable data class Servers(val checking: Boolean, val done: Int, val total: Int, val looked: Boolean, val ok: Int, val of: Int, val at: Long?)

@Immutable
data class Auth(
  val stage: String, // checking, choose, expired, offline, signin, console, blocked, ready
  val error: String? = null,
  val email: String? = null,
  val id: String? = null,
  val blocked: String? = null, // offline: the host found blocked
  val net: String? = null, // offline: "offline" or "cut"
)

@Immutable
data class Account(
  val id: String,
  val current: Boolean,
  val firefox: Boolean,
  val send: Boolean,
  val email: String?,
  val usage: Usage?,
  val error: String?,
)

@Immutable data class Offline(val code: String?, val why: String?, val tries: Int, val checking: Boolean)

@Immutable data class Notice(val id: Int, val kind: String?, val title: String, val text: String)

@Immutable data class Low(val email: String?, val left: String)

/** A QR code as the core draws it (qr.ts): `size` modules square, `path` the dark ones as SVG path data. */
@Immutable data class Qr(val size: Int, val path: String) {
  companion object {
    fun of(o: JSONObject?) = o?.let { Qr(it.optInt("size"), it.optString("path")) }
  }
}

@Immutable
data class TvWait(
  val code: String,
  val host: String?,
  val qr: Qr?,
  val want: String?, // "signin" or "relay"
  val fw: List<String>,
  val error: String?,
)

/** The proxy while connected. Raman Fox: `internal`, whole-system mode's own (no address to show: controller.js #internal). */
@Immutable data class Proxy(val addr: String, val shared: Boolean, val internal: Boolean = false)

@Immutable data class Relay(val deploymentId: String, val set: Boolean)

@Immutable
data class ShadowsocksInfo(
  val host: String,
  val port: Int,
  val method: String,
  val name: String?,
  val set: Boolean,
  val plugin: String? = null,
  val pluginHost: String? = null,
  val pluginPath: String? = null,
  val pluginTls: Boolean = false,
)

@Immutable
data class HopCheck(
  val hop: String,
  val ok: Boolean,
  val ip: String?,
  val country: String?,
  val ms: Int,
  val error: String?,
)

@Immutable
data class OutboundTestResult(
  val mode: String,
  val ok: Boolean,
  val hops: List<HopCheck>,
  val at: Long,
)

@Immutable data class OutboundTestState(val running: Boolean, val result: OutboundTestResult?)

@Immutable
data class SpeedProgress(
  val phase: String,
  val progress: Int,
  val pingMs: Int?,
  val jitterMs: Int?,
  val downMbps: Double?,
  val upMbps: Double?,
  val bytesUsed: Long,
)

@Immutable
data class SpeedResult(
  val id: String,
  val at: Long,
  val pingMs: Int,
  val jitterMs: Int,
  val downMbps: Double,
  val upMbps: Double,
  val bytesUsed: Long,
  val location: String,
  val outboundMode: String,
)

@Immutable
data class SpeedTestState(
  val running: Boolean,
  val progress: SpeedProgress?,
  val error: String?,
  val history: List<SpeedResult>,
)

@Immutable
data class Settings(
  val share: Boolean,
  val port: Int,
  val username: String,
  val password: String,
  val relay: Relay?,
  val lang: String?,
  val sort: String = "speed", // how the Locations are listed (controller.js setSort): "speed" (the default), "free" or "name"
  val appsProxy: Boolean = false, // Raman Fox: the proxy open to other apps on this phone (Settings); off, whole-system mode's alone
  val antiDpiMode: String = "auto",
  val fragmentStrategy: String = "auto",
  val operatorOverride: String = "auto",
  val autoFailover: Boolean = true,
  val failoverOrder: String = "direct-relay-fronting",
  val killSwitch: Boolean = true,
  val autoReconnect: Boolean = true,
  val postConnectCheck: Boolean = true,
  val tunnelWatchdog: Boolean = true,
  val autoAccountSwitch: Boolean = true,
  val startOnBoot: Boolean = false,
  val theme: String = "classic",
  val regionPreset: String? = null,
  val customFragLength: String = "",
  val customFragInterval: String = "",
  val showSpeedBar: Boolean = true,
  val autoCleanIp: Boolean = false,
  val browserTls: Boolean = true,
  val outboundMode: String = "mozilla",
  val shadowsocks: ShadowsocksInfo? = null,
)

@Immutable data class CleanIpEntry(val ip: String, val ms: Int)

@Immutable
data class CleanIps(
  val fastly: CleanIpEntry?,
  val google: CleanIpEntry?,
  val cloudflare: CleanIpEntry?,
  val at: Long,
)

@Immutable
data class CleanIpState(
  val running: Boolean,
  val tested: Int = 0,
  val succeeded: Int = 0,
)

@Immutable
data class LiveStats(
  val rxBps: Long,
  val txBps: Long,
  val rxTotal: Long,
  val txTotal: Long,
  val connectedAt: Long,
  val history: List<Long>,
)

@Immutable
data class PingState(
  val running: Boolean,
  val ms: Int?,
  val ok: Boolean?,
  val at: Long,
)

@Immutable
data class OperatorState(
  val key: String,
  val label: String,
  val manual: Boolean,
  val manualId: String?,
  val learnedStrategy: String?,
  val learnedFront: String?,
  val preferRelay: Boolean,
  val successRate: Int? = null,
  val tries: Int = 0,
  val successes: Int = 0,
  val avgHandshakeMs: Int? = null,
  val cleanIps: CleanIps? = null,
)

@Immutable
data class NetCheckReport(
  val status: String,
  val summary: String,
  val route: String,
  val dpiStrategy: String,
  val ok: Int,
  val total: Int,
  val avgMs: Int,
  val speedKbps: Int,
  val leakStatus: String,
  val leakReasons: List<String>,
  val at: Long,
)

@Immutable data class NetCheckState(val running: Boolean, val report: NetCheckReport?)

@Immutable data class DpiResultRow(val strategy: String, val ok: Boolean, val ms: Int)

@Immutable
data class DpiTestReport(
  val host: String,
  val verdict: String,
  val recommended: String,
  val echAvailable: Boolean,
  val echPublicName: String?,
  val dnsPoisoned: Boolean,
  val results: List<DpiResultRow>,
  val at: Long,
)

@Immutable data class DpiTestState(val running: Boolean, val report: DpiTestReport?)

@Immutable data class ShareTg(val link: String, val qr: Qr?)

@Immutable data class Rule(val match: String, val via: String, val hits: Int, val app: String?)

@Immutable data class App(val id: String, val name: String)

@Immutable
data class Split(
  val default: String, // "vpn" or "direct"
  val defaultHits: Int,
  val smart: String?, // whose sites go direct: "ir" (Iran's), "ru" (Russia's) or null (none)
  val probe: Boolean,
  val smartHits: Int,
  val rules: List<Rule>,
  val recent: List<String>,
  val apps: List<App>?, // null: none here (iOS's)
  val appsLoading: Boolean,
  val canTypeApp: Boolean,
  val icons: Int,
  val push: Boolean = false, // notifications around the VPN (Split.kt's switch; the core's split.push)
  val vpnDns: Boolean = true, // Raman Fox: DNS through the VPN (Split.kt's switch; the core's split.dnsLocal, inverted)
)

@Immutable data class BlockList(val id: String, val on: Boolean, val state: String?, val count: Int)

@Immutable data class BlockRule(val match: String, val via: String)

@Immutable data class Shield(val lists: List<BlockList>, val rules: List<BlockRule>, val youtube: Boolean)

@Immutable data class RelayStats(val relayed: Long, val fronted: Long)

@Immutable data class RelayStep(val text: String, val tone: String?)

@Immutable
data class RelayTest(
  val id: Int,
  val via: String?,
  val from: String?,
  val steps: List<RelayStep>,
  val tone: String?, // done: ok, warn, error
  val title: String,
  val text: String,
  val closed: Boolean,
  val unsaved: Boolean,
  val old: Boolean,
)

/** A run of the update's notes, as GitHub set it (update.ts Span). */
@Immutable data class Span(val text: String, val code: Boolean, val b: Boolean, val i: Boolean, val s: Boolean, val href: String?)

/**
 * A heading, paragraph, list item or code block of the notes (update.ts Block). A post's (news.ts) may be a picture
 * too ("img": `src` which, by its SHA-256, `alt` what it shows, `w` by `h` pixels, `href` where a tap on it goes), or a
 * video ("video": on `site` its `id`, `href` its page, `src` its poster if it has one).
 */
@Immutable
data class Block(
  val kind: String,
  val depth: Int,
  val mark: String,
  val spans: List<Span>,
  val src: String? = null,
  val alt: String? = null,
  val w: Int = 0,
  val h: Int = 0,
  val href: String? = null,
  val site: String? = null,
  val id: String? = null,
) {
  companion object {
    fun list(a: JSONArray?): List<Block> = a.map { b ->
      Block(
        b.optString("kind"), b.optInt("depth"), b.optString("mark"),
        b.optJSONArray("spans").map { s -> Span(s.optString("text"), s.optBoolean("code"), s.optBoolean("b"), s.optBoolean("i"), s.optBoolean("s"), s.str("href")) },
        b.str("src"), b.str("alt"), b.optInt("w"), b.optInt("h"), b.str("href"), b.str("site"), b.str("id"),
      )
    }
  }
}

@Immutable data class Notes(val version: String, val blocks: List<Block>)

/**
 * A post of Foxhole's news as a screen shows it (news.ts PostView): its day ("2026-11-28"), the language its words are
 * in (the reader's, where the post has it), its description's blocks, its button's words and where it goes (none:
 * null), the other button's words where "Close" isn't it, and whether it's been shown here yet (`fresh`: not).
 */
@Immutable
data class Post(
  val id: String,
  val date: String,
  val lang: String,
  val title: String,
  val blocks: List<Block>,
  val submit: String?,
  val url: String?,
  val close: String?,
  val fresh: Boolean,
) {
  /** Its words run right to left (Persian's), whichever way the screens' do. */
  val rtl: Boolean get() = lang == "fa"

  /** How it begins: its first paragraph's words, for the list. */
  val begins: String get() = blocks.firstOrNull { it.kind == "p" }?.spans?.joinToString("") { it.text }.orEmpty().replace('\n', ' ')

  companion object {
    fun of(o: JSONObject) = Post(
      o.optString("id"), o.optString("date"), o.optString("lang", "en"), o.optString("title"), Block.list(o.optJSONArray("blocks")),
      o.str("submit")?.ifEmpty { null }, o.str("url")?.ifEmpty { null }, o.str("close")?.ifEmpty { null }, o.optBoolean("fresh"),
    )
  }
}

/**
 * The news in the state (news.ts NewsState): when the feed was issued, how many posts there are for this device and how
 * many of them not shown yet, the newest (its day and title: Settings' card), and the one to bring up now.
 */
@Immutable data class Posts(val at: String, val count: Int, val fresh: Int, val latest: Post?, val popup: Post?)

@Immutable
data class Update(
  val version: String,
  val auto: Boolean,
  val phase: String?, // downloading, installing
  val progress: Int?,
  val via: String?, // direct, vpn, relay
  val ready: Boolean,
  val error: String?,
  val file: String?,
  val notes: List<Notes>?,
)

@Immutable data class Paused(val code: String?, val net: String?)

@Immutable
data class State(
  val version: String,
  val news: String?,
  /** Foxhole's news (news.ts): null while there are none for this device, and from a core without them. */
  val posts: Posts?,
  /** Reduce Motion (motion.ts MotionView): null from a core without it. */
  val motion: MotionState?,
  /** The cards' badges (src/badges.ts), by card ("shield", "split"): "new" or "updated", till clicked 5 times or 2 weeks have gone by. */
  val badges: Map<String, String>,
  val netRules: Map<String, String>,
  val update: Update?,
  val auth: Auth,
  val email: String?,
  val countries: List<Country>,
  val servers: Servers?, // which of the countries' servers answer here: the Locations' head
  val listError: String?,
  val selected: String?,
  val active: String?,
  val global: String?,
  val globalOn: Boolean,
  val busy: Boolean,
  val connecting: String?,
  val offline: Offline?,
  val lost: String?,
  val message: Message?,
  val usage: Usage?,
  val accounts: List<Account>,
  val avatars: Int,
  val firefoxEmail: String?, // Firefox's account, where Firefox is signed in (computers only)
  val low: Low?,
  val notice: Notice?,
  val entitled: Boolean?,
  val unentitledAsk: Int,
  val switched: Int,
  val tv: Boolean, // an Android TV: signs in from another device
  val tvWait: TvWait?,
  val net: String?,
  val netChecking: Boolean,
  val ip: String?,
  val ipChecking: Boolean,
  val proxy: Proxy?,
  val splitSummary: String?,
  val settings: Settings,
  val lanIp: String?,
  val shareTg: ShareTg?,
  val fwHint: List<String>?,
  val settingsNote: Note?,
  val split: Split,
  val splitNote: Note?,
  val shield: Shield,
  val shieldNote: Note?,
  val relayOn: Boolean,
  val relayStats: RelayStats?,
  val caOk: Boolean?,
  val trustAsk: String?, // "relay" or "youtube"
  val restoring: Boolean,
  val blocked: Int,
  val blockedRegion: Boolean,
  val blockedHost: String?,
  val relayGot: Int,
  val relayTest: RelayTest?,
  val relayOld: Boolean,
  val paused: Paused?, // from the notification's Pause, or a network's rule
  val disguise: String?, // Look like a calculator's code, while disguised
  val operator: OperatorState? = null,
  val netCheck: NetCheckState? = null,
  val dpiTest: DpiTestState? = null,
  val cleanIp: CleanIpState? = null,
  val liveStats: LiveStats? = null,
  val ping: PingState? = null,
  val outboundTest: OutboundTestState? = null,
  val speedTest: SpeedTestState? = null,
) {
  /** The window's phase (app.js phase()): its colors and the orb's look. */
  val phase: Phase get() = when {
    restoring || busy -> Phase.BUSY
    globalOn -> Phase.GLOBAL
    active != null -> Phase.ON
    else -> Phase.OFF
  }

  /** A connect under way, which the orb's Cancel stops (controller.js cancelConnect); the rest of busy is waited for. */
  val cancellable: Boolean get() = busy && connecting != null && !restoring

  val signedIn: Boolean get() = auth.stage == "ready"

  fun country(code: String?): Country? = code?.let { c -> countries.find { it.code == c } }

  companion object {
    fun parse(o: JSONObject): State {
      val sp = o.obj("split") ?: JSONObject()
      val sh = o.obj("shield") ?: JSONObject()
      val st = o.obj("settings") ?: JSONObject()
      val auth = o.obj("auth") ?: JSONObject().put("stage", "checking")
      return State(
        version = o.optString("version"),
        news = o.str("news"),
        posts = o.obj("posts")?.let { n -> Posts(n.optString("at"), n.optInt("count"), n.optInt("fresh"), n.obj("latest")?.let(Post::of), n.obj("popup")?.let(Post::of)) },
        motion = o.obj("motion")?.let { m ->
          MotionState(m.optBoolean("reduced"), if (m.has("chosen") && !m.isNull("chosen")) m.optBoolean("chosen") else null, m.str("why"), m.str("notice"), m.obj("device") != null)
        },
        badges = o.obj("badges")?.let { b -> b.keys().asSequence().associateWith { b.optString(it) } } ?: emptyMap(),
        netRules = o.obj("netRules")?.let { r -> r.keys().asSequence().associateWith { r.optString(it) } } ?: emptyMap(),
        update = o.obj("update")?.let { u ->
          Update(
            u.optString("version"), u.optBoolean("auto"), u.str("phase"), if (u.isNull("progress")) null else u.optInt("progress"),
            u.str("via"), u.optBoolean("ready"), u.err("error"), u.str("file"),
            u.optJSONArray("notes")?.map { n ->
              Notes(n.optString("version"), Block.list(n.optJSONArray("blocks")))
            },
          )
        },
        auth = Auth(auth.optString("stage", "checking"), auth.err("error"), auth.str("email"), auth.str("id"), auth.str("blocked"), auth.str("net")),
        email = o.str("email"),
        countries = o.optJSONArray("countries").map { c ->
          Country(
            c.optString("code"), c.optString("name"), c.optString("name"), c.optBoolean("locked"), c.optBoolean("available"),
            c.obj("here")?.let { h -> Here(h.optString("s"), h.optInt("ms")) }, c.str("to"),
            if (c.has("score") && !c.isNull("score")) c.optInt("score") else null,
          )
        },
        servers = o.obj("servers")?.let {
          Servers(it.optBoolean("checking"), it.optInt("done"), it.optInt("total"), it.optBoolean("looked"), it.optInt("ok"), it.optInt("of"), if (it.isNull("at")) null else it.optLong("at"))
        },
        listError = o.str("listError"),
        selected = o.str("selected"),
        active = o.str("active"),
        global = o.str("global"),
        globalOn = o.optBoolean("globalOn"),
        busy = o.optBoolean("busy"),
        connecting = o.str("connecting"),
        offline = o.obj("offline")?.let { Offline(it.str("code"), it.str("why"), it.optInt("tries"), it.optBoolean("checking")) },
        lost = o.str("lost"),
        message = o.obj("message")?.let { m ->
          Message(m.optInt("id"), m.optString("tone"), m.optString("text"), m.str("line"), m.obj("act")?.let { Act(it.optString("kind"), it.str("code"), it.str("from")) })
        },
        usage = Usage.of(o.obj("usage")),
        accounts = o.optJSONArray("accounts").map { a ->
          Account(a.optString("id"), a.optBoolean("current"), a.optBoolean("firefox"), a.optBoolean("send"), a.str("email"), Usage.of(a.obj("usage")), a.err("error"))
        },
        avatars = o.optInt("avatars"),
        firefoxEmail = o.str("firefoxEmail"),
        low = o.obj("low")?.let { Low(it.str("email"), it.optString("left")) },
        notice = o.obj("notice")?.let { Notice(it.optInt("id"), it.str("kind"), it.optString("title"), it.optString("text")) },
        entitled = if (o.isNull("entitled")) null else o.optBoolean("entitled"),
        unentitledAsk = o.optInt("unentitledAsk"),
        switched = o.optInt("switched"),
        tv = o.optBoolean("tv"),
        tvWait = o.obj("tvWait")?.let { w ->
          TvWait(w.optString("code"), w.str("host"), Qr.of(w.obj("qr")), w.str("want"), w.optJSONArray("fw").strings(), w.err("error"))
        },
        net = o.str("net"),
        netChecking = o.optBoolean("netChecking"),
        ip = o.str("ip"),
        ipChecking = o.optBoolean("ipChecking"),
        proxy = o.obj("proxy")?.let { Proxy(it.optString("addr"), it.optBoolean("shared"), it.optBoolean("internal")) },
        splitSummary = o.str("splitSummary"),
        settings = Settings(
          st.optBoolean("share"), st.optInt("port", 1080), st.optString("username"), st.optString("password"),
          st.obj("relay")?.let { Relay(it.optString("deploymentId"), it.optBoolean("set")) }, st.str("lang"), st.str("sort") ?: "speed",
          st.optBoolean("appsProxy"),
          antiDpiMode = st.str("antiDpiMode") ?: "auto",
          fragmentStrategy = st.str("fragmentStrategy") ?: "auto",
          operatorOverride = st.str("operatorOverride") ?: "auto",
          autoFailover = st.optBoolean("autoFailover", true),
          failoverOrder = st.str("failoverOrder") ?: "direct-relay-fronting",
          killSwitch = st.optBoolean("killSwitch", true),
          autoReconnect = st.optBoolean("autoReconnect", true),
          postConnectCheck = st.optBoolean("postConnectCheck", true),
          tunnelWatchdog = st.optBoolean("tunnelWatchdog", true),
          autoAccountSwitch = st.optBoolean("autoAccountSwitch", true),
          startOnBoot = st.optBoolean("startOnBoot", false),
          theme = st.str("theme") ?: "classic",
          regionPreset = st.str("regionPreset"),
          customFragLength = st.optString("customFragLength", ""),
          customFragInterval = st.optString("customFragInterval", ""),
          showSpeedBar = st.optBoolean("showSpeedBar", true),
          autoCleanIp = st.optBoolean("autoCleanIp", false),
          browserTls = st.optBoolean("browserTls", true),
          outboundMode = st.str("outboundMode") ?: "mozilla",
          shadowsocks = st.obj("shadowsocks")?.let { ss ->
            ShadowsocksInfo(
              ss.optString("host"),
              ss.optInt("port"),
              ss.optString("method"),
              ss.str("name"),
              ss.optBoolean("set"),
              plugin = ss.str("plugin"),
              pluginHost = ss.str("pluginHost"),
              pluginPath = ss.str("pluginPath"),
              pluginTls = ss.optBoolean("pluginTls", false),
            )
          },
        ),
        lanIp = o.str("lanIp"),
        shareTg = o.obj("shareTg")?.let { ShareTg(it.optString("link"), Qr.of(it.obj("qr"))) },
        fwHint = o.optJSONArray("fwHint")?.strings(),
        settingsNote = Note.of(o.obj("settingsNote")),
        split = Split(
          sp.optString("default", "vpn"), sp.optInt("defaultHits"), sp.str("smart"), sp.optBoolean("probe"), sp.optInt("smartHits"),
          sp.optJSONArray("rules").map { r -> Rule(r.optString("match"), r.optString("via"), r.optInt("hits"), r.str("app")) },
          sp.optJSONArray("recent").strings(),
          if (sp.isNull("apps")) null else sp.optJSONArray("apps").map { a -> App(a.optString("id"), a.optString("name")) },
          sp.optBoolean("appsLoading"), sp.optBoolean("canTypeApp"), sp.optInt("icons"),
          push = sp.optBoolean("push"),
          vpnDns = sp.optBoolean("vpnDns", true),
        ),
        splitNote = Note.of(o.obj("splitNote")),
        shield = Shield(
          sh.optJSONArray("lists").map { l -> BlockList(l.optString("id"), l.optBoolean("on"), l.str("state"), l.optInt("count")) },
          sh.optJSONArray("rules").map { r -> BlockRule(r.optString("match"), r.optString("via")) },
          sh.optBoolean("youtube"),
        ),
        shieldNote = Note.of(o.obj("shieldNote")),
        relayOn = o.optBoolean("relayOn"),
        relayStats = o.obj("relayStats")?.let { RelayStats(it.optLong("relayed"), it.optLong("fronted")) },
        caOk = if (o.isNull("caOk")) null else o.optBoolean("caOk"),
        trustAsk = o.opt("trustAsk").let { if (it is String) it else if (it == true) "relay" else null },
        restoring = o.optBoolean("restoring"),
        blocked = o.optInt("blocked"),
        blockedRegion = o.optBoolean("blockedRegion"),
        blockedHost = o.str("blockedHost"),
        relayGot = o.optInt("relayGot"),
        relayTest = o.obj("relayTest")?.let { r ->
          RelayTest(
            r.optInt("id"), r.str("via"), r.str("from"), r.optJSONArray("steps").map { RelayStep(it.optString("text"), it.str("tone")) },
            r.str("tone"), r.optString("title"), r.optString("text"), r.optBoolean("closed"), r.optBoolean("unsaved"), r.optBoolean("old"),
          )
        },
        relayOld = o.optBoolean("relayOld"),
        paused = o.obj("paused")?.let { Paused(it.str("code"), it.str("net")) },
        disguise = o.str("disguise"),
        operator = o.obj("operator")?.let { op ->
          OperatorState(
            op.optString("key", "default"), op.optString("label", "Default"), op.optBoolean("manual"),
            op.str("manualId"), op.str("learnedStrategy"), op.str("learnedFront"), op.optBoolean("preferRelay"),
            successRate = if (op.has("successRate") && !op.isNull("successRate")) op.optInt("successRate") else null,
            tries = op.optInt("tries", 0),
            successes = op.optInt("successes", 0),
            avgHandshakeMs = if (op.has("avgHandshakeMs") && !op.isNull("avgHandshakeMs")) op.optInt("avgHandshakeMs") else null,
            cleanIps = op.obj("cleanIps")?.let { ci ->
              fun entry(k: String) = ci.obj(k)?.let { CleanIpEntry(it.optString("ip"), it.optInt("ms")) }
              CleanIps(entry("fastly"), entry("google"), entry("cloudflare"), ci.optLong("at"))
            },
          )
        },
        netCheck = o.obj("netCheck")?.let { nc ->
          NetCheckState(
            nc.optBoolean("running"),
            nc.obj("report")?.let { r ->
              NetCheckReport(
                r.optString("status"), r.optString("summary"), r.optString("route"), r.optString("dpiStrategy"),
                r.optInt("ok"), r.optInt("total"), r.optInt("avgMs"), r.optInt("speedKbps"),
                r.optString("leakStatus"), r.optJSONArray("leakReasons").strings(), r.optLong("at"),
              )
            },
          )
        },
        dpiTest = o.obj("dpiTest")?.let { dt ->
          DpiTestState(
            dt.optBoolean("running"),
            dt.obj("report")?.let { r ->
              DpiTestReport(
                r.optString("host"), r.optString("verdict"), r.optString("recommended"),
                r.optBoolean("echAvailable"), r.str("echPublicName"), r.optBoolean("dnsPoisoned"),
                r.optJSONArray("results").map { x -> DpiResultRow(x.optString("strategy"), x.optBoolean("ok"), x.optInt("ms")) },
                r.optLong("at"),
              )
            },
          )
        },
        cleanIp = o.obj("cleanIp")?.let { ci ->
          val rep = ci.obj("report")
          CleanIpState(ci.optBoolean("running"), rep?.optInt("tested") ?: 0, rep?.optInt("succeeded") ?: 0)
        },
        liveStats = o.obj("liveStats")?.let { ls ->
          val hArr = ls.optJSONArray("history")
          val hist = if (hArr != null) List(hArr.length()) { hArr.optLong(it) } else emptyList()
          LiveStats(ls.optLong("rxBps"), ls.optLong("txBps"), ls.optLong("rxTotal"), ls.optLong("txTotal"), ls.optLong("connectedAt"), hist)
        },
        ping = o.obj("ping")?.let { pg ->
          PingState(
            pg.optBoolean("running"),
            if (pg.has("ms") && !pg.isNull("ms")) pg.optInt("ms") else null,
            if (pg.has("ok") && !pg.isNull("ok")) pg.optBoolean("ok") else null,
            pg.optLong("at"),
          )
        },
        outboundTest = o.obj("outboundTest")?.let { ot ->
          OutboundTestState(
            ot.optBoolean("running"),
            ot.obj("result")?.let { r ->
              OutboundTestResult(
                r.optString("mode", "mozilla"),
                r.optBoolean("ok"),
                r.optJSONArray("hops").map { h ->
                  HopCheck(h.optString("hop"), h.optBoolean("ok"), h.str("ip"), h.str("country"), h.optInt("ms"), h.str("error"))
                },
                r.optLong("at"),
              )
            },
          )
        },
        speedTest = o.obj("speedTest")?.let { sp2 ->
          SpeedTestState(
            sp2.optBoolean("running"),
            sp2.obj("progress")?.let { pr ->
              SpeedProgress(
                pr.optString("phase", "ping"),
                pr.optInt("progress", 0),
                if (pr.has("pingMs") && !pr.isNull("pingMs")) pr.optInt("pingMs") else null,
                if (pr.has("jitterMs") && !pr.isNull("jitterMs")) pr.optInt("jitterMs") else null,
                if (pr.has("downMbps") && !pr.isNull("downMbps")) pr.optDouble("downMbps") else null,
                if (pr.has("upMbps") && !pr.isNull("upMbps")) pr.optDouble("upMbps") else null,
                pr.optLong("bytesUsed", 0L),
              )
            },
            sp2.str("error"),
            sp2.optJSONArray("history").map { hr ->
              SpeedResult(
                hr.optString("id"),
                hr.optLong("at"),
                hr.optInt("pingMs"),
                hr.optInt("jitterMs"),
                hr.optDouble("downMbps"),
                hr.optDouble("upMbps"),
                hr.optLong("bytesUsed"),
                hr.optString("location"),
                hr.optString("outboundMode", "mozilla"),
              )
            },
          )
        },
      )
    }
  }
}

enum class Phase { OFF, BUSY, ON, GLOBAL }
