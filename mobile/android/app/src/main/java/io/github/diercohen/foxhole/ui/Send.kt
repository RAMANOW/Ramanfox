package io.github.diercohen.foxhole.ui

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import io.github.diercohen.foxhole.R
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors

// Accounts' dialogs (index.html #add-modal, #logout-modal), and signing in a TV, phone or computer from here
// (#tvsend-modal; app.js tvSendOpen, tvSend): with its code typed, or its QR code scanned (CameraX and ZXing, where the
// window has BarcodeDetector, which wants Google Play).

/** A TV or phone waiting on this network (controller.js tvFind): its name, and what for ("signin" or "relay"). */
data class Waiting(val host: String, val name: String, val want: String?)

/** Sign in a TV or phone's dialog, as it's opened (app.js sendMode, sendRelay) and as it goes. */
class SendDraft {
  /** "signin" (Sign in a TV or phone), or "relay" (Settings → VPN relay → Send to a TV or phone). */
  var mode by mutableStateOf("signin")
  var link by mutableStateOf<String?>(null)
  var account by mutableStateOf<String?>(null)
  var relayToo by mutableStateOf(true)
  var code by mutableStateOf("")
  var note by mutableStateOf<Note?>(null)
  var sending by mutableStateOf(false)

  /** What's found waiting; null: looking still. */
  var found by mutableStateOf<List<Waiting>?>(null)

  /** The searches in a row that found nothing (app.js tvEmpty): from the third, a network that keeps devices apart is said. */
  var empty by mutableIntStateOf(0)
  var scanning by mutableStateOf(false)

  /** What a TV waiting for one alone got, the relay: the dialog's in the relay's purple. */
  var gotRelay by mutableStateOf(false)
  var opened by mutableIntStateOf(0)
}

/** The ways to add an account (#add-modal; app.js choices): Mozilla's page, or a sign-in sent from another device. */
@Composable
fun ColumnScope.AddAccount(nav: Nav) {
  val w = LocalWords.current
  LockOrb(R.drawable.ic_user)
  Title(w.t("Add a Mozilla account"), BlockLook.DIALOG)
  val own = w.t(
    """<button class="choice primary" type="button" data-act="addAccount" data-arg="mozilla">{}<span><b>Sign in to a Mozilla account</b> <span>Mozilla's own page opens in Foxhole. Nothing to allow, and no Firefox needed.</span></span></button>{}""",
    "", "",
  )
  Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
    Choice(R.drawable.ic_user, plain(findEl(own) { it.tag == "b" }?.inner ?: ""), plain(findEl(own) { it.tag == "span" && it.elements.isEmpty() }?.inner ?: ""), primary = true) {
      nav.hide(DialogId.ADD)
      Client.fire("addAccount", "mozilla")
    }
    // the sign-in of a device that's signed in already, sent here as a TV gets its own (tvModal)
    Choice(R.drawable.ic_monitor, w.t("Sign in from another device"), w.t("Foxhole on your computer, phone or TV, signed in, sends its sign-in here: with a QR code, or a 6-character code.")) {
      nav.hide(DialogId.ADD)
      nav.show(DialogId.TV_WAIT)
    }
  }
  LinkPill(w.t("Cancel")) { nav.hide(DialogId.ADD) }
}

/** A way to sign in (style.css .choice): its icon in the fox's color, what it is and how; Foxhole's own, lit. */
@Composable
private fun Choice(icon: Int, title: String, text: String, primary: Boolean = false, onClick: () -> Unit) {
  val p = LocalPalette.current
  val shape = RoundedCornerShape(16.dp)
  Row(
    Modifier.fillMaxWidth().tap(16.dp, pressed = 0.98f, label = title, onClick = onClick)
      .then(
        if (primary) Modifier.background(linear(135f, Color(0x33FF7A1A), Color(0x24FF3D6E)), shape).insetShadow(shape, 0.dp, 0.dp, 1.dp, Color(0x73FF7A1A))
        else Modifier.background(Color.White.copy(alpha = 0.05f), shape).insetShadow(shape, 0.dp, 0.dp, 1.dp, p.line2),
      )
      .padding(horizontal = 16.dp, vertical = 14.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(14.dp),
  ) {
    Ico(icon, size = 22.dp, tint = p.fox)
    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
      CssText(title, style = baseText().css(14.5f, 700, p.ink))
      CssText(text, style = baseText().css(12.5f, 400, p.ink3, lineHeight = 1.45f))
    }
  }
}

