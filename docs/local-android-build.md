# Building the Android dev APK on your PC

The "Android development build" GitHub workflow uses Actions minutes. This
builds the same APK on a Windows PC for free, with the same settings, and
signs it with the same test key so it installs over the GitHub builds.

## One-time setup

1. Install [Android Studio](https://developer.android.com/studio). Open it
   once and finish the setup wizard so it downloads the Android SDK. Its
   bundled Java is used, so no separate JDK is needed.
2. Install [Node.js](https://nodejs.org) (LTS) and [Git](https://git-scm.com).
3. Clone this repository to a short path, `C:\ks`. React Native's C++ builds
   nest the repository path inside itself, and the Android SDK's ninja fails
   past 260 characters ("ninja: error: mkdir(...): No such file or
   directory"), even with Windows long paths turned on. A copy at
   `C:\Users\<you>\kinesync-aa-integration` is too long.
4. Put the test signing key at `%USERPROFILE%\.kinesync\test.keystore`
   (create the `.kinesync` folder). It is the same key as the
   `ANDROID_TEST_KEYSTORE_BASE64` secret. Keep it out of the repository.
   Without it the APK still builds, but Android will only install it after
   uninstalling the current KineSync Dev.

## Building

Double-click `scripts\build-android-dev.cmd`, or make a desktop shortcut to it.
It pulls the latest code, installs packages when they changed, runs
`expo prebuild`, builds with Gradle, runs the Android Auto unit tests and signs
the APK. The result is `ExpoLyrics\KineSync-Android-dev.apk`.

The first build takes 10 to 20 minutes. Later builds reuse Gradle's cache.

Options, from a terminal in the repository:

- `scripts\build-android-dev.cmd -Install` installs it on a phone plugged in
  over USB (USB debugging on, in Developer options).
- `scripts\build-android-dev.cmd -NoPull` builds what is checked out now.
- `scripts\build-android-dev.cmd -SkipTests` skips the unit tests.
- `scripts\build-android-dev.cmd -Keystore D:\path\test.keystore` uses a key
  somewhere else.

Otherwise copy the APK to the phone and open it.

## When to rebuild

Only when native code changes (anything the workflow's `paths` list covers:
`package.json`, `app.json`, `plugins/`, a module's `android/` folder).
JavaScript changes reach the installed APK as Expo updates.
