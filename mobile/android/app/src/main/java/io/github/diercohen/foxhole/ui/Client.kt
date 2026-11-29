package io.github.diercohen.foxhole.ui

import android.content.Context
import android.util.Log
import androidx.compose.ui.graphics.asImageBitmap
import io.github.diercohen.foxhole.Core
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** An action the core refused or that failed: its message, as the core says it (English: tr() translates it). */
class ActError(message: String) : Exception(message)

/** A line of the log, numbered in the order it came: what it's known by as older lines go. */
data class LogLine(val n: Long, val text: String)

/**
 * The screens' way to the core (Core.kt), as gui/preload.cjs is the desktop window's: the latest state, in the language
 * Settings has, the log, and the actions, each answered by its reply. One for the process: the core outlives the
 * screens while connected, and so does what it last said.
 */
object Client {
  private const val TAG = "foxhole"
  private const val LOG_LINES = 1000

  private val raw = MutableStateFlow<State?>(null) // as the core said it, in English
  private val shown = MutableStateFlow<State?>(null)
  private val words = MutableStateFlow(Words.EN)
  private val lines = MutableStateFlow<List<LogLine>>(emptyList())
  private val lineCount = AtomicLong()
  private val signIn = MutableStateFlow(false)
  private val cover = MutableStateFlow<String?>(null)

  /** Android's question whether the notification may be shown, asked once while the app runs (App.kt AskNotify). */
  @Volatile var notifyAsked = false

  /** A TV's link (its QR code's, http://host/#x.y), from the camera app's foxhole://tv?l=…: Sign in a TV or phone takes it. */
  val tvLink = MutableStateFlow<String?>(null)

  /** The state, its words in the screens' language (Words.localize); null till the core first says it. */
  val state: StateFlow<State?> = shown.asStateFlow()

  /** The screens' language and its words: Settings' (the state's), else as it was last time. */
  val language: StateFlow<Words> = words.asStateFlow()

  /** The log, its last 1000 lines. */
  val log: StateFlow<List<LogLine>> = lines.asStateFlow()

  /** Mozilla's sign-in page is wanted: the core asks for it, and puts it away once it's signed in with. */
  val signingIn: StateFlow<Boolean> = signIn.asStateFlow()

  /**
   * What the core has Foxhole's part in Mozilla's page show over it (gui/signinpage.js; ui/SignIn.kt passes it on): its
   * "signInPage" line as it came ("done": the user's part is over; "none": Mozilla's page again); null for a page
   * newly opened.
   */
  val signInCover: StateFlow<String?> = cover.asStateFlow()

  private val pictures = MutableStateFlow<Map<String, androidx.compose.ui.graphics.ImageBitmap>>(emptyMap())
  private var picturesAsked = -1

  /** The accounts' pictures by email, lowercase (Mozilla's profile pictures, asked for apart from the state: avatars). */
  val avatars: StateFlow<Map<String, androidx.compose.ui.graphics.ImageBitmap>> = pictures.asStateFlow()

  private val icons = MutableStateFlow<Map<String, androidx.compose.ui.graphics.ImageBitmap>>(emptyMap())
  private var iconsAsked = -1

  /** The apps' icons by id (asked for apart from the state, as their count changes: app.js appIcons). */
  val appIcons: StateFlow<Map<String, androidx.compose.ui.graphics.ImageBitmap>> = icons.asStateFlow()

  /** For what's done after a tap and needn't be waited for. */
  val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

  private val waiting = ConcurrentHashMap<Long, CompletableDeferred<Any?>>()
  private val seq = AtomicLong()
  private var started = false
  private lateinit var app: Context

  /** Starts the core (once), and listens to it. */
  fun start(context: Context) {
    synchronized(this) {
      if (!started) {
        started = true
        app = context.applicationContext
        words.value = Words.load(app, Words.saved(app))
        Core.listeners += ::received
      }
    }
    Core.start(context)
  }

  private fun received(line: String) {
    val m = try {
      JSONObject(line)
    } catch (e: JSONException) {
      return
    }
    when (m.optString("t")) {
      "state" -> try {
        val s = State.parse(m.getJSONObject("s"))
        raw.value = s
        val lang = s.settings.lang ?: DEFAULT_LANG
        if (lang != words.value.lang) words.value = Words.load(app, lang).also { Words.save(app, lang) }
        shown.value = words.value.localize(s)
        if (s.avatars != picturesAsked) {
          picturesAsked = s.avatars
          scope.launch { loadAvatars() }
        }
        if (s.split.icons != iconsAsked) {
          iconsAsked = s.split.icons
          scope.launch { loadIcons() }
        }
      } catch (e: Exception) {
        Log.w(TAG, "the state: ${e.message}", e)
      }
      "log" -> {
        val added = m.optJSONArray("lines").strings().map { LogLine(lineCount.getAndIncrement(), it) }
        lines.value = (lines.value + added).takeLast(LOG_LINES)
      }
      "reply" -> {
        val w = waiting.remove(m.optLong("id")) ?: return
        if (m.has("error")) w.completeExceptionally(ActError(m.optString("error")))
        else w.complete(m.opt("v").takeUnless { it == JSONObject.NULL })
      }
      "signIn" -> {
        val open = m.optBoolean("open", true)
        if (open && !signIn.value) cover.value = null // a new page: nothing over it yet
        signIn.value = open
      }
      "signInPage" -> cover.value = line
    }
  }

