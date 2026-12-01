import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { TeamState } from '../connection.ts'
import { isGodbotBadge, withLeadLook } from './lead-look.ts'

const team = (bots: TeamState['bots'], mainBotId = 'lead'): TeamState => ({ revision: 1, mainBotId, mainBotIds: [mainBotId], bots })

test('the GodBot character in cyan shows the Godbot badge unless a photo is set', () => {
  assert.equal(isGodbotBadge({ shape: 'godbot', color: 'cyan' }), true)
  assert.equal(isGodbotBadge({ shape: 'godbot', color: 'cyan', image: 'data:image/png;base64,AA' }), false)
  assert.equal(isGodbotBadge({ shape: 'godbot', color: 'blue' }), false)
  assert.equal(isGodbotBadge({ shape: 'star', color: 'cyan' }), false)
})

test('the first Main Bot\'s old whale default resolves to the Godbot look', () => {
  const lead = { id: 'lead', name: 'GodBot', color: 'deepseek', avatar: { shape: 'whale' } }
  const other = { id: 'other', name: 'Writer', color: 'deepseek', avatar: { shape: 'whale' } }
  const next = withLeadLook(team([lead, other]))
  assert.deepEqual(next.bots[0], { ...lead, color: 'cyan', avatar: { shape: 'godbot' } })
  assert.equal(next.bots[1], other)
})

test('photos, custom looks and unchanged teams are kept', () => {
  const photo = team([{ id: 'lead', name: 'GodBot', color: 'deepseek', avatar: { shape: 'whale', imageRef: 'r1' } }])
  assert.equal(withLeadLook(photo), photo)
  const custom = team([{ id: 'lead', name: 'GodBot', color: 'violet', avatar: { shape: 'whale' } }])
  assert.equal(withLeadLook(custom), custom)
  const current = team([{ id: 'lead', name: 'GodBot', color: 'cyan', avatar: { shape: 'godbot' } }])
  assert.equal(withLeadLook(current), current)
})

test('the badge asset is the same SVG Web ships', () => {
  const svg = readFileSync(new URL('../../assets/godbot-icon.svg', import.meta.url))
  // dsh-godbot src/host/assets/godbot-icon-936d999aa57c.svg (web-icon.js webIconFile)
  assert.match(createHash('sha256').update(svg).digest('hex'), /^936d999aa57c/)
  const png = readFileSync(new URL('../../assets/godbot-badge.png', import.meta.url))
  assert.equal(png.readUInt32BE(16), 384)
  assert.equal(png.readUInt32BE(20), 384)
})
