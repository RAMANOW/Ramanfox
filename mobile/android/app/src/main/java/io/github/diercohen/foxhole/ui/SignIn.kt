package io.github.diercohen.foxhole.ui

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebChromeClient
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import io.github.diercohen.foxhole.R
import org.json.JSONObject

// ── Mozilla's sign-in ───────────────────────────────────────────────────────────────────────────────────────
// Mozilla's sign-in as Firefox opens it for its VPN (the desktop app's is gui/signin.cjs): the page talks to the browser
// in WebChannel messages, which CHANNEL answers as Firefox would, and hands it the signed-in session, which Firefox
// keeps in its profile and Foxhole gets the VPN's token with (AUTH.md). The page sends them only to Firefox: the
// WebView says it's Firefox.

/** Mozilla's sign-in page, its WebChannel's Firefox side, and what may open in it. */
object Fxa {
  const val ORIGIN = "https://accounts.firefox.com"
  private const val CLIENT_ID = "5882386c6d801776"

  /** Firefox on Windows, a version of now (a new one comes every 4 weeks; 144 came out 2025-10-14). */
  fun userAgent(now: Long = System.currentTimeMillis()): String {
    val v = 144 + Math.floorDiv(now - FIREFOX_144, 28L * 86_400_000L)
    return "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:$v.0) Gecko/20100101 Firefox/$v.0"
  }

  private val FIREFOX_144 = java.time.LocalDate.of(2025, 10, 14).atStartOfDay(java.time.ZoneOffset.UTC).toInstant().toEpochMilli()

  private const val B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

  /** 43 base64url characters, as a SHA-256 in base64url: what the page takes for the OAuth state and PKCE challenge. */
  private fun random43(): String {
    val r = java.security.SecureRandom()
    return String(CharArray(43) { i -> B64URL[r.nextInt(64) and (if (i == 42) 0x3c else 0x3f)] })
  }

  /** The page Firefox opens to sign in for its VPN. Its OAuth code goes unused (no one has the challenge's verifier). */
  fun url(): String {
    val q = linkedMapOf(
      "context" to "oauth_webchannel_v1", "service" to "vpn", "client_id" to CLIENT_ID, "state" to random43(),
      "code_challenge" to random43(), "code_challenge_method" to "S256", "access_type" to "offline",
      "response_type" to "code", "action" to "email", "entrypoint" to "foxhole",
    )
    return "$ORIGIN/?" + q.entries.joinToString("&") { (k, v) -> "$k=${Uri.encode(v)}" }
  }

  /** The JavaScript name the page's messages come out by (SignIn's listener). */
  const val NAME = "foxholeSignIn"

  /** Firefox's side of the page's WebChannel, enough for the sign-in: the session comes out to the app. */
  val CHANNEL = """(() => {
  if (location.origin !== "$ORIGIN" || window.foxholeChannel || !window.$NAME) return;
  window.foxholeChannel = true;
  const post = (m) => window.$NAME.postMessage(JSON.stringify(m));
  const reply = (command, messageId, data) =>
    window.dispatchEvent(new CustomEvent("WebChannelMessageToContent", { detail: { id: "account_updates", message: { command, messageId, data } } }));
  window.addEventListener("WebChannelMessageToChrome", (e) => {
    let d;
    try { d = typeof e.detail === "string" ? JSON.parse(e.detail) : e.detail; } catch (err) { return; }
    if (!d || d.id !== "account_updates" || !d.message) return;
    const { command, messageId, data } = d.message;
    if (command === "fxaccounts:fxa_status")
      reply(command, messageId, { clientId: "$CLIENT_ID", capabilities: { engines: [], multiService: true, pairing: false, choose_what_to_sync: false, keys_optional: true, can_link_account_uid: true } });
    else if (command === "fxaccounts:can_link_account") reply(command, messageId, { ok: true });
    else if (command === "fxaccounts:oauth_flow_is_active") reply(command, messageId, { isActive: true });
    else if (command === "fxaccounts:login" && data && data.sessionToken)
      post({ t: "login", account: { email: data.email, sessionToken: data.sessionToken, uid: data.uid, verified: !!data.verified } });
    else if (command === "fxaccounts:oauth_login") post({ t: "done" });
  });
})();
true;"""

  /** Mozilla's own sites (and the Google and Apple sign-ins it offers) open in the sign-in; any other link, in the browser. */
  val HOSTS = Regex("""^https://([\w-]+\.)*(firefox\.com|mozilla\.org|mozilla\.com|google\.com|gstatic\.com|apple\.com)(/|$)""")

