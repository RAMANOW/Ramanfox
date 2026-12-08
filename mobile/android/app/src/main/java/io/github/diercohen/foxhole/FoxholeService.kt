package io.github.diercohen.foxhole

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import hev.htproxy.TProxyService
import java.io.File
import org.json.JSONObject
import kotlin.concurrent.thread

/**
 * Keeps Foxhole running while it's connected, its notification saying so (other apps may be using the proxy), or
 * paused from that notification (it stays, to resume from), and
 * holds Android's VPN in whole-system mode: every app's connections go into a tunnel (hev-socks5-tunnel) that hands
 * them to the proxy, by name (its DNS answers with stand-in addresses), but this app's own, the proxy's way out.
 */
/**
 * The notification's words, as the core says them (node/main.mjs push): its title and text, whether it's paused
 * (Resume in place of Pause), and when the location in use got blocked here, a button to the one that works
 * (`switchTo`, its code, and its words).
 */
data class Shade(val title: String, val text: String, val paused: Boolean, val switchTo: String? = null, val switchLabel: String? = null)

class FoxholeService : VpnService() {
  private var tun: ParcelFileDescriptor? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    running = this
    ServiceCompat.startForeground(this, NOTE_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    when (val action = intent?.action) {
      VPN_ON -> {
        val (id, port) = intent.getIntExtra("id", 0) to intent.getIntExtra("port", 0)
        val skip = intent.getStringArrayListExtra("skip").orEmpty()
        val only = intent.getStringArrayListExtra("only").orEmpty()
        val login = intent.getStringExtra("user").orEmpty() to intent.getStringExtra("pass").orEmpty()
        val killSwitch = intent.getBooleanExtra("killSwitch", true)
        thread { tunnelOn(id, port, skip, only, login, killSwitch) }
      }
      PAUSE, RESUME, DISCONNECT -> Core.send("""{"t":"$action"}""") // the notification's buttons: the core does them
      SWITCH -> intent.getStringExtra("code")?.let { Core.send(JSONObject().put("t", "switch").put("code", it).toString()) }
    }
    if (intent?.action != VPN_ON) idle()
    return START_NOT_STICKY
  }

  /** Stops once there's nothing to keep running for: disconnected, and no VPN. */
  @Synchronized
  private fun idle() {
    if (note != null || tun != null) return
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    stopSelf()
    running = null
  }

  private fun show() = getSystemService(NotificationManager::class.java).notify(NOTE_ID, notification())

  /**
   * Split tunneling's apps: `skip` stay out of the VPN (direct); `only`, when any, are the only ones in it. An app
   * that's gone since is passed over.
   */
  @Synchronized
  private fun tunnelOn(id: Int, port: Int, skip: List<String>, only: List<String>, login: Pair<String, String>, killSwitch: Boolean = true) {
    // turned off since it was asked (the core gave up on it, vpnOff): it doesn't come up after all, unknown to it
    if (id < stoppedAt) return Core.fail(id, "turned off meanwhile").also { idle() }
    if (!killSwitch) tunnelOff()
    val prevTun = tun
    try {
      val builder = Builder()
        .setSession("Raman Fox")
        .setMtu(8500)
        .addAddress("198.18.0.1", 32)
        .addRoute("0.0.0.0", 0)
        .addAddress("fc00::1", 128) // IPv6 into the tunnel too, or it would go around the VPN
        .addRoute("::", 0)
        .addDnsServer("198.18.0.2") // the tunnel's DNS (mapdns): names go to the proxy as names
        .addDnsServer("fc00::2") // capture IPv6 DNS inside the tunnel too so carrier IPv6 DNS never leaks
        .setConfigureIntent(openApp())
      // the proxy's own connections go out to the VPN servers, or direct: this app is never in it
      // (none of `only` installed: everything in, everything else's way, direct, done by the proxy)
      val allowed = (only - packageName).count { pkg -> installed { builder.addAllowedApplication(pkg) } }
      if (allowed == 0) for (pkg in skip + packageName) installed { builder.addDisallowedApplication(pkg) }
      if (Build.VERSION.SDK_INT >= 29) builder.setMetered(false) // as metered as the network under it (Android 10+)
      // When Kill Switch is on, establish the new VPN interface BEFORE stopping the old one so apps never see an unprotected gap.
      val fd = builder.establish() ?: error("Android didn't let Foxhole start its VPN") // shown as Raman Fox (Words.tr)
      if (prevTun != null) {
        tun = null
        TProxyService.TProxyStopService()
        try { prevTun.close() } catch (_: Exception) {}
      }
      val config = File(filesDir, "tunnel.yml").apply { writeText(tunnelConfig(port, login)) }
      // the tunnel uses the descriptor but leaves closing it to us (tunnelOff)
      if (!TProxyService.TProxyStartService(config.path, fd.fd)) {
        fd.close()
        error("the tunnel didn't start")
      }
      Thread.sleep(300)
      if (!TProxyService.TProxyIsRunning()) { // e.g. its settings refused: it says why in the log
        TProxyService.TProxyStopService()
        fd.close()
        error("the tunnel stopped at once")
      }
      tun = fd
      show()
      Core.answer(id, null)
    } catch (e: Exception) {
      Log.w("foxhole", "VPN: $e")
      Core.fail(id, e.message ?: "$e")
      idle()
    }
  }

  /** Runs `add` for an app, false if it isn't installed (any more). */
  private fun installed(add: () -> Unit) =
    try {
      add()
      true
    } catch (_: PackageManager.NameNotFoundException) {
      false
    }

