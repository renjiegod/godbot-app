// Modified for Godbot. See NOTICE.
// Bot and group management screens, mirroring the desktop details drawer and
// settings forms. Every write goes through the same endpoints the desktop calls.
import { Children, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useIsFocused } from '@react-navigation/native'
import { ActivityIndicator, Alert, Image, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { confirmDanger, Sheet, SheetHeader, useInSheet } from '../nav/sheet.tsx'
import { openChat } from '../nav/open-chat.ts'
import * as Crypto from 'expo-crypto'
import { listComputers, removeComputer, type StoredComputer } from '../store.ts'
import { ComputersCtx, type AccountDeviceDirectory } from '../nav/computers.ts'
import * as ImagePicker from 'expo-image-picker'
import { DEMO, useTeam } from '../team/context.tsx'
import { legacyAutomationView, type AutomationView } from '../team/automation.ts'
import { agentChoices, type DiscoveredAgent } from '../team/local-agents.ts'
import { memorySummaryText } from '../team/memory.ts'
import { agentForModel, botPrivacyBlock, GODBOT_BUILTIN, isLocalModel, modelRoute, modelsForAgent, sessionFigures, sessionUsage, watchTurns, type SessionStats, type TurnWatch } from '../team/bot-details.ts'
import { conversationOfPart, currentPart } from '../team/bot-sessions.ts'
import { SessionIdLine } from '../ui/copy-id.tsx'
import { connectorRows } from '../team/connectors.ts'
import { AgentRoutingEditor } from './agent-routing.tsx'
import { BotFailoverEditor, FailoverActivity } from './bot-failover.tsx'
import { folderPlan, type FolderPlan, type FoldersView } from '../team/folders.ts'
import { t } from '../ui/i18n.ts'
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, GearIcon } from '../ui/icons.tsx'
import { IconButton } from '../ui/buttons.tsx'
import { Avatar, COLOR_PAINT, RoomAvatar } from '../ui/marks.tsx'
import { inkColor, radius, shadow, type as typeScale, useTheme, type Palette } from '../ui/tokens.ts'
import type { Bot, CapabilityStatus, ComputerLevel, ComputerProvider, ComputerSystemStatus, Room, TeamState } from '../connection.ts'
import { capabilityStatusText } from '../team/capabilities.ts'
import { modelOf, ModelMenu, ModelPicker, useModelDraft } from './model-menu.tsx'
import { cliStatus, useDiscoveredAgents } from './local-agents.tsx'
import { MemberWorkSheet } from './chat/member-work.tsx'
import { workAt, type MemberWorkOpen, type RoomWork } from '../team/member-work.ts'
import { workPhrase } from '../ui/phrases.ts'

export const SHAPES = ['acorn', 'berry', 'bunny', 'gem', 'gumdrop', 'kitty', 'moon', 'peanut', 'star', 'wave']
export const COLORS = ['black', 'brown', 'red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'violet', 'magenta', 'gray', 'aurora']

export const pickPhoto = async (): Promise<string | null> => {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.8, base64: true })
  const asset = result.canceled ? null : result.assets?.[0]
  if (!asset?.base64) return null
  const mime = asset.mimeType ?? 'image/jpeg'
  return `data:${mime};base64,${asset.base64}`
}

const botOf = (team: TeamState | null, id: string) => team?.bots?.find(b => b.id === id)
export const roomOf = (team: TeamState | null, id: string) => team?.rooms?.find(r => r.id === id)
const mainsOf = (team: TeamState | null) => new Set(team?.mainBotIds ?? (team?.mainBotId ? [team.mainBotId] : []))
const isMain = (team: TeamState | null, id: string) => mainsOf(team).has(id)

export function Screen({ title, children }: { title: string; children: React.ReactNode }) {
  const { p } = useTheme()
  const insets = useSafeAreaInsets()
  const inSheet = useInSheet()
  return (
    <View style={{ flex: 1, backgroundColor: p.main, paddingTop: inSheet ? 0 : insets.top }}>
      {children}
    </View>
  )
}

export function BackRow({ title, onBack, end }: { title: string; onBack: () => void; end?: React.ReactNode }) {
  const { p } = useTheme()
  return (
    <View style={styles.backRow}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('Back')} onPress={onBack} hitSlop={8} style={styles.backBtn}>
        <ChevronLeftIcon size={20} color={p.ink2} />
      </Pressable>
      <Text style={[typeScale.rowName, { color: p.ink, flex: 1, textAlign: 'center' }]} numberOfLines={1}>{title}</Text>
      <View style={styles.backBtn}>{end}</View>
    </View>
  )
}

export function Section({ label, inset = 14, children }: { label?: string; inset?: number; children: React.ReactNode }) {
  const { p } = useTheme()
  const items = Children.toArray(children).filter(Boolean)
  return (
    <View style={{ marginTop: 18 }}>
      {label ? <Text style={[typeScale.caption, { color: p.ink3, paddingHorizontal: inset + 4, marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.6, fontSize: 11 }]}>{label}</Text> : null}
      <View style={[styles.card, { marginHorizontal: inset, backgroundColor: p.card, borderColor: p.line }]}>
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

export function Row({ label, hint, value, onPress, disabled, end }: { label: string; hint?: string; value?: string; onPress?: () => void; disabled?: boolean; end?: React.ReactNode }) {
  const { p } = useTheme()
  const body = (
    <View style={styles.row}>
      <View style={{ flex: 1, minWidth: 96 }}>
        <Text style={[typeScale.settingsRow, { color: p.ink }]}>{label}</Text>
        {hint ? <Text style={[typeScale.small, { color: p.ink3, marginTop: 2 }]}>{hint}</Text> : null}
      </View>
      {value !== undefined ? <Text style={[typeScale.settingsRow, { color: p.ink2, flexShrink: 1, maxWidth: '54%', textAlign: 'right' }]} numberOfLines={1}>{value}</Text> : null}
      {end}
      {onPress ? <View style={{ flexShrink: 0 }}><ChevronRightIcon size={16} color={p.ink3} /></View> : null}
    </View>
  )
  if (!onPress || disabled) return <View style={disabled ? { opacity: 0.45 } : null}>{body}</View>
  return <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => pressed ? { backgroundColor: p.hover } : null}>{body}</Pressable>
}

function Field({ label, value, placeholder, multiline, maxLength, editable = true, onSave }: {
  label: string; value?: string; placeholder?: string; multiline?: boolean; maxLength?: number; editable?: boolean; onSave: (next: string) => void
}) {
  const { p } = useTheme()
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <View style={styles.row}>
      <View style={{ flex: 1 }}>
        <Text style={[typeScale.settingsRow, { color: p.ink3, fontSize: 13 }]}>{label}</Text>
        <TextInput
          style={[typeScale.settingsRow, { color: p.ink, paddingVertical: 4 }, multiline ? { minHeight: 90, textAlignVertical: 'top' } : null]}
          value={draft ?? value ?? ''}
          placeholder={placeholder}
          placeholderTextColor={p.ink3}
          accessibilityLabel={label}
          editable={editable}
          maxLength={maxLength}
          multiline={multiline}
          onChangeText={setDraft}
          onBlur={() => {
            const next = draft?.trim()
            setDraft(null)
            if (next !== undefined && next !== (value ?? '')) onSave(next)
          }}
        />
      </View>
    </View>
  )
}

function SwitchRow({ label, hint, on, disabled, onChange }: { label: string; hint?: string; on: boolean; disabled?: boolean; onChange: (next: boolean) => void }) {
  const { p } = useTheme()
  return (
    <View style={[styles.row, disabled ? { opacity: 0.45 } : null]}>
      <View style={{ flex: 1 }}>
        <Text style={[typeScale.settingsRow, { color: p.ink }]}>{label}</Text>
        {hint ? <Text style={[typeScale.small, { color: p.ink3, marginTop: 2 }]}>{hint}</Text> : null}
      </View>
      <Pressable accessibilityRole="switch" accessibilityLabel={label} accessibilityState={{ checked: on, disabled }} disabled={disabled} onPress={() => onChange(!on)}
        style={[styles.switch, { backgroundColor: on ? p.accent : p.line }]}>
        <View style={[styles.knob, { backgroundColor: p.accentInk, alignSelf: on ? 'flex-end' : 'flex-start' }]} />
      </Pressable>
    </View>
  )
}

