/**
 * Unified DESIGN.md-styled Source & Gallery picker modals (dark/light isomorphic).
 */
const React = require('react')
const h = React.createElement
const { API } = require('../api.js')

function SourcePickerModal({ open, sources, sourceName, sourceTotal, moreLoading, onPick, onLoadMore, onClose, t }) {
  if (!open) return null
  return h(
    'div',
    {
      className: 'nai-s nai-s-modal-backdrop',
      role: 'dialog',
      'aria-modal': 'true',
      onClick: onClose
    },
    h(
      'div',
      { className: 'nai-s-modal', onClick: (event) => event.stopPropagation() },
      h(
        'div',
        { className: 'nai-s-modal-head' },
        h('strong', null, t('i2iPickerTitle')),
        h('span', { className: 'nai-s-hint', style: { flex: 1 } }, t('i2iPickerHint')),
        h(
          'button',
          {
            type: 'button',
            className: 'nai-s-btn',
            'data-size': 's',
            onClick: onLoadMore,
            disabled: moreLoading || sources.length >= sourceTotal
          },
          `${t('loadMore')} (${sources.length}/${sourceTotal})`
        ),
        h('button', { type: 'button', className: 'nai-s-btn', 'data-size': 's', onClick: onClose }, t('i2iClose'))
      ),
      sources.length === 0
        ? h('div', { className: 'nai-s-empty', style: { margin: 12 } }, t('i2iNoSources'))
        : h(
            'div',
            { className: 'nai-s-modal-grid' },
            sources.map((file) =>
              h(
                'button',
                {
                  key: file.name,
                  type: 'button',
                  className: 'nai-s-modal-card',
                  'data-selected': file.name === sourceName ? '1' : undefined,
                  onClick: () => onPick(file.name)
                },
                h('img', { src: `${API}/source-file?name=${encodeURIComponent(file.name)}`, alt: file.name, loading: 'lazy' }),
                h('div', { className: 'nai-s-modal-card-name nai-s-mono' }, `${file.name} (${Math.round((file.bytes || 0) / 1024)}KB)`)
              )
            )
          )
    )
  )
}

function GalleryPickerModal({ open, shots, selectedName, total, moreLoading, onPick, onLoadMore, onClose, t }) {
  if (!open) return null
  return h(
    'div',
    {
      className: 'nai-s nai-s-modal-backdrop',
      role: 'dialog',
      'aria-modal': 'true',
      onClick: onClose
    },
    h(
      'div',
      { className: 'nai-s-modal', onClick: (event) => event.stopPropagation() },
      h(
        'div',
        { className: 'nai-s-modal-head' },
        h('strong', null, t('inpaintPick')),
        h('span', { className: 'nai-s-hint', style: { flex: 1 } }, t('inpaintPickHint')),
        h(
          'button',
          {
            type: 'button',
            className: 'nai-s-btn',
            'data-size': 's',
            onClick: onLoadMore,
            disabled: moreLoading || shots.length >= total
          },
          `${t('loadMore')} (${shots.length}/${total})`
        ),
        h('button', { type: 'button', className: 'nai-s-btn', 'data-size': 's', onClick: onClose }, t('i2iClose'))
      ),
      shots.length === 0
        ? h('div', { className: 'nai-s-empty', style: { margin: 12 } }, t('galleryEmpty'))
        : h(
            'div',
            { className: 'nai-s-modal-grid' },
            shots.map((file) =>
              h(
                'button',
                {
                  key: file.name,
                  type: 'button',
                  className: 'nai-s-modal-card',
                  'data-selected': file.name === selectedName ? '1' : undefined,
                  onClick: () => onPick(file.name)
                },
                h('img', { src: `${API}/file?name=${encodeURIComponent(file.name)}&preview=1`, alt: file.name, loading: 'lazy' }),
                h('div', { className: 'nai-s-modal-card-name nai-s-mono' }, file.name)
              )
            )
          )
    )
  )
}

module.exports = { SourcePickerModal, GalleryPickerModal }