  @Synchronized
  private fun tunnelOff() {
    val fd = tun ?: return
    tun = null
    TProxyService.TProxyStopService()
    fd.close()
  }

  /** Android took the VPN away (the user, or another VPN app): the proxy stays, the core is told. */
  override fun onRevoke() {
    tunnelOff()
    Core.send("""{"t":"vpnStopped"}""")
    show()
    idle()
  }

  override fun onDestroy() {
    tunnelOff()
    if (running === this) running = null
    super.onDestroy()
  }

  private fun openApp() =
    PendingIntent.getActivity(this, 0, Intent(this, FoxholeActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)

  private fun notification(): Notification {
    val w = Status.words(this)
    // its name in Android's settings, in Foxhole's language (made again, it's renamed)
    getSystemService(NotificationManager::class.java)
      .createNotificationChannel(NotificationChannel(CHANNEL, w.getString(R.string.channel), NotificationManager.IMPORTANCE_LOW))
    val n = note ?: Shade(w.getString(R.string.app_name), w.getString(R.string.starting), false)
    val button = { action: String -> PendingIntent.getService(this, 1, Intent(this, FoxholeService::class.java).setAction(action), PendingIntent.FLAG_IMMUTABLE) }
    // the location in use got blocked here: a button to the one that works (its own request code, as its intent has the code)
    val switch = n.switchTo?.let {
      PendingIntent.getService(this, 2, Intent(this, FoxholeService::class.java).setAction(SWITCH).putExtra("code", it), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
    val (title, text, paused) = Triple(n.title, n.text, n.paused)
    return NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(R.drawable.ic_notify)
      .setColor(0xFFFF7A1A.toInt())
      .setContentTitle(title)
      .setContentText(text)
      .setOngoing(true)
      .setShowWhen(false)
      .setContentIntent(openApp())
      .apply { if (switch != null) addAction(0, n.switchLabel ?: n.switchTo, switch) }
      .addAction(0, w.getString(if (paused) R.string.resume else R.string.pause), button(if (paused) RESUME else PAUSE))
      .addAction(0, w.getString(R.string.disconnect), button(DISCONNECT))
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .build()
  }

  companion object {
    private const val CHANNEL = "connection"
    private const val NOTE_ID = 1
    private const val VPN_ON = "vpn-on"
    private const val DISCONNECT = "disconnect"
    private const val PAUSE = "pause"
    private const val RESUME = "resume"
    private const val SWITCH = "switch"

    @Volatile private var running: FoxholeService? = null
    /** The notification's title, text and whether it's paused (Resume in place of Pause); null when not connected or paused. */
    @Volatile private var note: Shade? = null

    /** Connected or paused (`what`: the notification, Shade), or neither. */
    fun keep(ctx: Context, what: Shade?) {
      note = what
      val service = running
      when {
        service == null && what != null -> ContextCompat.startForegroundService(ctx, Intent(ctx, FoxholeService::class.java))
        service != null && what != null -> service.show()
        service != null -> service.idle()
      }
    }

    /** Whole-system mode on, through the proxy on `port` (apps: see tunnelOn); answers the core's ask `id` once it's up (or not). */
    fun vpnOn(ctx: Context, id: Int, port: Int, skip: ArrayList<String>, only: ArrayList<String>, user: String = "", pass: String = "", killSwitch: Boolean = true) =
      ContextCompat.startForegroundService(
        ctx,
        Intent(ctx, FoxholeService::class.java).setAction(VPN_ON).putExtra("id", id).putExtra("port", port)
          .putStringArrayListExtra("skip", skip).putStringArrayListExtra("only", only)
          .putExtra("user", user).putExtra("pass", pass).putExtra("killSwitch", killSwitch),
      )

    /** The core's last vpnStop (its ask's id): a start it asked for before that doesn't come up after it (tunnelOn). */
    @Volatile private var stoppedAt = 0

    /** Whole-system mode off: the core's ask `id`. */
    fun vpnOff(id: Int) {
      stoppedAt = maxOf(stoppedAt, id)
      running?.apply {
        tunnelOff()
        show()
      }
    }

    /**
     * hev-socks5-tunnel's settings: TCP to the proxy over SOCKS5, and UDP by its UDP ASSOCIATE (the proxy carries what
     * the VPN takes: calls), DNS answered in the tunnel itself. A TCP connection that says nothing is left open for two
     * hours, as a router leaves one: the tunnel's own time for it is 5 minutes (tcp-read-write-timeout: set to 20 s, it
     * closed Android's push connection after 20), which an app waiting for its messages is silent for longer than. The
     * VPN's own servers still close a silent one at 4.5 minutes (proxy.ts): this is for what goes direct.
     */
    private fun tunnelConfig(port: Int, login: Pair<String, String>) = """
      |tunnel:
      |  mtu: 8500
      |  ipv4: 198.18.0.1
      |  ipv6: 'fc00::1'
      |socks5:
      |  address: 127.0.0.1
      |  port: $port
      |  udp: 'udp'
      |${if (login.first.isNotEmpty()) "  username: '${login.first}'\n|  password: '${login.second}'" else "  # no login"}
      |mapdns:
      |  address: 198.18.0.2
      |  port: 53
      |  network: 100.64.0.0
      |  netmask: 255.192.0.0
      |  cache-size: 10000
      |misc:
      |  task-stack-size: 81920
      |  tcp-read-write-timeout: 7500000
      |  log-file: stderr
      |  log-level: warn
      |""".trimMargin()
  }
}
