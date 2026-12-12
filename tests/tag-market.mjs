/** Run with `node tests/tag-market.mjs`. No bundle, host, network or real storage. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileFunction } from 'node:vm'

// The project is ESM; the browser modules are CommonJS inside the client loader.
const storage = {
  data: '',
  getItem() { return this.data },
  setItem(key, value) { this.data = value }
}
function load(file, dependencies = {}) {
  const source = readFileSync(new URL(`../src/client/${file}.js`, import.meta.url), 'utf8')
  const mod = { exports: {} }
  compileFunction(source, ['module', 'require', 'localStorage'], { filename: file })(mod, (key) => {
    assert.ok(Object.hasOwn(dependencies, key), `unexpected dependency: ${key}`)
    return dependencies[key]
  }, storage)
  return mod.exports
}
const utils = load('utils/tag-market')
const {
  MARKET_PAGE_SIZE, RECENT_LIMIT, buildMarketIndex, cleanMarketTag, marketScope,
  searchMarket, marketPage, readMarketRecent, resolveMarketRecent, rememberMarketTag
} = utils
const entry = (id, key, value, libraryId = 'a') => ({ id, key, value, libraryId })
const catalog = {
  libraries: [{ id: 'a', name: '外观' }, { id: 'b', name: '服装' }],
  entries: [
    entry('category', '蓝发·饰品', 'clip'),
    entry('partial', '人物·头发·浅蓝发', 'light blue hair'),
    entry('prefix', '人物·头发·蓝发夹', 'blue_hair_clip'),
    entry('exact', '人物·头发·蓝发', '> 示例\r\n\r\n> title\r\nblue_hair'),
    entry('eyes', '人物：眼睛：蓝眼', 'blue_eyes'),
    entry('leaf', '人物·头发', 'hair'),
    entry('other', '人物·假发·蓝发', 'Blue Hair', 'b')
  ]
}
const ids = (rows) => rows.map((row) => row.id)
const before = structuredClone(catalog)
const index = buildMarketIndex(catalog)
const all = index.all.rows
const find = (q) => ids(searchMarket(all, q))
assert.deepEqual(catalog, before, 'indexing must not mutate the API response')
assert.equal(cleanMarketTag(null), '')
assert.equal(cleanMarketTag(' > single line '), '> single line')
assert.equal(cleanMarketTag(' > note\n\n> title\n  red,\nblue  '), 'red,\nblue')
assert.equal(cleanMarketTag('> note\n> only'), '> note\n> only')
assert.equal(index.byId.get('exact').tag, 'blue_hair')
assert.equal(searchMarket(all, '  '), all)
assert.deepEqual(find('蓝发'), ['exact', 'other', 'prefix', 'partial', 'category'])
assert.deepEqual(find('ＢＬＵＥ__Hair'), ['exact', 'other', 'prefix', 'partial'])
assert.deepEqual(find('  blue   HAIR '), find('blue_hair'))
assert.deepEqual(find('眼睛，blue'), ['eyes'])
assert.deepEqual(find('eyes  外观 蓝'), ['eyes'])
assert.deepEqual(find('蓝发 title'), ['exact'], 'template title is still searchable')
assert.deepEqual(find('蓝发 unmatched'), [])
assert.deepEqual(find('[.*'), [], 'query is literal, not a regular expression')
assert.deepEqual(buildMarketIndex(null).all.rows, [])
assert.deepEqual(buildMarketIndex({ entries: [null, {}, ...catalog.entries] }).all.rows.length, all.length)

const scope = marketScope(index, 'a', ['人物', '头发'])
assert.deepEqual(ids(scope.rows), ['partial', 'prefix', 'exact'], 'do not include a same-named leaf')
assert.deepEqual(ids(searchMarket(scope.rows, 'hair blue')), ['partial', 'prefix', 'exact'])
assert.deepEqual(scope.levels.map((level) => level.total), [6, 5])
assert.deepEqual(marketScope(index, 'b', ['人物', '头发']).path, ['人物'])
assert.equal(marketScope(index, 'gone', ['stale']).rows, all, 'no forced first category')
assert.deepEqual(ids(marketScope(index, '', ['人物', '眼睛']).rows), ['eyes'])

const large = {
  libraries: catalog.libraries,
  entries: Array.from({ length: 731 }, (_, n) => entry(`t${n}`, `颜色·色号${n}`, `tone_${n}`))
}
const bigIndex = buildMarketIndex(large)
const largeRows = searchMarket(bigIndex.all.rows, 'tone')
const { pages, items } = marketPage(largeRows, -5)
assert.equal(items.length, MARKET_PAGE_SIZE)
assert.equal(marketPage(largeRows, Infinity).page, pages)
assert.deepEqual(marketPage([], 10), { page: 1, pages: 1, items: [] })
assert.deepEqual(Array.from({ length: pages }, (_, i) => ids(marketPage(largeRows, i + 1).items)).flat(), ids(large.entries))
assert.equal(searchMarket(largeRows, 'tone 730')[0].id, 't730', 'rank beyond both legacy truncation limits')

storage.data = 'bad json'
assert.deepEqual(readMarketRecent(), [])
storage.data = '{"not":"an array"}'
assert.deepEqual(readMarketRecent(), [])
const recent = () => resolveMarketRecent(bigIndex, readMarketRecent())
for (const row of largeRows.slice(0, RECENT_LIMIT + 3)) rememberMarketTag(row, recent())
assert.equal(recent().length, RECENT_LIMIT)
assert.ok(!ids(recent()).includes('t0'))
rememberMarketTag(largeRows[3], recent())
assert.equal(recent()[0].id, 't3')
assert.equal(new Set(ids(recent())).size, RECENT_LIMIT)
assert.ok(!storage.data.includes('tone_'), 'do not persist tag content')
const replacement = buildMarketIndex({ entries: [entry('t3', '另一条目', 'changed')] })
assert.deepEqual(resolveMarketRecent(replacement, readMarketRecent()), [], 'ignore stale and reused ids')
const savedStorage = { ...storage }
storage.getItem = storage.setItem = () => { throw Error('private mode') }
assert.deepEqual(readMarketRecent(), [])
assert.deepEqual(ids(resolveMarketRecent(index, rememberMarketTag(all[0], []))), ['category'])
Object.assign(storage, savedStorage, { data: '' })

// Single-render React stand-in: smoke-check the public prop contract and DOM
// event handlers, without invoking the plugin or the user's browser profile.
const React = {
  Fragment: Symbol('Fragment'),
  createElement(type, props, ...children) {
    return typeof type === 'function' ? type(props) : { type, props: props || {}, children: children.flat() }
  },
  useMemo: (fn) => fn(),
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}]
}
const { LocalTagMarket } = load('components/tag-market', { react: React, '../utils/tag-market.js': utils })
let toggled = '', checks = 0
const props = {
  catalog, marketLib: '', marketPath: [], marketQuery: '示例', t: (key) => key === 'sideAllLibs' ? '全部' : key,
  setMarketLib: (value) => { props.marketLib = value },
  setMarketPath: (value) => { props.marketPath = value },
  setMarketQuery: (value) => { props.marketQuery = value },
  tagInCaption: (tag) => { checks += 1; return tag === toggled },
  toggleTag: (tag) => { toggled = tag }
}
function render(values) {
  const nodes = []
  function visit(node) {
    if (!node?.props) return
    nodes.push(node)
    node.children.forEach(visit)
  }
  visit(LocalTagMarket(values))
  return nodes
}
const nodes = render(props)
const tagButton = (node) => node.props.className === 'nai-s-tag'
const button = nodes.find(tagButton)
assert.equal(button.props['aria-pressed'], 'false')
let prevented = false
button.props.onMouseDown({ preventDefault() { prevented = true } })
assert.ok(prevented, 'keep focus in the last caption field')
button.props.onClick()
assert.equal(toggled, 'blue_hair')
assert.equal(render(props).find(tagButton).props['aria-pressed'], 'true')
assert.deepEqual(ids(resolveMarketRecent(index, readMarketRecent())), ['exact'])
nodes.find((node) => node.type === 'input').props.onChange({ target: { value: 'blue' } })
nodes.find((node) => node.children[0] === '人物').props.onClick()
assert.deepEqual(props.marketPath, ['人物'])
nodes.find((node) => node.children[0] === '服装').props.onClick()
assert.equal(props.marketLib, 'b')
assert.deepEqual(props.marketPath, [])
assert.equal(props.marketQuery, 'blue')
render(props).find((node) => node.children[0] === 'sideMarketReset').props.onClick()
assert.deepEqual([props.marketLib, props.marketPath, props.marketQuery], ['', [], ''])
checks = 0
const largeView = render({ ...props, catalog: large })
assert.equal(checks, MARKET_PAGE_SIZE, 'check caption selection only for this page')
assert.equal(largeView.filter(tagButton).length, MARKET_PAGE_SIZE)
assert.equal(largeView.find((node) => node.props['aria-label'] === 'sideMarketPage').children.length, pages)
assert.equal(largeView.find((node) => node.children[0] === 'sideMarketPrev').props.disabled, true)
assert.equal(largeView.find((node) => node.children[0] === 'sideMarketNext').props.disabled, false)
assert.ok(render({ ...props, marketQuery: 'no hits' }).some((node) => node.props.className === 'nai-s-empty'))
console.log('tag-market: search, categories, pagination, recents and component checks passed')