// A choice of a few values, all in view: the same control as the phone's own settings.
function Segmented({ options, value, onPick }: { options: { id: string; label: string }[]; value: string; onPick: (id: string) => void }) {
  const { p } = useTheme()
  return (
    <View style={[styles.segRow, { backgroundColor: p.hover }]} accessibilityRole="radiogroup">
      {options.map(option => {
        const on = option.id === value
        return (
          <Pressable key={option.id} accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={() => onPick(option.id)}
            style={[styles.seg, on && [{ backgroundColor: p.card }, shadow(1)]]}>
            <Text style={[typeScale.small, { color: on ? p.ink : p.ink2, fontWeight: on ? '600' : '400' }]} numberOfLines={1}>{option.label}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

function DangerRow({ label, confirm, busy, onConfirm }: { label: string; confirm: string; busy?: boolean; onConfirm: () => void }) {
  const { p } = useTheme()
  return (
    <Pressable accessibilityRole="button" disabled={busy} onPress={() => confirmDanger(confirm, label, onConfirm)} style={({ pressed }) => [styles.row, pressed && { backgroundColor: p.hover }]}>
      <Text style={[typeScale.settingsRow, { color: p.danger, flex: 1 }]}>{label}</Text>
    </Pressable>
  )
}

type Model = NonNullable<TeamState['models']>[number]

function useWrite(navigation: any) {
  const { call } = useTeam()
  const [error, setError] = useState<string | null>(null)
  const run = async (name: string, body: Record<string, unknown>, done?: (value: unknown) => void) => {
    try { const value = await call(name, body); setError(null); done?.(value); return true }
    catch (failure) {
      const code = (failure as { code?: string })?.code
      if (code !== 'unlock/canceled') setError((failure as Error)?.message ?? String(failure))
      return false
    }
  }
  return { run, error }
}

// Like the desktop, a Bot or group the user just made (or duplicated) opens
// its chat, once the team lists it.
function useOpenWhenListed(navigation: any) {
  const { team } = useTeam()
  const [target, setTarget] = useState<{ kind: 'bot' | 'room'; id: string } | null>(null)
  useEffect(() => {
    if (target === null) return
    const listed = target.kind === 'bot' ? botOf(team, target.id) !== undefined : (team?.rooms ?? []).some(room => room.id === target.id)
    if (!listed) return
    setTarget(null)
    openChat(navigation, target)
  }, [target, team])
  return setTarget
}

// ------------------------------------------------------------ Bot details

export function BotDetails({ route, navigation }: any) {
  const { team, online, hello } = useTeam()
  const bot = botOf(team, route.params?.botId ?? '')
  if (bot === undefined) return <Screen title=""><BackRow title="" onBack={() => navigation.goBack()} /></Screen>
  return <BotDetailsContent key={bot.id} bot={bot} team={team} writable={online && !team?.readOnly}
    hasRouting={hello?.capabilities.includes('agent-routing') === true}
    hasFailover={hello?.capabilities.includes('bot-failover') === true}
    hasSectionContext={hello?.capabilities.includes('section-context') === true} navigation={navigation} />
}

function BotDetailsContent({ bot, team, writable, hasRouting, hasFailover, hasSectionContext, navigation }: {
  bot: Bot; team: TeamState | null; writable: boolean; hasRouting: boolean; hasFailover: boolean; hasSectionContext: boolean; navigation: any
}) {
  const { p, dark } = useTheme()
  const insets = useSafeAreaInsets()
  const { run, error } = useWrite(navigation)
  const open = useOpenWhenListed(navigation)
  const [appearanceOpen, setAppearanceOpen] = useState(false)
  const [failoverOpen, setFailoverOpen] = useState(false)
  const [routingOpen, setRoutingOpen] = useState(false)
  const stats = useDetailStats(bot)
  const permissions = team?.permissions
  const save = (patch: Record<string, unknown>) => writable ? run('update-bot', { id: bot.id, ...patch }) : Promise.resolve(false)
  const configureGodbot = () => navigation.navigate('Settings', { screen: 'GodbotAgent', initial: false })
  const section = team?.sections?.find(entry => entry.id === bot.sectionId)
  const main = isMain(team, bot.id)
  const primary = team?.mainBotId === bot.id
  const privacyBlock = botPrivacyBlock(bot, team)
  const locked = Boolean(bot.accountProfileId || (bot.model ?? bot.appliedModel)?.startsWith('ag-ui-'))
  const avatar = <Avatar bot={bot} dark={dark} size={64} ring={p.main} />
  return (
    <Screen title={bot.name}>
      <View style={[styles.detailTop, { paddingTop: 8 }]}>
        <RoundButton label={t('Back')} onPress={() => navigation.goBack()}><ChevronLeftIcon color={p.ink2} /></RoundButton>
      </View>
      {error ? <Text accessibilityRole="alert" style={[typeScale.small, { color: p.danger, marginHorizontal: 18, marginTop: 6 }]}>{error}</Text> : null}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: insets.bottom + 24, paddingHorizontal: 18 }}>
          <View style={styles.detailIdentity}>
            {writable ? (
              <Pressable accessibilityRole="button" accessibilityLabel={t(appearanceOpen ? 'Done' : 'Edit Bot avatar')} accessibilityState={{ expanded: appearanceOpen }}
                onPress={() => setAppearanceOpen(value => !value)} style={{ alignItems: 'center' }}>
                {avatar}
                <Text style={[typeScale.caption, { color: p.ink2, marginTop: 4 }]}>{t(appearanceOpen ? 'Done' : 'Edit')}</Text>
              </Pressable>
            ) : avatar}
            <DetailIdentity bot={bot} writable={writable} save={save} />
            <SessionIdLine id={conversationOfPart(bot, currentPart(bot))?.id ?? currentPart(bot)} testID="bot-session-copy" />
          </View>
          <View style={[styles.tabs, { backgroundColor: p.hover }]} accessibilityRole="tablist">
            <View accessibilityRole="tab" accessibilityState={{ selected: true }} style={[styles.tab, { backgroundColor: p.card }]}><Text style={[typeScale.small, { color: p.ink, fontWeight: '500' }]}>{t('Details')}</Text></View>
            <Pressable accessibilityRole="tab" onPress={() => navigation.navigate('BotBrowser', { bot })} style={styles.tab}><Text style={[typeScale.small, { color: p.ink2 }]}>{t('Browser')}</Text></Pressable>
            <Pressable accessibilityRole="tab" onPress={() => navigation.navigate('BotComputer', { botId: bot.id })} style={styles.tab}><Text style={[typeScale.small, { color: p.ink2 }]}>{t('Computer')}</Text></Pressable>
          </View>
          {appearanceOpen && writable ? <BotAppearance bot={bot} save={save} /> : null}
          <Row label={t('View Bot work')} onPress={() => navigation.navigate('WorkBoard', { filters: { owner: bot.id } })} />
          <DetailStats stats={stats} />
          <DetailTitle text={t('Model')} />
          <ModelMenu bot={bot} readOnly={!writable} onManage={configureGodbot} />
          {permissions?.options && permissions.options.length > 0 ? (
            <>
              <DetailTitle text={t('Permissions')} />
              <PermissionPicker options={permissions.options} saved={bot.permission ?? permissions.defaultPreset} repick={bot.permission === undefined} disabled={!writable} onPick={permission => void save({ permission })} />
            </>
          ) : null}
          <BotConnectors bot={bot} team={team} writable={writable} run={run} />
          <DetailTitle text={t('Working folder')} />
          <BotFolder bot={bot} navigation={navigation} writable={writable} />
          <BotRunMode bot={bot} team={team} writable={writable} save={save} configureGodbot={configureGodbot} />
          {hasRouting ? <Section inset={0} label={t('Agent routing')}>
            <Row label={t(bot.agentRouting?.mode === 'auto' ? 'Automatic routing' : 'Fixed Agent')}
              value={writable ? t('Configure') : undefined} onPress={writable ? () => setRoutingOpen(true) : undefined} />
          </Section> : null}
          {!hasRouting && hasFailover ? <Section inset={0} label={t('Failover')}>
            <Row label={t(bot.failover ? 'Enabled' : 'Disabled')} hint={locked ? t('This Bot uses a dedicated Agent binding.') : undefined} />
            {writable && !locked && (failoverOpen
              ? <BotFailoverEditor bot={bot} team={team} save={failover => save({ failover })} close={() => setFailoverOpen(false)} />
              : <Row label={t('Configure failover')} onPress={() => setFailoverOpen(true)} />)}
          </Section> : null}
          {bot.failoverHistory?.length ? <Section inset={0} label={t('Failover history')}>
            {bot.failoverHistory.map(row => <FailoverActivity key={row.id} row={row} navigation={navigation} />)}
          </Section> : null}
          {bot.disabledSkills !== undefined ? <BotSkills bot={bot} run={run} writable={writable} /> : null}
          <BotCapabilities bot={bot} team={team} run={run} writable={writable} openLibrary={() => navigation.navigate('SharedCapabilities')} />
          <DetailAbout bot={bot} writable={writable} onSave={instructions => save({ instructions })} />
          <Section inset={0} label={t('Privacy')}>
            <SwitchRow label={t('Private')} hint={t(privacyBlock ?? 'Other Bots cannot read its folder, memory or chats, and you approve what it shares with them.')}
              on={bot.private === true} disabled={!writable || privacyBlock !== undefined} onChange={next => void save({ private: next })} />
          </Section>
          {team?.memory === false ? null : <MemorySummary bot={bot} onOpen={() => navigation.navigate('Memory', { id: bot.id, name: bot.name, group: false })} />}
          <UsageSummary bot={bot} stats={stats} onOpen={() => navigation.navigate('Usage', { botId: bot.id, name: bot.name })} />
          <AutomationSummary bot={bot} onOpen={() => navigation.navigate('Automation', { botId: bot.id })} />
          {section && hasSectionContext ? <Section inset={0} label={section.name}>
            <Row label={t('Section description and memory')} onPress={() => navigation.navigate('Memory', { id: section.id, name: section.name, section: true })} />
          </Section> : null}
          <MainBotSettings bot={bot} team={team} writable={writable} run={run} />
          {primary ? null : <Section inset={0} label={t('Sidebar')}>
            <SwitchRow label={t('Pin')} hint={t('Kept above the other chats.')} on={bot.pinned === true} disabled={!writable}
              onChange={pinned => void run('set-flags', { id: bot.id, pinned })} />
            {main ? null : <SwitchRow label={t('Hide from sidebar')} hint={t('Search still finds it.')} on={bot.hidden === true} disabled={!writable}
              onChange={hidden => void run('set-flags', { id: bot.id, hidden })} />}
          </Section>}
          {writable && (bot.private !== true || !main) ? <Section inset={0} label={t('Manage')}>
            {bot.private === true ? null : <Row label={t('Duplicate')} hint={t('A copy with the same job and model, and fresh memory.')} onPress={() => void run('duplicate-bot', { id: bot.id }, value => open({ kind: 'bot', id: (value as Bot).id }))} />}
            {main ? null : <DangerRow label={t('Delete Bot')} confirm={t('Delete {name}?', { name: bot.name })} onConfirm={() => void run('delete-bot', { id: bot.id }, () => openChat(navigation))} />}
          </Section> : null}
        </ScrollView>
      </KeyboardAvoidingView>
      {routingOpen && hasRouting ? <AgentRoutingEditor bot={bot} writable={writable} onClose={() => setRoutingOpen(false)} /> : null}
    </Screen>
  )
}

type ManageWrite = ReturnType<typeof useWrite>['run']

const COMPUTER_LEVEL_NAMES: Record<ComputerLevel, string> = { off: 'Off', view: 'View only', background: 'Background', foreground: 'Foreground' }
const COMPUTER_PROVIDER_NAMES: Record<ComputerProvider['state'], string> = {
  off: 'Off',
  loading: 'Loading the provider…',
  ready: 'Ready',
  error: 'Could not load the provider',
  missing: 'A compatible signed Godbot desktop app is required.',
  occupied: 'Another computer-use provider is running',
  unsupported: 'Computer use is not available on this host',
}

export function BotComputer({ route, navigation }: any) {
  const botId = route.params?.botId as string
  const { p } = useTheme()
  const insets = useSafeAreaInsets()
  const { team, online, call, refresh } = useTeam()
  const { run, error } = useWrite(navigation)
  const focused = useIsFocused()
  const computer = team?.computer
  const bot = botOf(team, botId)
  const supported = computer?.perBot === true
  const canCheck = supported && computer.macos === true && focused && online
  const writable = online && !team?.readOnly
  const main = isMain(team, botId)
  const eligible = !main && bot?.private === true
  const [checking, setChecking] = useState(false)
  const [system, setSystem] = useState<ComputerSystemStatus | null>()
  const [saving, setSaving] = useState(false)
  const probe = useRef(0)
  const check = useCallback(async () => {
    const current = ++probe.current
    setChecking(true)
    const view = await call('computer-system-status').catch(() => null) as ComputerSystemStatus | null
    if (probe.current === current) {
      setSystem(view)
      setChecking(false)
    }
  }, [call])
  useEffect(() => {
    if (!canCheck) return
    void check()
    return () => { ++probe.current }
  }, [canCheck, check])
  const change = async (endpoint: string, body: Record<string, unknown>) => {
    if (!writable || saving) return
    setSaving(true)
    try {
      await run(endpoint, { botId, ...body })
      refresh?.()
    } finally {
      setSaving(false)
    }
  }
  const selected = computer?.bots?.[botId]
  const level = selected?.level ?? 'off'
  const levels = Object.entries(COMPUTER_LEVEL_NAMES)
    .filter(([id]) => computer?.levels?.includes(id))
    .map(([id, label]) => ({ id, label: t(label) }))
  const apps = Object.entries(selected?.apps ?? {})
  const provider = system?.provider?.state ?? computer?.provider?.state
  const providerLabel = system === null && provider === 'loading' ? 'Not checked' : COMPUTER_PROVIDER_NAMES[provider ?? 'loading']
  const unlocked = system?.console === 'unlocked'
  const permissionStatus = (granted: boolean | undefined) => t(!unlocked || granted === undefined ? 'Not checked' : granted ? 'Allowed' : 'Not allowed')
  return (
    <Screen title={t('Computer use')}>
      <BackRow title={t('Computer use')} onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: insets.bottom + 24 }}>
        {error ? <Text accessibilityRole="alert" style={[typeScale.small, { color: p.danger, marginTop: 6 }]}>{error}</Text> : null}
        {!bot || !supported ? <Section inset={0}>
          <Row label={t('Computer use')} hint={t('Update Godbot on this computer to manage computer use by Bot.')} />
        </Section> : <>
          <Section inset={0} label={t('Computer use level')}>
            {levels.map(({ id, label }) => {
              const checked = id === level
              const disabled = !eligible || !writable || saving
              return <Pressable key={id} accessibilityRole="radio" accessibilityLabel={label}
                accessibilityState={{ checked, disabled }} disabled={disabled} style={({ pressed }) => [styles.row, pressed && { backgroundColor: p.hover }]}
                onPress={() => { if (!checked) void change('computer-set-level', { level: id, perBot: true }) }}>
                <Text style={[typeScale.settingsRow, { color: p.ink, flex: 1 }]}>{label}</Text>
                {checked ? <CheckIcon color={p.accent} size={16} /> : null}
              </Pressable>
            })}
          </Section>
          <Text style={[typeScale.small, { color: p.ink3, marginTop: 6 }]}>{t(main
            ? "Desktop access requires a private Bot. Open another Bot's details to set it up."
            : bot.private === true ? "Desktop access is available in this Bot's own private chat."
              : 'Enable {setting} in Bot details to use desktop access.', { setting: t('Private') })}</Text>
          <Section inset={0} label={t('Desktop executor')}>
            <Row label={t(providerLabel ?? 'Not checked')}
              end={checking && canCheck ? <ActivityIndicator size="small" color={p.ink3} /> : undefined} />
            {canCheck && !checking ? <Row label={t('Refresh')} onPress={() => void check()} /> : null}
          </Section>
          {system?.managedComputerHost === true ? <Section inset={0} label={system.permissionApp ?? t('Permissions')}>
            <Row label={t('Accessibility')} value={permissionStatus(system.accessibility)} />
            <Row label={t('Screen Recording')} value={permissionStatus(system.screenRecording)} />
            {!unlocked ? <Row label={t('No unlocked graphical session')} /> : null}
            {unlocked && (!system.accessibility || !system.screenRecording)
              ? <Row label={t('Grant system permissions in Godbot Web on the Mac.')} /> : null}
          </Section> : null}
          {apps.length > 0 ? <Section inset={0} label={t('Allowed apps')}>
            {apps.map(([appKey, app]) => <Row key={appKey} label={app.name ?? appKey}
              value={writable ? t('Revoke') : undefined} disabled={saving}
              onPress={writable ? () => void change('computer-revoke-app', { appKey }) : undefined} />)}
          </Section> : null}
        </>}
      </ScrollView>
    </Screen>
  )
}

function DetailIdentity({ bot, writable, save }: {
  bot: Bot; writable: boolean; save: (patch: Record<string, unknown>) => Promise<boolean>
}) {
  const { p } = useTheme()
  const [name, setName] = useState<string | null>(null)
  const [role, setRole] = useState<string | null>(null)
  const commitName = async () => {
    const next = name?.trim()
    if (next && next !== bot.name && !await save({ name: next })) return
    setName(null)
  }
  const commitRole = async () => {
    const next = role?.trim()
    if (next !== undefined && next !== (bot.role ?? '') && !await save({ role: next })) return
    setRole(null)
  }
  return (
    <>
      <TextInput
        accessibilityLabel={t('Bot name')} editable={writable} value={name ?? bot.name} onChangeText={setName} onBlur={() => void commitName()}
        style={[typeScale.rowName, styles.identityName, { color: p.ink }]} maxLength={40} selectTextOnFocus autoCorrect={false}
        returnKeyType="done" submitBehavior="blurAndSubmit"
      />
      {writable || bot.role ? (
        <TextInput accessibilityLabel={t('Label')} editable={writable} value={role ?? bot.role ?? ''} onChangeText={setRole} onBlur={() => void commitRole()}
          placeholder={t('Add a label')} placeholderTextColor={p.ink3} style={[typeScale.caption, styles.identityRole, { color: p.ink2 }]}
          maxLength={24} returnKeyType="done" submitBehavior="blurAndSubmit" />
      ) : null}
    </>
  )
}

function DetailAbout({ bot, writable, onSave }: { bot: Bot; writable: boolean; onSave: (instructions: string) => Promise<boolean> }) {
  const { p } = useTheme()
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const saved = bot.instructions ?? ''
  const changed = draft !== null && draft.trim() !== saved
  const commit = async () => {
    if (!changed || saving) return
    setSaving(true)
    if (await onSave(draft.trim())) setDraft(null)
    setSaving(false)
  }
  if (!writable && saved === '') return null
  return (
    <>
      <DetailTitle text={t('About')} />
      <TextInput
        accessibilityLabel={t('Instructions')} editable={writable && !saving} value={draft ?? saved} onChangeText={setDraft}
        placeholder={t('What this Bot is responsible for…')} placeholderTextColor={p.ink3} multiline
        style={[typeScale.small, styles.aboutInput, { color: p.ink, borderColor: p.line, backgroundColor: p.card }]}
      />
      {changed && writable ? (
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: saving, busy: saving }} disabled={saving} onPress={() => void commit()}
          style={[styles.inlineAction, { backgroundColor: p.accent, alignSelf: 'flex-end', marginTop: 8 }]}>
          <Text style={[typeScale.small, { color: p.accentInk }]}>{t('Save')}</Text>
        </Pressable>
      ) : null}
    </>
  )
}

