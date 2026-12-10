import assert from 'node:assert/strict'
import test from 'node:test'
import { composerSendMode } from './send-mode.ts'

const ready = { running: true, canSendSteer: true, turn: 6 }

test('the default send steers only into the displayed active turn', () => {
  assert.deepEqual(composerSendMode(ready, 'Use the fixtures', false), { mode: 'steer', expectedTurn: 6 })
  assert.equal(composerSendMode(undefined, 'Legacy host', false), undefined)
  assert.equal(composerSendMode({ ...ready, running: false }, 'Idle host', false), undefined)
  assert.deepEqual(composerSendMode({ running: true, turn: 6 }, 'Cannot steer', false), { mode: 'queue' })
  assert.deepEqual(composerSendMode({ ...ready, turn: undefined }, 'Turn unavailable', false), { mode: 'queue' })
})

test('commands and attachments keep their own turn', () => {
  assert.deepEqual(composerSendMode(ready, '  /compact', false), { mode: 'queue' })
  assert.deepEqual(composerSendMode(ready, '/project:review changed files', false), { mode: 'queue' })
  assert.deepEqual(composerSendMode(ready, 'See the photo', true), { mode: 'queue' })
  assert.deepEqual(composerSendMode(ready, '/Users/shared/work', false), { mode: 'steer', expectedTurn: 6 })
  assert.equal(composerSendMode(ready, '/goal show', false), undefined)
})
