import assert from 'node:assert/strict'
import test from 'node:test'
import { setLang } from '../ui/i18n.ts'
import { activeWorkText, canInstall, pluginUpdateText, restartReadback, waitingText, type PluginUpdate } from './plugin-update.ts'

setLang('en')
const base: PluginUpdate = { current: '0.2.0-rc.3', latest: '0.2.0', enabled: true, mode: 'auto', phase: 'idle', available: true }

test('Godbot\'s download and ready phases read as such', () => {
  assert.equal(pluginUpdateText({ ...base, phase: 'downloading', progress: { done: 512, total: 1024 } }), 'Downloading Godbot 0.2.0… 50%')
  assert.equal(pluginUpdateText({ ...base, phase: 'downloading', progress: { done: 512, total: null } }), 'Downloading Godbot 0.2.0…')
  assert.equal(pluginUpdateText({ ...base, phase: 'ready' }), 'Godbot 0.2.0 is downloaded and ready to install.')
  assert.equal(pluginUpdateText({ ...base, phase: 'installing' }), 'Updating Godbot…')
  assert.equal(pluginUpdateText({ ...base, phase: 'installed', installed: '0.2.0' }), 'Restart DSH to start using Godbot 0.2.0.')
  assert.equal(pluginUpdateText({ ...base, phase: 'failed', error: 'disk full' }), 'The update did not finish: disk full')
})

test('a blocked release says what it needs, and offers no install', () => {
  const blocked = { ...base, available: false, blocked: { reason: 'dsh', dsh: '0.2.3' } }
  assert.equal(pluginUpdateText(blocked), 'Godbot 0.2.0 needs DSH 0.2.3.')
  assert.equal(canInstall(blocked), false)
  assert.equal(pluginUpdateText({ ...base, available: false, blocked: { reason: 'peers', peers: ['@deepseek-ai/dsh-llm'] } }),
    'Godbot 0.2.0 needs @deepseek-ai/dsh-llm. Run scripts/install-local.mjs again on the computer.')
})

test('the other states, and when Install shows', () => {
  assert.equal(pluginUpdateText(null), '—')
  assert.equal(pluginUpdateText({ ...base }), 'Godbot 0.2.0 is available')
  assert.equal(pluginUpdateText({ ...base, available: false, latest: '0.2.0-rc.3' }), 'Up to date')
  assert.equal(pluginUpdateText({ ...base, available: false, mode: 'off' }), 'Update checks are off.')
  assert.equal(pluginUpdateText({ ...base, available: false, checkFailed: true }), 'Could not check for updates.')
  assert.equal(canInstall({ ...base, available: false, phase: 'ready' }), true)
  assert.equal(canInstall({ ...base, phase: 'installing' }), false)
  assert.equal(canInstall({ ...base, available: false }), false)
})

test('an automatic install says what it waits for', () => {
  assert.equal(waitingText({ ...base, waiting: [{ kind: 'turns', count: 2 }] }), 'Installs when no Bot is working (2 running).')
  assert.equal(waitingText({ ...base, waiting: [{ kind: 'idle' }] }), 'Installs after the computer has been idle for two minutes.')
  assert.equal(waitingText({ ...base }), null)
})

test('standalone archive checks and activation describe the running host', () => {
  const archive = { source: 'archive', checkedAt: 42, latest: null }
  assert.equal(pluginUpdateText(archive), 'Up to date')
  assert.equal(pluginUpdateText({ ...archive, checking: true }), 'Checking for updates…')
  assert.equal(pluginUpdateText({ ...archive, current: '1.2.3', phase: 'updated' }), 'Godbot 1.2.3 is installed.')
  assert.equal(pluginUpdateText({ ...archive, phase: 'installed' }), 'Waiting for Godbot to restart…')
})

test('a restart needs matching hello and status from a new process and reports the actual version', () => {
  const request = { boot: 'before', version: '1.2.3' }
  const running = { current: '1.2.3', restart: { boot: 'after' } }
  assert.equal(restartReadback(request, 'before', { ...running, restart: { boot: 'before' } }), null)
  assert.equal(restartReadback(request, 'after', { ...running, restart: { boot: 'before' } }), null)
  assert.equal(restartReadback(request, undefined, running), null)
  assert.equal(restartReadback(request, 'after', running), 'Godbot 1.2.3 is running after restart.')
  assert.equal(restartReadback(request, 'after', { ...running, current: '1.2.2' }),
    'Godbot restarted with 1.2.2. The requested update was 1.2.3.')
})

test('active work lists counts and excludes the idle timer', () => {
  assert.equal(activeWorkText({ boot: 'a', work: [{ kind: 'idle' }] }), '')
  assert.equal(activeWorkText({ boot: 'a', work: [{ kind: 'turns', count: 2 }, { kind: 'terminals', count: 1 }] }),
    'Active Bot turns (2) · Open terminals (1)')
})
