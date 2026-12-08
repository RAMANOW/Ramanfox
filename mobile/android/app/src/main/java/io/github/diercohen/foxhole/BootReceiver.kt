package io.github.diercohen.foxhole

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.VpnService

/**
 * Connects Raman Fox automatically after the phone boots (or after an update), when the user turned
 * Settings → Stability → Auto-connect on boot on and Android has already granted VPN consent.
 */
class BootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    val action = intent?.action ?: return
    if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) return
    val prefs = context.getSharedPreferences("foxhole", Context.MODE_PRIVATE)
    if (!prefs.getBoolean("startOnBoot", false)) return
    // Only auto-start when VPN consent is already held so background boot never pops an unexpected dialog
    if (VpnService.prepare(context) != null) return
    Core.start(context.applicationContext)
    Core.send("""{"t":"boot"}""")
  }
}
