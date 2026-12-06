// Modified for Godbot. See NOTICE.
import { Children, Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { useIsFocused } from '@react-navigation/native'
import { Linking, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { confirmDanger, Sheet, SheetHeader, useInSheet } from '../nav/sheet.tsx'
import * as Clipboard from 'expo-clipboard'
import { connectorActionOf, connectorRows, type ConnectorPending, type ConnectorRow } from '../team/connectors.ts'
import { capabilityStatusFor, capabilityStatusText, unapprovedCapabilitiesFor } from '../team/capabilities.ts'
import { useTeam } from '../team/context.tsx'
import { keyEditable, keyOutside, keyState, type ProviderKey } from '../team/provider-key.ts'
import { useAppUpdate, type AppUpdateCheck } from '../team/app-update-context.tsx'
import { currentVersionName, useAppUpdateDownload, type AppUpdateDownload } from '../team/app-update-run.ts'
import { activeWorkText, canInstall, pluginUpdateText, restartReadback, type PendingRestart, UPDATE_MODES, waitingText, type PluginUpdate, type UpdateMode } from '../team/plugin-update.ts'
import { debugPush } from '../team/push-receive.ts'
import { hostText, t } from '../ui/i18n.ts'
import { ChevronLeftIcon, ChevronRightIcon } from '../ui/icons.tsx'
import { radius, shadow, type as typeScale, useTheme } from '../ui/tokens.ts'

export function Screen({ children }: { children: React.ReactNode }) {
  const { p } = useTheme()
  const insets = useSafeAreaInsets()
  const inSheet = useInSheet()
  return <View style={{ flex: 1, backgroundColor: p.main, paddingTop: inSheet ? 0 : insets.top }}>{children}</View>
}
export function Back({ title, onBack }: { title: string; onBack: () => void }) {
  const { p } = useTheme()
  return (
    <View style={styles.backRow}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('Back')} onPress={onBack} hitSlop={8} style={styles.backBtn}><ChevronLeftIcon size={20} color={p.ink2} /></Pressable>
      <Text style={[typeScale.rowName, { color: p.ink, flex: 1, textAlign: 'center' }]}>{title}</Text>
      <View style={styles.backBtn} />
    </View>
  )
}
export function Section({ label, children }: { label: string; children: React.ReactNode }) {
  const { p } = useTheme()
  const items = Children.toArray(children).filter(Boolean)
  return (
    <View style={{ marginTop: 16 }}>
      <Text style={[typeScale.caption, { color: p.ink3, paddingHorizontal: 18, marginBottom: 6, fontSize: 11 }]}>{label}</Text>
      <View style={[styles.card, { backgroundColor: p.card, borderColor: p.line }]}>
        {items.map((child, i) => (
          <Fragment key={i}>
            {i > 0 ? <View style={[styles.divider, { backgroundColor: p.line }]} /> : null}
            {child}
          </Fragment>
        ))}
      </View>
    </View>
  )
}
export function Row({ label, hint, value, onPress, onLongPress, end, expanded }: { label: string; hint?: string; value?: string; onPress?: () => void; onLongPress?: () => void; end?: React.ReactNode; expanded?: boolean }) {
  const { p } = useTheme()
  const body = (
    <View style={styles.row}>
      <View style={{ flex: 1, minWidth: 96 }}>
        <Text style={[typeScale.settingsRow, { color: p.ink }]}>{label}</Text>
        {hint ? <Text style={[typeScale.small, { color: p.ink3, marginTop: 2 }]}>{hint}</Text> : null}
      </View>
      {value !== undefined ? <Text style={[typeScale.settingsRow, { color: p.ink2, flexShrink: 1, maxWidth: '54%', textAlign: 'right' }]} numberOfLines={1}>{value}</Text> : null}
      {end}
      {onPress ? <View style={{ flexShrink: 0, transform: [{ rotate: expanded ? '90deg' : '0deg' }] }}><ChevronRightIcon size={16} color={p.ink3} /></View> : null}
    </View>
  )
  return onPress || onLongPress ? <Pressable accessibilityRole="button"
    accessibilityState={expanded === undefined ? undefined : { expanded }}
    accessibilityLabel={expanded === undefined ? label : [label, value, hint].filter(Boolean).join(', ')}
    onPress={onPress} onLongPress={onLongPress} style={({ pressed }) => pressed ? { backgroundColor: p.hover } : null}>{body}</Pressable> : body
}

// ------------------------------------------------------------ Providers

interface ProviderItem { id: string; name: string; key?: ProviderKey | null; models: { name?: string; id?: string }[]; removable?: boolean; error?: string }
interface ProvidersView { available?: boolean; providers: ProviderItem[]; addable?: { id: string; name: string }[]; protocols?: string[] }

const keyLabel = (key: ProviderKey | null | undefined) => {
  switch (keyState(key)) {
    case 'missing': return t('Needs an API key')
    case 'set': return t('Key set')
    case 'outside': return t('Key set outside Godbot')
    default: return null
  }
}

// A field whose label stays above it once it has a value; the placeholder alone
// would leave a filled form with no way to tell its fields apart.
export function LabeledInput({ label, ...props }: React.ComponentProps<typeof TextInput> & { label: string }) {
  const { p } = useTheme()
  return (
    <View>
      {props.value ? <Text style={[typeScale.small, { color: p.ink3, marginBottom: 2, marginLeft: 2 }]}>{label}</Text> : null}
      <TextInput placeholder={label} {...props} />
    </View>
  )
}

export function Providers({ navigation }: any) {
  const { p } = useTheme()
  const { call, online } = useTeam()
  const [view, setView] = useState<ProvidersView | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [mode, setMode] = useState<'known' | 'custom'>('known')
  const [key, setKey] = useState('')
  const [draft, setDraft] = useState({ provider: '', name: '', baseURL: '', api: '', key: '', typed: '' })
  const [found, setFound] = useState<{ id: string; name?: string }[] | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [confirm, setConfirm] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const load = () => {
    setLoading(true)
    setLoadError(null)
    void call('providers').then(
      v => { setView(v as ProvidersView); setLoadError(null) },
      (f: { message?: string }) => { setLoadError(f?.message ?? String(f)) },
    ).finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [])
  useEffect(() => { if (online && view === null) load() }, [online])
  const apply = (task: Promise<unknown>, after?: () => void) => task.then(() => { setError(null); after?.() }, (f: { code?: string; message?: string }) => { if (f?.code !== 'unlock/canceled') setError(f?.message ?? String(f)) })
  const saveKey = (id: string) => { if (key === '') return; const next = key; setKey(''); void apply(call('provider-key', { provider: id, value: next }), () => { setSaved(id); load() }) }
  const typed = draft.typed.split(/[\s,]+/).map(s => s.trim()).filter(Boolean)
  const models = [...(found ?? []).filter(m => picked.includes(m.id)), ...typed.filter(id => !picked.includes(id)).map(id => ({ id }))]
  const ready = draft.provider.trim() !== '' && draft.baseURL.trim() !== '' && models.length > 0
  const discover = () => {
    if (draft.baseURL.trim() === '') return
    void call('provider-models', { baseURL: draft.baseURL, api: draft.api || (view?.protocols ?? [])[0], key: draft.key })
      .then(value => {
        setError(null)
        const raw = Array.isArray(value) ? value : Array.isArray((value as { models?: unknown })?.models) ? (value as { models: unknown[] }).models : []
        const list = raw
          .map((entry: unknown) => (typeof entry === 'string' ? { id: entry } : entry as { id?: string; name?: string }))
          .filter((entry): entry is { id: string; name?: string } => typeof entry?.id === 'string' && entry.id !== '')
        setFound(list)
        setPicked(list.map(m => m.id))
      }, (f: { code?: string; message?: string }) => {
        if (f?.code !== 'unlock/canceled') setError(f?.message ?? String(f))
      })
  }
  const addKnown = () => { if (draft.provider === '') return; void apply(call('provider-add', { provider: draft.provider, key: draft.key }), () => { setAdding(false); setDraft(d => ({ ...d, provider: '', key: '' })); load() }) }
  const addCustom = () => { if (!ready) return; void apply(call('provider-add', { custom: true, provider: draft.provider.trim(), name: draft.name, baseURL: draft.baseURL, api: draft.api || (view?.protocols ?? [])[0], key: draft.key, models }), () => { setAdding(false); setFound(null); setPicked([]); setDraft({ provider: '', name: '', baseURL: '', api: '', key: '', typed: '' }); load() }) }
  return (
    <Screen>
      <Back title={t('Model providers')} onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        {view?.available === false ? <Text style={[typeScale.small, { color: p.ink3, margin: 18 }]}>{t('This DSH cannot set up model providers.')}</Text> : null}
        {error ? <Text style={[typeScale.small, { color: p.danger, margin: 18 }]}>{error}</Text> : null}
        {view === null && loadError !== null ? (
          <View style={{ margin: 18, gap: 10 }}>
            <Text style={[typeScale.small, { color: p.danger }]}>{loadError}</Text>
            <Pressable accessibilityRole="button" onPress={load} style={[styles.smallBtn, { backgroundColor: p.accent, alignSelf: 'flex-start' }]}>
              <Text style={{ color: p.accentInk, fontSize: 14, fontWeight: '600' }}>{t('Try again')}</Text>
            </Pressable>
          </View>
        ) : view === null && loading ? (
          <Section label={t('Model providers')}>
            <Row label={t('Connecting…')} />
          </Section>
        ) : (
        <Fragment>
        <Section label={t('Model providers · {count}', { count: view?.providers?.length ?? 0 })}>
          {(view?.providers ?? []).map(provider => (
            <View key={provider.id}>
              <Pressable accessibilityRole="button" onPress={() => setOpen(open === provider.id ? null : provider.id)} style={styles.row}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[typeScale.settingsRow, { color: p.ink }]}>{provider.name}</Text>
                  {keyLabel(provider.key) !== null ? <Text style={[typeScale.small, { color: keyState(provider.key) === 'missing' ? p.danger : p.ink3, marginTop: 2 }]}>{keyLabel(provider.key)}</Text> : null}
                  {provider.error ? <Text style={[typeScale.small, { color: p.danger, marginTop: 2 }]}>{provider.error}</Text> : null}
                </View>
                <Text style={[typeScale.settingsRow, { color: p.ink2, flexShrink: 0 }]}>{provider.models.length === 0 ? t('No models') : t('{count} models', { count: provider.models.length })}</Text>
                <View style={{ flexShrink: 0 }}><ChevronRightIcon size={16} color={p.ink3} /></View>
              </Pressable>
              {open === provider.id ? (
                <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.line }}>
                  {keyEditable(provider.key) && provider.key ? (
                    <View style={{ paddingHorizontal: 16, paddingVertical: 10 }}>
                      <Text style={[typeScale.small, { color: p.ink3, marginBottom: 6 }]}>{provider.key.configured ? t('Replace the API key') : t('API key')}</Text>
                      <TextInput style={[typeScale.settingsRow, { color: p.ink, borderWidth: 1, borderColor: p.line, borderRadius: 10, paddingHorizontal: 12, minHeight: 40, paddingVertical: 6 }]} value={key} onChangeText={setKey} placeholder={t('{provider} API key', { provider: provider.name })} placeholderTextColor={p.ink3} autoCapitalize="none" autoCorrect={false} secureTextEntry />
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                        {provider.key.configured ? (
                          <Pressable accessibilityRole="button" onPress={() => void apply(call('provider-key', { provider: provider.id, value: null }), load)} style={[styles.smallBtn, { backgroundColor: p.hover }]}>
                            <Text style={{ color: p.danger, fontSize: 14 }}>{t('Remove key')}</Text>
                          </Pressable>
                        ) : null}
                        <Pressable accessibilityRole="button" disabled={key === ''} onPress={() => saveKey(provider.id)} style={[styles.smallBtn, { backgroundColor: p.accent, opacity: key === '' ? 0.4 : 1 }]}>
                          <Text style={{ color: p.accentInk, fontSize: 14, fontWeight: '600' }}>{t('Save')}</Text>
                        </Pressable>
                      </View>
                      {saved === provider.id ? <Text style={[typeScale.small, { color: p.accent, marginTop: 6 }]}>{t('Saved.')}</Text> : null}
                    </View>
                  ) : keyOutside(provider.key) ? <Text style={[typeScale.small, { color: p.ink3, paddingHorizontal: 16, paddingVertical: 8 }]}>{t('This key comes from outside Godbot, such as an environment variable, and cannot be changed here.')}</Text> : null}
                  {provider.models.length > 0 ? (
                    <View style={{ paddingHorizontal: 16, paddingBottom: 10 }}>
                      <Text style={[typeScale.small, { color: p.ink3, marginBottom: 4 }]}>{t('Models')}</Text>
                      <Text style={[typeScale.small, { color: p.ink2 }]}>{provider.models.slice(0, 4).map(m => m.name ?? m.id).join(' · ')}{provider.models.length > 4 ? t(' and {count} more', { count: provider.models.length - 4 }) : ''}</Text>
                    </View>
                  ) : null}
                  {provider.removable === true ? (
                    confirm === provider.id ? (
                      <View style={[styles.row, { justifyContent: 'flex-end', gap: 12 }]}>
                        <Text style={[typeScale.small, { color: p.ink2, flex: 1 }]}>{t('Remove {name}? Bots on its models need another model.', { name: provider.name })}</Text>
                        <Pressable onPress={() => setConfirm(null)}><Text style={{ color: p.ink2, fontSize: 14 }}>{t('Keep')}</Text></Pressable>
                        <Pressable onPress={() => { setConfirm(null); void apply(call('provider-remove', { provider: provider.id }), load) }}><Text style={{ color: p.danger, fontSize: 14, fontWeight: '600' }}>{t('Remove')}</Text></Pressable>
                      </View>
                    ) : <Row label={t('Remove provider')} onPress={() => setConfirm(provider.id)} />
                  ) : null}
                </View>
              ) : null}
            </View>
          ))}
        </Section>
        {adding ? (
          <Section label={t('Add a provider')}>
            <View style={{ paddingHorizontal: 16, paddingVertical: 10 }}>
              <View style={[styles.segRow, { borderColor: p.line }]}>
                {[['known', 'Known provider'], ['custom', 'Custom API']].map(([id, label]) => (
                  <Pressable key={id} onPress={() => setMode(id as 'known' | 'custom')} style={[styles.seg, mode === id ? { backgroundColor: p.accent } : null]}>
                    <Text style={[typeScale.caption, { color: mode === id ? p.accentInk : p.ink2, fontWeight: '500' }]}>{t(label)}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
            {mode === 'known' ? (
              <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                  {(view?.addable ?? []).map(option => (
                    <Pressable key={option.id} onPress={() => setDraft(d => ({ ...d, provider: option.id }))} style={[styles.smallBtn, { backgroundColor: draft.provider === option.id ? p.accent : p.hover }]}>
                      <Text style={{ color: draft.provider === option.id ? p.accentInk : p.ink2, fontSize: 14 }}>{option.name}</Text>
                    </Pressable>
                  ))}
                </View>
                <LabeledInput label={t('API key')} style={[typeScale.settingsRow, { color: p.ink, borderWidth: 1, borderColor: p.line, borderRadius: 10, paddingHorizontal: 12, height: 40, marginBottom: 8 }]} value={draft.key} onChangeText={v => setDraft(d => ({ ...d, key: v }))} placeholder={t('API key')} placeholderTextColor={p.ink3} autoCapitalize="none" autoCorrect={false} secureTextEntry />
                <View style={{ flexDirection: 'row', gap: 12, justifyContent: 'flex-end' }}>
                  <Pressable onPress={() => setAdding(false)}><Text style={{ color: p.ink2 }}>{t('Cancel')}</Text></Pressable>
                  <Pressable disabled={draft.provider === ''} onPress={addKnown}><Text style={{ color: draft.provider === '' ? p.ink3 : p.accent, fontWeight: '600' }}>{t('Add')}</Text></Pressable>
                </View>
              </View>
            ) : (
              <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
                <LabeledInput label={t('Provider name')} style={[typeScale.settingsRow, { color: p.ink, borderWidth: 1, borderColor: p.line, borderRadius: 10, paddingHorizontal: 12, height: 40, marginBottom: 6 }]} value={draft.name} onChangeText={v => setDraft(d => ({ ...d, name: v }))} placeholder={t('Provider name')} placeholderTextColor={p.ink3} autoCapitalize="none" />
                <LabeledInput label={t('API base URL')} style={[typeScale.settingsRow, { color: p.ink, borderWidth: 1, borderColor: p.line, borderRadius: 10, paddingHorizontal: 12, height: 40, marginBottom: 6 }]} value={draft.baseURL} onChangeText={v => setDraft(d => ({ ...d, baseURL: v }))} placeholder={t('API base URL')} placeholderTextColor={p.ink3} autoCapitalize="none" autoCorrect={false} />
                <LabeledInput label={t('Provider id')} style={[typeScale.settingsRow, { color: p.ink, borderWidth: 1, borderColor: p.line, borderRadius: 10, paddingHorizontal: 12, height: 40, marginBottom: 6 }]} value={draft.provider} onChangeText={v => setDraft(d => ({ ...d, provider: v }))} placeholder={t('Provider id')} placeholderTextColor={p.ink3} autoCapitalize="none" />
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 6 }}>
                  <TextInput style={[typeScale.settingsRow, { color: p.ink, flex: 1, minWidth: 160, borderWidth: 1, borderColor: p.line, borderRadius: 10, paddingHorizontal: 12, minHeight: 40, paddingVertical: 6 }]} value={draft.key} onChangeText={v => setDraft(d => ({ ...d, key: v }))} placeholder={t('API key')} placeholderTextColor={p.ink3} autoCapitalize="none" autoCorrect={false} secureTextEntry />
                  <Pressable accessibilityRole="button" disabled={draft.baseURL.trim() === ''} onPress={discover} style={[styles.smallBtn, { backgroundColor: p.hover, opacity: draft.baseURL.trim() === '' ? 0.4 : 1 }]}>
                    <Text style={{ color: p.ink, fontSize: 14 }}>{t('Find models')}</Text>
                  </Pressable>
                </View>
                {found !== null ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 6 }}>
                    {found.map(model => (
                      <Pressable key={model.id} onPress={() => setPicked(list => list.includes(model.id) ? list.filter(i => i !== model.id) : [...list, model.id])}
                        style={[styles.smallBtn, { backgroundColor: picked.includes(model.id) ? p.accent : p.hover }]}>
                        <Text style={{ color: picked.includes(model.id) ? p.accentInk : p.ink2, fontSize: 14 }}>{model.name ?? model.id}</Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}
                <LabeledInput label={t('Or type model ids, comma separated')} style={[typeScale.settingsRow, { color: p.ink, borderWidth: 1, borderColor: p.line, borderRadius: 10, paddingHorizontal: 12, height: 40, marginBottom: 8 }]} value={draft.typed} onChangeText={v => setDraft(d => ({ ...d, typed: v }))} placeholder={t('Or type model ids, comma separated')} placeholderTextColor={p.ink3} autoCapitalize="none" />
                <View style={{ flexDirection: 'row', gap: 12, justifyContent: 'flex-end' }}>
                  <Pressable onPress={() => setAdding(false)}><Text style={{ color: p.ink2 }}>{t('Cancel')}</Text></Pressable>
                  <Pressable disabled={!ready} onPress={addCustom}><Text style={{ color: !ready ? p.ink3 : p.accent, fontWeight: '600' }}>{t('Add')}</Text></Pressable>
                </View>
              </View>
            )}
          </Section>
        ) : (
          <View style={{ paddingHorizontal: 18, marginTop: 14 }}>
            <Pressable accessibilityRole="button" onPress={() => setAdding(true)} style={({ pressed }) => [styles.cta, { backgroundColor: p.hover, opacity: pressed ? 0.85 : 1 }]}>
              <Text style={[typeScale.settingsRow, { color: p.ink }]}>{t('Add a provider')}</Text>
            </Pressable>
          </View>
        )}
        </Fragment>
        )}
      </ScrollView>
    </Screen>
  )
}

