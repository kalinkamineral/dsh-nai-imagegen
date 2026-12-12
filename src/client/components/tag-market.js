/** Local tags only. The panel owns import/export, the live tab and caption carets. */
const React = require('react')
const h = React.createElement
const {
  buildMarketIndex, marketScope, searchMarket, marketPage,
  readMarketRecent, resolveMarketRecent, rememberMarketTag
} = require('../utils/tag-market.js')

// Keep short sets one click away. A long imported taxonomy should not push the
// results off the sidebar or recreate thousands of controls on caption edits.
function MarketFilter({ label, all, total, options, chosen, onPick }) {
  const choices = React.useMemo(() => [
    { id: '', name: all, count: total },
    ...Array.from(options, ([id, group]) => ({ id, name: group.name, count: group.rows.length }))
  ], [all, total, options])
  const menu = React.useMemo(() => {
    if (choices.length <= 6 && choices.every((choice) => choice.name.length <= 10)) return null
    return choices.map(({ id, name, count }) =>
      h('option', { key: id, value: id }, `${id ? '' : `${label}: `}${name} (${count})`)
    )
  }, [choices, label])
  if (menu) {
    return h('select', {
      className: 'nai-s-in', 'aria-label': label, value: chosen,
      onChange: (event) => onPick(event.target.value)
    }, menu)
  }
  return h('div', { className: 'nai-s-market-tabs', role: 'group', 'aria-label': label },
    choices.map(({ id, name, count }) => h('button', {
      key: id, type: 'button', className: 'nai-s-chip',
      'aria-pressed': chosen === id ? 'true' : 'false', onClick: () => onPick(id)
    }, name, h('span', { className: 'nai-s-chip-n' }, count)))
  )
}

// Key this component by filter, and the scrollable grid by page. Switching
// either starts at the top without moving the caret in the search input.
function MarketResults({ rows, tagInCaption, onToggle, t }) {
  const [requested, setRequested] = React.useState(1)
  const { page, pages, items } = marketPage(rows, requested)
  const pageOptions = React.useMemo(() => Array.from({ length: pages }, (_, i) =>
    h('option', { key: i, value: i + 1 }, `${i + 1} / ${pages}`)
  ), [pages])
  if (!items.length) return h('div', { className: 'nai-s-empty' }, t('sideNoHits'))
  return h(React.Fragment, null,
    pages > 1 ? h('div', { className: 'nai-s-row' },
      h('button', {
        type: 'button', className: 'nai-s-btn', 'data-size': 's',
        disabled: page <= 1, onClick: () => setRequested(page - 1)
      }, t('sideMarketPrev')),
      h('select', {
        className: 'nai-s-in nai-s-adder nai-s-mono', value: page, 'aria-label': t('sideMarketPage'),
        onChange: (event) => setRequested(Number(event.target.value))
      }, pageOptions),
      h('button', {
        type: 'button', className: 'nai-s-btn', 'data-size': 's',
        disabled: page >= pages, onClick: () => setRequested(page + 1)
      }, t('sideMarketNext'))
    ) : null,
    h('div', { className: 'nai-s-market-grid', key: page },
      items.map((row) => {
        const selected = tagInCaption(row.tag)
        return h('button', {
          key: row.id, type: 'button', className: 'nai-s-tag',
          title: `${row.path.join(' · ')}\n${row.value}`,
          'aria-pressed': selected ? 'true' : 'false',
          onMouseDown: (event) => event.preventDefault(),
          onClick: () => onToggle(row, selected)
        }, h('b', null, row.leaf), h('i', null, row.tag))
      })
    )
  )
}

function LocalTagMarket({
  catalog, marketPath, setMarketPath, marketLib, setMarketLib,
  marketQuery, setMarketQuery, tagInCaption, toggleTag, t
}) {
  const [records, setRecords] = React.useState(readMarketRecent)
  const [recentOnly, setRecentOnly] = React.useState(false)
  const index = React.useMemo(() => buildMarketIndex(catalog), [catalog])
  const scope = React.useMemo(() => marketScope(index, marketLib, marketPath), [index, marketLib, marketPath])
  const recent = React.useMemo(() => resolveMarketRecent(index, records), [index, records])
  const showRecent = recentOnly && recent.length > 0
  const pool = React.useMemo(() => {
    if (!showRecent) return scope.rows
    return recent.filter((row) => (!scope.libraryId || row.libraryId === scope.libraryId) &&
      scope.path.every((part, depth) => depth < row.path.length - 1 && row.path[depth] === part))
  }, [scope, showRecent, recent])
  const rows = React.useMemo(() => searchMarket(pool, marketQuery), [pool, marketQuery])
  const onToggle = (row, selected) => {
    toggleTag(row.tag)
    if (!selected) setRecords(rememberMarketTag(row, recent))
  }
  const reset = () => {
    setMarketQuery('')
    setMarketLib('')
    setMarketPath([])
    setRecentOnly(false)
  }
  const filtered = showRecent || scope.libraryId || scope.path.length || marketQuery
  const all = t('sideAllLibs')
  return h('div', { className: 'nai-s-market' },
    h('input', {
      className: 'nai-s-in', type: 'search', 'aria-label': t('sideMarketSearch'),
      placeholder: t('sideMarketSearch'), value: marketQuery,
      onChange: (event) => setMarketQuery(event.target.value)
    }),
    index.libraries.size > 1 ? h(MarketFilter, {
      label: t('sideMarketLibrary'), all, total: index.all.rows.length,
      options: index.libraries, chosen: scope.libraryId,
      onPick: (id) => { setMarketLib(id); setMarketPath([]) }
    }) : null,
    scope.levels.map(({ options, chosen, total }, depth) => h(MarketFilter, {
      key: depth, label: `${t('sideMarketCategory')} ${depth + 1}`, all, total, options, chosen,
      onPick: (name) => {
        const parent = scope.path.slice(0, depth)
        setMarketPath(name ? [...parent, name] : parent)
      }
    })),
    h('div', { className: 'nai-s-row' },
      h('span', { className: 'nai-s-hint nai-s-sp', role: 'status', 'aria-atomic': 'true' },
        t('sideHits'), ' ', h('span', { className: 'nai-s-mono' }, rows.length)),
      h('button', {
        type: 'button', className: 'nai-s-btn', 'data-size': 's', disabled: !recent.length,
        'aria-pressed': showRecent ? 'true' : 'false', onClick: () => setRecentOnly(!showRecent)
      }, t('sideMarketRecent')),
      filtered ? h('button', {
        type: 'button', className: 'nai-s-btn', 'data-size': 's', 'data-kind': 'ghost', onClick: reset
      }, t('sideMarketReset')) : null
    ),
    h(MarketResults, {
      key: JSON.stringify([scope.libraryId, scope.path, marketQuery, showRecent]), rows, tagInCaption, onToggle, t
    }),
    h('p', { className: 'nai-s-hint' }, t('sideMarketHint'))
  )
}

module.exports = { LocalTagMarket }