/** Asks before an account's signed out of Foxhole (#logout-modal; app.js askLogout). */
@Composable
fun ColumnScope.Logout(s: State, nav: Nav) {
  val w = LocalWords.current
  val a = s.accounts.firstOrNull { it.id == nav.settings.logout }
  LockOrb(R.drawable.ic_logout)
  if (a == null) return
  val name = a.email ?: if (a.firefox) w.t("Firefox's account") else w.t("this account")
  Title(esc(if (a.firefox) w.t("Stop using Firefox's sign-in?") else w.t("Sign out of {}?", name)), BlockLook.DIALOG)
  CssText(
    if (a.firefox) w.t("Foxhole stops using {}. Firefox itself stays signed in, and you can add it again any time.", name)
    else w.t("Foxhole signs out of it and forgets it. You can sign in again any time."),
    style = blockText(BlockLook.DIALOG, null).copy(textAlign = TextAlign.Center),
  )
  Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
    Btn(w.t("Cancel"), Modifier.weight(1f)) { nav.hide(DialogId.LOGOUT) }
    Btn(if (a.firefox) w.t("Stop using it") else w.t("Sign out"), Modifier.weight(1f), icon = R.drawable.ic_logout, primary = true) {
      nav.hide(DialogId.LOGOUT)
      Client.fire("removeAccount", a.id)
    }
  }
}

/**
 * A QR code's text in a camera frame's brightness (its Y plane: `stride` bytes a row, the last one maybe cut short at
 * `width`), or null where there's none.
 */
fun readQr(reader: QRCodeReader, data: ByteArray, stride: Int, width: Int, height: Int): String? {
  val rows = maxOf(height, (data.size + stride - 1) / stride)
  val full = if (data.size >= stride * rows) data else data.copyOf(stride * rows)
  val src = PlanarYUVLuminanceSource(full, stride, rows, 0, 0, width, height, false)
  return try {
    reader.decode(BinaryBitmap(HybridBinarizer(src)), mapOf(DecodeHintType.TRY_HARDER to true)).text
  } catch (_: ReaderException) {
    null
  } finally {
    reader.reset()
  }
}

/** A Foxhole QR code's link, as a TV shows it (tvpair.ts): http://host/#x.y */
private val TV_LINK = Regex("""^http://[^/]+/#[\w-]+\.[\w-]+$""")

/** The code as on the other screen: two threes (app.js #tvsend-code's input), typed without the space. */
private object Grouped : VisualTransformation {
  override fun filter(text: AnnotatedString): TransformedText {
    val t = text.text
    if (t.length <= 3) return TransformedText(text, OffsetMapping.Identity)
    return TransformedText(
      AnnotatedString(t.take(3) + " " + t.drop(3)),
      object : OffsetMapping {
        override fun originalToTransformed(offset: Int) = if (offset <= 3) offset else offset + 1
        override fun transformedToOriginal(offset: Int) = if (offset <= 3) offset else (offset - 1).coerceAtMost(t.length)
      },
    )
  }
}

/**
 * Sign in a TV or phone (#tvsend-modal; app.js tvSendOpen), or send this device's relay to one (`mode` "relay"): this
 * device's network and what's waiting on it, the account to sign in with, the relay too, the code or its QR code.
 */
