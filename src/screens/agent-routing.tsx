import { useState } from 'react'
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { randomUUID } from 'expo-crypto'
import type { AgentRoute, AgentRouteSource, AgentRoutingProfile, Bot } from '../connection.ts'
import { Sheet, SheetHeader } from '../nav/sheet.tsx'
import { MAX_ROUTING_PROFILES, moveEntry, removeRoutingProfile, ROUTE_SOURCES, routingError, routingOf } from '../team/agent-routing.ts'
import { useTeam } from '../team/context.tsx'
import { CheckIcon, ChevronRightIcon } from '../ui/icons.tsx'
import { hostText, t } from '../ui/i18n.ts'
import { radius, type as typeScale, useTheme } from '../ui/tokens.ts'
import { EffortBar, useModelTraits } from './model-menu.tsx'

const migrationNotes = {
  'unqualified-candidates': 'Some previous candidates require a supported ACP profile.',
  'backup-bots': 'Previous backup Bots now require explicit delegation.',
  'trigger-policy': 'Previous triggers and response deadlines have been retired.',
  'quota-backup': 'Review your previous quota backup in the candidate order.',
}

const routeStatuses: Record<AgentRoute['status'], string> = {
  ready: 'Ready',
  running: 'Running',
  completed: 'Completed',
  'needs-recovery': 'Needs recovery',
  blocked: 'Blocked',
}

type Picker = { kind: 'model'; profileId?: string } | { kind: 'candidate'; source?: AgentRouteSource } | { kind: 'source' }

function Button({ label, onPress, disabled = false, hint }: {
  label: string; onPress: () => void; disabled?: boolean; hint?: string
}) {
  const { p } = useTheme()
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint} accessibilityState={{ disabled }}
    onPress={onPress} disabled={disabled} style={[styles.button, { backgroundColor: p.hover, opacity: disabled ? 0.45 : 1 }]}>
    <Text style={[typeScale.small, { color: p.ink }]}>{label}</Text>
  </Pressable>
}

function Choice({ label, detail, selected, disabled = false, onPress }: {
  label: string; detail?: string; selected?: boolean; disabled?: boolean; onPress: () => void
}) {
  const { p } = useTheme()
  return <Pressable accessibilityRole={selected === undefined ? 'button' : 'radio'}
    accessibilityLabel={label} accessibilityHint={detail} accessibilityState={{ checked: selected, disabled }} disabled={disabled}
    onPress={onPress} style={({ pressed }) => [styles.choice, { borderBottomColor: p.line, opacity: disabled ? 0.65 : 1 }, pressed && { backgroundColor: p.hover }]}>
    <View style={{ flex: 1 }}>
      <Text style={[typeScale.settingsRow, { color: p.ink }]}>{label}</Text>
      {detail ? <Text style={[typeScale.small, { color: p.ink3 }]}>{detail}</Text> : null}
    </View>
    {selected ? <CheckIcon size={16} color={p.accent} /> : null}
  </Pressable>
}

function TextLine({ children, error = false }: { children: React.ReactNode; error?: boolean }) {
  const { p } = useTheme()
  return <Text accessibilityRole={error ? 'alert' : undefined} style={[typeScale.small, { color: error ? p.danger : p.ink2 }]}>{children}</Text>
}

function Title({ children }: { children: React.ReactNode }) {
  const { p } = useTheme()
  return <Text style={[typeScale.rowName, { color: p.ink }]}>{children}</Text>
}

function OrderControls({ name, index, count, onMove, onRemove, disabled }: {
  name: string; index: number; count: number; onMove: (offset: -1 | 1) => void; onRemove: () => void; disabled: boolean
}) {
  return <View style={styles.actions}>
    <Button label={t('Move up')} hint={name} disabled={disabled || index === 0} onPress={() => onMove(-1)} />
    <Button label={t('Move down')} hint={name} disabled={disabled || index === count - 1} onPress={() => onMove(1)} />
    <Button label={t('Remove')} hint={name} disabled={disabled} onPress={onRemove} />
  </View>
}

function CandidateList({ ids, profiles, onChange, onAdd, disabled }: {
  ids: string[]; profiles: AgentRoutingProfile[]; onChange: (ids: string[]) => void; onAdd: () => void; disabled: boolean
}) {
  return <View style={styles.group}>
    {ids.map((id, index) => {
      const name = profiles.find(profile => profile.id === id)?.name || id
      return <View key={id} style={styles.option}>
        <TextLine>{name}</TextLine>
        <OrderControls name={name} index={index} count={ids.length} disabled={disabled}
          onMove={offset => onChange(moveEntry(ids, index, offset))} onRemove={() => onChange(ids.filter(value => value !== id))} />
      </View>
    })}
    <Button label={t('Add candidate')} onPress={onAdd} disabled={disabled || ids.length >= profiles.length} />
  </View>
}

