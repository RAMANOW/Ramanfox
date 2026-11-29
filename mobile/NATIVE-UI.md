# Android's native UI: the plan

**Status (2026-11-21):** phases 0 to 9 done, on the `native-ui` branch: the app is native, and React Native, the
WebView window and the iOS app are gone (what phase 9 found is under the switch-over). The release is cut from main
once the branch is merged. The open decisions are at the end.

Until phase 9 the Android app (phones and Android TV) showed the desktop app's window (`gui/renderer`) in a WebView, inside
React Native (`mobile/App.tsx`). This plan replaced both with native Kotlin screens (Jetpack Compose) that look and
behave as the window does on Android now, keeps the core as it is, and removes the iOS app.

## Where it ends up

- **Native screens:** every screen, on phones and TVs, is drawn by Compose.
- **The core doesn't change:** Node runs `mobile/node/main.mjs` over the desktop Controller (`gui/controller.js`), on
  the same lines of JSON.
- **Gone:** React Native, the WebView window and the iOS app.
- **One WebView stays:** Mozilla's sign-in page, which is Mozilla's own website.
- **Already native, left untouched:**
  - the VPN service (`FoxholeService`), the Quick Settings tile and the widget
  - the calculator disguise, the notification and the APK updater
  - `Phone.kt`'s 15 commands

## The core's lines (unchanged)

`Core.kt` holds the socket pair to Node. `Phone.kt` answers the lines with `"t":"ask"`. Everything else goes to the UI:
through `FoxholeModule.kt` today, straight to the Kotlin client after this.

