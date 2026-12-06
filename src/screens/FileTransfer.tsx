import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, AppState, FlatList, KeyboardAvoidingView, Linking, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as Clipboard from 'expo-clipboard'
import { Directory, File } from 'expo-file-system'
import type { RelayAccountSession } from '../team/relay-account.ts'
import { TransferClient, exportTransfer, type TransferDevice, type TransferItem, type TransferJob, type TransferState } from '../team/transfers.ts'
import type { TransferMeta } from '../team/transfer-crypto.ts'
import { t } from '../ui/i18n.ts'
import { radius, type as typeScale, useTheme } from '../ui/tokens.ts'
import { ArrowDownIcon, GearIcon } from '../ui/icons.tsx'
import { IconButton } from '../ui/buttons.tsx'
import { BackRow } from './manage.tsx'

interface Props {
  account: RelayAccountSession | null
  onClose: () => void
  onSignIn: () => void
}

type VisibleItem = { item: TransferItem; meta?: TransferMeta; text?: string; error?: string }
type Bytes = { label: string; bytes: number; total: number }
type Target = 'all' | string

function Action({ label, onPress, disabled, primary }: { label: string; onPress: () => void; disabled?: boolean; primary?: boolean }) {
  const { p } = useTheme()
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, { backgroundColor: primary ? p.accent : pressed ? p.btnTonalActive : p.btnTonal, opacity: disabled ? 0.4 : 1 }]}>
    <Text style={[typeScale.small, { color: primary ? p.accentInk : p.ink }]}>{label}</Text>
  </Pressable>
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : 'The relay could not complete this transfer.'
}

function openableLink(value?: string): string | null {
  if (value === undefined || !/^https?:\/\/[^\s]+$/i.test(value.trim())) return null
  try { return new URL(value.trim()).href } catch { return null }
}

function displaySize(size: number): string {
  if (size < 1024) return size + ' B'
  const format = (divisor: number, unit: string) => (size / divisor).toFixed(size < 10 * divisor ? 1 : 0) + ' ' + unit
  if (size < 1024 ** 2) return format(1024, 'KiB')
  if (size < 1024 ** 3) return format(1024 ** 2, 'MiB')
  return format(1024 ** 3, 'GiB')
}

function displayDate(epoch: number): string {
  return new Date(epoch).toLocaleString()
}

function shortDevice(id: string): string {
  return id.slice(-6)
}

export function FileTransfer({ account, onClose, onSignIn }: Props) {
  const insets = useSafeAreaInsets()
  const { p } = useTheme()
  return <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    style={{ flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom, backgroundColor: p.main }}>
    {account
      ? <TransferInbox key={JSON.stringify([account.server, account.accountId, account.deviceId])} account={account} onClose={onClose} />
      : <>
        <BackRow title={t('File Transfer')} onBack={onClose} />
        <View style={styles.content}>
          <Text style={[typeScale.settingsRow, { color: p.ink2 }]}>{t('Sign in to the same relay account on your devices to transfer files.')}</Text>
          <Action label={t('Sign in to relay account')} onPress={onSignIn} primary />
        </View>
      </>}
  </KeyboardAvoidingView>
}

