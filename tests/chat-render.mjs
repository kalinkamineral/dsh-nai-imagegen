/** Offline chat tools + source-level transcript buttons. Run: node tests/chat-render.mjs */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import { runInNewContext } from 'node:vm'
import { defaults } from '../lib/config.js'
import { buildPayload } from '../lib/nai.js'
import { parseWriterReply } from '../lib/writer.js'

// Only the fresh host module sees the mocks. No profile, filesystem writes, network or host effects.
const config = { ...defaults(), keepImages: 0, artistId: 7, qualityToggle: true, negativePrompt: 'default UC' }
const artist = { name: 'Ink', positivePrompt: 'ink, 1.2::masterpiece::', positiveSuffix: 'very aesthetic', negativePrompt: 'ink spill' }
const writer = parseWriterReply('scene: garden\nscene_uc: fog\nchar: 0.17,0.6 | red scarf\nchar_uc: blue scarf\nchar: 0.83,0.4 | blue scarf\nchar_uc: red scarf\nsize: 1024x1024')
assert.equal(writer.ok, true)
const jobs = []
const files = [
  { name: '1.png', file: 'C:\\Images (A)\\1.png', previewFile: 'C:\\Images (A)\\1.jpg', bytes: 42 },
  { name: '2.png', file: '/tmp/my images/2.png', bytes: 43 }
]
const mocks = {
  'node:fs/promises': { mkdir: async () => {} },
  './lib/config.js': { load: async () => config, outputDirOf: async () => '', sourceDirOf: async () => '' },
  './lib/writer.js': { writePrompt: async () => ({ ...writer, analysis: 'not-for-display', raw: 'not-for-display' }) },
  './lib/artist-library.js': { loadArtists: async () => ({ byId: new Map([[7, artist]]) }) },
  './lib/keypool.js': { createPool: () => ({ configured: () => true, concurrency: 1, enqueue: async (job) => jobs.push(job) }) },
  './lib/nai.js': { persist: async ({ images }) => files.slice(0, images.length) },
  './lib/thumbs.js': { fullRef: async () => null },
  './lib/log.js': { logEvent: () => 'offline' }
}
const entry = new URL('../index.js?chat-render-test', import.meta.url)
const hooks = registerHooks({
  resolve(id, context, next) {
    const resolved = next(id, context)
    if (context.parentURL !== entry.href || !Object.hasOwn(mocks, id)) return resolved
    const source = `export * from '${resolved.url}'; export const { ${Object.keys(mocks[id])} } = globalThis.__naiChatMocks['${id}']`
    return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true }
  }
})
const tools = new Map()
try {
  globalThis.__naiChatMocks = mocks
  const { apply } = await import(entry.href)
  apply({ tools: { register: (tool) => tools.set(tool.name, tool) }, effect() {} })
} finally {
  hooks.deregister()
  delete globalThis.__naiChatMocks
}
const exec = { signal: new AbortController().signal }
const generate = (args) => tools.get('nai_generate').execute(args, exec)
const written = await tools.get('nai_write_prompt').execute({ natural_language: '花园里的两条围巾', width: 1216, height: 832 }, exec)
assert.equal(jobs.length, 0)
assert.doesNotMatch(written, /not-for-display/)
const args = JSON.parse(written.split('\n').at(-1))
assert.deepEqual(args, { prompt: 'garden', negative_prompt: 'fog', characters: writer.caption.characters, width: 1216, height: 832 })
const result = await generate({ ...args, n_samples: 2, seed: 0 })
assert.deepEqual(result, JSON.parse(JSON.stringify(result)), 'lossless JSON for the host')
assert.doesNotMatch(result.text, /尺寸来源 null|undefined/)
assert.equal(jobs[0].seed, 0)
assert.match(result.text, /!\[生成图片\]\(<C:\/Images \(A\)\/1.jpg>\)/)
assert.ok(result.text.includes('![生成图片](</tmp/my images/2.png>)'))
assert.equal(result.files[0].file, files[0].file)
assert.doesNotMatch(result.text, /字节|原图 PNG:|预览 JPG:/)
assert.equal(result.request.userNegativePrompt, 'fog')
const { parameters } = buildPayload(jobs[0])
assert.equal(parameters.v4_prompt.caption.base_caption, 'ink, 1.2::masterpiece::, garden, very aesthetic, no text')
assert.deepEqual(parameters.v4_prompt.caption.char_captions, [
  { char_caption: 'red scarf', centers: [{ x: 0.17, y: 0.6 }] },
  { char_caption: 'blue scarf', centers: [{ x: 0.83, y: 0.4 }] }
])
assert.deepEqual(parameters.v4_negative_prompt.caption.char_captions.map((row) => row.char_caption), ['blue scarf', 'red scarf'])
assert.match(parameters.negative_prompt, /ink spill, fog$/)
assert.doesNotMatch(parameters.negative_prompt, /scarf/)
await assert.rejects(generate({ prompt: '<image>Scene: sky;</image>', characters: args.characters }), /characters/)
await assert.rejects(generate({ prompt: 'sky', characters: [{ positive: 'bird', center: { x: 0.2 } }] }), /center/)
assert.equal(jobs.length, 2)
console.log('ok - writer arguments preserve character positions and negatives; tool returns inline paths')

