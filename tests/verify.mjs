/**
 * dsh-nai-imagegen — offline verification.
 *
 * Everything here is pure: no network, no credential, no render. It exists
 * because `package.json` has always advertised `npm run verify` while pointing
 * at a file that did not exist, so nothing caught a broken request body until a
 * live render did.
 *
 * Run with `npm run verify` (or `node tests/verify.mjs`). Exit code 1 on the
 * first failing group; every passing check prints `ok`.
 */
import './test-home.mjs'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync, gzipSync } from 'node:zlib'
import { acceptForDecode, buildPayload, decodeResponse, generate, generateUrlCandidates, insideFreeBand, readBaseImage, sniffImage, unzip, MAX_SOURCE_BYTES, MAX_SOURCE_PIXELS } from '../lib/nai.js'
import { readNaiImage, readStealth, imageKind } from '../lib/png-meta.js'
import { KeyPool } from '../lib/keypool.js'
import { ucPresetText } from '../lib/uc-presets.js'
import { artistById } from '../lib/artist-library.js'
import { maybeParseImageBlock } from '../lib/format.js'
import { defineTool } from '../lib/tool.js'
import { applyMirrorUrl, applyUpdate, checkForUpdates, compareSemver, extractReleaseZip, parseSha256Sums } from '../lib/updater.js'
import { buildClientSource } from '../scripts/build-client.mjs'
import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { httpRequest } from '../lib/net.js'
import { createServer } from 'node:http'
import { defaults as configDefaults, sourceDirOf } from '../lib/config.js'
import { characterEditPrompt, mergeEditDraft, normalizeEditDraft, validateEditReply } from '../lib/character-edit.js'
import { estimateView, formatBytes, generateView, listItems, nativePanelView, panelView, probeView, studioView, stripText, toolCard } from '../lib/dsh-go.js'
import { apply, applyWriterResult, sourceListing, writerErrorMessage } from '../index.js'
import { CAPTION_TOOL, DEFAULT_PRESETS, augmentWriterSystem, buildArgonTransport, parseWriterReply, toolCallArguments, toolCallToFlat } from '../lib/writer.js'
import { complete } from '../lib/llm.js'
import {
  createPreset as createPresetDoc,
  deletePreset as deletePresetDoc,
  duplicatePreset as duplicatePresetDoc,
  exportPresets as exportPresetsDoc,
  importPresets as importPresetsDoc,
  listPresets as listPresetsDoc,
  resetPresetKind,
  savePreset as savePresetDoc,
  selectPreset as selectPresetDoc
} from '../lib/presets.js'
import vm from 'node:vm'
import { isWithin, resolveWithin } from '../lib/util.js'
import { buildIndex as buildArtistIndex, extractStyleTags, extractTopArtists, normalizeNameKey, normalizePromptKey } from '../lib/artists.js'

// Abort before any write, even if a future defaults change bypasses test-home.
assert.ok(isWithin(process.env.DSH_HOME, configDefaults().libraryDir), 'test indexes must stay in the temporary home')

let passed = 0
const failures = []

/**
 * Run one named check.
 * @param name - what the check proves.
 * @param fn - the check body; throw to fail.
 */
async function check(name, fn) {
  try {
    await fn()
    passed += 1
    console.log(`ok - ${name}`)
  } catch (error) {
    failures.push({ name, error })
    console.error(`not ok - ${name}\n  ${error?.message ?? error}`)
  }
}

// ---------------------------------------------------------------- PNG fixture --
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

/** @param {Buffer} bytes @returns {number} */
function crc32(bytes) {
  let c = 0xffffffff
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** @param {string} type @param {Buffer} data @returns {Buffer} */
function pngChunk(type, data) {
  const header = Buffer.alloc(4)
  header.writeUInt32BE(data.length, 0)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([header, body, crc])
}

/**
 * Build a valid solid-black RGB PNG without any image library.
 * @param {number} width @param {number} height @returns {Buffer}
 */
function makePng(width, height) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // colour type: truecolour
  const row = Buffer.alloc(1 + width * 3)
  const raw = Buffer.concat(Array.from({ length: height }, () => row))
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

// ------------------------------------------------------------------- payload --
const base = {
  prompt: '1girl, solo',
  negativePrompt: 'lowres',
  model: 'nai-diffusion-4-5-full',
  width: 832,
  height: 1216,
  steps: 28,
  scale: 5,
  sampler: 'k_euler_ancestral',
  seed: 42,
  nSamples: 1,
  ucPreset: 3
}

await check('text-to-image payload keeps action=generate and carries no base image', () => {
  const body = buildPayload(base)
  assert.equal(body.action, 'generate')
  assert.equal(body.parameters.image, undefined)
  assert.equal(body.parameters.strength, undefined)
  assert.equal(body.parameters.noise, undefined)
  assert.equal(body.parameters.width, 832)
  assert.equal(body.parameters.v4_prompt.caption.base_caption, '1girl, solo')
})

await check('img2img payload posts bare base64, strength and noise', () => {
  const body = buildPayload({ ...base, action: 'img2img', image: 'QUJD', strength: 0.42, noise: 0.05 })
  assert.equal(body.action, 'img2img')
  assert.equal(body.parameters.image, 'QUJD')
  assert.equal(body.parameters.strength, 0.42)
  assert.equal(body.parameters.noise, 0.05)
  // V4/V5 still need both structured captions; i2i must not drop them.
  assert.ok(body.parameters.v4_prompt)
  assert.ok(body.parameters.v4_negative_prompt)
})

await check('img2img refuses to build a payload without a base image', () => {
  assert.throws(() => buildPayload({ ...base, action: 'img2img' }), /img2img requires a base image/)
})

await check('img2img strength and noise are clamped to the API range', () => {
  const high = buildPayload({ ...base, action: 'img2img', image: 'QUJD', strength: 9, noise: 9 })
  assert.equal(high.parameters.strength, 0.99)
  assert.equal(high.parameters.noise, 0.99)
  const low = buildPayload({ ...base, action: 'img2img', image: 'QUJD', strength: -3, noise: -3 })
  assert.equal(low.parameters.strength, 0.01)
  assert.equal(low.parameters.noise, 0)
  const defaults = buildPayload({ ...base, action: 'img2img', image: 'QUJD' })
  assert.equal(defaults.parameters.strength, 0.5)
  assert.equal(defaults.parameters.noise, 0)
})

// --------------------------------------------------------------- free band --
await check('insideFreeBand follows pixel area, steps and sample count only', () => {
  assert.equal(insideFreeBand({ width: 832, height: 1216, steps: 28 }), true)
  assert.equal(insideFreeBand({ width: 1024, height: 1024, steps: 28 }), true)
  assert.equal(insideFreeBand({ width: 1024, height: 1536, steps: 28 }), false)
  assert.equal(insideFreeBand({ width: 832, height: 1216, steps: 29 }), false)
  assert.equal(insideFreeBand({ width: 832, height: 1216, steps: 28, nSamples: 2 }), false)
})

// -------------------------------------------------------------- image sniff --
await check('sniffImage reads PNG dimensions from IHDR', () => {
  const sniffed = sniffImage(makePng(1024, 1536))
  assert.equal(sniffed.mime, 'image/png')
  assert.equal(sniffed.width, 1024)
  assert.equal(sniffed.height, 1536)
})

await check('sniffImage reads JPEG dimensions from SOF0', () => {
  const jpeg = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
    Buffer.alloc(14, 0),
    Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x03, 0x20]),
    Buffer.alloc(9, 0)
  ])
  const sniffed = sniffImage(jpeg)
  assert.equal(sniffed.mime, 'image/jpeg')
  assert.equal(sniffed.width, 800)
  assert.equal(sniffed.height, 600)
})

await check('sniffImage rejects a non-image buffer', () => {
  assert.equal(sniffImage(Buffer.from('not an image at all')), null)
})

// -------------------------------------------------------------- readBaseImage --
const root = await mkdtemp(join(tmpdir(), 'nai-i2i-'))
try {
  const inside = join(root, 'base.png')
  await writeFile(inside, makePng(64, 96))

  await check('readBaseImage accepts a PNG inside the source directory', async () => {
    const image = await readBaseImage({ root, filePath: 'base.png' })
    assert.equal(image.mime, 'image/png')
    assert.equal(image.width, 64)
    assert.equal(image.height, 96)
    assert.equal(image.name, 'base.png')
    assert.equal(Buffer.from(image.base64, 'base64').length, image.bytes)
  })

  await check('readBaseImage refuses a path outside the source directory', async () => {
    // Cross-platform escape forms: `..` is a real parent segment on both
    await assert.rejects(() => readBaseImage({ root, filePath: join('..', 'outside.png') }), /outside the allowed directory/)
    await assert.rejects(() => readBaseImage({ root, filePath: join(tmpdir(), 'outside.png') }), /outside the allowed directory/)
  })

  await check('readBaseImage refuses a missing file and a non-image file', async () => {
    await assert.rejects(() => readBaseImage({ root, filePath: 'missing.png' }), /底图不存在/)
    await writeFile(join(root, 'notes.txt'), 'hello')
    await assert.rejects(() => readBaseImage({ root, filePath: 'notes.txt' }), /不是 PNG\/JPEG\/WebP/)
  })

  await check('readBaseImage enforces the byte ceiling', async () => {
    const big = join(root, 'big.png')
    await writeFile(big, makePng(512, 512))
    await assert.rejects(() => readBaseImage({ root, filePath: 'big.png', maxBytes: 128 }), /超过上限/)
  })

  await check('readBaseImage refuses a base image above NovelAI pixel cap', async () => {
    // 1792x1792 = 3,211,264 px: measured to fail upstream with a bare 500.
    await writeFile(join(root, 'huge.png'), makePng(1792, 1792))
    await assert.rejects(() => readBaseImage({ root, filePath: 'huge.png' }), /超过 NovelAI 的 3,047,424 px 上限/)
  })

  await check('readBaseImage refuses an empty file', async () => {
    await writeFile(join(root, 'empty.png'), '')
    await assert.rejects(() => readBaseImage({ root, filePath: 'empty.png' }), /空文件/)
  })

  await check('the default byte ceiling is a positive sane number', () => {
    assert.ok(Number.isFinite(MAX_SOURCE_BYTES) && MAX_SOURCE_BYTES >= 1024 * 1024)
    // The measured upstream cap; a wrong constant here would turn a 500 into a
    // local false rejection or vice versa.
    assert.equal(MAX_SOURCE_PIXELS, 3_047_424)
  })
} finally {
  await rm(root, { recursive: true, force: true })
}

// ------------------------------------------------------------- path helpers --
await check('sourceDirOf derives the source folder from the output directory when unset', async () => {
  const outputDir = join(tmpdir(), 'proj', '_out', 'nai')
  assert.equal(await sourceDirOf({ sourceDir: '', outputDir }), join(tmpdir(), 'proj', '_in', 'nai'))
  const customBase = join(tmpdir(), 'custom', 'base')
  assert.equal(await sourceDirOf({ sourceDir: customBase, outputDir }), customBase)
})

await check('resolveWithin accepts inside paths and rejects escapes', () => {
  const dir = join(tmpdir(), 'nai-root')
  assert.equal(resolveWithin(dir, 'a.png'), join(dir, 'a.png'))
  assert.equal(isWithin(dir, join(dir, 'sub', 'a.png')), true)
  assert.equal(isWithin(dir, join(tmpdir(), 'other', 'a.png')), false)
  assert.throws(() => resolveWithin(dir, join('..', 'a.png')), /outside the allowed directory/)
  assert.throws(() => resolveWithin(dir, ''), /empty path/)
})

