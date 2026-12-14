/** One reversible chat enhancement, used for both prompt fences and tool images. */
const { api } = require('../api.js')
const { copyTextToClipboard } = require('./image-menu.js')
const { formatBytes } = require('../utils/workbench.js')
const { defaults, appendBatch, startRender } = require('./chat-model.js')
const { el, button, showGallery, showActions, compactModel, dimensions } = require('./chat-media.js')

function field(label, control) {
  const row = el('label', 'field')
  row.append(el('span', '', label), control)
  return row
}
function choice(pairs, value) {
  const node = el('select', 'select')
  for (const [id, label] of pairs) {
    const option = el('option', '', label)
    option.value = String(id)
    node.append(option)
  }
  node.value = String(value)
  return node
}

function promptEditor(body, t, notify) {
  const form = el('div', 'editor')
  const add = (label, text, rows) => {
    const node = el('textarea', 'input')
    node.rows = rows
    node.value = text ?? ''
    node.spellcheck = false
    const group = field(label, node)
    const copy = button(t('sideCopy'), async () => {
      try { await copyTextToClipboard(node.value); notify(t('sideCopied')) } catch (e) { notify(e.message, true) }
    }, 'link')
    const pair = el('div', 'pair')
    pair.append(group, copy)
    form.append(pair)
    return node
  }
  const positive = add(t('sidePositive'), body.prompt, 4)
  const initialNegative = body.negativePrompt ?? body.caption?.baseNegative ?? ''
  const negative = add(t('sideNegative'), initialNegative, 2)
  const characters = (body.caption?.characters ?? []).map((row, i) => {
    const prefix = `${t('sideCharTok')} ${row.name || i + 1} · `
    return { row, pos: add(prefix + t('sidePositive'), row.positive, 2), neg: add(prefix + t('sideNegative'), row.negative, 1) }
  })
  const controls = el('div', 'options')
  const size = body.width && body.height ? `${body.width}×${body.height}` : ''
  const sizes = [...new Set([size, '832×1216', '1216×832', '1024×1024'])]
  const shape = choice(sizes.map((s) => [s, s || t('chatDefault')]), size)
  const count = choice(Array.from({ length: Math.min(4, defaults.maxImagesPerCall || 1) }, (_, i) => [i + 1, `×${i + 1}`]), body.nSamples || 1)
  const artist = choice([['', defaults.artistName ? `${t('chatDefault')} · ${defaults.artistName}` : t('chatDefault')], [-1, t('sideStyleOff')]], '')
  const selected = body.artistId ?? ''
  const refreshArtists = async () => {
    try {
      const { artists } = await api('/artists?limit=1000')
      if (!Array.isArray(artists)) return
      for (const row of artists) {
        const option = el('option', '', row.name)
        option.value = String(row.id)
        artist.append(option)
      }
      if (selected !== '' && !artist.touched && artists.some((row) => row.id === selected)) artist.value = String(selected)
    } catch { /* The active style and the no-style option work offline. */ }
  }
  if (selected === -1) artist.value = '-1'
  artist.addEventListener('change', () => { artist.touched = true })
  controls.append(field(t('sideStyle'), artist), field(t('chatSize'), shape), field(t('variants'), count))
  form.append(controls)
  function read() {
    const next = { ...body, prompt: positive.value.trim() }
    if (!next.prompt && !characters.some(({ pos }) => pos.value.trim())) { positive.focus(); return null }
    if (negative.value.trim()) next.negativePrompt = negative.value.trim()
    else if (body.negativePrompt != null || body.caption?.baseNegative != null) next.negativePrompt = ''
    if (body.caption) {
      next.caption = {
        ...body.caption,
        base: next.prompt,
        baseNegative: '',
        characters: characters.map(({ row, pos, neg }) => ({ ...row, positive: pos.value, negative: neg.value }))
      }
    }
    if (shape.value) [next.width, next.height] = shape.value.split('×').map(Number)
    if (Number(count.value) > 1) next.nSamples = Number(count.value)
    else delete next.nSamples
    if (artist.touched) {
      delete next.artistOverride
      if (artist.value === '') delete next.artistId
      else next.artistId = Number(artist.value)
    }
    return next
  }
  return { form, read, positive, refreshArtists }
}

