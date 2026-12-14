/** DOM owned by the plugin only. Never interpolate a prompt into HTML. */
const { API, api } = require('../api.js')
const { markImage, copyImageToClipboard, copyTextToClipboard } = require('./image-menu.js')
const { openWbViewer } = require('./viewer.js')
const { sendToPanel } = require('./chat-model.js')

function el(tag, cls, text) {
  const node = document.createElement(tag)
  if (cls) node.className = `nai-chat-${cls}`
  if (text != null) node.textContent = text
  return node
}
function button(text, fn, cls = 'button') {
  const node = el('button', cls, text)
  node.type = 'button'
  node.addEventListener('click', fn)
  return node
}
const src = (name) => `${API}/file?name=${encodeURIComponent(name)}`
const dimensions = (item) => item.file.size?.replace('x', '×') || (item.request.width ? `${item.request.width}×${item.request.height}` : '')
const compactModel = (model) => String(model || '').replace(/^nai-diffusion-/, 'V').replace('4-5-', '4.5-').replace(/-/g, ' ').replace(/\b(full|curated)\b/, (s) => s[0].toUpperCase() + s.slice(1))

function makePhoto(item, small, t) {
  const { file } = item
  const image = el('img', small ? 'thumb' : 'photo')
  image.src = `${src(file.name)}&preview=1`
  image.alt = small ? '' : `${t('sideViewer')} ${dimensions(item)}`
  image.loading = 'lazy'
  image.decoding = 'async'
  const [w, h] = dimensions(item).split('×').map(Number)
  if (w && h) { image.width = w; image.height = h }
  image.addEventListener('error', () => {
    if (image.src.includes('preview=1')) image.src = src(file.name)
    else image.alt = t('chatMissing')
  })
  markImage(image, { name: file.name, path: file.file, kind: 'render' })
  return image
}

/** A grid represents one batch. The strip spans all batches for this message. */
function showGallery(root, history, select, t) {
  const { items, grid, index } = history
  const selected = items[index]
  const stage = el('div', 'stage')
  const visible = grid.length ? grid : [selected]
  stage.setAttribute('data-count', visible.length)
  const open = (item) => openWbViewer({
    t, index: items.indexOf(item),
    entries: items.map(({ file }) => ({ name: file.name, kind: 'gallery', src: src(file.name) })),
    onSelect: (name) => {
      const at = items.findIndex((entry) => entry.file.name === name)
      if (at >= 0 && at !== history.index) select(at, true)
    }
  })
  let currentImage
  for (const item of visible) {
    const tile = button('', () => open(item), 'tile')
    tile.setAttribute('aria-label', `${t('sideViewer')} ${items.indexOf(item) + 1}`)
    tile.setAttribute('data-selected', String(item === selected))
    const photo = makePhoto(item, false, t)
    if (item === selected) currentImage = photo
    tile.append(photo)
    stage.append(tile)
  }
  root.append(stage)
  if (items.length > 1) {
    const row = el('div', 'film')
    const strip = el('div', 'strip')
    strip.setAttribute('role', 'group')
    strip.setAttribute('aria-label', t('chatHistory'))
    const move = (offset) => select((index + offset + items.length) % items.length)
    const prev = button('‹', () => move(-1), 'step')
    const next = button('›', () => move(1), 'step')
    prev.setAttribute('aria-label', t('sideViewerPrev'))
    next.setAttribute('aria-label', t('sideViewerNext'))
    const selectedButton = items.map((item, i) => {
      const cell = button('', () => select(i), 'cell')
      cell.setAttribute('aria-pressed', String(i === index))
      cell.setAttribute('aria-label', `${t('chatHistory')} ${i + 1} / ${items.length}`)
      cell.append(makePhoto(item, true, t))
      strip.append(cell)
      return cell
    })[index]
    row.append(prev, strip, next, el('span', 'count', `${index + 1} / ${items.length}`))
    row.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
      event.preventDefault()
      event.stopPropagation()
      move(event.key === 'ArrowLeft' ? -1 : 1)
    })
    root.append(row)
    // Scroll only the strip, never the outer transcript or its virtual list.
    requestAnimationFrame(() => {
      if (strip.isConnected) strip.scrollLeft = selectedButton.offsetLeft - (strip.clientWidth - selectedButton.offsetWidth) / 2
    })
  }
  return currentImage
}

