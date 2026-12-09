import { randomBytes } from '@noble/ciphers/webcrypto'
import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'
import { randomUUID } from 'expo-crypto'
import { Directory, File, FileMode, Paths, type FileHandle } from 'expo-file-system'
import { fetch } from 'expo/fetch'
import * as SecureStore from 'expo-secure-store'
import { relayAccountServer } from '../../godbot/link/account.ts'
import type { RelayAccountSession } from './relay-account.ts'
import { accountTransferState, reconcileTransferKeys, type TransferState } from './transfer-directory.ts'
import {
  decryptTransferChunk, decryptTransferMeta, encryptTransferChunk, encryptTransferMeta,
  matchingTransferKeys, newTransferSecrets, openTransferKey, publicTransferKeys, signTransfer,
  transferChunkCount, transferChunkSize, transferID, transferTagSize,
  verifyTransferSignature, wrapTransferKey, type SignedTransfer, type TransferKeys, type TransferMeta, type TransferSecrets,
} from './transfer-crypto.ts'

type TokenSession = Pick<RelayAccountSession, 'accountId' | 'deviceId' | 'server' | 'token'>
type Progress = (bytes: number, total: number) => void

const transferProfile = /^transfer\.[0-9a-f]{64}$/
const activeDirectories = new Set<string>()
const pendingSecrets = new Map<string, Promise<TransferSecrets>>()
const pendingPins = new Map<string, Promise<TransferKeys | undefined>>()

export interface TransferItem extends SignedTransfer {
  signature: string
  envelope: string
  committedAt: number
  expiresAt: number
  receivedBy: Record<string, number>
  nextChunk: number
}

export interface TransferPage {
  items: TransferItem[]
  nextCursor: string | null
}

interface TransferInit {
  id: string
  targets: string[]
  size: number
  meta: string
  signature: string
  envelopes: Record<string, string>
}

export interface TransferJob {
  init: TransferInit
  name: string
  kind: TransferMeta['kind']
  createdAt: number
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH'
  body?: object | Uint8Array
}

export class TransferError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

function validateID(id: string): string {
  if (!transferID.test(id)) throw new Error('Invalid transfer ID.')
  return id
}

async function exactFileBytes(handle: FileHandle, length: number): Promise<Uint8Array> {
  const first = await handle.readBytes(length)
  if (first.byteLength === length || first.byteLength === 0) return first
  const bytes = new Uint8Array(length)
  bytes.set(first)
  let offset = first.byteLength
  while (offset < length) {
    const next = await handle.readBytes(length - offset)
    if (next.byteLength === 0) break
    bytes.set(next, offset)
    offset += next.byteLength
  }
  return bytes.subarray(0, offset)
}

async function responseChunk(response: Response, length: number): Promise<Uint8Array> {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Invalid transfer chunk.')
  const bytes = new Uint8Array(length)
  let offset = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (offset + value.length > length) throw new Error('Invalid transfer chunk.')
      bytes.set(value, offset)
      offset += value.length
    }
    if (offset !== length) throw new Error('Invalid transfer chunk.')
    return bytes
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

function privateDir(parent: Directory, name: string): Directory {
  const directory = new Directory(parent, name)
  directory.create({ intermediates: true, idempotent: true })
  return directory
}

async function readSecrets(scope: string): Promise<TransferSecrets> {
  const stored = await SecureStore.getItemAsync(scope)
  if (stored !== null) return JSON.parse(stored)
  const secrets = newTransferSecrets()
  await SecureStore.setItemAsync(scope, JSON.stringify(secrets))
  return secrets
}

async function expireInbox(profile: Directory, now: number): Promise<void> {
  const inbox = new Directory(profile, 'inbox')
  if (!inbox.exists) return
  for (const dir of inbox.list()) {
    if (!(dir instanceof Directory) || !transferID.test(dir.name) || activeDirectories.has(dir.uri)) continue
    const marker = new File(dir, 'expires')
    // Only the app-private receive cache lives here. A file the user saved via
    // Android's document picker is outside the profile and keeps its own lifetime.
    const expires = marker.exists ? Number(await marker.text()) : 0
    if (Number.isSafeInteger(expires) && expires <= now && !activeDirectories.has(dir.uri) && dir.exists) {
      dir.delete()
    }
  }
}