function BotFolder({ bot, navigation, writable }: { bot: Bot; navigation: any; writable: boolean }) {
  const { p } = useTheme()
  const folder = bot.workDir
  const label = folder ? folder.split(/[\\/]/).filter(Boolean).pop() ?? folder : t('Team workspace')
  const fixed = bot.accountProfileId !== undefined
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: !writable || fixed }} disabled={!writable || fixed}
        onPress={() => navigation.navigate('Folder', { current: folder, onPick: 'bot', botId: bot.id })}
        style={[styles.dropdown, { backgroundColor: p.card, borderColor: p.line }]}>
        <Text style={[typeScale.settingsRow, { color: p.ink, flex: 1 }]} numberOfLines={1}>{label}</Text>
        {writable && !fixed ? <ChevronRightIcon size={16} color={p.ink3} /> : null}
      </Pressable>
      {fixed ? <Text style={[typeScale.caption, { color: p.ink3, marginTop: 5 }]}>{t('Manage the sandbox account and its working folder in Godbot Web.')}</Text> : null}
    </>
  )
}

function BotConnectors({ bot, team, writable, run }: { bot: Bot; team: TeamState | null; writable: boolean; run: ManageWrite }) {
  const { p } = useTheme()
  const [pending, setPending] = useState<string | null>(null)
  const data = team?.connectors
  const list = connectorRows(data).filter(connector => connector.state === 'ready')
  const rows = [...list, ...(data?.mail?.accounts?.length ? [{ id: 'mail', name: t('Mailbox'), offFor: data.mail.offFor }] : [])]
  if (rows.length === 0) return null
  return (
    <>
      <DetailTitle text={t('Connectors')} />
      <View style={[styles.detailRows, { borderColor: p.line, backgroundColor: p.card }]}>
        {rows.map((row, index) => {
          const offFor = row.offFor ?? []
          const on = !offFor.includes(bot.id)
          const change = async (activate: boolean) => {
            setPending(row.id)
            await run('connector-set', { id: row.id, offFor: activate ? offFor.filter(id => id !== bot.id) : [...offFor, bot.id] })
            setPending(null)
          }
          return (
            <Fragment key={row.id}>
              {index > 0 ? <View style={[styles.divider, { backgroundColor: p.line }]} /> : null}
              <SwitchRow label={row.name} on={on} disabled={!writable || pending !== null} onChange={value => void change(value)} />
            </Fragment>
          )
        })}
      </View>
    </>
  )
}

function RoundButton({ label, onPress, children }: { label: string; onPress: () => void; children: React.ReactNode }) {
  return (
    <IconButton label={label} size="md" variant="tonal" hitSlop={6} onPress={onPress}>
      {children}
    </IconButton>
  )
}

function DetailTitle({ text }: { text: string }) {
  const { p } = useTheme()
  return <Text style={[typeScale.caption, { color: p.ink2, marginTop: 18, marginBottom: 8 }]}>{text}</Text>
}

const PRESET_LABELS: Record<string, string> = { 'read-only': 'Read only', 'workspace-write': 'Workspace', 'danger-full-access': 'Full access' }