function showActions({ root, item, image, t, notify, run, edit, alive, panelAction = sendToPanel }) {
  const { file, request: q, input, repeatable } = item
  const actions = el('div', 'actions')
  const handle = (operation) => async () => {
    try { await operation() } catch (error) { notify(error.message || t('failed'), true) }
  }
  const send = (action) => {
    const sent = panelAction(action, file.name)
    if (sent === 'cancel') return
    if (!sent) notify(t('chatOpenPanel'), true)
    else notify(t('chatSent'))
  }
  if (repeatable) actions.append(button(t('chatAgain'), () => run(input), 'primary'), button(t('chatEdit'), edit))
  const save = button(t('chatSave'), handle(async () => {
    save.disabled = true
    try {
      const response = await fetch(src(file.name))
      if (!response.ok) throw new Error(response.status === 404 ? t('chatMissing') : `HTTP ${response.status}`)
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = file.name
      document.body.append(anchor)
      anchor.click()
      anchor.remove()
      setTimeout(() => URL.revokeObjectURL(url), 4000)
    } finally {
      save.disabled = false
    }
  }))
  actions.append(save)
  const favorite = button(t('chatFavorite'), handle(async () => {
    favorite.disabled = true
    const set = !item.folderId
    try {
      const response = await api('/gallery/folders/assign', { method: 'POST', body: JSON.stringify({ name: file.name, folderId: set ? 'gf-default' : '' }) })
      item.folderId = response.folderId ?? (set ? 'gf-default' : '')
      syncFavorite()
    } finally { favorite.disabled = false }
  }))
  function syncFavorite() {
    favorite.textContent = item.folderId ? t('chatFavorited') : t('chatFavorite')
    favorite.setAttribute('aria-pressed', String(Boolean(item.folderId)))
    favorite.title = item.folderId ? t('chatUnfavorite') : t('chatFavorite')
  }
  syncFavorite()
  // Respect an existing custom gallery folder. Never move a saved image to
  // the default collection just because it has been opened from chat.
  favorite.disabled = true
  api(`/file-meta?name=${encodeURIComponent(file.name)}`).then((meta) => {
    if (!alive() || !favorite.isConnected) return
    item.folderId = meta.folderId ?? ''
    syncFavorite()
    favorite.disabled = false
  }).catch(() => { favorite.title = t('sideViewerNoMeta') })
  actions.append(favorite)
  const more = el('div', 'more')
  more.hidden = true
  const toggle = button(t('chatMore'), () => {
    more.hidden = !more.hidden
    toggle.setAttribute('aria-expanded', String(!more.hidden))
  }, 'link')
  toggle.setAttribute('aria-expanded', 'false')
  actions.append(toggle)
  const copy = async (value) => { await copyTextToClipboard(String(value)); notify(t('sideCopied')) }
  more.append(button(t('copyImage'), handle(async () => { await copyImageToClipboard(image); notify(t('sideCopied')) }), 'link'))
  if (file.seed != null) {
    more.append(button(t('chatCopySeed'), handle(() => copy(file.seed)), 'link'))
    if (repeatable && file.seed > 0) more.append(button(t('chatFixed'), () => run({ ...input, seed: file.seed }), 'link'))
  }
  for (const [command, label] of [['i2i', 'i2iTitle'], ['inpaint', 'chatInpaint'], ['read', 'artExtract'], ['gallery', 'chatGallery']]) {
    more.append(button(t(label), () => send(command), 'link'))
  }
  const params = el('details', 'params')
  params.append(el('summary', '', t('chatParameters')))
  const facts = [file.model || q.model, dimensions(item), (file.steps ?? q.steps) && `${t('steps')} ${file.steps ?? q.steps}`,
    q.sampler, q.scale != null && `CFG ${q.scale}`, file.seed != null && `Seed ${file.seed}`, q.artist].filter(Boolean)
  params.append(el('div', 'facts', facts.join(' · ')))
  const raw = [q.prompt || input.prompt, (q.negativePrompt || input.negativePrompt) && `${t('sideNegative')}: ${q.negativePrompt || input.negativePrompt}`].filter(Boolean).join('\n')
  if (raw) params.append(el('div', 'raw', raw), button(t('sideViewerCopy'), handle(() => copy(raw)), 'link'))
  root.append(actions, more, params)
}

module.exports = { el, button, showGallery, showActions, compactModel, dimensions }