function ProfileEffort({ profile, disabled, onPick }: {
  profile: AgentRoutingProfile; disabled: boolean; onPick: (effort: string | undefined) => void
}) {
  const { team } = useTeam()
  const { reasoning } = useModelTraits(profile.model, team?.models ?? [])
  return <EffortBar reasoning={reasoning} current={profile.effort} onPick={onPick} disabled={disabled} />
}

export function AgentRoutingEditor({ bot, writable, onClose }: { bot: Bot; writable: boolean; onClose: () => void }) {
  const { p } = useTheme()
  const { team, call } = useTeam()
  const [draft, setDraft] = useState(() => routingOf(bot))
  const [picker, setPicker] = useState<Picker | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const locked = busy || !writable
  const catalog = team?.models ?? []
  const models = catalog.filter(model => model.agentRoutingEligible === true)
  const sources = (Object.keys(ROUTE_SOURCES) as AgentRouteSource[])
    .filter(source => !draft.rules.some(rule => rule.source === source))
  const outdated = draft.revision !== routingOf(bot).revision
  const invalid = routingError(draft)
  const candidateIds = picker?.kind === 'candidate' && picker.source !== undefined
    ? draft.rules.find(rule => rule.source === picker.source)?.candidates ?? []
    : draft.defaultCandidates
  const changeCandidates = (source: AgentRouteSource | undefined, ids: string[]) => setDraft(next => source === undefined
    ? { ...next, defaultCandidates: ids }
    : { ...next, rules: next.rules.map(rule => rule.source === source ? { ...rule, candidates: ids } : rule) })
  const changeProfile = (id: string, patch: Partial<AgentRoutingProfile>) =>
    setDraft(next => ({ ...next, profiles: next.profiles.map(profile => profile.id === id ? { ...profile, ...patch } : profile) }))
  const chooseModel = (model: typeof models[number]) => {
    if (picker?.kind !== 'model') return
    if (picker.profileId !== undefined) {
      changeProfile(picker.profileId, { model: model.ref, effort: undefined })
    } else {
      const profile = { id: randomUUID(), name: (model.providerName ? `${model.providerName} · ${model.name}` : model.name).slice(0, 80), model: model.ref }
      setDraft(next => ({
        ...next,
        profiles: [...next.profiles, profile],
        defaultCandidates: next.defaultCandidates.length === 0 ? [profile.id] : next.defaultCandidates,
      }))
    }
    setPicker(null)
  }
  const save = async () => {
    if (invalid || locked || outdated) return
    setBusy(true)
    setError('')
    try {
      await call('update-bot', {
        id: bot.id,
        agentRouting: { ...draft, profiles: draft.profiles.map(profile => ({ ...profile, name: profile.name.trim() })) },
      })
      onClose()
    } catch (failure) {
      if ((failure as { code?: string })?.code !== 'unlock/canceled') setError(hostText((failure as Error).message))
    } finally {
      setBusy(false)
    }
  }
  const previous = bot.agentRoutingDraft
  const title = picker?.kind === 'model' ? 'Choose an ACP model'
    : picker?.kind === 'candidate' ? 'Choose a candidate'
      : picker?.kind === 'source' ? 'Choose a message source' : 'Agent routing'
  const close = () => { if (!busy) picker === null ? onClose() : setPicker(null) }
  return <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
    <Sheet>
      <SheetHeader title={t(title)} left={{ label: t(picker ? 'Back' : 'Cancel'), onPress: close, disabled: busy }}
        right={picker === null ? { label: t('Save'), onPress: () => void save(), disabled: locked || outdated || invalid !== undefined, strong: true } : undefined} />
      <RoutingScroll>
        {picker?.kind === 'model' ? <>
          {models.length === 0 ? <TextLine>{t('No ACP models are available on this workbench.')}</TextLine> : null}
          {models.map(model => <Choice key={model.ref} label={model.name} detail={model.providerName ?? model.ref} disabled={locked} onPress={() => chooseModel(model)} />)}
        </> : picker?.kind === 'candidate' ? <>
          {draft.profiles.filter(profile => !candidateIds.includes(profile.id)).map(profile =>
            <Choice key={profile.id} label={profile.name || profile.model} detail={profile.model} disabled={locked} onPress={() => {
              changeCandidates(picker.source, [...candidateIds, profile.id])
              setPicker(null)
            }} />)}
        </> : picker?.kind === 'source' ? <>
          {sources.map(source => <Choice key={source} label={t(ROUTE_SOURCES[source])} disabled={locked} onPress={() => {
            setDraft(next => ({ ...next, rules: [...next.rules, { source, candidates: [] }] }))
            setPicker(null)
          }} />)}
        </> : <>
          <View accessibilityRole="radiogroup">
            {(['fixed', 'auto'] as const).map(mode => <Choice key={mode} label={t(mode === 'fixed' ? 'Fixed Agent' : 'Automatic routing')}
              detail={t(mode === 'fixed' ? 'Run on the Agent selected for this Bot.' : 'Choose an ACP Agent using the rules and candidate order below.')}
              selected={draft.mode === mode} disabled={locked} onPress={() => setDraft(next => ({ ...next, mode }))} />)}
          </View>
          {bot.agentRoutingMigration?.map(issue => migrationNotes[issue] ? <TextLine key={issue}>{t(migrationNotes[issue])}</TextLine> : null)}
          {previous !== undefined && <Button label={t('Load previous candidate order')} disabled={locked}
            onPress={() => setDraft({ ...previous, revision: routingOf(bot).revision })} />}
          {draft.mode === 'auto' || draft.profiles.length > 0 || draft.rules.length > 0 ? <>
            <Title>{t('Agent profiles')}</Title>
            {draft.profiles.map(profile => <View key={profile.id} style={[styles.panel, { borderColor: p.line }]}>
              <TextInput accessibilityLabel={t('Profile name')} placeholder={t('Profile name')} placeholderTextColor={p.ink3}
                style={[typeScale.settingsRow, styles.input, { color: p.ink }]} value={profile.name} editable={!locked} maxLength={80}
                onChangeText={name => changeProfile(profile.id, { name })} />
              <Choice label={catalog.find(model => model.ref === profile.model)?.name ?? profile.model}
                detail={profile.model} disabled={locked} onPress={() => setPicker({ kind: 'model', profileId: profile.id })} />
              <ProfileEffort profile={profile} disabled={locked} onPick={effort => changeProfile(profile.id, { effort })} />
              <Button label={t('Remove profile')} disabled={locked} onPress={() => setDraft(next => removeRoutingProfile(next, profile.id))} />
            </View>)}
            <Button label={t('Add profile')} disabled={locked || draft.profiles.length >= MAX_ROUTING_PROFILES} onPress={() => setPicker({ kind: 'model' })} />
            <Title>{t('Default candidate order')}</Title>
            <CandidateList ids={draft.defaultCandidates} profiles={draft.profiles} disabled={locked}
              onChange={ids => changeCandidates(undefined, ids)} onAdd={() => setPicker({ kind: 'candidate' })} />
            <Title>{t('Routing rules')}</Title>
            {draft.rules.map((rule, index) => <View key={rule.source} style={[styles.panel, { borderColor: p.line }]}>
              <Title>{t(ROUTE_SOURCES[rule.source] ?? rule.source)}</Title>
              <OrderControls name={t(ROUTE_SOURCES[rule.source] ?? rule.source)} index={index} count={draft.rules.length} disabled={locked}
                onMove={offset => setDraft(next => ({ ...next, rules: moveEntry(next.rules, index, offset) }))}
                onRemove={() => setDraft(next => ({ ...next, rules: next.rules.filter(entry => entry.source !== rule.source) }))} />
              <CandidateList ids={rule.candidates} profiles={draft.profiles} disabled={locked} onChange={ids => changeCandidates(rule.source, ids)}
                onAdd={() => setPicker({ kind: 'candidate', source: rule.source })} />
            </View>)}
            <Button label={t('Add rule')} disabled={locked || sources.length === 0} onPress={() => setPicker({ kind: 'source' })} />
          </> : null}
          {outdated ? <>
            <TextLine error>{t('Routing changed on the workbench. Reload it to continue.')}</TextLine>
            <Button label={t('Reload routing')} disabled={locked} onPress={() => { setDraft(routingOf(bot)); setError('') }} />
          </> : null}
          {invalid ? <TextLine>{t(invalid)}</TextLine> : null}
          {error ? <TextLine error>{error}</TextLine> : null}
        </>}
      </RoutingScroll>
    </Sheet>
  </Modal>
}

