// Reduce Motion (Settings, in the desktop and phone apps): no 3D fox, blur or particles, only quick fades and spinners. Off by
// default; on by itself where the device looks too weak for them, or where the system asks for less motion (macOS's,
// Windows' and Linux's reduce motion, prefers-reduced-motion in the window; Android's Remove animations). The user's
// own choice in Settings wins either way, from then on.
//
// The screens look at the device once, as they first start (its kind, its GPU, its memory: tierOf), and tell the core
// (motionEnv); that's kept in settings.json's motion, and not looked at again. The system's ask is live: the screens
// tell it again each time it changes. Reduced by itself where it wasn't before (the first start, or the system asking
// later), a notice says so, once, till it's seen: Settings > Reduce Motion turns them back on.

/** What a device is: a phone, a TV (Android TV), or a computer (the desktop app, on any of its systems). */
export type DeviceType = "phone" | "tv" | "desktop";
/** How strong a device's graphics look: low ones reduce motion by themselves (a TV's too, unless high). */
export type GpuTier = "low" | "mid" | "high" | "unknown";

/** What the screens find as they first start. Each but `type` may be unknown (null, or left out). */
export interface DeviceFacts {
  type: DeviceType;
  gpu?: string | null; // the GPU's name, as OpenGL or WebGL gives it (GL_RENDERER, WEBGL_debug_renderer_info)
  software?: boolean; // drawn without a GPU (or only so slowly that WebGL's failIfMajorPerformanceCaveat refuses it)
  memGb?: number | null; // its memory, in GB
  cores?: number | null; // its processor's cores
  lowRam?: boolean; // Android's own word for it (ActivityManager.isLowRamDevice)
}

/** The device, as first seen: kept, and not looked at again. */
export interface MotionDevice {
  type: DeviceType;
  tier: GpuTier;
  gpu?: string; // its GPU's name, for the log and Settings' fine print
}

/** settings.json's motion: no key at all while there's nothing in it. */
export interface Motion {
  device?: MotionDevice; // as the screens first found it
  reduce?: boolean; // the user's choice in Settings; none: as the device and the system have it
  auto?: true; // reduced by itself when last looked at (the device, or the system): to tell when it newly is
  notice?: MotionWhy; // the one-time notice, till it's been seen, and why it was reduced by itself
}

/** Why motion's reduced by itself: the device's graphics, or the system asking. */
export type MotionWhy = "device" | "system";

/** What the screens are told (the state's motion). */
export interface MotionView {
  reduced: boolean; // no animations, 3D or blur: draw so
  chosen: boolean | null; // the user's own choice, or null for none (as the device and the system have it)
  why: MotionWhy | null; // what reduces it by itself, chosen or not
  notice: MotionWhy | null; // the one-time notice to show, and why
  device: MotionDevice | null; // null: not looked at yet (the screens look, once)
}

// Graphics drawn without a GPU: Chromium's and Android's emulator's SwiftShader, Mesa's llvmpipe and softpipe, Windows'
// Basic Render Driver and GDI, macOS's software renderer, Vulkan's lavapipe
const SOFTWARE = /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render|gdi generic/i;

