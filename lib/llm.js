/**
 * dsh-nai-imagegen — the model DSH itself is configured with.
 *
 * Prompt writing and reference-image analysis need a language model. Rather
 * than keep a second endpoint, key and model list, this module calls the one
 * the user already set up in DSH, through the host's `llm` service.
 *
 * Three host services are used, all looked up at call time with `ctx.get` so the
 * plugin still loads (and keeps rendering images) on a host without them:
 *
 *   - `llm`                `stream(options)` → AsyncIterable of chunks,
 *                          `resolveModelInfo`, `listProviders`, `listModels`
 *   - `agentDefaultModel`  `currentSelection()` → { provider, model }
 *   - `attachments`        `saveImage({ data, mediaType, name })` → image ref
 *
 * No host package is imported: a message is a plain object, and the stream is
 * assembled here. Errors from the provider do not throw inside the stream; they
 * arrive as a final `finish` chunk, which is turned into an Error below.
 */
import { randomUUID } from 'node:crypto'
import { extractJsonValues } from './json-store.js'

/** Image types the host's attachment store accepts. */
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

/**
 * The route to call: the plugin's own choice when both halves are set,
 * otherwise DSH's default model.
 * @param ctx - the plugin context.
 * @param config - the plugin configuration (`llmProvider`, `llmModel`).
 * @returns `{ provider, model, source }` or `null` when nothing is configured.
 */
export function selectedRoute(ctx, config = {}) {
  const provider = String(config.llmProvider ?? '').trim()
  const model = String(config.llmModel ?? '').trim()
  if (provider !== '' && model !== '') return { provider, model, source: 'plugin' }
  try {
    const selection = ctx.get?.('agentDefaultModel')?.currentSelection?.()
    if (selection?.provider && selection?.model) return { provider: selection.provider, model: selection.model, source: 'dsh-default' }
  } catch {
    // An inactive service reads as "no default".
  }
  return null
}

/**
 * Whether one route accepts image input, per the host's model metadata.
 * @param llm - the host `llm` service.
 * @param route - `{ provider, model }`.
 * @returns true, false, or null when the host could not say.
 */
async function routeSeesImages(llm, route) {
  if (typeof llm?.resolveModelInfo !== 'function') return null
  try {
    const info = await llm.resolveModelInfo(route.provider, route.model)
    return Array.isArray(info?.inputModalities) ? info.inputModalities.includes('image') : false
  } catch {
    return null
  }
}

/**
 * What the panel needs to know before offering LLM features.
 * @param ctx - the plugin context.
 * @param config - the plugin configuration.
 * @returns availability, the route in force, and whether it takes images.
 */
export async function llmStatus(ctx, config = {}) {
  const llm = ctx.get?.('llm')
  if (!llm || typeof llm.stream !== 'function') return { available: false, reason: 'DSH 的模型服务不可用' }
  const hostExtra = typeof llm.hostLabel === 'string' && llm.hostLabel !== '' ? { hostLabel: llm.hostLabel } : {}
  const route = selectedRoute(ctx, config)
  if (route === null) {
    return {
      available: false,
      reason: typeof llm.unconfiguredReason === 'string' && llm.unconfiguredReason !== '' ? llm.unconfiguredReason : 'DSH 里还没有设置默认模型',
      ...hostExtra
    }
  }
  return {
    available: true,
    provider: route.provider,
    model: route.model,
    source: route.source,
    vision: await routeSeesImages(llm, route),
    attachments: typeof ctx.get?.('attachments')?.saveImage === 'function',
    ...hostExtra
  }
}

/**
 * The models DSH knows, for the panel's model picker.
 * @param ctx - the plugin context.
 * @returns `[{ provider, label, models: [{ id, name, vision }] }]`; empty when unavailable.
 */
export async function llmModels(ctx) {
  const llm = ctx.get?.('llm')
  if (!llm || typeof llm.listProviders !== 'function') return []
  let providers = []
  try {
    providers = await llm.listProviders()
  } catch {
    return []
  }
  const rows = (Array.isArray(providers) ? providers : [])
    .map((row) => ({ row, provider: String(row?.provider ?? row?.id ?? '') }))
    .filter((entry) => entry.provider !== '')
  return Promise.all(
    rows.map(async ({ row, provider }) => {
      let models = []
      try {
        models = typeof llm.listModels === 'function' ? await llm.listModels(provider) : []
      } catch {
        models = []
      }
      return {
        provider,
        label: String(row?.displayName ?? row?.name ?? provider),
        models: (Array.isArray(models) ? models : [])
          .map((m) => ({
            id: String(m?.id ?? ''),
            name: String(m?.name ?? m?.id ?? ''),
            vision: Array.isArray(m?.inputModalities) ? m.inputModalities.includes('image') : false
          }))
          .filter((m) => m.id !== '')
      }
    })
  )
}

