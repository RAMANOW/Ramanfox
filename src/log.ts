// In-app log for the TUI's Logs popup: proxy failures and tun2socks output.
// Always collected (not only with --verbose), kept in memory, last MAX lines.

const MAX = 1000;
export const logLines: string[] = [];
const listeners = new Set<() => void>();

/** Adds a timestamped line and tells listeners (the open Logs popup). */
export function log(msg: string): void {
  logLines.push(`${new Date().toTimeString().slice(0, 8)}  ${msg}`);
  if (logLines.length > MAX) logLines.splice(0, logLines.length - MAX);
  for (const f of listeners) f();
}

export const onLog = (f: () => void) => void listeners.add(f);

// A line logged again within the minute (an app retrying a site that's down, several times a second) is counted, not
// logged each time, and the count logged as the minute ends. Else a few such lines push everything else out of the
// last MAX within two minutes: a phone's whose app retried two names that don't exist, ~8 a second, the connect that
// had hung long gone from it (2026-11-22).
const REPEAT_MS = 60_000;
const repeats = new Map<string, number>(); // logged this minute → how many times more since
let repeatTimer: ReturnType<typeof setTimeout> | null = null;

/** Logs `msg`, or only counts it when it was logged within the minute (flushCounted says how many). */
export function logCounted(msg: string): void {
  const more = repeats.get(msg);
  if (more !== undefined) return void repeats.set(msg, more + 1);
  log(msg);
  if (repeats.size >= 1000) return; // that many different ones: each logged
  repeats.set(msg, 0);
  if (repeatTimer) return;
  repeatTimer = setTimeout(flushCounted, REPEAT_MS);
  repeatTimer.unref?.();
}

/** The minute's over (or a test says so): each line counted meanwhile logged once more, with its count. */
export function flushCounted(): void {
  if (repeatTimer) clearTimeout(repeatTimer);
  repeatTimer = null;
  for (const [msg, more] of repeats) if (more) log(`${msg} (${more} more ${more === 1 ? "time" : "times"} within the minute)`);
  repeats.clear();
}

/** Logs each line a child prints, e.g. tun2socks' JSON ({"level","msg"}) as "tun2socks: [info] msg". */
export function logStream(name: string, stream: NodeJS.ReadableStream): void {
  let rest = "";
  stream.on("data", (d: Buffer) => {
    const lines = (rest + d.toString()).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const j = JSON.parse(line) as { level?: string; msg?: string };
        log(`${name}: ${j.level ? `[${j.level}] ` : ""}${j.msg ?? line}`);
      } catch {
        log(`${name}: ${line}`);
      }
    }
  });
}

/** Clears the in-memory log buffer (Settings → Live Log Viewer). */
export function clearLog(): void {
  logLines.length = 0;
}
