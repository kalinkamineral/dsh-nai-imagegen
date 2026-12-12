/** Chat-only state. No captions in localStorage; a card owns its own history. */
const { api } = require('../api.js')

const inflight = new Map()
const defaults = {}
function setChatDefaults(status) {
  for (const key of ['width', 'height', 'model', 'artistName', 'artistId', 'maxImagesPerCall']) {
    if (status?.[key] != null || key === 'artistName') defaults[key] = status?.[key]
  }
}

// Optional display-only lines in an explicitly named nai block. Never infer a
// title by reading other messages, and never send these lines to NovelAI.
function parseChatPrompt(text) {
  let value = text.trim()
  const labels = {}
  while (true) {
    const line = /^(title|标题|description|画面描述|描述)[ \t]*[:：][ \t]*([^\n]*)\n?/i.exec(value)
    if (!line) break
    labels[/^(title|标题)$/i.test(line[1]) ? 'title' : 'description'] = line[2].trim()
    value = value.slice(line[0].length).trimStart()
  }
  if (/^(?:<image\b|image\s*#{2,}|\{\s*")/i.test(value)) return { ...labels, body: { prompt: value } }
  const negative = /\n[ \t]*(?:negative(?:[ _]prompt)?|负面(?:提示词)?|负向(?:提示词)?)\s*[:：]/i.exec(value)
  const positive = negative ? value.slice(0, negative.index) : value
  const prompt = positive.replace(/^(?:(?:positive[ _])?prompt|positive|正向(?:提示词)?|正面(?:提示词)?)\s*[:：]/i, '').trim()
  const negativePrompt = negative ? value.slice(negative.index + negative[0].length).trim() : ''
  return { ...labels, body: negativePrompt ? { prompt, negativePrompt } : { prompt } }
}

function fileName(file) {
  return file.name || String(file.file || '').split(/[\\/]/).pop()
}

// Only copy request fields accepted by the text renderer. In particular never
// re-submit a flattened multi-character prompt or silently lose a reference.
function fromRequest(request, body = {}) {
  const q = request || {}
  const result = { ...body, prompt: q.caption?.base ?? q.userPrompt ?? body.prompt ?? q.prompt ?? '' }
  for (const field of ['width', 'height', 'model', 'steps', 'sampler', 'scale', 'ucPreset', 'qualityToggle', 'artistId',
    'artistOverride', 'cfgRescale', 'noiseSchedule', 'variety', 'smea', 'replaceCharacterKeywords', 'caption']) {
    if (q[field] !== undefined) result[field] = q[field]
  }
  if (q.transparent != null) result.transparentBackground = q.transparent
  if (q.userNegativePrompt != null) result.negativePrompt = q.userNegativePrompt
  delete result.seed
  delete result.nSamples
  return result
}

function canRepeat(request) {
  return !request?.source && !request?.mask && !request?.vibes?.length && !request?.preciseRefs?.length && !request?.replay &&
    (!request?.action || request.action === 'generate') && Boolean(request?.userPrompt || request?.caption)
}

function appendBatch(history, response, body, initial = false) {
  const request = response.request ?? {}
  const input = fromRequest(request, body)
  const batch = (response.files ?? []).filter((file) => file && fileName(file)).map((file) => ({
    file: { ...file, name: fileName(file) }, input, request, repeatable: !initial || canRepeat(request)
  }))
  if (!batch.length) return 0
  history.items.push(...batch)
  history.items.splice(0, Math.max(0, history.items.length - 48))
  history.index = Math.max(0, history.items.length - batch.length)
  history.grid = batch.length > 1 ? batch : []
  return batch.length
}

/** Share only simultaneous calls. Cancellation detaches one subscriber, aborting
 * the HTTP request only if no other card is waiting for its result. */
function startRender(body, progress) {
  const key = JSON.stringify(body)
  let job = inflight.get(key)
  if (!job) {
    const requestId = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
    const controller = new AbortController()
    const { signal } = controller
    const started = Date.now()
    const listeners = new Set()
    let polling = false
    let info = {}
    const timer = setInterval(async () => {
      if (polling || signal.aborted) return
      polling = true
      try {
        const next = await api(`/render-progress?id=${requestId}`, { signal, cache: 'no-store' })
        if (next.status !== 'unknown') info = next
      } catch { /* losing a progress update must not retry a render */ }
      polling = false
      for (const fn of listeners) fn(info, Math.floor((Date.now() - started) / 1000))
    }, 1000)
    const promise = api('/generate', { method: 'POST', signal, body: JSON.stringify({ ...body, requestId }) })
      .finally(() => {
        clearInterval(timer)
        listeners.clear()
        if (inflight.get(key) === job) inflight.delete(key)
      })
    job = { controller, promise, listeners, timer }
    inflight.set(key, job)
  }
  job.listeners.add(progress)
  let detach
  const cancelled = new Promise((resolve) => { detach = () => resolve(null) })
  return {
    promise: Promise.race([job.promise, cancelled]),
    cancel() {
      detach()
      if (!job.listeners.delete(progress) || job.listeners.size) return
      clearInterval(job.timer)
      if (inflight.get(key) === job) inflight.delete(key)
      job.controller.abort()
    }
  }
}

// A panel registers only while mounted. A chat action never opens or changes
// the editor in another window, and never implicitly sends a render.
const panels = new Set()
function registerPanel(handler) {
  panels.add(handler)
  return () => panels.delete(handler)
}
function sendToPanel(action, name) {
  for (const handler of panels) {
    const outcome = handler(action, name)
    if (outcome) return outcome
  }
  return false
}

module.exports = { defaults, setChatDefaults, parseChatPrompt, fromRequest, appendBatch, startRender, registerPanel, sendToPanel }
