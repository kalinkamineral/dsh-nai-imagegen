/**
 * Transcript code-block scanner: injects a one-click render button below
 * NovelAI-looking prompt blocks and enforces session auto-render caps.
 */
const { API, api } = require('../api.js')
const { markImage } = require('./image-menu.js')

const DONE_ATTR = 'data-nai-imagegen-block'
const OURS_ATTR = 'data-nai-imagegen-ours'
const AUTO_RENDER_MAX = 12
const MAX_GENERATED_CACHE = 200

const generated = new Map()
const autoDone = new Set()
const decorated = new Map()

let autoAllowance = Number.POSITIVE_INFINITY
let autoRender = false
let rescanFn = null

function rememberGenerated(key, files) {
  if (generated.has(key)) generated.delete(key)
  generated.set(key, files)
  while (generated.size > MAX_GENERATED_CACHE) {
    const oldest = generated.keys().next().value
    if (oldest === undefined) break
    generated.delete(oldest)
  }
}

function hashOf(text) {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16)
}

function looksLikePrompt(text, language) {
  if (/^(nai|novelai|prompt)$/i.test(language ?? '')) return true
  const trimmed = String(text ?? '').trim()
  if (/^[ \t]*<image\b[^>]*>/im.test(trimmed) || /image\s*#{2,}/i.test(trimmed)) return true
  if (trimmed.length < 24 || trimmed.length > 12000) return false
  if (
    /(^|\n)\s*(import |export |from '|function |const |let |var |class |def |#include|using |<\?php|SELECT |INSERT |UPDATE |CREATE TABLE|npm |pnpm |git |\$ |PS>|curl |\{\s*")/m.test(
      trimmed
    )
  ) {
    return false
  }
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

function showFiles(slot, files) {
  slot.replaceChildren()
  for (const file of files) {
    const name = file.name ?? String(file.file ?? '').split(/[\\/]/).pop()
    if (!name) continue
    const figure = document.createElement('figure')
    figure.style.cssText = 'margin:8px 0 0;display:flex;flex-direction:column;gap:4px'
    const image = document.createElement('img')
    image.src = `${API}/file?name=${encodeURIComponent(name)}&preview=1`
    image.alt = 'NovelAI generated image'
    image.loading = 'lazy'
    markImage(image, { name, path: typeof file.file === 'string' ? file.file : '', kind: 'render' })
    image.style.cssText =
      'max-width:100%;height:auto;border-radius:var(--dsw-radius-md,6px);' +
      'background:repeating-conic-gradient(#e9e9ee 0% 25%, #f7f7fa 0% 50%) 50% / 16px 16px'
    const caption = document.createElement('figcaption')
    caption.style.cssText = 'font-size:11px;color:var(--dsw-alias-label-tertiary,#888)'
    caption.textContent = [
      file.model ?? '',
      file.size ?? '',
      file.seed === null || file.seed === undefined ? '' : `seed ${file.seed}`
    ]
      .filter(Boolean)
      .join(' · ')
    figure.append(image, caption)
    slot.append(figure)
  }
}

function autoFire(button, key) {
  if (!autoRender) return false
  if (generated.has(key)) return false
  if (autoDone.has(key)) return false
  if (autoAllowance <= 0) return false
  if (autoDone.size >= AUTO_RENDER_MAX) return false
  if (typeof button.click !== 'function') return false
  autoAllowance -= 1
  autoDone.add(key)
  button.click()
  return true
}

function decorate(pre, t) {
  if (pre.closest(`[${OURS_ATTR}]`) !== null) return
  const code = pre.querySelector('code') ?? pre
  const text = String(code.textContent ?? '')
  const language = (/language-([\w-]+)/.exec(code.className ?? '') ?? [])[1]
  if (!looksLikePrompt(text, language)) return
  const host = pre.parentElement ?? pre
  const key = hashOf(text.trim())

  const previous = decorated.get(host)
  if (previous !== undefined) {
    if (previous.text === text) {
      autoFire(previous.button, previous.key)
      return
    }
    for (const node of previous.injected) {
      if (node !== null && typeof node.remove === 'function') node.remove()
    }
    decorated.delete(host)
  } else if (host.getAttribute(DONE_ATTR) === '1') {
    return
  }
  host.setAttribute(DONE_ATTR, '1')

  const bar = document.createElement('div')
  bar.setAttribute(OURS_ATTR, '1')
  bar.style.cssText = 'display:flex;align-items:center;gap:8px;margin-top:6px;font-size:12px'

  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = t('blockButton')
  button.style.cssText =
    'height:24px;padding:0 10px;font-size:12px;cursor:pointer;border-radius:var(--dsw-radius-sm,4px);' +
    'border:1px solid var(--dsw-alias-border-l1,#d0d0d5);background:transparent;color:inherit'
  const status = document.createElement('span')
  status.style.cssText = 'color:var(--dsw-alias-label-tertiary,#888)'
  const slot = document.createElement('div')
  slot.setAttribute(OURS_ATTR, '1')

  button.addEventListener('click', async () => {
    button.disabled = true
    button.textContent = t('blockWorking')
    status.textContent = ''
    try {
      const body = await api('/generate', { method: 'POST', body: JSON.stringify({ prompt: text.trim() }) })
      rememberGenerated(key, body.files ?? [])
      showFiles(slot, body.files ?? [])
      status.textContent = t('blockDone')
    } catch (error) {
      slot.replaceChildren()
      const failure = document.createElement('div')
      failure.style.cssText = 'margin-top:6px;font-size:12px;color:#c62828;white-space:pre-wrap'
      failure.textContent = `${t('blockFailed')}：${error.message}`
      slot.append(failure)
    } finally {
      button.disabled = false
      button.textContent = t('blockButton')
    }
  })

  bar.append(button, status)
  host.append(bar, slot)
  decorated.set(host, { button, key, text, injected: [bar, slot] })

  const cached = generated.get(key)
  if (cached !== undefined) {
    showFiles(slot, cached)
    status.textContent = t('blockDone')
  } else {
    autoFire(button, key)
  }
}

function installCodeButtons(t) {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return () => {}
  const scan = (options = {}) => {
    const nodes = Array.from(document.querySelectorAll('pre'))
    if (options.autoLastOnly === true) nodes.reverse()
    autoAllowance = options.autoLastOnly === true ? 1 : Number.POSITIVE_INFINITY
    for (const pre of nodes) {
      try {
        decorate(pre, t)
      } catch {
        // One malformed block must not abort the rest of the scan.
      }
    }
    autoAllowance = Number.POSITIVE_INFINITY
  }
  scan()
  rescanFn = scan
  let queued = false
  const observer = new MutationObserver(() => {
    if (queued) return
    queued = true
    requestAnimationFrame(() => {
      queued = false
      scan()
    })
  })
  observer.observe(document.body, { childList: true, subtree: true })
  return () => {
    rescanFn = null
    observer.disconnect()
    for (const [host, record] of decorated) {
      for (const node of record.injected) {
        if (node !== null && typeof node.remove === 'function') node.remove()
      }
      if (typeof host.removeAttribute === 'function') host.removeAttribute(DONE_ATTR)
    }
    decorated.clear()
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
  },
  rescanBlocks: (options) => {
    if (typeof rescanFn === 'function') rescanFn(options)
  },
  autoRenderedCount: () => autoDone.size
}
