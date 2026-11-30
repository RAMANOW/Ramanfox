package io.github.diercohen.foxhole.ui

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Raman Fox 2.2.0: favourite locations (starred in the Locations sheet or on the home screen) and the ones connected to
 * lately, kept on this device only (SharedPreferences "ramanfox_ui", as the connection time is). The home screen's
 * Locations card lists "Fastest here", then the favourites, then the recent ones (homePlaces). Nothing here connects:
 * a row's tap is still the core's "connect", as before.
 */
object Favourites {
  private const val PREFS = "ramanfox_ui"
  private const val FAVS = "favourites"
  private const val RECENT = "recent"
  const val RECENT_KEPT = 5

  private val favs = MutableStateFlow<List<String>>(emptyList())
  private val recents = MutableStateFlow<List<String>>(emptyList())
  private var prefs: android.content.SharedPreferences? = null

  /** The favourites, in the order they were starred. */
  val favourites: StateFlow<List<String>> = favs.asStateFlow()

  /** The locations connected to lately, the latest first. */
  val recent: StateFlow<List<String>> = recents.asStateFlow()

  /** Reads what's kept (once). */
  @Synchronized
  fun init(ctx: Context) {
    if (prefs != null) return
    val p = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    prefs = p
    favs.value = codes(p.getString(FAVS, null))
    recents.value = codes(p.getString(RECENT, null))
  }

  fun isFavourite(code: String) = code in favs.value

  /** Starred, or not any more. */
  @Synchronized
  fun toggle(code: String) {
    if (!real(code)) return
    favs.value = if (code in favs.value) favs.value - code else favs.value + code
    prefs?.edit()?.putString(FAVS, favs.value.joinToString(","))?.apply()
  }

  /** Connected to `code`: first in the recent ones. */
  @Synchronized
  fun used(code: String?) {
    if (code == null || !real(code) || recents.value.firstOrNull() == code) return
    recents.value = pushRecent(recents.value, code, RECENT_KEPT)
    prefs?.edit()?.putString(RECENT, recents.value.joinToString(","))?.apply()
  }

  private fun real(code: String) = code != RELAY && code != FASTEST && code.isNotBlank() && !code.contains(',')

  private fun codes(s: String?) = s.orEmpty().split(',').map { it.trim() }.filter { it.isNotEmpty() }.distinct()
}

/** `code` first in `list`, kept to `max`. Pure. */
fun pushRecent(list: List<String>, code: String, max: Int): List<String> = (listOf(code) + list.filter { it != code }).take(max)

/** Why a location is on the home screen's card. */
enum class PlaceWhy { FAVOURITE, RECENT, LISTED }

/**
 * The home screen's locations after "Fastest here": the favourites the core lists (any, a blocked one too), then up to
 * `recentMax` recent ones, then the core's first available ones till there are `atLeast`. `codes`: the core's
 * countries in its order, with whether each is available. Pure.
 */
fun homePlaces(codes: List<Pair<String, Boolean>>, favourites: List<String>, recent: List<String>, atLeast: Int = 5, recentMax: Int = 3): List<Pair<String, PlaceWhy>> {
  val listed = codes.map { it.first }.filter { it != RELAY && it != FASTEST }.toSet()
  val out = LinkedHashMap<String, PlaceWhy>()
  for (c in favourites) if (c in listed) out.putIfAbsent(c, PlaceWhy.FAVOURITE)
  var r = 0
  for (c in recent) {
    if (r >= recentMax) break
    if (c in listed && c !in out) {
      out[c] = PlaceWhy.RECENT
      r++
    }
  }
  for ((c, available) in codes) {
    if (out.size >= atLeast) break
    if (available && c in listed && c !in out) out[c] = PlaceWhy.LISTED
  }
  return out.map { it.key to it.value }
}
