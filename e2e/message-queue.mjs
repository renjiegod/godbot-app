// Steer and queue from both clients while a fixture turn is held open, then edit and remove queued messages.
// Requires GODBOT_SRC (Go host checkout), GODBOT_RELAY_BIN and a disposable ANDROID_SERIAL.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { adb, clearFocused, field, find, hideKeyboard, install, openUrl, PACKAGE, shell, sleep, tap, typeText, waitFor } from './adb.mjs'

const app = fileURLToPath(new URL('../', import.meta.url))
const apk = process.env.GODBOT_E2E_APK ?? join(app, 'android/app/build/outputs/apk/release/app-release.apk')
const source = process.env.GODBOT_SRC
assert.ok(source, 'Set GODBOT_SRC to the Go host checkout')
assert.ok(process.env.GODBOT_RELAY_BIN, 'Set GODBOT_RELAY_BIN to a local godbot-relay binary')
assert.ok(existsSync(apk), `No APK at ${apk}`)
assert.match(process.env.ANDROID_SERIAL ?? '', /^emulator-\d+$/, 'Select a disposable Android emulator with ANDROID_SERIAL')
assert.equal(shell('getprop ro.kernel.qemu').trim(), '1', 'Select a disposable Android emulator')

const hostFile = file => pathToFileURL(resolve(source, 'test/e2e', file)).href
const [{ openBrowser, until }, { buildGoHost, goHostDriver }, { openFullTeam, openBotChat }, { startRelay }] = await Promise.all([
  import(hostFile('host.mjs')),
  import(hostFile('go-host.mjs')),
  import(hostFile('native-ui.mjs')),
  import(hostFile('phone-relay.mjs')),
])

const scratch = await mkdtemp(join(tmpdir(), 'godbot-message-queue-'))
const evidence = []
const note = (event, detail = {}) => evidence.push({ event, ...detail })
const candidate = await buildGoHost(scratch)
const { browser } = await openBrowser()
const waitOnPhone = (what, check) => waitFor(check, what, { timeout: 45_000 })
const phoneText = text => nodes => find(nodes, text)
const tapOnPhone = async (what, check) => tap(await waitOnPhone(what, check))
const phoneId = name => nodes => nodes.find(node => node.id.endsWith(name))
const shot = name => writeFile(join(scratch, name + '.png'), adb(['exec-out', 'screencap', '-p'], { binary: true }))

async function enterPhoneQueueEdit(text, original) {
  await tapOnPhone('open the Android queue editor', phoneId('chat-queue-edit'))
  await sleep(1000)
  await shot('android-queue-editor-open')
  const editor = await waitOnPhone('the Android queue editor contains the full message', nodes => {
    const input = phoneId('chat-queue-edit-input')(nodes)
    return input?.text === original && input
  })
  tap(editor)
  clearFocused()
  typeText(text)
  await hideKeyboard()
}

