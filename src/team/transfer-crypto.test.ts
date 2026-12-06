import assert from 'node:assert/strict'
import test from 'node:test'
import {
  decryptTransferChunk, decryptTransferMeta, encryptTransferChunk, encryptTransferMeta, openTransferKey,
  publicTransferKeys, signTransfer, transferChunkCount, transferChunkSize, transferFingerprint,
  verifyTransferSignature, wrapTransferKey, type TransferMeta,
} from './transfer-crypto.ts'

const accountId = '10000000-0000-4000-8000-000000000000'
const senderId = '20000000-0000-4000-8000-000000000000'
const targetId = '30000000-0000-4000-8000-000000000000'
const id = '40000000-0000-4000-8000-000000000000'
const key = Buffer.alloc(32, 6)
const sender = {
  encryptionSecret: Buffer.alloc(32, 1).toString('base64url'),
  signingSecret: Buffer.alloc(32, 2).toString('base64url'),
}
const recipient = {
  encryptionSecret: Buffer.alloc(32, 3).toString('base64url'),
  signingSecret: Buffer.alloc(32, 7).toString('base64url'),
}
const plain = Buffer.from('Godbot 互传\n')
const metadata: TransferMeta = {
  kind: 'file', name: '原图.txt', mime: 'text/plain',
  sha256: '97db7f8637035eb84e299635b40d262458956591cb5f4ef5b34762f9ab70c3a6',
}
// Independent Node crypto v1 reference, with ephemeral secret 32x04 and wrapping nonce 12x05.
const envelope = 'rAGyIJ6GNU-4UyN7XeD0-rE8f8v0M6YcAZNpYX_s8QsFBQUFBQUFBQUFBQWsFs1U1MzP8kwKHADmBsF_CUMp0NwjEt2Brnfwv_Qk6EVVdhVrLE8UOJ4ptjtJFpA'
const meta = 'dJhVr1M756-6u2kKuOMoPnMdQmAMvqwZf6ljY6CSn7X0nLh6NUV70h4ZJ6c4IvkpD1wlm7NpYbcpiPkDA-qRNHnOio5V6ms03tmaQRXS9o4EGdWh_vibNnRnLEsbwzTjW-HgTWglWPzeWfTvrfJrt6Vnq-6gBpN11_NKLpX1goDubbO1vBo6QyP84Wk6RZBfMIpj'
const chunk = 'mXnauEbOLHI63JfsQAzzIeUmhuaadWwebrrYbg2-'
const signature = 'Qpjeh9pw_umt-NAjIDXeqSM2n6HCGvRvXOLhNvROTdD_JM_pV7uxLHIxjKyuGqCtiRmwCRV-KaoYDZvES4xnCQ'
const item = { senderId, id, meta, size: plain.byteLength, targets: [targetId] }

test('offline transfer matches the host wire vector', () => {
  const keys = publicTransferKeys(sender)
  assert.deepEqual(keys, {
    signingKey: 'gTl3Dqh9F19Wo1Rmw0x-zMuNipG07jeiXfYPW4_Js5Q',
    encryptionKey: 'pOCSkrZRwni5dyxWn1-puxPZBrRqtoyd-dwrRAn4ogk',
  })
  assert.match(transferFingerprint(keys), /^[0-9a-f]{16}$/)
  assert.deepEqual(Buffer.from(openTransferKey(envelope, recipient, id, targetId)), key)
  assert.equal(encryptTransferMeta(key, id, metadata), meta)
  assert.deepEqual(decryptTransferMeta(key, id, meta), metadata)
  assert.equal(Buffer.from(encryptTransferChunk(key, id, 0, plain)).toString('base64url'), chunk)
  assert.deepEqual(Buffer.from(decryptTransferChunk(key, id, 0, Buffer.from(chunk, 'base64url'))), plain)
  assert.equal(signTransfer(accountId, item, sender), signature)
  assert.equal(verifyTransferSignature(accountId, item, signature, keys), true)
})

test('recipient, transfer ID, signed route and chunk index are bound', () => {
  const wrapped = wrapTransferKey(key, publicTransferKeys(recipient), id, targetId)
  assert.deepEqual(Buffer.from(openTransferKey(wrapped, recipient, id, targetId)), key)
  assert.throws(() => openTransferKey(wrapped, recipient, id, senderId))
  assert.throws(() => openTransferKey(wrapped, sender, id, targetId))
  assert.throws(() => decryptTransferChunk(key, id, 1, Buffer.from(chunk, 'base64url')))
  assert.throws(() => decryptTransferChunk(key, senderId, 0, Buffer.from(chunk, 'base64url')))
  assert.equal(verifyTransferSignature(accountId, { ...item, targets: [senderId] }, signature, publicTransferKeys(sender)), false)
  assert.equal(verifyTransferSignature(accountId, { ...item, size: 1 }, signature, publicTransferKeys(sender)), false)
  assert.equal(transferChunkCount(0), 0)
  assert.equal(transferChunkCount(9000 * transferChunkSize + 1), 9001)
})