// ------------------------------------------------------------ Connectors / Capabilities / Usage / Location / Updates / About

const CONNECTOR_ABOUT: Record<string, string> = { github: 'Repositories, issues, and pull requests' }
const TOKEN_URLS: Record<string, string> = { github: 'https://github.com/settings/personal-access-tokens/new' }

const connectorStatus = (item: ConnectorRow) => {
  if (item.state === 'connecting') return item.pending ? t('Waiting for sign-in…') : t('Connecting…')
  if (item.state === 'needs-sign-in') return t('Sign in again')
  if (item.state === 'needs-client') return t('This service needs an app client ID')
  if (item.state === 'error') return t('Could not connect: {error}', { error: item.error ?? '' })
  if (item.state === 'ready') {
    const who = item.account ? t('Connected as {account}', { account: item.account }) : t('Connected')
    return item.tools && item.tools > 0 ? `${who} · ${t('{count} tools', { count: item.tools })}` : who
  }
  const about = item.about ?? CONNECTOR_ABOUT[item.id]
  return about !== undefined ? t(about) : ''
}

export function Connectors({ navigation, route }: any) {
  const { p } = useTheme()
  const { team, call } = useTeam()
  const focusId = typeof route?.params?.focusId === 'string' ? route.params.focusId : null
  const focusedRef = useRef<string | null>(null)
  const [form, setForm] = useState<{ id: string; mode: 'key' | 'token' } | null>(null)
  const [token, setToken] = useState('')
  const [pastingId, setPastingId] = useState<string | null>(null)
  const [callbackInput, setCallbackInput] = useState('')
  const [clientDrafts, setClientDrafts] = useState<Record<string, { id: string; secret: string }>>({})
  const [copiedCode, setCopiedCode] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const rawConnectors = connectorRows(team?.connectors)
  const focused = focusId !== null ? rawConnectors.find(r => r.id === focusId) : undefined
  const connectors = focused !== undefined ? [focused, ...rawConnectors.filter(r => r.id !== focusId)] : rawConnectors

  useEffect(() => {
    if (focusId === null || focusedRef.current === focusId || focused === undefined) return
    focusedRef.current = focusId
    if (focused.state === 'off' || focused.state === 'needs-sign-in') {
      const action = connectorActionOf(focused)
      if (action === 'key-form' || action === 'token-form') {
        setToken('')
        setForm({ id: focused.id, mode: action === 'key-form' ? 'key' : 'token' })
      }
    }
  }, [focusId, focused])

  const openPending = (pending?: ConnectorPending) => {
    if (pending?.kind === 'browser' && pending.url) {
      void Linking.openURL(pending.url)
    } else if (pending?.kind === 'device' && pending.verificationUri) {
      if (pending.userCode) void Clipboard.setStringAsync(pending.userCode).then(() => setCopiedCode(pending.userCode!))
      void Linking.openURL(pending.verificationUri)
    }
  }
  const pendingFromView = (view: unknown, id: string) => connectorRows(view).find(row => row.id === id)?.pending
  const run = (id: string, task: Promise<unknown>, after?: (value: unknown) => void) => {
    setBusy(id)
    return task.then(value => { setError(null); after?.(value) }, (f: { code?: string; message?: string }) => { if (f?.code !== 'unlock/canceled') setError(f?.message ?? String(f)) }).finally(() => setBusy(null))
  }
  const connect = (item: ConnectorRow) => {
    const action = connectorActionOf(item)
    if (action === 'connect-now') {
      void run(item.id, call('connector-connect', { id: item.id }))
    } else if (action === 'oauth-signin') {
      void run(item.id, call('connector-connect', { id: item.id }), view => { setForm(null); openPending(pendingFromView(view, item.id)) })
    } else {
      setToken('')
      setForm({ id: item.id, mode: action === 'key-form' ? 'key' : 'token' })
    }
  }

  return (
    <Screen><Back title={t('Connectors')} onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        {error ? <Text style={[typeScale.small, { color: p.danger, margin: 18 }]}>{error}</Text> : null}
        <Section label={t('Connectors')}>
          {connectors.map(item => {
            const on = item.state !== 'off' && item.state !== 'needs-client'
            const pending = item.pending
            const hasPending = pending?.kind === 'browser' || pending?.kind === 'device'
            const showingForm = form?.id === item.id
            const disabled = busy === item.id
            const draft = clientDrafts[item.id] ?? { id: '', secret: '' }
            const setDraft = (patch: Partial<{ id: string; secret: string }>) =>
              setClientDrafts(prev => ({ ...prev, [item.id]: { ...(prev[item.id] ?? { id: '', secret: '' }), ...patch } }))
            const disconnectLabel = item.custom !== undefined ? t('Remove') : t('Disconnect')
            return (
              <View key={item.id} style={item.id === focusId ? { backgroundColor: p.hover } : undefined}>
                <View style={styles.row}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[typeScale.settingsRow, { color: p.ink }]}>{item.name}</Text>
                    <Text style={[typeScale.small, { color: item.state === 'error' ? p.danger : p.ink3, marginTop: 2 }]}>{connectorStatus(item)}</Text>
                  </View>
                  {hasPending || showingForm ? null
                    : item.state === 'needs-sign-in' ? (
                      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
                        <Pressable disabled={disabled} onPress={() => connect(item)}>
                          <Text style={{ color: p.accent }}>{t('Sign in again')}</Text>
                        </Pressable>
                        <Pressable disabled={disabled} onPress={() => void run(item.id, call('connector-disconnect', { id: item.id }))}>
                          <Text style={{ color: p.ink2 }}>{disconnectLabel}</Text>
                        </Pressable>
                      </View>
                    ) : item.state === 'error' ? (
                      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
                        <Pressable disabled={disabled} onPress={() => void run(item.id, call('connector-retry', { id: item.id }))}>
                          <Text style={{ color: p.accent }}>{t('Try again')}</Text>
                        </Pressable>
                        <Pressable disabled={disabled} onPress={() => void run(item.id, call('connector-disconnect', { id: item.id }))}>
                          <Text style={{ color: p.ink2 }}>{disconnectLabel}</Text>
                        </Pressable>
                      </View>
                    ) : on ? (
                      <Pressable disabled={disabled} onPress={() => void run(item.id, call('connector-disconnect', { id: item.id }))}>
                        <Text style={{ color: p.ink2 }}>{disconnectLabel}</Text>
                      </Pressable>
                    ) : (
                      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
                        {item.auth?.kind === 'oauth' && item.auth.token === true && item.auth.client?.id ? (
                          <Pressable disabled={disabled} onPress={() => { setToken(''); setForm({ id: item.id, mode: 'token' }) }}>
                            <Text style={[typeScale.small, { color: p.accent }]}>{t('Use a token instead')}</Text>
                          </Pressable>
                        ) : null}
                        <Pressable disabled={disabled} onPress={() => connect(item)}>
                          <Text style={{ color: p.accent, fontWeight: '600' }}>{disabled ? t('Connecting…') : t('Connect')}</Text>
                        </Pressable>
                      </View>
                    )}
                </View>

                {pending?.kind === 'browser' ? (
                  <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.line, paddingHorizontal: 16, paddingVertical: 10, gap: 8 }}>
                    <Text style={[typeScale.small, { color: p.ink2 }]}>{t('Finish signing in in your browser.')}</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
                      {pending.url ? (
                        <Pressable onPress={() => void Linking.openURL(pending.url!)}>
                          <Text style={[typeScale.small, { color: p.accent }]}>{t('Open again')}</Text>
                        </Pressable>
                      ) : null}
                      <Pressable onPress={() => { setPastingId(pastingId === item.id ? null : item.id); setCallbackInput('') }}>
                        <Text style={[typeScale.small, { color: p.accent }]}>{t('Did not come back here?')}</Text>
                      </Pressable>
                      <Pressable disabled={disabled} onPress={() => void run(item.id, call('connector-cancel', { id: item.id }), () => setPastingId(null))}>
                        <Text style={[typeScale.small, { color: p.ink2 }]}>{t('Cancel')}</Text>
                      </Pressable>
                    </View>
                    {pastingId === item.id ? (
                      <View style={{ gap: 8 }}>
                        <TextInput style={[typeScale.settingsRow, styles.field, { color: p.ink, borderColor: p.line }]} value={callbackInput} onChangeText={setCallbackInput}
                          placeholder={t('Paste the address you land on')} placeholderTextColor={p.ink3} autoCapitalize="none" autoCorrect={false} />
                        <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
                          <Pressable disabled={disabled || callbackInput.trim() === ''} onPress={() => { const next = callbackInput.trim(); void run(item.id, call('connector-sign-in-code', { id: item.id, input: next }), () => { setCallbackInput(''); setPastingId(null) }) }}>
                            <Text style={{ color: callbackInput.trim() === '' ? p.ink3 : p.accent, fontWeight: '600' }}>{t('Finish sign-in')}</Text>
                          </Pressable>
                        </View>
                      </View>
                    ) : null}
                  </View>
                ) : null}

                {pending?.kind === 'device' ? (
                  <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.line, paddingHorizontal: 16, paddingVertical: 10, gap: 8 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <Text selectable style={[typeScale.settingsRow, { color: p.ink, fontFamily: 'monospace', fontWeight: '600' }]}>{pending.userCode}</Text>
                      {pending.userCode ? (
                        <Pressable onPress={() => void Clipboard.setStringAsync(pending.userCode!).then(() => setCopiedCode(pending.userCode!))}
                          style={[styles.smallBtn, { backgroundColor: p.hover }]}>
                          <Text style={[typeScale.small, { color: p.ink }]}>{t('Copy')}</Text>
                        </Pressable>
                      ) : null}
                      {copiedCode !== null && copiedCode === pending.userCode ? <Text style={[typeScale.small, { color: p.accent }]}>{t('Copied to clipboard')}</Text> : null}
                    </View>
                    {pending.verificationUri ? (
                      <Text style={[typeScale.small, { color: p.ink2 }]}>{t('Paste the code on {host} and authorize.', { host: pending.verificationUri.replace(/^https?:\/\//, '') })}</Text>
                    ) : null}
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
                      {pending.verificationUri ? (
                        <Pressable onPress={() => void Linking.openURL(pending.verificationUri!)}>
                          <Text style={[typeScale.small, { color: p.accent }]}>{t('Open again')}</Text>
                        </Pressable>
                      ) : null}
                      {item.auth?.token === true ? (
                        <Pressable disabled={disabled} onPress={() => void run(item.id, call('connector-cancel', { id: item.id }), () => { setToken(''); setForm({ id: item.id, mode: 'token' }) })}>
                          <Text style={[typeScale.small, { color: p.accent }]}>{t('Use a token instead')}</Text>
                        </Pressable>
                      ) : null}
                      <Pressable disabled={disabled} onPress={() => void run(item.id, call('connector-cancel', { id: item.id }))}>
                        <Text style={[typeScale.small, { color: p.ink2 }]}>{t('Cancel')}</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}

                {item.state === 'needs-client' && !hasPending ? (
                  <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.line, paddingHorizontal: 16, paddingVertical: 10, gap: 8 }}>
                    <LabeledInput label={t('Client ID')} style={[typeScale.settingsRow, styles.field, { color: p.ink, borderColor: p.line }]} value={draft.id} onChangeText={v => setDraft({ id: v })} placeholder={t('Client ID')} placeholderTextColor={p.ink3} autoCapitalize="none" autoCorrect={false} />
                    <LabeledInput label={t('Client secret (optional)')} style={[typeScale.settingsRow, styles.field, { color: p.ink, borderColor: p.line }]} value={draft.secret} onChangeText={v => setDraft({ secret: v })} placeholder={t('Client secret (optional)')} placeholderTextColor={p.ink3} autoCapitalize="none" autoCorrect={false} secureTextEntry />
                    <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center', justifyContent: 'flex-end' }}>
                      <Pressable disabled={disabled} onPress={() => void run(item.id, call('connector-cancel', { id: item.id }))}>
                        <Text style={{ color: p.ink2 }}>{t('Cancel')}</Text>
                      </Pressable>
                      <Pressable disabled={disabled || draft.id.trim() === ''} onPress={() => void run(item.id, call('connector-client', { id: item.id, clientId: draft.id.trim(), clientSecret: draft.secret.trim() || undefined }), view => openPending(pendingFromView(view, item.id)))}>
                        <Text style={{ color: draft.id.trim() === '' ? p.ink3 : p.accent, fontWeight: '600' }}>{t('Continue')}</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}

                {showingForm ? (
                  <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.line, paddingHorizontal: 16, paddingVertical: 10, gap: 8 }}>
                    <LabeledInput
                      label={form.mode === 'key' ? t('{name} key', { name: item.name }) : t('{name} token', { name: item.name })}
                      style={[typeScale.settingsRow, styles.field, { color: p.ink, borderColor: p.line }]}
                      value={token} onChangeText={setToken}
                      placeholder={form.mode === 'key' ? t('{name} key', { name: item.name }) : t('{name} token', { name: item.name })}
                      placeholderTextColor={p.ink3} autoCapitalize="none" autoCorrect={false} secureTextEntry />
                    {item.id === 'github' ? (
                      <Text style={[typeScale.small, { color: p.accent }]} onPress={() => void Linking.openURL(TOKEN_URLS.github)}>{t('Create a token on GitHub')}</Text>
                    ) : item.auth?.keyUrl ? (
                      <Text style={[typeScale.small, { color: p.accent }]} onPress={() => void Linking.openURL(item.auth!.keyUrl!)}>{t('Get a key')}</Text>
                    ) : null}
                    <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center', justifyContent: 'flex-end' }}>
                      <Pressable onPress={() => { setForm(null); setToken('') }}><Text style={{ color: p.ink2 }}>{t('Cancel')}</Text></Pressable>
                      <Pressable disabled={disabled || token.trim() === ''} onPress={() => {
                        const next = token.trim()
                        setToken('')
                        const body = form.mode === 'key' ? { id: item.id, key: next } : { id: item.id, token: next }
                        void run(item.id, call('connector-connect', body), () => setForm(null))
                      }}>
                        <Text style={{ color: token.trim() === '' ? p.ink3 : p.accent, fontWeight: '600' }}>{disabled ? t('Connecting…') : t('Connect')}</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}
              </View>
            )
          })}
          {connectors.length === 0 ? <Row label={t('No connectors')} /> : null}
        </Section>
      </ScrollView>
    </Screen>
  )
}

