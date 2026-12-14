/** Run offline with `node tests/artist-extract.mjs`. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileFunction } from 'node:vm'

function load(file, deps = {}) {
  const source = readFileSync(new URL(`../src/client/${file}.js`, import.meta.url), 'utf8')
  const mod = { exports: {} }
  compileFunction(source, ['module', 'require'], { filename: file })(mod, (key) => {
    assert.ok(Object.hasOwn(deps, key), `unexpected dependency: ${key}`)
    return deps[key]
  })
  return mod.exports
}
const { artistTags, selectionText } = load('utils/artist-tags')
const text = '1.2::artist:ink, artist:mint::, watercolor, year 2024, masterpiece, starry sky, by the window, artist:unknown, {{artist:雪}}, [line_art]'
const tags = artistTags(text)
assert.deepEqual(tags.map((tag) => tag.kind), ['artist', 'artist', 'style', 'year', 'quality', 'other', 'other', 'other', 'artist', 'style'])
assert.equal(selectionText(text, tags, new Set([0, 1, 8])), '1.2::artist:ink, artist:mint::, {{artist:雪}}')
assert.equal(selectionText(text, tags, new Set([1])), '1.2::artist:mint::')
assert.equal(selectionText(text, tags, new Set()), '')
assert.equal(selectionText(text, tags, new Set(tags.keys())), text)
assert.equal(selectionText(text, tags, new Set([0, 1])), '1.2::artist:ink, artist:mint::')
const other = 'artist:ink, -0.5::artist:ink::，artist:pen (name, alias)\n{artist:a, artist:b}, pixel_art, year:2020'
const parsed = artistTags(other)
assert.equal(parsed.length, 7)
assert.equal(selectionText(other, parsed, new Set([1])), '-0.5::artist:ink::')
assert.equal(parsed[2].label, 'artist:pen (name, alias)')
assert.equal(parsed[3].standalone, '{artist:a}')
assert.deepEqual(artistTags('artist:foo\\,bar, 画师：墨, by example, forest').map((t) => t.kind), ['artist', 'artist', 'artist', 'other'])
assert.deepEqual(artistTags('{1.2::artist:a:: }, artist:b, sky').map((t) => t.label), ['artist:a', 'artist:b', 'sky'])
assert.deepEqual(artistTags(':(, artist:c, by candlelight, sky').map((t) => t.kind), ['other', 'artist', 'other', 'other'])
assert.deepEqual(artistTags(' ,\n '), [])
console.log('ok - artist credit selection, shared groups, Unicode, escaped punctuation and original weights')

const { matchTag, toggleCaptionTag } = load('utils/caption-tags')
assert.equal(matchTag('light blue hair, red', 'blue hair'), null)
assert.equal(toggleCaptionTag('sky, cloud, moon', 'Cloud').text, 'sky, moon')
assert.equal(toggleCaptionTag('sky，cloud\nmoon', 'moon').text, 'sky，cloud')
assert.equal(toggleCaptionTag('a+b (test), cloud', 'a+b (test)').text, 'cloud')
assert.equal(toggleCaptionTag('sky, night, moon', 'night, moon').text, 'sky')
const first = toggleCaptionTag('sky, old, cloud', 'blue', { start: 5, end: 8 })
assert.equal(first.text, 'sky, blue, cloud')
assert.equal(toggleCaptionTag(first.text, 'night', { start: first.caret }).text, 'sky, blue, night, cloud')
assert.equal(toggleCaptionTag('sky  ', 'cloud').text, 'sky, cloud')
assert.equal(toggleCaptionTag('sky\r\ncloud\r\nmoon', 'sky').text, 'cloud\r\nmoon')
assert.equal(toggleCaptionTag('sky, cloud\r\n', 'cloud').text, 'sky\r\n')
assert.equal(toggleCaptionTag(undefined, 'undefined').text, 'undefined')
assert.equal(toggleCaptionTag('', ' '), null)
console.log('ok - tag toggles respect selection, caret, boundaries and multiline input')

const { QuotaStatus } = load('components/quota-gauge', {
  react: { createElement: (type, props, label) => ({ type, props, label }) },
  '../utils/workbench.js': load('utils/workbench')
})
for (const lang of ['zh', 'en']) {
  const dict = load(`i18n/${lang}`)
  const t = (key) => { assert.ok(dict[key], `${lang}: ${key}`); return dict[key] }
  const balance = { checkedAt: '2026-01-02T03:04:05Z', keys: [{ ok: true }, { ok: false }] }
  const state = QuotaStatus({ balance, t })
  assert.ok(state.label.includes(t('quotaPartial')) && state.label.includes('1/2'))
  assert.equal(QuotaStatus({ balance, t, busy: true }).label, t('quotaRefreshing'))
  const failed = QuotaStatus({ balance: { ...balance, error: 'offline' }, t })
  assert.ok(failed.label.includes(t('quotaStale')) && failed.label.includes('offline'))
  assert.equal(failed.props.role, 'status')
  assert.equal(QuotaStatus({ balance: null, t }).label, t('sideBalanceHint'))
}
console.log('ok - quota busy, stale and partial responses in both locales')