await check('sourceListing lists image files only and skips the rest', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nai-src-'))
  try {
    await writeFile(join(dir, 'a.png'), makePng(8, 8))
    await writeFile(join(dir, 'b.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
    await writeFile(join(dir, 'c.webp'), Buffer.from('RIFF0000WEBP', 'ascii'))
    await writeFile(join(dir, 'notes.txt'), 'not an image')
    const rows = await sourceListing(dir, 10)
    assert.deepEqual(
      rows.map((row) => row.name).sort(),
      ['a.png', 'b.jpg', 'c.webp']
    )
    assert.ok(rows.every((row) => typeof row.bytes === 'number' && typeof row.mtime === 'number'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

await check('the V5 wire payload carries the shared-trial flag', () => {
  const base = { prompt: '1girl, solo', width: 832, height: 1216, steps: 28, scale: 5, sampler: 'k_euler_ancestral' }
  const v5 = buildPayload({ ...base, model: 'nai-diffusion-5-full' })
  assert.equal(v5.use_new_shared_trial, true)
  assert.equal(v5.parameters.width, 832)
  const v3 = buildPayload({ ...base, model: 'nai-diffusion-3' })
  assert.equal(v3.use_new_shared_trial, undefined)
  const off = buildPayload({ ...base, model: 'nai-diffusion-5-full', useNewSharedTrial: false })
  assert.equal(off.use_new_shared_trial, undefined)
})

await check('config defaults carry the render deadline and shared-trial flag', () => {
  const defaults = configDefaults()
  assert.equal(defaults.requestTimeoutMs, 300000)
  assert.equal(defaults.useNewSharedTrial, true)
  // The adult-scope switch was removed; the key must not come back.
  assert.equal('writerAdult' in defaults, false)
  assert.equal(defaults.writerToolCall, false)
})

await check('the writer extras append the tool-call rule only when asked', () => {
  assert.equal(augmentWriterSystem('BASE', {}), 'BASE')
  // The adult-scope note was removed; nothing may be appended for it.
  assert.equal(augmentWriterSystem('BASE', { adult: true }), 'BASE')
  const toolCall = augmentWriterSystem('BASE', { toolCall: true })
  assert.match(toolCall, /输出通道/)
  assert.match(toolCall, /submit_caption/)
  assert.ok(!toolCall.includes('创作范围'))
})

await check('tool mode packages the conversation as turn_* data tools', () => {
  const transport = buildArgonTransport('你是 NovelAI 提示词助手', [{ role: 'user', content: '【用户描述】薇尔莉特' }], CAPTION_TOOL)
  assert.equal(transport.messages.length, 1)
  assert.match(transport.messages[0].content, /turn_/)
  assert.equal(transport.tools.length, 3)
  const [systemTool, userTool, outputTool] = transport.tools
  assert.equal(systemTool.name, 'turn_0_system')
  assert.equal(userTool.name, 'turn_1_user')
  assert.match(systemTool.description, /你是 NovelAI 提示词助手/)
  assert.match(userTool.description, /薇尔莉特/)
  assert.deepEqual(systemTool.parameters, { type: 'object', properties: {}, additionalProperties: false })
  assert.equal(outputTool.name, 'submit_caption')
  assert.equal(transport.system, undefined)
})

await check('complete() forwards tools and reads real tool-call chunks', async () => {
  const llm = {
    stream: async function* () {
      yield { type: 'tool-call-delta', index: 0, id: 'call_1', name: 'submit_caption', argumentsDelta: '{"scene":"1girl, solo",' }
      yield { type: 'tool-call-delta', index: 0, argumentsDelta: '"scene_uc":"lowres"}' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
  const ctx = {
    get(name) {
      if (name === 'llm') return llm
      return null
    }
  }
  const reply = await complete(ctx, {
    config: { llmProvider: 'test-provider', llmModel: 'test-model' },
    messages: [{ role: 'user', content: '写一张图' }],
    tools: [CAPTION_TOOL]
  })
  assert.equal(reply.text, '')
  assert.equal(reply.toolCalls.length, 1)
  assert.equal(reply.toolCalls[0].name, 'submit_caption')
  assert.deepEqual(JSON.parse(reply.toolCalls[0].arguments), { scene: '1girl, solo', scene_uc: 'lowres' })
  // The real arguments flatten into the same caption fields the text path uses.
  const flat = toolCallToFlat(JSON.parse(reply.toolCalls[0].arguments))
  const parsed = parseWriterReply(flat)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.caption.base, '1girl, solo')
})

await check('a tool-call reply flattens into the caption field grammar', () => {
  const reply = JSON.stringify({
    tool: 'submit_caption',
    arguments: {
      analysis: '测试',
      scene: '1girl, solo',
      scene_uc: 'lowres',
      char: [{ center: [0.5, 0.5], positive: 'red hair', negative: 'hat' }]
    }
  })
  const args = toolCallArguments(reply)
  assert.ok(args, 'arguments must be extracted')
  const flat = toolCallToFlat(args)
  assert.match(flat, /scene: 1girl, solo/)
  const parsed = parseWriterReply(flat)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.caption.base, '1girl, solo')
  assert.equal(parsed.caption.characters.length, 1)
  assert.equal(parsed.caption.characters[0].positive, 'red hair')
})

await check('httpRequest enforces its overall deadline on a trickling response', async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/octet-stream' })
    // One byte now, never an end: the idle timeout never fires, only the total one.
    res.write('x')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  try {
    await assert.rejects(
      () => httpRequest({ url: `http://127.0.0.1:${port}/slow`, timeoutMs: 5000, totalTimeoutMs: 150 }),
      (error) => error?.code === 'ETOTAL_TIMEOUT' || /total deadline/.test(String(error?.message ?? error))
    )
  } finally {
    server.closeAllConnections?.()
    server.close()
  }
})

await check('generation URLs fall back to the raw relay mount point', () => {
  assert.deepEqual(generateUrlCandidates('https://relay.example'), ['https://relay.example/ai/generate-image'])
  assert.deepEqual(generateUrlCandidates('https://relay.example/ai'), ['https://relay.example/ai/generate-image'])
  assert.deepEqual(generateUrlCandidates('https://relay.example/ai/generate-image'), ['https://relay.example/ai/generate-image'])
  assert.deepEqual(generateUrlCandidates('https://relay.example/api/nai'), [
    'https://relay.example/api/nai/ai/generate-image',
    'https://relay.example/api/nai'
  ])
})

await check('sourceListing returns an empty list for a missing directory', async () => {
  assert.deepEqual(await sourceListing(join(tmpdir(), 'nai-src-does-not-exist'), 5), [])
})

await check('httpRequest reports download progress and the declared total', async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': '8' })
    res.write('abcd')
    setTimeout(() => res.end('efgh'), 30)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const events = []
  try {
    const response = await httpRequest({
      url: `http://127.0.0.1:${port}/chunked`,
      onProgress: (info) => events.push({ ...info })
    })
    assert.equal(response.status, 200)
    assert.equal(response.body.toString(), 'abcdefgh')
    assert.ok(events.length >= 2, JSON.stringify(events))
    assert.equal(events[0].headers, true)
    assert.equal(events[0].received, 0)
    assert.equal(events[0].total, 8)
    assert.equal(events[events.length - 1].received, 8)
  } finally {
    server.close()
  }
})

// --------------------------------------------------------- decode setting --
await check('the decoder setting maps to the right Accept header', async () => {
  assert.equal(acceptForDecode('json'), 'application/json')
  assert.match(acceptForDecode('zip'), /application\/zip/)
  assert.equal(acceptForDecode('auto'), '*/*')
  assert.equal(acceptForDecode(undefined), '*/*')
  assert.equal(acceptForDecode('JSON'), 'application/json')
})

await check('a JSON base64 envelope decodes to the PNG bytes', async () => {
  const png = makePng(8, 8)
  const body = Buffer.from(JSON.stringify({ images: [{ image: png.toString('base64') }] }))
  const decoded = decodeResponse(body, 'application/json')
  assert.equal(decoded.length, 1)
  assert.deepEqual(decoded[0], png)
})

// ------------------------------------------------------- character rewrite --
await check('the character rewrite prompt carries the instruction and the current DNA', async () => {
  const prompt = characterEditPrompt(
    { name: '简·伊芙加登', keywords: ['简'], fixedFeatures: 'red hair, red eyes', variableFeatures: [{ name: '制服', prompt: 'school uniform' }], negative: 'blue hair' },
    '把发色改成银白色'
  )
  assert.match(prompt.user, /把发色改成银白色/)
  assert.match(prompt.user, /red hair, red eyes/)
  assert.match(prompt.user, /school uniform/)
  assert.match(prompt.system, /fixedFeatures/)
  assert.equal(typeof prompt.system, 'string')
})

await check('normalizeEditDraft falls back to the current character for missing fields', async () => {
  const base = { name: '甲', keywords: ['甲'], fixedFeatures: 'red hair', variableFeatures: [{ name: '校服', prompt: 'uniform' }], negative: 'blue hair' }
  const draft = normalizeEditDraft({ fixedFeatures: 'silver hair' }, base)
  assert.equal(draft.fixedFeatures, 'silver hair')
  assert.equal(draft.name, '甲')
  assert.deepEqual(draft.keywords, ['甲'])
  assert.deepEqual(draft.variableFeatures, [{ name: '校服', prompt: 'uniform' }])
  assert.equal(draft.negative, 'blue hair')
})

await check('an empty variableFeatures reply clears the outfit list on purpose', async () => {
  const draft = normalizeEditDraft({ fixedFeatures: 'x', variableFeatures: [] }, { variableFeatures: [{ name: 'a', prompt: 'b' }] })
  assert.deepEqual(draft.variableFeatures, [])
})

await check('mergeEditDraft keeps the host-owned ids while taking the new features', async () => {
  const merged = mergeEditDraft(
    { id: 'ch-1', groupId: 'grp-1', name: '甲', fixedFeatures: 'red hair', createdAt: '2026-01-01T00:00:00.000Z' },
    normalizeEditDraft({ fixedFeatures: 'silver hair', keywords: ['甲', 'jia'], analysis: 'ok' })
  )
  assert.equal(merged.id, 'ch-1')
  assert.equal(merged.groupId, 'grp-1')
  assert.equal(merged.fixedFeatures, 'silver hair')
  assert.deepEqual(merged.keywords, ['甲', 'jia'])
  assert.equal(merged.createdAt, '2026-01-01T00:00:00.000Z')
})

await check('validateEditReply rejects a reply without fixedFeatures', async () => {
  assert.ok(validateEditReply(null).length > 0)
  assert.ok(validateEditReply({ name: 'x' }).length > 0)
  assert.equal(validateEditReply({ fixedFeatures: '', variableFeatures: [] }).length, 0)
  assert.ok(validateEditReply({ fixedFeatures: 'x', variableFeatures: {} }).length > 0)
})

// ---------------------------------------------------------------- dsh-go ----
/** Component names every dsh-go App understands (v1 set). */
const DSH_GO_TYPES = new Set(['stack', 'row', 'text', 'callout', 'steps', 'compare', 'metric', 'chart', 'progress', 'list', 'keyValue', 'table', 'actions', 'image', 'options', 'confirm'])

/**
 * Count nodes and measure depth of a view tree, the way the App budgets it.
 * @param node - the view node.
 * @param depth - current depth, from 1.
 * @returns `{ nodes, depth }`.
 */
function viewStats(node, depth = 1) {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return { nodes: 0, depth: 0 }
  let nodes = 1
  let maxDepth = depth
  for (const child of Array.isArray(node.children) ? node.children : []) {
    const stats = viewStats(child, depth + 1)
    nodes += stats.nodes
    maxDepth = Math.max(maxDepth, stats.depth)
  }
  return { nodes, depth: maxDepth }
}

await check('the dsh-go manifest declares the strip and the panel', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  const manifest = pkg.dshGo
  assert.equal(manifest.v, 1)
  assert.ok(manifest.contributes.panels.some((row) => row.id === 'novelai'))
  assert.ok(manifest.contributes['composer.strip'].some((row) => row.panel === 'novelai'))
  const idPattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$/
  for (const row of [...manifest.contributes.panels, ...manifest.contributes['composer.strip']]) assert.match(row.id, idPattern)
  const ids = manifest.contributes.panels.map((row) => row.id)
  assert.equal(new Set(ids).size, ids.length, 'panel ids must be unique')
  assert.ok(manifest.contributes.panels.length <= 4)
  // 输入框胶囊：一个「AI 写词」入口，读输入框草稿。
  const capsules = manifest.contributes['composer.actions']
  assert.ok(Array.isArray(capsules) && capsules.length <= 2)
  const writerCapsule = capsules.find((row) => row.id === 'nai-writer')
  assert.ok(writerCapsule, 'the AI writer capsule must be declared')
  assert.ok(writerCapsule.label.zh.length <= 10 && writerCapsule.label.en.length <= 10)
  assert.ok(manifest.wants.includes('draft'))
  const allIds = [
    ...manifest.contributes.panels.map((row) => row.id),
    ...manifest.contributes['composer.strip'].map((row) => row.id),
    ...capsules.map((row) => row.id)
  ]
  assert.equal(new Set(allIds).size, allIds.length, 'slot ids must be unique across slots')
  assert.ok(Buffer.byteLength(JSON.stringify(manifest), 'utf8') <= 16 * 1024)
})

await check('the dsh-go panel view stays inside the panel budget', async () => {
  for (const locale of ['zh', 'en']) {
    const view = panelView({ locale })
    const bytes = Buffer.byteLength(JSON.stringify(view), 'utf8')
    const stats = viewStats(view)
    assert.ok(bytes <= 32 * 1024, `${locale}: ${bytes} bytes`)
    assert.ok(stats.nodes <= 120, `${locale}: ${stats.nodes} nodes`)
    assert.ok(stats.depth <= 8, `${locale}: depth ${stats.depth}`)
    const types = []
    const walk = (node) => {
      if (node === null || typeof node !== 'object') return
      if (Array.isArray(node)) return node.forEach(walk)
      if (typeof node.type === 'string') types.push(node.type)
      for (const value of Object.values(node)) walk(value)
    }
    walk(view)
    for (const type of types) assert.ok(DSH_GO_TYPES.has(type), `unknown component ${type}`)
  }
})

const STUDIO_INPUT_TYPES = new Set(['textField', 'number', 'stepper', 'toggle', 'select', 'segmented', 'chips', 'slider', 'date', 'time', 'rating'])

/** Walk a v2 view and collect every node. */
function collectNodes(node, out = []) {
  if (node === null || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) collectNodes(child, out)
    return out
  }
  if (typeof node.type === 'string') out.push(node)
  for (const value of Object.values(node)) collectNodes(value, out)
  return out
}

const STUDIO_CAPS = {
  components: ['stack', 'text', 'callout', 'list', 'actions', 'form', 'textField', 'number', 'stepper', 'toggle', 'select', 'segmented']
}

await check('the studio view degrades to v1 on an app without inputs', async () => {
  const view = studioView({ locale: 'zh', components: ['stack', 'text', 'callout', 'list', 'actions'] })
  assert.equal(view.v, 1)
  const types = collectNodes(view).map((node) => node.type)
  assert.ok(!types.includes('form'))
  assert.ok(!types.includes('textField'))
  assert.ok(types.includes('callout'))
})

await check('the studio view is a valid native form inside the panel budget', async () => {
  for (const locale of ['zh', 'en']) {
    const view = studioView({ ...STUDIO_CAPS, locale })
    const bytes = Buffer.byteLength(JSON.stringify(view), 'utf8')
    const stats = viewStats(view)
    assert.ok(bytes <= 32 * 1024, `${locale}: ${bytes} bytes`)
    assert.ok(stats.nodes <= 120, `${locale}: ${stats.nodes} nodes`)
    assert.ok(stats.depth <= 8, `${locale}: depth ${stats.depth}`)
    const nodes = collectNodes(view)
    const types = [...new Set(nodes.map((node) => node.type))]
    for (const type of types) assert.ok(type === 'form' || DSH_GO_TYPES.has(type) || STUDIO_INPUT_TYPES.has(type), `unknown component ${type}`)
    const form = nodes.find((node) => node.type === 'form')
    assert.ok(form, 'the workbench must be a real form')
    assert.equal(form.submit, 'generate')
    const inputs = nodes.filter((node) => STUDIO_INPUT_TYPES.has(node.type))
    assert.ok(inputs.length >= 8, `${locale}: ${inputs.length} inputs`)
    for (const input of inputs) {
      assert.equal(typeof input.label, 'string')
      assert.ok(input.label.length > 0)
      assert.match(input.bind, /^data\.(form|writer)\.[A-Za-z0-9]+$/)
      assert.equal(input.onChange, 'changed')
    }
    // The submit button lives on the form, so its label must exist in both languages.
    assert.ok(String(form.submitLabel ?? '').length > 0)
    // 「AI 写词」 rides on the same view: a bound draft plus its two actions.
    const writerField = nodes.find((node) => node.bind === 'data.writer.text')
    assert.ok(writerField, 'the writer textField must be bound to data.writer.text')
    assert.equal(writerField.type, 'textField')
    assert.equal(writerField.onChange, 'changed')
    // 本次写词的输出通道开关：默认跟随设置，单独开关只影响这一次。
    const toolCallField = nodes.find((node) => node.bind === 'data.writer.toolCall')
    assert.ok(toolCallField, 'the per-write tool-call toggle must be bound')
    // The adult-scope switch is gone; its binding must not be emitted.
    assert.equal(nodes.find((node) => node.bind === 'data.writer.adult'), undefined)
    assert.equal(toolCallField.type, 'toggle')
    assert.equal(toolCallField.onChange, 'changed')
    const actionItems = nodes.filter((node) => node.type === 'actions').flatMap((node) => node.items ?? [])
    assert.ok(actionItems.some((item) => item.action === 'write'), 'the write action must be wired')
    assert.ok(actionItems.some((item) => item.action === 'cancelWrite'), 'the cancelWrite action must be wired')
  }
})

/** Mount the host with a fake dsh-go bridge and capture the panels. */
async function capturePanels() {
  const panels = new Map()
  const handlers = new Map()
  const ctx = {
    tools: { register: () => () => {} },
    effect: (fn) => {
      fn()
      return () => {}
    },
    webServer: { register: () => () => {} },
    inject: (_services, fn) =>
      fn({
        dshGo: {
          panel: (id, config) => panels.set(id, config),
          strip: () => () => {},
          on: (id, handler) => handlers.set(id, handler)
        }
      })
  }
  apply(ctx)
  // Attach the handlers to the returned Map so existing call sites keep working.
  panels.handlers = handlers
  return panels
}

/**
 * Mount the host and capture every registered tool.
 * @returns {Promise<Map<string, object>>} tool name → definition.
 */
async function captureTools() {
  const tools = new Map()
  const ctx = {
    tools: {
      register: (tool) => {
        tools.set(tool.name, tool)
        return () => {}
      }
    },
    effect: (fn) => {
      fn()
      return () => {}
    },
    webServer: { register: () => () => {} }
  }
  apply(ctx)
  return tools
}

await check('the studio panel is registered and emits its form defaults', async () => {
  const panels = await capturePanels()
  assert.ok(panels.has('novelai'), 'the studio panel must be registered')
  const studio = panels.get('novelai')
  assert.equal(typeof studio.view, 'function')
  assert.equal(typeof studio.data, 'function')
  for (const action of [
    'generate', 'changed', 'cancel', 'write', 'cancelWrite', 'copyFile',
    'pickArtist', 'pickSource', 'runEdit', 'cancelEdit',
    'refreshGallery', 'lookup', 'copyHit', 'saveSettings', 'runDoctor'
  ]) assert.equal(typeof studio.actions[action], 'function', action)

  const emitted = []
  const stop = studio.data({ sessionId: 'studio-test' }, (data) => emitted.push(data), { locale: 'zh' })
  await new Promise((resolve) => setTimeout(resolve, 120))
  stop()
  assert.ok(emitted.length >= 1, 'the panel must emit a first snapshot')
  const first = emitted[0]
  assert.equal(first.form.size, '832x1216')
  assert.equal(first.form.useArtist, true)
  assert.match(first.jobText, /还没有任务/)
  assert.match(first.estimateText, /相对消耗/)
  assert.deepEqual(first.resultItems, [])
  assert.equal(first.writer.text, '')
  assert.equal(typeof first.writer.toolCall, 'boolean')
  assert.equal('adult' in first.writer, false)
  assert.equal(typeof first.writerText, 'string')
  assert.equal(first.writerError, '')
})

await check('the studio panel keeps typed values and refuses an empty prompt', async () => {
  const panels = await capturePanels()
  const studio = panels.get('novelai')
  const scope = { sessionId: 'studio-test-typing' }
  studio.actions.changed(scope, { value: { bind: 'data.form.prompt', value: '1girl, solo' } })

  const emitted = []
  const stop = studio.data(scope, (data) => emitted.push(data), { locale: 'zh' })
  await new Promise((resolve) => setTimeout(resolve, 120))
  stop()
  assert.equal(emitted.at(-1).form.prompt, '1girl, solo')

  const refused = await studio.actions.generate({ sessionId: 'studio-test-empty' }, { value: { values: {} } })
  assert.match(String(refused.toast ?? ''), /提示词/)
  const cancelled = studio.actions.cancel({ sessionId: 'studio-test-empty' })
  assert.match(String(cancelled.toast ?? ''), /取消/)
})

await check('writer results split into scene and character fields', () => {
  // Local change: the workbench keeps 场景 / 角色 in separate fields, so the writer
  // puts `base` in the scene box and each character caption on its own line.
  const state = { form: { prompt: '', characters: '', negative: 'lowres', size: '832x1216' } }
  applyWriterResult(state, {
    caption: {
      base: '1girl, rooftop',
      baseNegative: 'blurry',
      characters: [{ positive: 'red hair', negative: 'hat' }]
    },
    size: { width: 1216, height: 832 }
  })
  assert.equal(state.form.prompt, '1girl, rooftop')
  assert.equal(state.form.characters, 'red hair')
  assert.equal(state.form.negative, 'lowres, blurry, hat')
  assert.equal(state.form.size, '1216x832')

  // A size the segmented control does not offer must not overwrite the form.
  applyWriterResult(state, { caption: { base: 'x', baseNegative: '', characters: [] }, size: { width: 900, height: 900 } })
  assert.equal(state.form.size, '1216x832')

  assert.equal(writerErrorMessage({ code: 'WRITER_REFUSED' }), '模型拒绝了这次写词')
  assert.match(writerErrorMessage({ status: 503, message: 'no model' }), /no model/)
  assert.match(writerErrorMessage(new Error('boom')), /boom/)
})

await check('the native panel mirrors the sidebar as five tabs inside the budget', async () => {
  for (const locale of ['zh', 'en']) {
    const view = nativePanelView({ ...STUDIO_CAPS, locale })
    const bytes = Buffer.byteLength(JSON.stringify(view), 'utf8')
    const stats = viewStats(view)
    assert.ok(bytes <= 32 * 1024, `${locale}: ${bytes} bytes`)
    assert.ok(stats.nodes <= 120, `${locale}: ${stats.nodes} nodes`)
    assert.ok(stats.depth <= 8, `${locale}: depth ${stats.depth}`)
    const nodes = collectNodes(view)
    const tabs = nodes.find((node) => node.type === 'tabs')
    assert.ok(tabs, 'the panel must use tabs')
    assert.equal(tabs.items.length, 5)
    for (const item of tabs.items) assert.ok(String(item.label ?? '').length > 0)
    const forms = nodes.filter((node) => node.type === 'form').map((node) => node.submit)
    assert.deepEqual(forms.sort(), ['generate', 'saveSettings'])
    for (const input of nodes.filter((node) => node.bind)) assert.match(input.bind, /^data\.(form|writer|edit|lib|settings)\.[A-Za-z0-9]+$/)
  }
})

await check('named presets: builtin stays active until a custom copy is saved', async () => {
  // The suite runs with a temporary DSH_HOME (tests/run.mjs), so this writes to
  // a throwaway presets.json.
  let list = await listPresetsDoc(DEFAULT_PRESETS)
  assert.equal(list.kinds.write.activeId, 'builtin-write')
  assert.equal(list.kinds.write.items[0].builtin, true)
  assert.ok(list.kinds.write.items[0].segments.length >= 2)
  assert.ok(list.kinds.write.items[0].segments.some((segment) => segment.role === 'system'))

  const saved = await savePresetDoc(
    {
      kind: 'write',
      name: '单测预设',
      segments: [
        { name: '系统段', role: 'system', content: 'SYS' },
        { name: '用户段', role: 'user', content: 'USER' }
      ]
    },
    DEFAULT_PRESETS
  )
  list = saved.list
  assert.equal(list.kinds.write.activeId, saved.item.id)
  const savedRow = list.kinds.write.items.find((row) => row.id === saved.item.id)
  assert.equal(savedRow.segments.find((segment) => segment.role === 'system').content, 'SYS')

  // Selecting the builtin again does not delete the custom copy.
  list = await selectPresetDoc('write', 'builtin-write', DEFAULT_PRESETS)
  assert.equal(list.kinds.write.activeId, 'builtin-write')
  assert.ok(list.kinds.write.items.some((row) => row.id === saved.item.id))

  // Duplicate from the builtin DNA preset, then delete it.
  const copy = await duplicatePresetDoc({ kind: 'dna', fromId: 'builtin-dna', name: 'DNA 副本' }, DEFAULT_PRESETS)
  assert.equal(copy.item.builtin, false)
  assert.equal(copy.list.kinds.dna.activeId, copy.item.id)
  list = await deletePresetDoc({ kind: 'dna', id: copy.item.id }, DEFAULT_PRESETS)
  assert.equal(list.kinds.dna.activeId, 'builtin-dna')
  assert.ok(!list.kinds.dna.items.some((row) => row.id === copy.item.id))

  list = await resetPresetKind('write', DEFAULT_PRESETS)
  assert.equal(list.kinds.write.activeId, 'builtin-write')
})

await check('named presets: a new empty preset is created and can be edited', async () => {
  const created = await createPresetDoc({ kind: 'write' }, DEFAULT_PRESETS)
  assert.equal(created.item.builtin, false)
  assert.equal(created.item.segments.length, 1)
  assert.equal(created.item.segments[0].content, '')
  assert.equal(created.list.kinds.write.activeId, created.item.id)

  const saved = await savePresetDoc(
    { kind: 'write', id: created.item.id, name: '新建后编辑', segments: [{ name: '唯一段', role: 'user', content: 'HELLO' }] },
    DEFAULT_PRESETS
  )
  const row = saved.list.kinds.write.items.find((item) => item.id === created.item.id)
  assert.equal(row.name, '新建后编辑')
  assert.equal(row.segments[0].content, 'HELLO')

  const removed = await deletePresetDoc({ kind: 'write', id: created.item.id }, DEFAULT_PRESETS)
  assert.equal(removed.kinds.write.activeId, 'builtin-write')
})

await check('named presets: legacy single-preset documents are migrated', async () => {
  // The pre-0.8 shape: partial overrides per kind, no version.
  const list = await importPresetsDoc({ write: { system: '旧自定义' }, dna: {} }, DEFAULT_PRESETS)
  assert.equal(list.kinds.write.items.some((row) => row.id === 'custom-write-migrated'), true)
  const active = list.kinds.write.items.find((row) => row.id === list.kinds.write.activeId)
  assert.equal(active.segments.find((segment) => segment.role === 'system').content, '旧自定义')
  // The migrated preset keeps one system segment; the builtin user turn is not
  // copied in (an empty user string is skipped during migration).
  assert.equal(active.segments.some((segment) => segment.role === 'user'), false)
  assert.equal(list.kinds.dna.activeId, 'builtin-dna')

  // Export → import round-trips the document.
  const exported = await exportPresetsDoc(DEFAULT_PRESETS)
  const again = await importPresetsDoc(exported, DEFAULT_PRESETS)
  assert.equal(again.kinds.write.activeId, 'custom-write-migrated')
})

await check('an empty component list means unknown, not unsupported', () => {
  const view = nativePanelView({ locale: 'zh', components: [] })
  assert.equal(view.v, 2)
  assert.ok(collectNodes(view).some((node) => node.type === 'form'))
  const explicit = nativePanelView({ locale: 'zh', components: ['stack', 'text', 'callout'] })
  assert.equal(explicit.v, 1)
})

await check('the native panel degrades to v1 on an app without inputs', async () => {
  const view = nativePanelView({ locale: 'zh', components: ['stack', 'text', 'callout', 'list', 'actions'] })
  assert.equal(view.v, 1)
  assert.ok(!collectNodes(view).some((node) => node.type === 'form'))
})

await check('the AI writer capsule prefills the workbench draft and opens it', async () => {
  const panels = await capturePanels()
  const handler = panels.handlers.get('nai-writer')
  assert.equal(typeof handler, 'function', 'the capsule handler must be registered')

  const effect = handler({ sessionId: 'capsule-test', draft: '雨后的屋顶，少女坐着' })
  assert.equal(effect.open, 'panel:novelai')
  assert.match(String(effect.toast ?? ''), /已带上/)

  const studio = panels.get('novelai')
  const emitted = []
  const stop = studio.data({ sessionId: 'capsule-test' }, (data) => emitted.push(data), { locale: 'zh' })
  await new Promise((resolve) => setTimeout(resolve, 120))
  stop()
  assert.equal(emitted.at(-1).writer.text, '雨后的屋顶，少女坐着')

  // Without a draft it still opens the workbench.
  const empty = handler({ sessionId: 'capsule-empty', draft: '' })
  assert.equal(empty.open, 'panel:novelai')
  assert.match(String(empty.toast ?? ''), /工作台/)
})

await check('the nai_write_prompt tool is registered and validates its input', async () => {
  const tools = await captureTools()
  const tool = tools.get('nai_write_prompt')
  assert.ok(tool, 'nai_write_prompt must be registered')
  assert.equal(tool.parameters.type, 'object')
  assert.deepEqual(tool.parameters.required, ['natural_language'])
  // defineTool validates required arguments before the body runs.
  await assert.rejects(
    () => tool.execute({}, { signal: new AbortController().signal }),
    /natural_language/
  )
  // An empty sentence reaches the writer and is refused there.
  await assert.rejects(
    () => tool.execute({ natural_language: '' }, { signal: new AbortController().signal }),
    /写一句/
  )
})

await check('the nai_artist_save tool is registered and validates its input', async () => {
  const tools = await captureTools()
  const tool = tools.get('nai_artist_save')
  assert.ok(tool, 'nai_artist_save must be registered')
  assert.equal(tool.parameters.type, 'object')
  assert.deepEqual(tool.parameters.required, ['name', 'positive_prompt'])
  // defineTool validates required arguments before the body runs.
  await assert.rejects(
    () => tool.execute({ name: 'x' }, { signal: new AbortController().signal }),
    /positive_prompt/
  )
  // A blank positive prompt is refused by the body, not silently saved.
  const refused = await tool.execute(
    { name: 'x', positive_prompt: '   ' },
    { signal: new AbortController().signal }
  )
  assert.match(String(refused), /没有保存|空的/)
})

await check('the writer action validates its draft and can be cancelled', async () => {
  const panels = await capturePanels()
  const studio = panels.get('novelai')
  const scope = { sessionId: 'studio-test-writer' }

  studio.actions.changed(scope, { value: { bind: 'data.writer.text', value: '雨后的屋顶，少女坐着' } })
  studio.actions.changed(scope, { value: { bind: 'data.writer.toolCall', value: true } })
  const emitted = []
  const stop = studio.data(scope, (data) => emitted.push(data), { locale: 'zh' })
  await new Promise((resolve) => setTimeout(resolve, 120))
  stop()
  assert.equal(emitted.at(-1).writer.text, '雨后的屋顶，少女坐着')
  assert.equal(emitted.at(-1).writer.toolCall, true)

  const empty = await studio.actions.write({ sessionId: 'studio-test-writer-empty' }, { value: {} })
  assert.match(String(empty.toast ?? ''), /描述/)

  const cancel = studio.actions.cancelWrite({ sessionId: 'studio-test-writer-empty' })
  assert.match(String(cancel.toast ?? ''), /没有正在写词/)
})

await check('the dsh-go tool cards fit the card budget', async () => {
  const longPrompt = 'masterpiece, '.repeat(1000)
  const generated = toolCard((_args, value) => generateView(value))({}, {
    request: { width: 832, height: 1216, steps: 28, model: 'nai-diffusion-5-full', sampler: 'k_euler_ancestral', scale: 5, prompt: longPrompt },
    files: Array.from({ length: 8 }, (_, index) => ({ file: `2026-11-07T00-00-0${index}Z.png`, bytes: 1_600_000, seed: 123 + index })),
    weight: 1,
    artist: '色色3',
    block: { notes: ['画师串占正向 89%'] },
    logId: 'abc123'
  })
  assert.ok(generated['dsh-go/view'], 'the generate card should be produced')
  assert.ok(Buffer.byteLength(JSON.stringify(generated), 'utf8') <= 8 * 1024)
  const probe = toolCard((_args, value) => probeView(value))({}, {
    ok: true,
    detail: '凭据有效（HTTP 200）',
    status: 200,
    origin: 'https://nai.nailong.win',
    subscription: { tier: 3, active: true, anlas: { total: 10692, fixed: 3631, purchased: 7061 }, energy: { percent: 99 } }
  })
  assert.ok(probe['dsh-go/view'])
  assert.ok(Buffer.byteLength(JSON.stringify(probe), 'utf8') <= 8 * 1024)
  const estimate = toolCard((_args, value) => estimateView(value))({}, { width: 832, height: 1216, steps: 28, nSamples: 1, weight: 1, perImage: 1, free: true })
  assert.ok(estimate['dsh-go/view'])
  assert.ok(Buffer.byteLength(JSON.stringify(estimate), 'utf8') <= 8 * 1024)
})

await check('the dsh-go strip text stays within 24 characters', async () => {
  const filled = stripText({ balance: { totalText: '10,692', energyText: '99%', tone: 'good' } }, { locale: 'zh' })
  assert.ok(filled.text.length <= 24, filled.text)
  assert.ok(filled.text.includes('99%'), filled.text)
  assert.equal(stripText(null, { locale: 'zh' }).text, 'NAI · 未检测')
  assert.equal(stripText(null, { locale: 'en' }).text, 'NAI · not checked')
})

await check('the dsh-go list items carry their actions', async () => {
  const { characterItems, recentItems } = listItems(
    [{ id: 'c1', name: '简', group: '默认分组', keywords: ['简', 'jane'], insertText: '简, jane, ' }],
    [{ name: 'a.png', bytes: 1024, when: '11-07 00:10', path: '/x/a.png' }]
  )
  assert.equal(characterItems[0].action.id, 'useCharacter')
  assert.deepEqual(characterItems[0].action.args, { id: 'c1' })
  assert.equal(recentItems[0].action.id, 'copyFile')
  assert.equal(recentItems[0].action.args.path, '/x/a.png')
  assert.ok(recentItems[0].subtitle.includes('1.0 KB'), recentItems[0].subtitle)
  assert.equal(formatBytes(0), '—')
})

// ------------------------------------------------------------ host routes --
/**
 * Mount the Host half on a fake context and return the captured API handler.
 *
 * This is the only way to exercise the route table without a running DSH: the
 * handler is a closure registered through `ctx.webServer.register`, so capturing
 * it is exactly what the host would do.
 * @returns {Promise<Function>} the `/nai-imagegen/api` handler.
 */
async function captureHandler() {
  let handler = null
  const ctx = {
    tools: { register: () => () => {} },
    effect: (fn) => {
      fn()
      return () => {}
    },
    webServer: {
      register: (spec) => {
        if (spec.path === '/nai-imagegen/api') handler = spec.handler
        return () => {}
      }
    }
  }
  apply(ctx)
  assert.equal(typeof handler, 'function', 'the API handler should have been registered')
  return handler
}

/**
 * Drive one request through the captured handler.
 * @param handler - the API handler.
 * @param options - `{ method, url }`.
 * @returns the captured status, headers and body.
 */
async function call(handler, { method = 'GET', url, body = null }) {
  const response = {
    status: 0,
    headers: null,
    body: null,
    writeHead(status, headers) {
      this.status = status
      this.headers = headers
    },
    end(chunk) {
      this.body = chunk
    }
  }
  // `readJsonBody` consumes the request as an async iterable, which is what a
  // real node request is; the fake has to offer the same shape.
  const request = {
    url,
    method,
    async *[Symbol.asyncIterator]() {
      if (body === null) return
      yield Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8')
    }
  }
  await handler(request, response)
  return response
}

const handler = await captureHandler()

await check('GET /artists/version answers with a revision stamp', async () => {
  const response = await call(handler, { url: '/nai-imagegen/api/artists/version' })
  assert.equal(response.status, 200)
  const body = JSON.parse(response.body)
  assert.equal(typeof body.rev, 'string')
  assert.ok(body.rev.includes(':'))
})

await check('GET /status is routed and exposes the source directory', async () => {
  const response = await call(handler, { url: '/nai-imagegen/api/status' })
  assert.equal(response.status, 200)
  const body = JSON.parse(response.body)
  assert.equal(typeof body.sourceDir, 'string')
  assert.ok(body.sourceDir.length > 0)
  // The transcript scanner is opt-in; the panel needs the flag to render its toggle.
  assert.equal(typeof body.codeButtons, 'boolean')
})

await check('GET /sources is routed and returns a file list', async () => {
  const response = await call(handler, { url: '/nai-imagegen/api/sources' })
  assert.equal(response.status, 200)
  const body = JSON.parse(response.body)
  assert.equal(typeof body.sourceDir, 'string')
  assert.ok(Array.isArray(body.files))
})

await check('GET /sources paginates with total/hasMore and honours offset', async () => {
  const page = await call(handler, { url: '/nai-imagegen/api/sources?limit=1&offset=0' })
  assert.equal(page.status, 200)
  const body = JSON.parse(page.body)
  assert.ok(body.files.length <= 1)
  assert.ok(body.total >= body.files.length)
  assert.equal(typeof body.hasMore, 'boolean')
  const next = await call(handler, { url: '/nai-imagegen/api/sources?limit=1&offset=1' })
  assert.equal(next.status, 200)
  const nextBody = JSON.parse(next.body)
  assert.ok(nextBody.files.length <= 1)
  // Offset must move past the first row, so the second page cannot repeat it.
  if (body.files.length === 1 && nextBody.files.length === 1) {
    assert.notEqual(body.files[0].name, nextBody.files[0].name)
  }
})

await check('GET /source-file rejects a path traversal name', async () => {
  const response = await call(handler, { url: '/nai-imagegen/api/source-file?name=..%2Fescaped.png' })
  assert.equal(response.status, 400)
  assert.match(JSON.parse(response.body).error, /path/)
})

await check('POST /generate forwards a base image name into the img2img path', async () => {
  // A missing base image fails inside readBaseImage before any network call, so
  // this proves the route hands sourceImage to renderNow without spending quota.
  const response = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/generate',
    body: JSON.stringify({
      prompt: 'x',
      sourceImage: '__definitely_missing__.png',
      width: 832,
      height: 1216
    })
  })
  assert.equal(response.status, 400)
  assert.match(JSON.parse(response.body).error, /底图不存在/)
})

await check('POST /generate accepts the panel vibe list and rejects a missing reference by name', async () => {
  // A missing reference fails inside readBaseImage before any network call, so
  // this proves the route carried `vibes` into renderNow without spending quota
  // — the same shape the panel sends after uploading the picture.
  const named = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/generate',
    body: JSON.stringify({
      prompt: 'x',
      width: 832,
      height: 1216,
      vibes: [{ file: '__no_such_vibe__.png', strength: 0.5, info: 0.6 }]
    })
  })
  assert.equal(named.status, 400)
  assert.match(JSON.parse(named.body).error, /底图不存在|不存在/)

  // A bare name list is accepted too; it must still be read as a reference
  // rather than silently dropped.
  const bare = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/generate',
    body: JSON.stringify({ prompt: 'x', width: 832, height: 1216, vibes: ['__no_such_vibe__.png'] })
  })
  assert.equal(bare.status, 400)

  // An empty or malformed list leaves the request as a plain text-to-image one,
  // so it fails later (no credentials in tests) rather than on the vibes.
  const empty = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/generate',
    body: JSON.stringify({ prompt: 'x', width: 832, height: 1216, vibes: [] })
  })
  assert.notEqual(empty.status, 400)
})

