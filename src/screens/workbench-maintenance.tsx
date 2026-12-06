import { useCallback, useEffect, useRef, useState } from 'react'
import { useIsFocused } from '@react-navigation/native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { confirmDanger } from '../nav/sheet.tsx'
import { useTeam } from '../team/context.tsx'
import { activeWorkText, canInstall, pluginUpdateText, restartReadback, type PendingRestart, UPDATE_MODES, waitingText, type PluginUpdate } from '../team/plugin-update.ts'
import { hostText, t } from '../ui/i18n.ts'
import { radius, type as typeScale, useTheme } from '../ui/tokens.ts'
import { Back, Row, Screen, Section } from './settings-pages.tsx'

export function WorkbenchMaintenance({ navigation }: { navigation: { goBack(): void } }) {
  const insets = useSafeAreaInsets()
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
  const computerName = computer?.name || computer?.hostDeviceId.slice(-8) || t('Computer')
  const restart = (install: boolean) => {
    if (!currentBoot || !boot || !writable) return
    const version = install ? update?.latest ?? undefined : undefined
    const title = install ? t('Install Godbot {version} on {name} and restart?', { version: version ?? '', name: computerName })
      : t('Restart Godbot on {name}?', { name: computerName })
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
  return (
    <Screen>
      <Back title={t('Update & restart')} onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}>
        <Section label={computerName}>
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
      </ScrollView>
    </Screen>
  )
}

const styles = StyleSheet.create({
  segRow: { flexDirection: 'row', borderWidth: 1, borderRadius: radius.pill, overflow: 'hidden' },
  seg: { flex: 1, minHeight: 38, paddingVertical: 6, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
})
