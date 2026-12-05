// End-to-end on an Android emulator: the drawer discovers an update from the relay.
// The APK keeps downloading with the screen off, resumes a dropped connection, and
// remains installable after the Godbot process restarts.
//
//   GODBOT_E2E_RELAY_BIN   the godbot-relay binary (required)
//   GODBOT_E2E_APK         the APK offered as the update (default: local release build)
//   GODBOT_E2E_UPDATE_BASELINE_APK  the older, same-signed APK to install first (default: GODBOT_E2E_APK)
//   GODBOT_E2E_UPDATE_ACTIVE_BOT=1  install in the foreground during an ongoing Bot turn
//   GODBOT_E2E_UPDATE_UNFOCUSED=1   finish the active-Bot download with the notification shade open
//   GODBOT_E2E_UPDATE_BAD_SHA=1   test checksum rejection instead of the lock/resume flow
//   ANDROID_SERIAL         the emulator, when several devices are attached
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { buildTools, readBadging } from '../scripts/release-apk.mjs'
import { adb, find, focusedWindow, install, launch, openUrl, PACKAGE, saveUi, screenshot, scrollTo, shell, sleep, tap, typeText, waitFor } from './adb.mjs'

const APP = dirname(dirname(fileURLToPath(import.meta.url)))
const relayBin = process.env.GODBOT_E2E_RELAY_BIN
const apk = process.env.GODBOT_E2E_APK ?? join(APP, 'android/app/build/outputs/apk/release/app-release.apk')
const baselineApk = process.env.GODBOT_E2E_UPDATE_BASELINE_APK
const activeBot = process.env.GODBOT_E2E_UPDATE_ACTIVE_BOT === '1'
const unfocused = process.env.GODBOT_E2E_UPDATE_UNFOCUSED === '1'
const badSha = process.env.GODBOT_E2E_UPDATE_BAD_SHA === '1'
const etag = '"update-e2e-apk"'
if (isMainThread && (!relayBin || !existsSync(apk))) {
  console.error('Set GODBOT_E2E_RELAY_BIN to a godbot-relay binary, and build the release APK first.')
  process.exit(2)
}
if (unfocused && (!activeBot || badSha)) {
  console.error('GODBOT_E2E_UPDATE_UNFOCUSED requires GODBOT_E2E_UPDATE_ACTIVE_BOT=1 and a valid APK checksum.')
  process.exit(2)
}
const steps = []
const step = (name, detail = '') => { steps.push({ name, detail }); console.log(`✓ ${name}${detail ? `: ${detail}` : ''}`) }
const children = []
const reversedPorts = []
let downloadWorker
let screenSuspended = false
const transfer = { written: 0, requests: [], droppedAt: 0, finished: false }

// Starts a process and resolves with the first stdout match of `pattern`.
function startUntil(command, args, env, pattern, what, input = false) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] })
    children.push(child)
    let output = ''
    const timer = setTimeout(() => reject(new Error(`${what} did not start:\n${output.slice(-2000)}`)), 20_000)
    const collect = chunk => {
      output += chunk
      const match = pattern.exec(output)
      if (match) { clearTimeout(timer); resolve({ value: match[1], child }) }
    }
    child.stdout.setEncoding('utf8').on('data', collect)
    child.stderr.setEncoding('utf8').on('data', collect)
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`${what} exited (${code}):\n${output.slice(-2000)}`)) })
  })
}

function installedVersionCode() {
  const out = shell(`dumpsys package ${PACKAGE}`)
  return Number(/versionCode=(\d+)/.exec(out)?.[1] ?? 0)
}

function offeredVersion(current) {
  if (baselineApk === undefined) return { versionName: '9.9.9', versionCode: current + 100 }
  const { aapt2 } = buildTools()
  const { name, versionName, versionCode } = readBadging(execFileSync(aapt2, ['dump', 'badging', apk], { encoding: 'utf8' }))
  if (name !== PACKAGE || !versionName || !Number.isSafeInteger(versionCode) || versionCode <= current) {
    throw new Error(`The offered APK must be a newer Godbot version than the installed versionCode ${current}: ${name} ${versionName} (${versionCode})`)
  }
  return { versionName, versionCode }
}

