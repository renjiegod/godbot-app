import { agentForModel, GODBOT_BUILTIN } from './bot-details.ts'
import { agentNameOf } from './local-sign-in.ts'

export interface DiscoveredAgent {
  route: string
  name: string
  version?: string
  accountProfileId?: string
  sandbox?: boolean
  signedIn?: boolean | null
}

export interface LocalAgentsView {
  available?: boolean
  detected?: DiscoveredAgent[]
  custom?: DiscoveredAgent[]
}

// Older hosts may list a CLI in the model catalog before agent discovery is available.
export function agentChoices(agents: DiscoveredAgent[], models: { ref: string; providerName?: string }[]): DiscoveredAgent[] {
  const byRoute = new Map(agents.map(agent => [agent.route, agent]))
  for (const model of models) {
    const route = agentForModel(model.ref)
    if (route === GODBOT_BUILTIN || byRoute.has(route)) continue
    byRoute.set(route, { route, name: agentNameOf(route, model.providerName) })
  }
  return [{ route: GODBOT_BUILTIN, name: 'Godbot' }, ...byRoute.values()]
}
