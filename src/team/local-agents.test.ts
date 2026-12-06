import assert from 'node:assert/strict'
import { test } from 'node:test'
import { agentForModel, GODBOT_BUILTIN, modelsForAgent } from './bot-details.ts'
import { agentChoices } from './local-agents.ts'

test('Godbot groups direct providers and keeps CLI and remote model routes separate', () => {
  const models = [
    { ref: 'deepseek-official/deepseek-flash' },
    { ref: 'openrouter/openai/gpt-5.2' },
    { ref: 'local-codex-cli/default' },
    { ref: 'ag-ui-custom/default' },
  ]
  assert.equal(agentForModel(), GODBOT_BUILTIN)
  assert.deepEqual(modelsForAgent(models, GODBOT_BUILTIN), models.slice(0, 2))
  assert.deepEqual(modelsForAgent(models, 'local-codex-cli'), [models[2]])
  assert.deepEqual(modelsForAgent(models, 'ag-ui-custom'), [models[3]])
})

test('agent discovery keeps its status and falls back to the existing catalog for older hosts', () => {
  const detected = { route: 'local-codex-cli', name: 'Codex CLI', signedIn: false }
  const models = [
    { ref: 'openai/gpt-5.2' },
    { ref: 'local-codex-cli/default', providerName: 'Codex' },
    { ref: 'local-claude-code/default', providerName: 'Claude Code' },
  ]
  assert.deepEqual(agentChoices([detected], models), [
    { route: GODBOT_BUILTIN, name: 'Godbot' },
    detected,
    { route: 'local-claude-code', name: 'Claude Code' },
  ])
})