await check('POST /source-upload rejects a non-image body without writing a file', async () => {
  const before = await call(handler, { url: '/nai-imagegen/api/sources?limit=200' })
  const beforeNames = JSON.parse(before.body).files.map((file) => file.name).sort()
  const response = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/source-upload?name=probe-not-an-image.txt',
    body: Buffer.from('definitely not an image')
  })
  assert.equal(response.status, 400)
  assert.match(JSON.parse(response.body).error, /PNG\/JPEG\/WebP/)
  const after = await call(handler, { url: '/nai-imagegen/api/sources?limit=200' })
  assert.deepEqual(
    JSON.parse(after.body).files.map((file) => file.name).sort(),
    beforeNames
  )
})

await check('POST /source-upload stores a picked PNG in the source directory', async () => {
  const png = makePng(16, 16)
  const response = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/source-upload?name=__verify-upload.png',
    body: png
  })
  assert.equal(response.status, 200)
  const body = JSON.parse(response.body)
  // The extension is forced from the sniffed MIME type, not taken on trust.
  assert.match(body.name, /^__verify-upload.*\.png$/)
  assert.equal(body.mime, 'image/png')
  const listed = await call(handler, { url: '/nai-imagegen/api/sources?limit=200' })
  const listing = JSON.parse(listed.body)
  assert.ok(listing.files.some((file) => file.name === body.name))
  // Clean up: a verification run must not leave an artifact in the real source
  // directory it wrote to.
  await rm(join(listing.sourceDir, body.name), { force: true })
})

await check('infill payload carries image, mask, original-image flag and strength', () => {
  const body = buildPayload({
    ...base,
    model: 'nai-diffusion-4-5-full-inpainting',
    action: 'infill',
    image: 'QUJD',
    mask: 'REVG',
    addOriginalImage: true,
    inpaintStrength: 1.7
  })
  assert.equal(body.action, 'infill')
  assert.equal(body.parameters.image, 'QUJD')
  assert.equal(body.parameters.mask, 'REVG')
  assert.equal(body.parameters.add_original_image, true)
  // Clamped to the documented 0..1 range.
  assert.equal(body.parameters.inpaint_img2img_strength, 1)
})

await check('infill payload refuses to build without a mask', () => {
  assert.throws(() => buildPayload({ ...base, action: 'infill', image: 'QUJD' }), /requires a mask/)
})

await check('POST /inpaint rejects a non-PNG mask', async () => {
  const png = makePng(64, 64).toString('base64')
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64')
  const response = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/inpaint',
    body: JSON.stringify({
      prompt: 'x',
      width: 64,
      height: 64,
      base: `data:image/png;base64,${png}`,
      mask: `data:image/jpeg;base64,${jpeg}`
    })
  })
  assert.equal(response.status, 400)
  assert.match(JSON.parse(response.body).error, /mask 必须是 PNG/)
})

await check('POST /inpaint rejects a mask whose size differs from the canvas', async () => {
  const base64 = makePng(64, 64).toString('base64')
  const mask = makePng(32, 32).toString('base64')
  const response = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/inpaint',
    body: JSON.stringify({
      prompt: 'x',
      width: 64,
      height: 64,
      base: `data:image/png;base64,${base64}`,
      mask: `data:image/png;base64,${mask}`
    })
  })
  assert.equal(response.status, 400)
  assert.match(JSON.parse(response.body).error, /蒙版尺寸/)
})

await check('POST /director rejects an unsupported tool', async () => {
  const response = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/director',
    body: JSON.stringify({ name: 'whatever.png', type: 'bg-removal' })
  })
  assert.equal(response.status, 400)
  assert.match(JSON.parse(response.body).error, /不支持的导演工具/)
})

