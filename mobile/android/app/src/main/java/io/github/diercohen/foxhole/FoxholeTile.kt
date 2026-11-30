package io.github.diercohen.foxhole

import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.VpnService
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import org.json.JSONArray
import org.json.JSONObject

/**
 * The Quick Settings tile: Foxhole on or off at a tap, as the window's power button does (mobile/node/main.mjs "tile"),
 * the core started for it if need be. What only the window can do opens it instead: signing in, and letting Foxhole be
 * Android's VPN, which whole-system mode needs.
 */
class FoxholeTile : TileService() {
  override fun onStartListening() {
    listening = this
    draw()
  }

  override fun onStopListening() {
    if (listening === this) listening = null
  }

  override fun onClick() {
    val s = Status.read(this)
    // Raman Fox 2.2.0: with the core running, a tap is the home screen's big button: the core's "power" action, the
    // same call (ui/Home.kt QuickConnect: Client.fire("power")): Disconnect while on (Cancel while switching), Resume
    // while paused, Connect while off. Its reply has no one waiting for it (ui/Client.kt), as the button's needn't.
    if (s.on) return power() // on: the core is running
    // connecting from off, or waiting for the internet to: stopped, as the big button's Cancel does (and the offline
    // dialog's Cancel, which the tile has no other way to)
    if (s.busy) return Core.send("""{"t":"disconnect"}""")
    if (!s.signedIn || VpnService.prepare(this) != null) return openApp() // connecting is always whole system (main.mjs whole())
    if (Status.live) power()
    else {
      // the core not running yet: started for it, and once it's ready, the same connect (or resume) "power" makes
      // (mobile/node/main.mjs "tile")
      Core.start(this)
      Core.send("""{"t":"tile"}""")
    }
    qsTile?.apply {
      state = Tile.STATE_ACTIVE
      if (Build.VERSION.SDK_INT >= 29) subtitle = Status.words(this@FoxholeTile).getString(R.string.connecting) // till the core says (it says once it's tried)
      updateTile()
    }
  }

  private fun power() = Core.send(JSONObject().put("t", "act").put("id", TILE_ACT).put("name", "power").put("args", JSONArray()).toString())

  private fun openApp() {
    val open = Intent(this, FoxholeActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    if (Build.VERSION.SDK_INT >= 34) startActivityAndCollapse(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE))
    else @Suppress("DEPRECATION") startActivityAndCollapse(open) // Android 14 refuses an Intent here
  }

  private fun draw() {
    val tile = qsTile ?: return
    val s = Status.read(this)
    tile.state = if (s.on || s.busy) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
    val w = Status.words(this)
    tile.label = w.getString(R.string.app_name) // Raman Fox 2.2.0: «رامان فاکس» in Persian and Kurdish, as the app's name
    if (Build.VERSION.SDK_INT >= 29) tile.subtitle = if (s.on && !s.busy) s.where else w.getString(if (s.busy) R.string.connecting else if (s.paused) R.string.paused else R.string.widget_off)
    tile.updateTile()
  }

  companion object {
    /** The tile's actions' id: never one of the screens' (ui/Client.kt counts theirs up from 1), so no one waits on its reply. */
    private const val TILE_ACT = -7L

    @Volatile private var listening: FoxholeTile? = null // Quick Settings is open: the tile draws at once

    /** Draws the tile again: now while it's shown, else when it's next shown (Android asks it then). */
    fun redraw(ctx: Context) {
      val shown = listening
      if (shown != null) {
        Handler(Looper.getMainLooper()).post { shown.draw() }
        return
      }
      try {
        requestListeningState(ctx, ComponentName(ctx, FoxholeTile::class.java))
      } catch (_: Exception) {
        // no Quick Settings (a TV)
      }
    }
  }
}