/**
 * Decode a base64 data URL into bytes and a media type.
 * @param dataUrl - `data:image/…;base64,…`.
 * @returns `{ mediaType, data }`.
 */
export function decodeImageDataUrl(dataUrl) {
  const raw = String(dataUrl ?? '')
  const comma = raw.indexOf(',')
  if (!raw.startsWith('data:') || comma < 0) throw new Error('参考图必须是 base64 图片')
  const head = raw.slice(5, comma)
  const headMatch = /^(image\/[a-z0-9+.-]+);base64$/i.exec(head)
  if (headMatch === null) throw new Error('参考图必须是 base64 图片')
  const mediaType = headMatch[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : headMatch[1].toLowerCase()
  if (!IMAGE_TYPES.includes(mediaType)) throw new Error(`不支持的图片格式 ${mediaType}`)
  const payload = raw.slice(comma + 1)
  if (payload.trim() === '' || /[^A-Za-z0-9+/=\s]/.test(payload)) throw new Error('参考图必须是 base64 图片')
  const buf = Buffer.from(payload, 'base64')
  return { mediaType, data: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) }
}

/**
 * One completion against the configured model.
 *
 * @param ctx - the plugin context.
 * @param options - `system`, `prompt`, optional `images` (data URLs), optional
 *   `maxTokens`, `temperature`, `timeoutMs`, `signal`; `config` for the route.
 * @returns `{ text, provider, model, usage, truncated, finishKind }`.
 */
