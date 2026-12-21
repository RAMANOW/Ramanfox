// Task 1 tests: local proxy authentication hole fix, auto-migration, and open-proxy refusal.
import assert from "node:assert/strict";
import { DEFAULTS, ensureShareCredentials, generateProxyCredentials, loginFor } from "../dist/settings.js";
import { startProxy } from "../dist/proxy.js";

// 1. generateProxyCredentials generates strong unique credentials
const a = generateProxyCredentials();
const b = generateProxyCredentials();
assert.ok(a.username.startsWith("rf-") && a.username.length >= 10);
assert.ok(a.password.length >= 20);
assert.notEqual(a.password, b.password, "credentials are random");

// 2. ensureShareCredentials auto-migrates existing users with share/appsProxy on + empty credentials
const off = ensureShareCredentials({ ...DEFAULTS });
assert.equal(off.generated, false);
assert.equal(off.settings.username, "");

const migratedShare = ensureShareCredentials({ ...DEFAULTS, share: true });
assert.equal(migratedShare.generated, true, "share=true with empty creds triggers auto-generation");
assert.ok(migratedShare.settings.username && migratedShare.settings.password);

const migratedApps = ensureShareCredentials({ ...DEFAULTS, appsProxy: true });
assert.equal(migratedApps.generated, true, "appsProxy=true with empty creds triggers auto-generation");
assert.ok(migratedApps.settings.username && migratedApps.settings.password);

// Users who set their own credentials keep them untouched
const custom = ensureShareCredentials({ ...DEFAULTS, share: true, username: "alice", password: "my-secret-password" });
assert.equal(custom.generated, false);
assert.equal(custom.settings.username, "alice");
assert.equal(custom.settings.password, "my-secret-password");

// 3. loginFor keeps localhost unauthenticated (for tun2socks / on-device apps) and requires auth on non-localhost
assert.equal(loginFor(migratedShare.settings, "127.0.0.1"), null, "localhost stays unauthenticated");
assert.equal(loginFor(migratedShare.settings, "::1"), null, "IPv6 localhost stays unauthenticated");
assert.equal(loginFor(migratedShare.settings, "::ffff:127.0.0.1"), null, "IPv4-mapped localhost stays unauthenticated");
assert.deepEqual(loginFor(migratedShare.settings, "192.168.1.42"), {
  username: migratedShare.settings.username,
  password: migratedShare.settings.password,
}, "LAN clients must authenticate");

// 4. startProxy REFUSES to start an open proxy on 0.0.0.0 when auth cannot be enforced
const fakeConn = { server: null, relay: null };
await assert.rejects(
  () => startProxy(fakeConn, "0.0.0.0", 0, () => null),
  /Refusing to start shared proxy without authentication credentials/,
  "open 0.0.0.0 proxy without credentials is refused",
);

// 5. startProxy succeeds on 0.0.0.0 when non-localhost auth is enforced
const handle = await startProxy(fakeConn, "0.0.0.0", 0, (addr) => loginFor(migratedShare.settings, addr));
assert.ok(handle.port > 0);
await handle.close();

console.log("ok - Task 1 proxy auth enforcement, auto-migration, and open-proxy refusal");