export async function pruneExpiredTransferCache(): Promise<void> {
  const now = Date.now()
  for (const profile of Paths.document.list()) {
    if (profile instanceof Directory && transferProfile.test(profile.name)) await expireInbox(profile, now)
  }
}

function safeName(name: string): string {
  const clean = name.replace(/[\u0000-\u001f\u007f/\\]/g, '_').trim()
  if (!clean || clean === '.' || clean === '..') return 'file'
  const bytes = new TextEncoder().encode(clean)
  if (bytes.byteLength <= 240) return clean
  return new TextDecoder().decode(bytes.subarray(0, 240)).replace(/\ufffd$/, '')
}

function errorFor(status: number, suffix: string): string {
  if (status === 401 || status === 403) return 'Your relay account session ended. Sign in again.'
  if (status === 404 && (suffix === '/device' || suffix === '/state')) return 'This relay does not support file transfers yet.'
  if (status === 404 || status === 410) return 'This transfer is no longer available.'
  if (status === 507) return 'The relay is out of storage.'
  return 'The relay could not complete this transfer.'
}

export class TransferClient {
  private readonly session: TokenSession
  private readonly signal: AbortSignal
  private readonly secrets: TransferSecrets
  private readonly root: Directory
  private readonly keyScope: string
  private readonly receiving = new Map<string, Promise<File>>()
  private registered = false
  private directory?: TransferState
  private pruneAt = 0
  readonly keys: TransferKeys

  private constructor(session: TokenSession, signal: AbortSignal, keyScope: string, secrets: TransferSecrets) {
    this.session = session
    this.signal = signal
    this.keyScope = keyScope
    this.secrets = secrets
    this.keys = publicTransferKeys(secrets)
    this.root = new Directory(Paths.document, keyScope)
  }

  static async open(session: TokenSession, signal: AbortSignal): Promise<TransferClient> {
    if (signal.aborted) throw new Error('Transfer interrupted.')
    const scope = bytesToHex(sha256(new TextEncoder().encode([session.server, session.accountId, session.deviceId].join('\n'))))
    const keyScope = 'transfer.' + scope
    let load = pendingSecrets.get(keyScope)
    if (!load) {
      load = readSecrets(keyScope).finally(() => { pendingSecrets.delete(keyScope) })
      pendingSecrets.set(keyScope, load)
    }
    const secrets = await load
    if (signal.aborted) throw new Error('Transfer interrupted.')
    return new TransferClient(session, signal, keyScope, secrets)
  }