await check('POST /director rejects a missing image without touching the network', async () => {
  const response = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/director',
    body: JSON.stringify({ name: '__definitely_missing__.png', type: 'lineart' })
  })
  assert.equal(response.status, 400)
  assert.match(JSON.parse(response.body).error, /missing|ENOENT|no such file/i)
})

await check('POST /characters/ai-edit requires an instruction', async () => {
  const response = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/characters/ai-edit',
    body: JSON.stringify({ instruction: '   ' })
  })
  assert.equal(response.status, 400)
  assert.match(JSON.parse(response.body).error, /先写一句/)
})

await check('GET /render-progress answers unknown ids without failing', async () => {
  const response = await call(handler, { url: '/nai-imagegen/api/render-progress?id=nope' })
  assert.equal(response.status, 200)
  assert.equal(JSON.parse(response.body).status, 'unknown')
})

await check('the named-preset routes list, save, select and delete', async () => {
  const listed = await call(handler, { url: '/nai-imagegen/api/presets' })
  assert.equal(listed.status, 200)
  const first = JSON.parse(listed.body)
  assert.ok(Array.isArray(first.kinds.write.items))
  assert.ok(first.kinds.write.items.some((row) => row.id === 'builtin-write'))

  const saved = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/presets/save',
    body: JSON.stringify({
      kind: 'write',
      name: '路由预设',
      segments: [
        { name: '系统段', role: 'system', content: 'S' },
        { name: '用户段', role: 'user', content: 'U' }
      ]
    })
  })
  assert.equal(saved.status, 200)
  const savedBody = JSON.parse(saved.body)
  assert.equal(savedBody.item.name, '路由预设')
  assert.equal(savedBody.item.segments.length, 2)
  assert.equal(savedBody.list.kinds.write.activeId, savedBody.item.id)

  const selected = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/presets/select',
    body: JSON.stringify({ kind: 'write', id: 'builtin-write' })
  })
  assert.equal(selected.status, 200)
  assert.equal(JSON.parse(selected.body).kinds.write.activeId, 'builtin-write')

  const deleted = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/presets/delete',
    body: JSON.stringify({ kind: 'write', id: savedBody.item.id })
  })
  assert.equal(deleted.status, 200)
  assert.ok(!JSON.parse(deleted.body).kinds.write.items.some((row) => row.id === savedBody.item.id))

  const created = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/presets/create',
    body: JSON.stringify({ kind: 'write' })
  })
  assert.equal(created.status, 200)
  const createdBody = JSON.parse(created.body)
  assert.equal(createdBody.item.segments.length, 1)
  assert.equal(createdBody.list.kinds.write.activeId, createdBody.item.id)
  await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/presets/delete',
    body: JSON.stringify({ kind: 'write', id: createdBody.item.id })
  })

  const exported = await call(handler, { url: '/nai-imagegen/api/presets/export' })
  assert.equal(exported.status, 200)
  assert.equal(JSON.parse(exported.body).version, 3)

  // Preview renders the active preset with sample variables.
  const preview = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/presets/preview',
    body: JSON.stringify({ kind: 'write' })
  })
  assert.equal(preview.status, 200)
  const previewBody = JSON.parse(preview.body)
  assert.equal(previewBody.kind, 'write')
  assert.ok(previewBody.system.includes('NovelAI'))
  assert.ok(Array.isArray(previewBody.messages) && previewBody.messages.length >= 1)
  assert.equal(typeof previewBody.toolCall, 'boolean')
  if (previewBody.toolCall) {
    assert.equal(previewBody.tool?.name, 'submit_caption')
    assert.equal(previewBody.argon?.tools?.length, 3)
    assert.equal(previewBody.argon?.tools?.[0]?.name, 'turn_0_system')
    assert.equal(previewBody.argon?.tools?.at(-1)?.name, 'submit_caption')
  }
})

// --------------------------------------------------------------------- report --
// ------------------------------------------------------- NovelAI PNG records --
/** A NovelAI-style Comment, shaped like an official V5 record. */
const NAI_COMMENT = {
  prompt: 'artist:foo, 2girls, beach',
  steps: 28,
  height: 1216,
  width: 832,
  scale: 6,
  cfg_rescale: 0.6,
  seed: 120058854,
  n_samples: 1,
  noise_schedule: 'karras',
  sampler: 'k_euler_ancestral',
  skip_cfg_above_sigma: null,
  dynamic_thresholding: false,
  prefer_brownian: true,
  deliberate_euler_ancestral_bug: false,
  straight_alpha: true,
  v4_prompt: {
    caption: {
      base_caption: 'artist:foo, 2girls, beach',
      char_captions: [
        { char_caption: '1girl, red hair', centers: [{ x: 0.3, y: 0.5 }] },
        { char_caption: '1girl, blue hair', centers: [{ x: 0.7, y: 0.5 }] }
      ]
    },
    use_coords: true,
    use_order: true,
    legacy_uc: false
  },
  v4_negative_prompt: {
    caption: {
      base_caption: 'lowres, bad anatomy',
      char_captions: [
        { char_caption: 'hat', centers: [{ x: 0.3, y: 0.5 }] },
        { char_caption: '', centers: [{ x: 0.7, y: 0.5 }] }
      ]
    },
    use_coords: false,
    use_order: false,
    legacy_uc: false
  },
  uc: 'lowres, bad anatomy',
  request_type: 'PromptGenerateRequest'
}

/** A small RGBA PNG; `alpha(x, y)` gives each pixel's alpha byte. */
function makeRgbaPng(width, height, alpha, chunks = []) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const rows = []
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * 4)
    for (let x = 0; x < width; x += 1) row[1 + x * 4 + 3] = alpha(x, y)
    rows.push(row)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    ...chunks,
    pngChunk('IDAT', deflateSync(Buffer.concat(rows))),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

function textChunkOf(key, value) {
  return pngChunk('tEXt', Buffer.concat([Buffer.from(key, 'latin1'), Buffer.from([0]), Buffer.from(value, 'utf8')]))
}

/** Hide `text` in the alpha LSBs the way NovelAI does (column-major, gzip). */
function makeStealthPng(width, height, text) {
  const payload = gzipSync(Buffer.from(text, 'utf8'))
  const bits = []
  const pushByte = (byte) => {
    for (let b = 7; b >= 0; b -= 1) bits.push((byte >> b) & 1)
  }
  for (const byte of Buffer.from('stealth_pngcomp', 'latin1')) pushByte(byte)
  const lengthBits = payload.length * 8
  for (let b = 31; b >= 0; b -= 1) bits.push(Math.floor(lengthBits / 2 ** b) & 1)
  for (const byte of payload) pushByte(byte)
  if (bits.length > width * height) throw new Error('fixture too small for the payload')
  return makeRgbaPng(width, height, (x, y) => {
    const index = x * height + y
    return 254 | (index < bits.length ? bits[index] : 1)
  })
}

/**
 * A minimal big-endian TIFF/EXIF block carrying the tags NovelAI's WebP uses:
 * ImageDescription, Software and a UserComment holding `outer` as JSON.
 */
function makeExifTiff({ description, software, userComment }) {
  const entries = []
  const payload = []
  // Values longer than 4 bytes live after the IFD; offsets are measured from the
  // TIFF header, so the 8-byte header is part of the base.
  const offsets = []
  let dataOffset = 8 + 2 + 3 * 12 + 4
  const add = (tag, type, bytes) => {
    entries.push({ tag, type, count: type === 2 ? bytes.length : bytes.length, bytes })
    offsets.push(dataOffset)
    payload.push(bytes)
    dataOffset += bytes.length + (bytes.length % 2)
  }
  const ascii = (s) => Buffer.concat([Buffer.from(s, 'utf8'), Buffer.from([0])])
  add(0x010e, 2, ascii(description))
  add(0x0131, 2, ascii(software))
  add(0x9286, 7, Buffer.concat([Buffer.from('ASCII\0\0\0', 'latin1'), Buffer.from(userComment, 'utf8')]))
  const head = Buffer.alloc(8)
  head.write('MM', 0, 'latin1')
  head.writeUInt16BE(42, 2)
  head.writeUInt32BE(8, 4)
  const ifd = Buffer.alloc(2 + entries.length * 12 + 4)
  ifd.writeUInt16BE(entries.length, 0)
  entries.forEach((entry, index) => {
    const at = 2 + index * 12
    ifd.writeUInt16BE(entry.tag, at)
    ifd.writeUInt16BE(entry.type, at + 2)
    ifd.writeUInt32BE(entry.count, at + 4)
    if (entry.bytes.length <= 4) entry.bytes.copy(ifd, at + 8)
    else ifd.writeUInt32BE(offsets[index], at + 8)
  })
  return Buffer.concat([head, ifd, ...payload])
}

/** Wrap an EXIF block in a RIFF/WEBP container with a VP8X header. */
function makeWebp(tiff) {
  const chunk = (fourcc, data) => {
    const head = Buffer.alloc(8)
    head.write(fourcc, 0, 'latin1')
    head.writeUInt32LE(data.length, 4)
    return Buffer.concat([head, data, Buffer.alloc(data.length % 2)])
  }
  const vp8x = Buffer.alloc(10)
  const body = Buffer.concat([Buffer.from('WEBP', 'latin1'), chunk('VP8X', vp8x), chunk('EXIF', tiff)])
  const riff = Buffer.alloc(8)
  riff.write('RIFF', 0, 'latin1')
  riff.writeUInt32LE(body.length, 4)
  return Buffer.concat([riff, body])
}

/** Wrap an EXIF block in a JPEG: SOI, APP1/Exif, EOI. */
function makeJpeg(tiff) {
  const app1 = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff])
  const head = Buffer.alloc(4)
  head[0] = 0xff
  head[1] = 0xe1
  head.writeUInt16BE(app1.length + 2, 2)
  return Buffer.concat([Buffer.from([0xff, 0xd8]), head, app1, Buffer.from([0xff, 0xd9])])
}

/** The outer JSON NovelAI puts in a WebP/JPEG UserComment. */
function naiOuterJson(comment) {
  return JSON.stringify({
    Title: 'AI generated image',
    Description: comment.v4_prompt.caption.base_caption,
    Software: 'NovelAI',
    Source: 'NovelAI Diffusion V4.5 4BDE2A90',
    Comment: JSON.stringify(comment)
  })
}

await check('readNaiImage reads a WebP record from its EXIF UserComment', () => {
  const webp = makeWebp(makeExifTiff({
    description: NAI_COMMENT.v4_prompt.caption.base_caption,
    software: 'NovelAI Diffusion V4.5 4BDE2A90',
    userComment: naiOuterJson(NAI_COMMENT)
  }))
  assert.equal(imageKind(webp), 'webp')
  const meta = readNaiImage(webp)
  assert.equal(meta.ok, true)
  assert.equal(meta.origin, 'exif')
  assert.equal(meta.container, 'webp')
  assert.equal(meta.model, 'nai-diffusion-4-5-full')
  assert.equal(meta.params.seed, 120058854)
  assert.equal(meta.params.cfgRescale, 0.6)
  assert.equal(meta.caption.base, 'artist:foo, 2girls, beach')
  assert.equal(meta.caption.characters.length, 2)
  assert.deepEqual(meta.caption.characters[1].center, { x: 0.7, y: 0.5 })
})

await check('readNaiImage reads the same record from a JPEG App1/Exif block', () => {
  const jpeg = makeJpeg(makeExifTiff({
    description: NAI_COMMENT.v4_prompt.caption.base_caption,
    software: 'NovelAI Diffusion V4.5 4BDE2A90',
    userComment: naiOuterJson(NAI_COMMENT)
  }))
  assert.equal(imageKind(jpeg), 'jpeg')
  const meta = readNaiImage(jpeg)
  assert.equal(meta.ok, true)
  assert.equal(meta.container, 'jpeg')
  assert.equal(meta.params.seed, 120058854)
})

await check('a WebP without a record is reported by container, not as a PNG', () => {
  const bare = makeWebp(Buffer.alloc(0))
  const meta = readNaiImage(bare)
  assert.equal(meta.ok, false)
  assert.equal(meta.container, 'webp')
  assert.match(meta.reason, /WebP/)
  assert.equal(readNaiImage(Buffer.from('nope')).reason.includes('PNG / WebP / JPEG'), true)
})

await check('a WebP record replays with the same switch set as a PNG one', () => {
  const png = makeRgbaPng(4, 4, () => 255, [
    textChunkOf('Software', 'NovelAI'),
    textChunkOf('Source', 'NovelAI Diffusion V5 0ADF9AB7'),
    textChunkOf('Comment', JSON.stringify(NAI_COMMENT))
  ])
  const fromPng = readNaiImage(png)
  // The outer JSON carries the Source; it must name the same model as the PNG
  // fixture for the two replays to be comparable.
  const webp = makeWebp(makeExifTiff({
    description: 'x',
    software: 'NovelAI',
    userComment: JSON.stringify({ Title: 'AI generated image', Software: 'NovelAI', Source: 'NovelAI Diffusion V5 0ADF9AB7', Comment: JSON.stringify(NAI_COMMENT) })
  }))
  const fromWebp = readNaiImage(webp)
  assert.equal(fromWebp.model, fromPng.model)
  assert.deepEqual(fromWebp.replay, fromPng.replay)
})

await check('POST /png-meta accepts a WebP upload', async () => {
  const webp = makeWebp(makeExifTiff({
    description: 'x',
    software: 'NovelAI Diffusion V4.5 4BDE2A90',
    userComment: naiOuterJson(NAI_COMMENT)
  }))
  const response = await call(handler, { method: 'POST', url: '/nai-imagegen/api/png-meta?name=a.webp', body: webp })
  assert.equal(response.status, 200)
  const body = JSON.parse(response.body)
  assert.equal(body.container, 'webp')
  assert.equal(body.params.seed, 120058854)
})

await check('readNaiImage reads an official-style record from the text chunks', () => {
  const png = makeRgbaPng(4, 4, () => 255, [
    textChunkOf('Software', 'NovelAI'),
    textChunkOf('Source', 'NovelAI Diffusion V5 0ADF9AB7'),
    textChunkOf('Comment', JSON.stringify(NAI_COMMENT))
  ])
  const meta = readNaiImage(png)
  assert.equal(meta.ok, true)
  assert.equal(meta.origin, 'text')
  assert.equal(meta.model, 'nai-diffusion-5-full')
  assert.equal(meta.params.seed, 120058854)
  assert.equal(meta.params.cfgRescale, 0.6)
  assert.equal(meta.params.preferBrownian, true)
  assert.equal(meta.params.deliberateEulerAncestralBug, false)
  assert.equal(meta.caption.base, 'artist:foo, 2girls, beach')
  assert.equal(meta.caption.characters.length, 2)
  assert.deepEqual(meta.caption.characters[0].center, { x: 0.3, y: 0.5 })
  assert.equal(meta.caption.characters[0].negative, 'hat')
  assert.equal(meta.caption.baseNegative, 'lowres, bad anatomy')
})

await check('readNaiImage falls back to the alpha-channel copy when text chunks are stripped', () => {
  const record = JSON.stringify({ Source: 'NovelAI Diffusion V4.5 4BDE2A90', Comment: JSON.stringify(NAI_COMMENT) })
  const png = makeStealthPng(64, 64, record)
  assert.ok(readStealth(png).includes('NovelAI Diffusion V4.5'))
  const meta = readNaiImage(png)
  assert.equal(meta.ok, true)
  assert.equal(meta.origin, 'stealth')
  assert.equal(meta.model, 'nai-diffusion-4-5-full')
  assert.equal(meta.params.seed, 120058854)
})

await check('readNaiImage explains a picture without a record instead of guessing', () => {
  assert.equal(readNaiImage(makePng(4, 4)).ok, false)
  assert.match(readNaiImage(Buffer.from('not a png')).reason, /不是 PNG/)
})

await check('氛围转移: vibe tensors become three parallel reference arrays', () => {
  // No references: the three arrays stay empty, exactly as before.
  const plain = buildPayload({ ...base, model: 'nai-diffusion-4-5-full' })
  assert.deepEqual(plain.parameters.reference_image_multiple, [])
  assert.deepEqual(plain.parameters.reference_information_extracted_multiple, [])
  assert.deepEqual(plain.parameters.reference_strength_multiple, [])

  // One reference: the blob rides in reference_image_multiple and the two
  // weight arrays carry its own info/strength, index for index.
  const oneref = buildPayload({
    ...base,
    model: 'nai-diffusion-4-5-full',
    vibes: [{ base64: 'VIBE==', info: 0.55, strength: 0.45 }]
  })
  assert.deepEqual(oneref.parameters.reference_image_multiple, ['VIBE=='])
  assert.deepEqual(oneref.parameters.reference_information_extracted_multiple, [0.55])
  assert.deepEqual(oneref.parameters.reference_strength_multiple, [0.45])

  // Several references keep their order and their per-reference weights.
  const two = buildPayload({
    ...base,
    model: 'nai-diffusion-4-5-full',
    vibes: [
      { base64: 'A', info: 0.5, strength: 0.3 },
      { base64: 'B', info: 0.7, strength: 0.9 }
    ]
  })
  assert.deepEqual(two.parameters.reference_image_multiple, ['A', 'B'])
  assert.deepEqual(two.parameters.reference_strength_multiple, [0.3, 0.9])

  // Missing weights fall back to the documented defaults rather than NaN.
  const loose = buildPayload({ ...base, model: 'nai-diffusion-4-5-full', vibes: [{ base64: 'C' }] })
  assert.deepEqual(loose.parameters.reference_information_extracted_multiple, [0.7])
  assert.deepEqual(loose.parameters.reference_strength_multiple, [0.6])

  // Weights outside 0..1 are clamped, not passed through.
  const wild = buildPayload({
    ...base,
    model: 'nai-diffusion-4-5-full',
    vibes: [{ base64: 'D', info: 5, strength: -2 }]
  })
  assert.deepEqual(wild.parameters.reference_information_extracted_multiple, [1])
  assert.deepEqual(wild.parameters.reference_strength_multiple, [0])

  // V3 predates the structured caption, so it has no reference arrays; asking
  // for a vibe there is an error instead of a silently ignored argument.
  assert.throws(() => buildPayload({ ...base, model: 'nai-diffusion-3', vibes: [{ base64: 'E' }] }), /氛围转移/)
})