async function serveSlowDownload(bytes) {
  const chunkSize = Math.ceil(bytes.length / 150)
  const uninterrupted = badSha || activeBot
  let limit = uninterrupted && !unfocused ? bytes.length : Math.floor(bytes.length / 3)
  let activeResponse
  parentPort.on('message', command => {
    if (command === 'locked') limit = Math.floor(bytes.length / 2)
    if (command === 'unfocused') limit = bytes.length
    if (command === 'drop' && activeResponse !== undefined) {
      limit = bytes.length
      activeResponse.destroy()
      parentPort.postMessage({ type: 'dropped' })
    }
  })
  const server = createServer((request, response) => {
    const range = request.headers.range
    const start = range === undefined ? 0 : Number(/^bytes=(\d+)-$/.exec(range)?.[1])
    const validator = request.headers['if-match'] ?? request.headers['if-range']
    parentPort.postMessage({ type: 'request', range, start, validator })
    if (!Number.isSafeInteger(start) || start >= bytes.length) {
      response.writeHead(416).end()
      return
    }
    if (range !== undefined && validator !== etag) {
      response.writeHead(412).end()
      return
    }
    activeResponse = response
    const headers = {
      'Accept-Ranges': 'bytes',
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Length': bytes.length - start,
      ETag: etag,
      ...(range === undefined ? {} : { 'Content-Range': `bytes ${start}-${bytes.length - 1}/${bytes.length}` }),
    }
    response.writeHead(range === undefined ? 200 : 206, headers)
    let offset = start
    const timer = setInterval(() => {
      if (response.writableNeedDrain || offset >= limit) return
      const end = Math.min(limit, offset + chunkSize)
      response.write(bytes.subarray(offset, end), error => {
        if (!error) parentPort.postMessage({ type: 'bytes', offset: end })
      })
      offset = end
      if (offset === bytes.length) response.end()
    }, uninterrupted ? 100 : 350)
    response.once('finish', () => parentPort.postMessage({ type: 'finished' }))
    response.once('close', () => {
      clearInterval(timer)
      if (activeResponse === response) activeResponse = undefined
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}

function reverse(port) {
  adb(['reverse', `tcp:${port}`, `tcp:${port}`])
  reversedPorts.push(port)
}

async function waitForTransfer(check, what, timeout = 15_000) {
  const deadline = Date.now() + timeout
  do {
    const result = check()
    if (result) return result
    await sleep(200)
  } while (Date.now() < deadline)
  throw new Error(`Timed out waiting for ${what}. Transfer: ${JSON.stringify(transfer)}`)
}

function screenAsleep() {
  return /mWakefulness=(?:Asleep|Dozing)\b/.test(shell('dumpsys power'))
}

function wakeScreen() {
  shell('input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard')
  screenSuspended = false
}

function downloadProgress(nodes) {
  const percent = Number.parseInt(find(nodes, /^\d+%$/)?.text ?? '', 10)
  const speed = find(nodes, /^\d+(?:\.\d+)? (?:B|KB|MB)\/s$/)?.text
  if (percent > 0 && percent < 100 && Number.parseFloat(speed ?? '') > 0) return { percent, speed }
}

const installerConfirm = nodes => find(nodes.filter(node => node.pkg !== PACKAGE), /^(update|install|更新|安装)$/i)
const resumedActivity = () => shell('dumpsys activity activities').match(/topResumedActivity=[^\n]*/)?.[0]?.trim() ?? ''

async function verifyInstallerWithoutWindowFocus(bytes) {
  await waitForTransfer(() => transfer.written > 0, 'the download to begin before opening the notification shade')
  shell('cmd statusbar expand-notifications')
  try {
    const focus = await waitForTransfer(() => {
      const window = focusedWindow()
      return /NotificationShade|com\.android\.systemui/i.test(window) && resumedActivity().includes(PACKAGE) && window
    }, 'the notification shade to take focus while Godbot stays resumed', 10_000)
    step('Godbot remains resumed while the notification shade has focus', focus)
    screenshot('update-1-window-unfocused')
    downloadWorker.postMessage('unfocused')
    await waitForTransfer(() => transfer.finished && transfer.written === bytes.length, 'the unfocused APK download to finish', 45_000)
    const installer = await waitForTransfer(() => {
      const activity = resumedActivity()
      return /(?:packageinstaller|permissioncontroller)/i.test(activity) && activity
    }, 'the system installer to appear with the notification shade open', 20_000)
    step('system installer presented without waiting for window focus', installer)
  } finally {
    shell('cmd statusbar collapse')
  }
}

async function verifyBackgroundDownload(bytes, openDrawer, notice) {
  const first = await waitFor(nodes => downloadProgress(nodes), 'progress and speed during the download')
  screenshot('update-download-progress')
  step('live download progress and speed', `${first.percent}% at ${first.speed}`)

  shell('input keyevent KEYCODE_SLEEP')
  screenSuspended = true
  await waitForTransfer(screenAsleep, 'the screen to turn off')
  const writtenBeforeLock = transfer.written
  downloadWorker.postMessage('locked')
  const writtenWhileLocked = await waitForTransfer(() => transfer.written >= Math.floor(bytes.length / 2) && transfer.written, 'more APK bytes with the screen off', 35_000)
  if (!screenAsleep()) throw new Error('The screen woke up while measuring background download progress.')
  if (transfer.requests.length !== 1) throw new Error('The original HTTP transfer did not stay connected through screen lock.')
  step('download advanced while locked', `${writtenBeforeLock} → ${writtenWhileLocked} bytes`)

  downloadWorker.postMessage('drop')
  await waitForTransfer(() => transfer.droppedAt, 'the fixture to drop its socket')
  const resumed = await waitForTransfer(() => transfer.requests[1], 'Android to retry the interrupted transfer', 120_000)
  if (resumed.start <= writtenBeforeLock || resumed.validator !== etag) {
    throw new Error(`The retry did not resume the partially received APK: ${JSON.stringify(resumed)}`)
  }
  await waitForTransfer(() => transfer.finished && transfer.written === bytes.length, 'the resumed APK to finish', 60_000)
  if (!screenAsleep()) throw new Error('The screen woke up before the resumed download completed.')
  step('interrupted download resumed while locked', `${resumed.range} → ${transfer.written} bytes`)

  // Relaunch from a cold Godbot process to exercise the persisted completed download.
  shell(`am force-stop ${PACKAGE}`)
  wakeScreen()
  launch()
  await openDrawer()
  tap(await waitFor(notice, 'the update notice after restarting Godbot'))
  const installReady = nodes => find(nodes, 'Install the downloaded update', '安装已下载的更新')
  const action = await waitFor(nodes => installReady(nodes) ?? installerConfirm(nodes), 'the downloaded update to survive the restart', { timeout: 60_000 })
  if (action.pkg === PACKAGE) tap(action)
  if (transfer.requests.length !== 2) throw new Error('Reopening the completed download fetched the APK again.')
  step('completed download restored after restarting Godbot')
}

async function main() {
  adb(['wait-for-device'])
  install(baselineApk ?? apk)
  shell(`am force-stop ${PACKAGE}`)
  shell(`pm clear ${PACKAGE}`)
  shell(`pm grant ${PACKAGE} android.permission.POST_NOTIFICATIONS`)
  // The person allows "Install unknown apps" once; the e2e grants it up front.
  shell(`appops set ${PACKAGE} REQUEST_INSTALL_PACKAGES allow`)
  const current = installedVersionCode()
  step('installed', `versionCode ${current}`)

  // Start with the installed version so the app has no update to announce.
  const dir = mkdtempSync(join(tmpdir(), 'godbot-update-'))
  const bytes = readFileSync(apk)
  // The worker can keep serving bytes while the main thread waits on adb.
  downloadWorker = new Worker(new URL(import.meta.url), { workerData: apk })
  const [downloadPort] = await once(downloadWorker, 'message')
  downloadWorker.on('message', event => {
    switch (event.type) {
      case 'request': transfer.requests.push(event); break
      case 'bytes': transfer.written = Math.max(transfer.written, event.offset); break
      case 'dropped': transfer.droppedAt = transfer.written; break
      case 'finished': transfer.finished = true; break
    }
  })
  reverse(downloadPort)
  const manifest = {
    ...offeredVersion(current), url: `http://127.0.0.1:${downloadPort}/update.apk`,
    sha256: badSha ? '0'.repeat(64) : createHash('sha256').update(bytes).digest('hex'), size: bytes.length,
    notes: 'Improved connection recovery.\nFixed scrolling in long chats.',
  }
  const feed = join(dir, 'latest.json')
  const publish = versionCode => writeFileSync(feed, JSON.stringify({ ...manifest, versionCode }))
  publish(current)
  const { value: relay } = await startUntil(relayBin, [], { GODBOT_RELAY_HOST: '127.0.0.1', GODBOT_RELAY_PORT: '0', GODBOT_RELAY_APP_DIR: dir },
    /godbot-relay listening on (ws:\/\/\S+\/v1\/link)/, 'godbot-relay')
  const port = /:(\d+)\//.exec(relay)[1]
  reverse(port)
  step('relay ready', relay)

  // Pair with the stand-in computer, so the app knows which relay to ask.
  const hostArgs = [join(APP, 'e2e', 'fake-host.mjs'), relay, ...(activeBot ? ['--hold-reply'] : [])]
  const { value: pairing, child: host } = await startUntil(process.execPath, hostArgs, {}, /PAIRING (\S+)/, 'the stand-in computer', activeBot)
  openUrl(pairing)
  tap(await waitFor(nodes => find(nodes, 'Pair', '配对'), 'the pairing confirmation', { timeout: 45_000 }))
  await waitFor(nodes => nodes.find(node => node.cls.endsWith('EditText')), 'the team to load', { timeout: 90_000 })
  step('paired')

  const message = 'Hold the turn during update'
  const stop = nodes => find(nodes, 'Stop', '停止')
  if (activeBot) {
    tap(await waitFor(nodes => nodes.find(node => node.cls.endsWith('EditText')), 'the chat composer'))
    await sleep(500)
    typeText(message)
    tap(await waitFor(nodes => find(nodes, 'Send', '发送'), 'the Send button'))
    await waitFor(stop, 'the Bot to start the turn', { timeout: 30_000 })
    screenshot('update-0-bot-running')
    step('Bot turn is running before the update')
  }

  const openDrawer = async () => tap(await waitFor(nodes => find(nodes, 'Open team list', '打开团队列表'), 'the team list button'))
  const notice = nodes => nodes.find(node => node.clickable && [node.text, node.desc].some(label => label.includes(manifest.versionName) && /is available|可用/.test(label)))
  await openDrawer()
  tap(await waitFor(nodes => find(nodes, 'Settings', '设置'), 'the Settings button'))
  if (activeBot) {
    const keepAlive = nodes => nodes.find(node => node.cls.endsWith('Switch') && /Keep connected in background|后台保持连接/.test(node.desc))
    const toggle = await waitFor(keepAlive, 'the background connection switch')
    if (!toggle.checked) tap(toggle)
    await waitForTransfer(() => /KeepAliveService/.test(shell(`dumpsys activity services ${PACKAGE}`)), 'the Android foreground service')
    step('background connection service is running')
  }
  tap(await scrollTo(nodes => find(nodes, 'About Godbot', '关于 Godbot'), 'About Godbot'))
  await waitFor(nodes => find(nodes, 'Up to date', '已是最新'), 'the app to automatically check after pairing')
  tap(await waitFor(nodes => find(nodes, 'Back', '返回'), 'back to Settings'))
  tap(await waitFor(nodes => find(nodes, 'Done', '完成'), 'close Settings'))
  await openDrawer()
  const drawer = await waitFor(nodes => find(nodes, 'Settings', '设置') ? nodes : null, 'the team drawer to open')
  if (notice(drawer)) throw new Error('The drawer announced an APK with the installed version code.')
  step('no notice for the installed version')

  // Swap the feed while the app is backgrounded. No manual check is used.
  shell('input keyevent 3')
  await waitFor(nodes => nodes.length > 0 && !nodes.some(node => node.pkg === PACKAGE), 'the app to enter the background')
  publish(manifest.versionCode)
  launch()
  const drawerOpen = await waitFor(nodes => {
    if (find(nodes, 'Settings', '设置')) return 'open'
    if (find(nodes, 'Open team list', '打开团队列表')) return 'closed'
  }, 'the app to return to the foreground')
  if (drawerOpen === 'closed') await openDrawer()
  const updateNotice = await waitFor(notice, 'the automatic update notice', { timeout: 20_000 })
  if (!updateNotice.desc.includes(manifest.notes.split('\n')[0])) throw new Error('The drawer notice has no release note preview.')
  screenshot('update-0-drawer')
  step('update notice shown on foreground', manifest.versionName)
  tap(updateNotice)
  await waitFor(nodes => find(nodes, /Fixed scrolling in long chats\./), 'full release notes in About')
  screenshot('update-1-offered')
  step('notice opens About with full notes and the install action', manifest.versionName)

  // Start in the foreground and see Android's progress before locking the screen.
  tap(await waitFor(nodes => find(nodes, 'Download and install', '下载并安装'), 'the install row'))
  if (badSha) {
    await waitFor(nodes => find(nodes, 'The download does not match the update information. Try again.', '下载的文件与更新信息不符，请重试。'),
      'the app to reject the wrong checksum', { timeout: 90_000 })
    if (!transfer.finished || transfer.written !== bytes.length) throw new Error('The app rejected an incomplete APK.')
    screenshot('update-checksum-rejected')
    step('incorrect checksum rejected after the complete transfer')
    console.log(JSON.stringify({ ok: true, steps }, null, 2))
    return
  }
  if (unfocused) await verifyInstallerWithoutWindowFocus(bytes)
  else if (!activeBot) await verifyBackgroundDownload(bytes, openDrawer, notice)

  // The installer's buttons are in its own case ("UPDATE" on stock Android).
  const confirm = await waitFor(installerConfirm, 'the system installer', { timeout: 60_000 })
  const installer = resumedActivity()
  screenshot('update-2-installer')
  saveUi('update-2-installer')
  step('installer opened', installer)
  const updatedAt = () => /lastUpdateTime=([^\n]+)/.exec(shell(`dumpsys package ${PACKAGE}`))?.[1]?.trim()
  const before = updatedAt()
  tap(confirm)

  // The installer replaces the app (its lastUpdateTime moves); the app then opens again.
  const deadline = Date.now() + 90_000
  while (updatedAt() === before) {
    if (Date.now() > deadline) throw new Error('The installer did not replace the app within 90 s')
    await sleep(1000)
  }
  const installed = installedVersionCode()
  if (baselineApk !== undefined && installed !== manifest.versionCode) {
    throw new Error(`The installer applied versionCode ${installed}, expected ${manifest.versionCode}`)
  }
  step('package replaced', `versionCode ${current} → ${installed}; lastUpdateTime ${before} → ${updatedAt()}`)
  publish(installed)
  await sleep(2000)
  launch()
  await waitFor(nodes => nodes.some(node => node.pkg === PACKAGE && node.cls.endsWith('EditText')), 'the saved pairing to reopen after the update', { timeout: 30_000 })
  screenshot('update-3-reopened')
  step('app reopened after the update')
  if (activeBot) {
    await waitFor(stop, 'the same Bot turn to remain active after reconnecting')
    screenshot('update-4-turn-still-running')
    host.stdin.write('FINISH\n')
    await waitFor(nodes => find(nodes, `Got it: ${message}`) && !stop(nodes), 'the held turn to finish in the original chat')
    screenshot('update-5-turn-replied')
    step('original Bot turn stayed active through installation and finished after reconnecting')
  }
  console.log(JSON.stringify({ ok: true, steps }, null, 2))
}

if (isMainThread) {
  await main().catch(error => {
    try {
      if (screenSuspended) wakeScreen()
      screenshot('update-failure')
      saveUi('update-failure')
    } catch { /* no device */ }
    console.error(error.stack ?? error)
    console.log(JSON.stringify({ ok: false, error: String(error.message ?? error), steps }, null, 2))
    process.exitCode = 1
  }).finally(async () => {
    await downloadWorker?.terminate()
    for (const child of children) child.kill('SIGTERM')
    for (const port of reversedPorts) {
      try { adb(['reverse', '--remove', `tcp:${port}`]) } catch { /* no device */ }
    }
  })
} else {
  parentPort.postMessage(await serveSlowDownload(readFileSync(workerData)))
}