let host, relay, reversePort
let failure
const hold = Promise.withResolvers()
try {
  host = await goHostDriver.createHost({ scratch, browser, reportDir: scratch, note })
  await host.install(candidate)
  await host.start()
  await openFullTeam(host)
  const bot = await host.bot('create-bot', { name: 'Queue fixture', model: 'deepseek-official/deepseek-flash' })
  const chat = () => host.bot('chat', { botId: bot.id })
  await until(async () => (await chat()).items.some(item => item.kind === 'bot'), 'the test Bot greeting')
  await openBotChat(host, bot)

  relay = await startRelay(scratch, note)
  await host.bot('phone-set', { server: relay.url, on: true })
  await until(async () => (await host.bot('phone-set')).status === 'online', 'the isolated host connects to the relay')
  const { pairing } = await host.bot('phone-pair')
  install(apk)
  shell(`pm clear ${PACKAGE}`)
  const port = new URL(relay.url).port
  adb(['reverse', `tcp:${port}`, `tcp:${port}`])
  reversePort = port
  shell(`pm grant ${PACKAGE} android.permission.POST_NOTIFICATIONS`)
  openUrl(pairing.uri)
  await tapOnPhone('pair the test APK', nodes => find(nodes, 'Pair', '配对'))
  await tapOnPhone('open the paired team', nodes => find(nodes, 'Open team list', '打开团队列表'))
  await tapOnPhone('select the test Bot on Android', nodes => nodes.find(node => node.clickable && (node.desc === bot.name || node.text === bot.name)))
  const phoneComposer = nodes => field(nodes, `Message ${bot.name}`, `发消息给 ${bot.name}`)
  await waitOnPhone('the test Bot chat', phoneComposer)

  const marker = 'Queue fixture hold'
  const modelInputs = () => host.model.calls.flatMap(call => call.body.messages.filter(message => message.role === 'user')
    .map(message => JSON.stringify(message.content)))
  host.model.reply = async () => {
    await hold.promise
    return 'Queue fixture acknowledged'
  }
  const composer = host.page.locator('[data-composer-card] [role=textbox]')
  const queueLabel = /^(Queue message|排队发送)$/u
  async function sendFromWeb(text, queue = false) {
    await composer.fill(text)
    if (queue) await host.page.locator('[data-composer-card]').getByRole('button', { name: queueLabel }).click()
    else await composer.press('Enter')
  }
  async function sendFromPhone(text, queue = false) {
    await tapOnPhone('focus the Android chat composer', phoneComposer)
    typeText(text)
    await hideKeyboard()
    const button = queue ? 'chat-compose-queue' : 'chat-compose-send'
    const label = queue ? queueLabel : /^(Send to current turn|发给当前回合)$/u
    const action = await waitOnPhone(`the Android composer shows ${label}`, nodes => {
      const action = phoneId(button)(nodes)
      const input = phoneComposer(nodes)
      return input?.text === text && action && label.test(action.desc) && action
    })
    if (!queue) await shot('android-send-mode-choices')
    tap(action)
  }
  await sendFromWeb(marker)
  await until(() => modelInputs().some(input => input.includes(marker)), 'the model holds an active turn')
  const state = () => host.rpc('session/state', { request: { sessionId: bot.sessionId ?? bot.id } })
  const { turn: heldTurn } = await state()
  assert.ok(Number.isSafeInteger(heldTurn), 'the fixture turn is running')

  const dock = host.page.locator('[data-queue-dock]')
  const webRow = text => dock.locator('.bt-queue-row').filter({ has: host.page.getByText(text, { exact: true }) })
  const editLabel = /^(Edit queued message|编辑排队消息)$/u
  const saveLabel = /^(Save queued message|保存排队消息)$/u
  const removeLabel = /^(Delete queued message|删除排队消息)$/u
  async function showQueued(text, phonePreview = text) {
    await webRow(text).waitFor({ state: 'visible' })
    await waitOnPhone('Android shows the queued preview', phoneText(phonePreview))
  }
  async function showRemoved(text) {
    await webRow(text).waitFor({ state: 'detached' })
    await waitOnPhone(`Android drops ${text} from the queue`, nodes => phoneComposer(nodes) && !phoneText(text)(nodes) && !phoneId('chat-queue-remove')(nodes))
  }

  const fromPhoneSteer = 'Android steer during the held turn'
  const fromWebSteer = 'Web steer during the held turn'
  await sendFromPhone(fromPhoneSteer)
  await sendFromWeb(fromWebSteer)
  const waiting = await until(async () => {
    const current = await state()
    const messages = current.queue.nextStep.map(message => message.content[0]?.text)
    return messages.includes(fromPhoneSteer) && messages.includes(fromWebSteer) && current
  }, 'both steer messages wait for a step in the held turn')
  assert.equal(waiting.turn, heldTurn)
  assert.ok(!waiting.queue.nextTurn.some(message => [fromPhoneSteer, fromWebSteer].includes(message.content[0]?.text)))
  note('both-clients-steer-into-held-turn', { heldTurn })

  const first = 'First queued draft ' + 'fixture '.repeat(48) + 'full text tail'
  const firstPreview = /^First queued draft/u
  const fromPhone = 'Edited on Android'
  await sendFromWeb(first, true)
  await showQueued(first, firstPreview)
  await enterPhoneQueueEdit('Discard this edit', first)
  await shot('android-queue-editor')
  await tapOnPhone('cancel the Android queue edit', phoneId('chat-queue-cancel'))
  await showQueued(first, firstPreview)
  await enterPhoneQueueEdit(fromPhone, first)
  await tapOnPhone('save the Android queue edit', phoneId('chat-queue-save'))
  await showQueued(fromPhone)
  await host.capture('web-reads-android-edit')
  note('android-edit-web-read', { fullTextPrefill: first.length, cancelPreservedOriginal: true, after: fromPhone })
  await webRow(fromPhone).getByRole('button', { name: removeLabel }).click()
  await showRemoved(fromPhone)
  note('web-remove-android-read', { text: fromPhone })

  const second = 'Second queued draft'
  const fromWeb = 'Edited on Web'
  await sendFromPhone(second, true)
  await showQueued(second)
  await webRow(second).getByRole('button', { name: editLabel }).click()
  await dock.locator('.bt-queue-edit').fill(fromWeb)
  await dock.getByRole('button', { name: saveLabel }).click()
  await showQueued(fromWeb)
  await shot('android-reads-web-edit')
  note('web-edit-android-read', { before: second, after: fromWeb })
  await tapOnPhone('remove the queued message on Android', phoneId('chat-queue-remove'))
  await showRemoved(fromWeb)
  note('android-remove-web-read', { text: fromWeb })

  const queuedNext = 'Android queue for the next turn'
  await sendFromPhone(queuedNext, true)
  await showQueued(queuedNext)
  assert.ok(!modelInputs().some(input => input.includes(queuedNext)), 'the explicitly queued message has not reached the active turn')
  hold.resolve()
  const delivered = await until(async () => {
    const { items } = await chat()
    return [fromPhoneSteer, fromWebSteer, queuedNext].every(text => items.some(item => item.kind === 'user' && item.text === text)) && items
  }, 'the host journal shows the steers and the subsequent turn')
  for (const text of [fromPhoneSteer, fromWebSteer]) assert.equal(delivered.find(item => item.text === text)?.turn, heldTurn)
  assert.equal(delivered.find(item => item.text === queuedNext)?.turn, heldTurn + 1)
  await until(() => [fromPhoneSteer, fromWebSteer, queuedNext].every(text => modelInputs().some(input => input.includes(text))),
    'the model receives both steers and the explicitly queued message')
  note('send-modes-delivered-in-their-turns', { steeredTurn: heldTurn, queuedTurn: heldTurn + 1 })
  assert.ok(!modelInputs().some(input => ['First queued draft', second, fromPhone, fromWeb].some(text => input.includes(text))), 'neither removed message was delivered')
  note('removed-drafts-not-delivered')
} catch (error) {
  failure = error
  await shot('android-queue-failure').catch(() => {})
  await host?.capture('web-queue-failure').catch(() => {})
} finally {
  hold.resolve()
  try {
    if (reversePort) adb(['reverse', '--remove', `tcp:${reversePort}`])
  } finally {
    await Promise.allSettled([host?.close(), relay?.close(), browser.close()])
    const apkSha256 = createHash('sha256').update(await readFile(apk)).digest('hex')
    await writeFile(join(scratch, 'message-queue.json'), JSON.stringify({ buildId: candidate.buildId, version: candidate.version, apkSha256,
      status: failure ? 'failed' : 'passed', ...(failure && { error: failure.message }), evidence }, null, 2) + '\n')
    console.log(`Message queue evidence: ${scratch}`)
  }
}
if (failure) throw failure