await check('V4+ payload carries the official sampler flags and negative-caption switches', () => {
  const body = buildPayload({ ...base, model: 'nai-diffusion-5-full' })
  assert.equal(body.parameters.prefer_brownian, true)
  assert.equal(body.parameters.deliberate_euler_ancestral_bug, false)
  assert.equal(body.parameters.straight_alpha, true)
  assert.equal(body.parameters.v4_prompt.use_order, true)
  assert.equal(body.parameters.v4_negative_prompt.use_coords, false)
  assert.equal(body.parameters.v4_negative_prompt.use_order, false)
  assert.equal(body.parameters.v4_negative_prompt.legacy_uc, false)
  // V3 does not know these flags.
  const v3 = buildPayload({ ...base, model: 'nai-diffusion-3' })
  assert.equal(v3.parameters.prefer_brownian, undefined)
  assert.equal(v3.parameters.straight_alpha, undefined)
})

await check('split payload sends the scene alone as input, prompt and base caption', () => {
  const body = buildPayload({
    ...base,
    prompt: 'beach, 1girl, red hair',
    negativePrompt: 'lowres, hat',
    sceneCaption: 'beach',
    sceneNegative: 'lowres',
    characters: [{ positive: '1girl, red hair', negative: 'hat', centers: [{ x: 0.3, y: 0.5 }] }]
  })
  assert.equal(body.input, 'beach')
  assert.equal(body.parameters.prompt, 'beach')
  assert.equal(body.parameters.v4_prompt.caption.base_caption, 'beach')
  assert.equal(body.parameters.negative_prompt, 'lowres')
  assert.equal(body.parameters.v4_negative_prompt.caption.char_captions[0].char_caption, 'hat')
})

await check('a recorded image replays with its own switches', () => {
  const png = makeRgbaPng(4, 4, () => 255, [textChunkOf('Source', 'NovelAI Diffusion V5 0ADF9AB7'), textChunkOf('Comment', JSON.stringify({ ...NAI_COMMENT, skip_cfg_above_sigma: 58, prefer_brownian: false, deliberate_euler_ancestral_bug: true }))])
  const { replay } = readNaiImage(png)
  const body = buildPayload({
    ...base,
    model: 'nai-diffusion-5-full',
    prompt: replay.prompt,
    negativePrompt: replay.negativePrompt,
    sceneCaption: replay.prompt,
    sceneNegative: replay.negativePrompt,
    characters: replay.characters.map((row) => ({ positive: row.positive, negative: row.negative, centers: [row.center] })),
    exact: replay
  })
  assert.equal(body.parameters.cfg_rescale, 0.6)
  assert.equal(body.parameters.skip_cfg_above_sigma, 58)
  assert.equal(body.parameters.prefer_brownian, false)
  assert.equal(body.parameters.deliberate_euler_ancestral_bug, true)
  assert.equal(body.parameters.v4_prompt.use_coords, true)
  assert.deepEqual(body.parameters.v4_prompt.caption.char_captions[1].centers, [{ x: 0.7, y: 0.5 }])
})

await check('POST /png-meta reads an uploaded PNG and rejects one without a record', async () => {
  const png = makeRgbaPng(4, 4, () => 255, [textChunkOf('Source', 'NovelAI Diffusion V5 0ADF9AB7'), textChunkOf('Comment', JSON.stringify(NAI_COMMENT))])
  const good = await call(handler, { method: 'POST', url: '/nai-imagegen/api/png-meta?name=a.png', body: png })
  assert.equal(good.status, 200)
  const body = JSON.parse(good.body)
  assert.equal(body.ok, true)
  assert.equal(body.params.seed, 120058854)
  assert.equal(body.caption.characters.length, 2)
  const bad = await call(handler, { method: 'POST', url: '/nai-imagegen/api/png-meta?name=b.png', body: makePng(4, 4) })
  assert.equal(bad.status, 422)
  assert.ok(JSON.parse(bad.body).error)
})

// ------------------------------------------------ audit & optimization regressions --
await check('GET /config never exposes stored key tokens', async () => {
  const secret = 'pst-super-secret-regression-token-123456'
  await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/keys/add',
    body: JSON.stringify({ label: 'leak-check', token: secret })
  })
  const res = await call(handler, { url: '/nai-imagegen/api/config' })
  assert.equal(res.status, 200)
  assert.ok(!res.body.includes(secret), 'GET /config must not leak key token')
  const parsed = JSON.parse(res.body)
  assert.ok(Array.isArray(parsed.keys))
  assert.ok(parsed.keys.every((k) => !('token' in k)))
})

await check('KeyPool.addKey updating an existing fingerprint keeps id addressable', () => {
  const pool = new KeyPool({ call: async () => ({}) })
  pool.addKey({ id: 'old-id', label: 'first', token: 'pst-same-token-value-111' })
  pool.addKey({ id: 'new-id', label: 'renamed', token: 'pst-same-token-value-111' })
  assert.equal(pool.list().length, 1)
  assert.equal(pool.list()[0].id, 'new-id')
  const updated = pool.updateKey('new-id', { enabled: false })
  assert.equal(updated.id, 'new-id')
  assert.equal(updated.enabled, false)
  assert.equal(pool.list()[0].enabled, false)
  assert.equal(pool.removeKey('new-id'), true)
  assert.equal(pool.list().length, 0)
})

await check('generate() surfaces buildPayload validation errors as 400 without NAI_UNREACHABLE', async () => {
  await assert.rejects(
    () =>
      generate({
        baseUrl: 'https://image.novelai.net',
        token: 'pst-dummy',
        model: 'nai-diffusion-3',
        prompt: '1girl',
        vibes: [{ base64: 'QQ==', strength: 0.6, info: 0.7 }]
      }),
    (err) => {
      assert.equal(err.statusCode, 400)
      assert.notEqual(err.code, 'NAI_UNREACHABLE')
      assert.match(err.message, /氛围转移/)
      return true
    }
  )
})

await check('ucPresetText and artistById reject null/empty/boolean coercion to 0', () => {
  assert.equal(ucPresetText('nai-diffusion-5-full', null), '')
  assert.equal(ucPresetText('nai-diffusion-5-full', ''), '')
  assert.equal(ucPresetText('nai-diffusion-5-full', false), '')
  assert.equal(ucPresetText('nai-diffusion-5-full', undefined), '')
  assert.ok(ucPresetText('nai-diffusion-5-full', 0).length > 0)

  const fakeView = { byId: new Map([[0, { id: 0, name: 'zero' }]]) }
  assert.equal(artistById(fakeView, ''), null)
  assert.equal(artistById(fakeView, null), null)
  assert.equal(artistById(fakeView, false), null)
  assert.equal(artistById(fakeView, 0)?.name, 'zero')
})

await check('format.js ignores size inside <image_think> and parses lowercase fields', () => {
  const text = [
    '<image>',
    '<image_think>maybe size:512x512 in thinking</image_think>',
    'image###size:832x1216;',
    'scene: 1girl, outdoor;',
    'char1: red hair | centers: B2;',
    'char1 uc: hat;',
    'scene uc: blurry;###',
    '</image>'
  ].join('\n')
  const parsed = maybeParseImageBlock(text)
  assert.equal(parsed?.ok, true)
  assert.equal(parsed.width, 832)
  assert.equal(parsed.height, 1216)
  assert.equal(parsed.characters.length, 1)
  assert.equal(parsed.characters[0].negative, 'hat')
})

await check('png-meta handles UTF-16LE without mutating buffer, XMP-first JPEG, and truncated EXIF', () => {
  const outer = JSON.stringify({ Title: 'AI generated image', Software: 'NovelAI', Source: 'NovelAI Diffusion V5 0ADF9AB7', Comment: JSON.stringify(NAI_COMMENT) })
  const utf16le = Buffer.concat([Buffer.from('UNICODE\0', 'latin1'), Buffer.from(outer, 'utf16le')])
  // Build a little-endian TIFF with UTF-16LE UserComment
  const head = Buffer.alloc(8)
  head.write('II', 0, 'latin1')
  head.writeUInt16LE(42, 2)
  head.writeUInt32LE(8, 4)
  const ifd = Buffer.alloc(2 + 12 + 4)
  ifd.writeUInt16LE(1, 0)
  ifd.writeUInt16LE(0x9286, 2)
  ifd.writeUInt16LE(7, 4)
  ifd.writeUInt32LE(utf16le.length, 6)
  ifd.writeUInt32LE(8 + ifd.length, 10)
  const tiff = Buffer.concat([head, ifd, utf16le])
  const webp = makeWebp(tiff)
  const snapshot = Buffer.from(webp)
  const meta = readNaiImage(webp)
  assert.equal(meta.ok, true)
  assert.equal(meta.params.seed, 120058854)
  assert.ok(webp.equals(snapshot), 'readNaiImage must not mutate input buffer')

  // XMP-first JPEG followed by Exif APP1
  const xmpPayload = Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>', 'latin1')
  const xmpHead = Buffer.alloc(4)
  xmpHead[0] = 0xff
  xmpHead[1] = 0xe1
  xmpHead.writeUInt16BE(xmpPayload.length + 2, 2)
  const exifPayload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff])
  const exifHead = Buffer.alloc(4)
  exifHead[0] = 0xff
  exifHead[1] = 0xe1
  exifHead.writeUInt16BE(exifPayload.length + 2, 2)
  const xmpFirstJpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), xmpHead, xmpPayload, exifHead, exifPayload, Buffer.from([0xff, 0xd9])])
  assert.equal(readNaiImage(xmpFirstJpeg).ok, true)

  // Truncated EXIF segment should fail cleanly, never throw RangeError
  const trunc = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x0c]), Buffer.from('Exif\0\0II*\0', 'latin1'), Buffer.from([0xff, 0xd9])])
  assert.equal(readNaiImage(trunc).ok, false)
})

await check('importPresets rejects arrays and unrelated objects', async () => {
  await assert.rejects(() => importPresetsDoc([]), /对象|无效/)
  await assert.rejects(() => importPresetsDoc({ hello: 'world' }), /预设|无效|格式/)
})

await check('defineTool rejects unexpected extra arguments (additionalProperties: false)', async () => {
  const tool = defineTool({
    name: 'test_strict',
    description: 'strict check',
    parameters: { a: { type: 'string', required: true } },
    execute: async () => 'ok'
  })
  assert.equal(await tool.execute({ a: 'yes' }), 'ok')
  await assert.rejects(() => tool.execute({ a: 'yes', extra: 1 }), /not allowed/)
})

await check('nai_read_image emits real newlines and rejects non-image files', async () => {
  const registered = new Map()
  apply({
    tools: {
      register: (tool) => {
        registered.set(tool.name, tool)
        return () => {}
      }
    },
    webServer: { register: () => () => {} },
    effect: () => () => {},
    inject: () => {}
  })
  const readTool = registered.get('nai_read_image')
  assert.ok(readTool)
  const dir = await mkdtemp(join(tmpdir(), 'dsh-nai-readimg-'))
  try {
    const pngPath = join(dir, 'sample.png')
    const png = makeRgbaPng(4, 4, () => 255, [
      textChunkOf('Source', 'NovelAI Diffusion V5 0ADF9AB7'),
      textChunkOf('Comment', JSON.stringify(NAI_COMMENT))
    ])
    await writeFile(pngPath, png)
    const signal = new AbortController().signal
    const out = await readTool.execute({ path: pngPath }, { signal })
    const text = typeof out === 'string' ? out : String(out?.text ?? '')
    assert.ok(text.includes('\n'), 'output should use real newlines')
    assert.ok(!text.includes('\\n'), 'output must not contain double-escaped \\\\n')

    const txtPath = join(dir, 'not-an-image.txt')
    await writeFile(txtPath, 'hello world')
    await assert.rejects(() => readTool.execute({ path: txtPath }, { signal }), /PNG \/ WebP \/ JPEG|魔数/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

await check('client.js smoke test: module loads, codeButtons toggles cleanly, doctor passes client checks', async () => {
  const src = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  const { runInNewContext } = await import('node:vm')
  let loaded = null
  const createdNodes = []
  const makeEl = (tag) => {
    const attrs = new Map()
    const el = {
      tagName: String(tag).toUpperCase(),
      style: {},
      dataset: {},
      children: [],
      parentElement: null,
      textContent: '',
      className: '',
      setAttribute(k, v) { attrs.set(k, String(v)) },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null },
      removeAttribute(k) { attrs.delete(k) },
      append(...nodes) { for (const n of nodes) { if (n && typeof n === 'object') { n.parentElement = el; el.children.push(n) } } },
      appendChild(n) { el.append(n); return n },
      replaceChildren() { el.children = [] },
      remove() { el._removed = true },
      closest() { return null },
      querySelector() { return null },
      addEventListener() {}
    }
    createdNodes.push(el)
    return el
  }
  const hostEl = makeEl('div')
  const preEl = makeEl('pre')
  const codeEl = makeEl('code')
  codeEl.className = 'language-nai'
  codeEl.textContent = '1girl, solo, looking at viewer, masterpiece, best quality, blue hair, smiling, outdoors'
  preEl.querySelector = (sel) => (sel === 'code' ? codeEl : null)
  hostEl.append(preEl)
  const doc = {
    hidden: false,
    head: makeEl('head'),
    body: makeEl('body'),
    getElementById: () => null,
    createElement: makeEl,
    querySelectorAll: (sel) => (sel === 'pre' ? [preEl] : []),
    addEventListener() {},
    removeEventListener() {}
  }
  class FakeObserver {
    observe() {}
    disconnect() {}
  }
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(entry) { loaded = entry }
      }
    },
    document: doc,
    MutationObserver: FakeObserver,
    requestAnimationFrame: (fn) => fn(),
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    console,
    URL,
    Blob,
    fetch: async () => ({ ok: true, status: 200, text: async () => '{}' })
  }
  runInNewContext(src, sandbox, { filename: 'client.js' })
  assert.ok(loaded && typeof loaded.factory === 'function')
  const mod = loaded.factory((id) => {
    assert.equal(id, 'react')
    return { createElement: () => null, useState: (v) => [v, () => {}], useRef: (v) => ({ current: v }), useEffect: () => {}, useCallback: (fn) => fn, useMemo: (fn) => fn() }
  })
  // Toggling codeButtons on and off must iterate `decorated` (Map, not WeakMap) without throwing.
  const dispose = mod.installCodeButtons((k) => k)
  assert.equal(hostEl.getAttribute('data-nai-imagegen-block'), '1')
  dispose()
  assert.equal(hostEl.getAttribute('data-nai-imagegen-block'), null)

  // Verify doctor client checks still pass end-to-end via GET /doctor after dead-code cleanup.
  const docRes = await call(handler, { url: '/nai-imagegen/api/doctor' })
  const docReport = JSON.parse(docRes.body)
  const clientChecks = docReport.checks.filter((c) => /client|classifier|code-block|image menu|auto-render|floating studio|per-mode|prompt rewrite/i.test(c.name))
  assert.ok(clientChecks.length >= 6)
  for (const c of clientChecks) assert.equal(c.ok, true, `doctor check failed: ${c.name} (${c.detail})`)

  // Verify zh/en locale parity, prompt weight helper, and narrow isOurOutput matching.
  const zhKeys = Object.keys(mod.zh).sort()
  const enKeys = Object.keys(mod.en).sort()
  assert.deepEqual(zhKeys, enKeys, 'zh and en locale dictionaries must have identical keys')

  const bumped = mod.adjustSelectionWeight('1girl, blue hair, solo', 7, 16, 0.1)
  assert.equal(bumped.text, '1girl, 1.1::blue hair::, solo')
  const unwrapped = mod.adjustSelectionWeight(bumped.text, bumped.start, bumped.end, -0.1)
  assert.equal(unwrapped.text, '1girl, blue hair, solo')
  const parsed = mod.parsePromptTokens('1.2::masterpiece::, 1girl, -0.5::hat::')
  assert.equal(parsed.count, 3)
  assert.equal(parsed.weighted, 2)

  assert.equal(mod.isOurOutput({ src: 'https://example.com/banner.png', naturalWidth: 1024, naturalHeight: 768 }), false)
  assert.equal(mod.isOurOutput({ src: '/attachments/v1/objects/abc', naturalWidth: 832, naturalHeight: 1216 }), false)
  assert.equal(mod.isOurOutput({ src: '/attachments/v1/objects/abc', getAttribute: (key) => key === 'alt' ? '生成图片 · NAI 2026-03-19T13-25-40-555Z-2.png' : null }), true)
  assert.equal(mod.isOurOutput({ src: '/nai-imagegen/api/file?name=a.png', naturalWidth: 32, naturalHeight: 32 }), true)
})

await check('client.js matches fresh output of scripts/build-client.mjs', async () => {
  const onDisk = (await readFile(new URL('../client.js', import.meta.url), 'utf8')).replace(/\r\n/g, '\n')
  const fresh = await buildClientSource()
  assert.equal(onDisk, fresh, 'client.js must stay in sync with src/client/')
})

// ------------------------------------------------------ updater & about tests --
/** Build a minimal stored-entry ZIP buffer in pure Node for updater tests. */
function makeStoredZip(entries) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8')
    const dataBuf = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8')
    const crc = crc32(dataBuf)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0, 6)
    local.writeUInt16LE(0, 8) // STORE
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(dataBuf.length, 18)
    local.writeUInt32LE(dataBuf.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    locals.push(local, nameBuf, dataBuf)

    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE(20, 4)
    cd.writeUInt16LE(20, 6)
    cd.writeUInt16LE(0, 8)
    cd.writeUInt16LE(0, 10)
    cd.writeUInt32LE(crc, 16)
    cd.writeUInt32LE(dataBuf.length, 20)
    cd.writeUInt32LE(dataBuf.length, 24)
    cd.writeUInt16LE(nameBuf.length, 28)
    cd.writeUInt32LE(offset, 42)
    centrals.push(cd, nameBuf)
    offset += local.length + nameBuf.length + dataBuf.length
  }
  const cdBuf = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cdBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cdBuf, eocd])
}

await check('updater semver, mirror URL, and SHA256SUMS helpers work accurately', () => {
  assert.equal(compareSemver('0.9.8', '0.10.0'), -1)
  assert.equal(compareSemver('v1.0.0', '1.0.0'), 0)
  assert.equal(compareSemver('1.0.0-rc.1', '1.0.0'), -1)
  assert.equal(compareSemver('1.2.3', '1.2.2'), 1)

  assert.equal(
    applyMirrorUrl('https://github.com/a/b/releases/download/v1/x.zip', 'https://gh-proxy.com/'),
    'https://gh-proxy.com/https://github.com/a/b/releases/download/v1/x.zip'
  )
  assert.equal(applyMirrorUrl('https://api.github.com/repos/a/b', 'https://gh-proxy.com/'), 'https://api.github.com/repos/a/b')
  assert.equal(applyMirrorUrl('https://github.com/a/b', ''), 'https://github.com/a/b')

  const sums = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  dist/foo.zip\nbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb *bar.zip\n'
  assert.equal(parseSha256Sums(sums, 'foo.zip'), 'a'.repeat(64))
  assert.equal(parseSha256Sums(sums, 'bar.zip'), 'b'.repeat(64))
  assert.equal(parseSha256Sums(sums, 'missing.zip'), null)
})

