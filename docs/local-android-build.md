# Building the Android dev APK on your PC

The "Android development build" GitHub workflow uses Actions minutes. This
builds the same APK on a Windows PC for free, with the same settings, and
signs it with the same test key so it installs over the GitHub builds.

## One-time setup

1. Install [Android Studio](https://developer.android.com/studio). Open it
   once and finish the setup wizard so it downloads the Android SDK. Its
   bundled Java is used, so no separate JDK is needed.
2. Install [Node.js](https://nodejs.org) (LTS) and [Git](https://git-scm.com).
3. Turn on Windows long paths, once. React Native's C++ build makes paths
   past 260 characters wherever the repository is. In PowerShell as
   administrator run
   `New-ItemProperty HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem -Name LongPathsEnabled -Value 1 -PropertyType DWORD -Force`
   and restart the PC. The script also puts ninja 1.12 in place of the
   Android SDK's ninja 1.10, which cannot use long paths ("Filename longer
   than 260 characters"). The old one is kept as `ninja.exe.old`.
   Cloning to a short path such as `C:\ks` still helps.
4. Install [Rust](https://rustup.rs) with its default choices. It asks for
   the Visual Studio C++ build tools: let it install them. The lyrics are
   drawn by KineSync's Rust renderer, which the script builds for the phone
   first. It fetches the Rust version and `cargo-ndk` the builds pin, and the
   Android NDK React Native uses, the first time (a few minutes, once). If the
   NDK cannot be installed by itself, install "NDK (Side by side)" in Android
   Studio's SDK Manager (SDK Tools, with "Show Package Details" ticked).
5. Put the test signing key at `%USERPROFILE%\.kinesync\test.keystore`
   (create the `.kinesync` folder). It is the same key as the
   `ANDROID_TEST_KEYSTORE_BASE64` secret. Keep it out of the repository.
   Without it the APK still builds, but Android will only install it after
   uninstalling the current KineSync Dev.

## Building

Double-click `scripts\build-android-dev.cmd`, or make a desktop shortcut to it.
It pulls the latest code, installs packages when they changed, builds the
Rust lyrics renderer, runs `expo prebuild`, builds with Gradle, runs the Android Auto unit tests and signs
the APK. The result is `ExpoLyrics\KineSync-Android-dev.apk`.

The first build takes 10 to 20 minutes. Later builds reuse Gradle's cache.

Options, from a terminal in the repository:

- `scripts\build-android-dev.cmd -Install` installs it on a phone plugged in
  over USB (USB debugging on, in Developer options). For a real car, install with
  UnknownAuto instead (below).
- `scripts\build-android-dev.cmd -NoPull` builds what is checked out now.
- `scripts\build-android-dev.cmd -SkipTests` skips the unit tests.
- `scripts\build-android-dev.cmd -Complete` bundles this checkout's
  JavaScript inside the APK (a release build of KineSync Dev), so everything
  comes from the PC: no Expo update, no dev server, no GitHub minutes. It
  installs over KineSync Dev and needs the test key. That APK runs only its own
  JavaScript, so a JavaScript change needs a new build. A normal build
  afterwards goes back to Expo updates.
- `scripts\build-android-dev.cmd -Regular` builds the regular KineSync app
  instead of KineSync Dev, as the "Android test APK" workflow does: a release
  build with the JavaScript inside, signed with the test key, as
  `ExpoLyrics\KineSync-Android.apk`. It installs over a regular KineSync signed
  with the test key (check with `adb shell dumpsys package dev.kineticron.KineSync`
  that its signature matches KineSync Dev's). Android refuses it over a copy
  signed with another key. Every build also leaves a copy of the APK in your
  Downloads folder, ready to move to the phone for UnknownAuto.

Shortcuts in the repository folder (this fork), for the regular APK:

- `build-and-send-to-phone.cmd`: the full build, then the APK goes to the
  phone's Download folder over USB, ready for UnknownAuto.
- `build.cmd`: the full build only, with the copy in this PC's Downloads.
- `send-to-phone.cmd`: sends the last APK built to the phone's Download
  folder, for when the phone is plugged in after the build.
- `scripts\build-android-dev.cmd -Keystore D:\path\test.keystore` uses a key
  somewhere else.

Otherwise copy the APK to the phone and open it.

## When to rebuild

Only when native code changes (anything the workflow's `paths` list covers:
`package.json`, `app.json`, `plugins/`, a module's `android/` folder).
JavaScript changes reach the installed APK as Expo updates.

## Expo updates from the PC

`scripts\publish-update.cmd` publishes this checkout's JavaScript as an Expo
update, as the "Expo update (development)" workflow does, without Actions
minutes. KineSync Dev then lists it under Extensions. It loads into an APK
with the same native code, so build the APK (without `-Complete`) from the same
checkout: both print their runtime version at the end, and they must match.
A new APK is needed only when native code changes.

Once:

1. Sign in to Expo on the PC: `npx -y eas-cli@24.8.0 login`.
2. If the fork's GitHub repository has the variables `EXPO_PROJECT_ID`,
   `EXPO_OWNER` and `EXPO_SLUG` (Settings, Secrets and variables, Actions,
   Variables), put them in `%USERPROFILE%\.kinesync\expo.env`, one per line
   as `NAME=value`. Both scripts read it, so the APK and the updates use the
   same Expo project. Without them, both use the project in `app.json`.

## Installing for a real car

A real car's Android Auto leaves a car app out of its launcher (and filters
its notifications) unless the install looks like it came from the Play Store,
even with Unknown sources on. The Desktop Head Unit does not check, so an app
can show there and not in the car. What counts is the app that started the
install: an install from the shell (`adb install` or `pm install`, even with
`-i com.android.vending`) is refused, while one started by Android's own
package installer with the Play Store as installer is accepted.

[UnknownAuto](https://github.com/GitMag/UnknownAuto/) does that from the
phone, using [Shizuku](https://shizuku.rikka.app/) for the shell access it
needs. Install Shizuku, start it (wireless debugging, or the adb command it
shows), install UnknownAuto, give it Shizuku access, then pick the KineSync
APK in UnknownAuto. Check the result with
`adb shell dumpsys package dev.kineticron.KineSync`: it shows
`installerPackageName=com.android.vending` and
`initiatingPackageName=com.google.android.packageinstaller`.

Install every update for the car the same way: opening the APK on the phone
records the file manager as installer, and the car hides the app again.

## Trying it in Android Auto on the PC

`scripts\android-auto-dhu.cmd` opens Google's Desktop Head Unit with the phone
plugged in over USB, so the car screen can be tried without the car.

Once: install "Android Auto Desktop Head Unit Emulator" (Android Studio, Tools,
SDK Manager, SDK Tools), and in Android Auto's settings tap the version 10
times to open its developer settings and turn on "Unknown sources".

Each time: plug the phone in, then in Android Auto's settings menu (three
dots) choose "Start head unit server", and run the script. It restarts adb,
forwards port 5277 to the phone and opens the head unit. Options pass through
to the head unit, for example `scripts\android-auto-dhu.cmd -c config\default_720p.ini`
for another screen setup from its `config` folder.
