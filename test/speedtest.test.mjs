// Task 3 tests: dedicated in-tunnel speed test (ping, jitter, download, upload, byte cap, live progress, local history).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import {
  computePingAndJitter,
  runSpeedTest,
  loadSpeedHistory,
  clearSpeedHistory,
  setSpeedHistoryPath,
} from "../dist/speedtest.js";

// 1. Pure ping & jitter math
assert.deepEqual(computePingAndJitter([100, 120, 110, 130, 115]), { pingMs: 115, jitterMs: 16 });
assert.deepEqual(computePingAndJitter([80]), { pingMs: 80, jitterMs: 0 });
assert.deepEqual(computePingAndJitter([]), { pingMs: 0, jitterMs: 0 });

// 2. End-to-end speed test strictly through a local mock SOCKS5 proxy
const dir = mkdtempSync(path.join(os.tmpdir(), "ramanfox-speed-"));
const histFile = path.join(dir, "speedhistory.json");
const key = path.join(dir, "k.pem");
const cert = path.join(dir, "c.pem");
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=speed.local"], { stdio: "ignore" });

const payload128k = Buffer.alloc(131_072, 0x61);

// Mock HTTP ping server (204)
const pingSrv = net.createServer((s) => {
  s.once("data", () => s.end("HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n"));
});
// Mock HTTPS download & upload server
const httpsSrv = tls.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (s) => {
  let head = Buffer.alloc(0);
  let headerParsed = false;
  let method = "";
  let contentLen = 0;
  let bodyRead = 0;
  s.on("data", (d) => {
    if (!headerParsed) {
      head = Buffer.concat([head, d]);
      const i = head.indexOf("\r\n\r\n");
      if (i < 0) return;
      headerParsed = true;
      const h = head.toString("latin1", 0, i);
      method = h.split(" ")[0];
      const m = h.match(/content-length:\s*(\d+)/i);
      contentLen = m ? Number(m[1]) : 0;
      bodyRead = head.length - (i + 4);
      if (method === "GET") {
        s.write(`HTTP/1.1 200 OK\r\nContent-Length: ${payload128k.length}\r\nConnection: close\r\n\r\n`);
        s.end(payload128k);
        return;
      }
    } else {
      bodyRead += d.length;
    }
    if (method === "POST" && bodyRead >= contentLen) {
      s.end("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok");
    }
  });
});

await new Promise((r) => pingSrv.listen(0, "127.0.0.1", r));
await new Promise((r) => httpsSrv.listen(0, "127.0.0.1", r));
const pingPort = pingSrv.address().port;
const httpsPort = httpsSrv.address().port;

// Mock SOCKS5 proxy verifying EVERY connection goes through the tunnel
let socksConnections = 0;
const socksSrv = net.createServer((c) => {
  socksConnections++;
  let stage = 0;
  c.on("data", (d) => {
    if (stage === 0) {
      stage = 1;
      c.write(Buffer.from([0x05, 0x00]));
    } else if (stage === 1) {
      stage = 2;
      const port = d.readUInt16BE(5 + d[4]);
      const up = net.connect(port === 80 ? pingPort : httpsPort, "127.0.0.1", () => {
        c.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]));
        c.pipe(up).pipe(c);
      });
      up.on("error", () => c.destroy());
    }
  });
});
await new Promise((r) => socksSrv.listen(0, "127.0.0.1", r));
const socksPort = socksSrv.address().port;

try {
  setSpeedHistoryPath(histFile);
  clearSpeedHistory();
  assert.deepEqual(loadSpeedHistory(), []);

  const phases = new Set();
  const res = await runSpeedTest({
    socksHost: "127.0.0.1",
    socksPort,
    location: "US",
    outboundMode: "chain",
    downloadBytes: 131_072,
    uploadBytes: 65_536,
    endpoints: {
      pingHost: "speed.local",
      pingPath: "/generate_204",
      downHost: "speed.local",
      downPath: "/__down",
      upHost: "speed.local",
      upPath: "/__up",
    },
    tlsOpts: { rejectUnauthorized: false },
    onProgress: (p) => phases.add(p.phase),
  });

  assert.equal(socksConnections, 7, "all 5 pings + 1 download + 1 upload went through the SOCKS5 tunnel");
  assert.ok(phases.has("ping") && phases.has("download") && phases.has("upload") && phases.has("done"));
  assert.ok(res.pingMs >= 1);
  assert.ok(res.downMbps > 0);
  assert.ok(res.upMbps > 0);
  assert.equal(res.bytesUsed, 131_072 + 65_536, "exact measured bytes used recorded");
  assert.equal(res.location, "US");
  assert.equal(res.outboundMode, "chain");

  const hist = loadSpeedHistory();
  assert.equal(hist.length, 1);
  assert.equal(hist[0].id, res.id);

  clearSpeedHistory();
  assert.deepEqual(loadSpeedHistory(), []);
  console.log("ok - Task 3 in-tunnel speed test (ping, jitter, download, upload, byte cap, live progress, local history)");
} finally {
  setSpeedHistoryPath(null);
  socksSrv.close();
  httpsSrv.close();
  pingSrv.close();
  rmSync(dir, { recursive: true, force: true });
}