await check('extractReleaseZip rejects Zip Slip traversal entries', async () => {
  const badZip = makeStoredZip([
    { name: 'dsh-nai-imagegen-friend/plugin/dsh-nai-imagegen/package.json', data: '{"version":"1.0.0"}' },
    { name: 'dsh-nai-imagegen-friend/plugin/dsh-nai-imagegen/../../escape.txt', data: 'evil' }
  ])
  const stage = await mkdtemp(join(tmpdir(), 'dsh-nai-zipslip-'))
  try {
    await assert.rejects(() => extractReleaseZip(badZip, stage), /outside the allowed directory/)
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
})

await check('unzip keeps 64-entry cap for NovelAI images while extractReleaseZip unpacks >64-entry releases', async () => {
  const entries = [
    { name: 'dsh-nai-imagegen-friend/plugin/dsh-nai-imagegen/package.json', data: '{"version":"1.0.9"}' },
    { name: 'dsh-nai-imagegen-friend/plugin/dsh-nai-imagegen/index.js', data: 'export const ok = true\n' },
    { name: 'dsh-nai-imagegen-friend/plugin/dsh-nai-imagegen/client.js', data: '// client\n' },
    { name: 'dsh-nai-imagegen-friend/plugin/dsh-nai-imagegen/antigravity/package.json', data: '{"version":"1.0.9"}' }
  ]
  for (let i = 0; i < 116; i += 1) {
    entries.push({ name: `dsh-nai-imagegen-friend/plugin/dsh-nai-imagegen/lib/part-${i}.js`, data: `export const n = ${i}\n` })
  }
  const largeZip = makeStoredZip(entries)
  assert.throws(() => unzip(largeZip), /too many entries \(120 > 64\)/)
  assert.equal(unzip(largeZip, { maxEntries: 4096 }).length, 120)

  const stage = await mkdtemp(join(tmpdir(), 'dsh-nai-largezip-'))
  try {
    const res = await extractReleaseZip(largeZip, stage)
    assert.equal(res.version, '1.0.9')
    assert.equal(res.files.length, 120)
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
})

await check('updater checks GitHub release with ETag/304 and applies ZIP update with SHA256, backup, and user-file preservation', async () => {
  const fakeRoot = await mkdtemp(join(tmpdir(), 'dsh-nai-updroot-'))
  let server = null
  try {
    await writeFile(join(fakeRoot, 'package.json'), JSON.stringify({ name: 'dsh-nai-imagegen', version: '0.9.8', repository: { url: 'https://github.com/kalinkamineral/dsh-nai-imagegen.git' } }))
    await writeFile(join(fakeRoot, 'index.js'), 'export const v = "old"\n')
    await writeFile(join(fakeRoot, 'client.js'), '// old client\n')
    await writeFile(join(fakeRoot, 'stale.js'), '// removed in new release\n')
    await writeFile(join(fakeRoot, 'config.local.json'), '{"keep":"me"}\n')
    await mkdir(join(fakeRoot, 'assets', 'thumbs'), { recursive: true })
    await writeFile(join(fakeRoot, 'assets', 'thumbs', 'keep.webp'), 'thumb-bytes')

    const zipName = 'dsh-nai-imagegen-friend-v0.9.9.zip'
    const zipBuf = makeStoredZip([
      { name: 'dsh-nai-imagegen-friend/README-friend.md', data: '# Friend\n' },
      { name: 'dsh-nai-imagegen-friend/plugin/dsh-nai-imagegen/package.json', data: JSON.stringify({ name: 'dsh-nai-imagegen', version: '0.9.9' }) },
      { name: 'dsh-nai-imagegen-friend/plugin/dsh-nai-imagegen/index.js', data: 'export const v = "new"\n' },
      { name: 'dsh-nai-imagegen-friend/plugin/dsh-nai-imagegen/client.js', data: '// new client\n' }
    ])
    const shaHex = createHash('sha256').update(zipBuf).digest('hex')
    let apiHits = 0

    server = createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1')
      if (u.pathname === '/repos/kalinkamineral/dsh-nai-imagegen/releases/latest') {
        apiHits += 1
        if (req.headers['if-none-match'] === '"etag-099"') {
          res.writeHead(304)
          return res.end()
        }
        const addr = server.address()
        const origin = `http://127.0.0.1:${addr.port}`
        const body = JSON.stringify({
          tag_name: 'v0.9.9',
          name: 'v0.9.9 Desktop Studio',
          body: 'New About tab and auto-updater',
          html_url: `${origin}/release`,
          published_at: '2026-11-28T00:00:00Z',
          assets: [
            { name: zipName, size: zipBuf.length, browser_download_url: `${origin}/redirect-zip` },
            { name: 'SHA256SUMS.txt', size: 100, browser_download_url: `${origin}/SHA256SUMS.txt` }
          ]
        })
        res.writeHead(200, { 'Content-Type': 'application/json', ETag: '"etag-099"' })
        return res.end(body)
      }
      if (u.pathname === '/redirect-zip') {
        res.writeHead(302, { Location: `/download/${zipName}` })
        return res.end()
      }
      if (u.pathname === `/download/${zipName}`) {
        res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': zipBuf.length })
        return res.end(zipBuf)
      }
      if (u.pathname === '/SHA256SUMS.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain' })
        return res.end(`${shaHex}  ${zipName}\n`)
      }
      res.writeHead(404)
      res.end()
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const apiBaseUrl = `http://127.0.0.1:${server.address().port}`

    const checked = await checkForUpdates({ packageRoot: fakeRoot, force: true, apiBaseUrl })
    assert.equal(checked.installMode, 'zip')
    assert.equal(checked.update.available, true)
    assert.equal(checked.update.latest.version, '0.9.9')

    const applied = await applyUpdate({ packageRoot: fakeRoot, apiBaseUrl })
    assert.equal(applied.version, '0.9.9')
    assert.equal(applied.update.appliedVersion, '0.9.9')
    assert.equal(await readFile(join(fakeRoot, 'index.js'), 'utf8'), 'export const v = "new"\n')
    assert.equal(await readFile(join(fakeRoot, 'config.local.json'), 'utf8'), '{"keep":"me"}\n')
    assert.equal(await readFile(join(fakeRoot, 'assets', 'thumbs', 'keep.webp'), 'utf8'), 'thumb-bytes')
    // Stale managed file must be removed
    await assert.rejects(() => readFile(join(fakeRoot, 'stale.js'), 'utf8'))
    assert.ok(apiHits >= 1)
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve))
    await rm(fakeRoot, { recursive: true, force: true })
  }
})

await check('GET /about and GET /diagnostics answer cleanly without leaking tokens', async () => {
  const aboutRes = await call(handler, { url: '/nai-imagegen/api/about' })
  assert.equal(aboutRes.status, 200)
  const aboutBody = JSON.parse(aboutRes.body)
  assert.equal(aboutBody.name, 'dsh-nai-imagegen')
  assert.ok(typeof aboutBody.version === 'string' && aboutBody.version.length > 0)
  assert.ok(aboutBody.installMode === 'git' || aboutBody.installMode === 'zip')

  const diagRes = await call(handler, { url: '/nai-imagegen/api/diagnostics' })
  assert.equal(diagRes.status, 200)
  assert.ok(!diagRes.body.includes('pst-super-secret-regression-token'), 'GET /diagnostics must never expose tokens')
  const diagBody = JSON.parse(diagRes.body)
  assert.equal(diagBody.plugin.name, 'dsh-nai-imagegen')
  assert.equal('token' in diagBody.config, false)
  assert.equal('keys' in diagBody.config, false)
})

await check('market import normalizes colon keys, single-segment keys, and world books while still rejecting bad entries', async () => {
  const { validateCatalog, importMarket, loadMarket } = await import('../lib/market.js')
  const catalog = {
    schemaVersion: 1,
    kind: 'tag',
    libraries: [
      { id: 'lib-const', name: '标签库 9.5 · 常驻', active: true, kind: 'constant' },
      { id: 'lib-comp', name: '标签库 9.5 · 构图', active: true, kind: 'composition' },
      { id: 'lib-feat', name: '标签库 9.5 · 特征', active: true, kind: 'feature' }
    ],
    entries: [
      { id: 'e1', libraryId: 'lib-const', key: '通用·分级', value: 'SFW/NSFW' },
      { id: 'e2', libraryId: 'lib-comp', key: '背景：卧室', value: 'bedroom, on bed' },
      { id: 'e3', libraryId: 'lib-feat', key: '精灵', value: 'elf, pointy ears' },
      { id: 'e4', libraryId: 'lib-comp', key: '动作/姿势/性爱：其他版本1·变体', value: '> 标题\nstanding, smile' }
    ]
  }
  assert.deepEqual(validateCatalog(catalog), [])
  const imported = await importMarket(catalog)
  assert.equal(imported.ok, true)
  assert.equal(imported.count, 4)
  assert.equal(imported.normalizedKeys, 3)
  const loaded = await loadMarket()
  assert.deepEqual(
    loaded.catalog.entries.map((e) => e.key),
    ['通用·分级', '背景·卧室', '标签库 9.5·特征·精灵', '动作/姿势/性爱·其他版本1·变体']
  )

  // World-book conversion works directly too.
  const wbImported = await importMarket(
    { entries: { 0: { uid: 1, comment: '背景：教室', content: 'classroom, desk' } } },
    { fallbackName: '世界书测试' }
  )
  assert.equal(wbImported.count, 1)

  // Empty segments and review placeholders are still rejected.
  const badProblems = validateCatalog({
    kind: 'tag',
    libraries: [{ id: 'l1', name: 'L1' }],
    entries: [
      { id: 'b1', libraryId: 'l1', key: '服装··衬衫', value: 'shirt' },
      { id: 'b2', libraryId: 'l1', key: '待审核-服装·衬衫', value: 'shirt' }
    ]
  })
  assert.equal(badProblems.length, 2)
})

await check('smart import merges distinct books and concurrent tag catalogs without silently dropping collisions', async () => {
  const { importAnyLibrary } = await import('../lib/library-import.js')
  const { importMarket, loadMarket } = await import('../lib/market.js')
  const catalog = (id) => ({ kind: 'tag', libraries: [{ id, name: id }], entries: [{ libraryId: id, id: '1', key: 'demo', value: id }] })
  await importMarket(catalog('original'))
  const book = (name, content) => importAnyLibrary({ payload: { entries: { 0: { uid: 0, comment: 'cover', content } } }, filename: name + '.json', syncIndex: false })
  await Promise.all([book('a', 'sun'), book('b', 'sky'), importAnyLibrary({ payload: catalog('new'), syncIndex: false })])
  const added = await book('b', 'cloud')
  assert.equal(added.count, 1)
  assert.equal(added.total, 4)
  const { catalog: merged } = await loadMarket()
  assert.deepEqual(merged.entries.map((entry) => entry.value).sort(), ['cloud', 'new', 'original', 'sun'])
  assert.equal(new Set(merged.entries.map((entry) => entry.id)).size, 4)
})

await check('library rebuildIndex recognises kind=tag and kind=character envelopes and skips JSON arrays', async () => {
  const { rebuildIndex, lookup, resolveCharacter } = await import('../lib/library.js')
  const dir = await mkdtemp(join(tmpdir(), 'nai-lib-rebuild-'))
  const srcDir = join(dir, 'src')
  const outDir = join(dir, 'idx')
  try {
    await mkdir(srcDir, { recursive: true })
    await writeFile(
      join(srcDir, '标签库.json'),
      JSON.stringify({
        schemaVersion: 1,
        kind: 'tag',
        libraries: [
          { id: 't1', name: '标签库 9.5 · 构图' },
          { id: 't2', name: '常规模板 5.25' }
        ],
        entries: [
          { id: 'tag95-uid86', libraryId: 't1', key: '背景：卧室', value: 'bedroom, pillow' },
          { id: 'reg-1', libraryId: 't2', key: '紧身裙', value: 'tight dress' }
        ]
      })
    )
    await writeFile(
      join(srcDir, '角色库.json'),
      JSON.stringify({
        schemaVersion: 1,
        kind: 'character',
        groups: [{ id: 'g1', name: '碧蓝档案', active: true, order: 0 }],
        characters: [
          { id: 'fan85-uid63', groupId: 'g1', name: '阿慈谷日富美', keywords: ['日富美'], fixedFeatures: 'hifumi (blue_archive), yellow_halo', variableFeatures: [] }
        ]
      })
    )
    // Top-level array (like 画师库.json) must be ignored cleanly by rebuildIndex.
    await writeFile(join(srcDir, '画师库.json'), JSON.stringify([{ name: 'demo', positivePrompt: 'artist:demo', negativePrompt: '' }]))

    const res = await rebuildIndex({ sourceDir: srcDir, libraryDir: outDir })
    const libs = res.written.map((w) => w.library).sort()
    assert.deepEqual(libs, ['同人库8.5', '常规模板5.25', '标签库9.5'])

    const found = await lookup('卧室', { libraryDir: outDir })
    assert.ok(found.hits.some((h) => h.content.includes('bedroom')))
    const resolved = await resolveCharacter('日富美', { libraryDir: outDir })
    assert.ok(resolved.hits.some((h) => h.content.includes('hifumi (blue_archive)')))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

await check('POST /libraries/import auto-detects and imports artist, character, and tag libraries end-to-end', async () => {
  const { detectLibraryKind } = await import('../lib/library-import.js')
  const artistPayload = [
    { name: '测试画风A', sequence: 0, positivePrompt: 'artist:alpha, masterpiece', negativePrompt: 'lowres', referenceImage: null },
    { name: '测试画风B', sequence: 1, positivePrompt: 'artist:beta, highres', negativePrompt: '', referenceImage: null }
  ]
  const wrappedArtists = { artists: [{ name: '包装画风', positive: 'artist:gamma', negative: 'blurry' }] }
  const charPayload = {
    schemaVersion: 1,
    kind: 'character',
    groups: [{ id: 'g-auto', name: '自动分组', active: true, order: 0 }],
    characters: [{ id: 'c-auto-1', groupId: 'g-auto', name: '测试角色', keywords: ['测试角色'], fixedFeatures: 'silver hair, red eyes', variableFeatures: [] }]
  }
  const tagPayload = {
    schemaVersion: 1,
    kind: 'tag',
    libraries: [{ id: 'lib-auto', name: 'SEX 模板 9.2 · 服装' }],
    entries: [{ id: 'e-auto-1', libraryId: 'lib-auto', key: '汉服', value: '> 汉服\nhanfu, chinese clothes' }]
  }

  assert.equal(detectLibraryKind(artistPayload), 'artist')
  assert.equal(detectLibraryKind(wrappedArtists), 'artist')
  assert.equal(detectLibraryKind(charPayload), 'character')
  assert.equal(detectLibraryKind(tagPayload), 'tag')

  const rArt = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/libraries/import',
    body: JSON.stringify({ rawText: `\uFEFF${JSON.stringify(artistPayload)}`, filename: '画师库.json' })
  })
  assert.equal(rArt.status, 200, rArt.body)
  const bArt = JSON.parse(rArt.body)
  assert.equal(bArt.detected, 'artist')
  assert.equal(bArt.group, '画师库')
  assert.equal(bArt.added, 2)

  // Importing a second wrapped archive keeps the first archive group intact.
  const rArt2 = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/artists/import',
    body: JSON.stringify({ payload: wrappedArtists, filename: '补充画师.json' })
  })
  assert.equal(rArt2.status, 200, rArt2.body)
  const bArt2 = JSON.parse(rArt2.body)
  assert.equal(bArt2.count, 3)

  const rChar = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/libraries/import',
    body: JSON.stringify({ payload: charPayload, filename: '角色库.json' })
  })
  assert.equal(rChar.status, 200, rChar.body)
  const bChar = JSON.parse(rChar.body)
  assert.equal(bChar.detected, 'character')
  assert.equal(bChar.characters, 1)

  const rTag = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/libraries/import',
    body: JSON.stringify({ payload: tagPayload, filename: '标签库.json' })
  })
  assert.equal(rTag.status, 200, rTag.body)
  const bTag = JSON.parse(rTag.body)
  assert.equal(bTag.detected, 'tag')
  assert.equal(bTag.count, 1)
  assert.ok(bTag.written.some((w) => w.library === 'SEX模板9.2'))
})

await check('artist positiveSuffix and virtual folders (artists & gallery) round-trip cleanly via HTTP routes', async () => {
  // 1. Artist positiveSuffix
  const saved = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/artists/user/save',
    body: JSON.stringify({
      name: '带后置画风',
      positivePrompt: 'artist:front_tag',
      positiveSuffix: 'year 2026, cinematic lighting',
      negativePrompt: 'blurry'
    })
  })
  assert.equal(saved.status, 200, saved.body)
  const created = JSON.parse(saved.body)
  assert.equal(created.entry.positiveSuffix, 'year 2026, cinematic lighting')

  // 2. Artist virtual folder create -> assign -> filter -> delete
  const afCreate = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/artists/folders/save',
    body: JSON.stringify({ name: '精选厚涂' })
  })
  assert.equal(afCreate.status, 200, afCreate.body)
  const afId = JSON.parse(afCreate.body).folder.id

  const afAssign = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/artists/folders/assign',
    body: JSON.stringify({ ids: [created.id], folderId: afId })
  })
  assert.equal(afAssign.status, 200, afAssign.body)

  const afList = await call(handler, { url: `/nai-imagegen/api/artists?folder=${encodeURIComponent(afId)}` })
  assert.equal(afList.status, 200)
  const afBody = JSON.parse(afList.body)
  assert.equal(afBody.artists.length, 1)
  assert.equal(afBody.artists[0].id, created.id)
  assert.equal(afBody.artists[0].folderId, afId)

  const afDel = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/artists/folders/delete',
    body: JSON.stringify({ id: afId })
  })
  assert.equal(afDel.status, 200)

  // 3. Gallery virtual folders create -> assign -> filter -> delete
  const gfCreate = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/gallery/folders/save',
    body: JSON.stringify({ name: '壁纸精选' })
  })
  assert.equal(gfCreate.status, 200, gfCreate.body)
  const gfId = JSON.parse(gfCreate.body).folder.id

  const gfAssign = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/gallery/folders/assign',
    body: JSON.stringify({ names: ['sample-1.png'], folderId: gfId })
  })
  assert.equal(gfAssign.status, 200, gfAssign.body)

  const gfDel = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/gallery/folders/delete',
    body: JSON.stringify({ id: gfId })
  })
  assert.equal(gfDel.status, 200)
})

