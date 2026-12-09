/**
 * Session Timeline: tracks renders made during the current workbench session,
 * showing prompt/seed/size diff against the current editor with 1-click rollback.
 */
const React = require('react')
const h = React.createElement
const { API } = require('../api.js')

function promptDiffSummary(entryPrompt, currentPrompt) {
  const a = new Set(String(entryPrompt ?? '').split(',').map((s) => s.trim()).filter(Boolean))
  const b = new Set(String(currentPrompt ?? '').split(',').map((s) => s.trim()).filter(Boolean))
  let added = 0
  let removed = 0
  for (const tag of b) if (!a.has(tag)) added += 1
  for (const tag of a) if (!b.has(tag)) removed += 1
  if (added === 0 && removed === 0) return ''
  return [added > 0 ? `+${added}` : '', removed > 0 ? `-${removed}` : ''].filter(Boolean).join(' / ')
}

function SessionTimeline({ items, currentPrompt, onRestore, onView, onClear, t }) {
  if (!Array.isArray(items) || items.length === 0) return null
  return h(
    'div',
    { className: 'nai-s-timeline' },
    h(
      'div',
      { className: 'nai-s-timeline-head' },
      h('strong', null, t('timelineTitle')),
      h('span', { className: 'nai-s-mono nai-s-hint' }, String(items.length)),
      h('span', { className: 'nai-s-sp' }),
      h('button', { type: 'button', className: 'nai-s-btn', 'data-kind': 'ghost', 'data-size': 's', onClick: onClear }, t('sideClear'))
    ),
    h(
      'div',
      { className: 'nai-s-timeline-list' },
      items.map((item) => {
        const diff = promptDiffSummary(item.prompt, currentPrompt)
        return h(
          'div',
          { key: item.id, className: 'nai-s-tl-item' },
          h(
            'button',
            {
              type: 'button',
              className: 'nai-s-tl-thumb',
              title: item.fileName,
              onClick: () => onView(item.fileName)
            },
            h('img', { src: `${API}/file?name=${encodeURIComponent(item.fileName)}&preview=1`, alt: '', loading: 'lazy' })
          ),
          h(
            'div',
            { className: 'nai-s-tl-body' },
            h(
              'div',
              { className: 'nai-s-tl-meta nai-s-mono' },
              [item.size, item.seed ? `#${item.seed}` : null, item.time].filter(Boolean).join(' · '),
              diff ? h('span', { className: 'nai-s-tl-diff' }, diff) : null
            ),
            h('div', { className: 'nai-s-tl-prompt', title: item.prompt }, item.prompt || '—')
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'nai-s-btn',
              'data-kind': 'ghost',
              'data-size': 's',
              title: t('timelineRestoreHint'),
              onClick: () => onRestore(item)
            },
            t('timelineRestore')
          )
        )
      })
    )
  )
}

module.exports = { SessionTimeline }
