package io.github.diercohen.foxhole.ui

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Verifies State.parse reads Anti-DPI, Operator Profile, Failover, Stability, Network Check, DPI Test, and Server Score fields cleanly. */
class SettingsModelTest {
  @Test
  fun parsesDefaultsWhenFieldsOmitted() {
    val state = State.parse(JSONObject("{}"))
    assertEquals("auto", state.settings.antiDpiMode)
    assertEquals("auto", state.settings.fragmentStrategy)
    assertEquals("auto", state.settings.operatorOverride)
    assertTrue(state.settings.autoFailover)
    assertEquals("direct-relay-fronting", state.settings.failoverOrder)
    assertTrue(state.settings.killSwitch)
    assertTrue(state.settings.autoReconnect)
    assertTrue(state.settings.postConnectCheck)
    assertNull(state.operator)
    assertNull(state.netCheck)
    assertNull(state.dpiTest)
  }

  @Test
  fun parsesFullSettingsOperatorDiagnosticsAndServerScores() {
    val json = """
      {
        "version": "2.2.0",
        "countries": [
          { "code": "DE", "name": "Germany", "locked": false, "available": true, "here": { "s": "ok", "ms": 140 }, "score": 94 },
          { "code": "FR", "name": "France", "locked": false, "available": true, "here": { "s": "blocked" }, "score": null }
        ],
        "settings": {
          "share": false,
          "port": 1080,
          "antiDpiMode": "smart",
          "fragmentStrategy": "tlshello-stealth",
          "operatorOverride": "irancell",
          "autoFailover": false,
          "failoverOrder": "relay-fronting-direct",
          "killSwitch": false,
          "autoReconnect": false,
          "postConnectCheck": false
        },
        "operator": {
          "key": "op:irancell",
          "label": "Irancell (MTN)",
          "manual": true,
          "manualId": "irancell",
          "learnedStrategy": "tlshello-stealth",
          "learnedFront": "www.gstatic.com",
          "preferRelay": false,
          "successRate": 92,
          "tries": 13,
          "successes": 12,
          "avgHandshakeMs": 175
        },
        "netCheck": {
          "running": false,
          "report": {
            "status": "ok",
            "summary": "Network OK",
            "route": "Germany",
            "dpiStrategy": "tlshello-stealth",
            "ok": 4,
            "total": 4,
            "avgMs": 145,
            "speedKbps": 1200,
            "leakStatus": "clean",
            "leakReasons": [],
            "at": 1700000000000
          }
        },
        "dpiTest": {
          "running": false,
          "report": {
            "host": "p.m1.fastly-masque.net",
            "verdict": "sni-dpi",
            "recommended": "tlshello-stealth",
            "echAvailable": true,
            "echPublicName": "cloudflare-ech.com",
            "dnsPoisoned": true,
            "results": [
              { "strategy": "off", "ok": false, "ms": 400 },
              { "strategy": "tlshello-stealth", "ok": true, "ms": 110 }
            ],
            "at": 1700000000000
          }
        }
      }
    """.trimIndent()

    val s = State.parse(JSONObject(json))
    assertEquals(94, s.country("DE")?.score)
    assertNull(s.country("FR")?.score)
    assertEquals("smart", s.settings.antiDpiMode)
    assertEquals("tlshello-stealth", s.settings.fragmentStrategy)
    assertEquals("irancell", s.settings.operatorOverride)
    assertFalse(s.settings.autoFailover)
    assertEquals("relay-fronting-direct", s.settings.failoverOrder)
    assertFalse(s.settings.killSwitch)
    assertFalse(s.settings.autoReconnect)
    assertFalse(s.settings.postConnectCheck)

    val op = s.operator
    assertNotNull(op)
    assertEquals("Irancell (MTN)", op!!.label)
    assertTrue(op.manual)
    assertEquals("tlshello-stealth", op.learnedStrategy)
    assertEquals("www.gstatic.com", op.learnedFront)
    assertEquals(92, op.successRate)
    assertEquals(13, op.tries)
    assertEquals(12, op.successes)
    assertEquals(175, op.avgHandshakeMs)

    val nc = s.netCheck?.report
    assertNotNull(nc)
    assertEquals("ok", nc!!.status)
    assertEquals(4, nc.ok)
    assertEquals("clean", nc.leakStatus)

    val dt = s.dpiTest?.report
    assertNotNull(dt)
    assertEquals("sni-dpi", dt!!.verdict)
    assertEquals("tlshello-stealth", dt.recommended)
    assertTrue(dt.echAvailable)
    assertTrue(dt.dnsPoisoned)
    assertEquals(2, dt.results.size)
  }
}
