import { useEffect, useState } from 'react'
import { ActivityIndicator, Alert, BackHandler, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { relayDeviceName, relaySupportsGitHub, type RelayCredentials } from '../team/relay-account.ts'
import { t } from '../ui/i18n.ts'
import { radius, type as typeScale, useTheme } from '../ui/tokens.ts'
import { BackRow, Row, Section } from './manage.tsx'

export interface AccountDeviceRow {
  id: string
  name: string
  online: boolean
  kind: 'workbench' | 'machine' | 'controller'
}

interface AccountProps {
  defaultServer: string
  account: { username: string; deviceId: string; provider?: 'github' } | null
  devices: AccountDeviceRow[] | null
  busy: boolean
  error: string | null
  onClose: () => void
  onLogin: (login: RelayCredentials) => void
  onLoginWithGitHub: (server: string) => void
  githubAuthorization: { url: string | null } | null
  onReopenGitHub: () => void
  onCancelGitHub: () => void
  onRefresh: () => void
  onSignOut: () => void
  onRename: (id: string, name: string) => Promise<string | null>
  onRevoke: (id: string) => void
  onOpen: (device: AccountDeviceRow) => void
}

type LoginProps = Pick<AccountProps, 'defaultServer' | 'busy' | 'onLogin' | 'onLoginWithGitHub' |
  'githubAuthorization' | 'onReopenGitHub' | 'onCancelGitHub'>

function Login({ defaultServer, busy, onLogin, githubAuthorization, onLoginWithGitHub, onReopenGitHub, onCancelGitHub }: LoginProps) {
  const { p } = useTheme()
  const [server, setServer] = useState(defaultServer)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [register, setRegister] = useState(false)
  const [githubServer, setGitHubServer] = useState<string | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(() => {
      void relaySupportsGitHub(server, controller.signal).then(supported => {
        if (!controller.signal.aborted) setGitHubServer(supported ? server : null)
      }).catch(() => {
        if (!controller.signal.aborted) setGitHubServer(null)
      })
    }, 250)
    return () => { clearTimeout(timer); controller.abort() }
  }, [server])

  const submit = () => {
    if (busy || !server.trim() || !username.trim() || !password) return
    const credentials = { server: server.trim(), username: username.trim(), password, register }
    setPassword('')
    onLogin(credentials)
  }
  const ready = !busy && !!(server.trim() && username.trim() && password)
  const input = [typeScale.settingsRow, styles.input, { color: p.ink, backgroundColor: p.hover }]
  return (
    <View style={styles.login}>
      <Text style={[typeScale.settingsRow, { color: p.ink2 }]}>
        {t('Sign in on each device to use its workbench and remote access.')}
      </Text>
      <Text style={[typeScale.caption, { color: p.ink2 }]}>{t('Relay server')}</Text>
      <TextInput style={input} value={server} onChangeText={setServer} accessibilityLabel={t('Relay server')}
        autoCapitalize="none" autoCorrect={false} keyboardType="url" editable={!busy} />
      {githubAuthorization ? <View style={styles.githubStatus}>
        <Text accessibilityRole="text" accessibilityLiveRegion="polite" style={[typeScale.settingsRow, { color: p.ink2 }]}>
          {t(githubAuthorization.url ? 'Finish GitHub sign-in in your browser, then return to Godbot.' : 'Starting GitHub sign-in…')}
        </Text>
        {githubAuthorization.url && <Pressable accessibilityRole="button" onPress={onReopenGitHub}
          style={[styles.action, { borderColor: p.line, borderWidth: 1 }]}>
          <Text style={[typeScale.settingsRow, { color: p.accent }]}>{t('Open GitHub')}</Text>
        </Pressable>}
        <Pressable accessibilityRole="button" onPress={onCancelGitHub} style={styles.action}>
          <Text style={[typeScale.settingsRow, { color: p.accent }]}>{t('Cancel')}</Text>
        </Pressable>
      </View> : githubServer === server && <Pressable accessibilityRole="button" disabled={busy}
        onPress={() => { setPassword(''); onLoginWithGitHub(server) }}
        style={[styles.action, { borderColor: p.line, borderWidth: 1, opacity: busy ? 0.45 : 1 }]}>
        <Text style={[typeScale.settingsRow, { color: p.accent, fontWeight: '600' }]}>{t('Sign in with GitHub')}</Text>
      </Pressable>}
      {!githubAuthorization && <>
        <Text style={[typeScale.caption, { color: p.ink2 }]}>{t('Account name')}</Text>
        <TextInput style={input} value={username} onChangeText={setUsername} accessibilityLabel={t('Account name')}
          autoCapitalize="none" autoCorrect={false} autoComplete="username" maxLength={64} editable={!busy} />
        <Text style={[typeScale.caption, { color: p.ink2 }]}>{t('Password')}</Text>
        <TextInput style={input} value={password} onChangeText={setPassword} accessibilityLabel={t('Password')}
          autoCapitalize="none" autoCorrect={false} secureTextEntry autoComplete={register ? 'password-new' : 'password'}
          returnKeyType="go" onSubmitEditing={submit} maxLength={1024} editable={!busy} />
        <Pressable accessibilityRole="button" disabled={!ready} onPress={submit}
          style={[styles.action, { backgroundColor: p.accent, opacity: ready ? 1 : 0.45 }]}>
          <Text style={[typeScale.settingsRow, { color: p.accentInk, fontWeight: '600' }]}>{t(register ? 'Create account' : 'Sign in')}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => { setPassword(''); setRegister(!register) }}
          style={styles.action}>
          <Text style={[typeScale.settingsRow, { color: p.accent }]}>{t(register ? 'Use an existing account' : 'Create a relay account')}</Text>
        </Pressable>
      </>}
    </View>
  )
}