export function Capabilities({ navigation }: any) {
  const { p } = useTheme()
  const { team, call } = useTeam()
  const [open, setOpen] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ name: string; kind: string; description: string; transport: string; command: string; argsText: string; envText: string; url: string; headersText: string; content: string; items: string[]; originalName?: string } | null>(null)
  const items = team?.capabilities ?? []
  const library = items.map(i => i.name)
  const parseMap = (text: string, label: string) => {
    try { const v = JSON.parse(text || '{}'); if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(); return v } catch { throw new Error(t('{label} must be a JSON object.', { label })) }
  }
  const setField = (field: string, value: string | string[]) => setEditing(d => d === null ? null : { ...d, [field]: value })
  const saveCapability = () => {
    if (editing === null || editing.name.trim() === '') return
    let payload: Record<string, unknown>
    try {
      payload = { name: editing.name.trim(), kind: editing.kind, description: editing.description, originalName: editing.originalName }
      if (editing.kind === 'mcp' && editing.transport === 'stdio') { payload.transport = 'stdio'; payload.command = editing.command; payload.args = editing.argsText.split('\n').filter(l => l !== ''); payload.env = parseMap(editing.envText, t('Environment')) }
      else if (editing.kind === 'mcp') { payload.transport = 'streamable-http'; payload.url = editing.url; payload.headers = parseMap(editing.headersText, t('Headers')) }
      else if (editing.kind === 'skill') payload.content = editing.content
      else payload.items = editing.items
    } catch (f) { setError((f as Error).message); return }
    setError(null)
    void call('capability-save', payload).then(() => setEditing(null), (f: { code?: string; message?: string }) => { if (f?.code !== 'unlock/canceled') setError(f?.message ?? String(f)) })
  }
  const statuses = team?.capabilityStatuses
  const statusText = capabilityStatusText
  const detail = (item: { kind?: string; transport?: string; items?: string[] }) =>
    item.kind === 'pack' ? `${t('Pack')}: ${(item.items ?? []).join(', ') || t('No items')}`
    : item.kind === 'mcp' ? (item.transport === 'stdio' ? t('Local command') : t('HTTP server'))
    : item.kind === 'skill' ? t('Skill')
    : ''
  const act = (endpoint: string, payload: Record<string, unknown>) =>
    call(endpoint, payload).catch((f: { code?: string; message?: string }) => { if (f?.code !== 'unlock/canceled') setError(f?.message ?? String(f)) })
  const mapText = (map?: Record<string, string>) => (map && Object.keys(map).length > 0 ? JSON.stringify(map, null, 2) : '')
  return (
    <Screen><Back title={t('Capabilities')} onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        {error ? <Text style={[typeScale.small, { color: p.danger, margin: 18 }]}>{error}</Text> : null}
        <Section label={t('Capabilities')}>
          {items.map(item => {
            const status = capabilityStatusFor(statuses, item.name, { bots: team?.bots, item })
            const approvable = unapprovedCapabilitiesFor(items, statuses, item, team?.bots)
            const text = statusText(status)
            const approveAll = () => {
              void (async () => {
                setError(null)
                for (const name of approvable) {
                  await call('capability-approve', { name })
                }
              })().catch((f: { code?: string; message?: string }) => {
                if (f?.code !== 'unlock/canceled') setError(f?.message ?? String(f))
              })
            }
            return (
              <View key={item.name}>
                <Pressable accessibilityRole="button" onPress={() => setOpen(open === item.name ? null : item.name)} style={styles.row}>
                  <View style={{ flex: 1 }}>
                    <Text style={[typeScale.settingsRow, { color: p.ink }]}>{item.name}</Text>
                    {item.description ? <Text style={[typeScale.small, { color: p.ink3, marginTop: 2 }]} numberOfLines={2}>{item.description}</Text> : null}
                    <Text style={[typeScale.small, { color: status?.state === 'needs-approval' ? p.accent : status?.state === 'error' ? p.danger : p.ink3, marginTop: 2 }]}>{[detail(item), text].filter(Boolean).join(' · ')}</Text>
                  </View>
                  <ChevronRightIcon size={16} color={p.ink3} />
                </Pressable>
                {open === item.name ? (
                  <View style={{ borderTopWidth: 1, borderTopColor: p.line, paddingHorizontal: 16, paddingVertical: 10 }}>
                    <ScrollView style={{ maxHeight: 180 }}><Text selectable style={[typeScale.small, { color: p.ink2 }]}>{item.content ?? item.description ?? ''}</Text></ScrollView>
                    <View style={{ flexDirection: 'row', gap: 14, marginTop: 10, justifyContent: 'flex-end' }}>
                      <Pressable onPress={() => setEditing({ name: item.name, kind: item.kind ?? 'mcp', description: item.description ?? '', transport: item.transport ?? 'stdio', command: item.command ?? '', argsText: (item.args ?? []).join('\n'), envText: mapText(item.env), url: item.url ?? '', headersText: mapText(item.headers), content: item.content ?? '', items: item.items ?? [], originalName: item.name })}><Text style={{ color: p.ink2 }}>{t('Edit')}</Text></Pressable>
                      {approvable.length > 0 ? <Pressable onPress={approveAll}><Text style={{ color: p.accent, fontWeight: '600' }}>{t('Approve')}</Text></Pressable> : null}
                      <Pressable onPress={() => confirmDanger(t('Delete {name}?', { name: item.name }), t('Delete'), () => void act('capability-delete', { name: item.name }))}><Text style={{ color: p.danger }}>{t('Delete')}</Text></Pressable>
                    </View>
                  </View>
                ) : null}
              </View>
            )
          })}
          {items.length === 0 && editing === null ? <Row label={t('Save an MCP server or skill first.')} /> : null}
        </Section>
        {editing === null ? (
          <View style={{ paddingHorizontal: 18, marginTop: 14 }}>
            <Pressable accessibilityRole="button" onPress={() => setEditing({ name: '', kind: 'mcp', description: '', transport: 'stdio', command: '', argsText: '', envText: '', url: '', headersText: '', content: '', items: [] })} style={[styles.cta, { backgroundColor: p.hover }]}>
              <Text style={[typeScale.settingsRow, { color: p.ink }]}>{t('Add capability')}</Text>
            </Pressable>
          </View>
        ) : (
          <Section label={editing.originalName !== undefined ? t('Edit capability') : t('Add capability')}>
            <View style={{ paddingHorizontal: 16, paddingVertical: 10, gap: 8 }}>
              <LabeledInput label={t('Name')} style={[typeScale.settingsRow, styles.field, { color: p.ink, borderColor: p.line }]} value={editing.name} editable={editing.originalName === undefined} onChangeText={v => setField('name', v)} placeholder={t('Name')} placeholderTextColor={p.ink3} autoCapitalize="none" />
              <View style={[styles.segRow, { borderColor: p.line }]}>
                {[['mcp', 'MCP'], ['skill', 'Skill'], ['pack', 'Pack']].map(([id, label]) => (
                  <Pressable key={id} disabled={editing.originalName !== undefined} onPress={() => setField('kind', id)} style={[styles.seg, editing.kind === id ? { backgroundColor: p.accent } : null]}>
                    <Text style={[typeScale.caption, { color: editing.kind === id ? p.accentInk : p.ink2, fontWeight: '500' }]}>{t(label)}</Text>
                  </Pressable>
                ))}
              </View>
              <LabeledInput label={t('Description')} style={[typeScale.settingsRow, styles.field, { color: p.ink, borderColor: p.line }]} value={editing.description} onChangeText={v => setField('description', v)} placeholder={t('Description')} placeholderTextColor={p.ink3} />
              {editing.kind === 'mcp' ? (
                <>
                  <View style={[styles.segRow, { borderColor: p.line }]}>
                    {[['stdio', 'Local command'], ['streamable-http', 'HTTP server']].map(([id, label]) => (
                      <Pressable key={id} onPress={() => setField('transport', id)} style={[styles.seg, editing.transport === id ? { backgroundColor: p.accent } : null]}>
                        <Text style={[typeScale.caption, { color: editing.transport === id ? p.accentInk : p.ink2, fontWeight: '500' }]}>{t(label)}</Text>
                      </Pressable>
                    ))}
                  </View>
                  {editing.transport === 'stdio' ? (
                    <>
                      <LabeledInput label={t('Command')} style={[typeScale.settingsRow, styles.field, { color: p.ink, borderColor: p.line }]} value={editing.command} onChangeText={v => setField('command', v)} placeholder={t('Command')} placeholderTextColor={p.ink3} autoCapitalize="none" />
                      <LabeledInput label={t('Arguments (one per line)')} style={[typeScale.small, styles.field, styles.multi, { color: p.ink, borderColor: p.line }]} value={editing.argsText} onChangeText={v => setField('argsText', v)} placeholder={t('Arguments (one per line)')} placeholderTextColor={p.ink3} multiline />
                      <LabeledInput label={t('Environment')} style={[typeScale.small, styles.field, styles.multi, { color: p.ink, borderColor: p.line }]} value={editing.envText} onChangeText={v => setField('envText', v)} placeholder='{"API_KEY": "$DSH_SECRET_MY_KEY"}' placeholderTextColor={p.ink3} multiline autoCapitalize="none" />
                    </>
                  ) : (
                    <>
                      <LabeledInput label={t('URL')} style={[typeScale.settingsRow, styles.field, { color: p.ink, borderColor: p.line }]} value={editing.url} onChangeText={v => setField('url', v)} placeholder={t('URL')} placeholderTextColor={p.ink3} autoCapitalize="none" autoCorrect={false} />
                      <LabeledInput label={t('Headers')} style={[typeScale.small, styles.field, styles.multi, { color: p.ink, borderColor: p.line }]} value={editing.headersText} onChangeText={v => setField('headersText', v)} placeholder='{"API_KEY": "$DSH_SECRET_MY_KEY"}' placeholderTextColor={p.ink3} multiline autoCapitalize="none" />
                    </>
                  )}
                </>
              ) : editing.kind === 'skill' ? (
                <LabeledInput label={t('Skill instructions')} style={[typeScale.small, styles.field, styles.multi, { color: p.ink, borderColor: p.line }]} value={editing.content} onChangeText={v => setField('content', v)} placeholder={t('Skill instructions')} placeholderTextColor={p.ink3} multiline />
              ) : (
                library.length === 0 ? <Text style={[typeScale.small, { color: p.ink3 }]}>{t('Save an MCP server or skill first.')}</Text> : (
                  <View style={{ gap: 6 }}>
                    {library.map(name => (
                      <Pressable key={name} onPress={() => setField('items', editing.items.includes(name) ? editing.items.filter(i => i !== name) : [...editing.items, name])} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Text style={{ color: editing.items.includes(name) ? p.accent : p.ink3 }}>{editing.items.includes(name) ? '✓' : '○'}</Text>
                        <Text style={[typeScale.settingsRow, { color: p.ink }]}>{name}</Text>
                      </Pressable>
                    ))}
                  </View>
                )
              )}
              <View style={{ flexDirection: 'row', gap: 14, justifyContent: 'flex-end', marginTop: 4 }}>
                <Pressable onPress={() => setEditing(null)}><Text style={{ color: p.ink2 }}>{t('Cancel')}</Text></Pressable>
                <Pressable disabled={editing.name.trim() === ''} onPress={saveCapability}><Text style={{ color: editing.name.trim() === '' ? p.ink3 : p.accent, fontWeight: '600' }}>{editing.originalName !== undefined ? t('Save changes') : t('Add capability')}</Text></Pressable>
              </View>
            </View>
          </Section>
        )}
      </ScrollView>
    </Screen>
  )
}

