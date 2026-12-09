/**
 * Wide-screen inline Gallery Inspector drawer: inspect full image, sidecar/PNG
 * metadata, prompt, seed, and trigger Load / Replay / Edit / Delete without
 * leaving the gallery grid.
 */
const React = require('react')
const h = React.createElement
const { API, api } = require('../api.js')
const { IMG_ATTR, copyTextToClipboard } = require('../dom/image-menu.js')
const { formatBytes } = require('../utils/workbench.js')

function GalleryInspector({ file, folders = [], onAssignFolder, onOpenViewer, onEdit, onLoadMeta, onDelete, onCover, canCover, confirmKey, confirmThen, onToast, t }) {
  const [meta, setMeta] = React.useState(null)
  const [loading, setLoading] = React.useState(false)

  React.useEffect(() => {
    if (!file?.name) {
      setMeta(null)
      return undefined
    }
    let alive = true
    setLoading(true)
    api(`/file-meta?name=${encodeURIComponent(file.name)}`)
      .then((body) => {
        if (alive) setMeta(body)
      })
      .catch(() => {
        if (alive) setMeta(null)
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [file?.name])

  if (!file) {
    return h('div', { className: 'nai-s-inspector nai-s-inspector-empty' }, h('div', { className: 'nai-s-empty' }, t('inspectorEmpty')))
  }

  const src = `${API}/file?name=${encodeURIComponent(file.name)}&preview=1`
  const request = meta?.request ?? {}
  const fileRow = (meta?.files ?? []).find((r) => r.name === file.name) ?? {}
  const promptText = String(request.userPrompt ?? request.prompt ?? '')

  return h(
    'aside',
    { className: 'nai-s-inspector' },
    h(
      'div',
      { className: 'nai-s-inspector-art' },
      h('img', {
        src,
        alt: file.name,
        [IMG_ATTR]: '1',
        'data-nai-name': file.name,
        'data-nai-kind': 'gallery',
        onClick: () => onOpenViewer(file.name)
      }),
      h(
        'button',
        {
          type: 'button',
          className: 'nai-s-inspector-zoom',
          title: t('sideViewerZoom'),
          onClick: () => onOpenViewer(file.name)
        },
        '⤢'
      )
    ),
    h('div', { className: 'nai-s-inspector-name nai-s-mono', title: file.name }, file.name),
    folders.length > 0 && typeof onAssignFolder === 'function'
      ? h(
          'label',
          { className: 'nai-s-row', style: { gap: 6 } },
          h('span', { className: 'nai-s-label' }, t('folderAssignLabel')),
          h(
            'select',
            {
              className: 'nai-s-in',
              style: { flex: 1, width: 'auto', height: 26 },
              value: file.folderId ?? '',
              onChange: (event) => onAssignFolder(file.name, event.target.value)
            },
            h('option', { value: '' }, t('folderUnfiled')),
            folders.map((folder) => h('option', { key: folder.id, value: folder.id }, folder.name))
          )
        )
      : null,
    h(
      'div',
      { className: 'nai-s-pills' },
      file.bytes ? h('span', { className: 'nai-s-pill nai-s-mono' }, formatBytes(file.bytes)) : null,
      request.width && request.height ? h('span', { className: 'nai-s-pill nai-s-mono' }, `${request.width}×${request.height}`) : null,
      fileRow.seed ? h('span', { className: 'nai-s-pill nai-s-mono' }, `seed ${fileRow.seed}`) : null,
      request.steps ? h('span', { className: 'nai-s-pill nai-s-mono' }, `${request.steps} steps`) : null,
      request.model ? h('span', { className: 'nai-s-pill nai-s-mono' }, request.model) : null
    ),
    loading
      ? h('p', { className: 'nai-s-hint' }, t('loading'))
      : promptText !== ''
        ? h(
            'div',
            { className: 'nai-s-reader-field' },
            h('span', null, t('sideCaption')),
            h('pre', { className: 'nai-s-reader-val' }, promptText)
          )
        : h('p', { className: 'nai-s-hint' }, t('sideViewerNoMeta')),
    h(
      'div',
      { className: 'nai-s-row' },
      meta
        ? h('button', { type: 'button', className: 'nai-s-btn', 'data-kind': 'primary', 'data-size': 's', onClick: () => onLoadMeta(meta, file.name) }, t('sideViewerLoad'))
        : null,
      h('button', { type: 'button', className: 'nai-s-btn', 'data-size': 's', onClick: () => onEdit(file.name) }, t('sideEditThis')),
      promptText !== ''
        ? h(
            'button',
            {
              type: 'button',
              className: 'nai-s-btn',
              'data-kind': 'ghost',
              'data-size': 's',
              onClick: () =>
                copyTextToClipboard(promptText)
                  .then(() => onToast?.(t('sideCopied')))
                  .catch(() => onToast?.(t('failed'), 'bad'))
            },
            t('sideViewerCopy')
          )
        : null,
      canCover && typeof onCover === 'function'
        ? h('button', { type: 'button', className: 'nai-s-btn', 'data-kind': 'ghost', 'data-size': 's', onClick: () => onCover(file.name) }, t('sideViewerCover'))
        : null,
      h('span', { className: 'nai-s-sp' }),
      h(
        'button',
        {
          type: 'button',
          className: 'nai-s-btn',
          'data-kind': 'danger',
          'data-size': 's',
          onClick: () => confirmThen(`insp:${file.name}`, () => onDelete(file.name))
        },
        confirmKey === `insp:${file.name}` ? t('sideConfirmDelete') : t('sideDeleteRender')
      )
    )
  )
}

module.exports = { GalleryInspector }
