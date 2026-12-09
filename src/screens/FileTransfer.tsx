import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Alert, AppState, FlatList, Image, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { GodbotNative } from '../../modules/godbot-native/index.ts'
import * as Clipboard from 'expo-clipboard'
import { Directory, File } from 'expo-file-system'
import type { RelayAccountSession } from '../team/relay-account.ts'
import { TransferClient, exportTransfer, type TransferItem, type TransferJob } from '../team/transfers.ts'
import { isTransferImage, thumbnailSize } from '../team/transfer-image.ts'
import type { TransferDevice, TransferState } from '../team/transfer-directory.ts'
import type { TransferMeta } from '../team/transfer-crypto.ts'
import { t } from '../ui/i18n.ts'
import { radius, type as typeScale, useTheme } from '../ui/tokens.ts'
import { ArrowDownIcon, GearIcon } from '../ui/icons.tsx'
import { IconButton } from '../ui/buttons.tsx'
import { ImageViewer } from '../ui/image-viewer.tsx'
import { BackRow } from './manage.tsx'

interface Props {
  account: RelayAccountSession | null
  onClose: () => void
  onSignIn: () => void
}

type VisibleItem = { item: TransferItem; meta?: TransferMeta; text?: string; error?: string }
type Bytes = { label: string; bytes: number; total: number }
type Target = 'all' | string

function Action({ label, onPress, disabled, primary, selected }: { label: string; onPress: () => void; disabled?: boolean; primary?: boolean; selected?: boolean }) {
  const { p } = useTheme()
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled, selected }} disabled={disabled} onPress={onPress}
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

type ReadImage = (item: TransferItem, visible: () => boolean) => Promise<File | null>
type PreviewImage = { uri: string; name: string }

