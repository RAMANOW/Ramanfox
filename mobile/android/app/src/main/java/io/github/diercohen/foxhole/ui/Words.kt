package io.github.diercohen.foxhole.ui

import android.content.Context
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import org.json.JSONObject

/** The languages Settings → Language has (app.js LANG_NAMES), and each one's name, in itself. */
// Raman Fox: Persian first and the default, Kurdish Sorani (words/ckb.json: Persian where it has no words), English, Russian
val LANGS = listOf("fa", "ckb", "en", "ru")
val LANG_NAMES = mapOf("fa" to "فارسی", "ckb" to "کوردی", "en" to "English", "ru" to "Русский")
/** The language until Settings has one (Foxhole's: English). */
const val DEFAULT_LANG = "fa"
/** Raman Fox's name in a Latin run (the title bar, About's version line). */
const val BRAND_LATIN = "Raman Fox"

/**
 * Foxhole's words in a language: gui/renderer/fa.js and ru.js, the window's, which scripts/prepare.mjs writes into the
 * app's assets as JSON (words/fa.json, words/ru.json), keyed by the English. A port of fa.js's foxholeWords (t) and of
 * app.js's tr() and localize(). English has no table: its words are the keys as written.
 *
 * gui/i18n.test.mjs reads the words of each call of t here, as it reads app.js's t`…`: fa.js and ru.js must have each.
 */
class Words(val lang: String, private val table: Map<String, String>?, private val names: Map<String, String>) {
  /** Persian and Kurdish Sorani run right to left. */
  val rtl get() = lang == "fa" || lang == "ckb"

  /** Raman Fox's name in this language. */
  val brand get() = if (rtl) "رامان فاکس" else BRAND_LATIN

  /**
   * Raman Fox: Foxhole's name, as the words have it, shown as Raman Fox's (display only: the keys stay Foxhole's, so
   * every translation still matches). "Foxhole Relay CA" stays, the relay certificate's real name (src/mitm.ts), and
   * so does "Foxhole VPN", the credit its MIT license asks for; foxhole:// and the code are lowercase, untouched.
   */
  private fun branded(s: String): String = if ("Foxhole" !in s) s else BRAND_RE.replace(s, brand)

  /** The credit line, translated, never renamed. */
  fun credit(key: String): String = table?.get(norm(key)) ?: key

  /**
   * These words in this language, the values put in where the English has {} (and the translation {} in their order,
   * or {0}, {1}… by number); else, or with none for them, the English as written. As fa.js's foxholeWords, the
   * spaces before and after stay.
   */
  fun t(key: String, vararg vals: Any?): String = branded(t0(key, *vals))

  private fun t0(key: String, vararg vals: Any?): String {
    val said = table?.get(norm(key))
    if (said == null) {
      if (vals.isEmpty()) return key
      var i = 0
      return PLACE.replace(key) { vals.getOrNull(i++)?.toString() ?: "" }
    }
    var i = 0
    val placed = NUMBERED.replace(said) { m -> (if (m.groupValues[1].isEmpty()) vals.getOrNull(i++) else vals.getOrNull(m.groupValues[1].toInt()))?.toString() ?: "" }
    return LEAD.find(key)!!.value + placed + TRAIL.find(key)!!.value
  }

  private val trDone = ConcurrentHashMap<String, String>()
  private val countries = ConcurrentHashMap<String, String>() // the locations' English names, as the core puts them in its texts: theirs here

  /**
   * The core's words (controller.js, src/: always English) in this language: as the table has them, where a {} matches
   * any text (none too), translated in turn; a location's name; a short date ("Nov 1"), in Persian by Iran's calendar.
   * Its spaces before and after stay.
   */
  fun tr(text: String?): String? = tr0(text)?.let { branded(it) }

  private fun tr0(text: String?): String? {
    if (table == null || text == null || text.isBlank()) return text
    if ('\n' in text) return text.split('\n').joinToString("\n") { tr(it)!! }
    trDone[text]?.let { return it }
    val key = norm(text)
    val said = table[key] ?: countries[key] ?: localDate(key) ?: pattern(key)
    val out = if (said == null) text else LEAD.find(text)!!.value + said + TRAIL.find(text)!!.value
    if (trDone.size < 3000) trDone[text] = out
    return out
  }

  /** The table's plain texts with a {}, the longest first: a pattern each, and its English. */
  private val patterns by lazy {
    table.orEmpty().keys
      .filter { "{}" in it && '<' !in it && it.replace("{}", "").any { c -> !c.isWhitespace() } }
      .sortedByDescending { it.replace("{}", "").length }
      .map { k -> Regex("^" + k.split("{}").joinToString("(.*?)") { Regex.escape(it) } + "$", RegexOption.DOT_MATCHES_ALL) to k }
  }

  private fun pattern(key: String): String? {
    for ((re, k) in patterns) {
      val m = re.find(key) ?: continue
      return t(k, *m.groupValues.drop(1).map { tr(it) }.toTypedArray())
    }
    return null
  }

