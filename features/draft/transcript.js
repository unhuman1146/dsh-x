/**
 * Pure transcript helpers for the next-instruction suggester: read the recent
 * conversation out of committed session events, frame it for the model, and
 * clean up what the model returns. Nothing here touches Cordis or the network.
 */

/** Plain text of one message content value (string or text-part array). */
export function textOfContent(content) {
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const part of content) {
    if (!part || typeof part !== 'object') continue
    if (part.type === 'text' && typeof part.text === 'string') parts.push(part.text)
  }
  return parts.join('\n').trim()
}

/**
 * Extract the recent conversation from committed session events.
 *
 * Only real user messages (`source.kind === 'user'`) and assistant replies
 * contribute; each message is truncated and the tail of the conversation is
 * kept under `maxChars` so a long session stays inside a small prompt.
 *
 * @param events - committed session events in ascending order.
 * @param maxChars - approximate character budget for the kept messages.
 * @returns `{ role, text }[]` oldest first.
 */
export function extractTranscript(events, maxChars = 6000) {
  const messages = []
  if (!Array.isArray(events)) return messages
  for (const event of events) {
    if (!event || typeof event !== 'object') continue
    if (event.type === 'user/message') {
      if (event.data?.source?.kind !== 'user') continue
      const text = textOfContent(event.data?.content)
      if (text) messages.push({ role: 'user', text: clip(text, 2000) })
    } else if (event.type === 'assistant/message') {
      const text = textOfContent(event.data?.message?.content)
      if (text) messages.push({ role: 'assistant', text: clip(text, 2000) })
    }
  }
  let total = 0
  const kept = []
  for (let index = messages.length - 1; index >= 0 && total < maxChars; index -= 1) {
    const message = messages[index]
    total += message.text.length
    kept.unshift(message)
  }
  return kept
}

/** The newest `request/header` route of one session, if any. */
export function lastRouteOf(events) {
  if (!Array.isArray(events)) return undefined
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const config = events[index]?.data?.header?.config
    if (config && typeof config.provider === 'string' && typeof config.model === 'string') {
      return { provider: config.provider, model: config.model }
    }
  }
  return undefined
}

/**
 * Frame the extracted conversation for the model. The answer format is
 * described by the system prompt; this only carries the data.
 * @param input - kept messages, optional working directory.
 * @returns the user-prompt text.
 */
export function buildPrompt({ messages, cwd }) {
  const lines = messages.map((message) => (message.role === 'user' ? 'User: ' : 'Assistant: ') + message.text)
  const parts = ['Recent conversation:', lines.join('\n\n')]
  if (typeof cwd === 'string' && cwd.trim() !== '') parts.push('Working directory: ' + cwd.trim())
  parts.push("Predict the user's next instruction.")
  return parts.join('\n\n')
}

/** One short instruction cleaned out of raw model output; `''` when unusable. */
export function parseSuggestion(raw) {
  if (typeof raw !== 'string') return ''
  const line = raw.split(/\r?\n/).map((value) => value.trim()).find((value) => value !== '') ?? ''
  let text = line
    .replace(/^[-*•]\s*/u, '')
    .replace(/^\d+[.)]\s*/u, '')
    .replace(/^["'“”‘’`]+/u, '')
    .replace(/["'“”‘’`]+$/u, '')
    .replace(/\s+/gu, ' ')
    .trim()
  if (text === '') return ''
  if (/^(?:none|n\/a|nothing|no suggestion|无|暂无|无法预测|没有建议)[。.!！]?$/iu.test(text)) return ''
  if (!/[\p{L}\p{N}]/u.test(text)) return ''
  if (text.length > 160) text = text.slice(0, 160).trimEnd() + '…'
  return text
}

function clip(text, limit) {
  return text.length <= limit ? text : text.slice(0, limit) + '…'
}