export function TeamUsage({ navigation }: any) {
  const { call } = useTeam()
  // The computer's usage view (usage.js): hourly rows of
  // [hour, owner, model, kind, input, cacheRead, cacheWrite, output, calls].
  const [view, setView] = useState<{ owners?: { name: string; kind: string; deleted?: boolean }[]; models?: { name: string }[]; rows?: number[][] } | null>(null)
  useEffect(() => {
    void call('usage', { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }).then(v => setView(v as typeof view)).catch(() => {})
  }, [])
  const rows = (view?.rows ?? []) as unknown as [string, number, number, string, number, number, number, number, number][]
  const sum = (pick: (row: typeof rows[number]) => boolean) => rows.filter(pick).reduce((total, row) => ({ input: total.input + row[4] + row[5] + row[6], output: total.output + row[7] }), { input: 0, output: 0 })
  const all = sum(() => true)
  const fmt = (n: number) => n.toLocaleString()
  const owners = (view?.owners ?? []).map((owner, index) => ({ owner, total: sum(row => row[1] === index) })).filter(entry => entry.total.input + entry.total.output > 0)
  const models = (view?.models ?? []).map((model, index) => ({ model, total: sum(row => row[2] === index) })).filter(entry => entry.total.input + entry.total.output > 0)
  return (
    <Screen><Back title={t('Usage')} onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        <Section label={t('Usage')}>
          <Row label={t('Tokens in')} value={view === null ? '—' : fmt(all.input)} />
          <Row label={t('Tokens out')} value={view === null ? '—' : fmt(all.output)} />
        </Section>
        <Section label={t('Bots')}>
          {owners.map(({ owner, total }, index) => <Row key={index} label={owner.name} value={fmt(total.input + total.output)} />)}
        </Section>
        <Section label={t('Models')}>
          {models.map(({ model, total }, index) => <Row key={index} label={model.name} value={fmt(total.input + total.output)} />)}
        </Section>
      </ScrollView>
    </Screen>
  )
}