- **To the UI:**
  - `state`: the whole state, at most every 50 ms, and each second while the app is on screen.
  - `log`: batches of log lines.
  - `reply`: an action's answer or error, by its id.
  - `signIn`: open Mozilla's page. With `open: false`, close it.
  - `signInPage`: what Foxhole's part in Mozilla's page (`gui/signinpage.js`, in the app's files) shows over it. With
    `state: "done"`, the user's part is over and Foxhole is signing in ("Signed in"), till the page is closed. With
    `state: "none"` and `n`, Mozilla's page again: the answer to `signInWait`'s `n`, not confirmed.
- **From the UI:**
  - `act`: `id`, `name` and `args`, where `name` is one of the 59 in `ACTIONS`.
  - `ui`: whether the app is on screen, sent from `FoxholeActivity`'s `onResume` and `onPause`.
  - From the sign-in page: `signedIn`, `signInDone` and `signInClosed`; and `signInWait` with `n`, when the page has
    heard from Mozilla that the user's part is over and covers itself ("One moment…"): the core asks Mozilla at once.
- **The app's own, never sent to the core:**
  - `open`: the links in `App.tsx`'s `LINKS`, pages of the repo, and Telegram's `tg://socks` link to this phone's proxy.
  - Back with nothing open, which sends the app to the background.

`mobile/www/phone.js` is today's client of these lines, in JavaScript. The Kotlin client does the same.

## Design

1. **A Kotlin client for `Core.kt`.**
   - It keeps the latest state and the log, and has `act(name, args)`, which waits for its `reply`.
   - The state is read with `org.json`, as `Core.kt` and `Phone.kt` do, into immutable classes. Compose then redraws
     only what changed, which is what `section()` does in `app.js`.
2. **One set of translations.**
   - `gui/renderer/fa.js` and `ru.js` stay the only ones, keyed by the English. `prepare.mjs` writes them into the
     app's assets as JSON.
   - A Kotlin port of `foxholeWords` (`t`) and of `app.js`'s `tr()` and `localize()` reads them. It covers:
     - the window's words
     - the core's English messages, with their `{}` patterns
     - country names, falling back to Java's `Locale` names
     - dates, in Persian by Iran's calendar, using `android.icu` (which nodejs-mobile lacks)
   - Words with markup in them (bold, or a link or a pill button inside a sentence) keep their keys. A small parser
     turns them into styled, tappable text.
   - `gui/i18n.test.mjs` also reads the Kotlin's `t("…")` keys.
3. **Its own look, no Material.**
   - Compose's foundation, with a few components of our own: pill button, switch, segmented control, card, sheet,
     dialog, and an inline pill.
   - Colors and sizes come from `style.css`'s Android look, which already has no blur.
   - The orb's 3D fox is `fox3d.js` ported to OpenGL ES 2 (`ui/Fox.kt`, on a TextureView of its own): the same model,
     shaders and moods, so a change to one goes in the other too. It looks toward a finger as the window's does the pointer.
   - Reduce Motion (`src/motion.ts`, Settings) is the window's `<html data-motion="still">` (style.css, fox3d.js):
     `ui/Motion.kt` gives the screens' recomposer a duration scale of 0, so Compose's animations end at once; the
     clock the endless ones are drawn from stands at 0; no fox (the power sign), embers, grain, ripples or shocks.
     Something new that moves goes on the clock or a Compose animation, and leaves itself out while still, as they do.
     But it isn't stiff, as the window's still rules aren't: what comes and goes (a sheet, a dialog, the toast, a
     popover, the status) fades in place, and a switch's knob and a choice's thumb go over, by `keptTo` /
     `keptFloatAsState` (0.2 s, eased out, at Android's own speed) with `moved()` holding the movement at its end; the
     phase's colors glide in 0.5 s. What says it's working keeps turning on `rememberSpinClock()`, a clock of its own
     only while it's drawn (the comet round the orb while connecting, the spinners): idle, still draws no frame.
   - The background and the orb's dial, ripples and embers are drawn on a Canvas, with the animations the window shows
     on Android.
   - Fonts: TTF builds of Golos Text and Vazirmatn, since Android can't read the window's `.woff2`.
   - A script in `mobile/scripts/` converts `index.html`'s 43 icons and `gui/renderer/flags/`' 34 flags to vector
     drawables. Re-run it when they change.
4. **The platform's own parts.**
   - Edge-to-edge, with room for the system bars and the keyboard.
   - Back closes the top sheet or dialog, as `foxholeBack` does in `phone.js`. With nothing open, the app goes to the
     background.
   - The `foxhole://tv?l=…` link that a TV's QR code opens.
   - Notification permission, asked on the first connect.
   - On a TV, Compose's own D-pad focus, starting on the power button. It replaces the remote's code at the end of
     `app.js`.
5. **QR codes.**
   - Drawn from the path the core sends (`qr.size`, `qr.path`).
   - Scanned in *Sign in a TV or phone* with CameraX and ZXing. Unlike the window's `BarcodeDetector`, they don't need
     Google Play.
6. **Mozilla's sign-in, sturdier.**
   - A WebView in a full-screen dialog, with `App.tsx`'s Firefox user agent, sign-in URL, `FXA_CHANNEL` and allowed
     hosts.
   - Today `App.tsx` injects the channel's script as a page starts loading (which can still be the page before), and
     again once it has loaded. With androidx.webkit it runs at document start, before the page's own scripts.
   - Messages are taken only from `https://accounts.firefox.com`.
   - Cookies and storage are wiped before each sign-in. That's safe, since it's the app's only WebView.
   - On a WebView too old for Mozilla's page, the screen says to update it, and offers *Sign in from another device*.

## Screens to build, and where they are in the window

| Screen | In the window (`index.html` ids, `app.js` functions) |
|---|---|
| Home | `.bg`, `.titlebar` (`renderHeader`), `.hero` (`renderHero`; the dial's ticks and the embers are built near the end of `app.js`), `#mode`, `.cards` (`renderCards`), `#toast` (`renderToast`) |
| Sign-in | `#onboard` (`renderOnboard`: its `phone` and `tv` stages, then the shared ones), `#tvwait-modal` (`tvPanel`, `tvModal`), Mozilla's page (`SignIn` in `App.tsx`) |
| Locations | `#sheet-locations` (`renderList`), `#relay-modal`, `#blocked-modal` (`sayBlocked`) |
| Split tunneling | `#sheet-split` (`renderSplit`), `#apps-modal` (`openPicker`) |
| Shield | `#sheet-shield` (`renderShield`) |
| Settings | `#sheet-settings` (`renderSettings`, `renderNet`, `renderDisguise`, `renderTrust`, `renderAccounts`), `#wifi-modal` (`askWifi`), `#trust-modal`, `#relaywait-modal` (`relayPanel`, `relayWait`), `#tvsend-modal` (`tvSendOpen`), `#add-modal`, `#logout-modal` |
| Data, Logs | `#sheet-data`, `#sheet-logs` |
| News | `#news-group` (`renderPosts`: Settings' card, and the post that comes up by itself), `#sheet-news` (`loadPosts`, `drawPosts`), `#post-modal` (`showPost`, `postBlock`, `fillPics`, `closePost`) |
| Other dialogs | `#notes-modal` (`showNotes`, `noteBlock`), `#update-modal` (`startUpdate`), `#offline-modal` (`renderOffline`), `#unentitled-modal` (`renderEntitled`), `#low-modal`, `#notice-modal` (`renderNotice`), `#relaytest-modal` (`renderRelayTest`), `renderNews`, `renderSwitched` |

Where phones and TVs differ:
- In `app.js`, the `PHONE` and `TV` branches. They hold the update dialog's `PHONE_UPDATE`, the blocked dialog's steps,
  and "this computer" said as "this phone".
- In `index.html`, the `.android-only`, `.not-tv` and `.tv-only` parts.

Not built, since Android doesn't show them:
- **Computers only:** the relay setup wizard, the administrator password, install by hand, start at login, restoring
  networking, and Smart DNS.
- **Hidden everywhere** (`SHARE_FOXHOLE = false`): Share Foxhole and Import settings, with the `foxhole://settings` link.
  They get built when they're turned on.

## Phases

The work happens on a branch, `native-ui`. Until the last phase, the Compose UI was a second activity in the same app,
beside the window, started with `adb shell am start -n io.github.diercohen.foxhole/.ui.NativeActivity`. Releases
from main don't change.

A stand-in core puts both in the same state, so each screen can be checked against today's window side by side on the
same emulator.
- It's a `controller.js` that sends fixed states, switched over a local port, and never shipped: `standin/`, in a
  debug build made with `./gradlew assembleDebug -Pstandin`. `node standin/switch.mjs connected low fa` switches it
  (each word a state, laid over the ones before), and its `controller.js` lists them.
- The states include signed out, connecting, connected, whole system, relay, no internet, low data and update ready.
- On the TV emulator and Waydroid, which have no root, it's built into a test APK.

| # | What | Checked on |
|---|---|---|
| 0 | Compose in Gradle; the Kotlin client; the translations, with one test of `tr`; colors, fonts, icons, flags; the stand-in core; the VPN consent and Location answers (in `FoxholeActivity` today) for the new activity too | phone |
| 1 | Home: header (update pill, data ring, account), background, orb with its dial and embers, status, mode switch, the five cards, toast (a tap opens the Logs at its line) | all three |
| 2 | Sign-in screens and Mozilla's sign-in page; the TV's QR code and code | phone; Android 9 (WebView 69); TV |
| 3 | Locations (search, list, relay row); the Relay and Blocked dialogs | phone, TV |
| 4 | Split tunneling, the app picker, the site check | phone, TV |
| 5 | Shield: YouTube ads, block lists, custom rules | phone, TV |
| 6 | Settings: language (live, right to left for Persian), the network rule and the Wi-Fi's name, sharing, port, login, disguise, relay (get, check, send, remove), certificate, accounts and the sign-out dialog, *Sign in a TV or phone* with the QR scanner, About | all three |
| 7 | Data and Logs | phone, Android 9 |
| 8 | The other dialogs (update and its notes, offline, Firefox VPN not turned on, low data, notices, relay test); the remote on every screen | all three; the update end to end |
| 9 | The switch-over release (below) | all three, then a real Android 9 phone |

The test devices, on the Linux computer (Intel):
- phone: `foxhole-phone` (Android 15, WebView 124)
- Android 9: `foxhole-p` (the Google APIs image, whose WebView is Chrome 69; an Android 9 phone never updated has 66).
  The window doesn't run on it ("Update Chrome": it needs 111)
- TV: `foxhole-tv` (Android TV 16, WebView 143)
- all three: each of them
- Waydroid (Android 13, WebView 111), for quick looks while a screen is built. Its adb is at `192.168.240.112:5555`
  while its window is open. It isn't one of the three, since its speed says nothing about phones.

The emulators run with `-gpu host`: with software rendering, they crash as soon as the screen draws.

Android TV 12 (WebView 91) isn't among them. Google's image of it for Intel computers is x86 only, without ARM
translation, and Foxhole has no x86 build of Node. It runs on an arm64 computer, such as a Mac with Apple Silicon. On
the Linux computer, Mozilla's page on an old WebView is checked on Android 9 (its image's WebView is 69, as is
Chrome's on it; a phone never updated has 66).

How testing changes:
- `uiautomator dump` sees the native screens, where it saw nothing inside the WebView. Checks go by text, content
  description, or test tags shown as resource ids.
- Screenshots come from `adb exec-out screencap`.
- Speed is judged on release builds only, since debug Compose is much slower.

## The switch-over release

- **The launcher activity:** `FoxholeActivity` itself becomes the Compose activity, so the `MainActivity` alias (home
  screen icons, disguise mode) stays as it is.
- **React Native goes:**
  - `App.tsx`, `index.js`, `specs/`, `babel.config.js`, `metro.config.js` and `tsconfig.json`.
  - Its packages in `mobile/package.json`, and its Gradle plugin (`build.gradle`, `settings.gradle`).
  - `FoxholeModule.kt`, the React host in `MainApplication.kt`, and `www/phone.js`.
  - The "Update your WebView" screen.
  - `prepare.mjs`'s copy of the window. It copies the words and `img/firefox-vpn.png` instead.
- **iOS goes:**
  - `mobile/ios/`, `native/nodejs-mobile-ios*`, `prepare.mjs`'s iOS branch and the `build-ios` script.
  - The iOS parts of `main.mjs` and of `main.test.mjs`: `fetch` over `node:http` for a Node without WebAssembly, and
    the certificate served to Safari.
  - The iOS checks in `gui/controller.js` (`NO_RELAY`, `APPS`), `src/accounts.ts` and `src/proxy.ts`.
  - The README's lines about the iOS app. The ones about iPhones using Smart DNS or the proxy stay.
  - A version bump no longer touches `mobile/ios/…/project.pbxproj`.
- **R8 on for release builds:** APK size, cold start and memory are measured on Android 9, before and after.
- **CI and the README:** `.github/workflows/release.yml`'s Android job no longer installs React Native. The README's
  Building section says what the app is made of now.
- **Afterwards, in a commit of its own,** the desktop window drops what only phones and TVs used:
  - `PHONE`, `TV`, `IOS` and `STILL` in `app.js`
  - the `.phone`, `.android` and `.tv` rules in `style.css`
  - the remote's code, and `fox3d.js`'s phone check

  `i18n.test.mjs` then shows the words no one uses anymore.

What phase 9 found:
- **Gradle without React Native:** its plugin had set AGP's and Kotlin's versions (now AGP 9.2.1, with its built-in
  Kotlin 2.2.10), the ABIs CMake builds (now `abis` in `gradle.properties`, `-Pabis=x86_64` for an emulator), and
  `-DANDROID_STL=c++_shared`, which `libnode.so` needs (`libc++_shared.so` in the APK beside it). The stand-in's
  build is `./gradlew assembleDebug -Pstandin`, as before.
- **R8:** the defaults keep `Core.startNode` (JNI) and the sign-in page's `@JavascriptInterface`; `proguard-rules.pro`
  keeps the tunnel's `hev.htproxy.TProxyService`, whose library finds it by name. Resources are shrunk too (all are
  referenced from code, as `R.drawable.flag_*`).
- **The notification's question** (Android 13 and later) comes on the first connect, once while the app runs, as
  `App.tsx` asked it (`AskNotify` in `ui/App.kt`).
- **A real core differs from the stand-in:** it starts the sign-in screen's error as `""`, where the stand-in has
  null, and the native screen drew an empty red box for it (seen on the Nokia). The core's errors are read as null
  when empty now (`err()` in `ui/Model.kt`), as the window's tests of them are.
- **`foxhole://settings`** left the manifest with Share Foxhole's import (hidden, `SHARE_FOXHOLE`); it comes back
  when they're built.
- **Measured on a real Android 9 phone** (Nokia 6, TA-1021: Snapdragon 430, its WebView Chrome 138), signed out, cold
  starts after the first, recorded with `screenrecord` and timed to the sign-in screen's Sign in button:

  | | APK (universal) | first frame | Sign in shown | memory (PSS) |
  |---|---|---|---|---|
  | 1.3.3: React Native and the window | 81.5 MB | ~610 ms | 4.4 s | 330 MB, and 90 to 245 MB in Chrome's renderer |
  | native, R8 off | (arm64 46 MB) | ~1,140 ms | 6.0 s | 192 MB |
  | native, R8 on, just installed | 54.0 MB (arm64 21 MB) | ~855 ms | 5.3 s | 168 MB |
  | native, R8 on, compiled (`speed-profile`) | | ~540 ms | 3.9 s | |

  The native backdrop shows at 0.8 s (the window's first content at 2.2 s), but both wait about 4 s for Node's
  first state: its main thread takes 2.8 s of CPU to start on this phone. Just installed, Android 9 runs the app's
  code uncompiled; it compiles it with Compose's baseline profile in the background (idle and charging), within a
  day, and from then on the native app is the quicker one. The window's own timing didn't change once compiled
  (4.5 s).
- **Checked on the Nokia:** signing in on Mozilla's page, Android's VPN question and whole-system mode (`tun0` up),
  the notification's tap, disguise mode and its calculator's code, Back. On the emulators: the three of them start
  with the real core; Mozilla's page on Android 15, the "Update Chrome" screen on Android 9 (WebView 69), the TV's
  remote, `foxhole://tv?l=…`, the tile, and the notification's question (on the stand-in, connected).

## Risks

- **Two windows:** from the switch on, every change to what Android shows has to be made in Kotlin too.
- **Mozilla's page on old WebViews** (66 on stock Android 9; 91 on Android TV 12, which the Linux computer can't
  emulate). Found in phase 2: on WebView 69 the page is blank (its scripts use `?.` and `globalThis`, Chrome 80). Below
  80 the page isn't opened: the screen says which app to update, with *Open in Google Play* and *Sign in from another
  device*. From 80 to 123 (124 is the oldest seen to work), the same screen comes up once the page's own scripts fail
  to run (a SyntaxError, a ReferenceError, or a missing function, from accounts.firefox.com). TV 12's 91 is untried.
- **Text fields on a TV:** the window keeps them read-only until OK, so the keyboard doesn't trap the remote. Tried on
  the Locations search (phase 3): read-only isn't enough natively. A focused Compose field holds the keyboard's
  connection, and the TV's keyboard takes the remote's arrows through it even while hidden. So until OK the search is a
  plain control drawn like the field; OK puts the real field in its place with the keyboard up, and once the keyboard
  goes, it's the plain control again, focused. It's `TextBox` (`ui/Fields.kt`), which Split tunneling (phase 4) uses
  too, as will Settings and Shield.
- **The layer's trap is for a TV only:** the top sheet or dialog keeps the remote's focus from leaving it. On a phone
  that trap also stopped `clearFocus()`, so a field stayed focused after its keyboard went (phase 4).
- **Where a TV's remote starts in a sheet:** the window's first press lands on its primary button, so Split
  tunneling's starts on Add, not on its field (which would scroll the sheet). Once a rule is removed, the remote goes
  on to the next one's Remove. Shield's starts on its first list's switch (its Block is folded away until Manage
  custom rules is opened, which a TV's remote can do natively; the window's can't reach its <summary>).
- **The keyboard on a phone:** the sheet stops above it, as the window's page does, so the field typed in stays in
  view (Shield's is near the bottom).
- **Typed sites read left to right**, at the field's left in Persian too, as the window's inputs (`[dir="rtl"]
  input:not([dir])`); the placeholder stays at the right.
- **Manage custom rules is laid out as Chrome 131 and later do** (10 dp under its label, the rules right under the
  form): older WebViews, as the phone's 124, ignore `display: flex` on a `<details>` and leave out the gap.
- **The certificate's question** (relay mode's, YouTube's) is a dialog opened while the core asks it (`trustAsk`);
  Back is its Not now.
- **Settings' hidden group:** *On this network* is hidden in the window (since 58fe932). Natively it's built, behind
  `SHOW_NET` in `ui/Settings.kt`, off as the window's is.
- **Language** is in Settings, and on the sign-in screen as the window's link (`langLink` in `ui/Onboard.kt`): each
  language's name in its own font, Persian's in Vazirmatn and Russian's in Golos (`Seg`'s `families`, a `lang`
  attribute in `markup()`).
- **Sign in a TV or phone** (phase 6): the account is picked by tapping the field, which goes through the accounts in
  turn, where the window has a `<select>`. The QR scanner is CameraX's analysis read by ZXing (`readQr`, tested in
  `ScanTest`), never offered on a TV, as the window's isn't (its WebView reads no QR codes). A TV's QR code read with
  the phone's camera app opens Foxhole with `foxhole://tv?l=…`, and it's sent at once: `NativeActivity` reads the link, though the manifest's filter
  stays on today's activity until phase 9 (checked with `am start -n …/.ui.NativeActivity -d 'foxhole://tv?l=…'`). The Android 9 emulator
  crashes once its emulated camera starts ("Unknown format: 0x18"), the emulator's fault; the scanner reads frames on
  the Android 15 one.
- **The relay's fields save when left:** Compose reports a field unfocused once as it's first laid out, which would
  save the still empty draft and turn the relay off; only a field that had focus saves on leaving it.
- **Data** (phase 7) asks the core for `traffic` every 2 s while it's open, as the window does, and again at once after
  Send direct, hiding a site, or the show-hidden switch (off each time it opens). Its rows take the window's narrow
  columns on a phone (its `max-width: 520px`) and the wide ones on a TV. The stand-in answers `traffic` and `hideSite`
  with made-up sites whose counts climb.
- **Speed on old phones:** judged on release builds only. Endless animations stop while the app isn't on screen.
- **Google's Maven** (Compose, CameraX) isn't reachable from every network, so the first Gradle sync may need the VPN.
- **The release key** is only in CI's secrets, and a local build is signed with the debug key, so a release's update
  won't install over a local build. On the real Android 9 phone (phase 9), a local build installs only once the
  released app is removed.
- **The update end to end** (phase 8) is tested with two debug builds instead, both signed with the checked-in debug
  key: a newer one (the root package.json's version raised for its build) served by a test server laid out like
  GitHub's releases (`/releases/latest` redirecting to the tag, `releases.atom`, `/releases/download/v…/…apk`), over
  HTTPS. A debuggable build's core looks there when `files/releases` holds its address
  (`adb shell run-as io.github.diercohen.foxhole sh -c 'echo https://10.0.2.2:8123/releases > files/releases'`), and
  checks no certificate then (Core.kt). Done on the phone: 1.3.3 found 1.3.4 and its notes, downloaded and checked it,
  and Android's installer replaced it. Signed out there's no Update button (nor in the window), so the core's `update`
  and `restartToUpdate` were called through the window, the calls the native Update now and Install make; the native
  dialogs themselves were checked on the stand-in. On Android the downloaded APK is ready or deleted, never left to
  install by hand, so the window's "Install the update yourself" has no native counterpart.
- **The dialogs** (phase 8) come from the core's state as the window's do (Alerts.kt AlertsFromState): a notice or news,
  offline, Firefox VPN not turned on, low data (once per account and amount), a relay test. Each keeps its last content
  while it closes. On a TV, a control the remote is on stays focused when it's disabled (Try again while checking),
  and release notes that scroll take the remote's focus, Up and Down scrolling them before moving on. The Firefox VPN
  dialog is taller than a TV's screen: it scrolls to its buttons, as the remote starts there, where the window's cuts
  them off.
- **Foxhole's news** (News.kt; the core's `posts`, `postImages`, `postSeen`) are the window's: Settings' card, the
  sheet that lists them, and a post's dialog, which comes up by itself once (after Reduce Motion's notice, if that's
  due) and reads in its own language's direction. Its pictures come from the core as the window's do. A video isn't
  played in the app: its poster and play button open the video's own page (`Links.web`: YouTube's or Aparat's app, or
  the browser). The app is outside its own VPN, so a player inside it couldn't reach YouTube where that's blocked,
  while the video's app or the browser goes through the VPN in whole-system mode. The dialog's words scroll between
  its title and its buttons (`PostBox`, in the room `Frame` gives: `LocalRoom`); in a window too short to leave them
  60 dp, the box scrolls as any dialog's. On a TV the remote starts on the post's words; Down goes to each link,
  linked picture and video in them as it comes into view, scrolling in between, then to the buttons, and Up the same
  way back (`remoteScrolls` with the words' `Stops`: Compose's own search never goes from a focused box to what's in
  it). Most TVs have no browser, only Android TV's stand-in for one, which opens nothing: `Links.web` tells, the post
  stays open, and it shows the address and its QR code (the core's `postQr`) for a phone's camera.

## Open decisions (defaults until decided)

1. **The in-app QR scanner:** **kept** (CameraX + ZXing), or dropped, since a phone's camera app already opens Foxhole
   from a TV's QR code.
2. **Window changes that Android shows, made during the rewrite:** **made in both**, or paused until the switch.
3. **Where the work happens:** **a branch**, or main with the Compose activity in debug builds only.

The size: about 6,000 to 9,000 lines of Kotlin, over ten phases. Nothing reaches users before phase 9.
