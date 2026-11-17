# Android development build

A release APK holds the app's native code and its JavaScript, so every change
needs a new 30-minute build. The development build holds only the native code
and loads the JavaScript separately, so most changes reach the phone in a
minute without a new APK.

It installs as **KineSync Dev**, a separate app beside KineSync, with its own
settings and vault.

## When a new APK is still needed

Only when native code changes: a new or updated native module
(`ExpoLyrics/modules/*/android`), a config plugin, `app.json`, or a package
update. Expo also counts anything in `ExpoLyrics/package.json` as native,
even the test commands under "scripts", so an edit there needs a new APK
too. New checks are run from an existing check file instead. A push that changes one of these builds a new development APK on its
own. Screens, settings and lyrics behaviour are JavaScript, and need only an
update.

## One-time setup

1. Create a free account at [expo.dev](https://expo.dev) and a project for the
   app.
   - On your own fork, add three repository **variables** (Settings > Secrets
     and variables > Actions > Variables), all from the project's page:
     `EXPO_PROJECT_ID`, `EXPO_OWNER` (the account or team that owns the
     project, such as `yourname-team`) and `EXPO_SLUG` (the project's slug,
     such as `kinesync`).
   - In the main repository, the project in `ExpoLyrics/app.json` is used.
2. Create an access token (expo.dev > Account settings > Access tokens) and
   add it as the repository **secret** `EXPO_TOKEN`.
3. Run **Actions > Android development build > Run workflow** and install
   `KineSync-Android-dev.apk` from the **dev-build** pre-release on the
   repository's Releases page. Each build replaces it. (Releases, unlike run
   artifacts, do not count toward the Actions storage allowance.) The test APK
   is published the same way, as the **test-apk** pre-release.
4. Optional, so each new APK installs over the last one instead of needing an
   uninstall: add a test signing key as the repository **secret**
   `ANDROID_TEST_KEYSTORE_BASE64`. Make it once with
   `keytool -genkeypair -keystore test.keystore -storetype PKCS12 -storepass android -keypass android -alias kinesync-test -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=KineSync test build"`,
   then paste the output of `base64 -w0 test.keystore` as the secret's value.
   Both the development build and the test APK are then signed with it.
   Keep the key private (never commit it): anyone with it can make an APK that
   installs over yours. Android only updates an app signed with the same key,
   so the first APK signed with it still replaces the old one by uninstalling.

## Getting a change onto the phone

Each push that changes `ExpoLyrics` runs **Expo update (development)**, which
publishes the JavaScript to the `development` branch on Expo.

1. Open **KineSync Dev**.
2. Under **Extensions**, sign in to Expo the first time.
3. Pick the newest update on the `development` branch.

An update only loads into a build with the same native code (its *runtime
version*). Both workflows show the runtime version in their run summary. If
an update does not appear, run the development build again.

## From a computer instead

With Node.js installed and the repository cloned, `npm install` and
`npx expo start --dev-client` in `ExpoLyrics` serve the JavaScript from your
computer. Open KineSync Dev on a phone on the same Wi-Fi network (or add
`--tunnel`), and every saved change reloads on the phone.

## When a feature is finished

The regular test APK (**Actions > Android test APK > Run workflow**) only
builds when you start it, once a feature is finished and stable. It is the
app as people install it, without the development tools. Day to day, the
development build and its updates are all you need.
