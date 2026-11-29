// The stand-in core (NATIVE-UI.md): in place of gui/controller.js in a test build (gradlew -Pstandin, debug only),
// fixed states for the native screens and the window to be checked side by side. Never shipped.
//
// The states are switched from the computer, over a local port:
//   adb forward tcp:7787 tcp:7787
//   node standin/switch.mjs connected low fa
// Each word is a state below, laid over the ones before it (signed out, connecting, connected, …, and the languages);
// a JSON object is laid over them too, as it is. The actions answer as a core would, roughly: the power button
// connects (main.mjs then turns whole-system mode on) and disconnects, a location's picked.
import { EventEmitter } from "node:events";
import net from "node:net";

const PORT = 7787;
const COUNTRIES = [
  ["US", "United States"], ["GB", "United Kingdom"], ["DE", "Germany"], ["NL", "Netherlands"], ["FR", "France"],
  ["SE", "Sweden"], ["CH", "Switzerland"], ["CA", "Canada"], ["JP", "Japan"], ["AU", "Australia"], ["SG", "Singapore"],
  ["ES", "Spain"], ["IT", "Italy"], ["BR", "Brazil"], ["MX", "Mexico"], ["FI", "Finland"], ["NO", "Norway"], ["DK", "Denmark"],
  ["IE", "Ireland"], ["AT", "Austria"], ["BE", "Belgium"], ["BG", "Bulgaria"], ["PT", "Portugal"], ["NZ", "New Zealand"],
  ["KR", "South Korea"], ["MY", "Malaysia"], ["TH", "Thailand"], ["PH", "Philippines"], ["ZA", "South Africa"],
  ["AR", "Argentina"], ["CL", "Chile"], ["CO", "Colombia"], ["PE", "Peru"], ["GH", "Ghana"],
].map(([code, name], i) => ({ code, name, locked: false, available: i !== 6 }));
const RELAY_ROW = { code: "RELAY", name: "Relay", locked: false, available: true };
// "Fastest here" (controller.js FASTEST_ROW): put after the relay by state(), its pick (`to`) and its pick's `here`
const FASTEST = "FASTEST";
// when the look the states have ended: 4 minutes before the stand-in started (the Locations say "4 min ago")
const LOOKED = Date.now() - 4 * 60_000;
// which locations answer on this network (src/servercheck.ts), as one evening in Iran had it: these four, in ms; the rest blocked
const HEARD = { NL: 124, ES: 166, BG: 167, IT: 186 };
const heard = (checking) => COUNTRIES.map((c, i) => ({
  ...c,
  here: !c.available ? null : HEARD[c.code] ? { s: "ok", ms: HEARD[c.code] } : checking && i % 3 ? { s: "checking" } : { s: "blocked" },
}));
// a TV's link as tvpair.ts makes it, in a QR code as the core's qr.ts draws it (a phone's camera reads it off the screen)
const TV_QR = {"size":41,"path":"M4,4h1v1h-1zM5,4h1v1h-1zM6,4h1v1h-1zM7,4h1v1h-1zM8,4h1v1h-1zM9,4h1v1h-1zM10,4h1v1h-1zM17,4h1v1h-1zM19,4h1v1h-1zM20,4h1v1h-1zM23,4h1v1h-1zM26,4h1v1h-1zM27,4h1v1h-1zM28,4h1v1h-1zM30,4h1v1h-1zM31,4h1v1h-1zM32,4h1v1h-1zM33,4h1v1h-1zM34,4h1v1h-1zM35,4h1v1h-1zM36,4h1v1h-1zM4,5h1v1h-1zM10,5h1v1h-1zM17,5h1v1h-1zM18,5h1v1h-1zM19,5h1v1h-1zM25,5h1v1h-1zM28,5h1v1h-1zM30,5h1v1h-1zM36,5h1v1h-1zM4,6h1v1h-1zM6,6h1v1h-1zM7,6h1v1h-1zM8,6h1v1h-1zM10,6h1v1h-1zM12,6h1v1h-1zM13,6h1v1h-1zM14,6h1v1h-1zM15,6h1v1h-1zM17,6h1v1h-1zM19,6h1v1h-1zM24,6h1v1h-1zM25,6h1v1h-1zM27,6h1v1h-1zM30,6h1v1h-1zM32,6h1v1h-1zM33,6h1v1h-1zM34,6h1v1h-1zM36,6h1v1h-1zM4,7h1v1h-1zM6,7h1v1h-1zM7,7h1v1h-1zM8,7h1v1h-1zM10,7h1v1h-1zM12,7h1v1h-1zM14,7h1v1h-1zM15,7h1v1h-1zM16,7h1v1h-1zM18,7h1v1h-1zM21,7h1v1h-1zM22,7h1v1h-1zM26,7h1v1h-1zM28,7h1v1h-1zM30,7h1v1h-1zM32,7h1v1h-1zM33,7h1v1h-1zM34,7h1v1h-1zM36,7h1v1h-1zM4,8h1v1h-1zM6,8h1v1h-1zM7,8h1v1h-1zM8,8h1v1h-1zM10,8h1v1h-1zM12,8h1v1h-1zM13,8h1v1h-1zM14,8h1v1h-1zM16,8h1v1h-1zM17,8h1v1h-1zM19,8h1v1h-1zM23,8h1v1h-1zM24,8h1v1h-1zM30,8h1v1h-1zM32,8h1v1h-1zM33,8h1v1h-1zM34,8h1v1h-1zM36,8h1v1h-1zM4,9h1v1h-1zM10,9h1v1h-1zM12,9h1v1h-1zM13,9h1v1h-1zM16,9h1v1h-1zM18,9h1v1h-1zM19,9h1v1h-1zM21,9h1v1h-1zM24,9h1v1h-1zM25,9h1v1h-1zM28,9h1v1h-1zM30,9h1v1h-1zM36,9h1v1h-1zM4,10h1v1h-1zM5,10h1v1h-1zM6,10h1v1h-1zM7,10h1v1h-1zM8,10h1v1h-1zM9,10h1v1h-1zM10,10h1v1h-1zM12,10h1v1h-1zM14,10h1v1h-1zM16,10h1v1h-1zM18,10h1v1h-1zM20,10h1v1h-1zM22,10h1v1h-1zM24,10h1v1h-1zM26,10h1v1h-1zM28,10h1v1h-1zM30,10h1v1h-1zM31,10h1v1h-1zM32,10h1v1h-1zM33,10h1v1h-1zM34,10h1v1h-1zM35,10h1v1h-1zM36,10h1v1h-1zM12,11h1v1h-1zM14,11h1v1h-1zM16,11h1v1h-1zM20,11h1v1h-1zM24,11h1v1h-1zM25,11h1v1h-1zM27,11h1v1h-1zM4,12h1v1h-1zM6,12h1v1h-1zM7,12h1v1h-1zM8,12h1v1h-1zM9,12h1v1h-1zM10,12h1v1h-1zM13,12h1v1h-1zM17,12h1v1h-1zM18,12h1v1h-1zM19,12h1v1h-1zM20,12h1v1h-1zM21,12h1v1h-1zM22,12h1v1h-1zM24,12h1v1h-1zM27,12h1v1h-1zM30,12h1v1h-1zM31,12h1v1h-1zM32,12h1v1h-1zM33,12h1v1h-1zM34,12h1v1h-1zM4,13h1v1h-1zM8,13h1v1h-1zM16,13h1v1h-1zM18,13h1v1h-1zM23,13h1v1h-1zM25,13h1v1h-1zM27,13h1v1h-1zM28,13h1v1h-1zM29,13h1v1h-1zM30,13h1v1h-1zM31,13h1v1h-1zM33,13h1v1h-1zM34,13h1v1h-1zM35,13h1v1h-1zM36,13h1v1h-1zM6,14h1v1h-1zM7,14h1v1h-1zM8,14h1v1h-1zM10,14h1v1h-1zM11,14h1v1h-1zM14,14h1v1h-1zM16,14h1v1h-1zM19,14h1v1h-1zM20,14h1v1h-1zM22,14h1v1h-1zM29,14h1v1h-1zM30,14h1v1h-1zM32,14h1v1h-1zM34,14h1v1h-1zM35,14h1v1h-1zM6,15h1v1h-1zM7,15h1v1h-1zM9,15h1v1h-1zM11,15h1v1h-1zM14,15h1v1h-1zM16,15h1v1h-1zM18,15h1v1h-1zM19,15h1v1h-1zM23,15h1v1h-1zM25,15h1v1h-1zM26,15h1v1h-1zM28,15h1v1h-1zM29,15h1v1h-1zM32,15h1v1h-1zM33,15h1v1h-1zM34,15h1v1h-1zM35,15h1v1h-1zM36,15h1v1h-1zM5,16h1v1h-1zM7,16h1v1h-1zM8,16h1v1h-1zM10,16h1v1h-1zM11,16h1v1h-1zM12,16h1v1h-1zM13,16h1v1h-1zM15,16h1v1h-1zM16,16h1v1h-1zM19,16h1v1h-1zM21,16h1v1h-1zM23,16h1v1h-1zM24,16h1v1h-1zM28,16h1v1h-1zM29,16h1v1h-1zM31,16h1v1h-1zM32,16h1v1h-1zM33,16h1v1h-1zM4,17h1v1h-1zM6,17h1v1h-1zM7,17h1v1h-1zM8,17h1v1h-1zM9,17h1v1h-1zM12,17h1v1h-1zM13,17h1v1h-1zM17,17h1v1h-1zM18,17h1v1h-1zM20,17h1v1h-1zM24,17h1v1h-1zM26,17h1v1h-1zM27,17h1v1h-1zM28,17h1v1h-1zM29,17h1v1h-1zM33,17h1v1h-1zM34,17h1v1h-1zM35,17h1v1h-1zM36,17h1v1h-1zM4,18h1v1h-1zM5,18h1v1h-1zM7,18h1v1h-1zM10,18h1v1h-1zM11,18h1v1h-1zM14,18h1v1h-1zM18,18h1v1h-1zM19,18h1v1h-1zM24,18h1v1h-1zM26,18h1v1h-1zM28,18h1v1h-1zM31,18h1v1h-1zM32,18h1v1h-1zM35,18h1v1h-1zM4,19h1v1h-1zM5,19h1v1h-1zM6,19h1v1h-1zM7,19h1v1h-1zM8,19h1v1h-1zM14,19h1v1h-1zM18,19h1v1h-1zM19,19h1v1h-1zM20,19h1v1h-1zM25,19h1v1h-1zM27,19h1v1h-1zM28,19h1v1h-1zM29,19h1v1h-1zM31,19h1v1h-1zM34,19h1v1h-1zM4,20h1v1h-1zM6,20h1v1h-1zM8,20h1v1h-1zM10,20h1v1h-1zM11,20h1v1h-1zM17,20h1v1h-1zM19,20h1v1h-1zM20,20h1v1h-1zM21,20h1v1h-1zM22,20h1v1h-1zM23,20h1v1h-1zM24,20h1v1h-1zM27,20h1v1h-1zM31,20h1v1h-1zM32,20h1v1h-1zM33,20h1v1h-1zM36,20h1v1h-1zM6,21h1v1h-1zM7,21h1v1h-1zM8,21h1v1h-1zM9,21h1v1h-1zM12,21h1v1h-1zM13,21h1v1h-1zM14,21h1v1h-1zM16,21h1v1h-1zM18,21h1v1h-1zM20,21h1v1h-1zM23,21h1v1h-1zM25,21h1v1h-1zM26,21h1v1h-1zM27,21h1v1h-1zM28,21h1v1h-1zM29,21h1v1h-1zM30,21h1v1h-1zM31,21h1v1h-1zM33,21h1v1h-1zM34,21h1v1h-1zM35,21h1v1h-1zM36,21h1v1h-1zM5,22h1v1h-1zM7,22h1v1h-1zM10,22h1v1h-1zM14,22h1v1h-1zM15,22h1v1h-1zM17,22h1v1h-1zM19,22h1v1h-1zM20,22h1v1h-1zM21,22h1v1h-1zM22,22h1v1h-1zM26,22h1v1h-1zM28,22h1v1h-1zM29,22h1v1h-1zM32,22h1v1h-1zM34,22h1v1h-1zM4,23h1v1h-1zM5,23h1v1h-1zM6,23h1v1h-1zM7,23h1v1h-1zM9,23h1v1h-1zM14,23h1v1h-1zM18,23h1v1h-1zM25,23h1v1h-1zM26,23h1v1h-1zM27,23h1v1h-1zM32,23h1v1h-1zM33,23h1v1h-1zM34,23h1v1h-1zM35,23h1v1h-1zM36,23h1v1h-1zM4,24h1v1h-1zM5,24h1v1h-1zM7,24h1v1h-1zM9,24h1v1h-1zM10,24h1v1h-1zM12,24h1v1h-1zM14,24h1v1h-1zM17,24h1v1h-1zM19,24h1v1h-1zM24,24h1v1h-1zM26,24h1v1h-1zM27,24h1v1h-1zM32,24h1v1h-1zM33,24h1v1h-1zM35,24h1v1h-1zM4,25h1v1h-1zM5,25h1v1h-1zM6,25h1v1h-1zM13,25h1v1h-1zM14,25h1v1h-1zM15,25h1v1h-1zM19,25h1v1h-1zM20,25h1v1h-1zM22,25h1v1h-1zM23,25h1v1h-1zM24,25h1v1h-1zM25,25h1v1h-1zM29,25h1v1h-1zM30,25h1v1h-1zM31,25h1v1h-1zM36,25h1v1h-1zM4,26h1v1h-1zM7,26h1v1h-1zM8,26h1v1h-1zM9,26h1v1h-1zM10,26h1v1h-1zM15,26h1v1h-1zM17,26h1v1h-1zM18,26h1v1h-1zM19,26h1v1h-1zM20,26h1v1h-1zM21,26h1v1h-1zM22,26h1v1h-1zM25,26h1v1h-1zM28,26h1v1h-1zM30,26h1v1h-1zM32,26h1v1h-1zM33,26h1v1h-1zM34,26h1v1h-1zM35,26h1v1h-1zM4,27h1v1h-1zM9,27h1v1h-1zM12,27h1v1h-1zM14,27h1v1h-1zM18,27h1v1h-1zM19,27h1v1h-1zM24,27h1v1h-1zM25,27h1v1h-1zM26,27h1v1h-1zM28,27h1v1h-1zM29,27h1v1h-1zM31,27h1v1h-1zM32,27h1v1h-1zM33,27h1v1h-1zM34,27h1v1h-1zM4,28h1v1h-1zM6,28h1v1h-1zM7,28h1v1h-1zM8,28h1v1h-1zM10,28h1v1h-1zM12,28h1v1h-1zM13,28h1v1h-1zM15,28h1v1h-1zM17,28h1v1h-1zM18,28h1v1h-1zM19,28h1v1h-1zM21,28h1v1h-1zM22,28h1v1h-1zM24,28h1v1h-1zM28,28h1v1h-1zM29,28h1v1h-1zM30,28h1v1h-1zM31,28h1v1h-1zM32,28h1v1h-1zM33,28h1v1h-1zM34,28h1v1h-1zM35,28h1v1h-1zM36,28h1v1h-1zM12,29h1v1h-1zM17,29h1v1h-1zM21,29h1v1h-1zM23,29h1v1h-1zM28,29h1v1h-1zM32,29h1v1h-1zM34,29h1v1h-1zM35,29h1v1h-1zM4,30h1v1h-1zM5,30h1v1h-1zM6,30h1v1h-1zM7,30h1v1h-1zM8,30h1v1h-1zM9,30h1v1h-1zM10,30h1v1h-1zM14,30h1v1h-1zM18,30h1v1h-1zM19,30h1v1h-1zM20,30h1v1h-1zM21,30h1v1h-1zM22,30h1v1h-1zM26,30h1v1h-1zM27,30h1v1h-1zM28,30h1v1h-1zM30,30h1v1h-1zM32,30h1v1h-1zM34,30h1v1h-1zM35,30h1v1h-1zM4,31h1v1h-1zM10,31h1v1h-1zM12,31h1v1h-1zM14,31h1v1h-1zM15,31h1v1h-1zM16,31h1v1h-1zM17,31h1v1h-1zM18,31h1v1h-1zM20,31h1v1h-1zM22,31h1v1h-1zM24,31h1v1h-1zM25,31h1v1h-1zM28,31h1v1h-1zM32,31h1v1h-1zM34,31h1v1h-1zM4,32h1v1h-1zM6,32h1v1h-1zM7,32h1v1h-1zM8,32h1v1h-1zM10,32h1v1h-1zM12,32h1v1h-1zM13,32h1v1h-1zM15,32h1v1h-1zM16,32h1v1h-1zM17,32h1v1h-1zM18,32h1v1h-1zM21,32h1v1h-1zM22,32h1v1h-1zM24,32h1v1h-1zM25,32h1v1h-1zM26,32h1v1h-1zM28,32h1v1h-1zM29,32h1v1h-1zM30,32h1v1h-1zM31,32h1v1h-1zM32,32h1v1h-1zM33,32h1v1h-1zM36,32h1v1h-1zM4,33h1v1h-1zM6,33h1v1h-1zM7,33h1v1h-1zM8,33h1v1h-1zM10,33h1v1h-1zM12,33h1v1h-1zM13,33h1v1h-1zM15,33h1v1h-1zM18,33h1v1h-1zM20,33h1v1h-1zM23,33h1v1h-1zM31,33h1v1h-1zM32,33h1v1h-1zM34,33h1v1h-1zM35,33h1v1h-1zM36,33h1v1h-1zM4,34h1v1h-1zM6,34h1v1h-1zM7,34h1v1h-1zM8,34h1v1h-1zM10,34h1v1h-1zM12,34h1v1h-1zM13,34h1v1h-1zM14,34h1v1h-1zM17,34h1v1h-1zM19,34h1v1h-1zM21,34h1v1h-1zM22,34h1v1h-1zM26,34h1v1h-1zM28,34h1v1h-1zM29,34h1v1h-1zM30,34h1v1h-1zM31,34h1v1h-1zM4,35h1v1h-1zM10,35h1v1h-1zM18,35h1v1h-1zM20,35h1v1h-1zM23,35h1v1h-1zM25,35h1v1h-1zM27,35h1v1h-1zM31,35h1v1h-1zM32,35h1v1h-1zM33,35h1v1h-1zM34,35h1v1h-1zM4,36h1v1h-1zM5,36h1v1h-1zM6,36h1v1h-1zM7,36h1v1h-1zM8,36h1v1h-1zM9,36h1v1h-1zM10,36h1v1h-1zM12,36h1v1h-1zM19,36h1v1h-1zM21,36h1v1h-1zM22,36h1v1h-1zM24,36h1v1h-1zM27,36h1v1h-1zM28,36h1v1h-1zM31,36h1v1h-1zM32,36h1v1h-1zM35,36h1v1h-1z"};
/** What a device waiting for a sign-in (or a relay) from another device shows: its code, its address, the QR code. */
const tvWaiting = (want) => ({ code: "K7Q9XP", host: "192.168.1.40", qr: TV_QR, want, fw: null, error: null });