const kindLabel = { workbench: 'Workbench', machine: 'Terminal & desktop', controller: 'Controller' } as const

function RenameDevice({ device, busy, onRename, onClose }: {
  device: AccountDeviceRow
  busy: boolean
  onRename: AccountProps['onRename']
  onClose: () => void
}) {
  const { p } = useTheme()
  const insets = useSafeAreaInsets()
  const [draft, setDraft] = useState(device.name)
  const [error, setError] = useState<string | null>(null)
  const name = relayDeviceName(draft)
  const ready = !busy && name !== null && name !== device.name
  const save = async () => {
    if (!ready) return
    const failure = await onRename(device.id, name)
    if (failure) setError(failure)
    else onClose()
  }
  const cancel = () => { if (!busy) onClose() }
  const feedback = error ?? (name === null ? 'Enter a device name up to 128 bytes without control characters.' : null)
  return (
    <Modal visible transparent animationType="fade" onRequestClose={cancel}>
      <KeyboardAvoidingView behavior="height" style={[styles.modal, { paddingBottom: insets.bottom + 14 }]}>
        <View accessibilityViewIsModal style={[styles.renamePanel, { backgroundColor: p.card }]}>
          <Text accessibilityRole="header" style={[typeScale.headerTitle, { color: p.ink }]}>{t('Rename device')}</Text>
          <TextInput accessibilityLabel={t('Device name')} value={draft} autoFocus autoCorrect={false}
            editable={!busy} returnKeyType="done" onSubmitEditing={() => void save()}
            onChangeText={next => { setDraft(next); setError(null) }}
            style={[typeScale.settingsRow, styles.input, { color: p.ink, backgroundColor: p.hover }]} />
          {feedback && <Text accessibilityRole="alert" style={[typeScale.small, { color: p.danger }]}>{t(feedback)}</Text>}
          <View style={styles.renameActions}>
            <Pressable accessibilityRole="button" disabled={busy} onPress={cancel} style={styles.deviceAction}>
              <Text style={[typeScale.settingsRow, { color: p.ink2 }]}>{t('Cancel')}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={!ready} onPress={() => void save()}
              style={[styles.action, styles.saveName, { backgroundColor: p.accent, opacity: ready ? 1 : 0.45 }]}>
              <Text style={[typeScale.settingsRow, { color: p.accentInk }]}>{t('Save')}</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

export function RelayAccount(props: AccountProps) {
  const { p } = useTheme()
  const insets = useSafeAreaInsets()
  const { account, devices, busy, error, onClose, onRefresh, onSignOut, onRevoke, onOpen } = props
  const [renaming, setRenaming] = useState<AccountDeviceRow | null>(null)
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true })
    return () => back.remove()
  }, [onClose])
  const revoke = (device: AccountDeviceRow) => {
    Alert.alert(t('Revoke access for {name}?', { name: device.name }), t('This device will need to sign in again to access this account.'), [
      { text: t('Cancel'), style: 'cancel' },
      { text: t('Revoke access'), style: 'destructive', onPress: () => onRevoke(device.id) },
    ])
  }
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{
      flex: 1, backgroundColor: p.main, paddingTop: insets.top,
    }}>
      <BackRow title={t('Relay account')} onBack={onClose} />
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24 }} keyboardShouldPersistTaps="handled">
        {account ? <>
          <Section label={t('Relay account')}>
            <Row label={t('Account name')} value={account.provider === 'github' ? account.username + ' · GitHub' : account.username} />
            <Row label={t('Refresh devices')} onPress={onRefresh} disabled={busy} />
            <Row label={t('Sign out')} onPress={onSignOut} disabled={busy} />
          </Section>
          <Section label={t('Account devices')}>
            {devices !== null && !devices.some(device => device.kind !== 'controller') &&
              <Row label={t('No workbenches or remote devices yet')} hint={t('Sign in to the same relay account on your workbench.')} />}
            {devices?.map(device => {
              const own = device.id === account.deviceId
              const open = device.kind !== 'controller'
              const status = t(own ? 'This device' : device.online ? 'Online' : 'Offline')
              return <Row key={device.id} label={device.name} hint={t(kindLabel[device.kind]) + ' · ' + status}
                end={<View style={styles.deviceActions}>
                  {open && <Pressable accessibilityRole="button" accessibilityLabel={t('Open {name}', { name: device.name })}
                    disabled={busy} onPress={() => onOpen(device)} style={styles.deviceAction}>
                    <Text style={[typeScale.small, { color: p.accent }]}>{t('Open')}</Text>
                  </Pressable>}
                  <Pressable accessibilityRole="button" accessibilityLabel={t('Rename {name}', { name: device.name })}
                    disabled={busy} onPress={() => setRenaming(device)} style={styles.deviceAction}>
                    <Text style={[typeScale.small, { color: p.accent }]}>{t('Rename device')}</Text>
                  </Pressable>
                  {!own && <Pressable accessibilityRole="button" accessibilityLabel={t('Revoke access for {name}', { name: device.name })}
                    disabled={busy} onPress={() => revoke(device)} style={styles.deviceAction}>
                    <Text style={[typeScale.small, { color: p.danger }]}>{t('Revoke')}</Text>
                  </Pressable>}
                </View>} />
            })}
          </Section>
        </> : <Login defaultServer={props.defaultServer} busy={busy} onLogin={props.onLogin}
          githubAuthorization={props.githubAuthorization} onLoginWithGitHub={props.onLoginWithGitHub}
          onReopenGitHub={props.onReopenGitHub} onCancelGitHub={props.onCancelGitHub} />}
        {(busy || (account && devices === null && !error)) && <ActivityIndicator color={p.accent} style={{ marginTop: 18 }} />}
        {error && <Text accessibilityRole="alert" style={[typeScale.settingsRow, styles.error, { color: p.danger }]}>{t(error)}</Text>}
      </ScrollView>
      {account && renaming && <RenameDevice device={renaming} busy={busy} onRename={props.onRename} onClose={() => setRenaming(null)} />}
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  login: { padding: 20, gap: 10 },
  input: { minHeight: 48, borderRadius: radius.input, paddingHorizontal: 12, paddingVertical: 8 },
  action: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: radius.input },
  githubStatus: { gap: 10 },
  deviceActions: { flexDirection: 'row', flexWrap: 'wrap', flexShrink: 1, justifyContent: 'flex-end', columnGap: 12 },
  deviceAction: { minHeight: 44, justifyContent: 'center' },
  modal: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.25)' },
  renamePanel: { marginHorizontal: 14, padding: 18, borderRadius: 16, gap: 10 },
  renameActions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 18 },
  saveName: { minWidth: 80, paddingHorizontal: 14 },
  error: { marginHorizontal: 20, marginTop: 15 },
})