function createCard({ parsed, history, t, onSubmit, panelAction }) {
  const root = el('section', 'card')
  root.setAttribute('data-nai-imagegen-ours', '1')
  root.setAttribute('aria-label', parsed.title || 'NovelAI')
  const media = el('div', 'media')
  const heading = el('div', 'heading')
  const title = el('strong', 'title', parsed.title || 'NovelAI')
  const info = el('span', 'info')
  heading.append(title, info)
  const summary = el('div', 'description')
  const tools = el('div', 'tools')
  const status = el('div', 'status')
  status.setAttribute('role', 'status')
  const options = el('div', 'options-area')
  const footer = el('div', 'footer')
  const progress = el('div', 'progress')
  const progressLabel = el('span', 'elapsed')
  progressLabel.setAttribute('role', 'status')
  const meter = el('progress', 'meter')
  meter.setAttribute('aria-label', t('chatReceiving'))
  root.append(media, heading, summary, tools, options, footer, progress, status)
  let editor, active, lastAttempt, editing = false, disposed = false
  const alive = () => !disposed
  const notify = (text, error = false) => {
    status.textContent = text
    status.hidden = !text
    status.setAttribute('data-error', String(error))
  }
  const cancel = button(t('sideCancel'), () => active?.cancel())
  progress.append(progressLabel, meter, cancel)
  function updateProgress(data, elapsed) {
    const receiving = data.status === 'downloading'
    const label = receiving ? 'chatReceiving' : data.status === 'queued' ? 'chatQueued' : 'sideRenderWaiting'
    const known = receiving && data.total > 0 && data.received >= 0
    const transfer = known ? `${Math.min(100, Math.floor(100 * data.received / data.total))}%` : data.received ? formatBytes(data.received) : ''
    progressLabel.textContent = [t(label), `${elapsed}s`, transfer].filter(Boolean).join(' · ')
    meter.hidden = !known
    if (known) { meter.max = data.total; meter.value = data.received }
  }
  function busy(value) {
    progress.hidden = !value
    root.setAttribute('aria-busy', String(value))
    tools.hidden = options.hidden = footer.hidden = value
    render.disabled = value
    if (value) updateProgress({}, 0)
  }
  async function run(body) {
    if (disposed || active) return
    if (!body) return notify(t('chatEmpty'), true)
    onSubmit?.()
    lastAttempt = body
    notify('')
    busy(true)
    try {
      active = startRender(body, updateProgress)
      const response = await active.promise
      if (disposed) return
      if (!response) { notify(t('sideRenderCancelled')); return }
      const n = appendBatch(history, response, body)
      if (!n) throw new Error(response.error || t('galleryEmpty'))
      editing = false
      lastAttempt = null
      paint()
      if (n < (body.nSamples || 1)) notify(`${t('blockDone')} ${n} / ${body.nSamples}`, true)
    } catch (error) {
      if (disposed) return
      notify(`${t('blockFailed')}: ${error.message}`, true)
      status.append(button(t('chatRetry'), () => run(lastAttempt), 'link'))
    } finally {
      active = null
      if (!disposed) busy(false)
    }
  }
  const render = button(t('chatDraw'), () => run(editor ? editor.read() : parsed.body), 'primary')
  function toggleEditor() {
    // Opening the editor also cancels a pending automatic render of this block.
    onSubmit?.()
    notify('')
    editing = !editing
    paint()
    if (editing) editor.positive.focus()
    else root.querySelector('.nai-chat-tools button, .nai-chat-actions button')?.focus({ preventScroll: true })
  }
  function select(index, fromViewer = false) {
    if (disposed || active || editing) return
    history.index = index
    if (!fromViewer || !history.grid.includes(history.items[index])) history.grid = []
    notify('')
    paint()
    root.querySelector('.nai-chat-cell[aria-pressed=true]')?.focus({ preventScroll: true })
  }
  function paint() {
    const item = history.items[history.index]
    const body = item?.input ?? parsed.body
    const q = item?.request ?? { ...defaults, ...body }
    const size = item ? dimensions(item) : q.width && q.height ? `${q.width}×${q.height}` : ''
    info.textContent = [size, compactModel(q.model), item ? q.artist : defaults.artistName].filter(Boolean).join(' · ')
    info.title = info.textContent
    const brief = String(body.prompt || '').replace(/<image_think\b[^>]*>[\s\S]*?<\/image_think\s*>/gi, '').replace(/^<image>\s*/i, '').trim()
    summary.textContent = parsed.description || brief.slice(0, 180)
    summary.hidden = Boolean(item || editing || !summary.textContent)
    media.replaceChildren()
    media.hidden = !item
    tools.replaceChildren()
    options.replaceChildren()
    footer.replaceChildren()
    editor = null
    if (item) {
      const image = showGallery(media, history, select, t)
      const film = media.querySelector('.nai-chat-film')
      if (film) film.hidden = editing
      if (!editing) showActions({ root: footer, item, image, t, notify, run, edit: toggleEditor, alive, panelAction })
    }
    if (!item || editing) {
      const fold = button(t(editing ? 'chatCollapse' : 'chatPrompt'), toggleEditor, 'link')
      fold.setAttribute('aria-expanded', String(editing))
      tools.append(fold)
      if (editing) {
        editor = promptEditor(body, t, notify)
        options.append(editor.form)
        editor.refreshArtists()
        footer.append(render)
      } else tools.append(render)
    }
    busy(false)
  }
  notify('')
  paint()
  return {
    root, render, history,
    isBusy: () => Boolean(disposed || active || editing),
    include(meta, name) {
      if (history.items.some((item) => item.file.name === name)) return
      const current = history.items[history.index]
      const files = meta.files.filter((file) => file.name === name)
      appendBatch(history, { request: meta.request, files }, {}, true)
      history.index = Math.max(0, history.items.indexOf(current))
      const group = new Set(meta.files.map((file) => file.name))
      if (group.has(current.file.name)) history.grid = history.items.filter((item) => group.has(item.file.name))
      paint()
    },
    dispose() { disposed = true; active?.cancel(); root.remove() }
  }
}

module.exports = { createCard }