// An inherited preset can be saved explicitly, as on the Web.
function PermissionPicker({ options, saved, repick, disabled, onPick }: {
  options: { value: string; name: string }[]; saved?: string; repick: boolean; disabled: boolean; onPick: (value: string) => void
}) {
  const { p } = useTheme()
  return (
    <View style={[styles.segments, { backgroundColor: p.hover }]} accessibilityRole="radiogroup">
      {options.map(option => {
        const on = option.value === saved
        const danger = option.value === 'danger-full-access'
        return (
          <Pressable key={option.value} accessibilityRole="radio" accessibilityState={{ checked: on, disabled }} disabled={disabled}
            onPress={() => { if (!on || repick) onPick(option.value) }}
            style={[styles.segment, on ? { backgroundColor: p.card } : null]}>
            <Text style={[typeScale.small, { color: danger ? p.danger : on ? p.ink : p.ink2, fontWeight: on ? '500' : '400', textAlign: 'center' }]}>
              {PRESET_LABELS[option.value] ? t(PRESET_LABELS[option.value]) : option.name}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

// memory-panel.js MemoryRow: how much the Bot keeps, and the way in.
function MemorySummary({ bot, onOpen }: { bot: Bot; onOpen: () => void }) {
  const { p } = useTheme()
  const { call, team } = useTeam()
  const [count, setCount] = useState<number | null>(null)
  useEffect(() => {
    let live = true
    call('memory-view', { botId: bot.id }).then(view => { if (live) setCount((view as { entries?: unknown[] })?.entries?.length ?? 0) }).catch(() => {})
    return () => { live = false }
  }, [bot.id, team?.revision])
  const label = count === null ? t('Loading…') : count === 0 ? t('Nothing saved yet') : count === 1 ? t('1 entry') : t('{count} entries', { count })
  return (
    <>
      <DetailTitle text={t('Memory')} />
      <Pressable accessibilityRole="button" accessibilityLabel={t("Manage {name}'s memory", { name: bot.name })} onPress={onOpen}
        style={[styles.dropdown, { backgroundColor: p.card, borderColor: p.line }]}>
        <Text style={[typeScale.settingsRow, { color: p.ink, flex: 1 }]}>{label}</Text>
        <Text style={[typeScale.small, { color: p.ink3 }]}>{t('Manage')}</Text>
        <ChevronRightIcon color={p.ink3} />
      </Pressable>
    </>
  )
}

const formatTokens = (count: number) => (count >= 1e6 ? `${(count / 1e6).toFixed(1)}M` : count >= 1e3 ? `${(count / 1e3).toFixed(1)}K` : String(count))

// The run stats of the Bot's current chat: read when it shows, and again each time a turn
// there closes (desktop details-drawer.js RunStats does the same).
function useDetailStats(bot?: Bot) {
  const { call, team, computer, hello, online } = useTeam()
  const scope = `${computer?.hostDeviceId ?? ''}:${hello?.boot ?? ''}:${bot?.id ?? ''}:${bot?.sessionId ?? ''}`
  const turns = useRef<TurnWatch | null>(null)
  turns.current = watchTurns(turns.current, scope, team?.work?.turns?.[bot?.sessionId ?? ''])
  const closed = turns.current.closed
  const [read, setRead] = useState<{ scope: string; stats: SessionStats | null } | null>(null)
  useEffect(() => {
    if (!online || bot === undefined) return
    let live = true
    call('run-stats', { botId: bot.id }).then(value => {
      if (live) setRead({ scope, stats: value as SessionStats | null })
    }).catch(() => {})
    return () => { live = false }
  }, [call, scope, closed, online])
  return read?.scope === scope ? read.stats : null
}

function DetailStats({ stats }: { stats: SessionStats | null }) {
  const { p } = useTheme()
  const { turns, speed, cacheHit, context } = sessionFigures(stats)
  const labels = [
    turns > 0 ? turns === 1 ? t('1 turn') : t('{count} turns', { count: turns }) : '',
    speed !== null ? t('{speed} tok/s', { speed }) : '',
    cacheHit !== null ? t('Cache hit {hit}%', { hit: cacheHit }) : '',
    context !== null ? t('Context {percent}%', { percent: context }) : '',
  ].filter(Boolean)
  return labels.length === 0 ? null : (
    <Text style={[typeScale.caption, { color: p.ink2, marginTop: 16, textAlign: 'center' }]}>{labels.join(' · ')}</Text>
  )
}

function UsageSummary({ bot, stats, onOpen }: { bot: Bot; stats: SessionStats | null; onOpen: () => void }) {
  const { p } = useTheme()
  const { total, input, cacheRead } = sessionUsage(stats)
  const text = total === 0 ? '' : t('{tokens} tok · Cache hit {hit}%', { tokens: formatTokens(total), hit: input > 0 ? Math.round(cacheRead / input * 100) : 0 })
  return (
    <>
      <DetailTitle text={t('Usage')} />
      <Pressable accessibilityRole="button" accessibilityLabel={t("{name}'s usage", { name: bot.name })} onPress={onOpen} style={{ flexDirection: 'row', justifyContent: 'space-between', minHeight: 32, alignItems: 'center' }}>
        <Text style={[typeScale.small, { color: p.ink2 }]}>{t('Current session')}</Text>
        <Text style={[typeScale.small, { color: text === '' ? p.ink3 : p.ink }]}>{text === '' ? t('No usage yet') : text}</Text>
      </Pressable>
    </>
  )
}

function AutomationSummary({ bot, onOpen }: { bot: Bot; onOpen: () => void }) {
  const { p } = useTheme()
  const { call, online, hello } = useTeam()
  const focused = useIsFocused()
  const full = hello?.capabilities.includes('unified-automation') === true
  const [view, setView] = useState<AutomationView | null>(null)
  useEffect(() => {
    if (!focused || !online) return
    let live = true
    call(full ? 'automation-view' : 'schedules').then(value => {
      if (live) setView(full ? value as AutomationView : legacyAutomationView(value as Parameters<typeof legacyAutomationView>[0]))
    }).catch(() => {})
    return () => { live = false }
  }, [call, focused, online, bot.sessionId, full])
  const tasks = (view?.items ?? []).filter(item => item.target.id === bot.id && item.status !== 'finished')
  return <>
    <DetailTitle text={t('Automation')} />
    {tasks.slice(0, 3).map(task => <Pressable key={task.source + '/' + task.id} accessibilityRole="button"
      onPress={onOpen} style={{ minHeight: 36, justifyContent: 'center' }}>
      <Text style={[typeScale.small, { color: p.ink }]} numberOfLines={1}>{task.title}</Text>
    </Pressable>)}
    <Pressable accessibilityRole="button" onPress={onOpen} style={{ minHeight: 32, justifyContent: 'center' }}>
      <Text style={[typeScale.small, { color: p.ink2 }]}>{t('View automations for this Bot')}</Text>
    </Pressable>
  </>
}

type PersonalSkill = { name: string; description: string }

function BotSkills({ bot, run, writable }: { bot: Bot; run: ManageWrite; writable: boolean }) {
  const { call, online } = useTeam()
  const focused = useIsFocused()
  const [skills, setSkills] = useState<PersonalSkill[] | false | null>(null)
  const [request, refresh] = useState(0)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!focused || !online) return
    let current = true
    call('bot-skills', { botId: bot.id }).then(items => {
      if (current) setSkills(items as PersonalSkill[])
    }, () => {
      if (current) setSkills(false)
    })
    return () => { current = false }
  }, [call, focused, online, bot.id, request])
  const change = async (name: string, enabled: boolean) => {
    setSaving(true)
    try { await run('bot-skill-set', { botId: bot.id, name, enabled }) }
    finally { setSaving(false) }
  }
  const hint = skills === false || (!online && skills === null) ? t('Could not load personal skills.')
    : skills === null ? t('Loading…')
      : skills.length === 0 ? t('Ask this Bot to save a personal skill, or add a SKILL.md on the host.') : undefined
  return (
    <Section inset={0} label={t('Personal skills')}>
      {hint ? <Row label={hint} /> : null}
      {skills && skills.map(skill => (
        <SwitchRow key={skill.name} label={skill.name} hint={skill.description}
          on={!bot.disabledSkills?.includes(skill.name)} disabled={!writable || saving}
          onChange={enabled => void change(skill.name, enabled)} />
      ))}
      <Row label={t('Refresh skills')} disabled={!online || skills === null || saving}
        onPress={() => { setSkills(null); refresh(value => value + 1) }} />
    </Section>
  )
}

// The desktop's BotCapabilitiesCard: packs first, then by name; a switch per
// library item, with its status for this Bot while attached.
function BotCapabilities({ bot, team, run, writable, openLibrary }: {
  bot: Bot; team: TeamState | null; run: ManageWrite; writable: boolean; openLibrary: () => void
}) {
  const route = modelRoute(bot.appliedModel ?? bot.model ?? bot.engine)
  if (isLocalModel(route) || route.startsWith('ag-ui-')) {
    return (
      <Section inset={0} label={t('Capabilities')}>
        <Row label={t('Managed by the agent')} hint={t('Configure skills and MCP servers in the agent environment for this Bot.')} />
      </Section>
    )
  }
  const library = team?.capabilities ?? []
  const items = [...library].sort((a, b) => Number(b.kind === 'pack') - Number(a.kind === 'pack') || a.name.localeCompare(b.name))
  const attached = new Set(bot.capabilities ?? [])
  const statuses = team?.capabilityStatuses?.[bot.id] as Record<string, CapabilityStatus> | undefined
  return (
    <Section inset={0} label={t('Capabilities')}>
      <Row label={t('Shared capabilities')} hint={items.length === 0 ? t('Add a skill or MCP server, then enable it for this Bot.') : undefined} onPress={openLibrary} />
      {items.map(item => (
        <SwitchRow key={item.name} label={item.name} hint={attached.has(item.name) ? capabilityStatusText(statuses?.[item.name]) : undefined}
          on={attached.has(item.name)} disabled={!writable} onChange={next => void run('bot-capability', { botId: bot.id, name: item.name, attached: next })} />
      ))}
    </Section>
  )
}

function BotAppearance({ bot, save }: { bot: Bot; save: (patch: Record<string, unknown>) => Promise<boolean> }) {
  const { p, dark } = useTheme()
  const shape = bot.avatar?.shape ?? 'star'
  const color = bot.color ?? 'blue'
  return (
    <>
      <Section inset={0} label={t('Character shape')}>
        <PickGrid columns={5} ids={SHAPES} picked={shape} onPick={id => save({ avatar: { ...bot.avatar, shape: id } })}
          draw={(id, size) => <Avatar bot={{ ...bot, avatar: { ...bot.avatar, shape: id }, color }} dark={dark} size={size * 0.72} ring={p.card} />} />
      </Section>
      <Section inset={0} label={t('Character color')}>
        <PickGrid columns={6} ids={COLORS} picked={color} onPick={id => save({ color: id })}
          draw={(id, size) => <View style={{ width: size * 0.52, height: size * 0.52, borderRadius: size, backgroundColor: COLOR_PAINT[id] ?? inkColor(id, dark) }} />} />
      </Section>
      <Section inset={0} label={t('Photo')}>
        <Row label={t('Upload photo')} onPress={() => { void pickPhoto().then(image => { if (image !== null) save({ avatar: { ...bot.avatar, image } }) }) }} />
        {bot.avatar?.image ? <Row label={t('Remove photo')} onPress={() => save({ avatar: { shape: bot.avatar?.shape } })} /> : null}
      </Section>
    </>
  )
}

function MainBotSettings({ bot, team, writable, run }: { bot: Bot; team: TeamState | null; writable: boolean; run: ManageWrite }) {
  const [choosing, setChoosing] = useState(false)
  const main = isMain(team, bot.id)
  const onlyMain = main && mainsOf(team).size === 1
  const replacements = (team?.bots ?? []).filter(candidate => candidate.id !== bot.id && candidate.private !== true)
  return (
    <Section inset={0} label={t('Main Bot')}>
      {onlyMain ? (
        <Row label={t('Main Bot')} hint={t('Can create and change Bots, and runs every group chat.')}
          value={writable && replacements.length > 0 ? t(choosing ? 'Cancel' : 'Change') : undefined}
          onPress={writable && replacements.length > 0 ? () => setChoosing(!choosing) : undefined} />
      ) : (
        <SwitchRow label={t('Main Bot')} hint={t(bot.private === true ? 'A private Bot cannot be a Main Bot.' : 'Can create and change Bots, and runs every group chat.')}
          on={main} disabled={!writable || bot.private === true} onChange={next => void run('set-main', { id: bot.id, main: next })} />
      )}
      {choosing && onlyMain && writable ? replacements.map(candidate => (
        <Row key={candidate.id} label={candidate.name} onPress={() => void run('set-main', { id: candidate.id, main: true, replace: bot.id }, () => setChoosing(false))} />
      )) : null}
    </Section>
  )
}

function defaultModelForAgent(models: NonNullable<TeamState['models']>, route: string, fallback?: string | null) {
  const available = modelsForAgent(models, route)
  const preferred = available.find(item => item.ref === fallback || item.ref === `${route}/default`)
  return (preferred ?? available[0])?.ref ?? (isLocalModel(route) ? `${route}/default` : undefined)
}

function BotRunMode({ bot, team, writable, save, configureGodbot }: {
  bot: Bot; team: TeamState | null; writable: boolean; save: (patch: Record<string, unknown>) => Promise<boolean>; configureGodbot: () => void
}) {
  const [changing, setChanging] = useState(false)
  const [targetAgent, setTargetAgent] = useState<DiscoveredAgent>()
  const [targetModel, setTargetModel] = useState<string>()
  const { draft, reset } = useModelDraft()
  const { agents, loading, error } = useDiscoveredAgents(changing)
  const engine = agentForModel(bot.model ?? bot.appliedModel)
  const fixed = bot.accountProfileId !== undefined
  const catalog = team?.models ?? []
  const current = modelOf(bot, catalog)
  const label = engine === GODBOT_BUILTIN ? 'Godbot' : current?.provider ?? bot.engine ?? engine
  const choices = agentChoices(agents, catalog).filter(agent => agent.route !== engine &&
    !agent.sandbox && !agent.accountProfileId && !agent.route.startsWith('local-sandbox-'))
  const close = () => { setChanging(false); setTargetAgent(undefined); setTargetModel(undefined); reset() }
  const pick = () => {
    if (!targetAgent || !targetModel) return
    const groups = (team?.rooms ?? []).filter(room => room.members?.includes(bot.id)).length
    const note = groups === 0
      ? t('Its own chat starts a new part with a handoff before the next turn.')
      : t('Its own chat and {count} group chats each start a new part with a handoff before the next turn.', { count: groups })
    const signedOut = targetAgent.signedIn === false ? t('{agent} is not signed in. Sign in first, or its turns fail.', { agent: targetAgent.name }) : ''
    const privacy = bot.private === true && isLocalModel(targetAgent.route) ? t('The privacy rules of a private Bot do not cover the tools of a local agent.') : ''
    Alert.alert(t('Change what {name} runs on?', { name: bot.name }), [note, signedOut, privacy].filter(Boolean).join('\n\n'), [
      { text: t('Cancel'), style: 'cancel' },
      { text: t('Change and start a new part'), onPress: () => {
        void save({
          model: targetModel, changeEngine: true,
          effort: draft.effort ?? null, modelOptions: draft.modelOptions ?? null,
        }).then(ok => { if (ok) close() })
      } },
    ])
  }
  const chooseAgent = (agent: DiscoveredAgent) => {
    if (agent.route === targetAgent?.route) return
    setTargetAgent(agent)
    setTargetModel(defaultModelForAgent(catalog, agent.route, team?.defaultModel))
    reset()
  }
  return (
    <Section inset={0} label={t('Runs on')}>
      <Row label={label} hint={t(fixed ? 'Manage the sandbox account and its working folder in Godbot Web.'
        : engine === GODBOT_BUILTIN ? 'Built-in agent · model providers'
          : isLocalModel(engine) ? 'Answers through this CLI on your computer, with its own tools and sign-in.'
            : 'Remote agent')}
        value={writable && !fixed ? t(changing ? 'Cancel' : 'Change') : undefined}
        onPress={writable && !fixed ? () => changing ? close() : setChanging(true) : undefined} />
      {changing ? (
        <>
          {choices.map(agent => <Row key={agent.route} label={agent.name}
            hint={agent.route === GODBOT_BUILTIN ? t('Built-in agent · model providers') : cliStatus(agent)}
            value={agent.route === targetAgent?.route ? t('Selected') : undefined}
            onPress={() => chooseAgent(agent)} />)}
          {targetAgent ? (
            <View style={{ paddingHorizontal: 12, paddingVertical: 8 }}>
              <ModelPicker key={targetAgent.route} agentRoute={targetAgent.route} current={targetModel} draft={draft}
                onPick={ref => { if (ref !== targetModel) reset(); setTargetModel(ref) }} />
              {targetAgent.route === GODBOT_BUILTIN ? <Row label={t('Configure model providers')} onPress={configureGodbot} /> : null}
              {targetModel ? <Row label={t('Change and start a new part')} onPress={pick} /> : null}
            </View>
          ) : null}
          {loading ? <Row label={t('Looking for agent CLIs…')} /> : null}
          {error !== null && choices.length === 0 ? <Row label={error} /> : null}
          {!loading && error === null && choices.length === 0 ? <Row label={t('No other agents found')} /> : null}
        </>
      ) : null}
    </Section>
  )
}

// ------------------------------------------------------------ Create Bot

// Square choices in even columns that fill the card's width.
function PickGrid({ columns, ids, picked, onPick, draw }: { columns: number; ids: string[]; picked: string; onPick: (id: string) => void; draw: (id: string, size: number) => React.ReactNode }) {
  const { p } = useTheme()
  const [width, setWidth] = useState(0)
  const gap = 8
  const size = width === 0 ? 0 : Math.floor((width - gap * (columns - 1)) / columns)
  return (
    <View onLayout={event => setWidth(event.nativeEvent.layout.width - 24)} style={[styles.grid, { gap }]}>
      {size > 0 ? ids.map(id => (
        <Pressable key={id} accessibilityRole="radio" accessibilityLabel={t(id[0].toUpperCase() + id.slice(1))}
          accessibilityState={{ checked: picked === id }} onPress={() => onPick(id)}
          style={[styles.cell, { width: size, height: size }, picked === id ? { borderColor: p.accent, borderWidth: 2 } : { borderColor: p.line }]}>
          {draw(id, size)}
        </Pressable>
      )) : null}
    </View>
  )
}

export function NewBot({ navigation }: any) {
  const { p, dark } = useTheme()
  const { team } = useTeam()
  const { run, error } = useWrite(navigation)
  const [name, setName] = useState('')
  const [shape, setShape] = useState('star')
  const [color, setColor] = useState('blue')
  const models = team?.models ?? []
  const { agents } = useDiscoveredAgents()
  const [model, setModel] = useState<string | undefined>(() => (models.find(m => m.ref === team?.defaultModel) ?? models[0])?.ref)
  const { draft, reset } = useModelDraft()
  const selectedAgent = agentForModel(model)
  const agentOptions = agentChoices(agents, models)
  const pickModel = (ref?: string) => {
    if (ref !== model) reset()
    setModel(ref)
  }
  const chooseAgent = (route: string) => {
    if (route === selectedAgent) return
    pickModel(defaultModelForAgent(models, route, team?.defaultModel))
  }
  const [busy, setBusy] = useState(false)
  const open = useOpenWhenListed(navigation)
  const finalName = name.trim() || t('New Bot')
  const clash = (team?.bots ?? []).some(bot => bot.name.toLowerCase() === finalName.toLowerCase())
  const create = async () => {
    if (busy || clash) return
    setBusy(true)
    await run('create-bot', {
      name: finalName, color, avatar: { shape }, ...(model !== undefined ? { model } : {}),
      ...(draft.effort ? { effort: draft.effort } : {}),
      ...(Object.keys(draft.modelOptions ?? {}).length ? { modelOptions: draft.modelOptions } : {}),
    },
      value => open({ kind: 'bot', id: (value as Bot).id }))
    setBusy(false)
  }
  return (
    <Sheet>
      <SheetHeader title={t('Create new Bot')} left={{ label: t('Cancel'), onPress: () => navigation.goBack() }}
        right={{ label: t('Create'), onPress: () => void create(), disabled: busy || clash, strong: true }} />
      <ScrollView contentContainerStyle={{ paddingBottom: 64 }} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive">
        {error ? <Text style={[typeScale.small, { color: p.danger, marginHorizontal: 18, marginTop: 10 }]}>{error}</Text> : null}
        {/* The Bot as it will look, over its name, as the picks change. */}
        <View style={{ alignItems: 'center', marginTop: 8 }}>
          <Avatar bot={{ id: '', name: finalName, avatar: { shape }, color } as Bot} dark={dark} size={72} ring={p.main} />
        </View>
        <Section label={t('Name')}>
          <View style={styles.row}>
            <TextInput style={[typeScale.settingsRow, { color: p.ink, flex: 1 }]} value={name} onChangeText={setName}
              placeholder={t('New Bot')} placeholderTextColor={p.ink3} autoCapitalize="none" />
          </View>
          {clash ? <Text style={[typeScale.small, { color: p.danger, paddingHorizontal: 16, paddingBottom: 10 }]}>{t('Another Bot has this name.')}</Text> : null}
        </Section>
        <Section label={t('Character shape')}>
          <PickGrid columns={5} ids={SHAPES} picked={shape} onPick={setShape}
            draw={(id, size) => <Avatar bot={{ id: '', name: finalName, avatar: { shape: id }, color } as Bot} dark={dark} size={size * 0.72} ring={p.card} />} />
        </Section>
        <Section label={t('Character color')}>
          <PickGrid columns={6} ids={COLORS} picked={color} onPick={setColor}
            draw={(id, size) => <View style={{ width: size * 0.52, height: size * 0.52, borderRadius: size, backgroundColor: COLOR_PAINT[id] ?? inkColor(id, dark) }} />} />
        </Section>
        <Section label={t('Agent')}>
          {agentOptions.map(agent => <Row key={agent.route} label={agent.name}
            hint={agent.route === GODBOT_BUILTIN ? t('Built-in agent · model providers') : cliStatus(agent)}
            value={agent.route === selectedAgent ? t('Selected') : undefined} onPress={() => chooseAgent(agent.route)} />)}
        </Section>
        <View style={{ marginHorizontal: 14, marginTop: 18 }}>
          <Text style={[typeScale.caption, { color: p.ink3, marginBottom: 6, marginLeft: 4 }]}>{t('Model')}</Text>
          <ModelPicker key={selectedAgent} agentRoute={selectedAgent} current={model} onPick={pickModel} draft={draft} />
          {selectedAgent === GODBOT_BUILTIN ? (
            <Row label={t('Configure model providers')} onPress={() => navigation.navigate('Settings', { screen: 'GodbotAgent', initial: false })} />
          ) : null}
        </View>
      </ScrollView>
    </Sheet>
  )
}

// ------------------------------------------------------------ Group settings

const ROOM_MODES: [string, string][] = [['admin', 'Admin leads'], ['everyone', 'Everyone']]

// The desktop's group overview (details-drawer.js GroupOverview): members with the
// admin marked, the goal, who answers, memory and usage. Its gear opens the group settings.
export function GroupDetails({ route, navigation }: any) {
  const { p, dark } = useTheme()
  const { team, hello } = useTeam()
  // A member at work here shows what it does, and opens its work as the group chat does.
  const [workSheet, setWorkSheet] = useState<MemberWorkOpen | null>(null)
  const room = roomOf(team, route.params?.roomId ?? '')
  if (room === undefined) return <Screen title=""><BackRow title="" onBack={() => navigation.goBack()} /></Screen>
  const memberWork = hello?.capabilities?.includes('member-work') === true
  const working = (team?.work?.rooms?.[room.id] ?? []) as RoomWork[]
  const bots = team?.bots ?? []
  const members = (room.members ?? []).map(id => botOf(team, id)).filter((bot): bot is Bot => bot !== undefined)
  const admin = botOf(team, room.admin ?? '')
  const mode = admin !== undefined ? (room.mode ?? 'admin') : 'everyone'
  const notice = (room as { notice?: string }).notice
  return (
    <Screen title={room.name}>
      <View style={[styles.detailTop, { paddingTop: 8 }]}>
        <RoundButton label={t('Back')} onPress={() => navigation.goBack()}><ChevronLeftIcon color={p.ink2} /></RoundButton>
        <View style={{ flex: 1 }} />
        <RoundButton label={t('Group settings')} onPress={() => navigation.navigate('GroupSettings', { roomId: room.id })}><GearIcon size={18} color={p.ink2} /></RoundButton>
      </View>
      <ScrollView contentContainerStyle={{ paddingBottom: 40, paddingHorizontal: 18 }}>
        <View style={{ alignItems: 'center', paddingTop: 4 }}>
          <RoomAvatar room={room} bots={bots} dark={dark} size={56} ring={p.main} />
          <Text style={[typeScale.rowName, { color: p.ink, marginTop: 10, fontSize: 18, textAlign: 'center' }]}>{room.name}</Text>
          <Text style={[typeScale.caption, { color: p.ink3, marginTop: 2 }]}>{[t('{count} members', { count: members.length }), admin ? t('Admin {name}', { name: admin.name }) : t('No admin')].join(' · ')}</Text>
          <SessionIdLine id={room.sessionId ?? room.id} testID="group-session-copy" />
          <Row label={t('Show group board')} onPress={()=>navigation.navigate('WorkBoard',{filters:{room:room.id}})} />
        </View>
        {notice
          ? <Text style={[typeScale.small, { color: p.ink2, marginTop: 14 }]} numberOfLines={5}>{notice}</Text>
          : <Pressable accessibilityRole="button" onPress={() => navigation.navigate('GroupSettings', { roomId: room.id })} style={{ alignItems: 'center', paddingVertical: 14 }}>
              <Text style={[typeScale.small, { color: p.ink3 }]}>{t('Add a notice in group settings')}</Text>
            </Pressable>}
        <DetailTitle text={t('Members · {count}', { count: members.length })} />
        {members.map(member => {
          const entry = working.find(item => item.botId === member.id)
          const at = memberWork ? workAt(entry) : undefined
          return (
            <Pressable key={member.id} accessibilityRole="button" onPress={() => navigation.navigate('BotDetails', { botId: member.id })} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48 }}>
              <Avatar bot={member} dark={dark} size={32} ring={p.main} working={entry !== undefined} />
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={[typeScale.settingsRow, { color: p.ink }]} numberOfLines={1}>{member.name}</Text>
                  {member.id === room.admin ? <Text style={{ fontSize: 11, lineHeight: 16, paddingHorizontal: 6, borderRadius: 6, overflow: 'hidden', backgroundColor: p.hover, color: p.ink3 }}>{t('Admin')}</Text> : null}
                </View>
                {entry !== undefined
                  ? <Text style={[typeScale.caption, { color: p.ink2 }]} numberOfLines={1}>{`${workPhrase(entry)}…`}</Text>
                  : member.role ? <Text style={[typeScale.caption, { color: p.ink3 }]} numberOfLines={1}>{member.role}</Text> : null}
              </View>
              {at !== undefined ? (
                <Pressable accessibilityRole="button" accessibilityLabel={`${t('View process')} · ${member.name}`} hitSlop={6}
                  onPress={() => setWorkSheet({ roomId: room.id, botId: member.id, at })}
                  style={({ pressed }) => ({ minHeight: 32, paddingHorizontal: 12, borderRadius: radius.pill, justifyContent: 'center', backgroundColor: pressed ? p.active : p.hover })}>
                  <Text style={[typeScale.small, { color: p.ink2 }]}>{t('View process')}</Text>
                </Pressable>
              ) : null}
            </Pressable>
          )
        })}
        <DetailTitle text={t('Who answers')} />
        <Text style={[typeScale.small, { color: p.ink }]}>{mode === 'admin' ? t('Admin leads') : t('Everyone')}</Text>
        {team?.memory === false ? null : (
          <>
            <DetailTitle text={t('Memory')} />
            <Pressable accessibilityRole="button" onPress={() => navigation.navigate('Memory', { id: room.id, name: room.name, group: true })}
              style={[styles.dropdown, { backgroundColor: p.card, borderColor: p.line }]}>
              <Text style={[typeScale.settingsRow, { color: p.ink, flex: 1 }]}>{t('Memory')}</Text>
              <Text style={[typeScale.small, { color: p.ink3 }]}>{t('Manage')}</Text>
              <ChevronRightIcon color={p.ink3} />
            </Pressable>
          </>
        )}
      </ScrollView>
      {memberWork ? <MemberWorkSheet open={workSheet} onClose={() => setWorkSheet(null)} onSwitch={setWorkSheet}
        onOpenBoardItem={id => navigation.navigate('WorkBoard', { id })} /> : null}
    </Screen>
  )
}

export function GroupSettings({ route, navigation }: any) {
  const { p, dark } = useTheme()
  const { team } = useTeam()
  const { run, error } = useWrite(navigation)
  const room = roomOf(team, route.params?.roomId ?? '')
  if (room === undefined) return <Screen title=""><BackRow title="" onBack={() => navigation.goBack()} /></Screen>
  const bots = team?.bots ?? []
  const members = new Set(room.members ?? [])
  const update = (patch: Record<string, unknown>) => void run('update-room', { id: room.id, ...patch })
  const mode = room.admin !== undefined && bots.some(b => b.id === room.admin) ? (room.mode ?? 'admin') : 'everyone'
  return (
    <Screen title={room.name}>
      <BackRow title={t('Group settings')} onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        {error ? <Text style={[typeScale.small, { color: p.danger, marginHorizontal: 18, marginTop: 10 }]}>{error}</Text> : null}
        <Section label={t('Profile')}>
          <Field label={t('Name')} value={room.named === true ? room.name : ''} placeholder={t('Name after members')} onSave={name => update({ name })} />
          <Field label={t('Notice')} value={room.notice} multiline placeholder={t('Shared instructions every member reads before speaking…')} onSave={notice => update({ notice })} />
        </Section>
        <Section label={t('Who answers')}>
          <View style={{ paddingHorizontal: 16, paddingVertical: 12 }}>
            <Segmented value={mode} onPick={id => update({ mode: id })}
              options={ROOM_MODES.map(([id, label]) => ({ id, label: t(label) }))} />
          </View>
        </Section>
        {/* Tick to add or remove a member; among members, the admin is marked and
            another member can take the role. */}
        <Section label={t('Members · {count}', { count: members.size })}>
          {bots.map(bot => {
            const inRoom = members.has(bot.id)
            const leads = room.admin === bot.id
            const toggleMember = () => update({ members: inRoom ? [...members].filter(id => id !== bot.id) : [...members, bot.id] })
            return (
              <View key={bot.id} style={styles.row}>
                <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: inRoom }} onPress={toggleMember}
                  style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center' }}>
                  <Avatar bot={bot} dark={dark} size={32} ring={p.card} />
                  <Text style={[typeScale.settingsRow, { color: p.ink, flex: 1, minWidth: 0, marginLeft: 10 }]} numberOfLines={1}>{bot.name}</Text>
                </Pressable>
                {leads ? (
                  <Pressable accessibilityRole="button" onPress={() => update({ admin: null })} hitSlop={6}>
                    <Text style={[typeScale.caption, styles.adminTag, { color: p.accent, backgroundColor: p.hover }]}>{t('Admin')}</Text>
                  </Pressable>
                ) : inRoom ? (
                  <Pressable accessibilityRole="button" onPress={() => update({ admin: bot.id })} hitSlop={6}>
                    <Text style={[typeScale.caption, { color: p.ink3, paddingHorizontal: 6, paddingVertical: 6 }]}>{t('Make admin')}</Text>
                  </Pressable>
                ) : null}
                <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: inRoom }} onPress={toggleMember} hitSlop={8}
                  style={[styles.check, { marginLeft: 4, flexShrink: 0, borderColor: inRoom ? p.accent : p.line2, backgroundColor: inRoom ? p.accent : 'transparent' }]}>
                  {inRoom ? <CheckIcon size={14} color={p.accentInk} /> : null}
                </Pressable>
              </View>
            )
          })}
        </Section>
        <Section label={t('Danger')}>
          <DangerRow label={t('Delete group')} confirm={t('Delete {name}?', { name: room.name })} onConfirm={() => void run('delete-room', { id: room.id }, () => openChat(navigation))} />
        </Section>
      </ScrollView>
    </Screen>
  )
}

