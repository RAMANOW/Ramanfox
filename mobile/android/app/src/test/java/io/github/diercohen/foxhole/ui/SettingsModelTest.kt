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

  @Test
  fun parsesV230SettingsCleanIpsAndWorkerRelayUrl() {
    assertEquals("https://my-relay.workers.dev/", deploymentId("https://my-relay.workers.dev"))
    assertEquals("https://my-relay.workers.dev/api", deploymentId("https://My-Relay.Workers.Dev/api"))
    assertNull(deploymentId("http://insecure.workers.dev"))
    assertNull(deploymentId("https://1.2.3.4/"))

    val json = """
      {
        "version": "2.3.0",
        "settings": {
          "share": false, "port": 1080, "username": "", "password": "",
          "fragmentStrategy": "tlshello-stealth-padded",
          "tunnelWatchdog": false,
          "autoAccountSwitch": false,
          "startOnBoot": true
        },
        "operator": {
          "key": "op:irancell", "label": "Irancell (MTN)", "manual": false, "preferRelay": false,
          "cleanIps": {
            "fastly": { "ip": "151.101.65.91", "ms": 72 },
            "google": { "ip": "142.250.186.35", "ms": 95 },
            "cloudflare": { "ip": "104.16.132.229", "ms": 64 },
            "at": 1750000000000
          }
        },
        "cleanIp": { "running": true, "report": { "tested": 28, "succeeded": 12 } }
      }
    """.trimIndent()
    val s = State.parse(org.json.JSONObject(json))
    assertEquals("tlshello-stealth-padded", s.settings.fragmentStrategy)
    assertFalse(s.settings.tunnelWatchdog)
    assertFalse(s.settings.autoAccountSwitch)
    assertTrue(s.settings.startOnBoot)
    assertEquals("151.101.65.91", s.operator?.cleanIps?.fastly?.ip)
    assertEquals(72, s.operator?.cleanIps?.fastly?.ms)
    assertEquals("104.16.132.229", s.operator?.cleanIps?.cloudflare?.ip)
    assertTrue(s.cleanIp?.running == true)
    assertEquals(28, s.cleanIp?.tested)
    assertEquals(12, s.cleanIp?.succeeded)
  }

  @Test
  fun parsesV240ThemesPresetsLiveStatsAndPing() {
    val json = """
      {
        "version": "2.4.0",
        "settings": {
          "share": false, "port": 1080, "username": "", "password": "",
          "theme": "ocean",
          "regionPreset": "ir",
          "customFragLength": "8-24",
          "customFragInterval": "4-12",
          "showSpeedBar": false,
          "autoCleanIp": true
        },
        "liveStats": {
          "rxBps": 524288, "txBps": 65536, "rxTotal": 10485760, "txTotal": 1048576,
          "connectedAt": 1750000000000, "history": [1024, 4096, 8192]
        },
        "ping": { "running": false, "ms": 142, "ok": true, "at": 1750000005000 }
      }
    """.trimIndent()
    val s = State.parse(org.json.JSONObject(json))
    assertEquals("ocean", s.settings.theme)
    assertEquals("ir", s.settings.regionPreset)
    assertEquals("8-24", s.settings.customFragLength)
    assertEquals("4-12", s.settings.customFragInterval)
    assertFalse(s.settings.showSpeedBar)
    assertTrue(s.settings.autoCleanIp)
    assertEquals(524288L, s.liveStats?.rxBps)
    assertEquals(3, s.liveStats?.history?.size)
    assertEquals(142, s.ping?.ms)
    assertTrue(s.ping?.ok == true)
  }

  @Test
  fun parsesV250OutboundShadowsocksAndSpeedTest() {
    val json = """
      {
        "version": "2.5.0",
        "settings": {
          "share": true, "port": 1080, "username": "rf-12345678", "password": "strong-password-here",
          "outboundMode": "chain",
          "shadowsocks": { "host": "ss.example.com", "port": 8388, "method": "2022-blake3-aes-256-gcm", "name": "MySS", "set": true }
        },
        "outboundTest": {
          "running": false,
          "result": {
            "mode": "chain", "ok": true, "at": 1750000000000,
            "hops": [
              { "hop": "shadowsocks", "ok": true, "ip": "1.2.3.4", "country": "DE", "ms": 85 },
              { "hop": "chain", "ok": true, "ip": "5.6.7.8", "country": "US", "ms": 190 }
            ]
          }
        },
        "speedTest": {
          "running": false,
          "history": [
            { "id": "t1", "at": 1750000000000, "pingMs": 110, "jitterMs": 12, "downMbps": 42.5, "upMbps": 18.2, "bytesUsed": 5500000, "location": "US", "outboundMode": "chain" }
          ]
        }
      }
    """.trimIndent()
    val s = State.parse(org.json.JSONObject(json))
    assertEquals("chain", s.settings.outboundMode)
    assertEquals("ss.example.com", s.settings.shadowsocks?.host)
    assertEquals("2022-blake3-aes-256-gcm", s.settings.shadowsocks?.method)
    assertEquals(2, s.outboundTest?.result?.hops?.size)
    assertEquals("US", s.outboundTest?.result?.hops?.get(1)?.country)
    assertEquals(1, s.speedTest?.history?.size)
    assertEquals(110, s.speedTest?.history?.get(0)?.pingMs)
    assertEquals(5500000L, s.speedTest?.history?.get(0)?.bytesUsed)
  }

  @Test
  fun parsesV260IranEmergencyBrowserTlsAndShadowsocksPlugins() {
    val json = """
      {
        "version": "2.6.0",
        "settings": {
          "share": false, "port": 1080, "username": "", "password": "",
          "regionPreset": "ir-strict",
          "antiDpiMode": "strong",
          "fragmentStrategy": "tlshello-iran2026",
          "browserTls": false,
          "outboundMode": "chain",
          "shadowsocks": {
            "host": "188.114.96.3", "port": 443, "method": "chacha20-ietf-poly1305", "name": "CF-WS", "set": true,
            "plugin": "v2ray-ws", "pluginHost": "cdn.example.com", "pluginPath": "/ws", "pluginTls": true
          }
        }
      }
    """.trimIndent()
    val s = State.parse(org.json.JSONObject(json))
    assertEquals("ir-strict", s.settings.regionPreset)
    assertEquals("tlshello-iran2026", s.settings.fragmentStrategy)
    assertFalse(s.settings.browserTls)
    assertEquals("v2ray-ws", s.settings.shadowsocks?.plugin)
    assertEquals("cdn.example.com", s.settings.shadowsocks?.pluginHost)
    assertEquals("/ws", s.settings.shadowsocks?.pluginPath)
    assertTrue(s.settings.shadowsocks?.pluginTls == true)
  }
}