  @Volatile
  private var part: String? = null

  /**
   * Foxhole's part in the page (gui/signinpage.js, in the app's files), in the page's own world as CHANNEL is: once the
   * user's part is over it covers Mozilla's page, whose own last step ends in a red alert ("One moment…" while the core
   * asks Mozilla, then "Signed in" till the core puts the page away). "" where the app's files have none: the page
   * goes without.
   */
  fun part(ctx: Context): String = part ?: (try {
    ctx.assets.open("signinpage.js").bufferedReader().use { it.readText() }
  } catch (e: java.io.IOException) {
    Log.w("foxhole", "sign-in page: no signinpage.js in the app's files")
    ""
  }).also { part = it }

  /**
   * Foxhole's word to its part in the page (signinpage.js foxholeSignInPage): the cover's words in the screens'
   * language, Reduce Motion (`calm`), and what the core has it show (`cover`: Client.signInCover's line), if anything.
   */
  fun say(cover: String?, w: Words, calm: Boolean): String {
    val m = JSONObject()
    if (cover != null) try {
      val line = JSONObject(cover)
      line.optString("state").takeIf { it == "done" || it == "none" }?.let { m.put("state", it) }
      if (line.has("n")) m.put("n", line.optLong("n"))
    } catch (e: org.json.JSONException) {
      // not a line of the core's: its words only
    }
    m.put("words", JSONObject().put("wait", w.t("One moment…")).put("done", w.t("Signed in")).put("doneText", w.t("Foxhole is finishing up. This page closes by itself.")))
    m.put("rtl", w.rtl).put("calm", calm)
    return "window.foxholeSignInPage && window.foxholeSignInPage($m);"
  }

  /** The sign-in page's message: what it hands over to the core, which keeps it till Mozilla has confirmed it (fxalogin.ts PageSignIn). */
  fun heard(json: String) {
    val m = try {
      JSONObject(json)
    } catch (e: org.json.JSONException) {
      return
    }
    when (m.optString("t")) {
      "login" -> m.optJSONObject("account")?.let { Client.send(JSONObject().put("t", "signedIn").put("account", it)) }
      // the page's last step, once the sign-in is confirmed (as by a code from the email)
      "done" -> Client.signInDone()
      // Foxhole's part in the page (part): Mozilla's told the page the user's part is over, and it's covered meanwhile
      "wait" -> Client.send(JSONObject().put("t", "signInWait").put("n", m.optLong("n")))
    }
  }

  /**
   * Chrome's versions for Mozilla's page: below NEEDS it can't run (its scripts use ?. and globalThis; WebView 69,
   * Android 9's, shows a blank page), and from WORKS on, it's been seen to. In between, the page's own scripts failing
   * to run in it (as SignIn's console has them) say it's too old.
   */
  const val NEEDS = 80
  const val WORKS = 124

  /** A script of Mozilla's sign-in failing to run in a WebView older than WORKS: what it is is too new for it. */
  fun broken(level: ConsoleMessage.MessageLevel, message: String, source: String?) =
    level == ConsoleMessage.MessageLevel.ERROR &&
      Regex("""^Uncaught (SyntaxError|ReferenceError\b|TypeError: .* is not a function)""").containsMatchIn(message) &&
      source != null && Regex("""^https://([\w-]+\.)*accounts\.firefox\.com/""").containsMatchIn(source)

  /** The WebView's version (its major, as Chrome's), or null if Android doesn't say. */
  fun webViewVersion(ctx: Context): Pair<String, Int?>? {
    val info = WebViewCompat.getCurrentWebViewPackage(ctx) ?: return null
    return info.packageName to info.versionName?.substringBefore('.')?.toIntOrNull()
  }
}

/**
 * Mozilla's sign-in page, over everything while the core wants it (its `signIn` line): a bar with its title and ✕,
 * then the page, in from the bottom. Closed before it's done (✕, Back with nowhere to go back to in it), the core asks
 * Mozilla once more. Once the user's part is over, Foxhole's part in the page covers Mozilla's (Fxa.part), as the core
 * says (its `signInPage` line), till the core puts the page away.
 */