export function NewGroup({ navigation }: any) {
  const { p, dark } = useTheme()
  const { team } = useTeam()
  const { run, error } = useWrite(navigation)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [admin, setAdmin] = useState<string | null>(null)
  const bots = team?.bots ?? []
  const open = useOpenWhenListed(navigation)
  // As on the desktop: an admin and at least one more Bot, and the admin opens
  // by asking what the group is for. The first Bot picked leads until another is chosen.
  const lead = admin !== null && picked.has(admin) ? admin : [...picked][0] ?? null
  const ready = lead !== null && picked.size >= 2
  const create = () => {
    if (!ready) return
    const members = [lead, ...[...picked].filter(id => id !== lead)]
    void run('create-room', { members, admin: lead, greet: true }, value => open({ kind: 'room', id: (value as Room).id }))
  }
  return (
    <Sheet>
      <SheetHeader title={t('Create group chat')} left={{ label: t('Cancel'), onPress: () => navigation.goBack() }}
        right={{ label: t('Create'), onPress: create, disabled: !ready, strong: true }} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        <Text style={[typeScale.small, { color: p.ink3, marginHorizontal: 18, marginTop: 14 }]}>{t('Pick at least two Bots. The admin leads the group.')}</Text>
        {error ? <Text style={[typeScale.small, { color: p.danger, marginHorizontal: 18, marginTop: 10 }]}>{error}</Text> : null}
        {/* One list: tick the members; among them, the admin is marked and another
            member can take the role. */}
        <Section label={t('Members')}>
          {bots.map(bot => {
            const on = picked.has(bot.id)
            const leads = on && lead === bot.id
            const togglePick = () => setPicked(prev => { const next = new Set(prev); if (next.has(bot.id)) next.delete(bot.id); else next.add(bot.id); return next })
            return (
              <View key={bot.id} style={styles.row}>
                <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: on }} onPress={togglePick}
                  style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center' }}>
                  <Avatar bot={bot} dark={dark} size={32} ring={p.card} />
                  <Text style={[typeScale.settingsRow, { color: p.ink, flex: 1, minWidth: 0, marginLeft: 10 }]} numberOfLines={1}>{bot.name}</Text>
                </Pressable>
                {leads ? <Text style={[typeScale.caption, styles.adminTag, { color: p.accent, backgroundColor: p.hover, flexShrink: 0 }]}>{t('Admin')}</Text>
                  : on && picked.size > 1 ? (
                    <Pressable accessibilityRole="button" onPress={() => setAdmin(bot.id)} hitSlop={6}>
                      <Text style={[typeScale.caption, { color: p.ink3, paddingHorizontal: 6, paddingVertical: 6 }]}>{t('Make admin')}</Text>
                    </Pressable>
                  ) : null}
                <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: on }} onPress={togglePick} hitSlop={8}
                  style={[styles.check, { marginLeft: 4, flexShrink: 0, borderColor: on ? p.accent : p.line2, backgroundColor: on ? p.accent : 'transparent' }]}>
                  {on ? <CheckIcon size={14} color={p.accentInk} /> : null}
                </Pressable>
              </View>
            )
          })}
        </Section>
      </ScrollView>
    </Sheet>
  )
}


