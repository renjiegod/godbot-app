import { gcm } from '@noble/ciphers/aes'
import { randomBytes } from '@noble/ciphers/webcrypto'
import { ed25519, x25519 } from '@noble/curves/ed25519'
import { hkdf } from '@noble/hashes/hkdf'
import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex, concatBytes } from '@noble/hashes/utils'
import { fromBase64Url, toBase64Url } from '../../godbot/link/keys.ts'

export const transferChunkSize = 1024 * 1024
export const transferTagSize = 16
export const transferID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const utf8 = new TextEncoder()
const metaNonce = Uint8Array.of(1, ...new Uint8Array(11))

export interface TransferKeys {
  encryptionKey: string
  signingKey: string
}

export interface TransferSecrets {
  encryptionSecret: string
  signingSecret: string
}

export interface TransferMeta {
  kind: 'text' | 'file'
  name: string
  mime: string
  sha256: string
}

export interface SignedTransfer {
  id: string
  senderId: string
  size: number
  meta: string
  targets: string[]
}

function exactBytes(value: string, length?: number): Uint8Array {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid transfer encoding.')
  const decoded = fromBase64Url(value)
  if ((length !== undefined && decoded.length !== length) || toBase64Url(decoded) !== value) {
    throw new Error('Invalid transfer encoding.')
  }
  return decoded
}

export function newTransferSecrets(): TransferSecrets {
  return {
    encryptionSecret: toBase64Url(randomBytes(32)),
    signingSecret: toBase64Url(randomBytes(32)),
  }
}

export function publicTransferKeys(secrets: TransferSecrets): TransferKeys {
  return {
    encryptionKey: toBase64Url(x25519.getPublicKey(exactBytes(secrets.encryptionSecret, 32))),
    signingKey: toBase64Url(ed25519.getPublicKey(exactBytes(secrets.signingSecret, 32))),
  }
}

export function transferFingerprint(keys: TransferKeys): string {
  return bytesToHex(sha256(concatBytes(exactBytes(keys.encryptionKey, 32), exactBytes(keys.signingKey, 32))).subarray(0, 8))
}

export function matchingTransferKeys(left: TransferKeys, right: TransferKeys): boolean {
  return left.encryptionKey === right.encryptionKey && left.signingKey === right.signingKey
}

export function transferChunkCount(size: number): number {
  if (!Number.isSafeInteger(size) || size < 0) throw new Error('Invalid transfer file size.')
  return Math.ceil(size / transferChunkSize)
}

function chunkCipher(key: Uint8Array, id: string, index: number) {
  const nonce = new Uint8Array(12)
  new DataView(nonce.buffer).setBigUint64(4, BigInt(index))
  return gcm(key, nonce, utf8.encode(`godbot-transfer/chunk/v1:${id}:${index}`))
}

export function encryptTransferChunk(key: Uint8Array, id: string, index: number, bytes: Uint8Array): Uint8Array {
  return chunkCipher(key, id, index).encrypt(bytes)
}

export function decryptTransferChunk(key: Uint8Array, id: string, index: number, bytes: Uint8Array): Uint8Array {
  return chunkCipher(key, id, index).decrypt(bytes)
}

function metadataCipher(key: Uint8Array, id: string) {
  return gcm(key, metaNonce, utf8.encode(`godbot-transfer/meta/v1:${id}`))
}

export function encryptTransferMeta(key: Uint8Array, id: string, meta: TransferMeta): string {
  return toBase64Url(metadataCipher(key, id).encrypt(utf8.encode(JSON.stringify(meta))))
}

export function decryptTransferMeta(key: Uint8Array, id: string, ciphertext: string): TransferMeta {
  const meta = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(metadataCipher(key, id).decrypt(exactBytes(ciphertext))))
  if ((meta?.kind !== 'text' && meta?.kind !== 'file') || typeof meta.name !== 'string' ||
      typeof meta.mime !== 'string' || typeof meta.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(meta.sha256)) {
    throw new Error('Invalid encrypted transfer details.')
  }
  return meta
}

function envelopeCipher(privateKey: Uint8Array, publicKey: Uint8Array, nonce: Uint8Array, id: string, deviceId: string) {
  const shared = x25519.getSharedSecret(privateKey, publicKey)
  const info = utf8.encode(`godbot-transfer/key/v1:${id}:${deviceId}`)
  try {
    return gcm(hkdf(sha256, shared, new Uint8Array(0), info, 32), nonce, info)
  } finally {
    shared.fill(0)
  }
}

export function wrapTransferKey(dataKey: Uint8Array, device: TransferKeys, id: string, deviceId: string): string {
  const ephemeral = randomBytes(32)
  const nonce = randomBytes(12)
  try {
    const cipher = envelopeCipher(ephemeral, exactBytes(device.encryptionKey, 32), nonce, id, deviceId)
    return toBase64Url(concatBytes(x25519.getPublicKey(ephemeral), nonce, cipher.encrypt(dataKey)))
  } finally {
    ephemeral.fill(0)
  }
}

export function openTransferKey(envelope: string, secrets: TransferSecrets, id: string, deviceId: string): Uint8Array {
  const bytes = exactBytes(envelope, 32 + 12 + 32 + transferTagSize)
  const privateKey = exactBytes(secrets.encryptionSecret, 32)
  try {
    const cipher = envelopeCipher(privateKey, bytes.subarray(0, 32), bytes.subarray(32, 44), id, deviceId)
    return cipher.decrypt(bytes.subarray(44))
  } finally {
    privateKey.fill(0)
  }
}

function transferSignatureMessage(accountId: string, item: SignedTransfer): Uint8Array {
  return utf8.encode(['godbot-transfer/sign/v1', accountId, item.senderId, item.id, String(item.size),
    item.meta, item.targets.slice().sort().join(',')].join('\n'))
}

export function signTransfer(accountId: string, item: SignedTransfer, secrets: TransferSecrets): string {
  const privateKey = exactBytes(secrets.signingSecret, 32)
  try {
    return toBase64Url(ed25519.sign(transferSignatureMessage(accountId, item), privateKey))
  } finally {
    privateKey.fill(0)
  }
}

export function verifyTransferSignature(accountId: string, item: SignedTransfer, signature: string, keys: TransferKeys): boolean {
  try {
    return ed25519.verify(exactBytes(signature, 64), transferSignatureMessage(accountId, item), exactBytes(keys.signingKey, 32), { zip215: false })
  } catch {
    return false
  }
}