export function Location({ navigation }: any) {
  const { call, team } = useTeam()
  // As on the desktop, the team workspace comes from `folders`; it is read again on
  // focus so a change made in the folder picker shows on return.
  const [workspace, setWorkspace] = useState('')
  const focused = useIsFocused()
  useEffect(() => { if (focused) void call('folders').then(v => setWorkspace((v as { team?: string })?.team ?? '')).catch(() => {}) }, [focused, team?.revision])
  const dataPath = (team as { dataPath?: string } | null)?.dataPath
  return (
    <Screen><Back title={t('Location')} onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        <Section label={t('Location')}>
          <Row label={t('Team workspace')} value={workspace} onPress={() => navigation.navigate('Folder', { current: workspace, onPick: 'team' })} />
          {dataPath !== undefined ? <Row label={t('Data location')} value={dataPath} /> : null}
        </Section>
      </ScrollView>
    </Screen>
  )
}

function ComputerUpdateSettings() {
  const { p } = useTheme()
  const { call, computer, online, hello, team } = useTeam()
  const focused = useIsFocused()
  const boot = hello?.boot
  const [update, setUpdate] = useState<PluginUpdate | null>(null)
  const [dsh, setDsh] = useState<{ current?: string; phase?: string; latest?: string; installed?: string; verified?: string; available?: boolean; blockedBy?: string; error?: string } | null>(null)
  const [pending, setPending] = useState<PendingRestart | null>(null)
  const [timedOut, setTimedOut] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const reading = useRef(false)
  const sequence = useRef(0)
  const submitting = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const check = useCallback(async (fresh = false, afterAction = false) => {
    if (!online || !focused || (reading.current && !fresh && !afterAction)) return
    const request = ++sequence.current
    reading.current = true
    try {
      const value = await call('update-check', fresh ? { fresh: true } : {}) as PluginUpdate & { update?: PluginUpdate; dsh?: typeof dsh }
      if (sequence.current !== request) return
      setUpdate(value.update ?? value)
      setDsh(value.dsh ?? null)
      if (fresh) setError(null)
    } catch (failure) {
      if (sequence.current === request) setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      if (sequence.current === request) reading.current = false
    }
  }, [call, online, focused])

  useEffect(() => {
    void check()
    return () => { sequence.current++; reading.current = false }
  }, [boot, check])

  const restarting = update?.restart?.phase === 'restarting'
  const polling = (pending !== null && !timedOut) || restarting || update?.checking || update?.phase === 'downloading' ||
    update?.phase === 'installing' || (update?.source === 'archive' && update.phase === 'installed') || !!activeWorkText(update?.restart) || update?.restart?.phase === 'waiting'
  useEffect(() => {
    if (!online || !focused || !polling) return
    const timer = setInterval(() => { void check() }, 2000)
    return () => clearInterval(timer)
  }, [online, focused, polling, check])
  useEffect(() => {
    if (!pending) return
    const timer = setTimeout(() => setTimedOut(true), 60000)
    return () => clearTimeout(timer)
  }, [pending])
  useEffect(() => {
    if (!online || !pending) return
    const outcome = restartReadback(pending, boot, update)
    if (outcome) {
      setPending(null)
      setMessage(outcome)
      setError(null)
    } else if (update?.restart?.boot === pending.boot && update.restart.error) {
      setPending(null)
      setError(hostText(update.restart.error))
    }
  }, [online, pending, boot, update])

  const supported = hello?.capabilities.includes('host-maintenance-v1') === true
  const currentBoot = !!boot && boot === update?.restart?.boot
  const active = activeWorkText(update?.restart)
  const locked = !online || busy || restarting || (pending !== null && !timedOut)
  const writable = !locked && !team?.readOnly
  const action = async (endpoint: string, payload: unknown, restart?: PendingRestart) => {
    if (!mounted.current || submitting.current || !writable) return
    submitting.current = true
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const value = await call(endpoint, payload)
      if (!mounted.current) return
      if (restart) {
        const receipt = value as PluginUpdate['restart']
        if (receipt?.boot === restart.boot) setUpdate(prev => prev && ({ ...prev, restart: receipt }))
        setTimedOut(false)
        setPending(restart)
      }
      else if (endpoint === 'update-install' && update?.source === 'archive') setMessage(t('Update requested. Godbot will install it when idle.'))
      await check(false, true)
    } catch (failure) {
      if (!mounted.current) return
      const code = (failure as { code?: string })?.code ?? ''
      if (code === 'unlock/canceled') return
      if (restart && !code.startsWith('bot/') && !code.startsWith('unlock/')) {
        // The reply can be lost as the host goes down. Observe the next boot;
        // a transport failure never justifies replaying the command.
        setTimedOut(false)
        setPending(restart)
      }
      setError(failure instanceof Error ? failure.message : String(failure))
      void check(false, true)
    } finally {
      submitting.current = false
      if (mounted.current) setBusy(false)
    }
  }
  const restart = (install: boolean) => {
    if (!currentBoot || !boot || !writable) return
    const name = computer?.name || t('Computer')
    const version = install ? update?.latest ?? undefined : undefined
    const title = install ? t('Install Godbot {version} on {name} and restart?', { version: version ?? '', name })
      : t('Restart Godbot on {name}?', { name })
    const warning = active && install
      ? [active, t('Restarting will interrupt active work and close open native terminals. Restart now?')].join('\n')
      : t('Your phone will reconnect after Godbot restarts.')
    confirmDanger(title, t('Restart'), () => {
      void action(install ? 'update-restart' : 'host-restart', install
        ? { mode: 'now', version, boot, interrupt: !!active } : { boot, confirm: true }, { boot, version })
    }, warning)
  }
  const dshText = (d: typeof dsh) => {
    if (d === null) return '—'
    if (d.phase === 'installing') return t('Updating DSH…')
    if (d.phase === 'installed') return t('Restart DSH to start using DSH {version}.', { version: d.installed ?? d.verified ?? '' })
    if (d.phase === 'failed') return t('The update did not finish: {reason}', { reason: d.error ?? '' })
    if (d.available === false && d.blockedBy) return t('Update Godbot {version} first.', { version: d.blockedBy })
    if (d.available) return t('DSH {version} is available', { version: d.verified ?? d.latest ?? '' })
    return t('Up to date')
  }
  const waiting = update ? waitingText(update) : null
  return <>
    <Section label={t('Godbot')}>
      <Row label={update?.current ? `Godbot ${update.current}` : t('Godbot')} hint={pluginUpdateText(update)} />
      {waiting !== null ? <Row label={waiting} /> : null}
      {update?.notes ? <Row label={t('What is new')} value={update.notes} /> : null}
      {pending ? <Row label={timedOut ? t('Restart has not been confirmed. Check the computer connection.') : t('Waiting for Godbot to reconnect…')} /> : null}
      {message ? <Row label={message} /> : null}
      {error ? <Row label={error} /> : null}
      {supported && update?.canRestartDsh && update.phase === 'ready' ?
        <Row label={t('Restart now to update')} hint={active || undefined} onPress={writable && currentBoot ? () => restart(true) : undefined} /> : null}
      {canInstall(update) && !(supported && update?.canRestartDsh) ? <Row label={update?.phase === 'ready' ? t('Install the downloaded update') : t('Install update')} onPress={writable ? () => void action('update-install', {}) : undefined} /> : null}
      <Row label={update?.checking ? t('Checking for updates…') : t('Check for updates')} onPress={!locked && update?.enabled !== false && !update?.checking ? () => void check(true) : undefined} />
      {supported && update?.canRestartHost ?
        <Row label={t('Restart Godbot on this computer')} hint={active || undefined}
          onPress={writable && currentBoot && !active ? () => restart(false) : undefined} />
        : online && update ? <Row label={t('Restart Godbot on this computer')} hint={team?.readOnly
          ? t('Remote restart requires a writable paired computer.') : supported
          ? t('Start or restart the managed Godbot service on the computer to enable remote restart.')
          : t('Update Godbot on the computer to enable remote restart.')} /> : null}
      {!online ? <Row label={t('Reconnecting…')} /> : null}
      {update?.mode !== undefined ? (
        <View style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 8 }}>
          <Text style={[typeScale.settingsRow, { color: p.ink }]}>{t('Update mode')}</Text>
          <View style={[styles.segRow, { borderColor: p.line }]} accessibilityRole="radiogroup">
            {UPDATE_MODES.map(mode => {
              const on = update.mode === mode
              return (
                <Pressable key={mode} accessibilityRole="radio" accessibilityState={{ checked: on }} disabled={!writable} onPress={() => void action('update-settings', { mode })} style={[styles.seg, on ? { backgroundColor: p.hover } : null]}>
                  <Text style={[typeScale.small, { color: on ? p.ink : p.ink2, fontWeight: on ? '600' : '400' }]}>{mode === 'auto' ? t('Automatic') : mode === 'notify' ? t('Ask first') : t('Off')}</Text>
                </Pressable>
              )
            })}
          </View>
        </View>
      ) : null}
    </Section>
    {dsh ? <Section label={t('DSH')}>
      <Row label={dsh?.current ? `DSH ${dsh.current}` : t('DSH')} value={dshText(dsh)} />
      {dsh?.available === true ? <Row label={t('Install DSH update')} onPress={writable ? () => void action('dsh-update-install', {}) : undefined} /> : null}
    </Section> : null}
  </>
}

