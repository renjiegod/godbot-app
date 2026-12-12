import { editMentionDraft, type MentionDraft } from '../../team/mention-directory.ts'

export interface ConversationRef { botId: string; conversationId: string }
export interface ConversationChoice extends ConversationRef { botName: string; title: string; updatedAt: number }
export type ReferenceCursor = Pick<ConversationChoice, 'updatedAt' | 'conversationId'>
export interface ReferenceResults { items: ConversationChoice[]; next?: ReferenceCursor }
export interface ChatDraft extends MentionDraft { references: ConversationChoice[] }
export interface MentionRange { start: number; end: number }

export const MAX_REFERENCES = 3
const MAX_RESULTS = 12

export const sameReference = (a: ConversationRef, b: ConversationRef) =>
  a.botId === b.botId && a.conversationId === b.conversationId

export function referenceResults(value: unknown): ReferenceResults {
  if (!value || typeof value !== 'object' || !('items' in value) || !Array.isArray(value.items))
    throw Error('Invalid conversation list')
  const items: ConversationChoice[] = []
  const page = value.items.slice(0, MAX_RESULTS)
  for (const item of page) {
    if (typeof item?.botId !== 'string' || !item.botId || typeof item.conversationId !== 'string' || !item.conversationId ||
        typeof item.botName !== 'string' || typeof item.title !== 'string' || !Number.isFinite(item.updatedAt)) continue
    if (!items.some(row => sameReference(row, item))) items.push(item)
  }
  // Page from the server's last result even if it was already picked.
  const last = page.at(-1)
  const more = value.items.length > MAX_RESULTS || ('more' in value && value.more === true)
  if (more && typeof last?.conversationId === 'string' && last.conversationId && Number.isFinite(last.updatedAt))
    return { items, next: { updatedAt: last.updatedAt, conversationId: last.conversationId } }
  return { items }
}

export function missingReferenceSearch(failure: unknown): boolean {
  if (!failure || typeof failure !== 'object' || !('code' in failure)) return false
  const message = 'message' in failure && typeof failure.message === 'string' ? failure.message : ''
  return (failure.code === 'bot/not-found' && (!message || /unknown.*(method|endpoint)/iu.test(message))) ||
    (failure.code === 'bot/unavailable' && message.includes('conversation-references'))
}

// Only the original @query is consumed. Existing remote Bot addresses and the
// text after the caret stay in place when a reference chip is added.
export function addReference(draft: ChatDraft, range: MentionRange, choice: ConversationChoice): ChatDraft {
  if (draft.references.length >= MAX_REFERENCES || draft.references.some(row => sameReference(row, choice))) return draft
  const text = draft.text.slice(0, range.start) + draft.text.slice(range.end)
  return { ...editMentionDraft(draft, text), references: [...draft.references, choice] }
}

// Only IDs go over the wire. A server without this endpoint must fail visibly,
// never fall back to sending a message with its references silently dropped.
export function chatSubmission(fields: { sessionId: string; requestId: string; text: string }, references: ConversationRef[]) {
  if (!references.length) return { endpoint: 'send', payload: fields }
  return { endpoint: 'send-with-references', payload: { ...fields,
    conversationRefs: references.map(({ botId, conversationId }) => ({ botId, conversationId })),
  } }
}

// Text and reference chips survive a chat switch. Each key includes the paired
// computer and chat part. Keep these in memory only, like the chat page cache.
const drafts = new Map<string, ChatDraft>()
export function chatDraft(key: string): ChatDraft {
  return drafts.get(key) ?? { text: '', selections: [], references: [] }
}

export function keepChatDraft(key: string, draft: ChatDraft) {
  drafts.delete(key)
  if (draft.text || draft.references.length) drafts.set(key, draft)
  if (drafts.size > 32) drafts.delete(drafts.keys().next().value!)
}
