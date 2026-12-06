import assert from 'node:assert/strict'
import test from 'node:test'
import { editMentionDraft, mentionAddress, mentionBots, mentionGroups, mentionWireText, missingBotDirectory, readBotDirectory, type MentionDraft } from './mention-directory.ts'

const target = 'godbot://bot/host-222222/bot%2Fremote'
const peerBot = { id: 'bot/remote', name: 'Scout', sectionId: 's', sectionName: 'Operations', target }
const directory = readBotDirectory({ machineName: 'Laptop', machines: [
  { id: 'host-222222', name: 'Office', bots: [peerBot] },
  { id: 'host-333333', name: 'Office', bots: [{ ...peerBot, target: target.replace('222222', '333333') }] },
  { id: 'unavailable', name: 'Studio', error: 'Offline' },
] })
const roster = mentionBots([{ id: 'lead', name: 'Scout', sectionId: 'local' }], [{ id: 'local', name: 'Design' }], 'Paired', 'Ungrouped', directory)

test('equal bot and machine names stay addressable by machine and section', () => {
  assert.equal(new Set(roster.map(bot => bot.label ?? bot.name)).size, 3)
  const groups = mentionGroups(roster)
  assert.equal(groups.length, 3)
  assert.equal(groups[0].heading, 'Laptop › Design')
  assert.notEqual(groups[1].heading, groups[2].heading)
  assert.deepEqual(mentionAddress('@Operations', 11, roster)?.options.map(bot => bot.target), [target, target.replace('222222', '333333')])
  assert.equal(mentionAddress('ping @laptop', 12, roster)?.options[0].id, 'lead')
  assert.equal(mentionAddress('mail@office', 11, roster), null)
  assert.equal(mentionAddress('See https://host/@Scout', 23, roster), null)
  assert.equal(mentionAddress('@Scout ', 7, roster), null)
  assert.equal(mentionAddress('@', 1, Array.from({ length: 15 }, (_, i) => ({ ...roster[0], id: String(i) })))?.options.length, 15)
})

test('remote routing keys must match their machine and exact bot ID', () => {
  const invalid = [target.replace('222222', '333333'), target.replace('remote', 'wrong'), 'godbot://bot/host-222222/%', 'https://example.org/']
  for (const wrong of invalid) {
    const found = readBotDirectory({ machines: [{ id: 'host-222222', name: 'Remote', bots: [{ ...peerBot, target: wrong }] }] })
    assert.equal(found.machines[0].bots.length, 0)
  }
  assert.equal(directory.machines.at(-1)?.error, 'Offline')
})

test('native selection sends stable wire reference through text edits, including non-ASCII and Markdown labels', () => {
  const label = 'QA [nightly]\\ops · Lab'
  const before = '🟢 '
  const text = before + '@' + label + ' done'
  const start = before.length
  const selection = { start, end: start + label.length + 1, label, target }
  const expected = '@[QA \\[nightly\\]\\\\ops · Lab](' + target + ')'
  const selected = editMentionDraft({ text: before + '@Q done', selections: [] }, text, selection)
  assert.equal(mentionWireText(selected), before + expected + ' done')
  const prefixed = editMentionDraft(selected, 'urgent ' + text)
  assert.equal(mentionWireText(prefixed), 'urgent ' + before + expected + ' done')
  const suffix = editMentionDraft(prefixed, prefixed.text.replace('done', 'please'))
  assert.equal(mentionWireText(suffix), 'urgent ' + before + expected + ' please')
  const changed = editMentionDraft(suffix, suffix.text.replace('nightly', 'weekly'))
  assert.equal(mentionWireText(changed), changed.text)
  assert.equal(mentionWireText(editMentionDraft(changed, '')), '')
  const extended = editMentionDraft(selected, text.replace('Lab done', 'LabBook done'))
  assert.equal(mentionWireText(extended), extended.text)
  const embedded = editMentionDraft(selected, text.replace(before, 'email'))
  assert.equal(mentionWireText(embedded), embedded.text)
})

test('multiple selected identities survive independently; typed look-alikes stay ordinary text', () => {
  let draft: MentionDraft = { text: '@Scout ', selections: [] }
  const first = { label: 'Scout · Laptop', target, start: 0, end: 15 }
  draft = editMentionDraft(draft, '@Scout · Laptop ', first)
  const second = { label: 'Scout · Office', target: target.replace('222222', '333333'), start: 16, end: 31 }
  draft = editMentionDraft(draft, draft.text + '@Scout · Office!', second)
  assert.equal(mentionWireText(draft), `@[Scout · Laptop](${target}) @[Scout · Office](${second.target})!`)
  const removed = editMentionDraft(draft, draft.text.slice(16))
  assert.equal(mentionWireText(removed), `@[Scout · Office](${second.target})!`)
  assert.equal(mentionWireText({ text: draft.text, selections: [] }), draft.text)
})


test('older directory endpoints fall back to the local roster while current transport failures remain visible', () => {
  assert.equal(missingBotDirectory({ code: 'bot/not-found' }), true)
  assert.equal(missingBotDirectory({ code: 'bot/unavailable', message: 'This Godbot host does not run bot-directory yet.' }), true)
  assert.equal(missingBotDirectory({ code: 'bot/unavailable', message: 'The relay is offline.' }), false)
  assert.equal(missingBotDirectory(new Error('Disconnected')), false)
})
