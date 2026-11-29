// node test/log.test.mjs: a line logged again within the minute (an app retrying names that don't exist, several times
// a second) is counted, not logged each time, and logged once more with its count as the minute ends; then anew. Else
// it pushes everything else out of the log's last 1000 lines in two minutes.
import assert from "node:assert/strict";
import { flushCounted, log, logCounted, logLines } from "../dist/log.js";

const text = () => logLines.map((l) => l.slice(10)); // without the time
const a = "proxy: direct connect failed for a.example.ir:8443: getaddrinfo ENOTFOUND a.example.ir";
const b = "proxy: direct connect failed for b.example.ir:8443: getaddrinfo ENOTFOUND b.example.ir";

for (let i = 0; i < 300; i++) logCounted(i % 2 ? b : a); // interleaved: not merely the last line again
log("connect: to DE…");
logCounted(b);
assert.deepEqual(text(), [a, b, "connect: to DE…"], "each once, what came between them kept");

flushCounted(); // the minute's over
assert.deepEqual(text().slice(3), [`${a} (149 more times within the minute)`, `${b} (150 more times within the minute)`]);
logCounted(a); // a new minute: logged anew
logCounted("proxy: once");
flushCounted();
assert.deepEqual(text().slice(5), [a, "proxy: once"], "nothing more for what came once");
console.log("ok - log: the same line again within the minute counted, then logged once with its count");
