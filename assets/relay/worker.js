// Raman Fox relay for Cloudflare Workers: the same protocol as the Google Apps Script relay (Code.gs).
// Paste this into a new Worker (dash.cloudflare.com → Workers & Pages → Create → Hello World → Edit code), Deploy,
// then paste the Worker's https:// address into Raman Fox: Settings → VPN relay → Deployment ID or Worker URL.
// POST JSON { k, u, m, h, b, ct, r } (or { k, q: [ … ] }) → { s, h, b } (or { q: [ … ] }), or { e: error }.
const AUTH_KEY = "YOUR_AUTH_KEY";

const SKIP_HEADERS = new Set([
  "host", "connection", "content-length", "transfer-encoding", "proxy-connection", "proxy-authorization", "priority", "te",
  "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-forwarded-port", "x-real-ip", "forwarded", "via",
  "x-mhr-hop", "accept-encoding", "cf-connecting-ip", "cf-ipcountry", "cf-ray", "cf-visitor",
]);

function b64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function unb64(text) {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function one(item, self) {
  if (!item || typeof item !== "object") return { e: "bad item" };
  if (typeof item.u !== "string" || !/^https?:\/\//i.test(item.u)) return { e: "bad url" };
  if (new URL(item.u).host === self) return { e: "loop detected: relay target cannot be this Worker" };
  const headers = new Headers();
  for (const [k, v] of Object.entries(item.h || {})) if (!SKIP_HEADERS.has(k.toLowerCase())) headers.set(k, String(v));
  const method = String(item.m || "GET").toUpperCase();
  const init = { method, headers, redirect: item.r === false ? "manual" : "follow" };
  if (item.b && method !== "GET" && method !== "HEAD") {
    init.body = unb64(item.b);
    if (item.ct) headers.set("content-type", item.ct);
  }
  try {
    const res = await fetch(item.u, init);
    const h = {};
    res.headers.forEach((v, k) => {
      if (k === "set-cookie") return;
      h[k] = v;
    });
    const cookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
    if (cookies.length) h["set-cookie"] = cookies;
    return { s: res.status, h, b: b64(new Uint8Array(await res.arrayBuffer())) };
  } catch (err) {
    return { e: String(err && err.message ? err.message : err) };
  }
}

export default {
  async fetch(request) {
    const json = (o) => new Response(JSON.stringify(o), { headers: { "content-type": "application/json" } });
    if (request.method !== "POST") return new Response("Raman Fox relay", { status: 200 });
    try {
      const req = await request.json();
      if (req.k !== AUTH_KEY) return json({ e: "unauthorized" });
      const self = new URL(request.url).host;
      if (Array.isArray(req.q)) return json({ q: await Promise.all(req.q.map((item) => one(item, self))) });
      return json(await one(req, self));
    } catch (err) {
      return json({ e: String(err && err.message ? err.message : err) });
    }
  },
};