/** A GPU's tier by its name, or "unknown" for one not known. Pure. */
export function gpuTier(gpu: string | null | undefined): GpuTier {
  const g = gpu ?? "";
  if (!g.trim()) return "unknown";
  if (SOFTWARE.test(g)) return "low";
  // Qualcomm's Adreno: 3xx-4xx and most of 5xx (505, 506, 508, 509, 510, 512) are a phone's or a TV box's slow ones
  const adreno = /adreno[^\d]*(\d{3})/i.exec(g);
  if (adreno) {
    const n = Number(adreno[1]);
    return n < 530 ? "low" : n >= 640 && n < 700 ? "high" : n >= 710 ? "high" : "mid";
  }
  if (/adreno.*x\d/i.test(g)) return "high"; // a laptop's Snapdragon X
  // Arm's Mali: Utgard (400, 450, 470), Midgard (T6xx-T8xx) and the smallest Bifrost ones (G31, G51, G52) are slow
  if (/mali-?\s*[2-4]\d\d\b|mali-?\s*t\d|mali-?\s*g(31|51|52)\b/i.test(g)) return "low";
  if (/mali-?\s*g(57|68|71|72)\b/i.test(g)) return "mid";
  if (/mali|immortalis/i.test(g)) return "high"; // G76 on, G610 on
  // PowerVR: SGX and Rogue's GE8xxx are slow (TV boxes, cheap phones)
  if (/powervr\s*sgx|ge8\d{3}/i.test(g)) return "low";
  if (/powervr|img bxm/i.test(g)) return "mid";
  if (/videocore|vivante|\bgc\d{3,4}\b|gma\b|pineview/i.test(g)) return "low";
  if (/tegra/i.test(g)) return "high"; // NVIDIA's Shield TV
  // Intel: the HD Graphics before Skylake (2000-5000, Sandy Bridge, Ivy Bridge, Haswell, Bay Trail), slow for blur
  if (/sandy ?bridge|ivy ?bridge|haswell|bay ?trail|cherry ?trail|ironlake|\((snb|ivb|hsw|byt|chv)\b|hd graphics\s*(2000|2500|3000|4000|4200|4400|4600|5000)\b|hd graphics\s*($|[,)(]|direct3d)/i.test(g)) return "low";
  if (/intel.*\barc\b/i.test(g)) return "high";
  if (/intel|uhd|iris/i.test(g)) return "mid";
  if (/apple m\d|apple gpu/i.test(g)) return "high";
  if (/geforce|quadro|rtx|nvidia/i.test(g)) return /geforce\s+(8|9)\d{3}\b|\bgt\s?[1-7][0-4]0\b|geforce\s+\d{3}m?\b/i.test(g) ? "mid" : "high";
  if (/radeon|amd/i.test(g)) return /radeon\s+hd\s*[2-7]\d{3}|radeon\s+r[2-5]\b|vega\s*[38]\b/i.test(g) ? "mid" : "high";
  return "unknown";
}

/** The device's tier: its GPU's, made low by too little memory or too few cores, or no GPU at all. Pure. */
export function tierOf(f: DeviceFacts): GpuTier {
  if (f.software || f.lowRam) return "low";
  if (typeof f.memGb === "number" && f.memGb > 0 && f.memGb < 3) return "low";
  if (typeof f.cores === "number" && f.cores > 0 && f.cores <= 2) return "low";
  return gpuTier(f.gpu);
}

/** Whether the device reduces motion by itself: weak graphics, or a TV not known to be strong (most are boxes with a phone's slowest parts). Pure. */
export function deviceReduces(d: MotionDevice | undefined | null): boolean {
  return !!d && (d.tier === "low" || (d.type === "tv" && d.tier !== "high"));
}

const TYPES: readonly DeviceType[] = ["phone", "tv", "desktop"];
const TIERS: readonly GpuTier[] = ["low", "mid", "high", "unknown"];

/** The device a file holds, or undefined. Pure. */
function parseDevice(v: unknown): MotionDevice | undefined {
  const o = (v && typeof v === "object" ? v : {}) as Partial<Record<keyof MotionDevice, unknown>>;
  if (!TYPES.includes(o.type as DeviceType) || !TIERS.includes(o.tier as GpuTier)) return undefined;
  return { type: o.type as DeviceType, tier: o.tier as GpuTier, ...(typeof o.gpu === "string" && o.gpu && { gpu: o.gpu.slice(0, 200) }) };
}

/** `m` without its empty keys, or undefined when none are left (the file stays clean). Pure. */
function clean(m: Motion): Motion | undefined {
  const out: Motion = {
    ...(m.device && { device: m.device }),
    ...(typeof m.reduce === "boolean" && { reduce: m.reduce }),
    ...(m.auto && { auto: true as const }),
    ...((m.notice === "device" || m.notice === "system") && { notice: m.notice }),
  };
  return Object.keys(out).length ? out : undefined;
}

/** The motion a file holds, each part checked; or undefined for none. Pure. */
export function parseMotion(v: unknown): Motion | undefined {
  const o = (v && typeof v === "object" ? v : {}) as Partial<Record<keyof Motion, unknown>>;
  return clean({
    device: parseDevice(o.device),
    reduce: typeof o.reduce === "boolean" ? o.reduce : undefined,
    auto: o.auto === true ? true : undefined,
    notice: o.notice === "device" || o.notice === "system" ? o.notice : undefined,
  });
}

/** Whether the system asked for less motion when the screens last said, by what's kept (before they say again). Pure. */
export const systemWas = (m: Motion | undefined): boolean => !!m?.auto && !deviceReduces(m.device);

/** What the screens are told, by what's kept and whether the system asks for less motion now. Pure. */
export function motionView(m: Motion | undefined, system: boolean): MotionView {
  const why: MotionWhy | null = deviceReduces(m?.device) ? "device" : system ? "system" : null;
  const chosen = typeof m?.reduce === "boolean" ? m.reduce : null;
  return { reduced: chosen ?? why !== null, chosen, why, notice: chosen === null ? (m?.notice ?? null) : null, device: m?.device ?? null };
}

/**
 * What's kept once the screens have looked: the device as first found (`facts`; once one's kept, others are ignored),
 * and whether the system asks for less motion (`system`). Newly reduced by itself, with no choice of the user's, the
 * notice waits to be seen; no longer reduced by itself, it goes unseen. Pure.
 */
export function withEnv(m: Motion | undefined, facts: DeviceFacts | null, system: boolean): Motion | undefined {
  const was = m ?? {};
  const device = was.device ?? (facts && TYPES.includes(facts.type) ? deviceOf(facts) : undefined);
  const why: MotionWhy | null = deviceReduces(device) ? "device" : system ? "system" : null;
  let notice = was.notice;
  if (!why) notice = undefined; // nothing's reduced by itself (any more): nothing to say
  else if (!was.auto && typeof was.reduce !== "boolean") notice = why; // newly, and not the user's own choice
  return clean({ ...was, device, auto: why ? true : undefined, notice });
}

/** The device facts say, its tier worked out. Pure. */
export function deviceOf(f: DeviceFacts): MotionDevice {
  const gpu = typeof f.gpu === "string" ? f.gpu.trim().slice(0, 200) : "";
  return { type: f.type, tier: tierOf(f), ...(gpu && { gpu }) };
}

/** The user's choice in Settings: on or off from now on, whatever the device or the system; the notice is done with. Pure. */
export function withChoice(m: Motion | undefined, reduce: boolean): Motion | undefined {
  return clean({ ...m, reduce, notice: undefined });
}

/** The notice seen: not shown again, till motion's newly reduced by itself. Pure. */
export function withNoticeSeen(m: Motion | undefined): Motion | undefined {
  return clean({ ...m, notice: undefined });
}