  private async request(suffix: string, { method = 'GET', body }: RequestOptions = {}): Promise<Response> {
    const relay = new URL(relayAccountServer(this.session.server))
    relay.protocol = relay.protocol === 'wss:' ? 'https:' : 'http:'
    const url = new URL('/v1/transfers' + suffix, relay)
    const binary = body instanceof Uint8Array
    const headers: Record<string, string> = { Authorization: 'Bearer ' + this.session.token }
    if (body !== undefined) headers['Content-Type'] = binary ? 'application/octet-stream' : 'application/json'
    const response = await fetch(url.toString(), {
      method, headers, body: binary ? Uint8Array.from(body) : body === undefined ? undefined : JSON.stringify(body),
      signal: this.signal, redirect: 'error',
    })
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      throw new TransferError(errorFor(response.status, suffix), response.status)
    }
    return response
  }

  private async discard(suffix: string, options: RequestOptions): Promise<void> {
    const response = await this.request(suffix, options)
    await response.body?.cancel().catch(() => {})
  }

  async register(): Promise<void> {
    if (!this.registered) {
      await this.discard('/device', { method: 'PUT', body: this.keys })
      this.registered = true
    }
  }

  async state(): Promise<TransferState> {
    await this.register()
    const raw: unknown = await (await this.request('/state')).json()
    this.directory = accountTransferState(raw, this.session, this.keys)
    return this.directory
  }

  async retention(days: number): Promise<void> {
    if (!Number.isSafeInteger(days) || days <= 0) throw new Error('Enter a positive number of days.')
    await this.discard('/settings', { method: 'PATCH', body: { retentionDays: days } })
  }

  private keyForPin(deviceId: string): string {
    return this.keyScope + '.pin.' + validateID(deviceId)
  }

  private async pin(deviceId: string): Promise<TransferKeys | undefined> {
    if (deviceId === this.session.deviceId) return this.keys
    const saved = await SecureStore.getItemAsync(this.keyForPin(deviceId))
    return saved === null ? undefined : JSON.parse(saved)
  }

  async isAvailable(deviceId: string): Promise<boolean> {
    const listed = this.directory?.devices.find(device => device.deviceId === deviceId)
    if (!listed || deviceId === this.session.deviceId) return false
    const known = await this.pin(deviceId)
    return !known || matchingTransferKeys(known, listed)
  }

  private async deviceKeys(deviceId: string, listed: TransferKeys | undefined): Promise<TransferKeys | undefined> {
    if (deviceId === this.session.deviceId) return this.keys
    const scope = this.keyForPin(deviceId)
    const previous = pendingPins.get(scope)
    const update = (previous ?? Promise.resolve()).catch(() => undefined).then(async () => {
      const known = await this.pin(deviceId)
      const keys = reconcileTransferKeys(known, listed)
      if (this.signal.aborted) throw new Error('Transfer interrupted.')
      if (!known && keys) await SecureStore.setItemAsync(scope, JSON.stringify(keys))
      return keys
    })
    pendingPins.set(scope, update)
    try { return await update } finally {
      if (pendingPins.get(scope) === update) pendingPins.delete(scope)
    }
  }

  private outbox(id?: string): Directory {
    const dir = privateDir(this.root, 'outbox')
    return id === undefined ? dir : new Directory(dir, validateID(id))
  }

  async jobs(): Promise<TransferJob[]> {
    const result: TransferJob[] = []
    for (const directory of this.outbox().list()) {
      if (!(directory instanceof Directory) || !transferID.test(directory.name)) continue
      const record = new File(directory, 'job.json')
      if (!record.exists) {
        if (!activeDirectories.has(directory.uri)) directory.delete()
        continue
      }
      const job = JSON.parse(await record.text()) as TransferJob
      if (job.init.id === directory.name) result.push(job)
    }
    return result.sort((a, b) => b.createdAt - a.createdAt)
  }

  async stage(source: { file: File } | { text: string }, targetIds: string[], progress: Progress): Promise<TransferJob> {
    if (!targetIds.length || new Set(targetIds).size !== targetIds.length) throw new Error('Choose a device to send a message or file.')
    const directoryState = await this.state()
    const targets = await Promise.all(targetIds.map(async deviceId => {
      const listed = directoryState.devices.find(device => device.deviceId === deviceId)
      if (deviceId === this.session.deviceId || !listed) {
        throw new Error('The transfer destination is unavailable on this account.')
      }
      const keys = await this.deviceKeys(deviceId, listed)
      if (!keys) throw new Error('The transfer destination is unavailable on this account.')
      return { deviceId, keys }
    }))
    const id = randomUUID()
    const dataKey = randomBytes(32)
    const envelopes: Record<string, string> = {}
    const directory = this.outbox(id)
    directory.create()
    activeDirectories.add(directory.uri)
    try {
      for (const { deviceId, keys } of targets) envelopes[deviceId] = wrapTransferKey(dataKey, keys, id, deviceId)
      envelopes[this.session.deviceId] = wrapTransferKey(dataKey, this.keys, id, this.session.deviceId)
      const name = 'file' in source ? source.file.name : ''
      const kind = 'file' in source ? 'file' : 'text'
      const mime = 'file' in source ? source.file.type || 'application/octet-stream' : 'text/plain;charset=utf-8'
      const hash = sha256.create()
      let size = 0
      let index = 0
      const staged = new File(directory, 'ciphertext')
      staged.create()
      const output = staged.open(FileMode.WriteOnly)
      const add = async (bytes: Uint8Array, total: number) => {
        if (this.signal.aborted) throw new Error('Transfer interrupted.')
        hash.update(bytes)
        await output.writeBytes(encryptTransferChunk(dataKey, id, index++, bytes))
        size += bytes.byteLength
        progress(size, total)
      }
      try {
        if ('file' in source) {
          const input = source.file.open(FileMode.ReadOnly)
          try {
            const total = input.size ?? source.file.size
            while (true) {
              const bytes = await exactFileBytes(input, transferChunkSize)
              if (bytes.byteLength === 0) break
              await add(bytes, total)
            }
          } finally { input.close() }
        } else {
          const bytes = new TextEncoder().encode(source.text)
          for (let offset = 0; offset < bytes.length; offset += transferChunkSize) {
            await add(bytes.subarray(offset, offset + transferChunkSize), bytes.length)
          }
        }
      } finally { output.close() }
      const meta = encryptTransferMeta(dataKey, id, { kind, name, mime, sha256: bytesToHex(hash.digest()) })
      const signature = signTransfer(this.session.accountId, { id, senderId: this.session.deviceId, size, meta, targets: targetIds }, this.secrets)
      const job: TransferJob = { init: { id, targets: targetIds, size, meta, signature, envelopes }, kind, name, createdAt: Date.now() }
      const journal = new File(directory, 'job.tmp')
      journal.create()
      journal.write(JSON.stringify(job))
      journal.rename('job.json')
      return job
    } catch (error) {
      directory.delete()
      throw error
    } finally {
      activeDirectories.delete(directory.uri)
      dataKey.fill(0)
    }
  }

  async upload(job: TransferJob, progress: Progress): Promise<void> {
    const { id, size } = job.init
    const directory = this.outbox(id)
    const initialize = async () => (await (await this.request('/init', { method: 'POST', body: job.init })).text()).trim()
    // Reuse the staged transfer ID if the response body was lost after initialization.
    const result = await initialize() || await initialize()
    if (!result) throw new Error('The relay returned an empty transfer response.')
    const item = JSON.parse(result) as TransferItem
    const count = transferChunkCount(size)
    if (item.id !== id || !Number.isSafeInteger(item.nextChunk) || item.nextChunk < 0 || item.nextChunk > count) {
      throw new Error('Invalid transfer upload status.')
    }
    if (!item.committedAt) {
      const staged = new File(directory, 'ciphertext').open(FileMode.ReadOnly)
      try {
        staged.offset = item.nextChunk * (transferChunkSize + transferTagSize)
        let sent = Math.min(item.nextChunk * transferChunkSize, size)
        progress(sent, size)
        for (let index = item.nextChunk; index < count; index++) {
          const length = Math.min(size - sent, transferChunkSize)
          const chunk = await exactFileBytes(staged, length + transferTagSize)
          if (chunk.byteLength !== length + transferTagSize) throw new Error('Invalid staged transfer file.')
          await this.discard('/' + id + '/chunks/' + index, { method: 'PUT', body: chunk })
          sent += length
          progress(sent, size)
        }
        await this.discard('/' + id + '/commit', { method: 'POST' })
      } finally { staged.close() }
    }
    directory.delete()
  }

  async cancel(job: TransferJob): Promise<void> {
    const id = validateID(job.init.id)
    try {
      await this.discard('/' + id, { method: 'DELETE' })
    } catch (failure) {
      if (!(failure instanceof TransferError) || (failure.status !== 404 && failure.status !== 410)) throw failure
    }
    this.outbox(id).delete()
  }

  async list(before?: string): Promise<TransferPage> {
    const now = Date.now()
    if (now >= this.pruneAt) {
      this.pruneAt = now + 60_000
      void expireInbox(this.root, now).catch(() => {})
    }
    const query = before ? '?before=' + encodeURIComponent(before) : ''
    const page = await (await this.request('/items' + query)).json() as TransferPage
    if (!Array.isArray(page.items) || (page.nextCursor && typeof page.nextCursor !== 'string')) throw new Error('Invalid transfer list.')
    for (const item of page.items) {
      validateID(item.id)
      validateID(item.senderId)
      transferChunkCount(item.size)
      if (!Array.isArray(item.targets) || !item.targets.every(device => transferID.test(device)) ||
          typeof item.receivedBy !== 'object' || !item.receivedBy || !Number.isSafeInteger(item.committedAt) || !Number.isSafeInteger(item.expiresAt)) {
        throw new Error('Invalid transfer details.')
      }
    }
    return page
  }

  private async openItem(item: TransferItem): Promise<{ meta: TransferMeta; key: Uint8Array } | null> {
    if (item.senderId !== this.session.deviceId && !item.targets.includes(this.session.deviceId)) throw new Error('Invalid transfer destination.')
    const listed = this.directory?.devices.find(device => device.deviceId === item.senderId)
    const keys = await this.pin(item.senderId) ?? await this.deviceKeys(item.senderId, listed)
    if (!keys) return null
    if (!verifyTransferSignature(this.session.accountId, item, item.signature, keys)) throw new Error('The transfer could not be verified.')
    const key = openTransferKey(item.envelope, this.secrets, item.id, this.session.deviceId)
    try {
      return { key, meta: decryptTransferMeta(key, item.id, item.meta) }
    } catch (error) {
      key.fill(0)
      throw error
    }
  }

  async metadata(item: TransferItem): Promise<TransferMeta | null> {
    const opened = await this.openItem(item)
    if (!opened) return null
    opened.key.fill(0)
    return opened.meta
  }

  receive(item: TransferItem, progress?: Progress): Promise<File> {
    // The image preview and a save action can request the same verified payload.
    const key = item.id + ':' + item.signature
    const active = this.receiving.get(key)
    if (active) return active
    const next = this.receiveFile(item, progress).finally(() => this.receiving.delete(key))
    this.receiving.set(key, next)
    return next
  }

  private async receiveFile(item: TransferItem, progress?: Progress): Promise<File> {
    const opened = await this.openItem(item)
    if (!opened) throw new Error('The transfer sender is unavailable on this account.')
    const { key, meta } = opened
    let directory: Directory | undefined
    try {
      directory = privateDir(privateDir(this.root, 'inbox'), validateID(item.id))
      activeDirectories.add(directory.uri)
      const expiry = new File(directory, 'expires')
      if (!expiry.exists) {
        expiry.create()
        expiry.write(String(item.expiresAt))
      }
      const final = new File(directory, 'payload')
      if (!final.exists) {
        const partial = new File(directory, 'payload.partial')
        if (!partial.exists) partial.create()
        if (partial.size > item.size) {
          partial.delete()
          partial.create()
        }
        const output = partial.open(FileMode.ReadWrite)
        let invalidDigest = false
        try {
          const hash = sha256.create()
          const count = transferChunkCount(item.size)
          const complete = partial.size === item.size ? count : Math.floor(partial.size / transferChunkSize)
          let bytes = 0
          for (let index = 0; index < complete; index++) {
            const length = Math.min(item.size - bytes, transferChunkSize)
            const existing = await exactFileBytes(output, length)
            if (existing.byteLength !== length) throw new Error('Invalid partial transfer file.')
            hash.update(existing)
            bytes += existing.byteLength
          }
          progress?.(bytes, item.size)
          for (let index = complete; index < count; index++) {
            const length = Math.min(item.size - bytes, transferChunkSize)
            const response = await this.request('/' + item.id + '/chunks/' + index)
            const plaintext = decryptTransferChunk(key, item.id, index, await responseChunk(response, length + transferTagSize))
            hash.update(plaintext)
            await output.writeBytes(plaintext)
            bytes += plaintext.byteLength
            progress?.(bytes, item.size)
          }
          invalidDigest = bytes !== item.size || bytesToHex(hash.digest()) !== meta.sha256
        } finally { output.close() }
        if (invalidDigest) {
          partial.delete()
          throw new Error('The received file did not match its checksum.')
        }
        partial.rename('payload')
      }
      if (item.senderId !== this.session.deviceId && !item.receivedBy[this.session.deviceId]) {
        await this.discard('/' + item.id + '/received', { method: 'POST' })
      }
      return final
    } finally {
      if (directory) activeDirectories.delete(directory.uri)
      key.fill(0)
    }
  }
}

export async function exportTransfer(source: File, meta: TransferMeta, directory: Directory): Promise<string> {
  // SAF providers assign a new document if that name already exists.
  const destination = directory.createFile(safeName(meta.name), /^[\w.+-]+\/[\w.+-]+$/.test(meta.mime) ? meta.mime : 'application/octet-stream')
  try {
    const input = source.open(FileMode.ReadOnly)
    try {
      const output = destination.open(FileMode.WriteOnly)
      try {
        while (true) {
          const bytes = await input.readBytes(transferChunkSize)
          if (bytes.byteLength === 0) break
          await output.writeBytes(bytes)
        }
      } finally { output.close() }
    } finally { input.close() }
    return destination.name
  } catch (error) {
    if (destination.exists) destination.delete()
    throw error
  }
}
