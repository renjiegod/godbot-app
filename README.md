<div align="center">

<img src="assets/godbot-icon.svg" width="104" alt="">

<h1>Godbot for Android</h1>

<p><strong>Manage your Godbot team from Android.</strong></p>

<p>Pick up a conversation, respond to an approval request, or connect to your own computer. Your Bots and tools keep running on your Godbot workbench.</p>

<p><strong><a href="https://github.com/renjiegod/godbot-app/releases/latest">Download the APK</a></strong> · <a href="#install-and-pair">Pair your phone</a> · <a href="https://github.com/renjiegod/godbot#readme">Godbot workbench</a> · <a href="README.zh-CN.md">简体中文</a></p>

<p><sub>Android 7.0+ · ARM64 · Apache-2.0</sub></p>

<p>
  <img src="docs/screenshots/team.png" width="32%" alt="Godbot team drawer with individual Bots, group chats, and the Needs you inbox">
  <img src="docs/screenshots/chat.png" width="32%" alt="Godbot chat showing an interactive release-readiness card">
</p>

<p><sub>Screens from the built-in demo team.</sub></p>

</div>

## Install and pair

1. Download `godbot-<version>.apk` from the [latest release](https://github.com/renjiegod/godbot-app/releases/latest). Open it and allow installs from that source if Android asks.
2. Sign in to your relay account on the computer and on Android. On Android, choose **Sign in to relay account** on the welcome screen or **Settings → Connections → Relay account**.
3. If your relay enables GitHub sign-in, select **Sign in with GitHub**, authorize in your browser, and return to the app. Use the same GitHub account on the computer.
4. The account lists your devices. Open a workbench to use its Bots and work board. Select **Revoke** under **Relay account** to remove another device from the account.

For a relay without account support, open **Godbot → Settings → Phone** on the computer. Enter its WebSocket address and show the pairing QR code. In Android, scan it with **Use the camera**, or paste the pairing link. If the app asks for a Godbot upgrade, update Godbot on that computer and reconnect.

## What you can do

- **Stay in the conversation.** Read replies, send messages or attachments, and follow individual Bots or group chats. In a group, open a member's work to watch its tool calls as they run, and stop it. In a Bot chat, type `@` to find Bots on connected workbenches by machine, section, or Bot name. Select the Bot to include its exact address in your message.
- **Reference other Bots’ conversations.** In a private chat, type `@` and tap **Conversations**. Search this workbench by Bot name or conversation title. The picker shows up to 12 matches per page, newest first. Add up to 3 conversations per message and tap a chip to remove it. Only recent visible messages from each selected conversation are shared with the receiving Bot.
- **Send a follow-up.** On compatible hosts, tap **Steer** to send a follow-up into a running private chat. Tap **Queue** to send it after the current turn.
- **Transfer files and text between your devices.** Open **File Transfer** and choose another device signed in to the same relay account. Send messages, links, and original files directly. The receiving device can collect them later. Supported images appear in the conversation. Double-tap an image to enlarge it, or long-press to copy it or save the original. Set the account’s retention in **File Transfer → Settings**. It defaults to seven days.
- **Respond to approvals.** Open **Needs you** for questions and approval requests from your team.
- **Track and review work.** Open **Work board** in the team drawer or long-press a message to create a draft. Assign it to a Bot, request changes, and accept the current evidence. Your paired computer saves the same item for Web and Android.
- **Manage the team.** Edit Bots and groups, review memory and schedules, and inspect team usage and settings.

## Remote Access

Open **Remote Access** from the drawer, **Settings → Connections**, or the welcome screen. Supported computers signed in to the same relay account appear here once remote access is enabled on those computers. The target still approves desktop or terminal sessions. A computer outside the account can share a pairing offer from [Godbot Computer Host](https://github.com/renjiegod/godbot/tree/main/computer-host).

- **View desktop** opens the target display in view-only mode. Select **Request control** to ask the host for pointer and keyboard access. Use the trackpad to move the pointer, tap, drag with a long press, or scroll with two fingers. Open **Keyboard** for composed text and shortcuts, and **Display settings** for monitor selection, zoom, and connection details.
- **Open terminal** asks for a separate shell grant and shows the account on the target. It also works on headless Linux. Leaving the app in the background ends the machine session.

## Connection and updates

The phone and computer each dial Godbot Server over an outbound WebSocket. The [Godbot link](https://github.com/renjiegod/godbot/tree/main/src/link) uses Noise IK to encrypt traffic between paired devices.

Enable **Settings → Keep connected in background** to use Android’s foreground service and reconnect after link drops. If Android stops it, check the **Battery optimization** and **Auto-start and lock** shortcuts in Settings. QR-paired deployments with Firebase configured on both ends can also deliver encrypted push notifications.

In the workbench, open the team drawer and find the connected computer at the bottom. Choose **Update & restart → Check for updates**, wait for the signed download to be verified, then choose **Restart now to update**. Confirm the computer name and unlock your phone. **Restart Godbot on this computer** restarts an idle managed Godbot service at its current version. If the computer still uses an older supervisor, run `godbot restart` on it once after upgrading.

**Settings → About Godbot → Check for app updates** reads `/app/latest.json` from your active computer’s relay. The app checks the APK size and SHA-256 before opening the Android installer. For a GitHub download, verify the APK with its accompanying `.apk.sha256` using `sha256sum -c`. Android upgrades in place when both APKs use the same signing key. Switching from a differently signed test build requires uninstalling it first, which clears local settings and pairings.

## Build from source

Use Node.js 24, JDK 17, and Android SDK platform 36. Set `ANDROID_HOME` to your SDK path and run `npm ci` followed by `npm run android`.

See the [development guide](docs/development.md) for signing, shared files, demo builds, CI, and emulator tests.

## License and credits

Godbot for Android is licensed under the [Apache License 2.0](LICENSE). [NOTICE](NOTICE) records third-party licenses and attribution. [DSH Go](https://github.com/ccch1mneyyy/dsh-Go) served as a documentation reference.
