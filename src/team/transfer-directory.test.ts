import assert from 'node:assert/strict'
import test from 'node:test'
import { accountTransferState, reconcileTransferKeys } from './transfer-directory.ts'
import { newTransferSecrets, publicTransferKeys } from './transfer-crypto.ts'

const accountId = '10000000-0000-4000-8000-000000000000'
const deviceId = '20000000-0000-4000-8000-000000000000'
const peerId = '30000000-0000-4000-8000-000000000000'
const ownKeys = publicTransferKeys(newTransferSecrets())
const peerKeys = publicTransferKeys(newTransferSecrets())
const otherKeys = publicTransferKeys(newTransferSecrets())
const enrolled = { deviceId, name: 'This device', ...ownKeys }
const peer = { deviceId: peerId, name: 'Peer device', ...peerKeys }
const state = { accountId, deviceId, retentionDays: 7, devices: [enrolled, peer] }

test('first transfer resolves keys from the authenticated account and device directory', () => {
  const scope = { accountId, deviceId }
  const directory = accountTransferState(state, scope, ownKeys)
  assert.deepEqual(reconcileTransferKeys(undefined, directory.devices.find(device => device.deviceId === peerId)), peerKeys)
  assert.throws(() => accountTransferState({ ...state, accountId: peerId }, scope, ownKeys), /account state/)
  assert.throws(() => accountTransferState({ ...state, deviceId: peerId }, scope, ownKeys), /account state/)
  assert.throws(() => accountTransferState({ ...state, devices: [enrolled, peer, peer] }, scope, ownKeys), /account state/)
  assert.throws(() => accountTransferState({ ...state, devices: [enrolled, { ...peer, signingKey: '' }] }, scope, ownKeys), /encoding/)
  assert.throws(() => accountTransferState(state, scope, otherKeys), /keys have changed/)
})

test('existing pins detect key substitution and can verify history after account removal', () => {
  assert.deepEqual(reconcileTransferKeys(peerKeys, peer), peerKeys)
  assert.throws(() => reconcileTransferKeys(peerKeys, otherKeys), /keys have changed/)
  assert.deepEqual(reconcileTransferKeys(peerKeys, undefined), peerKeys)
  assert.equal(reconcileTransferKeys(undefined, undefined), undefined)
})
