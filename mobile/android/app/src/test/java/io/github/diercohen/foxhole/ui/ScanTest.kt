package io.github.diercohen.foxhole.ui

import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeReader
import com.google.zxing.qrcode.QRCodeWriter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** readQr: a TV's QR code, read from a camera frame's brightness as CameraX hands it over (Send.kt Scanner). */
class ScanTest {
  private val link = "http://192.168.1.40:7788/#k7q9xp.Zm94aG9sZQ"

  /** A 640×480 frame, grey, the QR code drawn in its middle `scale` pixels a module; rows `stride` bytes apart. */
  private fun frame(stride: Int, cutLast: Boolean): ByteArray {
    val w = 640
    val h = 480
    val m = QRCodeWriter().encode(link, BarcodeFormat.QR_CODE, 0, 0)
    val scale = 300 / m.width
    val x0 = (w - m.width * scale) / 2
    val y0 = (h - m.height * scale) / 2
    val data = ByteArray(stride * h) { 0xB4.toByte() }
    for (y in 0 until h) for (x in 0 until w) {
      val mx = (x - x0) / scale
      val my = (y - y0) / scale
      if (x >= x0 && y >= y0 && mx < m.width && my < m.height) data[y * stride + x] = if (m[mx, my]) 0x10 else 0xF0.toByte()
    }
    // a camera's last row can end at the picture's width, short of the stride
    return if (cutLast) data.copyOf(stride * (h - 1) + w) else data
  }

  @Test
  fun readsAQrCodeInAFrame() {
    assertEquals(link, readQr(QRCodeReader(), frame(640, false), 640, 640, 480))
  }

  @Test
  fun readsAFrameWithPaddedRowsAndAShortLastOne() {
    assertEquals(link, readQr(QRCodeReader(), frame(704, true), 704, 640, 480))
  }

  @Test
  fun findsNothingInAPlainFrame() {
    assertNull(readQr(QRCodeReader(), ByteArray(640 * 480) { 0x80.toByte() }, 640, 640, 480))
  }
}
