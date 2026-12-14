/** Transcript integration. No host nodes are moved or overwritten. */
const { createCard } = require('./chat-card.js')
const { parseChatPrompt } = require('./chat-model.js')
const { historyFor, inlineScanner } = require('./chat-inline.js')

const DONE_ATTR = 'data-nai-imagegen-block'
const OURS_ATTR = 'data-nai-imagegen-ours'
const AUTO_RENDER_MAX = 12
const submitted = new WeakSet()
const decorated = new Map()
const autoDone = new Set()
let autoRender = false
let rescanFn = null

function hashOf(text) {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16)
}

function looksLikePrompt(text, language) {
  const trimmed = String(text ?? '').trim()
  if (!trimmed || trimmed.length > 12000) return false
  const explicit = /^(nai|novelai|prompt)$/i.test(language ?? '')
  const plain = !language || /^(text|txt|plaintext|plain|none)$/i.test(language)
  // Reject tool examples and generic JSON. A complete named comic is a renderable page.
  if (/^\{\s*"/.test(trimmed)) {
    if (!explicit && !plain && !/^(json|nai5-comic)$/i.test(language)) return false
    try {
      const page = JSON.parse(trimmed)
      return page.format === 'nai5-comic' && Array.isArray(page.panels) && page.panels.length > 0
    } catch {
      return false
    }
  }
  // Wait for the closing delimiter. A streaming fragment or an SVG <image href=…>
  // is not a request, even if it already contains enough tags to pass the heuristic.
  if (/^[ \t]*<image\b/i.test(trimmed)) {
    return (explicit || plain || /^xml$/i.test(language)) && /^<image\s*>\s*\S[\s\S]*<\/image\s*>$/i.test(trimmed)
  }
  if (!explicit && !plain) return false
  if (/^image\s*#{2,}/i.test(trimmed)) return /^image\s*(#{2,})(?!#)\s*[^#\s][\s\S]*\1$/i.test(trimmed)
  if (/^(?:<|\[\s*["{]|\w+\s*=|\w+\s*\(["']|(?:negative(?:[ _]prompt)?|负面(?:提示词)?|负向(?:提示词)?)\s*[:：])/i.test(trimmed)) return false
  if (
    /(^|\n)\s*(import |export |from '|function |const |let |var |class |def |#include|using |<\?php|SELECT |INSERT |UPDATE |CREATE TABLE|npm |pnpm |git |\$ |PS>|curl |\{\s*")/m.test(
      trimmed
    )
  ) {
    return false
  }
  if (explicit) return true
  if (trimmed.length < 24 || !trimmed.includes(',')) return false
  const signals = [
    /\b[12]girls?\b/i,
    /\b[12]boys?\b/i,
    /\bsolo\b/i,
    /\blooking at viewer\b/i,
    /\bmasterpiece\b|\bbest quality\b|\babsurdres\b/i,
    /::/,
    /\bchar[0-9]\s*:/i,
    /\btransparent background\b/i,
    /\bdefault costume\b|\bofficial default outfit\b/i
  ]
  let hits = 0
  for (const pattern of signals) if (pattern.test(trimmed)) hits += 1
  if ((trimmed.match(/,/g) ?? []).length >= 6) hits += 1
  return hits >= 2
}

function scheduleAuto(record) {
  if (!autoRender || !record) return
  const { pre, key, card } = record
  clearTimeout(record.timer)
  record.timer = setTimeout(() => {
    if (!autoRender || pre.isConnected === false || decorated.get(pre) !== record || card.render.disabled) return
    if (submitted.has(pre) || card.history.items.length || autoDone.has(key) || autoDone.size >= AUTO_RENDER_MAX) return
    if (pre.closest('[data-role=user], [data-message-role=user], [contenteditable=true]')) return
    autoDone.add(key)
    card.render.click()
  }, 600)
}

function removeBlock(record) {
  clearTimeout(record.timer)
  record.card.dispose()
  record.pre.removeAttribute('data-nai-chat-source')
  decorated.delete(record.pre)
  if (![...decorated.values()].some((r) => r.host === record.host)) record.host.removeAttribute(DONE_ATTR)
}

function decorate(pre, t, deferAuto = false) {
  if (pre.closest('[' + OURS_ATTR + '], .nai-s, .nai-s-viewer, [contenteditable=true]')) return
  const code = pre.querySelector('code') ?? pre
  const text = String(code.textContent ?? '').trim()
  const language = (/\blanguage-([\w-]+)/i.exec((code.className || '') + ' ' + (pre.className || '')) ?? [])[1]
  const host = pre.parentElement ?? pre
  const previous = decorated.get(pre)
  if (previous) {
    if (previous.card.isBusy() && previous.card.root.isConnected !== false) return previous
    if (previous.text === text && previous.language === language && previous.host === host && previous.card.root.isConnected !== false) return previous
    removeBlock(previous)
  }
  if (!looksLikePrompt(text, language)) return
  const parsed = parseChatPrompt(text)
  if (!parsed.body.prompt || ((parsed.title || parsed.description) && !looksLikePrompt(parsed.body.prompt, language))) return
  const key = JSON.stringify(parsed.body)
  const history = historyFor(pre, key)
  const record = { pre, host, text, language, key }
  const card = createCard({ parsed, history, t, onSubmit: () => { submitted.add(pre); clearTimeout(record.timer) } })
  record.card = card
  if (typeof pre.after === 'function') pre.after(card.root)
  else host.append(card.root)
  host.setAttribute(DONE_ATTR, '1')
  pre.setAttribute('data-nai-chat-source', '1')
  decorated.set(pre, record)
  if (!deferAuto) scheduleAuto(record)
  return record
}

function installCodeButtons(t) {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return () => {}
  const inline = inlineScanner(t)
  let disposed = false
  const scan = ({ autoLastOnly = false } = {}) => {
    if (disposed) return
    for (const [pre, record] of decorated) if (pre.isConnected === false) removeBlock(record)
    let last
    for (const pre of document.querySelectorAll('pre')) {
      try { last = decorate(pre, t, autoLastOnly) ?? last } catch { /* Leave unrecognised markup untouched. */ }
    }
    if (autoLastOnly) scheduleAuto(last)
    inline.scan()
  }
  scan({ autoLastOnly: true })
  rescanFn = scan
  let queued = false
  const observer = new MutationObserver((changes) => {
    if (queued || disposed) return
    // Long streaming replies change text every frame. Only rescan for code,
    // images or removed cards, never for ordinary prose and our own progress.
    if (changes?.length && !changes.some(({ target, type, addedNodes, removedNodes }) => {
      const node = target.nodeType === 1 ? target : target.parentElement
      if (!node || node.closest('[' + OURS_ATTR + '], .nai-s')) return false
      if (node.closest('pre') || (type === 'attributes' && node.matches('img'))) return true
      if (type !== 'childList') return false
      const relevant = 'pre,img,[data-nai-imagegen-ours]'
      return [...addedNodes, ...removedNodes].some((child) => child.nodeType === 1 &&
        (child.matches(relevant) || child.querySelector(relevant)))
    })) return
    queued = true
    requestAnimationFrame(() => { queued = false; scan() })
  })
  observer.observe(document.body, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['src', 'alt'] })
  return () => {
    disposed = true
    rescanFn = null
    observer.disconnect()
    inline.dispose()
    for (const record of decorated.values()) removeBlock(record)
  }
}

module.exports = {
  AUTO_RENDER_MAX,
  hashOf,
  looksLikePrompt,
  decorate,
  installCodeButtons,
  getAutoRender: () => autoRender,
  setAutoRender: (value) => {
    autoRender = value === true
    if (!autoRender) for (const record of decorated.values()) clearTimeout(record.timer)
  },
  rescanBlocks: (options) => {
    if (typeof rescanFn === 'function') rescanFn(options)
  },
  autoRenderedCount: () => autoDone.size
}
