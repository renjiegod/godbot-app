import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentRouting } from '../connection.ts'
import { moveEntry, removeRoutingProfile, routingError, routingOf } from './agent-routing.ts'

const configured: AgentRouting = {
  mode: 'auto',
  revision: 2,
  profiles: [
    { id: 'a', name: 'OpenCode', model: 'local-opencode/default' },
    { id: 'b', name: 'Gemini', model: 'local-gemini-cli/default' },
  ],
  rules: [{ source: 'inbox', candidates: ['b'] }],
  defaultCandidates: ['a', 'b'],
}

test('a Bot without routing uses a fixed policy and starts at revision zero', () => {
  const defaultRouting = routingOf({ id: 'bot', name: 'Helper' })
  assert.equal(defaultRouting.mode, 'fixed')
  assert.equal(defaultRouting.revision, 0)
  assert.equal(routingError(defaultRouting), undefined)
})

test('candidate reordering preserves identities and never mutates the saved sequence', () => {
  assert.deepEqual(moveEntry(configured.defaultCandidates, 1, -1), ['b', 'a'])
  assert.deepEqual(configured.defaultCandidates, ['a', 'b'])
  assert.equal(moveEntry(configured.defaultCandidates, 0, -1), configured.defaultCandidates)
  assert.equal(routingError(configured), undefined)
})

test('removing a profile clears the same ID in each ordered list and flags an empty rule', () => {
  const draft = removeRoutingProfile(configured, 'b')
  assert.equal(draft.revision, 2)
  assert.deepEqual(draft.defaultCandidates, ['a'])
  assert.deepEqual(draft.rules[0].candidates, [])
  assert.equal(routingError(draft), 'Each rule needs at least one candidate.')
  assert.equal(routingError({ ...draft, rules: [] }), undefined)
})