const prompt = 'ink,1.2::masterpiece::, sky, sky, very aesthetic, no text'
const direct = await generate({ prompt, negative_prompt: 'fog, ink spill' })
assert.equal(direct.request.prompt, prompt)
assert.match(direct.request.negativePrompt, /fog, ink spill$/)
assert.equal(direct.request.negativePrompt.match(/ink spill/g).length, 1)
const plain = await generate({ prompt: 'sky', artist_id: -1, quality_toggle: false })
assert.equal(plain.request.prompt, 'sky')
assert.ok(plain.request.negativePrompt.endsWith('default UC'))
const block = await generate({ prompt: '<image><image_think>not-for-display</image_think>Scene: ink, 1.2::masterpiece::, sky; Char1: bird|centers:B3; Char1 UC: fog; Scene UC: ink spill;</image>' })
assert.doesNotMatch(JSON.stringify(block), /not-for-display/)
assert.equal(block.request.sceneCaption, 'ink, 1.2::masterpiece::, sky, very aesthetic, no text')
assert.equal(block.request.sceneNegative.match(/ink spill/g).length, 1)
assert.equal(block.request.characters[0].negative, 'fog')
console.log('ok - only missing automatic style/quality fragments are added to flat and split prompts')

// Exercise the source module without bundling client.js or mounting any real UI.
const sources = new Map()
for (const name of ['chat-card', 'chat-media', 'chat-inline', 'chat-model', 'image-menu', 'code-blocks']) {
  sources.set('./' + name + '.js', await readFile(new URL('../src/client/dom/' + name + '.js', import.meta.url), 'utf8'))
}
const requests = []
const timers = new Map()
const nodes = []
let observe
function element(tagName) {
  return {
    tagName, style: {}, children: [], attrs: {}, isConnected: true,
    setAttribute(k, v) { this.attrs[k] = v }, removeAttribute(k) { delete this.attrs[k] }, getAttribute(k) { return this.attrs[k] ?? null },
    closest: () => null, querySelector() { return this.code },
    append(...items) { this.children.push(...items) }, replaceChildren() { this.children = [] }, remove() { this.isConnected = false },
    addEventListener(event, handler) { this[event] = handler }
  }
}
const host = element()
function add(text) {
  const pre = { ...element(), parentElement: host, code: { textContent: text, className: 'language-nai' } }
  nodes.push(pre)
  return pre
}
const api = async (path, init) => {
  if (path.startsWith('/file-meta?')) return { folderId: '' }
  assert.equal(path, '/generate')
  return new Promise((resolve) => requests.push({ body: JSON.parse(init.body), signal: init.signal, resolve }))
}
const mocksByPath = new Map([
  ['../api.js', { api, API: '/nai' }], ['./viewer.js', {}], ['../utils/workbench.js', {}]
])
function loadClient(id) {
  if (mocksByPath.has(id)) return mocksByPath.get(id)
  const mod = { exports: {} }
  runInNewContext(sources.get(id), {
    module: mod, require: loadClient, AbortController,
    document: { createElement: element, querySelectorAll: (s) => s === 'pre' ? nodes : [], body: {} },
    MutationObserver: class { constructor(fn) { observe = fn } observe() {} disconnect() {} },
    requestAnimationFrame: (fn) => fn(), setTimeout(fn) { timers.set(fn, fn); return fn }, clearTimeout: (fn) => timers.delete(fn),
    setInterval() { return 1 }, clearInterval() {}
  }, { filename: id })
  mocksByPath.set(id, mod.exports)
  return mod.exports
}
const client = loadClient('./code-blocks.js')
const model = loadClient('./chat-model.js')
const parsed = model.parseChatPrompt('标题：晨雾\n描述：海边\nPrompt: misty coast\nNegative prompt: letters')
assert.equal(parsed.title, '晨雾')
assert.equal(parsed.description, '海边')
assert.equal(parsed.body.prompt, 'misty coast')
assert.equal(parsed.body.negativePrompt, 'letters')
const history = { items: [] }
model.appendBatch(history, result, {})
assert.equal(history.grid.length, 2)
assert.equal(history.items[0].input.caption.characters[0].positive, 'red scarf')
assert.equal(history.items[0].input.negativePrompt, 'fog')
assert.equal(history.items[0].input.seed, undefined)
assert.equal(history.items[0].input.nSamples, undefined)
model.appendBatch(history, { files: [{ name: '3.png', seed: 33 }], request: { userPrompt: 'night', artistId: 4 } }, {})
assert.equal(history.grid.length, 0)
assert.equal(history.index, 2)
assert.equal(history.items.length, 3)
assert.equal(history.items[0].input.prompt, 'garden')
assert.equal(history.items[2].input.artistId, 4)
const linked = { items: [] }
model.appendBatch(linked, { files, request: { userPrompt: 'beach', preciseRefs: [{ label: 'style' }] } }, {}, true)
assert.equal(linked.items[0].repeatable, false, 'no lossy reroll when the reference is unavailable')
for (let i = 0; i < 50; i++) model.appendBatch(linked, { files: [{ name: `${i}.png` }] }, { prompt: 'cloud' })
assert.equal(linked.items.length, 48)
assert.equal(linked.items[linked.index].file.name, '49.png')
const originalName = files[0].name
files[0].name = '2026-03-19T13-25-40-555Z-1.png'
const marked = await generate({ prompt: 'evening street' })
assert.ok(marked.text.includes(`![生成图片 · NAI ${files[0].name}]`))
files[0].name = originalName
const cancelA = model.startRender({ prompt: 'cancel' }, () => {})
const cancelB = model.startRender({ prompt: 'cancel' }, () => {})
assert.equal(requests.length, 1)
cancelA.cancel()
assert.equal(requests[0].signal.aborted, false)
cancelB.cancel()
assert.equal(requests[0].signal.aborted, true)
assert.equal(await cancelB.promise, null)
requests.shift().resolve({ files: [] })
console.log('ok - per-message gallery history, negative prompts, title parsing and shared cancellation')
const tick = () => { for (const fn of [...timers.keys()]) { timers.delete(fn); fn() } }
const children = (node) => [node, ...(node.children ?? []).flatMap(children)]
const cards = () => host.children.filter((node) => node.isConnected && node.className === 'nai-chat-card')
const buttons = () => cards().map((card) => children(card).find((node) => node.className === 'nai-chat-primary'))
const tags = '1girl, solo, blue scarf, garden, masterpiece'
assert.ok(client.looksLikePrompt(tags))
assert.ok(client.looksLikePrompt('<image>Scene: sky;</image>'))
assert.ok(client.looksLikePrompt('image###Scene: sky;###'))
assert.ok(client.looksLikePrompt('{"format":"nai5-comic","page":{"base":"ink"},"panels":[{"description":"sky"}]}', 'nai'))
for (const [text, lang] of [
  ['  ', 'nai'], [tags, 'javascript'], [`const s = "${tags}"`, 'nai'], [`print("${tags}")`], [`prompt = "${tags}"`],
  [`{"prompt":"${tags}"}`, 'json'], ['<image href="logo.png"/>', 'xml'], [`<image>Scene: ${tags}`, 'nai']
]) {
  assert.equal(client.looksLikePrompt(text, lang), false, text)
}
const preview = add('artist:example, masterpiece, blue sky, city lights, solo')
preview.closest = (selector) => selector.includes('.nai-s') ? host : null
const first = add('Prompt: sky\nNegative prompt: fog')
add('Prompt: sky\nNegative prompt: fog')
const stop = client.installCodeButtons((key) => key)
tick()
assert.equal(requests.length, 0)
assert.equal(buttons().length, 2)
const [a, b] = buttons()
const clicks = [a.click(), a.click(), b.click()]
assert.equal(requests.length, 1)
assert.match(requests[0].body.requestId, /^c[a-z0-9]+$/)
assert.deepEqual(requests[0].body, { prompt: 'sky', negativePrompt: 'fog', requestId: requests[0].body.requestId })
requests[0].resolve({ files: [] })
await Promise.all(clicks)
assert.equal(a.disabled, false)
const retry = a.click()
requests[1].resolve({ files })
await retry
assert.ok(children(cards()[0]).some((node) => node.src === '/nai/file?name=1.png&preview=1'))
assert.ok(!children(cards()[1]).some((node) => node.src), 'same prompt, different messages must not share finished images')
first.code.textContent = ''
observe()
assert.equal(buttons().length, 1)
console.log('ok - reject non-prompts, split negatives, coalesce simultaneous clicks, allow retry')

add('older')
add('latest')
observe()
client.setAutoRender(true)
client.rescanBlocks({ autoLastOnly: true })
tick()
observe()
tick()
assert.deepEqual(requests.slice(2).map((row) => row.body.prompt), ['latest'])
const live = add('streaming')
observe()
live.code.textContent = 'complete'
observe()
tick()
assert.deepEqual(requests.slice(3).map((row) => row.body.prompt), ['complete'])
live.code.textContent += ', later tokens'
observe()
tick()
assert.equal(requests.length, 4, 'late streaming tokens must not charge again')
add('cancelled')
observe()
client.setAutoRender(false)
tick()
assert.equal(requests.length, 4)
client.setAutoRender(true)
for (let i = 0; i < 15; i++) add(`scene ${i}`)
observe()
tick()
assert.equal(client.autoRenderedCount(), 12)
assert.equal(requests.length, 14, 'two manual requests, twelve automatic')
stop()
observe()
tick()
for (const request of requests.slice(2)) request.resolve({ files })
assert.equal(buttons().length, 0)
assert.equal(first.getAttribute('data-nai-chat-source'), null)
console.log('ok - opt-in auto renders only the latest block, waits for stable text and stops on disposal')