// two apps' icons, as Android draws them for the core (PNG data: URLs)
const ICONS = {"org.telegram.messenger":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAC/ElEQVR42tXP2U4UQRQG4PMQc82ouCDuC4oo6lP0/TzF3Ltv4xK3dl/ivmu86QeYFxBRoRBBpEFENHNPjn8l1Unb6eX0SviT76a76py/6OD7v7Sc0YF3f4pQAwta4ICCDiwaHfPNMWcscyf3btr/diGPBjjAGTlmRuYONPhmIYsmuMAFcc3M1F1o8PXvNCxQwCVRZoe4E+17NS9lA1fElvaivS/nk9ShDVyxttkd248GXvyK0wsKeIko0yGyIw08n4tSBwW8xJTpEtqT9jybi9IGDqMT9a8k7aie1P/0ZxgbOIqXuDMlsMO6Uv+T2SALOI4/SWcLZgX70u7Hs0EKOE4wSecLpIJ9adejGb8mcJKwSO4VpOnvTH0PZ/xc4CRRkdwtgOvvTH0PXE8DWCIu0hk5NbzetPP+tMcBlkiKdE4Ojtebdtyb1mrAUpKkmZeR7ky0/e4PzQJOQ5K0M1PSnfGAO1NaCzgt0SMyzBXSnYm23Z7SHOAsJMk6O4HuTLT11ndNAWclSZ75EXRnPODmpNYBzkP0iJw7AnRnoi03JrVF4LwkKWKPoTsTbb4+oS0CF0GSgnbpzkSbrk1oHeCiSFLAHt0ZD7C/aQq4SKJH5NuhOxNtvDquOcBFkyTHfN2ZaMOVca0FXAZJMs7WnfGAy181C7gsokekn6s7E/VeGtNqwGWSJOVM3Zlo/cUxjwNcJkmEsxyvN/VcUJ4GcNmSIpzT8HpTz/lRPxe4bLEPSL7v+jvTunOjfk3gKkRFcLfp70xrz44EKeAqhCXhjgr2pTWtkSALuCrBJJy3gn1pzZkvYWzgqvz3gOhzdlhXWn36c5Q2cFW8RPxvR/Wk7lOfo9RBAVdFJ+S7Ml1Ce1L3yU9xekEBLxFlOkR2pFUnhpPUoQ1csbbZHduPVh4flrKBK2JLe9GKYx/TsEABl0SZHeJOtOLoUBZNcIEL4pqZqbtQ/chQHg1wgDNyzIzMHajr8Ici1MCCFjigoAOLRsd8c8wZy9zJvZu6Dn1Y1v4B9sOBJDsRGasAAAAASUVORK5CYII=","com.android.chrome":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAC+klEQVR42tXP7YcVYRgG8PuPON/3+3487y8rIiIiYojIiYiIiENERERHRAwREREREUNEDP0Pz27bttv03ranbdviuLuePMOYnZd7Xtde/L7MPM/9XDf9fb1EBxn9cUdlaIAFU3BAwQzmxsx8c8wZy9wp/DbtvhoVMQYHOCfHzMjdgXZfjvKYgAdcEs/MzNyFfr8YZWGBAq6IMm+IO9GOM5SygWtiS3vRzvNhmgVwgWvmmrcT+9GvZ8Mki6CA94kyHWI70vbTYZwFUMD7TJkukT1p+8kwjgscRSfuX0XcuJ708/Egig0cx0/SmQrYUV1p9mgQZgEnCSbtbMmscF+aPRyEKeAk4aSdL5EK96WtB4OgCXCaqEjulWQS7Exb9wdBHnCauEjulsALdqYf9/q+MbBEUqQzChr7vWnT7vscYIm0SOcU4Pi9afNuX2sAS0mSZV5OujPR9zt9zQLOQpKsMzPSnYm+3e5pU+CsJMkzV0h3xgK3epoDnIdoiZyzU+jORF9v9jQFnJckRebH0J2JvtzoaTPgIiQp+kaI7owFrve0OXBRoiVKeMfQnYk+X+tqc+AySFLSW7ozFrja1WbAZREtUfwd3Zno05WupoDLJEnBN3Rnoo+TruYAl02SAvN1ZyxwuatNgasgWiLfbN2Z6MOljmYBV0WSHHN1ZyLvYkdrAFdJkowzdWcscKHjc4CrJFpCNsvxe9P78x3fGLhqaRHOGfu9aeNcO8gDrlpSBPe9YGfaONsOmgDXIXaB9LuTYGdaP9MOU8B1iErKHRXuS+un22EWcF32LJB83gr3pXen2lFs4LoEk3DOjupKa1YrjgtcFz8x/924nrR2shVnARRwXf4vsPe7Ml0ie9LbE60ki6CA94kyHWI70urxVpoFcIFr5pq3E/vR6rGWlA1cE1vai94cbWZhgQKuiDJviDvRypFmHhPwgEvimZmZu9DK4WYRY3CAc3LMjNwdaPlQswwNsGAKDiiYwdyYmW+OOWOZO4XfpuWl5oH2D9yhSF+LdV36AAAAAElFTkSuQmCC"};