export function Updates({ navigation }: any) {
  const { p } = useTheme()
  const { call, computer, online } = useTeam()
  // diagnostics.report: { facts, entries: [{ time, level, source, text }], total }
  const [diag, setDiag] = useState<{ total?: number; entries?: { text?: string }[] } | null>(null)
  const [log, setLog] = useState<string[] | null>(null)
  const [copied, setCopied] = useState(false)
  const [diagError, setDiagError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    if (online) void call('diagnostics').then(v => { if (live) setDiag(v as typeof diag) }).catch(() => {})
    return () => { live = false }
  }, [call, computer?.hostDeviceId, online])
  const loadLog = () => { if (log !== null) { setLog(null); return } void call('diagnostics-log').then(v => setLog(typeof v === 'string' ? v.split('\n') : [])).catch(() => {}) }
  // `diagnostics-clear` answers `true`: read the report again so the count shows the clear.
  const clearDiag = () => {
    setDiagError(null)
    void call('diagnostics-clear')
      .then(() => call('diagnostics'))
      .then(v => { setDiag(v as typeof diag); setLog(null) }, (f: { code?: string; message?: string }) => { if (f?.code !== 'unlock/canceled') setDiagError(f?.message ?? String(f)) })
  }
  return (
    <Screen><Back title={t('Computer updates & diagnostics')} onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        <Section label={t('Phone app')}>
          <Row label={t('Android app updates')} onPress={() => navigation.navigate('About')} />
        </Section>
        <ComputerUpdateSettings key={computer?.hostDeviceId} />
        <Section label={t('Diagnostics')}>
          <Row label={t('Log entries')} value={diag !== null ? String(diag.total ?? diag.entries?.length ?? 0) : '—'} />
          {diag?.entries?.length ? <Row label={t('Last entry')} value={diag.entries[diag.entries.length - 1]?.text ?? ''} /> : null}
          <Row label={log === null ? t('Diagnostics log') : t('Hide log')} onPress={loadLog} />
          {log !== null ? (
            <View style={{ borderTopWidth: 1, borderTopColor: p.line, paddingHorizontal: 16, paddingVertical: 10 }}>
              <ScrollView style={{ maxHeight: 200 }}>
                {log.map((line, i) => <Text key={i} style={[typeScale.small, { color: p.ink2, fontFamily: 'monospace' }]}>{line}</Text>)}
              </ScrollView>
              <Pressable accessibilityRole="button" onPress={() => { void Clipboard.setStringAsync(log.join('\n')); setCopied(true); setTimeout(() => setCopied(false), 1500) }} style={{ marginTop: 8 }}>
                <Text style={{ color: p.accent }}>{copied ? t('Copied') : t('Copy all')}</Text>
              </Pressable>
            </View>
          ) : null}
          <Row label={t('Clear diagnostics')} onPress={() => confirmDanger(t('Clear diagnostics?'), t('Clear'), clearDiag)} />
          {diagError ? <Text style={[typeScale.small, { color: p.danger, paddingHorizontal: 16, paddingBottom: 10 }]}>{diagError}</Text> : null}
        </Section>
      </ScrollView>
    </Screen>
  )
}

