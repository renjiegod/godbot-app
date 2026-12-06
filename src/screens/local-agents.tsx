import { useEffect, useState } from 'react'
import { ScrollView, View } from 'react-native'
import { useTeam } from '../team/context.tsx'
import { isRemoteAgent } from '../team/bot-details.ts'
import type { DiscoveredAgent, LocalAgentsView } from '../team/local-agents.ts'
import { signInPlace } from '../team/local-sign-in.ts'
import { hostText, t } from '../ui/i18n.ts'
import { useTheme } from '../ui/tokens.ts'
import { LocalSignIn } from './chat/local-sign-in.tsx'
import { Back, Row, Screen, Section } from './settings-pages.tsx'

export function cliStatus(agent: DiscoveredAgent) {
  if (isRemoteAgent(agent.route)) return t('Remote agent')
  return t(agent.signedIn === true ? 'Signed in' : agent.signedIn === false ? 'Not signed in' : 'Sign-in unknown')
}

export function useDiscoveredAgents(enabled = true) {
  const { call, online } = useTeam()
  const [view, setView] = useState<LocalAgentsView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!enabled || !online) return
    let active = true
    setError(null)
    void call('local-agents').then(result => {
      if (active) setView(result as LocalAgentsView)
    }, (failure: unknown) => {
      if (active) setError(hostText((failure as { message?: string })?.message ?? String(failure)))
    })
    return () => { active = false }
  }, [call, online, enabled, attempt])
  return {
    agents: [...(view?.detected ?? []), ...(view?.custom ?? [])],
    loading: online && view === null && error === null,
    available: view?.available,
    error,
    reload: () => setAttempt(value => value + 1),
  }
}

export function LocalAgents({ navigation }: any) {
  const { p } = useTheme()
  const { hello, online, team } = useTeam()
  const { agents, loading, available, error, reload } = useDiscoveredAgents()
  const [signing, setSigning] = useState<string | null>(null)
  const writable = online && !team?.readOnly
  return (
    <Screen>
      <Back title={t('Local agents')} onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        <Section label={t('Agent')}>
          <Row label="Godbot" hint={t('Built-in agent · model providers')} onPress={() => navigation.navigate('GodbotAgent')} />
          {agents.map(agent => {
            const place = signInPlace(agent.route, hello?.capabilities)
            const canSignIn = writable && agent.signedIn !== true && place === 'phone'
            return (
              <View key={agent.route}>
                <Row label={agent.name} value={agent.version}
                  hint={signing === agent.route || place === null ? undefined : cliStatus(agent)} />
                {signing === agent.route ? (
                  <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
                    <LocalSignIn route={agent.route} agent={agent.name} p={p} onSignedIn={reload} />
                    <Row label={t('Close')} onPress={() => setSigning(null)} />
                  </View>
                ) : canSignIn ? <Row label={t('Sign in to {agent}', { agent: agent.name })} onPress={() => setSigning(agent.route)} /> : null}
              </View>
            )
          })}
          {loading ? <Row label={t('Looking for agent CLIs…')} /> : null}
          {available === false ? <Row label={t('This computer does not report local agents.')} /> : null}
          {error !== null ? <Row label={t('Try again')} hint={error} onPress={reload} /> : null}
          {online && !loading && available !== false && error === null && agents.length === 0 ? <Row label={t('No agent CLIs found')} /> : null}
        </Section>
      </ScrollView>
    </Screen>
  )
}