function TransferInbox({ account, onClose }: { account: RelayAccountSession; onClose: () => void }) {
  const { p } = useTheme()
  const [client, setClient] = useState<TransferClient | null>(null)
  const [state, setState] = useState<TransferState | null>(null)
  const [trusted, setTrusted] = useState<TransferDevice[]>([])
  const [target, setTarget] = useState<Target>('all')
  const [rows, setRows] = useState<VisibleItem[]>([])
  const [localReceipts, setLocalReceipts] = useState<Set<string>>(() => new Set())
  const [jobs, setJobs] = useState<TransferJob[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [settings, setSettings] = useState(false)
  const [retention, setRetention] = useState('')
  const [verify, setVerify] = useState<TransferDevice | null>(null)
  const [code, setCode] = useState('')
  const [loading, setLoading] = useState(true)
  const [phase, setPhase] = useState<Bytes | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const pulling = useRef(false)
  const historyLoaded = useRef(false)
  const operation = useRef(false)
  const cache = useRef(new Map<string, VisibleItem>())
  const alive = useRef(false)
  const token = account.token
  const server = account.server
  const accountId = account.accountId
  const deviceId = account.deviceId
  useEffect(() => {
    alive.current = true
    const controller = new AbortController()
    void TransferClient.open({ token, server, accountId, deviceId }, controller.signal).then(async next => {
      if (controller.signal.aborted) return
      setClient(next)
      setJobs(await next.jobs())
    }).catch(failure => {
      if (!controller.signal.aborted) { setError(errorMessage(failure)); setLoading(false) }
    })
    return () => { alive.current = false; controller.abort() }
  }, [accountId, deviceId, server, token])

  const sync = useCallback(async (before?: string) => {
    if (!client || pulling.current) return
    pulling.current = true
    try {
      if (!before) {
        const next = await client.state()
        const peers = next.devices.filter(device => device.deviceId !== account.deviceId)
        const known = await Promise.all(peers.map(device => client.isTrusted(device)))
        if (!alive.current) return
        setTrusted(peers.filter((_, index) => known[index]))
        setState(next)
      }
      const page = await client.list(before)
      const items: VisibleItem[] = []
      for (const item of page.items) {
        const cached = cache.current.get(item.id)
        // A receipt failure can leave a complete local file. Re-attempt it on sync.
        if (cached?.text !== undefined && cached.item.signature === item.signature) {
          items.push({ ...cached, item })
          continue
        }
        try {
          const meta = await client.metadata(item)
          if (!meta) { items.push({ item }); continue }
          const text = meta.kind === 'text' ? await (await client.receive(item)).text() : undefined
          const visible = { item, meta, text }
          if (text !== undefined) cache.current.set(item.id, visible)
          items.push(visible)
        } catch (failure) {
          items.push({ item, error: errorMessage(failure) })
        }
      }
      if (!alive.current) return
      for (const [id, row] of cache.current) {
        if (row.item.expiresAt <= Date.now()) cache.current.delete(id)
      }
      setRows(old => {
        if (before) {
          const merged = new Map(old.map(row => [row.item.id, row]))
          for (const row of items) merged.set(row.item.id, row)
          return Array.from(merged.values()).sort((a, b) => b.item.committedAt - a.item.committedAt)
        }
        // Refresh the first page without removing previously loaded, unexpired history.
        const live = new Set(items.map(row => row.item.id))
        return [...items, ...old.filter(row => !live.has(row.item.id) && row.item.expiresAt > Date.now())]
          .sort((a, b) => b.item.committedAt - a.item.committedAt)
      })
      if (before) historyLoaded.current = true
      if (before || !historyLoaded.current) setCursor(page.nextCursor || null)
    } catch (failure) {
      if (alive.current) setError(errorMessage(failure))
    } finally {
      pulling.current = false
      if (alive.current) setLoading(false)
    }
  }, [account.deviceId, client])

  useEffect(() => {
    if (!client) return
    void sync()
    const tick = () => { if (AppState.currentState === 'active' && !operation.current) void sync() }
    const timer = setInterval(tick, 5000)
    const listener = AppState.addEventListener('change', tick)
    return () => { clearInterval(timer); listener.remove() }
  }, [client, sync])

  const run = async (label: string, task: () => Promise<void>) => {
    if (!client || operation.current) return
    operation.current = true
    setError('')
    setNotice('')
    setPhase({ label, bytes: 0, total: 0 })
    try { await task() } catch (failure) {
      if (alive.current) setError(errorMessage(failure))
    } finally {
      operation.current = false
      if (alive.current) {
        setPhase(null)
        void client.jobs().then(setJobs).catch(failure => setError(errorMessage(failure)))
        void sync()
      }
    }
  }
  const progress = (label: string) => (bytes: number, total: number) => {
    if (alive.current) setPhase({ label, bytes, total })
  }
  const targets = target === 'all' ? trusted : trusted.filter(device => device.deviceId === target)
  const deviceName = (id: string) => state?.devices.find(device => device.deviceId === id)?.name || shortDevice(id)
  const send = (sources: ({ file: File } | { text: string })[]) => {
    if (!client || targets.length === 0 || sources.length === 0) return
    void run('Preparing transfer…', async () => {
      let failure: unknown
      for (const source of sources) {
        try {
          const job = await client.stage(source, targets, progress('Preparing transfer…'))
          if ('text' in source) setDraft('')
          setJobs(await client.jobs())
          if (!failure) await client.upload(job, progress('Uploading…'))
        } catch (cause) { failure ??= cause }
      }
      if (failure) throw failure
      setNotice('Uploaded')
    })
  }
  const choose = () => {
    void File.pickFileAsync({ multipleFiles: true }).then(result => {
      if (!result.canceled) send(result.result.map(file => ({ file })))
    }).catch(failure => setError(errorMessage(failure)))
  }
  const selectDevice = (device: TransferDevice) => {
    if (trusted.some(known => known.deviceId === device.deviceId)) {
      setTarget(device.deviceId)
      return
    }
    setVerify(device)
    setCode('')
    setSettings(true)
  }
  const trust = () => {
    if (!client || !verify) return
    void run('Verifying…', async () => {
      await client.trust(verify, code)
      cache.current.clear()
      setVerify(null)
      setCode('')
      setNotice('Device verified')
    })
  }
  const save = (row: VisibleItem) => {
    const meta = row.meta
    if (!client || !meta) return
    void run('Downloading…', async () => {
      const file = await client.receive(row.item, progress('Downloading…'))
      setLocalReceipts(previous => new Set(previous).add(row.item.id))
      const directory = await Directory.pickDirectoryAsync().catch(() => null)
      if (directory) {
        setPhase({ label: 'Saving file…', bytes: 0, total: 0 })
        await exportTransfer(file, meta, directory)
        setNotice('File saved')
      }
    })
  }

  const inputStyle = [styles.input, { color: p.ink, backgroundColor: p.sidebar, borderColor: p.line2 }]
  const targetDevices = state?.devices.filter(device => device.deviceId !== account.deviceId) ?? []
  const header = <>
    {settings ? <View style={[styles.card, { backgroundColor: p.sidebar, borderColor: p.line }]}>
      {client && <>
        <Text style={[typeScale.settingsRow, { color: p.ink }]}>{t('This device’s verification code')}</Text>
        <Text selectable style={{ color: p.ink, fontFamily: 'monospace' }}>{client.code.match(/.{1,4}/g)?.join(' ')}</Text>
        <Text style={[typeScale.small, { color: p.ink2 }]}>{t('Enter this code on the other device, then verify its code here.')}</Text>
      </>}
      {verify && <>
        <Text style={[typeScale.small, { color: p.ink }]}>{t('Verify {name}', { name: verify.name })}</Text>
        <TextInput value={code} onChangeText={setCode} style={inputStyle} autoCapitalize="none" autoCorrect={false}
          accessibilityLabel={t('Device verification code')} placeholder={t('Device verification code')} placeholderTextColor={p.ink3} />
        <View style={styles.actions}>
          <Action label={t('Verify device')} onPress={trust} disabled={!!phase || code.trim() === ''} />
          <Action label={t('Cancel')} onPress={() => { setVerify(null); setCode('') }} />
        </View>
      </>}
      <Text style={[typeScale.settingsRow, { color: p.ink }]}>{t('Retention in days')}</Text>
      <TextInput value={retention} onChangeText={setRetention} style={inputStyle} keyboardType="number-pad"
        accessibilityLabel={t('Retention in days')} placeholder={String(state?.retentionDays ?? 7)} placeholderTextColor={p.ink3} />
      <Action label={t('Save retention')} disabled={!state || !client || !!phase || !/^\d+$/.test(retention)}
        onPress={() => client && void run('Saving…', async () => { await client.retention(Number(retention)); setRetention(''); setNotice('Retention saved') })} />
    </View> : null}
    <View style={[styles.card, { backgroundColor: p.card, borderColor: p.line }]}>
      <Text style={[typeScale.settingsRow, { color: p.ink }]}>{t('Send to')}</Text>
      <View style={styles.actions}>
        <Action label={t('All verified devices ({count})', { count: trusted.length })} onPress={() => setTarget('all')} primary={target === 'all'} />
        {targetDevices.map(device => <Action key={device.deviceId}
          label={device.name + (trusted.some(known => known.deviceId === device.deviceId) ? '' : ' · ' + t('Verify device'))}
          onPress={() => selectDevice(device)} primary={target === device.deviceId} />)}
      </View>
      {state && targets.length === 0 && <Text style={[typeScale.small, { color: p.ink2 }]}>{t('Open File Transfer on another device, then verify its code.')}</Text>}
      {targets.length > 0 && target === 'all' ? <Text style={[typeScale.small, { color: p.ink2 }]}>
        {targets.map(device => device.name).join(' · ')}
      </Text> : null}
      <TextInput value={draft} onChangeText={setDraft} style={[inputStyle, { minHeight: 64 }]} multiline textAlignVertical="top"
        accessibilityLabel={t('Text or link')} placeholder={t('Text or link')} placeholderTextColor={p.ink3} />
      <View style={styles.actions}>
        <Action label={t('Select files')} onPress={choose} disabled={!!phase || targets.length === 0} />
        <Action label={t('Send')} primary onPress={() => send([{ text: draft }])} disabled={!!phase || targets.length === 0 || !draft.trim()} />
      </View>
    </View>
    {phase && <View style={styles.actions} accessibilityLiveRegion="polite">
      <ActivityIndicator color={p.accent} />
      <Text style={[typeScale.small, { color: p.ink2 }]}>{t(phase.label)}{phase.total > 0 ? ' ' + displaySize(phase.bytes) + ' / ' + displaySize(phase.total) : ''}</Text>
    </View>}
    {error ? <Text style={[typeScale.small, { color: p.danger }]} accessibilityRole="alert">{t(error)}</Text> : null}
    {notice ? <Text style={[typeScale.small, { color: p.ink2 }]} accessibilityLiveRegion="polite">{t(notice)}</Text> : null}
    {jobs.map(job => <View key={job.init.id} style={[styles.card, { backgroundColor: p.card, borderColor: p.line }]}>
      <Text style={[typeScale.settingsRow, { color: p.ink }]}>{job.name || t('Text or link')}</Text>
      <Text style={[typeScale.small, { color: p.ink2 }]}>{t('Waiting to upload')} · {job.init.targets.map(deviceName).join(' · ')}</Text>
      <View style={styles.actions}>
        <Action label={t('Retry')} disabled={!!phase} onPress={() => client && void run('Uploading…', async () => {
          await client.upload(job, progress('Uploading…'))
          setNotice('Uploaded')
        })} />
        <Action label={t('Cancel')} disabled={!!phase} onPress={() => client && void run('Cancelling…', () => client.cancel(job))} />
      </View>
    </View>)}
    {!rows.length && <Text style={[typeScale.small, { color: p.ink2 }]}>{t(loading ? 'Loading…' : 'No transfers yet')}</Text>}
  </>

  return <>
    <BackRow title={t('File Transfer')} onBack={onClose} end={<IconButton label={t('Settings')} size="md" onPress={() => setSettings(shown => !shown)}>
      <GearIcon size={18} color={p.ink2} />
    </IconButton>} />
    <FlatList data={rows} keyExtractor={row => row.item.id} ListHeaderComponent={header}
      contentContainerStyle={styles.content} refreshing={loading} onRefresh={() => { setError(''); void sync() }}
      keyboardShouldPersistTaps="handled"
      ListFooterComponent={cursor ? <Action label={t('Load older transfers')} onPress={() => void sync(cursor)} /> : undefined}
      renderItem={({ item: row }) => {
        const item = row.item
        const outgoing = item.senderId === account.deviceId
        const count = item.targets.filter(id => item.receivedBy[id]).length
        const link = openableLink(row.text)
        const expired = item.expiresAt <= Date.now()
        return <View style={[styles.card, { backgroundColor: p.card, borderColor: p.line }]}>
          <Text style={[typeScale.small, { color: p.ink2 }]}>{deviceName(item.senderId)} · {displayDate(item.committedAt)}</Text>
          {row.meta?.kind === 'text' && row.text !== undefined ? (
            <Text selectable style={[typeScale.bubble, { color: p.ink }]}>{row.text}</Text>
          ) : <Text style={[typeScale.settingsRow, { color: p.ink }]}>{row.meta?.name || t(row.error ?? 'Verify the sender to view this transfer.')}</Text>}
          {row.meta?.kind === 'file' && <Text style={[typeScale.small, { color: p.ink2 }]}>{displaySize(item.size)}</Text>}
          {outgoing ? <>
            <Text style={[typeScale.small, { color: p.ink2 }]}>{t('Received {count}/{total}', { count, total: item.targets.length })}</Text>
            <Text style={[typeScale.small, { color: p.ink2 }]}>{item.targets.map(id => deviceName(id) + ' · ' + t(item.receivedBy[id] ? 'Received' : 'Waiting to receive')).join('\n')}</Text>
          </> : <Text style={[typeScale.small, { color: p.ink2 }]}>{t(item.receivedBy[account.deviceId] || localReceipts.has(item.id) || row.text !== undefined ? 'Received' : 'Ready to receive')}</Text>}
          <Text style={[typeScale.small, { color: p.ink2 }]}>{expired ? t('Expired') : t('Expires {date}', { date: displayDate(item.expiresAt) })}</Text>
          <View style={styles.actions}>
            {row.text !== undefined && <Action label={t('Copy')} onPress={() => void Clipboard.setStringAsync(row.text!).catch(failure => setError(errorMessage(failure)))} />}
            {link && <Action label={t('Open link')} onPress={() => void Linking.openURL(link).catch(failure => setError(errorMessage(failure)))} />}
            {row.meta?.kind === 'file' && <Action label={t('Save file')} disabled={!!phase || expired} onPress={() => save(row)} />}
            {!row.meta && targetDevices.some(device => device.deviceId === item.senderId) && <Action
              label={t('Verify device')} onPress={() => selectDevice(targetDevices.find(device => device.deviceId === item.senderId)!)} />}
          </View>
        </View>
      }} />
  </>
}

const styles = StyleSheet.create({
  content: { padding: 14, gap: 12 },
  card: { padding: 12, gap: 8, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.card, marginBottom: 10 },
  input: { paddingHorizontal: 10, paddingVertical: 8, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.input, minHeight: 44 },
  actions: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { paddingHorizontal: 12, minHeight: 44, borderRadius: radius.buttonSm, justifyContent: 'center' },
})
