/** Render the shared DOM card in an MCP App, without inspecting the host page. */
export function promptInput(args) {
  const { prompt, negative_prompt: negative, characters, width, height } = args || {}
  if (typeof prompt !== 'string' || (!prompt.trim() && !characters?.length)) return null
  const body = { prompt }
  if (typeof negative === 'string') body.negativePrompt = negative
  if (Number.isInteger(width) && width > 0) body.width = width
  if (Number.isInteger(height) && height > 0) body.height = height
  if (Array.isArray(characters) && characters.length) {
    if (characters.length > 6 || characters.some((row) => typeof row?.positive !== 'string' || !row.positive.trim())) return null
    body.caption = { base: prompt, characters: characters.map(({ positive, negative, center }) => {
      const row = { positive, negative: typeof negative === 'string' ? negative : '' }
      if (center != null) {
        if (![center.x, center.y].every((v) => Number.isFinite(v) && v >= 0 && v <= 1)) throw new Error('Invalid character center')
        row.center = { x: center.x, y: center.y }
      }
      return row
    }) }
  }
  return body
}

export function pastedPrompt(raw, parse) {
  const source = raw.trim().replace(/^```(?:nai|novelai|prompt|json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i, '$1').trim()
  const last = source.split('\n').at(-1).trim()
  if (/^\{\s*"/.test(last) || /^\{\s*"/.test(source)) {
    const args = JSON.parse(/^\{\s*"/.test(source) ? source : last)
    if (args.format === 'nai5-comic') return parse(source)
    const body = promptInput(args)
    return body ? { body } : null
  }
  const parsed = parse(source)
  return parsed.body.prompt ? parsed : null
}

/** Resolve only the requested members of a single local batch. No generation. */
export async function resolveCard(data, shared, t, signal) {
  const { api, appendBatch, renderName, parseChatPrompt } = shared
  const history = { items: [], grid: [], index: 0 }
  if (data.kind === 'prompt' || data.kind === 'paste') {
    const parsed = data.kind === 'paste' ? pastedPrompt(data.text, parseChatPrompt) : { body: promptInput(data.args) }
    if (!parsed?.body) throw new Error(t('chatEmpty'))
    return { parsed, history }
  }
  let names = data.names
  if (data.kind === 'latest') {
    const gallery = await api('/gallery?limit=20&offset=0', { signal })
    const rows = Array.isArray(gallery.files) ? gallery.files : []
    const newest = rows.find((row) => typeof row?.name === 'string' && renderName.test(row.name))
    if (!newest) throw new Error(t('galleryEmpty'))
    names = [newest.name]
  }
  if (!Array.isArray(names) || !names.length || !names.every((name) => typeof name === 'string' && renderName.test(name))) {
    throw new Error(t('chatMissing'))
  }
  const meta = await api(`/file-meta?name=${encodeURIComponent(names[0])}`, { signal })
  const files = (meta.files || []).filter((row) => renderName.test(row?.name) && (data.kind === 'latest' || names.includes(row.name)))
  if (!meta.request || !names.every((name) => files.some((row) => row.name === name))) throw new Error(t('chatMissing'))
  appendBatch(history, { request: meta.request, files }, {}, true)
  return { parsed: { body: history.items[0].input }, history }
}

export function studioCardComponents(React, shared, t) {
  const h = React.createElement
  function Card({ data, panelAction, onBusy }) {
    const mount = React.useRef(null)
    const [error, setError] = React.useState('')
    const [loading, setLoading] = React.useState(false)
    React.useEffect(() => {
      if (!data) return
      const controller = new AbortController()
      const { signal } = controller
      let card, observer
      setError('')
      setLoading(true)
      Promise.all([
        resolveCard(data, shared, t, signal),
        shared.api('/status', { signal })
      ]).then(([options, status]) => {
        if (signal.aborted) return
        shared.setChatDefaults(status)
        card = shared.createCard({ ...options, t, panelAction })
        mount.current.append(card.root)
        if (onBusy) {
          observer = new MutationObserver(() => onBusy(card.isBusy()))
          observer.observe(card.root, { attributes: true, attributeFilter: ['aria-busy'] })
        }
      }).catch((err) => {
        if (!signal.aborted) setError(err instanceof SyntaxError ? t('sideJsonBad') : err.message || t('failed'))
      }).finally(() => { if (!signal.aborted) setLoading(false) })
      return () => { controller.abort(); observer?.disconnect(); card?.dispose(); onBusy?.(false) }
    }, [data, panelAction, onBusy])
    return h(React.Fragment, null,
      error ? h('div', { className: 'nai-ag-note', role: 'alert' }, error) : null,
      loading ? h('div', { className: 'nai-ag-note', role: 'status' }, t('loading')) : null,
      h('div', { ref: mount }))
  }

  // Standalone/sidebar fallback: retain recent cards while the user switches
  // between the panel and the editor. Nothing runs on paste or on app launch.
  function Shelf() {
    const [text, setText] = React.useState('')
    const [data, setData] = React.useState(null)
    const [busy, setBusy] = React.useState(false)
    return h('details', { className: 'nai-ag-cards' },
      h('summary', null, t('agCards')),
      h('label', { className: 'nai-s-field' }, h('span', { className: 'nai-s-label' }, t('agPaste')),
        h('textarea', { className: 'nai-s-in nai-s-mono', rows: 3, spellCheck: false, value: text,
          placeholder: 'Prompt: …\nNegative prompt: …', onChange: (event) => setText(event.target.value) })),
      h('div', { className: 'nai-s-row' },
        h('button', { type: 'button', className: 'nai-s-btn', disabled: busy || !text.trim(), onClick: () => setData({ kind: 'paste', text }) }, t('agPreview')),
        h('button', { type: 'button', className: 'nai-s-btn', disabled: busy, onClick: () => setData({ kind: 'latest' }) }, t('agLatest'))),
      h(Card, { data, onBusy: setBusy }))
  }
  return { Card, Shelf }
}