// ------------------------------------------------------------ Memory

export function Memory({ route, navigation }: any) {
  const { computer } = useTeam()
  const scope = route.params?.section === true ? 'section' : route.params?.group === true ? 'room' : 'bot'
  return <MemoryView key={`${computer?.hostDeviceId ?? ''}:${scope}:${route.params?.id ?? ''}`} route={route} navigation={navigation} />
}

function MemoryView({ route, navigation }: any) {
  const { p } = useTheme()
  const { call, team, online } = useTeam()
  const id = String(route.params?.id ?? '')
  const isGroup = route.params?.group === true
  const isSection = route.params?.section === true
  const section = isSection ? team?.sections?.find(entry => entry.id === id) : undefined
  const name = section?.name ?? String(route.params?.name ?? '')
  const memoryEnabled = team?.memory !== false
  const writable = online && !team?.readOnly
  const owner = useMemo(() => isSection ? { sectionId: id } : isGroup ? { roomId: id } : { botId: id }, [id, isGroup, isSection])
  const [view, setView] = useState<{ summary?: { text?: string; at?: number } | string | null; entries?: { scope: string; topic: string | null; text: string; added?: string | null; by?: string | null; source?: string | null }[]; error?: string | null } | null>(null)
  const [descriptionDraft, setDescriptionDraft] = useState<string | null>(null)
  const [savingDescription, setSavingDescription] = useState(false)
  const [asking, setAsking] = useState(false)
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState<string | null>(null)
  const [editor, setEditor] = useState<{ index: number | null; scope: string; topic: string; text: string } | null>(null)
  const [saving, setSaving] = useState(false)
  // What the computer said when a read or write failed (an entry too long, memory off, …).
  const [error, setError] = useState<string | null>(null)
  const failed = (f: { code?: string; message?: string }) => { if (f?.code !== 'unlock/canceled') setError(f?.message ?? String(f)) }
  const load = useCallback(() => {
    if (memoryEnabled) void call('memory-view', owner).then(v => setView(v as typeof view), failed)
  }, [call, owner, memoryEnabled])
  useEffect(() => { load() }, [load])
  const openEditor = (next: NonNullable<typeof editor>) => { setError(null); setEditor(next) }
  const forget = (entry: { scope: string; topic: string | null; text: string }) =>
    confirmDanger(t('Remove from memory'), t('Remove'), () => {
      setError(null)
      void call('memory-forget', { ...owner, scope: entry.scope, topic: entry.topic, text: entry.text }).then(load, failed)
    }, entry.text)
  const saveEditor = () => {
    if (!writable || editor === null || !editor.text.trim() || saving) return
    const existing = editor.index !== null ? view?.entries?.[editor.index] : undefined
    const body = { ...owner, scope: editor.scope, topic: editor.topic.trim() || null, text: existing?.text ?? '', next: editor.text.trim() }
    const endpoint = existing === undefined ? 'memory-add' : 'memory-edit'
    const payload = existing === undefined ? { ...owner, scope: editor.scope, topic: editor.topic.trim() || null, text: editor.text.trim() } : body
    setError(null)
    setSaving(true)
    // The editor stays open when the computer refuses, so the text is not lost.
    void call(endpoint, payload)
      .then(() => { setEditor(null); load() }, failed)
      .finally(() => setSaving(false))
  }
  const ask = () => { if (!question.trim()) return; setAsking(true); setError(null); void call('memory-ask', { ...owner, text: question.trim() }).then(v => { const r = v as { reply?: string; view?: typeof view }; setAnswer(typeof r.reply === 'string' ? r.reply : null); if (r.view !== undefined) setView(r.view) }, failed).finally(() => setAsking(false)) }
  const summary = memorySummaryText(view?.summary)
  const saveDescription = async () => {
    if (!section || !writable || savingDescription || descriptionDraft === null) return
    setError(null)
    setSavingDescription(true)
    try {
      await call('section-save', { id, description: descriptionDraft })
      setDescriptionDraft(null)
    } catch (failure) { failed(failure as Error) }
    finally { setSavingDescription(false) }
  }
  return (
    <Screen title={name}>
      <BackRow title={t(isSection ? 'Section description and memory' : 'Memory')} onBack={() => navigation.goBack()} />
      {section ? <Row label={t('Show section board')} onPress={()=>navigation.navigate('WorkBoard',{filters:{section:section.id}})} /> : null}
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        {section && <Section label={t('Section description')}>
          <View style={styles.row}>
            <TextInput accessibilityLabel={t('Section description')} value={descriptionDraft ?? section.description ?? ''}
              multiline editable={writable && !savingDescription} maxLength={4000} onChangeText={setDescriptionDraft}
              placeholder={t('Section description')} placeholderTextColor={p.ink3}
              style={[typeScale.settingsRow, { color: p.ink, flex: 1, minHeight: 80, textAlignVertical: 'top' }]} />
          </View>
          {writable && <Row label={t('Save description')} disabled={savingDescription || descriptionDraft === null ||
            descriptionDraft.trim() === (section.description ?? '')} onPress={() => void saveDescription()} />}
          <Row label={t('The section description and memory are available to every Bot in this section.')} />
        </Section>}
        {isSection && !section && <Row label={t('Unknown section')} disabled />}
        {isSection && !memoryEnabled && <Row label={t('Memory is turned off on this host')} disabled />}
        {error !== null && editor === null ? <Text style={[typeScale.small, { color: p.danger, marginHorizontal: 18, marginTop: 14 }]}>{error}</Text> : null}
        {summary !== null ? <Text style={[typeScale.caption, { color: p.ink3, margin: 18 }]}>{summary}</Text> : null}
        {!isSection && <View style={[styles.card, { backgroundColor: p.card, borderColor: p.line, marginTop: 14 }]}>
          <View style={styles.row}>
            <TextInput style={[typeScale.settingsRow, { color: p.ink, flex: 1 }]} value={question} onChangeText={setQuestion}
              placeholder={t('Ask memory')} placeholderTextColor={p.ink3} onSubmitEditing={ask} />
            <Pressable accessibilityRole="button" onPress={ask}><Text style={[typeScale.settingsRow, { color: p.accent }]}>{asking ? '…' : t('Ask')}</Text></Pressable>
          </View>
          {answer !== null ? <Text style={[typeScale.settingsRow, { color: p.ink, paddingHorizontal: 16, paddingBottom: 12 }]}>{answer}</Text> : null}
        </View>}
        {memoryEnabled && (!isSection || section) && <Section label={isSection ? t('Shared section memory') : t('{count} entries', { count: view?.entries?.length ?? 0 })}>
          {view === null && !error ? <Row label={t('Loading…')} disabled /> : null}
          {(view?.entries ?? []).map((entry, i) => {
            const by = entry.source === 'memory panel' ? t('by you') : entry.by ? t('by {name}', { name: entry.by }) : null
            const meta = [entry.added, by].filter(Boolean).join(' · ')
            return (
              <Pressable key={i} accessibilityRole="button" disabled={!writable} onPress={() => openEditor({ index: i, scope: entry.scope, topic: entry.topic ?? '', text: entry.text })} style={styles.row}>
                <View style={{ flex: 1 }}>
                  {entry.topic ? <Text style={[typeScale.small, { color: p.ink3 }]}>{entry.topic}</Text> : null}
                  <Text style={[typeScale.settingsRow, { color: p.ink }]}>{entry.text}</Text>
                  {meta !== '' ? <Text style={[typeScale.small, { color: p.ink3, marginTop: 2 }]}>{meta}</Text> : null}
                </View>
                {writable && <Pressable accessibilityRole="button" accessibilityLabel={t('Remove from memory')} onPress={() => forget(entry)} hitSlop={8}
                  style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ color: p.ink3, fontSize: 17 }}>×</Text>
                </Pressable>}
              </Pressable>
            )
          })}
          {view !== null && (view.entries ?? []).length === 0 ? <Row label={t('Nothing saved yet')} disabled /> : null}
          {view !== null && writable && <Row label={t('Add')} onPress={() => openEditor({ index: null, scope: isSection ? 'section' : isGroup ? 'group' : 'own', topic: '', text: '' })} />}
        </Section>}
      </ScrollView>
      <Modal visible={editor !== null} transparent animationType="fade" onRequestClose={() => setEditor(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.modalWrap}>
          <Pressable style={styles.scrim} onPress={() => setEditor(null)} />
          <View style={[styles.sheet, { backgroundColor: p.card, borderColor: p.line }]}>
            <View style={styles.row}><TextInput style={[typeScale.settingsRow, { color: p.ink, flex: 1 }]} editable={editor?.index === null} value={editor?.topic ?? ''} onChangeText={topic => setEditor(prev => prev === null ? null : { ...prev, topic })} placeholder={t(isSection ? 'Memory topic' : 'Topic')} placeholderTextColor={p.ink3} /></View>
            <View style={[styles.divider, { backgroundColor: p.line }]} />
            <View style={styles.row}><TextInput style={[typeScale.settingsRow, { color: p.ink, flex: 1, minHeight: 80, maxHeight: 180, textAlignVertical: 'top' }]} value={editor?.text ?? ''} onChangeText={text => setEditor(prev => prev === null ? null : { ...prev, text })} placeholder={t(isSection ? 'Memory entry' : 'Text')} placeholderTextColor={p.ink3} multiline autoFocus /></View>
            {error !== null ? <Text style={[typeScale.small, { color: p.danger, paddingHorizontal: 16, paddingBottom: 8 }]}>{error}</Text> : null}
            <View style={[styles.divider, { backgroundColor: p.line }]} />
            <View style={styles.row}>
              <Pressable accessibilityRole="button" onPress={() => setEditor(null)} style={{ flex: 1, minHeight: 36, alignItems: 'center', justifyContent: 'center' }}><Text style={[typeScale.settingsRow, { color: p.ink2 }]}>{t('Cancel')}</Text></Pressable>
              <Pressable accessibilityRole="button" disabled={saving} onPress={saveEditor} style={{ flex: 1, minHeight: 36, alignItems: 'center', justifyContent: 'center', opacity: saving ? 0.5 : 1 }}><Text style={[typeScale.settingsRow, { color: p.accent, fontWeight: '600' }]}>{t('Save')}</Text></Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </Screen>
  )
}

