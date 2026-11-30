#!/bin/bash
# The stand-in build on the emulator: each state's home screen, screenshotted (Screens workflow).
set -x
mkdir -p screens
apk=$(ls mobile/android/app/build/outputs/apk/debug/*universal*.apk 2>/dev/null | head -1)
[ -z "$apk" ] && apk=$(ls mobile/android/app/build/outputs/apk/debug/*.apk | head -1)
adb install -r -g "$apk"
pkg=com.ramanow.ramanfox
adb shell am start -n "$pkg/io.github.diercohen.foxhole.FoxholeActivity" || adb shell monkey -p "$pkg" -c android.intent.category.LAUNCHER 1
sleep 20
adb wait-for-device; adb get-state; adb shell pidof com.ramanow.ramanfox; sleep 10
shot() { sleep "${2:-4}"; adb exec-out screencap -p > "screens/$1.png"; }
sw() { for i in 1 2 3 4 5; do node mobile/standin/switch.mjs "$@" && return 0; sleep 3; done; return 1; }
shot 00-start 1
sw fastest fa; shot 01-home-disconnected-fa
sw fastest connecting fa; shot 02-home-connecting-fa
sw fastest global fa; shot 03-home-connected-fa 6
adb shell input swipe 540 1900 540 700 400; shot 04-home-locations-fa 3
adb shell input swipe 540 700 540 1900 400
sw fastest global en; shot 05-home-connected-en 4
sw fastest off en; shot 06-home-disconnected-en 4
timeout 60 adb logcat -d > screens/logcat.txt
timeout 20 adb emu kill
true