@Composable
fun SignInPage(nav: Nav) {
  val open by Client.signingIn.collectAsState()
  SideEffect { nav.page(open) }
  val slide = remember { Animatable(0f) }
  var shown by remember { mutableStateOf(false) }
  if (open) shown = true
  LaunchedEffect(open) {
    slide.animateTo(if (open) 1f else 0f, tween(if (open) 320 else 260, easing = Out))
    if (!open) shown = false
  }
  if (!shown) return
  val p = LocalPalette.current
  val w = LocalWords.current
  val ctx = LocalContext.current
  var loading by remember { mutableStateOf(true) }
  var loaded by remember { mutableStateOf(0) } // the pages loaded in it (the edge's check of the browser, then Mozilla's page)
  var web by remember { mutableStateOf<WebView?>(null) }
  val cover by Client.signInCover.collectAsState()
  // a WebView too old for the page (its package and version): known by its version, or as the page fails in it
  val version = remember { Fxa.webViewVersion(ctx) }
  var tooOld by remember { mutableStateOf(version?.takeIf { (it.second ?: Fxa.NEEDS) < Fxa.NEEDS }) }
  val unsure = version?.second?.let { it < Fxa.WORKS } == true
  // Back: a step back in the page (Mozilla's steps are its history), and once there's none, the page closes
  nav.pageBack = { web?.takeIf { it.canGoBack() }?.let { it.goBack(); true } ?: false }
  Column(
    Modifier.fillMaxSize()
      .graphicsLayer { translationY = (1f - slide.value) * size.height }
      .background(Color(0xFF100C1A))
      .pointerInput(Unit) { detectTapGestures { } }
      .windowInsetsPadding(WindowInsets.safeDrawing)
      .layer(nav, Layer.PAGE),
  ) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
      CssText(w.t("Sign in to your Mozilla account"), Modifier.weight(1f), style = baseText().css(17f, 700, p.ink, lineHeight = 1.3f), maxLines = 2)
      Box(Modifier.size(36.dp).tap(999.dp, pressed = 0.9f, label = w.t("Close")) { Client.closeSignIn() }, contentAlignment = Alignment.Center) {
        Ico(R.drawable.ic_close, size = 20.dp, tint = p.ink2)
      }
    }
    Box(Modifier.weight(1f).fillMaxWidth()) {
      val old = tooOld
      if (old != null) OldWebView(old, nav)
      else {
        AndroidView(
          factory = { c -> signInView(c, onLoaded = { loading = false; loaded++ }, onBroken = if (unsure) ({ tooOld = version }) else null).also { web = it } },
          modifier = Modifier.fillMaxSize(),
          onRelease = { it.destroy() },
        )
        if (loading) Box(Modifier.fillMaxSize().background(Color(0xFF07060C)), contentAlignment = Alignment.Center) { Spinner(36.dp, p.fox) }
      }
    }
  }
  // Foxhole's part in the page: its words, and what the core has it show over Mozilla's; to each page loaded, anew
  val still = Motion.still
  LaunchedEffect(cover, web, loaded, w, still) {
    if (loaded > 0) web?.evaluateJavascript(Fxa.say(cover, w, still), null)
  }
  // a TV: the remote goes into the page once it's there
  val tv = LocalTv.current
  LaunchedEffect(loading) {
    if (!loading && tv) web?.requestFocus()
  }
}