function appUpdateHint(state: AppUpdateCheck | AppUpdateDownload | { status: 'checking' | 'verifying' }): string | undefined {
  switch (state.status) {
    case 'idle': return undefined
    case 'checking': return t('Checking…')
    case 'current': return t('Up to date')
    case 'newer': return t('Godbot {version} for Android is available', { version: state.manifest.versionName })
    case 'downloading': return t('Downloading Godbot {version}…', { version: state.manifest.versionName })
    case 'waiting': return t('Waiting to resume the update download…')
    case 'ready': return t('Godbot {version} is downloaded and ready to install.', { version: state.manifest.versionName })
    case 'failed': return t('The update download could not finish. Try again.')
    case 'no-space': return t('There is not enough storage for the update download.')
    case 'verifying': return t('Checking the download…')
    case 'error': return state.error
  }
}

function downloadSpeed(bytesPerSecond: number): string {
  if (bytesPerSecond >= 1_000_000) return `${(bytesPerSecond / 1_000_000).toFixed(1)} MB/s`
  if (bytesPerSecond >= 1000) return `${(bytesPerSecond / 1000).toFixed(1)} KB/s`
  return `${Math.round(bytesPerSecond)} B/s`
}

function AppDownloadProgress({ manifest, bytesWritten, bytesPerSecond }: Pick<AppUpdateDownload, 'manifest' | 'bytesWritten'> & { bytesPerSecond: number }) {
  const { p } = useTheme()
  const progress = Math.max(0, Math.min(100, bytesWritten / manifest.size * 100))
  const percent = Math.floor(progress)
  return (
    <View style={styles.downloadProgress}>
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={t('Download progress')}
        accessibilityValue={{ min: 0, max: 100, now: percent }}
        style={[styles.downloadTrack, { backgroundColor: p.line2 }]}
      >
        <View style={{ width: `${progress}%`, height: '100%', backgroundColor: p.accent }} />
      </View>
      <View style={styles.downloadMetrics}>
        <Text importantForAccessibility="no" style={[typeScale.caption, styles.downloadValue, { color: p.ink2 }]}>{percent}%</Text>
        <Text style={[typeScale.caption, styles.downloadValue, { color: p.ink2 }]}>{downloadSpeed(bytesPerSecond)}</Text>
      </View>
    </View>
  )
}

