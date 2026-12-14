/** MCP results and Studio fallback use the same local-only request model. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileFunction } from 'node:vm'
import { cardResult } from '../antigravity/server/card-result.mjs'
import { pastedPrompt, resolveCard } from '../antigravity/server/studio-cards.mjs'

function clientModule(name) {
  const mod = { exports: {} }
  const source = readFileSync(new URL(`../src/client/dom/${name}.js`, import.meta.url), 'utf8')
  compileFunction(source, ['module', 'require'])(mod, () => ({}))
  return mod.exports
}
const { parseChatPrompt, appendBatch } = clientModule('chat-model')
const { RENDER_NAME: renderName } = clientModule('image-menu')
const name = '2026-03-19T13-25-40-555Z-1.png'
const other = name.replace('-1.png', '-2.png')
const args = { prompt: 'garden', negative_prompt: 'rain', width: 1216, height: 832,
  characters: [{ positive: 'green scarf', negative: 'blue scarf', center: { x: 0.3, y: 0.5 } }] }
const writer = '未出图\n' + JSON.stringify(args)
const refs = cardResult('nai_generate', { files: [{ name, file: '/private/path' }, { name: other }], request: { secret: true } })
assert.deepEqual(refs, { kind: 'gallery', names: [name, other] })
assert.equal(cardResult('nai_config', { files: [{ name }] }), null)
assert.equal(cardResult('nai_generate', { files: [{ name: '../' + name }] }), null)
assert.equal(cardResult('nai_write_prompt', 'invalid'), null)
assert.deepEqual(cardResult('nai_img2img', `![生成图片 · NAI ${name}](</tmp/preview.jpg>)`), { kind: 'gallery', names: [name] })
const calls = []
const shared = { renderName, parseChatPrompt, appendBatch, api: async (path) => {
  calls.push(path)
  if (path.startsWith('/gallery?')) return { files: [{ name: 'user-drop.png' }, { name: other }] }
  assert.ok(path.startsWith('/file-meta?name='))
  return { request: { userPrompt: 'sky', artistId: 7 }, files: [{ name, seed: 1 }, { name: other, seed: 2 }] }
} }
const resolve = (data) => resolveCard(data, shared, (key) => key)
const draft = await resolve(cardResult('nai_write_prompt', writer))
assert.deepEqual(draft.parsed.body, { prompt: 'garden', negativePrompt: 'rain', width: 1216, height: 832, caption: { base: 'garden', characters: args.characters } })
assert.deepEqual(pastedPrompt(writer, parseChatPrompt), draft.parsed)
assert.equal(pastedPrompt('```nai\n标题：海边\nPrompt: beach\nNegative prompt: fog\n```', parseChatPrompt).body.negativePrompt, 'fog')
assert.equal(pastedPrompt('{"prompt":"test","n_samples":20,"sourceImage":"ignored"}', parseChatPrompt).body.sourceImage, undefined)
await assert.rejects(resolve({ kind: 'gallery', names: ['../' + name] }), /chatMissing/)
assert.equal(calls.length, 0, 'preview and invalid names never initiate generation or read files')
assert.equal((await resolve(refs)).history.grid.length, 2)
assert.equal((await resolve({ kind: 'latest' })).history.items.length, 2)
assert.equal((await resolve({ kind: 'gallery', names: [other] })).history.items[0].file.seed, 2)
await assert.rejects(resolve({ kind: 'gallery', names: [name.replace('-1.png', '-3.png')] }), /chatMissing/)
assert.equal(calls.some((path) => path.startsWith('/generate')), false)
console.log('ok - Antigravity card metadata, scoped batch lookup and non-rendering Studio fallback')