const usage = (left, max, fraction, runsOut = null) => ({ left, max, reset: "Dec 1", fraction, runsOut });

// Foxhole's news (src/news.ts PostView), as the core gives them: the newest with a picture and its own buttons, in
// Persian too; one with all a description can have, and a video from each site (one with its poster); an old one of
// words alone. A picture's `src` is its SHA-256, which postImages answers by (data: URLs).
const PICS = {
  "c7fb4801b4f646c1da767f8cf47a0b9279c80b7b7c8662c3562da8e61fdcbca7": "data:image/webp;base64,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",
  "c446f6002684de4b11d42b534146a1763ca3af5b1ca5ab7d61b10caccfad66a1": "data:image/webp;base64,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",
};
const [PIC, POSTER] = Object.keys(PICS);
const picture = { kind: "img", depth: 0, spans: [], src: PIC, w: 480, h: 240 };
const POSTS = [
  {
    id: "telegram", date: "2026-11-28", lang: "en", title: "Foxhole is on Telegram", submit: "Join the channel", url: "https://t.me/FoxKnocks", close: "Not now",
    blocks: [
      { kind: "p", depth: 0, spans: [{ text: "Fox Knocks", b: true }, { text: " is Foxhole's channel: new versions as they come out, what changed in each, and what to do when a network starts blocking the VPN." }] },
      { ...picture, alt: "Foxhole and Telegram" },
      { kind: "li", depth: 1, mark: "•", spans: [{ text: "New versions, with what's new in them" }] },
      { kind: "li", depth: 1, mark: "•", spans: [{ text: "Fixes for blocked networks, as soon as there's one" }] },
      { kind: "li", depth: 1, mark: "•", spans: [{ text: "Tips for getting more out of the VPN's data" }] },
    ],
    fa: {
      lang: "fa", title: "Foxhole در تلگرام", submit: "عضویت در کانال", close: "الان نه",
      blocks: [
        { kind: "p", depth: 0, spans: [{ text: "Fox Knocks", b: true }, { text: " کانال Foxhole است: نسخه های تازه همان موقع که منتشر می شوند، تغییرهای هر نسخه، و اینکه وقتی شبکه ای VPN را می بندد چه باید کرد." }] },
        { ...picture, alt: "Foxhole و تلگرام" },
        { kind: "li", depth: 1, mark: "•", spans: [{ text: "نسخه های تازه، با تغییرهای هر کدام" }] },
        { kind: "li", depth: 1, mark: "•", spans: [{ text: "راه حل برای شبکه های مسدود، به محض آماده شدن" }] },
        { kind: "li", depth: 1, mark: "•", spans: [{ text: "نکته هایی برای استفاده بهتر از حجم VPN" }] },
      ],
    },
  },
  {
    id: "relay-video", date: "2026-11-12", lang: "en", title: "Setting up the relay, on video", submit: null, url: null, close: null,
    blocks: [
      { kind: "p", depth: 0, spans: [{ text: "Where Mozilla is blocked, Foxhole reaches it through " }, { text: "your own", i: true }, { text: " Google Apps Script. Ten minutes, once:" }] },
      { kind: "video", depth: 0, spans: [], site: "aparat", id: "jipxd7j", href: "https://www.aparat.com/v/jipxd7j", alt: "The relay's setup, step by step", src: POSTER, w: 480, h: 270 },
      { kind: "h", depth: 0, spans: [{ text: "In short" }] },
      { kind: "li", depth: 1, mark: "1.", spans: [{ text: "Open " }, { text: "Settings → VPN relay", b: true }, { text: " and press " }, { text: "Set up", code: true }, { text: "." }] },
      { kind: "li", depth: 1, mark: "2.", spans: [{ text: "Paste the script at " }, { text: "script.google.com", href: "https://script.google.com/home" }, { text: " and deploy it." }] },
      { kind: "li", depth: 2, mark: "•", spans: [{ text: "Anyone", b: true }, { text: " must be able to reach it, " }, { text: "not only you", s: true }, { text: "." }] },
      { kind: "li", depth: 1, mark: "3.", spans: [{ text: "Copy its deployment ID back into Foxhole." }] },
      { kind: "pre", depth: 0, spans: [{ text: "foxhole relay AKfycbx… --key …" }] },
      { kind: "p", depth: 0, spans: [{ text: "The same on YouTube:" }] },
      { kind: "video", depth: 0, spans: [], site: "youtube", id: "aqz-KE-bpKQ", href: "https://www.youtube.com/watch?v=aqz-KE-bpKQ" },
      { kind: "p", depth: 0, spans: [{ text: "Written out too, in " }, { text: "the README's part on networks where vpn.mozilla.org is blocked", href: "https://github.com/Diercohen/foxhole-vpn#where-vpnmozillaorg-is-blocked-eg-iran" }, { text: "." }] },
    ],
  },
  {
    id: "hello", date: "2026-10-02", lang: "en", title: "News, in Foxhole", submit: null, url: null, close: null,
    blocks: [{ kind: "p", depth: 0, spans: [{ text: "What's new around Foxhole comes here from now on, once each. All of it stays in " }, { text: "Settings → News", b: true }, { text: "." }] }],
  },
];