  /** "Nov 1" (ui.ts shortDate): the nearest such day, in this language. */
  private fun localDate(key: String): String? {
    val m = DATE.find(key) ?: return null
    val month = MONTHS.indexOf(m.groupValues[1])
    if (month < 0) return null
    return try {
      val now = System.currentTimeMillis()
      val cal = java.util.Calendar.getInstance().apply {
        set(get(java.util.Calendar.YEAR), month, m.groupValues[2].toInt(), 12, 0, 0)
        val half = 182L * 86_400_000 // a reset's ahead, the month's count began before
        if (timeInMillis - now > half) add(java.util.Calendar.YEAR, -1) else if (now - timeInMillis > half) add(java.util.Calendar.YEAR, 1)
      }
      // Persian by Iran's own calendar, its digits Latin as the app's other numbers
      val locale = android.icu.util.ULocale.forLanguageTag(if (rtl) "fa-IR-u-ca-persian-nu-latn" else lang)
      android.icu.text.DateFormat.getInstanceForSkeleton("MMMMd", locale).format(cal.time)
    } catch (e: Throwable) { // no ICU (a test on the computer)
      null
    }
  }

  /** A country's name in this language: as the tray and notification have it (the table), else Java's, else as Mozilla says it. */
  fun country(code: String, english: String): String {
    names[code]?.let { return it }
    if (lang != "en" && code.length == 2) {
      val name = Locale("", code).getDisplayCountry(Locale(lang))
      if (name.isNotBlank() && name != code) return name
    }
    return tr(english) ?: english
  }

  /** The state's words from the core in this language, as it comes; what's matched or sent back (the network, a rule) stays. */
  fun localize(s: State): State {
    if (table == null) return s
    val cs = s.countries.map { c ->
      val name = country(c.code, c.en)
      if (countries[c.en] != name) {
        countries[c.en] = name
        trDone.clear() // the texts with it, anew
      }
      c.copy(name = name)
    }
    fun u(x: Usage?) = x?.copy(reset = tr(x.reset), runsOut = tr(x.runsOut))
    fun n(x: Note?) = x?.copy(text = tr(x.text)!!)
    return s.copy(
      countries = cs,
      message = s.message?.let { it.copy(text = tr(it.text)!!) },
      splitNote = n(s.splitNote),
      shieldNote = n(s.shieldNote),
      settingsNote = n(s.settingsNote),
      notice = s.notice?.let { it.copy(title = tr(it.title)!!, text = tr(it.text)!!) },
      auth = s.auth.copy(error = tr(s.auth.error)),
      tvWait = s.tvWait?.copy(error = tr(s.tvWait.error)),
      update = s.update?.copy(error = tr(s.update.error)),
      listError = tr(s.listError),
      splitSummary = tr(s.splitSummary),
      usage = u(s.usage),
      accounts = s.accounts.map { it.copy(usage = u(it.usage), error = tr(it.error)) },
    )
  }

  companion object {
    private val PLACE = Regex("""\{\}""")
    private val NUMBERED = Regex("""\{(\d?)\}""")
    private val LEAD = Regex("""^\s*""")
    private val TRAIL = Regex("""\s*$""")
    private val SPACES = Regex("""\s+""")
    private val BRAND_RE = Regex("""Foxhole(?! Relay CA| VPN)""")
    private val DATE = Regex("""^([A-Z][a-z]{2}) (\d{1,2})$""")
    private val MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")

    fun norm(s: String) = s.replace(SPACES, " ").trim()

    /** English: the words as written. */
    val EN = Words("en", null, emptyMap())

    private val loaded = ConcurrentHashMap<String, Words>()

    /** A language's words (assets/words/<lang>.json); English for one with none. */
    fun load(ctx: Context, lang: String): Words {
      if (lang == "en") return EN
      return loaded.getOrPut(lang) {
        try {
          of(lang, ctx.assets.open("words/$lang.json").bufferedReader().use { it.readText() })
        } catch (e: java.io.IOException) {
          EN
        }
      }
    }

    /** A language's words from its JSON: { words: { English: its own }, countries: { code: name } }. */
    fun of(lang: String, json: String): Words {
      val o = JSONObject(json)
      fun map(key: String) = o.optJSONObject(key)?.let { m -> m.keys().asSequence().associateWith { m.getString(it) } } ?: emptyMap()
      return Words(lang, map("words"), map("countries"))
    }

    /** The language Settings had when the core last said (Status.kt keeps it too): the first screen's, before it speaks. */
    fun saved(ctx: Context): String = ctx.getSharedPreferences("status", Context.MODE_PRIVATE).getString("lang", null) ?: DEFAULT_LANG

    fun save(ctx: Context, lang: String) = ctx.getSharedPreferences("status", Context.MODE_PRIVATE).edit().putString("lang", lang).apply()
  }
}