/** The page's WebView: as Firefox, nothing kept from before, Mozilla's sites only, its channel there before the page's scripts. */
@SuppressLint("SetJavaScriptEnabled")
private fun signInView(ctx: Context, onLoaded: () -> Unit, onBroken: (() -> Unit)?): WebView {
  // a fresh sign-in each time (to switch accounts too), nothing left behind: it's the app's only WebView
  CookieManager.getInstance().removeAllCookies(null)
  CookieManager.getInstance().flush()
  WebStorage.getInstance().deleteAllData()
  val v = WebView(ctx)
  v.clearCache(true)
  v.clearFormData()
  v.clearHistory()
  v.setBackgroundColor(android.graphics.Color.rgb(7, 6, 12))
  with(v.settings) {
    javaScriptEnabled = true
    domStorageEnabled = true
    userAgentString = Fxa.userAgent()
    setSupportMultipleWindows(false)
    cacheMode = WebSettings.LOAD_NO_CACHE
    @Suppress("DEPRECATION")
    saveFormData = false
    allowFileAccess = false
    allowContentAccess = false
  }
  CookieManager.getInstance().setAcceptThirdPartyCookies(v, true) // the Google and Apple sign-ins it offers
  // the page's messages: from Mozilla's sign-in only (its origin, as WebView says; on an older WebView, its URL)
  val early = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
  if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
    WebViewCompat.addWebMessageListener(v, Fxa.NAME, setOf(Fxa.ORIGIN)) { _, message, origin, _, _ ->
      if (origin.toString() == Fxa.ORIGIN) message.data?.let(Fxa::heard)
    }
  } else {
    val main = Handler(Looper.getMainLooper())
    v.addJavascriptInterface(
      object {
        @JavascriptInterface
        fun postMessage(json: String) = main.post { if (v.url?.let { it == Fxa.ORIGIN || it.startsWith(Fxa.ORIGIN + "/") } == true) Fxa.heard(json) }
      },
      Fxa.NAME,
    )
  }
  // the channel at the document's start, before the page's scripts; an older WebView can't: as a page starts loading
  // (which can still be the page before) and again once it has. Foxhole's part in the page goes in with it
  val part = Fxa.part(ctx)
  if (early) {
    WebViewCompat.addDocumentStartJavaScript(v, Fxa.CHANNEL, setOf(Fxa.ORIGIN))
    if (part.isNotEmpty()) WebViewCompat.addDocumentStartJavaScript(v, part, setOf(Fxa.ORIGIN))
  }
  val inject = { view: WebView ->
    view.evaluateJavascript(Fxa.CHANNEL, null)
    if (part.isNotEmpty()) view.evaluateJavascript(part, null)
  }
  v.webViewClient = object : WebViewClient() {
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
      val url = request.url.toString()
      if (Fxa.HOSTS.containsMatchIn(url)) return false
      try {
        view.context.startActivity(Intent(Intent.ACTION_VIEW, request.url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      } catch (e: ActivityNotFoundException) {
        // nothing opens it: it stays where it is
      }
      return true
    }

    override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
      if (!early) inject(view)
    }

    override fun onPageFinished(view: WebView, url: String?) {
      if (!early) inject(view)
      onLoaded()
    }
  }
  // a WebView not yet seen to run the page: whether it can't, as the page's scripts fail in it
  if (onBroken != null) v.webChromeClient = object : WebChromeClient() {
    override fun onConsoleMessage(m: ConsoleMessage): Boolean {
      if (Fxa.broken(m.messageLevel(), m.message(), m.sourceId())) onBroken()
      return false
    }
  }
  Log.i("foxhole", "sign-in page: WebView ${Fxa.webViewVersion(ctx)}, channel ${if (early) "at the start" else "injected"}")
  v.loadUrl(Fxa.url())
  return v
}

/** The WebView apps by their packages, as people know them. */
private val WEBVIEWS = mapOf("com.android.chrome" to "Chrome", "com.google.android.webview" to "Android System WebView")

/**
 * Mozilla's page can't run in this WebView: which app to update, and where; or a sign-in from another device, with
 * Foxhole on it, signed in.
 */
@Composable
private fun OldWebView(old: Pair<String, Int?>, nav: Nav) {
  val p = LocalPalette.current
  val w = LocalWords.current
  val ctx = LocalContext.current
  val (pkg, major) = old
  val app = WEBVIEWS[pkg] ?: pkg.ifEmpty { "WebView" }
  Column(
    Modifier.fillMaxSize().background(Color(0xFF07060C)).scrolls(androidx.compose.foundation.rememberScrollState()).padding(28.dp),
    verticalArrangement = Arrangement.spacedBy(18.dp, Alignment.CenterVertically),
  ) {
    CssText(w.t("Update {}", app), style = baseText().css(24f, 800, p.ink, lineHeight = 1.25f))
    CssText(
      w.t("Mozilla's sign-in page needs a newer {}: version {} is on this device. Update it from Google Play or your app store, or sign in from another device.", app, major?.toString() ?: "?"),
      style = baseText().css(16f, color = p.ink.copy(alpha = 0.75f), lineHeight = 1.5f),
    )
    androidx.compose.foundation.layout.FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
      if (pkg.isNotEmpty()) Btn(w.t("Open in Google Play"), icon = R.drawable.ic_external, primary = true) {
        try {
          ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=$pkg")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: ActivityNotFoundException) {
          // no store, nor a browser: the words say what to do
        }
      }
      Btn(w.t("Sign in from another device"), icon = R.drawable.ic_monitor) {
        Client.closeSignIn()
        nav.show(DialogId.TV_WAIT)
      }
    }
  }
}
