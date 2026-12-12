import assert from 'node:assert/strict'
import test from 'node:test'
import { mentionQuery, mentionWireText } from '../../team/mention-directory.ts'
import { addReference, chatDraft, chatSubmission, keepChatDraft, missingReferenceSearch, referenceResults } from './conversation-references.ts'

const choice = { botId: 'research', botName: 'Research', conversationId: 'first', title: 'Roadmap', updatedAt: 10 }

test('the picker keeps the host order and limits results even on a malformed or oversized page', () => {
  const items = Array.from({ length: 1000 }, (_, i) => ({ ...choice, conversationId: 'c' + i, updatedAt: 1001 - i }))
  assert.deepEqual(referenceResults({ items }), { items: items.slice(0, 12), next: { conversationId: 'c11', updatedAt: 990 } })
  assert.deepEqual(referenceResults({ items: [null, {}, { ...choice, botId: '' }, choice, choice], more: true }),
    { items: [choice], next: { conversationId: 'first', updatedAt: 10 } })
  assert.deepEqual(referenceResults({ items: [], more: true }), { items: [] })
  assert.throws(() => referenceResults(null))
})

test('paging is anchored to the last ID on equal timestamps, including a selected row', () => {
  const last = { ...choice, conversationId: 'second' }
  const { items, next } = referenceResults({ items: [choice, last], more: true })
  assert.deepEqual(next, { conversationId: 'second', updatedAt: 10 })
  assert.deepEqual(items, [choice, last])
  assert.equal(referenceResults({ items: [last], more: false }).next, undefined)
})

test('a conversation consumes only the active @query and keeps selected remote addresses', () => {
  const target = 'godbot://bot/workstation/bot-x'
  const text = '@Scout 🗂️ @Roadmap next'
  const selection = { target, start: 0, end: 6, label: 'Scout' }
  const draft = addReference({ text, selections: [selection], references: [] }, mentionQuery(text, text.indexOf(' next'))!, choice)
  assert.equal(mentionWireText(draft), '@[Scout](' + target + ') 🗂️  next')
  assert.deepEqual(draft.references, [choice])
})

test('selecting by Bot and conversation ID distinguishes identical titles and enforces the three-reference cap', () => {
  const range = { start: 0, end: 1 }
  const initial = addReference({ ...chatDraft('initial'), text: '@' }, range, choice)
  assert.equal(initial.text, '')
  assert.equal(addReference(initial, range, { ...choice, title: 'Edited' }), initial)
  const second = addReference({ ...initial, text: '@' }, range, { ...choice, conversationId: 'second' })
  const third = addReference({ ...second, text: '@' }, range, { ...choice, botId: 'other' })
  assert.equal(third.references.length, 3)
  assert.equal(addReference(third, range, { ...choice, conversationId: 'fourth' }), third)
})

test('a reference-only draft is scoped to the paired computer and target chat, then cleared after sending', () => {
  const key = 'host:bot:receiver:part'
  const draft = { ...chatDraft(key), references: [choice] }
  keepChatDraft(key, draft)
  assert.deepEqual(chatDraft(key), draft)
  assert.deepEqual(chatDraft('other:bot:receiver:part').references, [])
  assert.deepEqual(chatDraft('host:bot:receiver:another').references, [])
  keepChatDraft(key, { text: '', selections: [], references: [] })
  assert.deepEqual(chatDraft(key).references, [])
})

test('retry sends only stable IDs, preserves the request and steer target, and plain sends are unchanged', () => {
  const fields = { sessionId: 'dest', requestId: 'retry', text: '', mode: 'steer', expectedTurn: 7 }
  assert.deepEqual(chatSubmission(fields, []), { endpoint: 'send', payload: fields })
  const first = chatSubmission(fields, [choice])
  assert.deepEqual(first, { endpoint: 'send-with-references', payload: {
    ...fields, conversationRefs: [{ botId: 'research', conversationId: 'first' }],
  } })
  const renamed = { ...choice, botName: 'Renamed', title: 'New title' }
  assert.deepEqual(chatSubmission(fields, [renamed]), first)
})

test('missing endpoints show an upgrade message without masking a transport problem', () => {
  assert.equal(missingReferenceSearch({ code: 'bot/unavailable', message: 'This Godbot host does not run conversation-references yet.' }), true)
  assert.equal(missingReferenceSearch({ code: 'bot/not-found' }), true)
  assert.equal(missingReferenceSearch({ code: 'bot/unavailable', message: 'The relay is offline.' }), false)
  assert.equal(missingReferenceSearch({ code: 'bot/refused' }), false)
  assert.equal(missingReferenceSearch({ code: 'bot/not-found', message: 'Open an active Bot conversation to share an excerpt.' }), false)
})
