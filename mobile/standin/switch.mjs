// Switches the stand-in core's state (assets/nodejs-project/controller.js) on the device adb reaches:
//   node standin/switch.mjs connected low fa
//   node standin/switch.mjs off '{"message":{"tone":"error","text":"Hello","line":null,"id":9}}'
// adb's forward to its port is set up first, each time (it's lost as the emulator restarts).
import { execFileSync } from "node:child_process";
import net from "node:net";

const PORT = 7787;
const line = process.argv.slice(2).join(" ");
if (!line) {
  console.error("usage: node standin/switch.mjs <state> [<state>…] [<json>]");
  process.exit(2);
}
execFileSync("adb", ["forward", `tcp:${PORT}`, `tcp:${PORT}`], { stdio: ["ignore", "ignore", "inherit"] });
const sock = net.connect(PORT, "127.0.0.1", () => sock.write(`${line}\n`));
sock.setEncoding("utf8");
sock.on("data", (d) => {
  process.stdout.write(d);
  sock.end();
});
sock.on("error", (err) => {
  console.error(`the stand-in isn't there (is Foxhole's test build open?): ${err.message}`);
  process.exit(1);
});