// ------------------------------------------------------------ Folder browser

export function Folder({ route, navigation }: any) {
  const { p } = useTheme()
  const { call } = useTeam()
  const { run, error } = useWrite(navigation)
  const [path, setPath] = useState(String(route.params?.current ?? ''))
  const [plan, setPlan] = useState<FolderPlan | null>(null)
  const [listing, setListing] = useState<{ path: string; parent: string | null; entries: { name: string; path: string }[]; truncated?: boolean } | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  // Godbot: only a computer whose picker is `browse` lists folders; a local macOS dsh web
  // (`native`) refuses folder-list, so the phone offers the team and known folders instead.
  const load = (next: string) => {
    setPath(next)
    setListError(null)
    void call('folder-list', { path: next }).then(v => setListing(v as typeof listing), (f: Error) => { setListing(null); setListError(f?.message ?? String(f)) })
  }
  useEffect(() => {
    void call('folders').then((v) => {
      const next = folderPlan(v as FoldersView)
      setPlan(next)
      if (next.browse) load(path)
    }, (f: Error) => { setPlan({ browse: false, choices: [] }); setListError(f?.message ?? String(f)) })
  }, [])
  const choose = (picked: string) => {
    const target = route.params?.onPick === 'room' ? ['update-room', { id: route.params?.roomId, workDir: picked }]
      : route.params?.onPick === 'team' ? ['team-workspace', { path: picked }]
      : ['update-bot', { id: route.params?.botId, workDir: picked }]
    void run(target[0] as string, target[1] as Record<string, unknown>, () => navigation.goBack())
  }
  const choices = plan?.choices ?? []
  return (
    <Screen title="">
      <BackRow title={t('Working folder')} onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        {error ? <Text style={[typeScale.small, { color: p.danger, marginHorizontal: 18, marginTop: 10 }]}>{error}</Text> : null}
        {plan === null ? <Section label={t('Folders')}><Row label={t('Loading…')} disabled /></Section> : null}
        {plan !== null && choices.length > 0 ? (
          <Section label={t('Folders')}>
            {choices.map(choice => (
              <Row key={choice.path} label={choice.team ? t('Team workspace') : choice.title} hint={choice.path}
                onPress={() => (plan.browse ? load(choice.path) : setPath(choice.path))}
                end={!plan.browse && choice.path === path ? <CheckIcon size={16} color={p.accent} /> : undefined} />
            ))}
          </Section>
        ) : null}
        {plan !== null && !plan.browse ? (
          <Text style={[typeScale.small, { color: p.ink3, marginHorizontal: 18, marginTop: 10 }]}>{t('To use another folder, pick it in Godbot on the computer.')}</Text>
        ) : null}
        {plan?.browse ? (
          <Section label={path || '/'}>
            {listing?.parent ? <Row label={t('Up one level')} onPress={() => load(listing.parent ?? '')} /> : null}
            {(listing?.entries ?? []).map(entry => <Row key={entry.path} label={entry.name} onPress={() => load(entry.path)} />)}
            {listing !== null && listing.entries.length === 0 ? <Row label={t('No folders inside.')} disabled /> : null}
            {listing?.truncated ? <Row label={t('Some folders are not shown.')} disabled /> : null}
            {listError !== null ? <Row label={listError} disabled /> : null}
          </Section>
        ) : null}
        <View style={{ paddingHorizontal: 18, marginTop: 14 }}>
          <Pressable accessibilityRole="button" disabled={path === ''} onPress={() => choose(path)} style={({ pressed }) => [styles.cta, { backgroundColor: p.accent, opacity: path === '' ? 0.5 : pressed ? 0.85 : 1 }]}>
            <Text style={[typeScale.settingsRow, { color: p.accentInk, fontWeight: '600' }]}>{t('Use this folder')}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </Screen>
  )
}

// ------------------------------------------------------------ Usage

export function Usage({ route, navigation }: any) {
  const { p } = useTheme()
  const { call } = useTeam()
  const botId = String(route.params?.botId ?? '')
  type Totals = { input: number; cacheRead?: number; cacheWrite?: number; output: number }
  const [summary, setSummary] = useState<{ day?: Totals; week?: Totals; month?: Totals; models?: ({ key?: string; name: string } & Totals)[] } | null>(null)
  // The Bot's chat Session projections (channel.js RUN_STATS).
  const [stats, setStats] = useState<{ sessionStats?: { turns?: number; steps?: number }; contextPressure?: { pressureTokens?: number; contextWindow?: number } } | null>(null)
  useEffect(() => {
    void call('usage-summary', { botId }).then(v => setSummary(v as typeof summary)).catch(() => {})
    void call('run-stats', { botId }).then(v => setStats(v as typeof stats)).catch(() => {})
  }, [botId])
  const sum = (t2: Totals) => t2.input + (t2.cacheRead ?? 0) + (t2.cacheWrite ?? 0) + t2.output
  const total = (t2?: Totals) => t2 === undefined ? '—' : sum(t2).toLocaleString()
  const pressure = stats?.contextPressure
  const context = pressure?.pressureTokens !== undefined && pressure.contextWindow ? `${Math.round(pressure.pressureTokens / pressure.contextWindow * 100)}%` : '—'
  return (
    <Screen title={String(route.params?.name ?? '')}>
      <BackRow title={t('Usage')} onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        <Section label={t('Usage')}>
          <Row label={t('Day')} value={total(summary?.day)} />
          <Row label={t('Week')} value={total(summary?.week)} />
          <Row label={t('Month')} value={total(summary?.month)} />
        </Section>
        <Section label={t('Model')}>
          {(summary?.models ?? []).map(m => <Row key={m.key ?? m.name} label={m.name} value={sum(m).toLocaleString()} />)}
        </Section>
        <Section label={t('Runs')}>
          <Row label={t('Turns')} value={String(stats?.sessionStats?.turns ?? '—')} />
          <Row label={t('Steps')} value={String(stats?.sessionStats?.steps ?? '—')} />
          <Row label={t('Context used')} value={context} />
        </Section>
      </ScrollView>
    </Screen>
  )
}

// ------------------------------------------------------------ Computers

const fingerprint = async (key: string): Promise<string> => {
  const hex = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, key)
  return hex.slice(0, 16).toUpperCase().match(/.{4}/g)?.join(' ') ?? hex.slice(0, 16).toUpperCase()
}

const accountDeviceKind = { workbench: 'Workbench', machine: 'Terminal & desktop', controller: 'Controller' } as const

export function AccountDevices({ deviceId, devices, busy, error, onOpen, onRefresh, onRevoke, activeHostDeviceId }: AccountDeviceDirectory & {
  onRevoke?: (id: string, name: string) => void
  activeHostDeviceId?: string
}) {
  const { p } = useTheme()
  return (
    <Section label={t('Account devices')}>
      {devices === null && !error && <Row label={t('Loading devices…')} end={<ActivityIndicator color={p.accent} />} />}
      {devices !== null && !error && !devices.some(device => device.kind !== 'controller') &&
        <Row label={t('No workbenches or remote devices yet')} hint={t('Sign in to the same relay account on your workbench.')} />}
      {devices?.map(device => {
        const own = device.id === deviceId
        const current = activeHostDeviceId !== undefined && device.kind === 'workbench' && device.hostDeviceId === activeHostDeviceId
        const status = t(own ? 'This device' : device.online ? 'Online' : 'Offline')
        return <Row key={device.id} label={device.name} hint={t(accountDeviceKind[device.kind]) + ' · ' + status}
          value={current ? t('Current workbench') : undefined}
          end={<View style={{ flexDirection: 'row', gap: 12 }}>
            {!own && !current && device.kind !== 'controller' && <Pressable accessibilityRole="button" accessibilityLabel={t('Open {name}', { name: device.name })}
              disabled={busy} onPress={() => onOpen(device)} style={styles.deviceAction}>
              <Text style={[typeScale.small, { color: p.accent }]}>{t('Open')}</Text>
            </Pressable>}
            {!own && onRevoke && <Pressable accessibilityRole="button" accessibilityLabel={t('Revoke access for {name}', { name: device.name })}
              disabled={busy} onPress={() => onRevoke(device.id, device.name)} style={styles.deviceAction}>
              <Text style={[typeScale.small, { color: p.danger }]}>{t('Revoke')}</Text>
            </Pressable>}
          </View>} />
      })}
      {error && <View style={styles.row}>
        <Text accessibilityRole="alert" style={[typeScale.settingsRow, { flex: 1, color: p.danger }]}>{t(error)}</Text>
      </View>}
      {onRefresh && <Row label={t('Refresh devices')} onPress={onRefresh} disabled={busy} />}
    </Section>
  )
}