function TransferMessage({ row, outgoing, deviceName, received, showTime, busy, readImage, save, report, onPreview }: {
  row: VisibleItem; outgoing: boolean; deviceName: (id: string) => string; received: boolean; showTime: boolean; busy: boolean
  readImage: ReadImage; save: (row: VisibleItem, file?: File) => void; report: (error: string) => void
  onPreview: (image: PreviewImage) => void
}) {
  const { p } = useTheme()
  const screen = useWindowDimensions()
  const [details, setDetails] = useState(false)
  const [photo, setPhoto] = useState<{ file: File; width: number; height: number } | null>(null)
  const [previewAttempt, setPreviewAttempt] = useState(0)
  const { item, meta } = row
  const expired = item.expiresAt <= Date.now()
  const wantsPhoto = isTransferImage(meta) && !expired
  const [loadingPhoto, setLoadingPhoto] = useState(wantsPhoto)
  const latest = useRef(item)
  latest.current = item
  useEffect(() => {
    setPhoto(null)
    setLoadingPhoto(wantsPhoto)
    if (!wantsPhoto) return
    let visible = true
    void readImage(latest.current, () => visible).then(async file => {
      if (!visible || !file) return
      const { width, height } = await Image.getSize(file.uri)
      if (visible && width > 0 && height > 0) setPhoto({ file, width, height })
    }).catch(() => { /* The file card still offers the original if the image cannot be decoded. */ })
      .finally(() => { if (visible) setLoadingPhoto(false) })
    return () => { visible = false }
  }, [item.id, item.signature, wantsPhoto, readImage, previewAttempt])

  const copy = () => {
    if (!photo) return
    const result = GodbotNative?.copyTransferImage
      ? GodbotNative.copyTransferImage(photo.file.uri, meta?.name || t('File'))
      : photo.file.base64().then(data => Clipboard.setImageAsync(data))
    void result.catch(() => report('Could not copy the image.'))
  }
  const name = meta?.name || t('File')
  const imageActions = () => Alert.alert(name, undefined, [
    { text: t('Cancel'), style: 'cancel' },
    { text: t('Copy image'), onPress: copy },
    { text: t('Save image as…'), onPress: () => save(row, photo?.file) },
  ], { cancelable: true })
  const openPhoto = () => { if (photo) onPreview({ uri: photo.file.uri, name }) }
  const photoGesture = Gesture.Race(
    Gesture.Tap().numberOfTaps(2).enabled(!busy).runOnJS(true).onEnd((_, success) => {
      if (success) openPhoto()
    }),
    Gesture.LongPress().enabled(!busy).runOnJS(true).onStart(imageActions),
  )
  const link = openableLink(row.text)
  const count = item.targets.filter(id => item.receivedBy[id]).length
  const file = meta?.kind === 'file'
  const displayedPhoto = expired ? null : photo
  return <View style={styles.messageRow}>
    {showTime && <Text style={[styles.time, typeScale.caption, { color: p.ink2 }]}>{displayDate(item.committedAt)}</Text>}
    <View style={[styles.message, outgoing ? styles.outgoing : styles.incoming]}>
      <Text style={[typeScale.caption, { color: p.ink2 }]}>{deviceName(item.senderId)}</Text>
      {displayedPhoto ? <GestureDetector gesture={photoGesture}>
        <View accessible accessibilityRole="imagebutton" accessibilityLabel={name} accessibilityState={{ disabled: busy }}
          accessibilityActions={[{ name: 'activate', label: t('Enlarge image') }, { name: 'longpress', label: t('Image actions') }]}
          onAccessibilityAction={({ nativeEvent }) => {
            if (busy) return
            if (nativeEvent.actionName === 'activate') openPhoto()
            if (nativeEvent.actionName === 'longpress') imageActions()
          }}>
          <Image source={{ uri: displayedPhoto.file.uri }} resizeMode="contain" resizeMethod="resize" onError={() => setPhoto(null)}
            style={[styles.photo, thumbnailSize(displayedPhoto.width, displayedPhoto.height, screen.width)]} />
        </View>
      </GestureDetector> : <View style={[styles.bubble, { backgroundColor: outgoing ? '#58d995' : p.bubble }]}>
        {row.text !== undefined ? <Text selectable style={[typeScale.bubble, { color: outgoing ? '#102c20' : p.ink }]}>{row.text}</Text>
          : <Text style={[typeScale.settingsRow, { color: outgoing ? '#102c20' : p.ink }]}>{meta?.name || t(row.error ?? 'The transfer could not be verified.')}</Text>}
        {file && <Text style={[typeScale.caption, { color: outgoing ? '#214b36' : p.ink2 }]}>{displaySize(item.size)}</Text>}
        {wantsPhoto && !loadingPhoto && <Action label={t('Retry image preview')} disabled={busy} onPress={() => {
          setLoadingPhoto(true)
          setPreviewAttempt(attempt => attempt + 1)
        }} />}
        {file && <Action label={t(loadingPhoto ? 'Downloading…' : 'Save file')} disabled={loadingPhoto || busy || expired} onPress={() => save(row)} />}
      </View>}
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: details }} hitSlop={4} onPress={() => setDetails(!details)}>
        <Text style={[typeScale.caption, { color: p.ink2 }]}>
          {outgoing ? t('Received {count}/{total}', { count, total: item.targets.length }) : t(received || photo ? 'Received' : 'Ready to receive')} {details ? '▴' : '▾'}
        </Text>
      </Pressable>
      {details && <View style={styles.messageDetails}>
        {outgoing && <Text style={[typeScale.small, { color: p.ink2 }]}>{item.targets.map(id => deviceName(id) + ' · ' + t(item.receivedBy[id] ? 'Received' : 'Waiting to receive')).join('\n')}</Text>}
        <Text style={[typeScale.caption, { color: p.ink2 }]}>{expired ? t('Expired') : t('Expires {date}', { date: displayDate(item.expiresAt) })}</Text>
        {row.text !== undefined && <Action label={t('Copy')} onPress={() => void Clipboard.setStringAsync(row.text!).catch(failure => report(errorMessage(failure)))} />}
      </View>}
      {link && <Action label={t('Open link')} onPress={() => void Linking.openURL(link).catch(failure => report(errorMessage(failure)))} />}
    </View>
  </View>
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
  const [available, setAvailable] = useState<TransferDevice[]>([])
  const [target, setTarget] = useState<Target | null>(null)
  const [rows, setRows] = useState<VisibleItem[]>([])
  const [localReceipts, setLocalReceipts] = useState<Set<string>>(() => new Set())
  const [jobs, setJobs] = useState<TransferJob[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [settings, setSettings] = useState(false)
  const [retention, setRetention] = useState('')
  const [loading, setLoading] = useState(true)
  const [phase, setPhase] = useState<Bytes | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [preview, setPreview] = useState<PreviewImage | null>(null)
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
        const usable = await Promise.all(peers.map(device => client.isAvailable(device.deviceId)))
        if (!alive.current) return
        const ready = peers.filter((_, index) => usable[index])
        setAvailable(ready)
        if (ready.length === 1) setTarget(previous => previous ?? ready[0].deviceId)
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
          if (!meta) { items.push({ item, error: 'The transfer sender is unavailable on this account.' }); continue }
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
  const targets = target === 'all' ? available : available.filter(device => device.deviceId === target)
  const draft = target ? drafts[target] ?? '' : ''
  const deviceName = (id: string) => state?.devices.find(device => device.deviceId === id)?.name || shortDevice(id)
  const send = (sources: ({ file: File } | { text: string })[]) => {
    if (!client || targets.length === 0 || sources.length === 0) return
    void run('Preparing transfer…', async () => {
      let failure: unknown
      for (const source of sources) {
        try {
          const job = await client.stage(source, targets.map(device => device.deviceId), progress('Preparing transfer…'))
          if ('text' in source && target) setDrafts(current => current[target] === source.text ? { ...current, [target]: '' } : current)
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
  // FlatList may mount several images at once. Keep decryption ordered and skip rows scrolled away before their turn.
  const photoQueue = useRef(Promise.resolve())
  const readImage: ReadImage = useCallback((item, visible) => {
    const next = photoQueue.current.then(() => client && visible() ? client.receive(item) : null)
    photoQueue.current = next.then(() => {}, () => {})
    return next
  }, [client])
  const save = (row: VisibleItem, receivedFile?: File) => {
    const meta = row.meta
    if (!client || !meta) return
    void run('Downloading…', async () => {
      const file = receivedFile ?? await client.receive(row.item, progress('Downloading…'))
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
  const conversation = rows.filter(({ item }) => !target || target === 'all' ||
    item.senderId === target || (item.senderId === account.deviceId && item.targets.includes(target)))
  const transferJobs = jobs.filter(job => !target || target === 'all' || job.init.targets.includes(target))
  const pending = transferJobs.length ? <>
    {transferJobs.map(job => <View key={job.init.id} style={[styles.card, styles.outgoing, { backgroundColor: p.card, borderColor: p.line }]}>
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
  </> : undefined

  return <>
    <BackRow title={t('File Transfer')} onBack={onClose} end={<IconButton label={t('Settings')} size="md" onPress={() => setSettings(shown => !shown)}>
      <GearIcon size={18} color={p.ink2} />
    </IconButton>} />
    {settings && <View style={[styles.settings, { backgroundColor: p.sidebar }]}>
      <Text style={[typeScale.settingsRow, { color: p.ink }]}>{t('Retention in days')}</Text>
      <TextInput value={retention} onChangeText={setRetention} style={inputStyle} keyboardType="number-pad"
        accessibilityLabel={t('Retention in days')} placeholder={String(state?.retentionDays ?? 7)} placeholderTextColor={p.ink3} />
      <Action label={t('Save retention')} disabled={!state || !client || !!phase || !/^\d+$/.test(retention)}
        onPress={() => client && void run('Saving…', async () => { await client.retention(Number(retention)); setRetention(''); setNotice('Retention saved') })} />
    </View>}
    {available.length > 0 && <ScrollView horizontal keyboardShouldPersistTaps="handled" style={styles.deviceStrip} contentContainerStyle={styles.devices}>
      <Action label={t('All devices')} onPress={() => setTarget('all')} selected={target === 'all'} primary={target === 'all'} />
      {available.map(device => <Action key={device.deviceId} label={device.name} onPress={() => setTarget(device.deviceId)}
        selected={target === device.deviceId} primary={target === device.deviceId} />)}
    </ScrollView>}
    <FlatList inverted style={styles.timeline} data={conversation} keyExtractor={row => row.item.id} ListHeaderComponent={pending}
      contentContainerStyle={styles.content} refreshing={loading} onRefresh={() => { setError(''); void sync() }}
      keyboardShouldPersistTaps="handled"
      ListEmptyComponent={!pending ? <Text style={[typeScale.small, { color: p.ink2 }]}>{t(loading ? 'Loading…' : 'No transfers yet')}</Text> : undefined}
      ListFooterComponent={cursor ? <Action label={t('Load older transfers')} onPress={() => void sync(cursor)} /> : undefined}
      renderItem={({ item: row, index }) => {
        const previous = conversation[index + 1]?.item
        const showTime = !previous || row.item.committedAt - previous.committedAt >= 5 * 60_000 ||
          new Date(previous.committedAt).toDateString() !== new Date(row.item.committedAt).toDateString()
        return <TransferMessage row={row} outgoing={row.item.senderId === account.deviceId} deviceName={deviceName}
          received={!!row.item.receivedBy[account.deviceId] || localReceipts.has(row.item.id) || row.text !== undefined}
          showTime={showTime} busy={!!phase} readImage={readImage} save={save} report={setError} onPreview={setPreview} />
      }} />
    {preview && <ImageViewer uri={preview.uri} label={preview.name} onClose={() => setPreview(null)} />}
    <View style={[styles.composer, { backgroundColor: p.main, borderColor: p.line }]}>
      {state && targets.length === 0 && <Text style={[typeScale.small, { color: p.ink2 }]}>
        {t(available.length ? 'Choose a device to send a message or file.' : state.devices.length > 1
          ? 'The device keys have changed.' : 'Sign in to the same relay account on another device.')}
      </Text>}
      {phase && <View style={styles.actions} accessibilityLiveRegion="polite">
        <ActivityIndicator color={p.accent} />
        <Text style={[typeScale.small, { color: p.ink2 }]}>{t(phase.label)}{phase.total > 0 ? ' ' + displaySize(phase.bytes) + ' / ' + displaySize(phase.total) : ''}</Text>
      </View>}
      {error ? <Text style={[typeScale.small, { color: p.danger }]} accessibilityRole="alert">{t(error)}</Text> : null}
      {notice ? <Text style={[typeScale.small, { color: p.ink2 }]} accessibilityLiveRegion="polite">{t(notice)}</Text> : null}
      <View style={styles.composerRow}>
        <Action label={t('Select files')} onPress={choose} disabled={!!phase || targets.length === 0} />
        <TextInput value={draft} onChangeText={value => { if (target) setDrafts(current => ({ ...current, [target]: value })) }}
          editable={targets.length > 0} style={[inputStyle, styles.draft]} multiline
          accessibilityLabel={t('Text or link')} placeholder={t('Text or link')} placeholderTextColor={p.ink3} />
        <Action label={t('Send')} primary onPress={() => send([{ text: draft }])} disabled={!!phase || targets.length === 0 || !draft.trim()} />
      </View>
    </View>
  </>
}

const styles = StyleSheet.create({
  content: { padding: 14, gap: 12 },
  card: { padding: 12, gap: 8, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.card, marginBottom: 10 },
  messageRow: { gap: 8, paddingBottom: 10 },
  time: { alignSelf: 'center', marginVertical: 6 },
  message: { gap: 4 },
  bubble: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, gap: 4 },
  photo: { borderRadius: 9 },
  messageDetails: { gap: 4 },
  incoming: { alignSelf: 'flex-start', alignItems: 'flex-start', maxWidth: '86%' },
  outgoing: { alignSelf: 'flex-end', alignItems: 'flex-end', maxWidth: '86%' },
  deviceStrip: { flexGrow: 0 },
  devices: { paddingHorizontal: 14, paddingVertical: 8, gap: 8 },
  settings: { padding: 14, gap: 8 },
  timeline: { flex: 1 },
  composer: { paddingHorizontal: 14, paddingVertical: 10, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  composerRow: { gap: 8, flexDirection: 'row', alignItems: 'flex-end' },
  draft: { flex: 1, maxHeight: 120 },
  input: { paddingHorizontal: 10, paddingVertical: 8, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.input, minHeight: 44 },
  actions: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { paddingHorizontal: 12, minHeight: 44, borderRadius: radius.buttonSm, justifyContent: 'center' },
})
