// Run against a local Go checkout, a local relay and a disposable emulator.
// Set GODBOT_SRC, GODBOT_RELAY_BIN, ANDROID_SERIAL and optionally GODBOT_E2E_APK.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { adb, field, find, hideKeyboard, install, openUrl, PACKAGE, shell, sleep, tap, typeText, waitFor } from './adb.mjs'

const app = fileURLToPath(new URL('../', import.meta.url))
const apk = process.env.GODBOT_E2E_APK ?? join(app, 'android/app/build/outputs/apk/release/app-release.apk')
const source = process.env.GODBOT_SRC
assert.ok(source && process.env.GODBOT_RELAY_BIN, 'Set GODBOT_SRC and GODBOT_RELAY_BIN')
assert.match(process.env.ANDROID_SERIAL ?? '', /^emulator-\d+$/, 'Select a disposable Android emulator')
assert.equal(shell('getprop ro.kernel.qemu').trim(), '1')
const moduleOf = name => import(pathToFileURL(resolve(source, 'test/e2e', name + '.mjs')).href)
const [{ openBrowser, until }, { buildGoHost, goHostDriver }, { openFullTeam, openBotChat }, { startRelay }] =
  await Promise.all(['host', 'go-host', 'native-ui', 'phone-relay'].map(moduleOf))

const scratch = await mkdtemp(join(tmpdir(), 'godbot-conversation-refs-'))
const evidence = []
const note = (event, detail = {}) => evidence.push({ event, ...detail })
const shot = name => writeFile(join(scratch, name + '.png'), adb(['exec-out', 'screencap', '-p'], { binary: true }))
const byId = id => nodes => nodes.find(node => node.id.endsWith(id))
const press = async (check, what) => tap(await waitFor(check, what))