  /** Asks the core for an action (one of node/main.mjs ACTIONS) and waits for its answer: a JSON value, or null. */
  suspend fun act(name: String, vararg args: Any?): Any? {
    val id = seq.incrementAndGet()
    val answer = CompletableDeferred<Any?>()
    waiting[id] = answer
    val list = JSONArray()
    for (a in args) list.put(json(a))
    Core.send(JSONObject().put("t", "act").put("id", id).put("name", name).put("args", list).toString())
    return answer.await()
  }

  /** An action whose answer isn't waited for; a failure is logged (the core says it in the state too, where it matters). */
  fun fire(name: String, vararg args: Any?) {
    scope.launch {
      try {
        act(name, *args)
      } catch (e: ActError) {
        Log.w(TAG, "$name: ${e.message}")
      }
    }
  }

  /** A line of the app's own to the core: the sign-in page's, whether the app's on screen. */
  fun send(line: JSONObject) = Core.send(line.toString())

  /** Mozilla's page closed before it was done (its ✕, Back): the core asks Mozilla once more. */
  fun closeSignIn() {
    signIn.value = false
    send(JSONObject().put("t", "signInClosed"))
  }

  /**
   * Mozilla's page's last step: the sign-in's confirmed. The page stays, saying so (signInCover), till the core has
   * signed in with it and puts it away; with nothing to sign in with, the core puts it away at once.
   */
  fun signInDone() = send(JSONObject().put("t", "signInDone"))

  /** The newest state, asked for (as app.js does after an account's notice): localized, and shown. */
  suspend fun refresh() {
    val v = act("state") as? JSONObject ?: return
    val s = State.parse(v)
    raw.value = s
    shown.value = words.value.localize(s)
  }

  /** The Logs opened: all the core has, from its start. */
  suspend fun loadLog() {
    val all = act("logs") as? JSONArray ?: return
    lines.value = all.strings().takeLast(LOG_LINES).map { LogLine(lineCount.getAndIncrement(), it) }
  }

  /** The accounts' pictures, as data: URLs (PNG, JPEG, GIF or WebP), each read into an image. */
  private suspend fun loadAvatars() {
    val m = try {
      act("avatars") as? JSONObject
    } catch (e: ActError) {
      null
    } ?: return
    val ok = Regex("""^data:image/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/=]+)$""")
    val read = HashMap<String, androidx.compose.ui.graphics.ImageBitmap>()
    for (email in m.keys()) {
      val b64 = ok.find(m.optString(email))?.groupValues?.get(2) ?: continue
      val bytes = android.util.Base64.decode(b64, android.util.Base64.DEFAULT)
      val bmp = android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: continue
      read[email.lowercase()] = bmp.asImageBitmap()
    }
    pictures.value = read
  }

  /** The apps' icons, as data: URLs (PNG; an SVG isn't read here), each read into an image. */
  private suspend fun loadIcons() {
    val m = try {
      act("appIcons") as? JSONObject
    } catch (e: ActError) {
      null
    } ?: return
    val ok = Regex("""^data:image/png;base64,([A-Za-z0-9+/=]+)$""")
    val read = HashMap<String, androidx.compose.ui.graphics.ImageBitmap>()
    for (id in m.keys()) {
      val b64 = ok.find(m.optString(id))?.groupValues?.get(1) ?: continue
      val bytes = android.util.Base64.decode(b64, android.util.Base64.DEFAULT)
      val bmp = android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: continue
      read[id] = bmp.asImageBitmap()
    }
    icons.value = read
  }

  /** A link outside the app (Links). */
  fun open(which: String) = Links.open(app, which)

  /** A page of the web that a post of Foxhole's news links (Links.web). */
  fun web(url: String) = Links.web(app, url)

  /** Every post of Foxhole's news for this device, the newest first: Settings → News asks, apart from the state (app.js loadPosts). Null: not got. */
  suspend fun posts(): List<Post>? = try {
    (act("posts") as? JSONArray).map(Post::of)
  } catch (e: ActError) {
    null
  }

  /** An address of a post's as a QR code (the core's postQr): what a TV without a browser shows of it. Null: none to show. */
  suspend fun postQr(url: String): Qr? = try {
    Qr.of(act("postQr", url) as? JSONObject)?.takeIf { it.size > 0 && it.path.isNotEmpty() }
  } catch (e: ActError) {
    null
  }

  /**
   * A post's pictures, its videos' posters too, by their SHA-256 (a block's `src`): asked for apart from the state, as
   * data: URLs, each read to be drawn (News.kt pictureOf), off the main thread. One that didn't come isn't in the answer.
   */
  suspend fun postPictures(id: String): Map<String, android.graphics.drawable.Drawable> {
    val m = try {
      act("postImages", id) as? JSONObject
    } catch (e: ActError) {
      null
    } ?: return emptyMap()
    return withContext(Dispatchers.Default) {
      val read = HashMap<String, android.graphics.drawable.Drawable>()
      for (sha in m.keys()) pictureOf(m.optString(sha))?.let { read[sha] = it }
      read
    }
  }

  private fun json(v: Any?): Any = when (v) {
    null -> JSONObject.NULL
    is Map<*, *> -> JSONObject().apply { for ((k, x) in v) put(k.toString(), json(x)) }
    is List<*> -> JSONArray().apply { for (x in v) put(json(x)) }
    else -> v
  }
}