export function About({ navigation }: any) {
  const { p } = useTheme()
  const { call, computer } = useTeam()
  // The state carries no versions; the update check knows both.
  const [versions, setVersions] = useState<{ update?: { current?: string }; current?: string; dsh?: { current?: string } | null } | null>(null)
  const [testNote, setTestNote] = useState<string | null>(null)
  const { result, checking, check } = useAppUpdate()
  const { download, inProgress, bytesPerSecond, verifying, error, clearError, start, install } = useAppUpdateDownload(useIsFocused())
  const checkState = checking ? { status: 'checking' as const } : result
  const downloadState = inProgress ? download : (checking || result.status === 'error' ? undefined : download)
  const appUpdate = verifying ? { status: 'verifying' as const } : downloadState ?? checkState
  const offered = result.status === 'newer' ? result.manifest : undefined
  const ready = download?.status === 'ready' ? download : undefined
  const downloadable = offered ?? download?.manifest
  const notes = (inProgress || verifying ? download?.manifest : downloadable)?.notes?.trim()
  useEffect(() => {
    void call('update-check').then(v => setVersions(v as typeof versions)).catch(() => {})
  }, [])
  const version = versions?.update?.current ?? versions?.current ?? '—'
  const dsh = versions?.dsh?.current
  const appVersion = currentVersionName() || '—'
  // Hidden: a long press seals a sample notice like a computer's push and opens it.
  const testPush = () => {
    setTestNote(null)
    void debugPush().then(shown => setTestNote(shown ? t('Test notification shown') : t('The test notification could not be shown')),
      (f: Error) => setTestNote(`${t('The test notification could not be shown')}: ${f?.message ?? String(f)}`))
  }
  const checkApp = () => {
    clearError()
    check?.()
  }
  const busy = inProgress || verifying
  return (
    <Screen><Back title={t('About')} onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        <Section label={t('About')}>
          <Row label={t('Godbot')} value={version} />
          {dsh !== undefined ? <Row label={t('DSH')} value={dsh} /> : null}
          <Row label={t('Phone app')} value={appVersion} onLongPress={testPush} />
          <Row label={t('Computer')} value={computer?.name ?? '—'} />
        </Section>
        {testNote !== null ? <Text style={[typeScale.small, { color: p.ink2, paddingHorizontal: 18, marginTop: 8 }]} accessibilityLabel="test-push-result">{testNote}</Text> : null}
        <Section label={t('Phone app')}>
          <View>
            <Row label={t('Check for app updates')} hint={appUpdateHint(appUpdate)} onPress={busy || checking || check === undefined ? undefined : checkApp} />
            {download !== null && inProgress ? <AppDownloadProgress {...download} bytesPerSecond={bytesPerSecond} /> : null}
            {notes ? <Text style={[typeScale.small, styles.appReleaseNotes, { color: p.ink2 }]}>{notes}</Text> : null}
            {error !== null
              ? <Text accessibilityRole="alert" style={[typeScale.small, styles.appReleaseNotes, { color: p.danger }]}>{error}</Text>
              : null}
          </View>
          {ready !== undefined && !busy ? <Row label={t('Install the downloaded update')} onPress={() => void install(ready)} /> : null}
          {downloadable !== undefined && !busy && !checking && (ready === undefined || downloadable.versionCode > ready.manifest.versionCode)
            ? <Row label={t('Download and install')} onPress={() => start(downloadable)} /> : null}
        </Section>
        <Section label={t('Licenses')}>
          <Row label="Godbot" hint="github.com/renjiegod/godbot" onPress={() => void Linking.openURL('https://github.com/renjiegod/godbot')} />
          <Row label={t('Phone app')} hint="Apache-2.0" onPress={() => void Linking.openURL('https://www.apache.org/licenses/LICENSE-2.0')} />
        </Section>
      </ScrollView>
    </Screen>
  )
}

const styles = StyleSheet.create({
  backRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 8 },
  backBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  card: { marginHorizontal: 14, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', ...shadow(1) },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 16 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, minHeight: 50, gap: 10 },
  appReleaseNotes: { paddingHorizontal: 16, paddingBottom: 10 },
  downloadProgress: { paddingHorizontal: 16, paddingBottom: 12, gap: 6 },
  downloadTrack: { height: 6, borderRadius: radius.pill, overflow: 'hidden' },
  downloadMetrics: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  downloadValue: { fontVariant: ['tabular-nums'] },
  smallBtn: { borderRadius: 10, paddingHorizontal: 12, minHeight: 36, paddingVertical: 6, alignItems: 'center', justifyContent: 'center' },
  segRow: { flexDirection: 'row', borderWidth: 1, borderRadius: radius.pill, overflow: 'hidden' },
  seg: { flex: 1, minHeight: 38, paddingVertical: 6, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  cta: { minHeight: 48, borderRadius: radius.pill, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  field: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, minHeight: 40, paddingVertical: 6 },
  multi: { minHeight: 80, paddingVertical: 10, textAlignVertical: 'top', fontFamily: 'monospace' },
})
