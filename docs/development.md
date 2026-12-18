# Godbot for Android development

> [!IMPORTANT]
> New development and releases use [godbot/app](https://github.com/renjiegod/godbot/tree/main/app).
> Follow the [current development guide](https://github.com/renjiegod/godbot/blob/main/app/docs/development.md).
> This page describes the historical standalone checkout.

[Install and pair](../README.md) · [简体中文](../README.zh-CN.md)

## Build from source

Use Node.js 24, JDK 17, and the Android SDK with platform 36. Set `ANDROID_HOME` to the SDK path. Use a development build because Godbot includes a local Expo native module.

```sh
npm ci
npm run typecheck
npm test
npm run android
```

The shared link, UI definitions, and file-transfer code in `godbot/` are checked in. To refresh them, run `GODBOT_SRC=/path/to/godbot npm run sync:godbot` with a checkout of the maintained Godbot Go source. The sync defaults to `../godbot`. [`godbot/SOURCE.json`](../godbot/SOURCE.json) records the source revision and file hashes. Run `npm run check:godbot` to check those hashes or `GODBOT_SRC=/path/to/godbot npm run check:godbot` to also verify the copies against their source checkout.

### Build a release APK

```sh
npx expo prebuild --platform android --clean
(cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a)
```

The APK is written to `android/app/build/outputs/apk/release/app-release.apk`. Provide `GODBOT_ANDROID_KEYSTORE`, `GODBOT_ANDROID_KEYSTORE_PASSWORD`, `GODBOT_ANDROID_KEY_ALIAS`, and `GODBOT_ANDROID_KEY_PASSWORD` to use a release key. Local builds default to debug signing and are for testing only: Android installs an update in place only when it is signed with the same key, so every distributed APK is signed with the release certificate pinned in [`release/signing-cert.sha256`](../release/signing-cert.sha256). `node scripts/release-apk.mjs check-signature <apk>` checks an APK against it (needs `ANDROID_HOME` and Java).

Set `EXPO_PUBLIC_GODBOT_DEMO=1` at build time to open the built-in team without pairing. After a demo build, unset the flag and force Metro to regenerate the release bundle with `./gradlew :app:createBundleReleaseJsAndAssets --rerun assembleRelease` from `android/`.

For encrypted Firebase push, set `GODBOT_GOOGLE_SERVICES_JSON` to your project's `google-services.json` before running Expo prebuild and configure the matching service account on the relay. Long-press **Phone app** in **Settings → About Godbot** to trigger a local test of the encrypted notification.

### Tests and CI

The [CI workflow](../.github/workflows/ci.yml) runs type checking and tests, checks the shared files against their recorded revision, and builds a debug-signed APK and checksum for every push and pull request, uploaded as `godbot-android-debug-signed`. A CI build is never a release, and the release key is not kept in GitHub: shared files synced from uncommitted desktop changes fail a build of `main`.

### Releases

A release APK is built once and the published APK is the one that was verified. The release tool (godbot-server `release/`, run by the release bot) does every step on the release machine; no GitHub Actions workflow builds, signs or publishes a release.

1. Set `version` in `package.json` (the versionCode follows from it, see `app.config.js`), sync `godbot/` from a committed desktop revision, and merge to `main`.
2. `godbot-release candidate android` runs `node scripts/release-apk.mjs build` in a clean checkout of the commit: type checks and tests, the shared files against the godbot revision they came from, Expo prebuild and Gradle, signed with the release key from the release machine's keychain. It stages the APK on a draft release with its checksum, the gzip copy the relay serves, and `app-metadata.json` (version, versionCode, signing certificate, SHA-256). It refuses an APK that is not signed with the pinned certificate, whose versionCode does not come after the last release, or whose last release was signed with another key.
3. The release tool verifies the draft APK — its digest, the certificate, the versionCode against GitHub and the relay, an upgrade install over the last public APK on an emulator — and attaches `verification.json` to the draft.
4. It pushes the tag that names the version, for example `v0.1.1`, on the candidate's commit, then runs `node scripts/release-apk.mjs promote`, which publishes the draft only when the tag, the APK, the `.sha256`, the gzip copy, `app-metadata.json` and `verification.json` agree; it never rebuilds, and a published release is never changed.
5. The relay's `/app/latest.json` is switched to the published APK last (`godbot-relay app publish` on the relay machine), and read back from `/app/latest.json` and `/download/latest`.

The [end-to-end scripts](../e2e/) require `adb` and an Android emulator. Pairing tests accept `GODBOT_E2E_APK` to override the APK path.

| Check | Run |
| --- | --- |
| Pair a standalone host, exercise a real PTY and verify background teardown on a dedicated emulator | `GODBOT_SRC=/path/to/godbot GODBOT_E2E_MACHINE_RELAY=ws://127.0.0.1:18793/v1/link GODBOT_E2E_APK=/path/to/app.apk ANDROID_SERIAL=emulator-5594 npm run e2e:remote` (start a local relay first) |
| Pair and send a message to a test computer | `GODBOT_E2E_PAIRING_URI='godbot://pair?…' npm run e2e:android` |
| Exercise settings and chat against a real Godbot test harness | `GODBOT_E2E_CONTROL=http://127.0.0.1:47781 npm run e2e:pages` |
| Check the upgrade prompt for an outdated computer | `npm run e2e:incompatible` |
| Check the demo UI | `npm run e2e:demo -- /path/to/demo.apk` |
| Test background reconnect and notifications | `GODBOT_RELAY_BIN=/path/to/godbot-relay node e2e/keepalive.mjs /path/to/app.apk` |
| Test APK download, verification, and installation | `GODBOT_E2E_RELAY_BIN=/path/to/godbot-relay node e2e/update.mjs` |

For graphical acceptance, pair the dedicated emulator with a graphical test host
and grant that phone view and control. Run `npm run e2e:remote-desktop` with
`ANDROID_SERIAL`, `GODBOT_E2E_DESKTOP_NAME`, `GODBOT_E2E_DESKTOP_POINT` (the
normalized x,y center of a text field), and `GODBOT_E2E_DESKTOP_RECEIPT` (a file
updated by that field). Set `GODBOT_E2E_DESKTOP_CONTAINER` if the receipt lives
inside your staging container. `GODBOT_E2E_FORCE_TURN=1` checks the selected RTC
candidate pair before exercising input.

For a local pairing test, start a relay and run `npm run e2e:fake-host -- ws://127.0.0.1:<port>/v1/link` to generate a pairing link and receive test messages. Set `GODBOT_E2E_RELAY_PORT` if the script needs to map the emulator's relay port with `adb reverse`. The host repository also provides `node scripts/e2e.mjs --host go --case PHONE-ANDROID` for testing the Android app against the Go workbench and relay.

## Test the mobile workbench

Run `npm run e2e:mobile-workbench` with `GODBOT_SRC`, `GODBOT_RELAY_BIN` and a disposable emulator in `ANDROID_SERIAL`. This test clears the test app, connects two temporary Go hosts using a local relay, launches the Codex and Claude CLI fixtures, and compares the phone with the execution databases and the desktop teams. It covers app restart, computer selection, offline recovery, scoped phone control and switching to the desktop. Pass `-- --zh` for a Chinese run on API 33 or later. Pass `-- --account` to register both computers and the phone on a disposable loopback relay instead of using QR codes. Evidence stays in the printed temporary directory. Never share pairing links or the temporary service configuration.

Point `GODBOT_SRC` at an older checkout such as `v1.1.106` and run `npm run e2e:mobile-workbench -- --legacy` to check the upgrade prompt, disabled creation and continued access to the desktop team.

Pass `-- --grant` in English for the optional phone-only control check. Use a disposable AVD named `gb683` with an optional lowercase suffix, no personal data, the offline Test Notebook below and test screen lock PIN `1234`. Enable Godbot accessibility **after** the driver announces the app reset. The test grants access to that one app, verifies the foreground window and reads the result back from the isolated mobile workbench database.

## Test phone control

Use an isolated English Pixel 6 emulator (1080 × 2400, API 32, 35 or 36). The test driver checks the emulator flag and expects the corresponding disposable AVD name `gb666-api32`, `gb666-api35` or `gb666-api36`. It types a fixed test PIN and can put the screen to sleep. Keep personal accounts and data off the AVD.

1. Set `ANDROID_SERIAL` to the disposable emulator. Set `GODBOT_SRC` to the verified Go host checkout with its Node dependencies installed. Set `GODBOT_RELAY_BIN` to a local godbot-relay executable. The test starts a temporary Go workspace, Web browser, relay and scripted model.
2. Install the new Godbot APK. On the emulator, configure the test screen lock PIN `1234`, keep the screen on while plugged in, and enable **Godbot phone control** in Accessibility. Do not configure either on a personal device for this test.
3. Build the local offline target with JDK 17 and Android build tools 36.0.0. The generated key only signs the disposable fixture.

```sh
out=$(mktemp -d)
sh e2e/phone-fixture/build.sh "$out"
adb -s "$ANDROID_SERIAL" install --no-incremental -r "$out/fixture.apk"
npm run e2e:phone-control
```

The test matches the active conversation, sets a Web ceiling, grants access on Android and compares Web state. It writes to Test Notebook, rejects a stale control, checks sensitive-field handoff, scrolls, goes back and revokes. On API 35 and 36 it also checks the independent display, reads Chinese and Latin text absent from the accessibility tree, and verifies that a window PNG reaches the test model without appearing in chat history. On API 32 it checks that the image option is unavailable and that OCR is refused. Screenshots under `e2e/artifacts/` are local test evidence.

- `npm run e2e:phone-control -- --view-only` checks the reduced tool list, OCR refusal, and that restarting the test relay does not restore a grant.
- `npm run e2e:phone-control -- --stop-on-phone` verifies the native Stop button.
- `npm run e2e:phone-control -- --lock` verifies lock-screen revocation. Run this case last.

The display diagnostic creates a private non-mirroring surface, checks two pixel states and focus, and releases it. It reports the input path, number of windows visible to the service and the result of Android's launch check for selected packages. A successful local view click does not establish cross-app input isolation.