export function Computers({ navigation }: any) {
  const { p } = useTheme()
  const { online, computer, team } = useTeam()
  const [list, setList] = useState<StoredComputer[]>([])
  const [prints, setPrints] = useState<Record<string, string>>({})
  useEffect(() => {
    void listComputers().then(({ computers }) => {
      setList(computers)
      computers.forEach(item => void fingerprint(item.hostKey).then(text => setPrints(prev => ({ ...prev, [item.hostDeviceId]: text }))).catch(() => {}))
    })
  }, [])
  const actions = useContext(ComputersCtx)
  const directory = actions.accountDirectory
  const forget = (id: string, name: string) => confirmDanger(t('Forget {name}?', { name }), t('Forget'), () => { void removeComputer(id).then(next => { setList(next); if (computer?.hostDeviceId === id) actions.reload() }) })
  return (
    <Screen title="">
      <BackRow title={t('Connections')} onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        {!DEMO && <Section>
          <Row label={t('Relay account')} value={actions.accountName} onPress={actions.account} />
          <Row label={t('Remote Access')} onPress={() => actions.machines(team?.prefs)} />
        </Section>}
        {!DEMO && directory && <AccountDevices {...directory}
          activeHostDeviceId={computer?.relayAccount?.sessionId === directory.deviceId ? computer.hostDeviceId : undefined} />}
        <Section label={t('Godbot teams')}>
          {list.map(item => {
            const active = item.hostDeviceId === computer?.hostDeviceId
            return (
              <View key={item.hostDeviceId} style={styles.row}>
                <View style={{ flex: 1 }}>
                  <Text style={[typeScale.settingsRow, { color: p.ink }]}>{item.name || item.server}</Text>
                  <Text style={[typeScale.small, { color: p.ink3, marginTop: 2 }]}>{active ? (online ? t('Connected') : t('Connecting…')) : t('Not connected')} · {prints[item.hostDeviceId] ?? '…'}</Text>
                </View>
                {active ? null : (
                  <Pressable accessibilityRole="button" onPress={() => actions.switchTo(item.hostDeviceId)} hitSlop={8}>
                    <Text style={[typeScale.settingsRow, { color: p.accent }]}>{t('Switch')}</Text>
                  </Pressable>
                )}
                <Pressable accessibilityRole="button" onPress={() => forget(item.hostDeviceId, item.name || item.server)} hitSlop={8} style={{ minWidth: 44, alignItems: 'flex-end' }}>
                  <Text style={[typeScale.settingsRow, { color: p.ink3 }]}>{t('Forget')}</Text>
                </Pressable>
              </View>
            )
          })}
          <Row label={t('Pair a Godbot team')} onPress={actions.add} />
        </Section>
      </ScrollView>
    </Screen>
  )
}

// ------------------------------------------------------------ Secrets

export function Secrets({ navigation }: any) {
  const { p } = useTheme()
  const { team } = useTeam()
  const { run, error } = useWrite(navigation)
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  const secrets = (team as { secrets?: { name: string; description?: string; scope?: string | string[] }[] } | null)?.secrets ?? []
  const save = () => { if (!name.trim() || !value) return; const next = value; setValue(''); void run('secret-set', { name: name.trim(), value: next }, () => setName('')) }
  return (
    <Screen title="">
      <BackRow title={t('Secrets')} onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        {error ? <Text style={[typeScale.small, { color: p.danger, marginHorizontal: 18, marginTop: 10 }]}>{error}</Text> : null}
        <Section label={t('Secrets')}>
          {secrets.map(secret => (
            <View key={secret.name} style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={[typeScale.settingsRow, { color: p.ink }]}>{secret.name}</Text>
                {secret.scope !== undefined ? <Text style={[typeScale.small, { color: p.ink3, marginTop: 2 }]}>{secret.scope === 'all' ? t('All Bots') : (Array.isArray(secret.scope) ? secret.scope : [secret.scope]).map(id => botOf(team, id)?.name ?? id).join(', ')}</Text> : null}
              </View>
              <Pressable accessibilityRole="button" onPress={() => confirmDanger(t('Delete {name}?', { name: secret.name }), t('Delete'), () => void run('secret-delete', { name: secret.name }))} hitSlop={8} style={{ minWidth: 44, alignItems: 'flex-end' }}>
                <Text style={[typeScale.settingsRow, { color: p.ink3 }]}>{t('Delete')}</Text>
              </Pressable>
            </View>
          ))}
          {secrets.length === 0 ? <Row label={t('Nothing saved yet')} disabled /> : null}
        </Section>
        <Section label={t('Add')}>
          <View style={styles.row}><TextInput style={[typeScale.settingsRow, { color: p.ink, flex: 1 }]} value={name} onChangeText={setName} placeholder={t('Name')} placeholderTextColor={p.ink3} autoCapitalize="characters" /></View>
          <View style={styles.row}><TextInput style={[typeScale.settingsRow, { color: p.ink, flex: 1 }]} value={value} onChangeText={setValue} placeholder={t('Paste or type the key')} placeholderTextColor={p.ink3} autoCapitalize="none" autoCorrect={false} secureTextEntry /></View>
        </Section>
        <View style={{ paddingHorizontal: 18, marginTop: 14 }}>
          <Pressable accessibilityRole="button" disabled={!name.trim() || !value} onPress={save} style={({ pressed }) => [styles.cta, { backgroundColor: p.accent, opacity: !name.trim() || !value ? 0.5 : pressed ? 0.85 : 1 }]}>
            <Text style={[typeScale.settingsRow, { color: p.accentInk, fontWeight: '600' }]}>{t('Save')}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </Screen>
  )
}

const styles = StyleSheet.create({
  deviceAction: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  detailTop: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingBottom: 4 },
  detailIdentity: { alignItems: 'center', paddingTop: 4, paddingBottom: 4 },
  identityName: { width: '100%', textAlign: 'center', marginTop: 4, fontSize: 19, fontWeight: '600', paddingVertical: 6 },
  identityRole: { width: '100%', textAlign: 'center', paddingVertical: 4 },
  aboutInput: { minHeight: 88, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.card, paddingHorizontal: 12, paddingVertical: 10, textAlignVertical: 'top' },
  inlineAction: { minHeight: 44, borderRadius: 10, paddingHorizontal: 12, flexDirection: 'row', gap: 8, alignItems: 'center' },
  detailRows: { borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  tabs: { flexDirection: 'row', alignSelf: 'center', borderRadius: 10, padding: 2, marginTop: 14 },
  tab: { minWidth: 72, minHeight: 44, borderRadius: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  segments: { flexDirection: 'row', borderRadius: 10, padding: 2 },
  segment: { flex: 1, minHeight: 36, paddingVertical: 6, borderRadius: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  dropdown: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14 },
  backRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 8 },
  backBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  card: { marginHorizontal: 14, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', ...shadow(1) },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 16 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, minHeight: 50, gap: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 12, paddingVertical: 10, gap: 8 },
  cell: { width: 52, height: 52, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  segRow: { flexDirection: 'row', borderRadius: 9, padding: 2 },
  seg: { flex: 1, minHeight: 34, paddingVertical: 5, borderRadius: 7, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  switch: { width: 46, height: 28, borderRadius: 14, padding: 3, justifyContent: 'center' },
  knob: { width: 22, height: 22, borderRadius: 11 },
  check: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  adminTag: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6, overflow: 'hidden' },
  pillBtn: { borderRadius: 20, paddingHorizontal: 18, minHeight: 40, paddingVertical: 8, alignItems: 'center', justifyContent: 'center' },
  cta: { minHeight: 48, borderRadius: radius.pill, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  modalWrap: { flex: 1, justifyContent: 'center', paddingHorizontal: 20 },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { maxHeight: '72%', borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', ...shadow(2) },
  menuRow: { paddingHorizontal: 18, paddingVertical: 14 },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  tick: { position: 'absolute', top: 3, right: 3, width: 16, height: 16, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
})

interface BrowserFrame { mime: string; data: string; url?: string; title?: string }

export function BotBrowser({ bot, navigation }: { bot: Bot; navigation: { goBack: () => void } }) {
  const { p, dark } = useTheme()
  const { team, call } = useTeam()
  const focused = useIsFocused()
  const [frame, setFrame] = useState<BrowserFrame | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Godbot runs Bot browsers in its own environments on the computer; the phone link cannot
  // show them, and the computer answers bot/browser-off or bot/not-found. Then the page says
  // where to look and stops asking every two seconds.
  const [elsewhere, setElsewhere] = useState(false)
  const hold = (team as { browserHolds?: Record<string, { by?: string; reason?: string; note?: string; callId?: string }> } | null)?.browserHolds?.[bot.id]
  const refresh = useCallback(() => {
    void call('browser-frame', { botId: bot.id }).then(v => { setFrame(v as BrowserFrame); setError(null); setElsewhere(false) },
      (f: { code?: string; message?: string }) => {
        if (f?.code === 'bot/browser-off' || f?.code === 'bot/not-found') {
          setElsewhere(true)
          setError(t("This Bot's browser runs in Godbot on the computer. Open it there to watch or take over."))
        } else setError(f?.message ?? String(f))
      })
  }, [call, bot.id])
  useEffect(() => {
    if (!focused || elsewhere) return
    refresh()
    const timer = setInterval(refresh, 2000)
    return () => clearInterval(timer)
  }, [focused, refresh, elsewhere])
  const act = (endpoint: string, payload: Record<string, unknown>) => void call(endpoint, payload).catch(() => {}).then(refresh)
  return (
    <Screen title={t('Browser')}>
      <BackRow title={t('Browser')} onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={{ padding: 14 }}>
        {frame?.data ? (
          <Image source={{ uri: `data:${frame.mime};base64,${frame.data}` }} style={{ width: '100%', aspectRatio: 0.62, borderRadius: radius.card, backgroundColor: p.hover }} resizeMode="contain" />
        ) : null}
        {frame?.title ? <Text style={[typeScale.settingsRow, { color: p.ink, marginTop: 10 }]}>{frame.title}</Text> : null}
        {frame?.url ? <Text style={[typeScale.small, { color: p.ink3, marginTop: 2 }]} numberOfLines={1}>{frame.url}</Text> : null}
        {error ? <Text style={[typeScale.small, { color: p.danger, marginTop: 12 }]}>{error}</Text> : null}
        {hold?.note ? <Text style={[typeScale.small, { color: p.ink2, marginTop: 12 }]}>{hold.note}</Text> : null}
        {/* A host with Bot browsers off has nothing to take over or stop. */}
        {(team as { browser?: unknown } | null)?.browser === false || elsewhere ? null : <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 16 }}>
          {hold?.callId !== undefined ? (
            <>
              <Pressable accessibilityRole="button" onPress={() => act('browser-give-back', { botId: bot.id, outcome: 'done', callId: hold.callId })} style={[styles.pillBtn, { backgroundColor: p.accent }]}><Text style={{ color: p.accentInk, fontWeight: '600' }}>{t('Done')}</Text></Pressable>
              <Pressable accessibilityRole="button" onPress={() => act('browser-give-back', { botId: bot.id, outcome: 'skip', callId: hold.callId })} style={[styles.pillBtn, { backgroundColor: p.hover }]}><Text style={{ color: p.ink }}>{t('Skip')}</Text></Pressable>
            </>
          ) : hold?.by === 'user' ? (
            <Pressable accessibilityRole="button" onPress={() => act('browser-give-back', { botId: bot.id })} style={[styles.pillBtn, { backgroundColor: p.accent }]}><Text style={{ color: p.accentInk, fontWeight: '600' }}>{t('Give back')}</Text></Pressable>
          ) : (
            <Pressable accessibilityRole="button" onPress={() => act('browser-takeover', { botId: bot.id })} style={[styles.pillBtn, { backgroundColor: p.hover }]}><Text style={{ color: p.ink }}>{t('Take over')}</Text></Pressable>
          )}
          <Pressable accessibilityRole="button" onPress={() => act('browser-stop', { botId: bot.id })} style={[styles.pillBtn, { backgroundColor: p.hover }]}><Text style={{ color: p.danger }}>{t('Stop')}</Text></Pressable>
        </View>}
      </ScrollView>
    </Screen>
  )
}