function RoutingScroll({ children }: { children: React.ReactNode }) {
  const { bottom } = useSafeAreaInsets()
  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: bottom + 16 }]}>
    {children}
  </ScrollView>
}

export function AgentRouteBar({ bot, sessionId, route, writable }: { bot: Bot; sessionId: string; route?: AgentRoute | null; writable: boolean }) {
  const { p } = useTheme()
  const { call } = useTeam()
  const [open, setOpen] = useState(false)
  const [selection, setSelection] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const profiles = bot.agentRouting?.profiles ?? []
  const automatic = bot.agentRouting?.mode === 'auto'
  if (!automatic && !route) return null
  const close = () => {
    if (busy) return
    if (selection === null) setOpen(false)
    else setSelection(null)
    setError('')
  }
  const change = async () => {
    if (busy || !writable || selection === null) return
    setBusy(true)
    setError('')
    try {
      await call('set-agent-route', { id: bot.id, sessionId, profileId: selection })
      setOpen(false)
      setSelection(null)
    } catch (failure) {
      if ((failure as { code?: string })?.code !== 'unlock/canceled') setError(hostText((failure as Error).message))
    } finally {
      setBusy(false)
    }
  }
  const status = route?.status ? t(routeStatuses[route.status] ?? route.status) : undefined
  const label = route?.name || route?.model || t('Automatic routing')
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={t('Agent route')} accessibilityHint={status}
      testID="agent-route-status" onPress={() => { setError(''); setOpen(true) }} style={[styles.bar, { borderColor: p.line, backgroundColor: p.card }]}>
      <Text style={[typeScale.caption, { color: p.ink, flex: 1 }]} numberOfLines={1}>{label}</Text>
      {status ? <Text style={[typeScale.caption, { color: route?.status === 'needs-recovery' || route?.status === 'blocked' ? p.danger : p.ink2 }]}>{status}</Text> : null}
      <ChevronRightIcon size={14} color={p.ink3} />
    </Pressable>
    <Modal visible={open} animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
      <Sheet>
        <SheetHeader title={t('Agent route')} left={{ label: t(selection === null ? 'Done' : 'Back'), onPress: close, disabled: busy }}
          right={selection === null ? undefined : { label: t('Change'), onPress: () => void change(), disabled: busy || !writable, strong: true }} />
        <RoutingScroll>
          {selection !== null ? <>
            <Title>{t('Change this session’s Agent?')}</Title>
            <TextLine>{selection === '' ? t('Choose by routing rules') : profiles.find(profile => profile.id === selection)?.name ?? selection}</TextLine>
            <TextLine>{t('The next turn opens a new Agent session. Check any incomplete work before continuing.')}</TextLine>
          </> : <>
            <Title>{label}</Title>
            {status ? <TextLine>{status}</TextLine> : null}
            {route?.reason ? <TextLine>{hostText(route.reason)}</TextLine> : null}
            {route?.attempted?.length ? <>
              <Title>{t('Candidates tried')}</Title>
              {route.attempted.map((attempt, index) => <TextLine key={`${attempt.profileId}:${index}`}>
                {[attempt.name || attempt.profileId, t(attempt.status), attempt.reason ? hostText(attempt.reason) : ''].filter(Boolean).join(' · ')}
              </TextLine>)}
            </> : null}
            {automatic && writable ? <>
              <Title>{t('Use for the next turn')}</Title>
              <Choice label={t('Choose by routing rules')} onPress={() => setSelection('')} />
              {profiles.map(profile => <Choice key={profile.id} label={profile.name} detail={profile.model}
                selected={route?.pinnedProfileId === profile.id} onPress={() => setSelection(profile.id)} />)}
            </> : null}
          </>}
          {error ? <TextLine error>{error}</TextLine> : null}
        </RoutingScroll>
      </Sheet>
    </Modal>
  </>
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  bar: { flexDirection: 'row', gap: 8, alignItems: 'center', marginHorizontal: 12, marginVertical: 4, paddingHorizontal: 12, minHeight: 44, borderRadius: radius.row, borderWidth: StyleSheet.hairlineWidth },
  button: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', borderRadius: radius.row, paddingHorizontal: 10 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingVertical: 8, paddingHorizontal: 4, borderBottomWidth: StyleSheet.hairlineWidth },
  content: { padding: 16, gap: 12 },
  group: { gap: 8 },
  input: { minHeight: 44, paddingHorizontal: 4 },
  option: { gap: 4 },
  panel: { gap: 8, padding: 12, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.card },
})