// Reduce Motion (src/motion.ts), roughly: a device's tier by its GPU, memory and cores, enough for the phones and TVs at
// hand (the Nokia 6's Adreno 505, the emulators' SwiftShader or host GPU); who reduces it by itself
function motionTier(f) {
  if (f.software || f.lowRam || (f.memGb > 0 && f.memGb < 3) || (f.cores > 0 && f.cores <= 2)) return "low";
  const g = String(f.gpu ?? "");
  if (!g.trim()) return "unknown";
  if (/swiftshader|llvmpipe|softpipe|software/i.test(g)) return "low";
  const a = /adreno[^\d]*(\d{3})/i.exec(g);
  if (a) return +a[1] < 530 ? "low" : (+a[1] >= 640 && +a[1] < 700) || +a[1] >= 710 ? "high" : "mid";
  if (/mali-?\s*[2-4]\d\d\b|mali-?\s*t\d|mali-?\s*g(31|51|52)\b|powervr\s*sgx|ge8\d{3}|videocore/i.test(g)) return "low";
  return "mid";
}
const motionByDevice = (d) => !!d && (d.tier === "low" || (d.type === "tv" && d.tier !== "high"));
const ACCOUNT = "fox.tester@example.com";

/** Signed in, off: what every state is laid over. */
function base() {
  return {
    version: "9.9.9",
    news: null,
    posts: null, // Foxhole's news (state(): from POSTS, where a state has them)
    badges: { shield: "new", split: "updated", locations: "updated" }, // src/badges.ts: till 5 taps (badgeClicked), here
    netRules: {},
    update: null,
    platform: "android",
    auth: { stage: "ready" },
    email: ACCOUNT,
    countries: COUNTRIES,
    listError: null,
    selected: "DE",
    active: null,
    global: null,
    globalOn: false,
    busy: false,
    connecting: null,
    offline: null,
    lost: null,
    message: null,
    usage: usage("34.2 GB", "50 GB", 0.684),
    accounts: [
      { id: "a1", current: true, firefox: false, send: true, email: ACCOUNT, usage: usage("34.2 GB", "50 GB", 0.684), error: null },
      { id: "a2", current: false, firefox: false, send: true, email: "second.fox@example.com", usage: usage("50 GB", "50 GB", 1), error: null },
    ],
    avatars: 0,
    firefoxEmail: null,
    low: null,
    notice: null,
    entitled: true,
    unentitledAsk: 0,
    switched: 0,
    tv: false,
    tvWait: null,
    share: null,
    net: "Home Wi-Fi",
    netChecking: false,
    ip: "203.0.113.42",
    ipChecking: false,
    proxy: null,
    splitSummary: null, // state(): from the split, as src/split.ts says it
    helper: null,
    settings: { share: false, port: 1080, username: "fox", password: "hunter22", relay: null, lang: "en" },
    lanIp: "192.168.1.23",
    shareTg: null,
    smartDns: null,
    smartRouter: null,
    fwHint: null,
    settingsNote: null,
    split: {
      default: "vpn", defaultHits: 0, smart: "ir", probe: false, smartHits: 0, // smart: "ir", "ru" or null
      rules: [
        { match: "bank.example.ir", via: "direct", hits: 12, app: null },
        { match: "*.example.com", via: "vpn", hits: 3, app: null },
      ],
      recent: ["news.example.org", "video.example.net", "shop.example.ir"],
      apps: [
        ["org.telegram.messenger", "Telegram"], ["com.android.chrome", "Chrome"], ["com.whatsapp", "WhatsApp"],
        ["com.instagram.android", "Instagram"], ["com.google.android.youtube", "YouTube"], ["com.spotify.music", "Spotify"],
        ["ir.divar", "Divar"], ["com.snapp.passenger", "Snapp"], ["com.google.android.gm", "Gmail"],
        ["com.google.android.apps.maps", "Maps"], ["org.mozilla.firefox", "Firefox"], ["com.netflix.mediaclient", "Netflix"],
      ].map(([id, name]) => ({ id, name })),
      appsLoading: false,
      canTypeApp: false,
      icons: 2,
    },
    splitNote: null,
    shield: {
      lists: ["malware", "ads", "social", "porn", "gambling", "clickbait", "vpns", "crypto"].map((id, i) =>
        i < 2 ? { id, on: true, state: "ready", count: 120345 - i * 40000 } : { id, on: false }),
      rules: [{ match: "tracker.example.com", via: "block" }],
      youtube: false,
    },
    shieldNote: null,
    pw: null,
    relayOn: false,
    relayStats: null,
    caOk: null,
    trustAsk: false,
    restoring: false,
    blocked: 0,
    blockedRegion: false,
    blockedHost: "vpn.mozilla.org",
    relayGot: 0,
    relayTest: null,
    relayOld: false,
    disguise: null,
  };
}

const proxy = { addr: "127.0.0.1:1080", shared: false };