export async function complete(ctx, options) {
  const llm = ctx.get?.('llm')
  if (!llm || typeof llm.stream !== 'function') throw new Error('DSH 的模型服务不可用，无法写提示词')
  const route = selectedRoute(ctx, options.config ?? {})
  if (route === null) throw new Error('DSH 里还没有设置默认模型，或插件里只填了提供方和模型中的一项')

  // Either one prompt string, or a whole message list from the segment presets:
  // system segments are passed as `system`, user/assistant segments stay in order.
  const requested = Array.isArray(options.messages) && options.messages.length > 0
    ? options.messages
    : [{ role: 'user', content: String(options.prompt ?? '') }]
  const messages = requested.map((message) => {
    const role = message?.role === 'assistant' ? 'assistant' : 'user'
    return {
      id: randomUUID(),
      role,
      content: [{ type: 'text', text: String(message?.content ?? '') }],
      source: role === 'assistant' ? { kind: 'model' } : { kind: 'user' }
    }
  })
  const images = (options.images ?? []).filter((url) => typeof url === 'string' && url !== '')
  if (images.length > 0) {
    const sees = await routeSeesImages(llm, route)
    if (sees === false) {
      throw new Error(
        `当前模型 ${route.provider}/${route.model} 没有声明图片输入，DSH 会把图片换成占位文字。` +
          '请在插件设置里换一个支持图片的模型，或在 DSH 模型设置里给它加上 image 输入。'
      )
    }
    const attachments = ctx.get?.('attachments')
    if (typeof attachments?.saveImage !== 'function') throw new Error('DSH 的附件服务不可用，无法发送图片')
    // Images belong to the last user turn; append a user turn if all segments are assistant.
    let target = messages.length - 1
    while (target >= 0 && messages[target].role !== 'user') target -= 1
    if (target < 0) {
      messages.push({ id: randomUUID(), role: 'user', content: [], source: { kind: 'user' } })
      target = messages.length - 1
    }
    for (const [index, url] of images.entries()) {
      const { mediaType, data } = decodeImageDataUrl(url)
      const ref = await attachments.saveImage({ data, mediaType, name: `nai-reference-${index + 1}` })
      messages[target].content.push({ type: 'image', attachment: ref })
    }
  }

  const timeout = AbortSignal.timeout(Math.max(5000, Number(options.timeoutMs) || 180000))
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
  const request = {
    provider: route.provider,
    model: route.model,
    messages,
    // Host tool schemas use { name, description, parameters }; the adapter turns
    // them into the provider's function-calling wire format.
    ...(Array.isArray(options.tools) && options.tools.length > 0 ? { tools: options.tools } : {}),
    ...(options.toolChoice === undefined ? {} : { toolChoice: options.toolChoice }),
    ...(options.system ? { system: String(options.system) } : {}),
    ...(Number(options.maxTokens) > 0 ? { maxTokens: Number(options.maxTokens) } : {}),
    ...(Number.isFinite(options.temperature) ? { temperature: Number(options.temperature) } : {}),
    signal
  }

  const parts = new Map()
  const toolCalls = new Map()
  let finish = null
  let usage = null
  try {
    for await (const chunk of llm.stream(request)) {
      const idx = Number.isFinite(Number(chunk?.index)) ? Number(chunk.index) : 0
      if (chunk?.type === 'text-delta') parts.set(idx, (parts.get(idx) ?? '') + String(chunk.text ?? ''))
      else if (chunk?.type === 'block-end' && chunk.block?.type === 'text') parts.set(idx, String(chunk.block.text ?? ''))
      else if (chunk?.type === 'tool-call-delta') {
        const slot = toolCalls.get(idx) ?? { index: idx, id: '', name: '', arguments: '' }
        if (typeof chunk.id === 'string' && chunk.id !== '') slot.id = chunk.id
        if (typeof chunk.name === 'string' && chunk.name !== '') slot.name = chunk.name
        slot.arguments += String(chunk.argumentsDelta ?? '')
        toolCalls.set(idx, slot)
      } else if (chunk?.type === 'block-end' && chunk.block?.type === 'tool-call') {
        const block = chunk.block
        toolCalls.set(idx, {
          index: idx,
          id: String(block.id ?? ''),
          name: String(block.name ?? ''),
          arguments: String(block.arguments ?? '')
        })
      } else if (chunk?.type === 'usage') usage = chunk.usage ?? null
      else if (chunk?.type === 'finish') finish = chunk.reason ?? null
    }
  } catch (caught) {
    const message = timeout.aborted
      ? '模型超时没有返回'
      : options.signal?.aborted
        ? '已取消'
        : String(caught?.message || caught || '模型调用失败')
    const error = new Error(message)
    error.code = caught?.code ?? (timeout.aborted ? 'ETIMEDOUT' : options.signal?.aborted ? 'ABORT_ERR' : undefined)
    Object.assign(error, {
      finishKind: timeout.aborted || options.signal?.aborted ? 'aborted' : 'error',
      usage,
      provider: route.provider,
      model: route.model
    })
    throw error
  }
  const calls = [...toolCalls.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, call]) => call)
    .filter((call) => call.name !== '')
  // `finishKind` and `usage` travel with the result and with every error, so the
  // debug log can show how a call ended even when it produced nothing usable.
  const finishKind = finish?.kind ?? null
  if (finish?.kind === 'error' || finish?.kind === 'aborted') {
    const error = new Error(
      finish.kind === 'aborted' && timeout.aborted
        ? '模型超时没有返回'
        : String(finish.failure?.message || finish.failure?.code || '模型调用失败')
    )
    error.code = finish.failure?.code
    Object.assign(error, { finishKind, usage, provider: route.provider, model: route.model })
    throw error
  }
  const text = [...parts.entries()].sort((a, b) => a[0] - b[0]).map(([, part]) => part).join('').trim()
  if (text === '' && calls.length === 0) {
    throw Object.assign(new Error(`模型没有返回文字（结束原因：${finish?.kind ?? '无'}）`), {
      finishKind,
      usage,
      provider: route.provider,
      model: route.model
    })
  }
  return {
    text,
    toolCalls: calls,
    provider: route.provider,
    model: route.model,
    usage,
    truncated: finish?.kind === 'max-tokens',
    finishKind
  }
}

/**
 * Pull the first JSON object out of a model reply using string-aware balanced
 * brace extraction, so NovelAI emphasis braces like `{1girl}` in commentary do
 * not corrupt the parse.
 * @param text - the model's reply.
 * @returns the parsed object, or `null`.
 */
export function extractJson(text) {
  for (const value of extractJsonValues(text)) {
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value
  }
  return null
}