await check('Danbooru tag search and mergeMarket preserve existing user catalog while adding Danbooru categories', async () => {
  const { createServer } = await import('node:http')
  const { formatDanbooruTag, searchDanbooruTags, fetchDanbooruCatalog } = await import('../lib/danbooru.js')
  const { importMarket, mergeMarket, loadMarket } = await import('../lib/market.js')

  assert.equal(formatDanbooruTag('white_shirt', 0), 'white shirt')
  assert.equal(formatDanbooruTag('torino_aqua', 1), 'artist:torino aqua')
  assert.equal(formatDanbooruTag('^_^', 0), '^_^')

  const server = createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1')
    if (u.pathname === '/tags.json') {
      const cat = Number(u.searchParams.get('search[category]') ?? 0)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify([
          { id: 100 + cat, name: cat === 1 ? 'mika_pikazo' : 'long_hair', category: cat, post_count: 52000 }
        ])
      )
      return
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = `http://127.0.0.1:${server.address().port}`
  try {
    const found = await searchDanbooruTags({ query: 'hair', category: 0, baseUrl })
    assert.equal(found.tags.length, 1)
    assert.equal(found.tags[0].tag, 'long hair')

    await importMarket({
      schemaVersion: 1,
      kind: 'tag',
      libraries: [{ id: 'my-lib', name: '我的自建库' }],
      entries: [{ id: 'my-1', libraryId: 'my-lib', key: '服装·白衬衫', value: 'white shirt' }]
    })
    const dbCatalog = await fetchDanbooruCatalog({ categories: [0, 1], perCategory: 10, baseUrl })
    const merged = await mergeMarket(dbCatalog)
    assert.equal(merged.ok, true)
    const after = await loadMarket()
    assert.ok(after.catalog.libraries.some((l) => l.id === 'my-lib'), 'existing user library must survive Danbooru merge')
    assert.ok(after.catalog.libraries.some((l) => l.id === 'danbooru-general'))
    assert.ok(after.catalog.entries.some((e) => e.value === 'artist:mika pikazo'))
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

await check('buildPayload encodes NovelAI V4.5 and V5 Precise Reference (character, style, V5 outfit & preferSameOutfit)', () => {
  const b64 = Buffer.from('fake-png-bytes').toString('base64')
  const v5Body = buildPayload({
    prompt: '1girl, standing',
    model: 'nai-diffusion-5-full',
    width: 832,
    height: 1216,
    steps: 28,
    scale: 5,
    sampler: 'k_euler_ancestral',
    preciseRefs: [
      { base64: `data:image/png;base64,${b64}`, type: 'character', strength: 2.5, fidelity: 0.8, preferSameOutfit: true },
      { base64: b64, type: 'outfit', strength: 1.2, fidelity: 1.0 },
      { base64: b64, type: 'character&style', strength: 1.0, fidelity: 0.5, preferSameOutfit: false }
    ]
  })
  assert.deepEqual(v5Body.parameters.director_reference_images, [b64, b64, b64])
  assert.deepEqual(v5Body.parameters.director_reference_strength_values, [2.5, 1.2, 1.0])
  assert.deepEqual(v5Body.parameters.director_reference_secondary_strength_values, [0, 0, 0])
  assert.deepEqual(v5Body.parameters.director_reference_information_extracted, [1, 1, 1])
  assert.equal(v5Body.parameters.director_reference_descriptions[0].caption.base_caption, 'character_mainoutfit')
  assert.equal(v5Body.parameters.director_reference_descriptions[1].caption.base_caption, 'costume')
  assert.equal(v5Body.parameters.director_reference_descriptions[2].caption.base_caption, 'character&style_anyoutfit')

  // V4.5 clamps strength to 1.0 and rejects outfit reference.
  const v45Body = buildPayload({
    prompt: '1girl',
    model: 'nai-diffusion-4-5-full',
    width: 832,
    height: 1216,
    steps: 28,
    scale: 5,
    sampler: 'k_euler_ancestral',
    preciseRefs: [{ base64: b64, type: 'character&style', strength: 3, fidelity: 0.6 }]
  })
  assert.deepEqual(v45Body.parameters.director_reference_strength_values, [1])
  assert.deepEqual(v45Body.parameters.director_reference_secondary_strength_values, [0.4])
  assert.equal(v45Body.parameters.director_reference_descriptions[0].caption.base_caption, 'character&style')

  assert.throws(
    () =>
      buildPayload({
        prompt: '1girl',
        model: 'nai-diffusion-4-5-full',
        width: 832,
        height: 1216,
        steps: 28,
        scale: 5,
        sampler: 'k_euler_ancestral',
        preciseRefs: [{ base64: b64, type: 'outfit', strength: 1, fidelity: 1 }]
      }),
    /V5/
  )
  assert.throws(
    () =>
      buildPayload({
        prompt: '1girl',
        model: 'nai-diffusion-3',
        width: 832,
        height: 1216,
        steps: 28,
        scale: 5,
        sampler: 'k_euler_ancestral',
        preciseRefs: [{ base64: b64, type: 'character', strength: 1, fidelity: 1 }]
      }),
    /V4\.5|V5/
  )
})

await check('precise reference presets save, list, serve image, and delete cleanly via HTTP routes', async () => {
  // Minimal valid 1x1 PNG
  const png1x1 = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex'
  )
  const dataUrl = `data:image/png;base64,${png1x1.toString('base64')}`

  const saved = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/precise-refs/save',
    body: JSON.stringify({
      label: '看板娘设定图',
      type: 'outfit',
      strength: 2.2,
      fidelity: 0.9,
      preferSameOutfit: true,
      dataUrl
    })
  })
  assert.equal(saved.status, 200, saved.body)
  const item = JSON.parse(saved.body).item
  assert.equal(item.label, '看板娘设定图')
  assert.equal(item.type, 'outfit')
  assert.equal(item.strength, 2.2)

  const listed = await call(handler, { url: '/nai-imagegen/api/precise-refs' })
  assert.equal(listed.status, 200)
  assert.ok(JSON.parse(listed.body).items.some((r) => r.id === item.id))

  const imgRes = await call(handler, { url: `/nai-imagegen/api/precise-ref-image?id=${encodeURIComponent(item.id)}` })
  assert.equal(imgRes.status, 200)
  assert.equal(imgRes.headers['Content-Type'], 'image/png')

  const deleted = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/precise-refs/delete',
    body: JSON.stringify({ id: item.id })
  })
  assert.equal(deleted.status, 200)
  assert.equal(JSON.parse(deleted.body).items.some((r) => r.id === item.id), false)
})

await check('i18n dictionaries zh.js and en.js maintain 100% key parity', async () => {
  const loadCjsDict = async (relPath) => {
    const mod = { exports: {} }
    const src = await readFile(new URL(relPath, import.meta.url), 'utf8')
    vm.runInNewContext(src, { module: mod, exports: mod.exports })
    return mod.exports
  }
  const zh = await loadCjsDict('../src/client/i18n/zh.js')
  const en = await loadCjsDict('../src/client/i18n/en.js')
  const zhKeys = Object.keys(zh)
  const enKeys = Object.keys(en)
  const missingInEn = zhKeys.filter((k) => !(k in en))
  const missingInZh = enKeys.filter((k) => !(k in zh))
  assert.deepEqual(missingInEn, [], `Keys missing in en.js: ${missingInEn.join(', ')}`)
  assert.deepEqual(missingInZh, [], `Keys missing in zh.js: ${missingInZh.join(', ')}`)
  assert.ok(zhKeys.length >= 650)
})

await check('artists smart style tags, top artist extraction, and overwriteDuplicates index building', async () => {
  assert.equal(normalizeNameKey('  【厚涂】Mika（V2）  '), normalizeNameKey('[厚涂]mika(v2)'))
  assert.equal(normalizePromptKey('artist:ask ,  1girl,  impasto '), normalizePromptKey('artist:ask, 1girl, impasto'))

  const tags = extractStyleTags('赛璐璐清新感', 'artist:mika_pikazo, flat color, watercolor, cinematic lighting')
  assert.ok(tags.includes('平涂/赛璐璐'))
  assert.ok(tags.includes('水彩/淡彩'))
  assert.ok(tags.includes('电影光影'))

  const top = extractTopArtists('{artist:ask}, 1.2::artist:mika_pikazo::, [artist:ciloranko], masterpiece')
  assert.deepEqual(top, ['ask', 'mika pikazo', 'ciloranko'])

  const dir = await mkdtemp(join(tmpdir(), 'nai-art-ow-'))
  try {
    const png1x1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    const arch1 = join(dir, 'pack1.json')
    const arch2 = join(dir, 'pack2.json')
    const idxPath = join(dir, 'index.json')
    await writeFile(
      arch1,
      JSON.stringify([
        { name: '光影厚涂A', sequence: 1, positivePrompt: 'artist:ask, impasto', negativePrompt: 'lowres', referenceImage: png1x1 },
        { name: '淡彩水彩B', sequence: 2, positivePrompt: 'artist:rella, watercolor', negativePrompt: 'bad' }
      ])
    )
    await writeFile(
      arch2,
      JSON.stringify([
        // Same normalized name, updated prompt, no referenceImage -> should overwrite prompt while keeping arch1's image!
        { name: '  光影厚涂a ', sequence: 1, positivePrompt: 'artist:ask, impasto, cinematic lighting', negativePrompt: 'lowres' },
        // Different name, identical normalized prompt to B -> should overwrite in place!
        { name: '淡彩水彩B-重命名版', sequence: 2, positivePrompt: 'artist:rella ,  watercolor ', negativePrompt: 'bad' }
      ])
    )
    const built = await buildArtistIndex({ sourceFiles: [arch1, arch2], indexPath: idxPath, overwriteDuplicates: true })
    assert.equal(built.count, 2)
    assert.ok(built.overwritten >= 2)
    const idxDoc = JSON.parse(await readFile(idxPath, 'utf8'))
    assert.equal(idxDoc.entries.length, 2)
    assert.match(idxDoc.entries[0].positivePrompt, /cinematic lighting/)
    assert.ok(idxDoc.entries[0].image !== null, 'existing referenceImage must survive overwrite when newer record lacks one')
    assert.equal(idxDoc.entries[1].name, '淡彩水彩B-重命名版')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

await check('artists HTTP routes support favorites, styleTag filter, overwrite-on-import, and dedupe preserving user metadata', async () => {
  // Import an artist archive via /artists/import
  const imp1 = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/artists/import',
    body: JSON.stringify({
      filename: '乱糟糟导入文件名_v1.json',
      payload: [
        { name: '厚涂光影串', positivePrompt: 'artist:ask, impasto, cinematic lighting', negativePrompt: 'lowres' },
        { name: '水彩清透串', positivePrompt: 'artist:rella, watercolor, pastel', negativePrompt: 'lowres' }
      ]
    })
  })
  assert.equal(imp1.status, 200, imp1.body)

  const listAll = JSON.parse((await call(handler, { url: '/nai-imagegen/api/artists?limit=100' })).body)
  const target = listAll.artists.find((a) => a.name === '厚涂光影串')
  assert.ok(target, 'imported artist should be listed')
  assert.ok(Array.isArray(listAll.styleTags) && listAll.styleTags.some((s) => s.tag === '厚涂'))

  // Favorite toggle & filter
  const favRes = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/artists/favorite',
    body: JSON.stringify({ id: target.id, favorite: true })
  })
  assert.equal(favRes.status, 200)
  const favList = JSON.parse((await call(handler, { url: '/nai-imagegen/api/artists?favorite=1' })).body)
  assert.equal(favList.favoriteCount >= 1, true)
  assert.ok(favList.artists.some((a) => a.id === target.id && a.favorite === true))

  // StyleTag filter
  const wcList = JSON.parse((await call(handler, { url: `/nai-imagegen/api/artists?styleTag=${encodeURIComponent('水彩/淡彩')}` })).body)
  assert.ok(wcList.artists.some((a) => a.name === '水彩清透串'))
  assert.equal(wcList.artists.some((a) => a.name === '厚涂光影串'), false)

  // Save a duplicate custom user entry with same name, then run /artists/dedupe
  const userSave = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/artists/user/save',
    body: JSON.stringify({
      name: '厚涂光影串',
      positivePrompt: 'artist:ask, impasto, cinematic lighting, masterpiece',
      negativePrompt: 'lowres'
    })
  })
  assert.equal(userSave.status, 200)
  const deduped = JSON.parse((await call(handler, { method: 'POST', url: '/nai-imagegen/api/artists/dedupe', body: '{}' })).body)
  assert.equal(deduped.ok, true)
  assert.ok(deduped.mergedUser >= 1, 'duplicate user entry matching archive name should merge cleanly')

  const afterDedupe = JSON.parse((await call(handler, { url: '/nai-imagegen/api/artists?limit=100' })).body)
  const matches = afterDedupe.artists.filter((a) => a.name === '厚涂光影串')
  assert.equal(matches.length, 1, 'only one merged entry should remain for 厚涂光影串')
  assert.equal(matches[0].favorite, true, 'favorite flag must survive deduplication')
  assert.equal(matches[0].folderId, 'af-default', 'default collection folder af-default is auto-assigned on favorite')

  // Default collection folders (af-default & gf-default) exist out-of-the-box and resist accidental deletion
  assert.ok(afterDedupe.folders.some((f) => f.id === 'af-default' && f.builtin === true))
  const delDefaultArtistFolder = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/artists/folders/delete',
    body: JSON.stringify({ id: 'af-default' })
  })
  assert.equal(delDefaultArtistFolder.status, 400)

  const galRes = JSON.parse((await call(handler, { url: '/nai-imagegen/api/gallery?limit=10' })).body)
  assert.ok(Array.isArray(galRes.folders) && galRes.folders.some((f) => f.id === 'gf-default' && f.builtin === true))
  const delDefaultGalFolder = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/gallery/folders/delete',
    body: JSON.stringify({ id: 'gf-default' })
  })
  assert.equal(delDefaultGalFolder.status, 400)

  // Batch delete artist strings (both archive entry and user entry) + auto-clear active artistId
  const water = afterDedupe.artists.find((a) => a.name === '水彩清透串')
  assert.ok(water, 'second archive artist should exist before batch delete')
  const extraUser = JSON.parse(
    (
      await call(handler, {
        method: 'POST',
        url: '/nai-imagegen/api/artists/user/save',
        body: JSON.stringify({ name: '临时待删自建串', positivePrompt: 'artist:temp_user', negativePrompt: '' })
      })
    ).body
  )
  await call(handler, { method: 'POST', url: '/nai-imagegen/api/config', body: JSON.stringify({ artistId: water.id }) })
  const batchDel = await call(handler, {
    method: 'POST',
    url: '/nai-imagegen/api/artists/batch-delete',
    body: JSON.stringify({ ids: [water.id, extraUser.id] })
  })
  assert.equal(batchDel.status, 200, batchDel.body)
  const batchDelBody = JSON.parse(batchDel.body)
  assert.equal(batchDelBody.deletedCount, 2)
  assert.equal(batchDelBody.status.artistId, -1, 'active artistId must reset to -1 when batch-deleted')
  const afterBatch = JSON.parse((await call(handler, { url: '/nai-imagegen/api/artists?limit=100' })).body)
  assert.equal(afterBatch.artists.some((a) => a.id === water.id || a.id === extraUser.id), false)
  assert.equal(afterBatch.artists.some((a) => a.id === matches[0].id), true, 'surviving archive ID must not shift')
})