/** The states, by name: each laid over what's before it. */
const STATES = {
  off: {},
  signedout: { auth: { stage: "choose", firefox: null }, email: null, usage: null, accounts: [], active: null },
  checking: { auth: { stage: "checking" }, email: null, usage: null, accounts: [] },
  signin: { auth: { stage: "signin", error: null }, email: null, usage: null, accounts: [] },
  expired: { auth: { stage: "expired", email: ACCOUNT, id: "a1" }, usage: null },
  connecting: { busy: true, connecting: "DE", selected: "DE" },
  connected: { active: "DE", selected: "DE", proxy },
  global: { active: "DE", selected: "DE", global: "DE", globalOn: true, proxy },
  relay: {
    countries: [RELAY_ROW, ...COUNTRIES], active: "RELAY", selected: "RELAY", global: "RELAY", globalOn: true, proxy,
    relayOn: true, relayStats: { relayed: 1234, fronted: 5678 }, caOk: true,
    settings: { share: false, port: 1080, username: "fox", password: "hunter22", relay: { deploymentId: "AKfycbx-stand-in-deployment", set: true }, lang: "en" },
  },
  offline: { offline: { code: "DE", why: "offline", tries: 2, quiet: false, id: 1, checking: false } },
  cut: { offline: { code: "DE", why: "cut", tries: 1, quiet: false, id: 2, checking: false } },
  lost: { active: "DE", global: "DE", globalOn: true, proxy, lost: "offline" },
  low: { usage: usage("0.4 GB", "50 GB", 0.008, "Nov 24"), low: { email: ACCOUNT, left: "0.4 GB" } },
  unlimited: { usage: { unlimited: true } },
  unentitled: { entitled: false, unentitledAsk: 1 },
  // Reduce Motion (motion.ts MotionView), as it is in place of the stand-in's own (motionEnv): reduced by the device,
  // its notice waiting; by Android's Remove animations; turned on in Settings; turned off there on a weak device
  still: { motion: { reduced: true, chosen: null, why: "device", notice: "device", device: { type: "phone", tier: "low", gpu: "Adreno (TM) 505" } } },
  stillsystem: { motion: { reduced: true, chosen: null, why: "system", notice: null, device: { type: "phone", tier: "high", gpu: "Adreno (TM) 730" } } },
  stillchosen: { motion: { reduced: true, chosen: true, why: null, notice: null, device: { type: "phone", tier: "high", gpu: "Adreno (TM) 730" } } },
  fullchosen: { motion: { reduced: false, chosen: false, why: "device", notice: null, device: { type: "phone", tier: "low", gpu: "Adreno (TM) 505" } } },
  update: { update: { version: "10.0.0", auto: true, kind: "apk", phase: null, progress: null, via: null, ready: true, error: null, file: null, notes: null } },
  // a new version not downloaded yet: its notes first (two versions', as updater.js gives them, newest first)
  notes: {
    update: {
      version: "10.1.0", auto: true, kind: "apk", phase: null, progress: null, via: null, ready: false, error: null, file: null,
      notes: [
        { version: "10.1.0", blocks: [
          { kind: "h", depth: 0, mark: "", spans: [{ text: "What's new" }] },
          { kind: "li", depth: 0, mark: "•", spans: [{ text: "Data", b: true }, { text: ": the sites that spend the VPN's data, and " }, { text: "Send direct", code: true }, { text: "." }] },
          { kind: "li", depth: 1, mark: "◦", spans: [{ text: "Hidden sites stay hidden, " }, { text: "as asked", i: true }, { text: "." }] },
          { kind: "p", depth: 0, spans: [{ text: "Fixes " }, { text: "#212", href: "https://github.com/Diercohen/foxhole-vpn/pull/212" }, { text: ". The old way is " }, { text: "gone", s: true }, { text: "." }] },
          { kind: "pre", depth: 0, spans: [{ text: "adb install -r foxhole.apk" }] },
        ] },
        { version: "10.0.1", blocks: [{ kind: "li", depth: 0, mark: "1.", spans: [{ text: "Faster connects on Android TV." }] }] },
        { version: "10.0.0", blocks: [
          { kind: "li", depth: 0, mark: "•", spans: [{ text: "Split tunneling: Iranian sites direct, and saving data." }] },
          { kind: "li", depth: 0, mark: "•", spans: [{ text: "Shield blocks YouTube's ads." }] },
          { kind: "li", depth: 0, mark: "•", spans: [{ text: "Sign in a TV from your phone with its QR code." }] },
          { kind: "li", depth: 0, mark: "•", spans: [{ text: "The VPN relay, for where Mozilla is blocked." }] },
        ] },
      ],
    },
  },
  updatefail: { update: { version: "10.0.0", auto: true, kind: "apk", phase: null, progress: null, via: null, ready: true, error: "Android's installer was cancelled", file: "/apk/foxhole.apk", notes: null } },
  news: { news: "Mozilla's servers in Germany are slow this week: Netherlands is faster for now." },
  // Foxhole's news (src/news.ts): its newest post come up by itself, in its dialog; and only Settings → News' card and
  // list, one of them not shown yet (state() makes the rest of POSTS)
  post: { posts: { popup: true } },
  posts: { posts: { popup: false } },
  video: { posts: { popup: "relay-video" } }, // that one come up: its videos, its links (a TV's remote among them)
  // the Locations once their servers are looked at, and while a look is under way (its head's count, and each row)
  here: { countries: heard(false), servers: { checking: false, done: 33, total: 33, looked: true, ok: 4, of: 33, at: LOOKED } },
  herechecking: { countries: heard(true), servers: { checking: true, done: 12, total: 33, looked: false, ok: 4, of: 33, at: null } },
  // a connect to a blocked one, as the core says it (controller.js: its button goes to the quickest that answers)
  hereblocked: {
    countries: heard(false), servers: { checking: false, done: 33, total: 33, looked: true, ok: 4, of: 33, at: LOOKED },
    message: { tone: "error", id: 8, text: "connect failed: Germany is blocked on this network", act: { kind: "connect", code: "NL", from: "DE" } },
  },
  // "Fastest here" picked (a new install's), off: where it goes now; and connected through it
  fastest: { countries: heard(false), servers: { checking: false, done: 33, total: 33, looked: true, ok: 4, of: 33, at: LOOKED }, selected: FASTEST },
  fastestconnected: { countries: heard(false), servers: { checking: false, done: 33, total: 33, looked: true, ok: 4, of: 33, at: LOOKED }, selected: FASTEST, active: "NL", viaFastest: true, proxy },
  // the location in use got blocked while connected (controller.js #serverTrouble): its toast's button switches
  gotblocked: {
    countries: heard(false), servers: { checking: false, done: 33, total: 33, looked: true, ok: 4, of: 33, at: LOOKED }, active: "DE", selected: "DE", proxy,
    message: { tone: "warn", id: 9, text: "Germany got blocked on this network", act: { kind: "connect", code: "NL", from: "DE" } },
  },
  // none of Firefox VPN's answers here: the Locations' note, and a connect's toast, offer the relay (its setup: none yet)
  nonework: {
    countries: COUNTRIES.map((c) => ({ ...c, here: c.available ? { s: "blocked" } : null })),
    servers: { checking: false, done: 33, total: 33, looked: true, ok: 0, of: 33, at: LOOKED },
    message: { tone: "error", id: 10, text: "connect failed: Firefox VPN is blocked on this network", act: { kind: "setupRelay" } },
  },
  relaynotice: { notice: { title: "Got the VPN relay", text: "Your VPN relay came from Fox's laptop. It's on now.", kind: "relay", id: 4 } },
  relaytest: {
    relayTest: {
      id: 90, via: "device", from: "Fox's laptop", unsaved: false, closed: false, old: false, tone: null, title: "", text: "",
      steps: [
        { text: "Google answers with your deployment ID and auth key", tone: "ok" },
        { text: "Steady and fast enough: 4 of 4 tries, 620 ms on average", tone: null },
        { text: "It reaches Mozilla for Firefox VPN", tone: null },
        { text: "Its script is current", tone: null },
      ],
    },
  },
  relaytestold: {
    relayTest: {
      id: 91, via: "device", from: null, unsaved: false, closed: false, old: true, tone: "warn", title: "It works, with a problem", text: "Its script is old: update it on a computer, then send the relay here again.",
      steps: [
        { text: "Google answers with your deployment ID and auth key", tone: "ok" },
        { text: "Steady and fast enough: 4 of 4 tries, 620 ms on average", tone: "ok" },
        { text: "It reaches Mozilla for Firefox VPN", tone: "ok" },
        { text: "Its script is current", tone: "warn" },
      ],
    },
  },
  relaytestbad: {
    relayTest: {
      id: 92, via: "import", from: null, unsaved: false, closed: false, old: false, tone: "error", title: "The relay doesn't work", text: "Google says there's no web app with that deployment ID: copy it again from Google.",
      steps: [
        { text: "Google answers with your deployment ID and auth key", tone: "error" },
        { text: "Steady and fast enough", tone: null },
        { text: "It reaches Mozilla for Firefox VPN", tone: null },
        { text: "Its script is current", tone: null },
      ],
    },
  },
  downloading: { update: { version: "10.0.0", auto: true, kind: "apk", phase: "downloading", progress: 42, via: "direct", ready: false, error: null, file: null, notes: null } },
  // an error too long for the toast's two lines: a tap on it opens the Logs at its line (#switch logs it, as the core does)
  message: {
    message: {
      tone: "error", id: 7, line: true,
      text: "Couldn't connect to Germany: the VPN server refused the connection on port 51820 twice in a row, so Foxhole will try another of its servers next time",
    },
  },
  notice: { notice: { title: "Signed in on another device", text: "This account is now also in use on a TV.", kind: "info", id: 3 } },
  blocked: { blocked: 2, blockedHost: "vpn.mozilla.org" },
  tv: { tv: true },
  tvwait: { tv: true, auth: { stage: "choose", firefox: null }, email: null, usage: null, accounts: [], tvWait: tvWaiting("signin") },
  // signing in, no internet, or Mozilla's out of reach (controller.js #netOff, guardian.ts mozillaFetch): the token's
  // asked for again by itself
  signinoffline: { auth: { stage: "offline", email: ACCOUNT, id: "a1", net: "offline", error: null }, usage: null },
  signincut: { auth: { stage: "offline", email: ACCOUNT, id: "a1", net: "cut", error: null }, usage: null },
  signinblocked: { auth: { stage: "offline", email: ACCOUNT, id: "a1", blocked: "vpn.mozilla.org", error: null }, usage: null },
  cantreach: { auth: { stage: "offline", email: ACCOUNT, id: "a1", error: "Mozilla's server answered 503 (Service Unavailable)" }, usage: null },
  // an error with the sign-in: Mozilla refused it
  signinerror: { auth: { stage: "choose", firefox: null, error: "Mozilla says that account's sign-in is no longer good: sign in again." }, email: null, usage: null, accounts: [] },
  // the account's other accounts, to use one of them instead (expired and offline list them)
  noothers: { accounts: [{ id: "a1", current: true, firefox: false, send: true, email: ACCOUNT, usage: null, error: null }] },
  hiddennet: { net: "Wi-Fi, name hidden" },
  en: { settings: { lang: "en" } },
  fa: { settings: { lang: "fa" } },
  ru: { settings: { lang: "ru" } },
};