@Composable
fun ColumnScope.TvSend(s: State, nav: Nav) {
  val w = LocalWords.current
  val p = LocalPalette.current
  val ctx = LocalContext.current
  val d = nav.send
  val relay = d.mode == "relay"
  val purple = relay || d.gotRelay
  val dev = deviceWord()
  val open = DialogId.TVSEND in nav.dialogs
  val accts = s.accounts.filter { it.send }
  val id = d.account?.takeIf { a -> accts.any { it.id == a } } ?: accts.firstOrNull { it.current }?.id ?: accts.firstOrNull()?.id
  // a camera to scan with; never a TV's, as the window's (its WebView reads no QR codes), the dialog a remote's
  val tv = LocalTv.current
  val canScan = remember(tv) { !tv && ctx.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY) }

  fun send(to: Map<String, String>) = Client.scope.launch {
    d.sending = true
    d.note = Note("", if (relay) w.t("Sending your VPN relay…") else w.t("Signing it in…"))
    try {
      val got = Client.act("tvSend", to, id, mapOf("relayOnly" to relay, "withRelay" to d.relayToo)) as? JSONObject ?: JSONObject()
      val name = got.optString("name")
      if (!got.optBoolean("account")) d.gotRelay = true // what a TV waiting for one alone got: the relay's dialog
      d.note = Note(
        "ok",
        when {
          !got.optBoolean("account") -> w.t("{} has your VPN relay now.", name)
          got.optBoolean("relay") -> w.t("{} is signed in, with your VPN relay.", name)
          else -> w.t("{} is signed in.", name)
        },
      )
      d.sending = false
      delay(2500)
      nav.hide(DialogId.TVSEND)
    } catch (e: ActError) {
      d.note = Note("error", w.tr(e.message) ?: "")
      d.sending = false
    }
  }
  fun submit() {
    if (d.code.length < 6) d.note = Note("error", w.t("The code has 6 letters and digits."))
    else send(mapOf("code" to d.code))
  }
  // opened: what it says first, and a QR code's link (scanned with the camera app) sent at once
  LaunchedEffect(d.opened) {
    d.note = if (relay || accts.isNotEmpty()) null else Note("", w.t("Sign in to a Mozilla account on this device first: Foxhole sends the other one a sign-in of it."))
    d.link?.let { send(mapOf("link" to it)) }
  }
  // what's waiting here, looked for again every 4 s while there's none
  LaunchedEffect(d.opened, open) {
    while (open) {
      val list = try {
        (Client.act("tvFind") as? JSONArray)?.let { a -> (0 until a.length()).map { a.getJSONObject(it) }.map { Waiting(it.optString("host"), it.optString("name"), it.optString("want").ifEmpty { null }) } }
      } catch (_: ActError) {
        null
      } ?: emptyList()
      d.found = list
      if (list.isNotEmpty()) break
      d.empty++
      delay(4000)
    }
  }
  val camera = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
    if (ok) d.scanning = true else d.note = Note("error", w.t("Foxhole isn't allowed to use the camera. Type the code instead."))
  }
  LaunchedEffect(d.scanning) { if (d.scanning) d.note = Note("", w.t("Point the camera at the QR code on the other screen.")) }

  LockOrb(if (purple) R.drawable.ic_relay else R.drawable.ic_tv, relay = purple)
  Title(if (purple) w.t("Send your VPN relay") else w.t("Sign in a TV or phone"), BlockLook.DIALOG)
  CssText(
    if (relay) w.t("On the TV or phone, open Foxhole, then Settings → VPN relay → Get it: it shows a QR code and a 6-character code. Scan the QR code, or type the code.")
    else w.t("Open Foxhole on the TV: it shows a QR code and a 6-character code. On a phone or computer, pick Sign in from another device, where it asks to sign in. Scan the QR code, or type the code."),
    style = blockText(BlockLook.DIALOG, null).copy(textAlign = TextAlign.Center),
  )
  // .tv-nets: this device's network, and what's waiting on it
  Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
    val hidden = if (s.net?.endsWith("name hidden") == true) w.t(""" · <span class="link" data-wifi>Show the name</span>""") else ""
    NetLine(R.drawable.ic_wifi, w.t("This {} is on <b>{}</b>{}{}", dev, esc(w.tr(s.net) ?: w.t("no network")), if (s.lanIp != null) " · ${esc(s.lanIp)}" else "", hidden), purple, warn = false) { t ->
      if (t["data-wifi"] != null) nav.show(DialogId.WIFI)
    }
    val f = d.found
    val names = f.orEmpty().joinToString(", ") { x -> if (x.want == "relay" && !relay) w.t("<b>{}</b>, for a VPN relay", esc(x.name)) else "<b>${esc(x.name)}</b>" }
    val html = when {
      f == null -> w.t("{}<span>Looking for TVs and phones on this network…</span>", "")
      f.isEmpty() && d.empty < 3 -> w.t("{}<span>Nothing's waiting here yet. Is the TV or phone showing its code, on the same network as this {}?</span>", "", dev)
      // ~20 s of nothing: an office's, café's or hotel's Wi-Fi often keeps its devices from reaching each other
      f.isEmpty() && relay -> w.t("{}<span>Still nothing. Some Wi-Fi networks (offices, cafés, hotels) keep devices from reaching each other: put both on another network for a minute, such as a phone's hotspot. Or type the relay in by hand: its Deployment ID and Auth key, from Settings → VPN relay here, go in the same place there.</span>", "")
      f.isEmpty() -> w.t("{}<span>Still nothing. Some Wi-Fi networks (offices, cafés, hotels) keep devices from reaching each other: put both on another network for a minute, such as a phone's hotspot.</span>", "")
      relay -> w.t("{}<span>Waiting for your VPN relay: {}</span>", "", names)
      else -> w.t("{}<span>Waiting to sign in: {}</span>", "", names)
    }
    NetLine(if (relay) R.drawable.ic_relay else R.drawable.ic_tv, findEl(html) { it.tag == "span" }?.inner ?: html, purple, warn = f?.isEmpty() == true)
  }
  // the account to sign in with (a <select> in the window): a tap goes on to the next
  if (!relay && accts.size >= 2) Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
    CssText(w.t("Account to sign in with"), style = baseText().css(12.5f, 400, p.ink3))
    val shape = RoundedCornerShape(14.dp)
    val a = accts.firstOrNull { it.id == id }
    Row(
      Modifier.fillMaxWidth().height(42.dp).tap(14.dp, label = w.t("Account to sign in with")) {
        val i = accts.indexOfFirst { it.id == id }
        d.account = accts[(i + 1) % accts.size].id
      }.background(Color.Black.copy(alpha = 0.25f), shape).insetShadow(shape, 0.dp, 0.dp, 1.dp, p.line2).padding(horizontal = 12.dp),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      Line(a?.email ?: w.t("Firefox's account"), baseText().css(14f, 400, p.ink), Modifier.weight(1f))
      Ico(R.drawable.ic_chevron, Modifier.padding(start = 8.dp).graphicsLayer { rotationZ = 90f }, size = 14.dp, tint = p.ink3)
    }
  }
  // My VPN relay too: where there's one here to send
  if (!relay && s.settings.relay != null) Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
      IconLabel(R.drawable.ic_relay, w.t("My VPN relay too"), tint = RelayColors.ink)
      Hint(w.t("Where Mozilla is blocked or refuses your country, the other device needs it to connect."))
    }
    Switch(d.relayToo, w.t("My VPN relay too"), relay = true) { d.relayToo = !d.relayToo }
  }
  if (d.scanning && open) Scanner { read ->
    if (TV_LINK.matches(read)) {
      d.scanning = false
      send(mapOf("link" to read))
    } else if (d.note?.tone != "warn") d.note = Note("warn", w.t("That isn't one of Foxhole's QR codes."))
  }
  Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
    TextBox(
      d.code,
      { v ->
        d.code = v.uppercase().filter { it in '0'..'9' || it in 'A'..'Z' }.take(6)
        if (d.code.length == 6) submit() // sent once it's all there
      },
      "ABC 234", Modifier.weight(1f), height = 48.dp, size = 18f, latin = true, mono = true, caps = KeyboardCapitalization.Characters, visual = Grouped, center = true, onAction = { submit() },
    )
    Btn(if (relay) w.t("Send") else w.t("Sign in"), icon = R.drawable.ic_check, primary = true, relay = purple, enabled = !d.sending) { submit() }
  }
  if (canScan && !d.scanning) Btn(w.t("Scan the QR code"), Modifier.fillMaxWidth(), icon = R.drawable.ic_camera) {
    if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) d.scanning = true
    else camera.launch(Manifest.permission.CAMERA)
  }
  d.note?.let { n -> if (n.text.isNotEmpty()) CssText(n.text, Modifier.fillMaxWidth(), style = baseText().css(12.5f, 600, toneColor(n.tone) ?: p.ink).copy(textAlign = TextAlign.Center)) }
  LinkPill(w.t("Close")) { nav.hide(DialogId.TVSEND) }
}

