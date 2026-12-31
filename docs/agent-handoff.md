# Handoff for the next coding agent

This file is for an AI coding agent (Gemini in Antigravity, or any other)
taking over work on this fork. Read it fully before changing anything. It
describes the project, how this fork differs from the developer's, how
changes move between the two, the day to day workflow, and what is open
right now.

The repository root also has `AGENTS.md`. That file is the developer's own
guide for his agents, written for his repository. Where it conflicts with this
file, follow this file. The conflicts are listed in
[Rules that differ from AGENTS.md](#rules-that-differ-from-agentsmd).

## The project in one paragraph

KineSync shows synced, word by word lyrics for what Spotify is playing. It
has three parts. `ExpoLyrics/` is the phone app (Expo and React Native,
zustand stores, a Rust lyrics renderer). `DesktopBridge/` is an optional
Electron app for Windows that reads desktop playback, hosts a desktop lyrics
view and a desktop Sync Studio, and talks to the phone. `native/lyrics-renderer/`
is the Rust renderer crate (wgpu, vello, parley) that draws the lyrics on the
phone and on the Android Auto car screen.

## Who you are working for

The owner of this fork uses KineSync daily on an Android phone, often in the
car through Android Auto, and on a Windows PC. They are not the upstream
developer. They test every change by installing a test APK on the phone and
using it while driving, and then report back what they saw, often with
photos. Keep these habits.

- Explain results in plain language, short, without internal jargon.
- After every change that affects the phone, build the test APK and give the
  download link (see [Builds](#builds)).
- Say honestly what was checked and what only the phone can confirm. A
  passing test is not proof that the car screen works.
- When they report a bug, find the root cause before changing code. Several
  car bugs here looked like one thing and were another.

## Repositories and branches

| What | Where |
| --- | --- |
| This fork (daily work, test builds) | `github.com/nirvairkataria/kinesync-aa-integration` |
| Working branch of the fork | `claude/android-auto-lyrics-research-6hh0cy` |
| Upstream (the developer, Kineticron) | `github.com/Kineticron/KineSync`, branch `main` |
| Fork used for pull requests to upstream | `github.com/nirvairkataria/KineSync` (git remote `ghfork`) |
| Pull request branch, Share lyrics (PR 45) | `claude/pr-share-lyrics` on `ghfork` |
| Pull request branch, Sync Studio (PR 46) | `claude/pr-sync-studio` on `ghfork` |

Git remotes in a working copy of this fork:

```sh
git remote add ghfork https://github.com/nirvairkataria/KineSync
# upstream is fetched by URL into a remote tracking ref, no remote needed:
git fetch https://github.com/Kineticron/KineSync main:refs/remotes/upstream/main
```

All daily work goes on `claude/android-auto-lyrics-research-6hh0cy`. The test
APK and desktop builds are made from it. Do not push to any other branch of
the fork unless the owner asks. The branch name is historical, keep it.

## How this fork compares to upstream

The fork is upstream plus a set of features the owner wanted. It last took in
upstream at v1.3.2 (merge commit `4eb62ef1`). About 260 commits on the
working branch are not in upstream. The full list of what is fork only, with
file paths, is [fork-only.md](fork-only.md). Keep that file current: every
new fork feature gets a line there.

The main groups:

- **Android Auto car screen.** A car app that draws the lyrics on the head
  unit (`ExpoLyrics/modules/kinesync-android-auto/`, `ExpoLyrics/lib/android-auto.ts`,
  [ExpoLyrics/docs/android-auto.md](../ExpoLyrics/docs/android-auto.md)). It
  registers as a navigation app so it may draw, which Google Play would not
  accept, so it never goes upstream. It has a translate button, auto
  translation, a compact Rust layout for the car, and a phone card that says
  the lyrics are on the car screen.
- **Translation.** Translate automatically, the car translate button, the
  translation language setting, translations lit as a whole line
  ([auto-translate.md](../ExpoLyrics/docs/auto-translate.md),
  [translation-lighting.md](../ExpoLyrics/docs/translation-lighting.md)).
  Translation uses the owner's Gemini API key, entered in the app's settings.
- **Bilingual songs** (Original, Mixed, Romanized) for Hindi, Punjabi and
  Hinglish songs, converted by Gemini with the whole song as context
  ([bilingual-songs.md](../ExpoLyrics/docs/bilingual-songs.md)).
- **Syllable joining.** Two thresholds, whole words under N ms and single
  syllables under M ms, with a per song ignore list
  ([join-syllables.md](../ExpoLyrics/docs/join-syllables.md)). Sync Studio has
  the same as a tool, with an English compound word list from SCOWL.
- **Timing.** Playback Compensation works for every source, and a song can
  have its own timing that replaces it (`ExpoLyrics/lib/song-timing.ts`).
- **Sync Studio** extensions on the phone and a full desktop Sync Studio
  ([sync-studio.md](../ExpoLyrics/docs/sync-studio.md),
  [desktop-sync-studio.md](desktop-sync-studio.md)).
- **Share lyrics** as images ([share-lyrics.md](../ExpoLyrics/docs/share-lyrics.md)).
- **Desktop lyrics view** with an Options menu that follows the phone's
  settings ([desktop-lyrics-view.md](desktop-lyrics-view.md)).
- **Wide landscape layout, pinch zoom on the lyrics**, and the local Windows
  build scripts ([local-android-build.md](local-android-build.md)).
- **Builds.** `android-test-apk.yml` and `desktop-test-build.yml` are fork
  workflows that publish test builds the owner installs.

Some of the fork's code changes upstream behaviour on purpose. The list of
those is in the "Merged with upstream's Rust renderer" part of
[fork-only.md](fork-only.md). Read it before merging upstream again, because
those are the places that conflict.

## Bringing in the developer's changes

The owner asks for this when the developer ships a version ("bring in the
developer's changes"). The fork merges upstream. It never rebases.

1. Fetch upstream and see what is new.

   ```sh
   git fetch https://github.com/Kineticron/KineSync main:refs/remotes/upstream/main
   git log --oneline HEAD..upstream/main | wc -l
   git log --oneline -1 upstream/main
   ```

2. Merge into the working branch.

   ```sh
   git checkout claude/android-auto-lyrics-research-6hh0cy
   git merge --no-ff upstream/main
   ```

3. Resolve conflicts so that both sides survive. Upstream's change comes in,
   and the fork's feature is kept on top of it. When upstream rewrote a file
   the fork changed, port the fork's change onto upstream's new code rather
   than keeping the old file. Never drop a fork feature silently. If one
   truly cannot survive, tell the owner.
4. Fix the tests. Upstream's tests may not know the fork's features. Adapt
   them with a comment saying why, and stub the fork's modules at test
   boundaries (behaviour tests load modules with explicit stubs, so a new
   import needs a stub). Add the fork's own checks to
   `scripts/test-manifest.json` if upstream changed the test runner.
5. Rebuild the desktop bundles if shared code changed (see
   [Checks](#checks)).
6. Run every check, then commit the merge with a message that lists what
   upstream brought and which fork features were kept through conflicts.
   The v1.3.2 merge `4eb62ef1` is a good model.
7. Update [fork-only.md](fork-only.md) where upstream now covers something
   the fork did (remove those lines and the fork code), or where a fork
   change had to move.
8. Build the APK and give the owner the link.

Things to check after every upstream merge, because they broke before:

- Touch on the Rust lyrics view. Upstream moved lyric touch handling into a
  JS PanResponder in v1.3.2, and its `onShouldBlockNativeResponder: () => true`
  stopped the fork's pinch zoom. The fork returns `Platform.OS !== 'android'`.
- JS timers with a car connected (`ExpoLyrics/lib/android-auto-timers.ts`).
  React Native timers stop when the phone draws no frames. The fork backs
  every timer with a native one while a car is connected. Upstream's Loom
  renderer made this necessary even with the app in front.
- The car placeholder card on the phone (`car-lyrics-placeholder.tsx` and its
  layer in `app/(tabs)/index.tsx`).

## Pull requests to the developer

The owner sometimes offers a fork feature to the developer. Only features
that make sense for everyone go upstream. Never offer anything listed as
fork only in [fork-only.md](fork-only.md) (Android Auto, the local build
scripts, the fork's test build workflows, Bilingual songs unless asked).

How a pull request branch is made:

1. Start from upstream's main, in the `ghfork` repository.

   ```sh
   git fetch https://github.com/Kineticron/KineSync main:refs/remotes/upstream/main
   git worktree add ../pr-work -b claude/pr-<topic> upstream/main
   ```

2. Bring over only the feature. Cherry-pick its commits if they are clean,
   or copy the feature's files and port them by hand. Leave out every fork
   only hook (car code, fork docs, fork workflows). Check the diff with
   `git diff --stat upstream/main` and read every file in it.
3. Make it pass upstream's own checks as upstream runs them, plus the
   feature's tests. Upstream failures that are not caused by the branch
   (for example `check-rust-gestures.cjs` on PR 46) are noted in the pull
   request, not fixed there.
4. Add third party notices where the feature brings data or code under
   another license (PR 46 adds the SCOWL notice in both
   `ExpoLyrics/THIRD_PARTY_NOTICES.md` and `DesktopBridge/THIRD_PARTY_NOTICES.md`).
5. Push to `ghfork`. The owner opens the pull request themselves from a
   compare link such as
   `https://github.com/Kineticron/KineSync/compare/main...nirvairkataria:KineSync:claude/pr-<topic>?expand=1`.
   The body follows `.github/PULL_REQUEST_TEMPLATE.md` (What changes,
   Validation, Limitations, the checklist).

Keeping an open pull request current: merge upstream's main into the pull
request branch (`git merge upstream/main`, as in `344ecc1c` and `49d71327`),
never rebase or force push. When the fork improves a feature that has an
open pull request, port the improvement to the pull request branch too. The
owner asks for this as "update both pull requests".

Current pull requests (from `ghfork` to `Kineticron/KineSync`):

- **PR 45, Share lyrics**, branch `claude/pr-share-lyrics`, last at
  `49d71327`, up to date with v1.3.2.
- **PR 46, Sync Studio**, branch `claude/pr-sync-studio`, last at
  `0b5c1615`, includes "Join short syllables" with English compounds kept
  split. The fork has since added a second threshold (syllables under N ms)
  to its Sync Studio tool. Porting it to PR 46 was offered to the owner but
  not asked for yet.

Their review state on upstream was not visible from the last session. Check
them on GitHub before working on them.

## Day to day workflow

1. Read the owner's message fully. Questions about Android Auto may be about
   the car itself (for example the head unit's taskbar), not the app. Say so
   when that is the case.
2. Find the code with targeted searches. `docs/REPO_MAP.md` maps the
   subsystems.
3. For a reported bug, find the cause first, with evidence. Then fix it.
4. Keep logic separate from UI (logic in `lib/` or `store/`, screens in
   `app/` and `components/`).
5. Add or update a check in `ExpoLyrics/scripts/` for the behaviour, and list
   new checks in `scripts/test-manifest.json`.
6. Document user facing changes in the feature's doc and in
   [fork-only.md](fork-only.md).
7. Run the checks below. All must pass, apart from the known baselines.
8. Commit on the working branch and push.
9. Build the APK (and the desktop build if `DesktopBridge/` or the desktop
   bundles changed). When it finishes, give the owner the link and a short
   plain summary: what changed, what to try, what is not yet confirmed.

### Commit messages

- A short subject naming the area, such as `Android Auto: ...`,
  `Sync Studio: ...`, `Bilingual songs: ...`.
- A body that says what was wrong or wanted, what changed, and why.
- Commits on the fork's working branch end the subject with `[skip ci]`, so
  the push does not start the automatic workflows. Builds are started by
  hand. Commits on pull request branches for upstream do not use `[skip ci]`.
- Never put a model name in a commit, code comment or document.

## Checks

Run from the repository root unless noted. Log long output to a file.

```sh
(cd ExpoLyrics && npx tsc --noEmit -p .)
(cd ExpoLyrics && npm test)          # runs scripts/test-manifest.json, prints "N passed, M failed"
(cd DesktopBridge && npm test)
node scripts/check-repository.cjs     # docs and workflow rules
(cd native/lyrics-renderer && cargo test --lib)   # only for Rust changes, 4 known baseline failures
```

`node --test scripts/test/*.test.cjs` (upstream's repository tests) has 3
known failures on this fork, from fork changes upstream's tests do not
expect: the Robo settings test, the iOS portrait renderer test, and the
manifest commands test. Do not count them as new, but do not add more.

After changing code that the desktop uses (lyrics display, syllable joining,
Hindi script, Sync Studio), rebuild the desktop bundles and commit them:

```sh
node ExpoLyrics/scripts/build-desktop-sync-studio.mjs
(cd ExpoLyrics && npm run build:desktop-lyrics-view)
```

`npm test` includes `build-desktop-lyrics-view.mjs --check`, which fails when
the bundle is stale.

Documentation rules (checked by `check-repository.cjs`): no em dashes and no
semicolons in any Markdown file, and every relative link must resolve.

Kotlin (the Android Auto module, the Rust view) cannot be compiled by the
JS checks. The APK build is the compile check for Kotlin, or the local build
on the owner's PC.

## Builds

The owner installs test builds from GitHub releases, not from workflow
artifacts (artifacts expire and use storage).

- **Android test APK.** Start `android-test-apk.yml` on the working branch:

  ```sh
  gh workflow run android-test-apk.yml --repo nirvairkataria/kinesync-aa-integration --ref claude/android-auto-lyrics-research-6hh0cy
  ```

  It takes 40 to 50 minutes and replaces the `test-apk` release. The link to
  give the owner never changes:
  `https://github.com/nirvairkataria/kinesync-aa-integration/releases/download/test-apk/KineSync-Android-test.apk`.
  Check the release's commit matches yours before saying it is ready. It is
  a release build signed with the fork's test key (secret
  `ANDROID_TEST_KEYSTORE_BASE64`), so it installs over the previous test APK.
  Expo updates are off in it. Cancel an older run still in progress when you
  start a newer one.
- **Desktop test build (Windows).** Start `desktop-test-build.yml` the same
  way when `DesktopBridge/` or the desktop bundles changed. Its output is
  the artifact `KineSync-Desktop-Windows-test`. Give the owner the artifact
  link from the run page.
- **Local build on the PC.** `scripts/build-android-dev.cmd` builds a dev APK
  without GitHub Actions, and `send-to-phone.cmd` installs it over USB. See
  [local-android-build.md](local-android-build.md).

## Rules that differ from AGENTS.md

`AGENTS.md` is upstream's guide. On this fork:

- Work on `claude/android-auto-lyrics-research-6hh0cy`, not
  `rust-renderer-spike` or `development`.
- Do not author commits as Kineticron. Use the owner's own git identity.
- The owner has asked for test builds after changes, so starting the APK
  build after a pushed change is expected. Still never touch upstream's
  `main`, tags or production releases, and never create releases other
  than the test ones the workflows make.
- The "no em dashes or semicolons" rule and the advice on evidence before
  claims both apply here too.

## Security and privacy

- Never commit or print the signing keystore, its password, or the secret
  `ANDROID_TEST_KEYSTORE_BASE64`. The keystore lives only on the owner's PC.
- Never commit API keys (the Gemini key is entered in the app at runtime).
- Keep the owner's personal details (email, name) out of code, docs, commits
  and requests to outside services.
- No proprietary Musixmatch code in the repository.

## Open items when this was written

Each needs the owner's report from the phone or the car. None of these is
confirmed working on a device yet.

1. **"Show lyrics here" card missing on the phone** while the car shows the
   lyrics. The phone's lyrics area is blank instead. Ruled out so far: the
   card's code is present and renders in tests, the published APK contains
   it, and Expo updates are off. Settings, Advanced now shows an "Android
   Auto status" line (car connected, car showing KineSync, phone card shown).
   Ask the owner for that line while the car shows lyrics. It tells whether
   the native car events reach JS (`useAndroidAutoStore` in
   `ExpoLyrics/lib/android-auto.ts`) or the card fails to draw.
2. **Car translation** (the car's translate button and Translate
   automatically) failed while the car showed KineSync. Fixed in `3d7a858d`
   by backing every JS timer natively while a car is connected. Needs
   confirmation in the car.
3. **Pinch zoom on the phone lyrics** was broken by upstream's touch
   change. Fixed in `f79d43c0`. Needs confirmation.
4. **Smaller car cover art**, flush with the buttons (`28be550c`). Needs
   confirmation.
5. **Devanagari to English** now sends the whole song as context and
   explains English sound alikes (`6994b7ea`). The owner may send lines
   that still come out wrong. Add those cases to the prompt in
   `ExpoLyrics/lib/hindi-script.ts` and to `check-script-display.mjs`.
6. **Per song timing** (`0c0b2df5`). Needs confirmation.
7. Optional: port the second syllable threshold to PR 46 if the owner asks.

## Where to look first

| Topic | Start here |
| --- | --- |
| Car screen | `ExpoLyrics/lib/android-auto.ts`, `ExpoLyrics/modules/kinesync-android-auto/android/`, [android-auto.md](../ExpoLyrics/docs/android-auto.md) |
| Phone player screen | `ExpoLyrics/app/(tabs)/index.tsx` |
| Settings screen | `ExpoLyrics/app/(tabs)/explore.tsx` |
| Playback clock and timing | `ExpoLyrics/store/playback-store.ts` |
| Lyrics fetch and translation | `ExpoLyrics/lib/lyrics-sync.ts`, `ExpoLyrics/lib/mobile-lyrics-service.js`, `ExpoLyrics/lib/auto-translate/` |
| What the lyrics show (joining, bilingual) | `ExpoLyrics/lib/display-lyrics.ts` |
| Rust lyrics view | `ExpoLyrics/components/lyrics/rust/rust-lyrics-view.tsx` |
| Tests | `scripts/test-manifest.json`, `ExpoLyrics/scripts/`, `ExpoLyrics/scripts/test-support/behavior/` |
| Fork only list | [fork-only.md](fork-only.md) |