/** `over` laid over `s`: objects merged a level down (settings, split, shield), the rest replaced. */
function lay(s, over) {
  for (const [k, v] of Object.entries(over)) {
    const was = s[k];
    s[k] = v && typeof v === "object" && !Array.isArray(v) && was && typeof was === "object" && !Array.isArray(was) && ["settings", "split", "shield"].includes(k) ? { ...was, ...v } : v;
  }
  return s;
}

/**
 * The list in Settings' sort, as the core's (controller.js #shownRows, servercheck.ts sortLocations): the relay first;
 * the quickest here first (the default), or by name. Firefox's way is the order the states have, as are a speed's ties.
 */
function sortedAs(list, by = "speed") {
  if (by !== "name" && by !== "speed") return list;
  const speed = (c) => (!c.available ? 4 : c.here?.s === "ok" ? (c.here.ms ?? 1e6) / 1e7 : c.here?.s === "blocked" ? 3 : 2);
  const rest = list.filter((c) => c.code !== "RELAY").sort((a, b) => (by === "speed" ? speed(a) - speed(b) : a.name.localeCompare(b.name)));
  return [...list.filter((c) => c.code === "RELAY"), ...rest];
}

/** The log, as src/log.ts keeps it: "HH:MM:SS  text", its last 1000 lines. */
const logLines = [];
function stamp(msg) {
  logLines.push(`${new Date().toTimeString().slice(0, 8)}  ${msg}`);
  if (logLines.length > 1000) logLines.splice(0, logLines.length - 1000);
  return logLines[logLines.length - 1];
}

/** src/split.ts splitSummary: "3 sites direct", "Iranian sites direct, 1 site direct", "Russian sites direct", or null when nothing is split. */
function splitSummary(sp) {
  const off = sp.rules.filter((r) => r.via !== sp.default);
  const apps = off.filter((r) => r.app).length;
  const count = (n, what) => (n ? `${n} ${what}${n === 1 ? "" : "s"}` : "");
  const sites = [count(off.length - apps, "site"), count(apps, "app")].filter(Boolean).join(", ");
  if (sp.smart && sp.default === "vpn") return [sp.smart === "ru" ? "Russian sites direct" : sp.probe ? "smart, saving data" : "Iranian sites direct", sites && `${sites} direct`].filter(Boolean).join(", ");
  if (sp.default === "vpn") return sites ? `${sites} direct` : null;
  return sites ? `only ${sites} via VPN` : "all direct";
}

export class Controller extends EventEmitter {
  #s = base();
  #names = ["off"];
  #openSignIn;

