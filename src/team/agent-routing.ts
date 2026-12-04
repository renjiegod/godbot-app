import type { AgentRouteSource, AgentRouting, Bot } from '../connection.ts'

export const ROUTE_SOURCES: Record<AgentRouteSource, string> = {
  chat: 'Chat',
  inbox: 'Bot messages',
  group: 'Group chat',
  goal: 'Goal',
  automation: 'Automation',
  work: 'Work board',
}

export const MAX_ROUTING_PROFILES = 12

export function routingOf(bot: Bot): AgentRouting {
  return bot.agentRouting ?? { mode: 'fixed', revision: 0, profiles: [], rules: [], defaultCandidates: [] }
}

export function moveEntry<T>(list: T[], index: number, offset: -1 | 1): T[] {
  const target = index + offset
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return list
  const next = [...list]
  next[index] = list[target]
  next[target] = list[index]
  return next
}

export function removeRoutingProfile(routing: AgentRouting, profileId: string): AgentRouting {
  const remaining = (ids: string[]) => ids.filter(id => id !== profileId)
  return {
    ...routing,
    profiles: routing.profiles.filter(profile => profile.id !== profileId),
    defaultCandidates: remaining(routing.defaultCandidates),
    rules: routing.rules.map(rule => ({ ...rule, candidates: remaining(rule.candidates) })),
  }
}

export function routingError(routing: AgentRouting): string | undefined {
  const ids = new Set(routing.profiles.map(profile => profile.id))
  if (routing.profiles.length > MAX_ROUTING_PROFILES || ids.size !== routing.profiles.length) return 'Use up to 12 distinct Agent profiles.'
  if (routing.profiles.some(profile => !profile.name.trim() || !profile.model)) return 'Each profile needs a name and an ACP model.'
  if (routing.mode === 'auto' && routing.defaultCandidates.length === 0) return 'Choose at least one default candidate.'
  if (new Set(routing.rules.map(rule => rule.source)).size !== routing.rules.length) return 'Use each message source in one rule.'
  if (routing.rules.some(rule => rule.candidates.length === 0)) return 'Each rule needs at least one candidate.'
  const lists = [routing.defaultCandidates, ...routing.rules.map(rule => rule.candidates)]
  if (lists.some(list => new Set(list).size !== list.length || list.some(id => !ids.has(id)))) return 'Choose distinct candidates from the configured profiles.'
  return undefined
}
