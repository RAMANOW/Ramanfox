package io.github.diercohen.foxhole

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.ui.platform.createLifecycleAwareWindowRecomposer
import io.github.diercohen.foxhole.ui.App
import io.github.diercohen.foxhole.ui.Client
import io.github.diercohen.foxhole.ui.Motion
import io.github.diercohen.foxhole.ui.MotionScale

/**
 * Foxhole's screens, drawn by Compose (ui/) over the core. The launcher opens it as MainActivity, an alias
 * (AndroidManifest.xml) under the app's old name, so home screen icons from before still work, and disguise mode
 * (Disguise.kt) can take Foxhole out of the launcher.
 */
class FoxholeActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // dark bars, whatever the phone's theme: the screens' background behind them
    enableEdgeToEdge(SystemBarStyle.dark(android.graphics.Color.TRANSPARENT), SystemBarStyle.dark(android.graphics.Color.TRANSPARENT))
    super.onCreate(savedInstanceState)
    Client.start(this)
    Motion.init(this)
    opened(intent)
    // the screens' recomposer, as Compose's own for a window but with Reduce Motion's duration scale (ui/Motion.kt)
    @Suppress("DEPRECATION")
    val recomposer = window.decorView.createLifecycleAwareWindowRecomposer(MotionScale, lifecycle)
    setContent(recomposer) { App() }
  }

  // where a finger is, anywhere: the fox looks toward it
  override fun dispatchTouchEvent(ev: android.view.MotionEvent): Boolean {
    io.github.diercohen.foxhole.ui.Gaze.touched(ev)
    return super.dispatchTouchEvent(ev)
  }

  // a QR code scanned with the camera app: a TV's page opens Foxhole with foxhole://tv?l=…
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    opened(intent)
  }

  private fun opened(intent: Intent?) {
    val url = intent?.data ?: return
    if (url.scheme == "foxhole" && url.host == "tv") url.getQueryParameter("l")?.let { Client.tvLink.value = it }
  }

  // The core sends the screens its state only while they're on screen
  override fun onResume() {
    super.onResume()
    shown = this
    Disguise.recents(this)
    Phone.resumed(this)
    Core.send("""{"t":"ui","on":true}""")
  }

  override fun onPause() {
    if (shown === this) shown = null
    Phone.paused()
    Core.send("""{"t":"ui","on":false}""")
    super.onPause()
  }

  // off the screen: the launcher's entry, Foxhole or disguise mode's calculator, as Settings last set it
  override fun onStop() {
    Disguise.apply(this)
    super.onStop()
  }

  // the answer to Android's question whether Foxhole may be a VPN (Phone.vpnStart)
  @Deprecated("Android's question is asked with startActivityForResult, from Phone, which has no launcher of its own")
  @Suppress("DEPRECATION")
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    super.onActivityResult(requestCode, resultCode, data)
    if (requestCode == VPN_CONSENT) Phone.consented(if (resultCode == RESULT_OK) null else "Android's VPN wasn't allowed")
  }

  // the answer to Android's question about Location, for the Wi-Fi's name (Phone.wifiAccess)
  @Deprecated("Android's question is asked with requestPermissions, from Phone, which has no launcher of its own")
  @Suppress("DEPRECATION")
  override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, grantResults: IntArray) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    if (requestCode == LOCATION) Phone.locationAnswered(permissions, grantResults)
  }

  companion object {
    const val VPN_CONSENT = 0x5650
    const val LOCATION = 0x4c4f
    /** The app on screen, if it is: what asks Android for the VPN, and opens Settings. */
    @Volatile var shown: android.app.Activity? = null
  }
}