  /** `android.openSignIn`: the app's sign-in page opens (mobile/node/main.mjs), as the core's addAccount("mozilla") does. */
  constructor({ android = null } = {}) {
    super();
    this.#openSignIn = android?.openSignIn ?? null;
    net.createServer((sock) => {
      let buf = "";
      sock.setEncoding("utf8");
      sock.on("data", (d) => {
        buf += d;
        for (let i; (i = buf.indexOf("\n")) >= 0; ) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (line) sock.write(`${this.#switch(line)}\n`);
        }
      });
      sock.on("error", () => {});
    }).listen(PORT, "127.0.0.1");
  }

  /** "connected low fa {…}": the states named, laid over signed in and off, in turn. */
  #switch(line) {
    const s = base();
    const names = [];
    const json = line.indexOf("{");
    const named = new Set(); // the keys the states named set
    for (const name of (json < 0 ? line : line.slice(0, json)).split(/\s+/).filter(Boolean)) {
      if (!STATES[name]) return `no such state: ${name} (${Object.keys(STATES).join(", ")})`;
      lay(s, STATES[name]);
      for (const k of Object.keys(STATES[name])) named.add(k);
      names.push(name);
    }
    if (json >= 0) {
      try {
        const over = JSON.parse(line.slice(json));
        lay(s, over);
        for (const k of Object.keys(over)) named.add(k);
      } catch (err) {
        return `that's not JSON: ${err.message}`;
      }
    }
    // a wait for a sign-in from another device is the controller's own, as the real one's: it stays, unless a state has one
    if (!named.has("tvWait")) s.tvWait = this.#s.tvWait;
    this.#s = s;
    this.#names = names;
    this.#log(`stand-in: ${line}`);
    // a warning's or error's line is its own text, logged (gui/controller.js)
    if (s.message?.line === true) s.message.line = this.#log(s.message.text);
    this.emit("change");
    return `now: ${names.join(" ")}${json >= 0 ? " +json" : ""}`;
  }

  /** Logs a line, timestamped, and says it as the core does; its line, as logged. */
  #log(msg) {
    const line = stamp(msg);
    this.emit("log", line);
    return line;
  }

  #set(over) {
    lay(this.#s, over);
    this.emit("change");
  }

  // Reduce Motion, kept across the states switched (as settings.json's): the device, the choice, the notice; the system's ask
  #motion = {};
  #motionSystem = false;
  #motionView() {
    const m = this.#motion;
    const why = motionByDevice(m.device) ? "device" : this.#motionSystem ? "system" : null;
    const chosen = typeof m.reduce === "boolean" ? m.reduce : null;
    return { reduced: chosen ?? why !== null, chosen, why, notice: chosen === null ? (m.notice ?? null) : null, device: m.device ?? null };
  }
  async motionEnv(env) {
    const { facts, system } = env ?? {};
    if (facts) this.#log(`stand-in: the device as the app found it: ${JSON.stringify(facts)}`);
    if (typeof system === "boolean") this.#motionSystem = system;
    const m = this.#motion;
    m.device ??= facts?.type ? { type: facts.type, tier: motionTier(facts), ...(facts.gpu && { gpu: facts.gpu }) } : undefined;
    const why = motionByDevice(m.device) ? "device" : this.#motionSystem ? "system" : null;
    if (!why) m.notice = undefined;
    else if (!m.auto && typeof m.reduce !== "boolean") m.notice = why;
    m.auto = !!why;
    this.emit("change");
    return this.#motionView();
  }
  async setReduceMotion(on) {
    if (typeof on !== "boolean") return false;
    Object.assign(this.#motion, { reduce: on, notice: undefined });
    this.#set({ motion: undefined }); // a state's own gives way to the choice
    return true;
  }
  async motionNoticeSeen() {
    this.#motion.notice = undefined;
    this.#set({ motion: undefined });
  }

  // Foxhole's news: the posts as Settings' language reads them (the first has a Persian), and the ones shown here
  #postsShown = new Set(["hello", "relay-video"]);
  #postViews() {
    const fa = this.#s.settings?.lang === "fa";
    return POSTS.map(({ fa: persian, ...p }) => ({ ...p, ...(fa && persian), fresh: !this.#postsShown.has(p.id) }));
  }
  async posts() {
    return this.#s.posts ? this.#postViews() : [];
  }
  async postImages(id) {
    const post = POSTS.find((p) => p.id === id);
    return Object.fromEntries((post?.blocks ?? []).filter((b) => b.src).map((b) => [b.src, PICS[b.src]]));
  }
  async postSeen(id) {
    this.#postsShown.add(id);
    this.emit("change");
  }
  // an address of a post's as a QR code (a TV without a browser shows it): any code does here
  async postQr(url) {
    return typeof url === "string" && url.startsWith("https://") ? TV_QR : null;
  }

  state() {
    const s = structuredClone(this.#s);
    if (s.posts) {
      const all = this.#postViews();
      const { id, date, lang, title } = all[0];
      s.posts = { at: "2026-11-28T09:00:00.000Z", count: all.length, fresh: all.filter((p) => p.fresh).length, latest: { id, date, lang, title }, popup: (typeof s.posts.popup === "string" ? all.find((p) => p.id === s.posts.popup) : s.posts.popup && all.find((p) => p.fresh)) || null };
    }
    s.motion ??= this.#motionView(); // a state's own (still, …), else as the stand-in keeps it
    s.splitSummary = splitSummary(s.split);
    s.countries = sortedAs(s.countries, s.settings?.sort);
    // "Fastest here" after the relay (controller.js #heads, #rowView): the one connected through it, else the quickest heard
    const quickest = s.countries.filter((c) => c.here?.s === "ok").sort((a, b) => a.here.ms - b.here.ms)[0];
    const to = s.viaFastest && s.active ? s.countries.find((c) => c.code === s.active) : quickest;
    const here = to ? to.here : s.servers?.checking ? { s: "checking" } : s.servers?.looked ? { s: "blocked" } : null;
    const at = s.countries[0]?.code === "RELAY" ? 1 : 0;
    s.countries.splice(at, 0, { code: FASTEST, name: "Fastest here", locked: false, available: true, here, to: to?.code ?? null });
    delete s.viaFastest;
    return s;
  }

  async start() {
    this.#log("stand-in: started, its states on port 7787");
    this.emit("change");
  }

  updateWays() {
    return [];
  }

  // ── the actions, as a core would answer them ──
  async connect(code = this.#s.selected) {
    // "Fastest here": the quickest heard (Netherlands, as the states have it), it staying the one picked
    const fastest = code === FASTEST;
    const to = fastest ? "NL" : code;
    this.#set({ busy: true, connecting: to, selected: code, message: null });
    await new Promise((r) => setTimeout(r, 1200));
    this.#set({ busy: false, connecting: null, active: to, viaFastest: fastest, proxy });
  }
  async power() {
    return this.#s.active ? this.disconnect() : this.connect();
  }
  async disconnect() {
    this.#set({ busy: true });
    await new Promise((r) => setTimeout(r, 400));
    this.#set({ busy: false, active: null, global: null, globalOn: false, proxy: null, relayOn: false, lost: null });
  }
  async toggleGlobal() {
    const on = !this.#s.globalOn;
    this.#set({ globalOn: on, global: on ? this.#s.active : null });
  }
  async retryOffline() {
    this.#set({ offline: { ...this.#s.offline, checking: true } });
    await new Promise((r) => setTimeout(r, 900));
    if (this.#s.offline) this.#set({ offline: { ...this.#s.offline, checking: false, tries: this.#s.offline.tries + 1 } });
  }
  async cancelOffline() {
    this.#set({ offline: null });
  }
  async checkEntitled() {
    this.#log("stand-in: checkEntitled");
    await new Promise((r) => setTimeout(r, 800));
    this.#set({ entitled: true });
  }
  async setLang(lang) {
    this.#set({ settings: { lang } });
  }
  async setPort(port) {
    if (!(port >= 1 && port <= 65535)) return this.#set({ settingsNote: { tone: "error", text: "A port is a number from 1 to 65535." } });
    this.#set({ settings: { port }, settingsNote: null });
    return true;
  }
  async setShare(share) {
    this.#set({ settings: { share }, shareTg: share ? { link: "tg://socks?server=192.168.1.23&port=1080&user=fox&pass=hunter22", qr: TV_QR } : null });
  }
  async setLogin(username, password) {
    this.#set({ settings: { username, password } });
    return true;
  }
  async setSplitDefault(v) {
    this.#set({ split: { default: v } });
  }
  async setSmart(country, probe = this.#s.split.probe) {
    this.#set({ split: { smart: country === "ir" || country === "ru" ? country : null, probe } });
  }

  // Split tunneling's rules, as controller.js addRule (roughly: an app by its name or id, else a site)
  #rules(rules) {
    this.#set({ split: { rules }, splitNote: null });
    return true;
  }
  #splitNote(tone, text) {
    this.#set({ splitNote: { tone, text } });
    return false;
  }
  async addRule(text, via) {
    const sp = this.#s.split;
    const t = String(text ?? "").trim();
    let match = t.toLowerCase(), app = null;
    if (/^app:/i.test(t)) {
      const a = sp.apps.find((x) => x.id === t.slice(4)) ?? sp.apps.find((x) => x.name.toLowerCase() === t.slice(4).toLowerCase());
      if (!a) return this.#splitNote("error", `No app called “${t.slice(4, 44)}” on this phone: pick one below.`);
      [match, app] = [`app:${a.id}`, a.name];
    } else if (!/^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(match)) {
      const a = sp.apps.find((x) => x.name.toLowerCase() === match);
      if (a) [match, app] = [`app:${a.id}`, a.name];
      else return this.#splitNote("error", t ? `Not a site, or an app: “${t.slice(0, 40)}”. Try bbc.co.uk, *.ir or 1.2.3.4 or Telegram.` : "Type a site, or an app first.");
    }
    const had = sp.rules.find((r) => r.match === match);
    if (had && via) return this.#rules(sp.rules.map((r) => (r === had ? { ...r, via } : r)));
    if (had) return this.#splitNote("warn", `${app ?? match} is already in the list.`);
    return this.#rules([...sp.rules, { match, via: via ?? (sp.default === "vpn" ? "direct" : "vpn"), hits: 0, app }]);
  }
  async toggleRule(match) {
    return this.#rules(this.#s.split.rules.map((r) => (r.match === match ? { ...r, via: r.via === "vpn" ? "direct" : "vpn" } : r)));
  }
  async removeRule(match) {
    return this.#rules(this.#s.split.rules.filter((r) => r.match !== match));
  }
  /** Blocked or sanctioned? A few seconds, then a verdict by the site's name (blocked…, sanctioned…, down…, else open). */
  async checkSite(text) {
    const site = String(text ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").split("/")[0];
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(site)) {
      this.#splitNote("error", "Type a site's name to check it, like x.com.");
      return null;
    }
    await new Promise((r) => setTimeout(r, 1800));
    const [verdict, title, more, direct] = site.startsWith("blocked") ? ["blocked", "Blocked here", "Iran's filter stops it: it needs the VPN.", "blocked (fake address)"]
      : site.startsWith("sanctioned") ? ["sanctioned", "Sanctioned", "It refuses Iran's addresses: it needs the VPN.", "refused (403)"]
      : site.startsWith("down") ? ["down", "Down", "It doesn't open either way.", "timed out"]
      : ["open", "Open directly", null, "opens"];
    const vpn = verdict === "down" ? "timed out" : this.#s.active ? "opens" : "not tried (not connected)";
    const now = this.#s.split.rules.find((r) => r.match === site)?.via ?? (this.#s.split.default === "vpn" ? "vpn" : "direct");
    const want = verdict === "open" ? "direct" : verdict === "down" ? null : "vpn";
    return { site, verdict, title, more, direct, vpn, now, offer: want && now !== want ? want : null };
  }
  // YouTube's switch, as controller.js setYoutubeAds: on, the certificate's asked for while it isn't trusted
  async setYoutubeAds(on) {
    if (this.#s.tv) return false;
    this.#set({ shield: { youtube: on }, shieldNote: null });
    if (on && !this.#s.caOk) setTimeout(() => this.#set({ caOk: false, trustAsk: "youtube" }), 300);
    return true;
  }
  // a list turned on is got first (blocker.ts): "Getting the list…", then blocking
  async setBlockList(id, on) {
    const put = (l2) => this.#set({ shield: { lists: this.#s.shield.lists.map((l) => (l.id === id ? l2 : l)) }, shieldNote: null });
    put(on ? { id, on, state: "getting", count: 0 } : { id, on });
    if (on) setTimeout(() => this.#s.shield.lists.find((l) => l.id === id)?.on && put({ id, on, state: id === "crypto" ? "failed" : "ready", count: 1000 }), 1500);
    return true;
  }
  // Shield's own rules, as controller.js addBlockRule
  #blockRules(rules) {
    this.#set({ shield: { rules }, shieldNote: null });
    return true;
  }
  #shieldNote(tone, text) {
    this.#set({ shieldNote: { tone, text } });
    return false;
  }
  async addBlockRule(text, via) {
    const t = String(text ?? "").trim();
    const match = t.toLowerCase();
    if (!/^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(match))
      return this.#shieldNote("error", t ? `Not a site: “${t.slice(0, 40)}”. Try ads.example.com, *.example.com or 1.2.3.4.` : "Type a site first.");
    const rules = this.#s.shield.rules;
    const want = via === "allow" ? "allow" : "block";
    const had = rules.find((r) => r.match === match);
    if (had?.via === want) return this.#shieldNote("warn", `${match} is already in the list.`);
    return this.#blockRules(had ? rules.map((r) => (r === had ? { match, via: want } : r)) : [...rules, { match, via: want }]);
  }
  async toggleBlockRule(match) {
    return this.#blockRules(this.#s.shield.rules.map((r) => (r.match === match ? { match, via: r.via === "block" ? "allow" : "block" } : r)));
  }
  async removeBlockRule(match) {
    return this.#blockRules(this.#s.shield.rules.filter((r) => r.match !== match));
  }
  // Settings → VPN relay, as controller.js setRelay and checkRelay: its test ticks off a step at a time
  #relayTests = 0;
  async setRelay(id, key) {
    const text = String(id ?? "").trim();
    const was = this.#s.settings.relay;
    if (text && !(String(key ?? "").trim() || was)) return this.#set({ settingsNote: { tone: "error", text: "Enter both the deployment ID and the auth key, or clear both to turn the relay off." } });
    if (text && !/^[\w-]{20,}$/.test(text)) return this.#set({ settingsNote: { tone: "error", text: "That isn't a Deployment ID or web app URL: copy it again from Google." } });
    this.#set({ settings: { relay: text ? { deploymentId: text, set: true } : null }, settingsNote: null, ...(text ? {} : { relayTest: null }) });
    if (text && text !== was?.deploymentId) void this.#testRelay("settings", false);
    return true;
  }
  async checkRelay(id, key) {
    const text = String(id ?? "").trim();
    if (!/^[\w-]{20,}$/.test(text)) return { tone: "error", text: text ? "That isn't a Deployment ID or web app URL: copy it again from Google." : "Type the Deployment ID first." };
    if (!String(key ?? "").trim() && !this.#s.settings.relay) return { tone: "error", text: "Type the auth key first." };
    return this.#testRelay("check", text !== this.#s.settings.relay?.deploymentId);
  }
  async #testRelay(via, unsaved) {
    const id = ++this.#relayTests;
    const texts = ["Google answers with your deployment ID and auth key", "Steady and fast enough: 4 of 4 tries, 620 ms on average", "It reaches Mozilla for Firefox VPN", "Its script is current"];
    const steps = texts.map((text) => ({ text, tone: null }));
    const put = (r) => id === this.#relayTests && this.#set({ relayTest: { id, via, from: null, unsaved, closed: false, old: false, title: "", text: "", tone: null, steps: steps.map((x) => ({ ...x })), ...r } });
    put({});
    for (let i = 0; i < steps.length; i++) {
      await new Promise((r) => setTimeout(r, 700));
      steps[i].tone = i === 3 ? "warn" : "ok";
      put({});
    }
    put({ tone: "warn", title: "It works, with a problem", text: "Its script is old: update it on a computer, then send the relay here again.", old: true });
    return this.#s.relayTest;
  }
  async closeRelayTest() {
    if (this.#s.relayTest) this.#set({ relayTest: { ...this.#s.relayTest, closed: true } });
  }
  async untrustCa() {
    this.#set({ caOk: false });
    return true;
  }
  // accounts, as controller.js useAccount and removeAccount
  async useAccount(id) {
    const accounts = this.#s.accounts.map((a) => ({ ...a, current: a.id === id }));
    const a = accounts.find((x) => x.current);
    if (!a) return;
    this.#set({ accounts, email: a.email, usage: a.usage, switched: this.#s.switched + 1, message: { tone: "ok", id: Date.now(), text: `Switched to ${a.email}.` } });
  }
  async removeAccount(id) {
    const accounts = this.#s.accounts.filter((a) => a.id !== id);
    if (accounts.length && !accounts.some((a) => a.current)) accounts[0] = { ...accounts[0], current: true };
    const a = accounts.find((x) => x.current);
    this.#set(a ? { accounts, email: a.email, usage: a.usage } : { accounts, email: null, usage: null, active: null, auth: { stage: "choose", firefox: null } });
  }
  // Sign in a TV or phone, as controller.js tvFind and tvSend: a TV waits, its code K7Q9XP
  async tvFind() {
    await new Promise((r) => setTimeout(r, 900));
    return [{ host: "192.168.1.40", name: "Living room TV", want: "signin" }];
  }
  async tvSend({ code, link } = {}, id, { relayOnly = false, withRelay = true } = {}) {
    await new Promise((r) => setTimeout(r, 1200));
    if (code && code !== "K7Q9XP") throw new Error("No TV or phone on this network shows that code: check it, and that both are on the same Wi-Fi.");
    const relay = !!this.#s.settings.relay && (relayOnly || withRelay);
    return { name: "Living room TV", account: !relayOnly, relay };
  }
  // On this network, as controller.js setNetRule
  async setNetRule(net, rule) {
    const netRules = { ...this.#s.netRules };
    if (rule) netRules[net] = rule;
    else delete netRules[net];
    this.#set({ netRules });
  }
  // Look like a calculator (Phone.kt "disguise"): its code, or null
  async disguise(code) {
    this.#set({ disguise: code });
  }

  // the certificate's question (the real one opens Android's screen for it)
  async dismissTrust() {
    this.#set({ trustAsk: false });
  }
  async trustCa() {
    this.#set({ trustAsk: false, caOk: true });
    return true;
  }
  async dismissLow() {
    this.#set({ low: null });
  }
  async newsShown() {
    this.#set({ news: null });
  }
  async badgesSeen() {}
  #taps = {};
  async badgeClicked(card) {
    this.#taps[card] = (this.#taps[card] ?? 0) + 1;
    if (this.#taps[card] >= 5) this.#set({ badges: Object.fromEntries(Object.entries(this.state().badges).filter(([c]) => c !== card)) });
  }
  async logs() {
    return logLines.slice();
  }
  async avatars() {
    return {};
  }
  async appIcons() {
    return ICONS;
  }
  // the Data sheet, as controller.js traffic: this month's data by site, the biggest first, climbing as it's asked
  #sites = [
    ["video.example.net", 812e6], ["cdn.example.net", 418e6], ["social.example.com", 220e6], ["chat.example.org", 96e6],
    ["code.example.dev", 41e6], ["bank.example.ir", 18e6], ["ads.example.com", 9.4e6], ["news.example.org", 3.2e6],
    ["maps.example.com", 860e3],
  ];
  #hidden = new Set(["ads.example.com"]);
  #counting = "on"; // Usage monitor: "on", "paused" (till restart) or "off" (always, which forgets the list)
  async traffic(showHidden = false) {
    if (this.#counting !== "on") return { counting: this.#counting, since: "", direct: "", canSend: false, hidden: 0, sites: [] };
    for (const x of this.#sites.slice(0, 3)) x[1] += 1.5e6 * Math.random();
    const size = (n) => {
      const [v, unit] = n >= 1e9 ? [n / 1e9, "GB"] : n >= 1e6 ? [n / 1e6, "MB"] : [n / 1e3, "KB"];
      return `${v >= 10 || unit === "KB" ? Math.round(v) : v.toFixed(1)} ${unit}`;
    };
    const sp = this.#s.split;
    const rules = new Map(sp.rules.map((r) => [r.match, r.via]));
    const all = [...this.#sites].sort((a, b) => b[1] - a[1]);
    const sites = showHidden === true ? all : all.filter(([site]) => !this.#hidden.has(site));
    return {
      counting: "on",
      since: "Nov 1",
      direct: size(1.27e9),
      canSend: sp.default === "vpn",
      hidden: all.filter(([site]) => this.#hidden.has(site)).length,
      sites: sites.map(([site, vpn]) => ({ site, vpn, size: size(vpn), rule: rules.get(site) ?? null, stuck: site === "code.example.dev", hidden: this.#hidden.has(site) })),
    };
  }
  async hideSite(site, hide) {
    if (hide === true) this.#hidden.add(site);
    else this.#hidden.delete(site);
  }
  async setCounting(how) {
    if (how !== "on" && how !== "paused" && how !== "off") return false;
    this.#counting = how;
    return true;
  }
  async openSettings() {}
  backInView() {}
  async openSplit() {}
  async refreshAccounts() {}
  async reloadList() {}
  async checkServers() {}
  async setSort(by) {
    this.#set({ settings: { sort: by === "free" || by === "name" ? by : undefined } });
  }
  async copy() {}
  async copyLogs() {
    return logLines.length > 0; // the core's: copied, or nothing to copy yet
  }

  /** Mozilla's page, in the app (its session comes back as signedIn, which the stand-in takes as it is). */
  async addAccount(how) {
    this.#log(`stand-in: addAccount ${how}`);
    if (how === "mozilla") this.#openSignIn?.();
  }

  /** What Mozilla's page handed over, as PageSignIn would once Mozilla's confirmed it: the account, added and in use. */
  async signedIn(account) {
    this.#log(`stand-in: signed in as ${account?.email}`);
    const others = this.#s.accounts.filter((a) => a.email !== account?.email).map((a) => ({ ...a, current: false }));
    const usage0 = usage("50 GB", "50 GB", 1);
    this.#set({
      auth: { stage: "ready" }, email: account?.email ?? ACCOUNT, usage: usage0,
      accounts: [{ id: "a9", current: true, firefox: false, send: true, email: account?.email ?? ACCOUNT, usage: usage0, error: null }, ...others],
    });
  }

  /** Waiting for a sign-in (or a relay) from another device on the network: its code and QR code, as tvpair.ts gives. */
  async tvWait(on, want = "signin") {
    this.#log(`stand-in: tvWait ${on} ${want}`);
    this.#set({ tvWait: on ? tvWaiting(want === "relay" ? "relay" : "signin") : null });
  }
}

// what the window asks for that isn't above: answered with nothing, as a core that did it would
for (const name of [
  "relaySetup", "shareOpen", "importCheck", "importSettings",
  "addAccount", "retrySignIn", "tvWait", "showWifiName",
  "connectAnyway",
])
  Controller.prototype[name] ??= async function () {
    this.emit("log", stamp(`stand-in: ${name}`));
    return null;
  };