await check('client bundle includes v1.0.4 pointer-captured viewer zoom/drag, QuotaGauge, CollectionPickerModal, and progress bar', async () => {
  const built = await buildClientSource()
  assert.match(built, /function QuotaGauge\(/)
  assert.match(built, /function ArtistGallery\(/)
  assert.match(built, /function CollectionPickerModal\(/)
  assert.match(built, /nai-s-ref-card/)
  assert.match(built, /nai-s-ldr-ring/)
  assert.match(built, /nai-s-render-prog/)
  assert.doesNotMatch(built, /nai-shimmer/)
  assert.match(built, /clampPan\(/)
  assert.match(built, /setPointerCapture/)
  assert.doesNotMatch(built, /replay\(frame,/)
  assert.doesNotMatch(built, /addEventListener\('pointerleave',\s*\(\)\s*=>\s*\{\s*if\s*\(zoom\s*>\s*1\)\s*\{\s*pan\s*=\s*\{\s*x:\s*0/)
})

await check('Antigravity MCP server & Studio bundle enforce per-session loopback auth and expose 19 tools', async () => {
  const { spawn } = await import('node:child_process')
  const { fileURLToPath } = await import('node:url')
  const repoRoot = fileURLToPath(new URL('..', import.meta.url))
  const rootPkg = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8'))
  const pluginManifest = JSON.parse(await readFile(join(repoRoot, 'plugin.json'), 'utf8'))
  const agPkg = JSON.parse(await readFile(join(repoRoot, 'antigravity', 'package.json'), 'utf8'))

  assert.equal('dependencies' in rootPkg, false, 'root package.json must remain zero-dependency')
  assert.equal(pluginManifest.version, rootPkg.version, 'plugin.json version must match package.json')
  assert.equal(agPkg.version, rootPkg.version, 'antigravity/package.json version must match package.json')

  const studioDistPath = join(repoRoot, 'antigravity', 'dist', 'studio-app.html')
  const studioRaw = await readFile(studioDistPath, 'utf8')
  assert.ok(Buffer.byteLength(studioRaw, 'utf8') < 10 * 1024 * 1024, 'studio-app.html must stay under 10 MiB')
  assert.match(studioRaw, /__NAI_INJECTED_ORIGIN__/)
  assert.match(studioRaw, /__NAI_INJECTED_TOKEN__/)
  assert.match(studioRaw, /data-ds-dark-theme/)

  const agHome = await mkdtemp(join(tmpdir(), 'nai-ag-mcp-'))
  const child = spawn(process.execPath, [join(repoRoot, 'antigravity', 'server', 'mcp-server.mjs')], {
    env: { ...process.env, NAI_PLUGIN_DATA_HOME: agHome },
    stdio: ['pipe', 'pipe', 'pipe']
  })

  try {
    const pending = new Map()
    let stdoutBuf = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk
      let nl
      while ((nl = stdoutBuf.indexOf('\n')) >= 0) {
        const line = stdoutBuf.slice(0, nl).trim()
        stdoutBuf = stdoutBuf.slice(nl + 1)
        if (!line) continue
        const msg = JSON.parse(line)
        if (msg.id !== undefined && pending.has(msg.id)) {
          const { resolve, reject } = pending.get(msg.id)
          pending.delete(msg.id)
          if (msg.error) reject(new Error(msg.error.message))
          else resolve(msg.result)
        }
      }
    })

    let seq = 0
    const rpc = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++seq
        const timer = setTimeout(() => {
          pending.delete(id)
          reject(new Error(`MCP RPC timeout: ${method}`))
        }, 8000)
        pending.set(id, {
          resolve: (v) => {
            clearTimeout(timer)
            resolve(v)
          },
          reject: (e) => {
            clearTimeout(timer)
            reject(e)
          }
        })
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      })

    const initRes = await rpc('initialize', { protocolVersion: '2025-03-26' })
    assert.equal(initRes.serverInfo.name, 'nai-imagegen')
    assert.equal(initRes.serverInfo.version, rootPkg.version)

    const listRes = await rpc('tools/list')
    assert.equal(listRes.tools.length, 19, '18 upstream nai_* tools + 1 nai_open_studio UI entrypoint')
    const openTool = listRes.tools.find((t) => t.name === 'nai_open_studio')
    assert.ok(openTool)
    assert.equal(openTool._meta?.ui?.resourceUri, 'ui://nai-imagegen/studio.html')
    assert.equal(openTool._meta?.['com.google.antigravity/ui']?.entrypoints?.length, 2)
    const cardUri = 'ui://nai-imagegen/chat-card.html'
    const listed = await rpc('resources/list')
    assert.deepEqual(listed.resources.map((resource) => resource.uri), [openTool._meta.ui.resourceUri, cardUri])
    for (const name of ['nai_write_prompt', 'nai_generate', 'nai_img2img', 'nai_inpaint', 'nai_director']) {
      assert.equal(listRes.tools.find((tool) => tool.name === name)?._meta?.ui?.resourceUri, cardUri)
    }
    assert.equal(listRes.tools.find((tool) => tool.name === 'nai_config')._meta, undefined)
    const card = (await rpc('resources/read', { uri: cardUri })).contents[0]
    assert.equal(card.uri, cardUri)
    assert.ok(card.text.includes('data-nai-view="card"'))
    assert.ok(card.text.includes('.nai-chat-stage') && card.text.includes('nai-ag-cards'))
    assert.ok(card.text.includes('--dsw-alias-bg-base'), 'Antigravity theme must define --dsw-alias-bg-base for dark context menu')
    assert.ok(card.text.includes('id="nai-ag-css"'), 'Antigravity styles must stay isolated from #nai-imagegen-side-css')
    const cardTok = card.text.match(/window\.__NAI_SESSION_TOKEN__\s*=\s*"([0-9a-f]{48})"/)?.[1]
    assert.ok(cardTok && card.text.split(cardTok).length - 1 === 1, 'chat-card.html must inject session token exactly once')
    const readRes = await rpc('resources/read', { uri: 'ui://nai-imagegen/studio.html' })
    const content = readRes.contents?.[0]
    assert.equal(content?.mimeType, 'text/html;profile=mcp-app')
    const originMatch = content.text.match(/window\.__NAI_API_ORIGIN__\s*=\s*"([^"]+)"/)
    const tokenMatch = content.text.match(/window\.__NAI_SESSION_TOKEN__\s*=\s*"([0-9a-f]{48})"/)
    assert.ok(originMatch, 'rendered studio HTML must inject loopback origin')
    assert.ok(tokenMatch, 'rendered studio HTML must inject 48-hex session token')
    const origin = originMatch[1]
    const sessionToken = tokenMatch[1]
    assert.deepEqual(content._meta?.ui?.csp?.connectDomains, [origin])
    // Ensure the session token is injected ONLY in the assignment and never clobbers a guard comparison.
    assert.equal(content.text.split(sessionToken).length - 1, 1, 'session token must appear exactly once in rendered HTML')

    // Execute the real inline bootstrap + entry bundle in a lightweight VM window and verify
    // relative `window.fetch('/nai-imagegen/api/status')` transparently authenticates with `X-Nai-Session`.
    const scripts = [...content.text.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1])
    assert.ok(scripts.length >= 2, 'studio-app.html must contain bootstrap and entry scripts')
    const vmMod = await import('node:vm')
    const fakeDoc = {
      documentElement: { dataset: {}, style: { setProperty() {} } },
      body: { toggleAttribute() {} },
      getElementById: () => null
    }
    const fakeWin = {
      fetch,
      Headers,
      Request,
      URL,
      console,
      document: fakeDoc,
      navigator: { language: 'zh-CN' },
      innerWidth: 1024,
      addEventListener() {},
      removeEventListener() {},
      matchMedia: () => ({ matches: false }),
      setTimeout,
      clearTimeout
    }
    fakeWin.window = fakeWin
    fakeWin.parent = fakeWin
    fakeWin.globalThis = fakeWin
    const vmCtx = vmMod.createContext(fakeWin)
    vmMod.runInContext(scripts[0], vmCtx)
    vmMod.runInContext(scripts[1], vmCtx)
    const vmStatusRes = await fakeWin.fetch('/nai-imagegen/api/status')
    assert.equal(vmStatusRes.status, 200, 'studio-entry patched window.fetch must authenticate with X-Nai-Session')

    // Unauthenticated probes from arbitrary websites MUST be rejected with 403
    const unauthApi = await fetch(`${origin}/nai-imagegen/api/status`)
    assert.equal(unauthApi.status, 403)
    const unauthHtml = await fetch(`${origin}/`)
    assert.equal(unauthHtml.status, 403)

    // Header-authenticated fetch succeeds
    const authHeaderRes = await fetch(`${origin}/nai-imagegen/api/status`, {
      headers: { 'X-Nai-Session': sessionToken }
    })
    assert.equal(authHeaderRes.status, 200)
    const statusJson = await authHeaderRes.json()
    assert.equal(typeof statusJson.sourceDir, 'string')
    assert.equal(typeof statusJson.codeButtons, 'boolean')

    // Query-authenticated media/link request succeeds and strips nai_st before handler
    const authQueryRes = await fetch(`${origin}/nai-imagegen/api/status?nai_st=${sessionToken}`)
    assert.equal(authQueryRes.status, 200)
  } finally {
    child.stdin.end()
    await new Promise((resolve) => {
      const t = setTimeout(() => {
        child.kill()
        resolve()
      }, 1500)
      child.once('exit', () => {
        clearTimeout(t)
        resolve()
      })
    })
    await rm(agHome, { recursive: true, force: true })
  }
})

await check('Antigravity LLM adapter supports custom OpenAI/Gemini endpoints (with masked keys) and MCP Sampling', async () => {
  const { spawn } = await import('node:child_process')
  const { fileURLToPath } = await import('node:url')
  const repoRoot = fileURLToPath(new URL('..', import.meta.url))
  const agHome = await mkdtemp(join(tmpdir(), 'nai-ag-llm-'))

  // Local stub server speaking both OpenAI-compatible and Gemini v1beta endpoints
  const stubServer = createServer(async (req, res) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const bodyText = Buffer.concat(chunks).toString('utf8')
    const url = req.url || '/'
    res.setHeader('Content-Type', 'application/json')
    if (req.method === 'GET' && url === '/v1/models') {
      assert.equal(req.headers.authorization, 'Bearer sk-test-secret-7890')
      res.end(JSON.stringify({ data: [{ id: 'gpt-4o-mini' }, { id: 'deepseek-chat' }] }))
      return
    }
    if (req.method === 'POST' && url === '/v1/chat/completions') {
      assert.equal(req.headers.authorization, 'Bearer sk-test-secret-7890')
      const body = JSON.parse(bodyText)
      assert.equal(body.model, 'gpt-4o-mini')
      res.end(JSON.stringify({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 } }))
      return
    }
    if (req.method === 'GET' && url.startsWith('/v1beta/models')) {
      assert.equal(req.headers['x-goog-api-key'], 'AIza-stub-key-9999')
      res.end(JSON.stringify({ models: [{ name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] }] }))
      return
    }
    if (req.method === 'POST' && url.includes('/v1beta/models/gemini-2.5-flash:generateContent')) {
      assert.equal(req.headers['x-goog-api-key'], 'AIza-stub-key-9999')
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 1, totalTokenCount: 5 } }))
      return
    }
    res.statusCode = 404
    res.end(JSON.stringify({ error: 'unexpected stub route: ' + url }))
  })
  await new Promise((r) => stubServer.listen(0, '127.0.0.1', r))
  const stubPort = stubServer.address().port
  const stubOrigin = `http://127.0.0.1:${stubPort}`

  const cleanEnv = { ...process.env, NAI_PLUGIN_DATA_HOME: agHome }
  delete cleanEnv.GEMINI_API_KEY
  delete cleanEnv.OPENAI_API_KEY
  delete cleanEnv.DEEPSEEK_API_KEY
  const child = spawn(process.execPath, [join(repoRoot, 'antigravity', 'server', 'mcp-server.mjs')], {
    env: cleanEnv,
    stdio: ['pipe', 'pipe', 'pipe']
  })

  try {
    const pending = new Map()
    let stdoutBuf = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk
      let nl
      while ((nl = stdoutBuf.indexOf('\n')) >= 0) {
        const line = stdoutBuf.slice(0, nl).trim()
        stdoutBuf = stdoutBuf.slice(nl + 1)
        if (!line) continue
        const msg = JSON.parse(line)
        if (msg.id !== undefined && pending.has(msg.id)) {
          const { resolve, reject } = pending.get(msg.id)
          pending.delete(msg.id)
          if (msg.error) reject(new Error(msg.error.message))
          else resolve(msg.result)
        }
      }
    })
    let seq = 0
    const rpc = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++seq
        const timer = setTimeout(() => reject(new Error(`MCP timeout: ${method}`)), 8000)
        pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v) }, reject: (e) => { clearTimeout(timer); reject(e) } })
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      })

    // Advertise sampling capability to verify MCP Sampling auto-discovery as well
    await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: { sampling: {} } })
    const readRes = await rpc('resources/read', { uri: 'ui://nai-imagegen/studio.html' })
    const html = readRes.contents[0].text
    const origin = html.match(/window\.__NAI_API_ORIGIN__\s*=\s*"([^"]+)"/)[1]
    const token = html.match(/window\.__NAI_SESSION_TOKEN__\s*=\s*"([0-9a-f]{48})"/)[1]
    const headers = { 'Content-Type': 'application/json', 'X-Nai-Session': token }

    // 1. MCP Sampling is automatically active when host advertises capabilities.sampling
    const samplingStatus = await (await fetch(`${origin}/nai-imagegen/api/llm/status`, { headers })).json()
    assert.equal(samplingStatus.available, true)
    assert.equal(samplingStatus.provider, 'mcp-sampling')
    assert.equal(samplingStatus.hostLabel, 'Antigravity')

    // 2. Configure OpenAI-compatible custom endpoint, verify key masking, fetch models, and test connection
    const saveOpenAi = await (
      await fetch(`${origin}/nai-imagegen/api/antigravity/llm`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          enabled: true,
          protocol: 'openai',
          baseUrl: `${stubOrigin}/v1`,
          apiKey: 'sk-test-secret-7890',
          defaultModel: 'gpt-4o-mini',
          vision: true
        })
      })
    ).json()
    assert.equal(saveOpenAi.standalone, true)
    assert.equal(saveOpenAi.custom.ready, true)
    assert.equal(saveOpenAi.custom.hasApiKey, true)
    assert.equal(saveOpenAi.custom.apiKeyMasked, 'sk-t•••7890')
    assert.equal('apiKey' in saveOpenAi.custom, false, 'raw API key must never be returned')

    const fetchedOpenAi = await (
      await fetch(`${origin}/nai-imagegen/api/antigravity/llm/fetch-models`, { method: 'POST', headers, body: '{}' })
    ).json()
    assert.equal(fetchedOpenAi.ok, true)
    assert.equal(fetchedOpenAi.count, 2)

    const testedOpenAi = await (
      await fetch(`${origin}/nai-imagegen/api/antigravity/llm/test`, { method: 'POST', headers, body: '{}' })
    ).json()
    assert.equal(testedOpenAi.ok, true)
    assert.equal(testedOpenAi.reply, 'OK')

    const customStatus = await (await fetch(`${origin}/nai-imagegen/api/llm/status`, { headers })).json()
    assert.equal(customStatus.available, true)
    assert.equal(customStatus.provider, 'custom')
    assert.equal(customStatus.model, 'gpt-4o-mini')
    assert.equal(customStatus.vision, true)
    assert.equal(customStatus.attachments, true)

    // 3. Switch to Gemini native protocol and verify fetch-models + test connection
    await fetch(`${origin}/nai-imagegen/api/antigravity/llm`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        enabled: true,
        protocol: 'gemini',
        baseUrl: stubOrigin,
        apiKey: 'AIza-stub-key-9999',
        defaultModel: 'gemini-2.5-flash',
        vision: true
      })
    })
    const fetchedGemini = await (
      await fetch(`${origin}/nai-imagegen/api/antigravity/llm/fetch-models`, { method: 'POST', headers, body: '{}' })
    ).json()
    assert.equal(fetchedGemini.ok, true)
    assert.equal(fetchedGemini.models[0].id, 'gemini-2.5-flash')
    assert.equal(fetchedGemini.models[0].vision, true)

    const testedGemini = await (
      await fetch(`${origin}/nai-imagegen/api/antigravity/llm/test`, { method: 'POST', headers, body: '{}' })
    ).json()
    assert.equal(testedGemini.ok, true)
    assert.equal(testedGemini.reply, 'OK')
  } finally {
    child.stdin.end()
    await new Promise((resolve) => {
      const t = setTimeout(() => { child.kill(); resolve() }, 1500)
      child.once('exit', () => { clearTimeout(t); resolve() })
    })
    await new Promise((r) => stubServer.close(r))
    await rm(agHome, { recursive: true, force: true })
  }
})

await check('zero-dep JPEG preview encodes PNGs, serves /file?preview=1 as JPEG while keeping lossless PNG, and cleans up on delete', async () => {
  const { ensureJpegPreview, pngToJpegBuffer, previewPathFor } = await import('../lib/jpeg-preview.js')
  const { persist } = await import('../lib/nai.js')
  const { existsSync } = await import('node:fs')

  // Build a real 128x96 RGB PNG using pure Node zlib (non-flat gradient so JPEG compression is meaningful)
  function makeTestRgbPng(w, h) {
    const raw = Buffer.alloc((w * 3 + 1) * h)
    for (let y = 0; y < h; y += 1) {
      const row = y * (w * 3 + 1)
      raw[row] = 0
      for (let x = 0; x < w; x += 1) {
        const px = row + 1 + x * 3
        raw[px] = (x * 2) & 0xff
        raw[px + 1] = (y * 2) & 0xff
        raw[px + 2] = ((x + y) * 3) & 0xff
      }
    }
    const crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n += 1) {
      let c = n
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
    const crc32 = (buf) => {
      let c = 0xffffffff
      for (let i = 0; i < buf.length; i += 1) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
      return (c ^ 0xffffffff) >>> 0
    }
    const chunk = (type, data) => {
      const t = Buffer.from(type, 'ascii')
      const len = Buffer.alloc(4)
      len.writeUInt32BE(data.length, 0)
      const crc = Buffer.alloc(4)
      crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0)
      return Buffer.concat([len, t, data, crc])
    }
    const ihdr = Buffer.alloc(13)
    ihdr.writeUInt32BE(w, 0)
    ihdr.writeUInt32BE(h, 4)
    ihdr[8] = 8
    ihdr[9] = 2
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', deflateSync(raw)),
      chunk('IEND', Buffer.alloc(0))
    ])
  }

  const testPng = makeTestRgbPng(320, 240)
  const jpgFull = await pngToJpegBuffer(testPng, { quality: 82, maxEdge: 1280 })
  assert.ok(Buffer.isBuffer(jpgFull) && jpgFull.length > 0)
  assert.deepEqual(sniffImage(jpgFull), { mime: 'image/jpeg', width: 320, height: 240 })

  const jpgScaled = await pngToJpegBuffer(testPng, { quality: 80, maxEdge: 256 })
  assert.deepEqual(sniffImage(jpgScaled), { mime: 'image/jpeg', width: 256, height: 192 })

  const outDir = await mkdtemp(join(tmpdir(), 'nai-jpg-prev-'))
  try {
    const written = await persist({ outputDir: outDir, images: [testPng], request: { prompt: 'test' }, preview: { enabled: true, quality: 82, maxEdge: 1280 } })
    assert.equal(written.length, 1)
    assert.ok(written[0].previewFile && existsSync(written[0].previewFile), 'persist must write companion preview JPEG')
    assert.ok(written[0].previewBytes > 0)

    // Configure host outputDir to outDir and verify /file vs /file?preview=1 and /gallery/delete cleanup
    const prevCfg = JSON.parse((await call(handler, { url: '/nai-imagegen/api/config' })).body)
    try {
      await call(handler, { method: 'POST', url: '/nai-imagegen/api/config', body: JSON.stringify({ outputDir: outDir, inlinePreviewJpg: true }) })
      const previewRes = await call(handler, { url: `/nai-imagegen/api/file?name=${encodeURIComponent(written[0].name)}&preview=1` })
      assert.equal(previewRes.status, 200)
      assert.equal(previewRes.headers['Content-Type'], 'image/jpeg')
      assert.equal(previewRes.body[0], 0xff)
      assert.equal(previewRes.body[1], 0xd8)

      const origRes = await call(handler, { url: `/nai-imagegen/api/file?name=${encodeURIComponent(written[0].name)}` })
      assert.equal(origRes.status, 200)
      assert.equal(origRes.headers['Content-Type'], 'image/png')
      assert.equal(origRes.body.equals(testPng), true, 'lossless PNG must stay untouched')

      const delRes = await call(handler, { method: 'POST', url: '/nai-imagegen/api/gallery/delete', body: JSON.stringify({ names: [written[0].name] }) })
      assert.equal(delRes.status, 200)
      assert.equal(existsSync(written[0].file), false)
      assert.equal(existsSync(previewPathFor(outDir, written[0].name)), false, 'companion JPEG preview must be deleted with its PNG')
    } finally {
      await call(handler, { method: 'POST', url: '/nai-imagegen/api/config', body: JSON.stringify({ outputDir: prevCfg.outputDir }) })
    }
  } finally {
    await rm(outDir, { recursive: true, force: true })
  }
})

// --------------------------------------------------------------------- report --
if (failures.length > 0) {
  console.error(`\n${passed} passed, ${failures.length} failed`)
  process.exitCode = 1
} else {
  console.log(`\n${passed} passed`)
}