const candidate = await buildGoHost(scratch)
const { browser } = await openBrowser()
let host, relay, port, failure
try {
  host = await goHostDriver.createHost({ scratch, browser, reportDir: scratch, note })
  await host.install(candidate)
  await host.start()
  await openFullTeam(host)
  const makeBot = name => host.bot('create-bot', { name, model: 'deepseek-official/deepseek-flash' })
  const author = await makeBot('Research')
  const receiver = await makeBot('Receiver')
  const chat = async bot => (await host.bot('chat', { botId: bot.id })).items
  for (const bot of [author, receiver]) await until(async () => (await chat(bot)).some(item => item.kind === 'bot'), 'a Bot greeting')
  await openBotChat(host, author)
  const composer = host.page.locator('[data-composer-card] [role=textbox]')
  const title = 'Orchid field notes'
  const excerpt = 'Secret fixture detail 7412'
  host.model.reply = () => excerpt
  await composer.fill(title)
  await composer.press('Enter')
  await until(async () => (await chat(author)).some(item => item.text === excerpt), 'the source response')
  // Make this conversation the only match on the second page. Newer
  // sessions have identical titles, so the search cannot rely on names.
  for (let i = 0; i < 12; i++) {
    await until(async () => {
      const state = await host.bot('state')
      const part = state.bots.find(row => row.id === author.id).sessionId
      return !state.partsRunning?.[part]
    }, 'the source turn finishes')
    assert.equal(await host.bot('bot-new-part', { botId: author.id }), true)
    const detail = 'Newer notes ' + i
    host.model.reply = () => detail
    await host.bot('send', { sessionId: author.id, text: 'Garden notes' })
    await until(async () => (await chat(author)).some(item => item.text === detail), 'the newer source response')
  }
  await openBotChat(host, receiver)
  const original = await host.bot('conversation-references', { sessionId: receiver.sessionId ?? receiver.id, query: 'Research Orchid' })
  assert.equal(original.items[0]?.botId, author.id)
  note('web-source-visible', { title: original.items[0].title })
  relay = await startRelay(scratch, note)
  await host.bot('phone-set', { server: relay.url, on: true })
  await until(async () => (await host.bot('phone-set')).status === 'online', 'the isolated relay link')
  const { pairing } = await host.bot('phone-pair')
  install(apk)
  shell(`pm clear ${PACKAGE}`)
  shell(`pm grant ${PACKAGE} android.permission.POST_NOTIFICATIONS`)
  port = new URL(relay.url).port
  adb(['reverse', `tcp:${port}`, `tcp:${port}`])
  openUrl(pairing.uri)
  await press(nodes => find(nodes, 'Pair', '配对'), 'pairing confirmation')
  await press(nodes => find(nodes, 'Open team list', '打开团队列表'), 'the paired team')
  await press(nodes => nodes.find(node => node.clickable && (node.desc === receiver.name || node.text === receiver.name)), 'the receiving Bot')
  const input = nodes => field(nodes, 'Message Receiver', '发消息给 Receiver')
  const showPicker = async text => {
    await press(input, 'the composer')
    await sleep(350)
    typeText(text)
    await hideKeyboard()
    await press(byId('chat-reference-open'), 'the @ conversation entry')
  }
  const row = nodes => nodes.find(node => node.id.endsWith('chat-reference-row') && node.desc.includes(title) && node.desc.includes(author.name))
  await showPicker('@')
  await waitFor(nodes => byId('chat-reference-next')(nodes) && !row(nodes), 'the first page')
  await shot('android-recent')
  await press(byId('chat-reference-next'), 'next page')
  await waitFor(row, 'the archived conversation on page two')
  await shot('android-older')
  await press(byId('chat-reference-previous'), 'previous page')
  await waitFor(nodes => find(nodes, 'Garden notes'), 'the newer conversations')
  note('android-paged-older-and-back')
  await press(byId('chat-reference-search'), 'the conversation search')
  typeText('Absent')
  await waitFor(nodes => find(nodes, 'No matching conversations', '没有匹配的会话'), 'the empty result')
  await press(nodes => find(nodes, 'Clear', '清空'), 'clear search')
  await press(byId('chat-reference-search'), 'the conversation search')
  typeText('Research Orchid')
  await press(row, 'the matching Bot and title')
  await press(byId('chat-reference-remove'), 'remove the selected conversation')
  await waitFor(nodes => !byId('chat-reference-remove')(nodes) && input(nodes), 'cleared reference')
  note('android-selected-and-removed')
  const request = 'Use these notes'
  const received = 'Received the shared excerpt'
  host.model.reply = body => {
    const text = JSON.stringify(body.messages.at(-1))
    return text.includes(request) && text.includes(excerpt) ? received : 'Missing shared excerpt'
  }
  await showPicker(request + ' @Orchid')
  await press(row, 'the filtered conversation')
  await waitFor(byId('chat-reference-remove'), 'the selected reference')
  await shot('android-chip')
  await press(byId('chat-compose-send'), 'the Send button')
  await until(async () => (await chat(receiver)).some(item => item.text === received), 'the model reads the referenced messages')
  const submitted = (await chat(receiver)).filter(item => item.kind === 'user' && item.text?.includes(request))
  assert.equal(submitted.length, 1)
  assert.ok(submitted[0].text.includes(author.name) && submitted[0].text.includes(title))
  assert.ok(!submitted[0].text.includes(excerpt))
  await host.page.getByText(received, { exact: true }).first().waitFor()
  await host.page.getByText('↳ Research · ' + title, { exact: false }).first().waitFor()
  await waitFor(nodes => find(nodes, received) && !byId('chat-reference-remove')(nodes), 'the response and cleared composer on Android')
  await shot('android-received')
  await host.capture('web-received')
  note('android-reference-received-on-web', { submitted: submitted[0].text })

  // Reverse direction: reference the first recipient from the author's new
  // session. Previously attached excerpts must not be expanded recursively.
  const followUp = 'Web follow up'
  const readBack = 'Read the Android reply'
  host.model.reply = body => {
    const text = JSON.stringify(body.messages.at(-1))
    return text.includes(followUp) && text.includes(received) && !text.includes(excerpt) ? readBack : 'Unexpected nested excerpt'
  }
  await openBotChat(host, author)
  await composer.fill(followUp + ' @Receiver')
  await host.page.locator('.gb-cmp-modes button').last().click()
  await host.page.locator('.gb-cmp-conversation').filter({ hasText: request }).first().click()
  await host.page.locator('.gb-cmp-refs').waitFor()
  await composer.press('Enter')
  await until(async () => (await chat(author)).some(item => item.text === readBack), 'the Web reference reaches the other Bot')
  await press(nodes => find(nodes, 'Open team list', '打开团队列表'), 'open the team again')
  await press(nodes => nodes.find(node => node.clickable && (node.desc === author.name || node.text === author.name)), 'the original author')
  await waitFor(nodes => find(nodes, readBack) && find(nodes, /↳ Receiver/), 'the Web reference and reply on Android')
  await shot('android-readback')
  note('web-reference-received-on-android')
} catch (error) {
  failure = error
  await shot('failure').catch(() => {})
  await host?.capture('failure-web').catch(() => {})
} finally {
  if (port) adb(['reverse', '--remove', `tcp:${port}`])
  await Promise.allSettled([host?.close(), relay?.close(), browser.close()])
  const apkSha256 = createHash('sha256').update(await readFile(apk)).digest('hex')
  await writeFile(join(scratch, 'references.json'), JSON.stringify({ buildId: candidate.buildId, version: candidate.version,
    apkSha256, status: failure ? 'failed' : 'passed', evidence }, null, 2) + '\n')
  console.log('Conversation reference evidence:', scratch)
}
if (failure) throw failure
