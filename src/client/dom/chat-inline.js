/** Match generated Markdown even if DSH has rewritten a path into an attachment.
 * Require a plugin marker or a local gallery path AND a matching saved sidecar. */
const { api } = require('../api.js')
const { appendBatch } = require('./chat-model.js')
const { createCard } = require('./chat-card.js')
const { RENDER_NAME, inlineName } = require('./image-menu.js')

function historyFor(node, key) {
  const owner = node.closest('[data-message-id], [data-turn-id], [data-message-key]')
  const id = owner && (owner.getAttribute('data-message-id') || owner.getAttribute('data-message-key') || owner.getAttribute('data-turn-id'))
  if (!id) {
    const known = local.get(node)
    if (known?.key === key) return known.history
    const history = { items: [], index: 0, grid: [] }
    local.set(node, { key, history })
    return history
  }
  const session = node.closest('[data-session-id]')?.getAttribute('data-session-id') || window.location?.pathname || ''
  const position = Array.from(owner.querySelectorAll(node.tagName === 'PRE' ? 'pre' : 'img:not([data-nai-imagegen-image])')).indexOf(node)
  const identity = JSON.stringify([session, id, position, key])
  const history = saved.get(identity) || { items: [], index: 0, grid: [] }
  saved.delete(identity)
  saved.set(identity, history)
  // Evict oldest empty streaming entries before ever evicting a completed render history.
  while (saved.size > 100) {
    let victim = null
    for (const [k, v] of saved) {
      if (k !== identity && (!v.items || v.items.length === 0)) { victim = k; break }
    }
    saved.delete(victim ?? saved.keys().next().value)
  }
  return history
}
const saved = new Map()
const local = new WeakMap()

// A rendered image is sometimes the only child of a Markdown download link.
// Keep React's original tree intact and never put buttons inside that link.
function imageAnchor(image) {
  const link = image.closest('a,button')
  return link && link.querySelectorAll('img').length === 1 && !link.textContent.trim() ? link : image
}
function inlineScanner(t) {
  const live = new Map()
  let stopped = false
  function remove(record) {
    if (live.get(record.image) !== record) return
    live.delete(record.image)
    record.card?.dispose()
    record.anchor.removeAttribute('data-nai-chat-source')
    if (record.members) for (const other of record.members) if (other !== record) remove(other)
  }
  async function enhance(record) {
    const { name, image, anchor } = record
    try {
      const meta = await api(`/file-meta?name=${encodeURIComponent(name)}`)
      if (stopped || record.owner || live.get(image) !== record || !image.isConnected || !meta?.request || !Array.isArray(meta.files)) return
      if (!meta.files.some((f) => f.name === name)) return
      // Group siblings only if the message actually contains these members.
      const scope = image.closest('[data-message-id], [data-turn-id], [data-message-key]') || image.closest('p, figure') || anchor.parentElement
      if (!scope) return
      const names = new Set(meta.files.map((file) => file.name).filter((file) => RENDER_NAME.test(file)))
      const members = Array.from(scope.querySelectorAll('img')).map((node) => live.get(node))
        .filter((r) => r && names.has(r.name))
      const owner = members[0]
      if (!owner) return
      if (owner !== record) {
        // Streaming Markdown may mount the second image after the first card.
        if (owner.card && !record.owner && !owner.card.isBusy()) {
          owner.members.push(record)
          owner.card.include(meta, name)
          record.owner = owner
          anchor.setAttribute('data-nai-chat-source', '1')
        }
        return
      }
      const seenFiles = new Set()
      const files = []
      for (const r of members) {
        if (seenFiles.has(r.name)) continue
        const found = meta.files.find((f) => f.name === r.name)
        if (found) {
          seenFiles.add(r.name)
          files.push(found)
        }
      }
      const history = historyFor(image, `image:${name}`)
      const missing = files.filter((f) => !history.items.some((item) => item.file.name === f.name))
      if (missing.length) appendBatch(history, { request: meta.request, files: missing }, {}, true)
      const card = createCard({ parsed: { body: history.items[0].input }, history, t })
      record.card = card
      record.members = members
      anchor.after(card.root)
      for (const member of members) {
        member.owner = record
        member.anchor.setAttribute('data-nai-chat-source', '1')
      }
    } catch { /* Missing/deleted sidecar or unsupported markup: leave the original in place. */ }
  }
  function scan() {
    for (const [image, record] of live) {
      if (!image.isConnected || inlineName(image) !== record.name || (record.card && !record.card.root.isConnected)) remove(record.owner || record)
    }
    for (const image of document.querySelectorAll('img:not([data-nai-imagegen-image])')) {
      if (live.has(image) || image.closest('[data-nai-imagegen-ours], .nai-s, [data-nai-viewer], [contenteditable=true], [data-role=user], [data-message-role=user]')) continue
      const name = inlineName(image)
      if (!name) continue
      const anchor = imageAnchor(image)
      const record = { image, name, anchor }
      live.set(image, record)
      void enhance(record)
    }
  }
  return { scan, dispose() { stopped = true; for (const record of live.values()) remove(record) } }
}
module.exports = { historyFor, inlineScanner }