/** A line of the network's (style.css .tv-net): its icon in the fox's color (the relay's violet), amber with nothing found. */
@Composable
private fun NetLine(icon: Int, html: String, relay: Boolean, warn: Boolean, onTap: (Tap) -> Unit = {}) {
  val p = LocalPalette.current
  val shape = RoundedCornerShape(12.dp)
  Row(
    Modifier.fillMaxWidth().background(Color.White.copy(alpha = 0.04f), shape).insetShadow(shape, 0.dp, 0.dp, 1.dp, p.line)
      .padding(horizontal = 12.dp, vertical = 10.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(10.dp),
  ) {
    Ico(icon, size = 18.dp, tint = if (relay) RelayColors.ink else p.fox)
    Rich(html, Modifier.weight(1f), style = baseText().css(12.5f, 400, if (warn) p.amber else p.ink2, lineHeight = 1.45f).copy(textAlign = TextAlign.Start), bold = if (warn) Color.Unspecified else p.ink, onTap = onTap)
  }
}

/**
 * The camera, reading QR codes (style.css .tv-cam): square, its middle framed, what's around it dimmed; each code read
 * goes to `onRead`.
 */
@Composable
private fun Scanner(onRead: (String) -> Unit) {
  val ctx = LocalContext.current
  val owner = LocalActivity.current as? LifecycleOwner ?: return
  val read by rememberUpdatedState(onRead)
  val view = remember { PreviewView(ctx).apply { scaleType = PreviewView.ScaleType.FILL_CENTER; implementationMode = PreviewView.ImplementationMode.COMPATIBLE } }
  DisposableEffect(Unit) {
    val main = ContextCompat.getMainExecutor(ctx)
    val work = Executors.newSingleThreadExecutor()
    val reader = QRCodeReader()
    val preview = Preview.Builder().build().also { it.surfaceProvider = view.surfaceProvider }
    val analysis = ImageAnalysis.Builder().setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
    analysis.setAnalyzer(work) { img ->
      try {
        val plane = img.planes[0] // the brightness (Y) of the YUV frame
        val buf = plane.buffer
        val data = ByteArray(buf.remaining()).also { buf.get(it) }
        readQr(reader, data, plane.rowStride, img.width, img.height)?.let { text -> main.execute { read(text) } }
      } catch (_: Exception) {
      } finally {
        img.close()
      }
    }
    val future = ProcessCameraProvider.getInstance(ctx)
    var provider: ProcessCameraProvider? = null
    future.addListener({
      val pr = runCatching { future.get() }.getOrNull() ?: return@addListener
      provider = pr
      val which = if (runCatching { pr.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA) }.getOrDefault(false)) CameraSelector.DEFAULT_BACK_CAMERA else CameraSelector.DEFAULT_FRONT_CAMERA
      runCatching { pr.bindToLifecycle(owner, which, preview, analysis) }
    }, main)
    onDispose {
      provider?.unbind(preview, analysis)
      analysis.clearAnalyzer()
      work.shutdown()
    }
  }
  val shape = RoundedCornerShape(16.dp)
  Box(
    Modifier.fillMaxWidth().aspectRatio(1f).clip(shape).background(Color.Black)
      .drawWithContent {
        drawContent()
        // the frame (.tv-cam i): 18% in, rounded, white, and the rest dimmed
        val inset = size.width * 0.18f
        val r = 14.dp.toPx()
        val frame = Path().apply { addRoundRect(androidx.compose.ui.geometry.RoundRect(inset, inset, size.width - inset, size.height - inset, CornerRadius(r))) }
        clipPath(frame, ClipOp.Difference) { drawRect(Color.Black.copy(alpha = 0.35f)) }
        drawRoundRect(Color.White.copy(alpha = 0.85f), Offset(inset - 1.dp.toPx(), inset - 1.dp.toPx()), Size(size.width - 2 * inset + 2.dp.toPx(), size.height - 2 * inset + 2.dp.toPx()), CornerRadius(r + 1.dp.toPx()), style = Stroke(2.dp.toPx()))
      },
  ) { AndroidView({ view }, Modifier.fillMaxSize()) }
}
