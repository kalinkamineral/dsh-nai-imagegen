/**
 * Floating modal image viewer with keyboard navigation, cursor-centered wheel
 * zoom, drag-to-pan (with pointer capture and accurate bounds clamping),
 * filmstrip, metadata inspection, download, load-back, and two-click delete.
 */
const { api } = require('../api.js')
const { IMG_ATTR, copyTextToClipboard } = require('./image-menu.js')

let activeViewerClose = null

function openWbViewer(options) {
  if (typeof document === 'undefined') return
  const t = options.t
  const entries = (options.entries ?? []).filter((entry) => entry && entry.src)
  if (entries.length === 0) return
  let index = Math.min(entries.length - 1, Math.max(0, Number(options.index) || 0))
  const opener = document.activeElement
  if (typeof activeViewerClose === 'function') activeViewerClose(true)
  document.querySelector('[data-nai-viewer]')?.remove()
  let removeArmTimer = null

  let zoom = 1
  const pan = { x: 0, y: 0 }
  let meta = null
  let dragState = null // { pointerId, startX, startY, originX, originY, moved }

  const root = document.createElement('div')
  root.className = 'nai-s nai-s-viewer'
  root.setAttribute('data-nai-viewer', '1')
  root.setAttribute('role', 'dialog')
  root.setAttribute('aria-modal', 'true')
  root.setAttribute('aria-label', t('sideViewer'))

  const panel = document.createElement('div')
  panel.className = 'nai-s-viewer-panel'

  const head = document.createElement('div')
  head.className = 'nai-s-viewer-head'
  const headText = document.createElement('div')
  headText.className = 'nai-s-viewer-headtext'
  const name = document.createElement('div')
  name.className = 'nai-s-viewer-name'
  const detail = document.createElement('div')
  detail.className = 'nai-s-viewer-detail nai-s-mono'
  headText.append(name, detail)
  head.append(headText)

  const stage = document.createElement('div')
  stage.className = 'nai-s-viewer-stage'
  const frame = document.createElement('div')
  frame.className = 'nai-s-viewer-frame'
  const img = document.createElement('img')
  img.alt = ''
  img.draggable = false
  img.setAttribute(IMG_ATTR, '1')
  img.setAttribute('data-nai-kind', 'gallery')
  frame.append(img)
  stage.append(frame)

  const prev = document.createElement('button')
  prev.type = 'button'
  prev.className = 'nai-s-viewer-nav'
  prev.dataset.dir = 'prev'
  prev.setAttribute('aria-label', t('sideViewerPrev'))
  prev.textContent = '‹'
  const next = prev.cloneNode()
  next.dataset.dir = 'next'
  next.setAttribute('aria-label', t('sideViewerNext'))
  next.textContent = '›'
  stage.append(prev, next)

  const strip = document.createElement('div')
  strip.className = 'nai-s-viewer-strip'
  strip.setAttribute('role', 'tablist')
  strip.setAttribute('aria-label', t('sideViewer'))

  const bar = document.createElement('div')
  bar.className = 'nai-s-viewer-bar'
  const acts = document.createElement('div')
  acts.className = 'nai-s-viewer-acts'
  bar.append(acts)

  const closeHere = document.createElement('button')
  closeHere.type = 'button'
  closeHere.className = 'nai-s-btn'
  closeHere.dataset.size = 's'
  closeHere.dataset.kind = 'danger'
  closeHere.textContent = t('i2iClose')
  closeHere.addEventListener('click', () => close())
  acts.append(closeHere)

  const button = (label, onClick, kind) => {
    const node = document.createElement('button')
    node.type = 'button'
    node.className = 'nai-s-btn'
    node.dataset.size = 's'
    if (kind) node.dataset.kind = kind
    node.textContent = label
    node.addEventListener('click', onClick)
    return node
  }
  const flash = (node, text) => {
    const old = node.textContent
    node.textContent = text
    setTimeout(() => {
      if (node.isConnected) node.textContent = old
    }, 1400)
  }

  const closeButton = document.createElement('button')
  closeButton.type = 'button'
  closeButton.className = 'nai-s-viewer-close'
  closeButton.setAttribute('aria-label', t('i2iClose'))
  closeButton.title = `${t('i2iClose')} (Esc)`
  closeButton.append(Object.assign(document.createElement('span'), { className: 'nai-s-viewer-close-x', textContent: '✕' }))
  closeButton.append(Object.assign(document.createElement('span'), { textContent: t('i2iClose') }))
  closeButton.addEventListener('click', () => close())
  head.append(closeButton)

  const download = button(t('sideViewerDownload'), async () => {
    const entry = entries[index]
    if (!entry) return
    try {
      const response = await fetch(entry.src)
      if (!response.ok) throw new Error(String(response.status))
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = entry.name || 'nai.png'
      document.body.append(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 4000)
      flash(download, t('saved'))
    } catch {
      flash(download, t('failed'))
    }
  })
  download.setAttribute('aria-label', t('sideViewerDownload'))

  const copy = button(t('sideViewerCopy'), async () => {
    const text = String(meta?.request?.prompt ?? '')
    if (text === '') return flash(copy, t('sideViewerNoMeta'))
    try {
      await copyTextToClipboard(text)
      flash(copy, t('sideCopied'))
    } catch {
      flash(copy, t('failed'))
    }
  })
  const load = button(t('sideViewerLoad'), () => {
    if (meta === null) return flash(load, t('sideViewerNoMeta'))
    options.onLoad(meta, entries[index].name)
    close()
  })
  const edit = button(t('sideEditThis'), () => {
    options.onEdit(entries[index].name)
    close()
  })
  const cover =
    typeof options.onCover === 'function'
      ? button(t('sideViewerCover'), async () => {
          cover.disabled = true
          try {
            await options.onCover(entries[index].name)
            flash(cover, t('studioSaved'))
          } catch (error) {
            flash(cover, `${t('failed')}：${error.message}`)
          } finally {
            cover.disabled = false
          }
        })
      : null

  const resetRemoveArm = () => {
    if (removeArmTimer !== null) {
      clearTimeout(removeArmTimer)
      removeArmTimer = null
    }
    if (remove) {
      remove.dataset.armed = ''
      remove.textContent = t('sideDeleteRender')
    }
  }
  const remove =
    typeof options.onDelete === 'function'
      ? button(t('sideDeleteRender'), async () => {
          if (remove.dataset.armed !== '1') {
            remove.dataset.armed = '1'
            remove.textContent = t('sideConfirmDelete')
            if (removeArmTimer !== null) clearTimeout(removeArmTimer)
            removeArmTimer = setTimeout(() => {
              removeArmTimer = null
              if (remove.isConnected) {
                remove.dataset.armed = ''
                remove.textContent = t('sideDeleteRender')
              }
            }, 3500)
            return
          }
          const targetName = entries[index]?.name
          if (!targetName) return
          remove.disabled = true
          try {
            await options.onDelete(targetName)
            const at = entries.findIndex((entry) => entry.name === targetName)
            if (at >= 0) entries.splice(at, 1)
            if (entries.length === 0) return close()
            index = Math.min(index, entries.length - 1)
            resetRemoveArm()
            paint()
          } catch (error) {
            flash(remove, `${t('failed')}：${error.message}`)
          } finally {
            remove.disabled = false
          }
        }, 'danger')
      : null

  const zoomOutBtn = button('−', () => setZoom(zoom <= 1.25 ? 1 : Number((zoom / 1.35).toFixed(2))))
  const zoomButton = button('1×', () => setZoom(zoom > 1 ? 1 : 2))
  const zoomInBtn = button('＋', () => setZoom(Math.min(5, Number((zoom * 1.35).toFixed(2)))))
  zoomButton.setAttribute('aria-label', t('sideViewerZoom'))
  acts.append(...[download, copy, load, edit, cover, remove, zoomOutBtn, zoomButton, zoomInBtn].filter(Boolean))

  panel.append(head, stage, strip, bar)
  root.append(panel)

  const clampPan = () => {
    if (zoom <= 1) {
      pan.x = 0
      pan.y = 0
      return
    }
    const stageW = stage.clientWidth || 640
    const stageH = stage.clientHeight || 480
    const imgW = img.offsetWidth || stageW * 0.75
    const imgH = img.offsetHeight || stageH * 0.85
    const maxX = Math.max(0, (imgW * zoom - stageW + 64) / 2)
    const maxY = Math.max(0, (imgH * zoom - stageH + 64) / 2)
    pan.x = Math.min(maxX, Math.max(-maxX, pan.x))
    pan.y = Math.min(maxY, Math.max(-maxY, pan.y))
  }

  const applyZoom = () => {
    clampPan()
    frame.style.transform = `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`
    if (zoom > 1) stage.dataset.zoomed = '1'
    else delete stage.dataset.zoomed
    zoomButton.textContent = zoom > 1 ? `${Number(zoom.toFixed(1))}×` : '1×'
  }

  const setZoom = (value, clientX, clientY) => {
    const prevZoom = zoom
    const nextZoom = Math.min(5, Math.max(1, Number(value) || 1))
    if (nextZoom === 1) {
      zoom = 1
      pan.x = 0
      pan.y = 0
    } else if (clientX !== undefined && clientY !== undefined && prevZoom !== nextZoom) {
      const rect = stage.getBoundingClientRect()
      const cx = clientX - (rect.left + rect.width / 2)
      const cy = clientY - (rect.top + rect.height / 2)
      const ratio = nextZoom / prevZoom
      pan.x = cx - (cx - pan.x) * ratio
      pan.y = cy - (cy - pan.y) * ratio
      zoom = nextZoom
    } else {
      zoom = nextZoom
    }
    applyZoom()
  }

  img.addEventListener('load', () => {
    if (zoom > 1) applyZoom()
  })

  const replay = (node, frames) => {
    node.style.animation = 'none'
    void node.offsetWidth
    node.style.animation = frames
  }

  const paintStrip = () => {
    strip.replaceChildren()
    if (entries.length < 2) {
      strip.hidden = true
      return
    }
    strip.hidden = false
    const from = Math.max(0, index - 6)
    const to = Math.min(entries.length, index + 7)
    for (let at = from; at < to; at += 1) {
      const entry = entries[at]
      const cell = document.createElement('button')
      cell.type = 'button'
      cell.className = 'nai-s-viewer-cell'
      cell.setAttribute('role', 'tab')
      cell.setAttribute('aria-selected', at === index ? 'true' : 'false')
      cell.title = entry.name
      const thumb = document.createElement('img')
      thumb.src = entry.src
      thumb.alt = ''
      thumb.loading = 'lazy'
      thumb.decoding = 'async'
      thumb.setAttribute(IMG_ATTR, '1')
      thumb.setAttribute('data-nai-kind', 'gallery')
      cell.append(thumb)
      cell.addEventListener('click', () => {
        if (at === index) return
        step(at - index)
      })
      strip.append(cell)
    }
    strip.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }

  const paint = (dir) => {
    resetRemoveArm()
    const entry = entries[index]
    const gallery = entry.kind === 'gallery'
    img.src = entry.src
    img.setAttribute('data-nai-name', entry.name)
    name.textContent = gallery ? `${index + 1} / ${entries.length} · ${entry.name}` : entry.name
    detail.textContent = gallery ? '' : t(`sideViewerKind${entry.kind === 'character' ? 'Character' : 'Artist'}`)
    meta = null
    prev.disabled = index === 0
    next.disabled = index === entries.length - 1
    copy.hidden = !gallery
    load.hidden = !gallery || typeof options.onLoad !== 'function'
    edit.hidden = !gallery || typeof options.onEdit !== 'function'
    if (cover) cover.hidden = !gallery
    if (remove) remove.hidden = !gallery
    setZoom(1)
    if (dir !== undefined) {
      replay(img, dir === 'next' ? 'nai-step-next .24s cubic-bezier(.16,1,.3,1)' : 'nai-step-prev .24s cubic-bezier(.16,1,.3,1)')
    }
    paintStrip()
    if (!gallery) return
    const wanted = entry.name
    api(`/file-meta?name=${encodeURIComponent(entry.name)}`)
      .then((body) => {
        if (entries[index]?.name !== wanted) return
        meta = body
        const request = body?.request ?? {}
        const row = (body?.files ?? []).find((item) => item.name === wanted) ?? {}
        detail.textContent = [
          row.seed ? `seed ${row.seed}` : null,
          request.width && request.height ? `${request.width}×${request.height}` : row.size,
          request.steps ? `${request.steps} steps` : null,
          request.model,
          request.artist ? `${t('artist')} ${request.artist}` : null
        ]
          .filter(Boolean)
          .join(' · ')
      })
      .catch(() => {})
  }
  const step = (delta, absolute) => {
    const target = absolute === undefined ? index + delta : absolute
    if (target < 0 || target >= entries.length || target === index) return
    index = target
    paint(delta >= 0 ? 'next' : 'prev')
  }
  const onKey = (event) => {
    const key = event.key
    if (key === 'Escape') {
      event.preventDefault()
      close()
    } else if (key === 'ArrowLeft') {
      event.preventDefault()
      step(-1)
    } else if (key === 'ArrowRight') {
      event.preventDefault()
      step(1)
    } else if (key === 'Home') {
      event.preventDefault()
      step(-1, 0)
    } else if (key === 'End') {
      event.preventDefault()
      step(1, entries.length - 1)
    } else if (key === '+' || key === '=') {
      event.preventDefault()
      setZoom(zoom * 1.25)
    } else if (key === '-' || key === '_') {
      event.preventDefault()
      setZoom(zoom / 1.25 <= 1.05 ? 1 : zoom / 1.25)
    } else if (key === '0') {
      event.preventDefault()
      setZoom(1)
    }
  }
  let closed = false
  function close(immediate) {
    if (closed) return
    closed = true
    if (activeViewerClose === close) activeViewerClose = null
    resetRemoveArm()
    document.removeEventListener('keydown', onKey, true)
    if (immediate === true) {
      root.remove()
      return
    }
    root.classList.add('is-closing')
    const done = () => {
      root.remove()
      if (opener && typeof opener.focus === 'function') opener.focus()
      if (entries[index]) options.onSelect?.(entries[index].name)
    }
    setTimeout(done, 130)
  }
  activeViewerClose = close
  prev.addEventListener('click', () => step(-1))
  next.addEventListener('click', () => step(1))

  // Smooth wheel zoom centered at cursor position.
  stage.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault()
      const factor = event.deltaY < 0 ? 1.2 : 1 / 1.2
      const target = zoom * factor
      setZoom(target < 1.06 ? 1 : target, event.clientX, event.clientY)
    },
    { passive: false }
  )

  // Drag-to-pan when zoomed; stationary click toggles 1× <-> 2× centered on click.
  stage.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    if (event.target !== stage && event.target !== frame && event.target !== img) return
    event.preventDefault()
    dragState = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: pan.x,
      originY: pan.y,
      moved: false
    }
    if (zoom > 1) {
      frame.dataset.dragging = '1'
      stage.dataset.dragging = '1'
    }
    try {
      stage.setPointerCapture(event.pointerId)
    } catch {
      // ignore synthetic events
    }
  })

  stage.addEventListener('pointermove', (event) => {
    if (!dragState || event.pointerId !== dragState.pointerId) return
    const dx = event.clientX - dragState.startX
    const dy = event.clientY - dragState.startY
    if (!dragState.moved && Math.hypot(dx, dy) >= 5) {
      dragState.moved = true
    }
    if (zoom > 1 && dragState.moved) {
      pan.x = dragState.originX + dx
      pan.y = dragState.originY + dy
      applyZoom()
    }
  })

  const finishDrag = (event) => {
    if (!dragState || (event && event.pointerId !== undefined && event.pointerId !== dragState.pointerId)) return
    const wasMoved = dragState.moved
    const clickX = event?.clientX
    const clickY = event?.clientY
    try {
      stage.releasePointerCapture(dragState.pointerId)
    } catch {
      // ignore
    }
    dragState = null
    delete frame.dataset.dragging
    delete stage.dataset.dragging
    if (!wasMoved && event?.type === 'pointerup') {
      setZoom(zoom > 1 ? 1 : 2, clickX, clickY)
    }
  }
  stage.addEventListener('pointerup', finishDrag)
  stage.addEventListener('pointercancel', finishDrag)

  root.addEventListener('pointerdown', (event) => {
    if (event.target === root) close()
  })

  document.addEventListener('keydown', onKey, true)
  document.body.append(root)
  paint()
  applyZoom()
  requestAnimationFrame(() => root.classList.add('is-open'))
  closeButton.focus()
}

module.exports = {
  openWbViewer
}
