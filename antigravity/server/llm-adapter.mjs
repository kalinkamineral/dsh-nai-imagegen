/**
 * Antigravity standalone LLM adapter for `dsh-nai-imagegen`.
 *
 * Implements the three optional host services that `lib/llm.js` reads via `ctx.get(...)`:
 *   - `llm`               (`stream`, `resolveModelInfo`, `listProviders`, `listModels`)
 *   - `agentDefaultModel` (`currentSelection`)
 *   - `attachments`       (`saveImage`)
 *
 * Supports three sanctioned backends simultaneously without modifying DSH host code:
 *   1. Custom Direct API configured in Studio UI (OpenAI-compatible / Google Gemini / Ollama)
 *      plus optional environment keys (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `DEEPSEEK_API_KEY`).
 *   2. Official Antigravity CLI (`agy`) auto-detected on PATH (`agy models` + `agy -p`).
 *   3. Standard MCP Sampling (`sampling/createMessage`) whenever the MCP host advertises
 *      `capabilities.sampling` during `initialize`.
 *
 * Zero external dependencies: uses `lib/net.js` `httpRequest` (inheriting the plugin's
 * proxy settings, while automatically bypassing proxy for localhost/127.0.0.1).
 */
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { load as loadPluginConfig, STATE_DIR } from '../../lib/config.js'
import { atomicWriteFile, readJsonSafe, withFileLock } from '../../lib/json-store.js'
import { systemProxy } from '../../lib/nai.js'
import { httpRequest, resolveProxy } from '../../lib/net.js'

const execFileAsync = promisify(execFile)

export const AG_LLM_CONFIG_FILE = join(STATE_DIR, 'antigravity-llm.json')

const AGY_CACHE_TTL_MS = 60_000
const MAX_ATTACHMENTS = 48

const VISION_MODEL_RE =
  /(gpt-4o|gpt-4\.1|gpt-4\.5|gpt-5|o1|o3|o4|gemini|claude-3|claude-4|claude-sonnet|claude-opus|claude-haiku|qwen.*vl|glm-4v|llava|pixtral|grok-2-vision|grok-3|vision|\bvl\b)/i

const DEFAULT_CUSTOM = {
  enabled: false,
  protocol: 'openai',
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  defaultModel: '',
  vision: true,
  cachedModels: []
}

const ENV_PROVIDERS = [
  {
    provider: 'gemini-env',
    label: 'Gemini API (环境变量)',
    envKey: 'GEMINI_API_KEY',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    models: [
      { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash', vision: true },
      { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', vision: true },
      { id: 'gemini-2.0-flash', name: 'Gemini 2.0 Flash', vision: true }
    ]
  },
  {
    provider: 'openai-env',
    label: 'OpenAI API (环境变量)',
    envKey: 'OPENAI_API_KEY',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    models: [
      { id: 'gpt-4.1-mini', name: 'GPT-4.1 mini', vision: true },
      { id: 'gpt-4o-mini', name: 'GPT-4o mini', vision: true },
      { id: 'gpt-4o', name: 'GPT-4o', vision: true }
    ]
  },
  {
    provider: 'deepseek-env',
    label: 'DeepSeek API (环境变量)',
    envKey: 'DEEPSEEK_API_KEY',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    models: [
      { id: 'deepseek-chat', name: 'DeepSeek Chat', vision: false },
      { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner', vision: false }
    ]
  }
]

const FALLBACK_AGY_MODELS = [
  { id: 'flash', name: 'Antigravity Flash (agy)', vision: false },
  { id: 'pro', name: 'Antigravity Pro (agy)', vision: false },
  { id: 'flash_lite', name: 'Antigravity Flash Lite (agy)', vision: false }
]

export function isLocalUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''))
    const host = u.hostname.toLowerCase()
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]'
  } catch {
    return false
  }
}

export function maskSecret(raw) {
  const s = String(raw ?? '').trim()
  if (!s) return ''
  if (s.length <= 8) return `${s.slice(0, 2)}•••`
  return `${s.slice(0, 4)}•••${s.slice(-4)}`
}

export function guessVisionCapable(modelId, protocol = 'openai', fallback = false) {
  const id = String(modelId ?? '').trim()
  if (!id) return Boolean(fallback)
  if (protocol === 'gemini' && /^gemini/i.test(id)) return true
  if (VISION_MODEL_RE.test(id)) return true
  return Boolean(fallback)
}

function normalizeCustomConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const protocol = src.protocol === 'gemini' ? 'gemini' : 'openai'
  const baseUrl = String(src.baseUrl ?? '').trim() || (protocol === 'gemini' ? 'https://generativelanguage.googleapis.com' : DEFAULT_CUSTOM.baseUrl)
  const apiKey = String(src.apiKey ?? '').trim()
  const defaultModel = String(src.defaultModel ?? '').trim()
  const vision = src.vision === undefined ? true : Boolean(src.vision)
  const enabled = Boolean(src.enabled)
  const cachedModels = Array.isArray(src.cachedModels)
    ? src.cachedModels
        .map((m) => {
          if (typeof m === 'string') {
            const id = m.trim()
            return id ? { id, name: id, vision: guessVisionCapable(id, protocol, false) } : null
          }
          const id = String(m?.id ?? '').trim()
          if (!id) return null
          return {
            id,
            name: String(m?.name ?? id).trim() || id,
            vision: typeof m?.vision === 'boolean' ? m.vision : guessVisionCapable(id, protocol, false)
          }
        })
        .filter(Boolean)
        .slice(0, 300)
    : []
  return { enabled, protocol, baseUrl, apiKey, defaultModel, vision, cachedModels }
}

function isCustomReady(custom) {
  if (!custom?.enabled) return false
  if (!custom.baseUrl || !custom.defaultModel) return false
  if (custom.apiKey) return true
  return isLocalUrl(custom.baseUrl)
}

function normalizeOpenAiEndpoint(baseUrl, pathSuffix) {
  const clean = String(baseUrl ?? '').trim().replace(/\/+$/, '')
  if (clean.endsWith(pathSuffix)) return clean
  if (pathSuffix === '/chat/completions' && /\/v\d+(beta\d*)?$/i.test(clean)) return `${clean}${pathSuffix}`
  if (pathSuffix === '/models' && /\/v\d+(beta\d*)?$/i.test(clean)) return `${clean}${pathSuffix}`
  if (/\/openai$/i.test(clean)) return `${clean}${pathSuffix}`
  return `${clean}${pathSuffix}`
}

function normalizeGeminiBase(baseUrl) {
  return String(baseUrl ?? 'https://generativelanguage.googleapis.com')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/v1beta$/i, '')
    .replace(/\/v1$/i, '')
}

async function resolveOutboundProxy(targetUrl) {
  if (isLocalUrl(targetUrl)) return null
  try {
    const cfg = await loadPluginConfig()
    return resolveProxy(cfg?.proxy ?? '', systemProxy())
  } catch {
    return null
  }
}

function parseJsonStrict(buf, status) {
  const text = Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf ?? '')
  try {
    return text ? JSON.parse(text) : {}
  } catch {
    throw new Error(`HTTP ${status}: ${text.slice(0, 240)}`)
  }
}

function parseAgyModelsOutput(stdout) {
  const seen = new Set()
  const out = []
  for (const rawLine of String(stdout ?? '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || /^[-=]+$/.test(line) || /^(MODEL|ID|AVAILABLE|NAME)\b/i.test(line)) continue
    // Accept table rows or bullet lists: e.g. "gemini-2.5-flash  ...", "* flash - ..."
    const clean = line.replace(/^[*•\-]\s+/, '')
    const token = clean.split(/\s+/)[0]?.replace(/[,:`]/g, '') ?? ''
    if (!token || token.length < 2 || token.length > 80) continue
    if (!/^[a-z0-9][a-z0-9._:-]*$/i.test(token)) continue
    if (seen.has(token)) continue
    seen.add(token)
    out.push({ id: token, name: token, vision: false })
  }
  return out
}

function flattenMessagesToPrompt(system, messages) {
  const blocks = []
  if (system && String(system).trim()) {
    blocks.push(`[System Instructions]\n${String(system).trim()}`)
  }
  for (const msg of messages ?? []) {
    const roleLabel = msg?.role === 'assistant' ? 'Assistant' : 'User'
    const textParts = []
    for (const part of msg?.content ?? []) {
      if (part?.type === 'text' && part.text) textParts.push(String(part.text))
    }
    if (textParts.length > 0) blocks.push(`[${roleLabel}]\n${textParts.join('\n')}`)
  }
  return blocks.join('\n\n')
}

/**
 * Create the Antigravity LLM adapter bound to the MCP server.
 *
 * @param options
 * @param {() => boolean} options.hasMcpSampling - whether the MCP client advertised `capabilities.sampling`.
 * @param {(method: string, params: object, timeoutMs?: number) => Promise<any>} options.requestMcpClient
 */
export function createAntigravityLlmAdapter({ hasMcpSampling = () => false, requestMcpClient = null } = {}) {
  let cachedConfig = null
  let agyCache = { checkedAt: 0, available: false, path: '', models: [] }
  const attachmentStore = new Map()

  async function loadCustomConfig() {
    if (cachedConfig !== null) return cachedConfig
    const loaded = await readJsonSafe(AG_LLM_CONFIG_FILE)
    cachedConfig = normalizeCustomConfig(loaded.data ?? DEFAULT_CUSTOM)
    return cachedConfig
  }

  async function saveCustomConfig(patch) {
    return withFileLock(AG_LLM_CONFIG_FILE, async () => {
      const current = await loadCustomConfig()
      const incoming = patch && typeof patch === 'object' ? patch : {}
      const nextRaw = {
        ...current,
        ...(incoming.enabled !== undefined ? { enabled: Boolean(incoming.enabled) } : {}),
        ...(incoming.protocol !== undefined ? { protocol: incoming.protocol } : {}),
        ...(incoming.baseUrl !== undefined ? { baseUrl: incoming.baseUrl } : {}),
        ...(incoming.defaultModel !== undefined ? { defaultModel: incoming.defaultModel } : {}),
        ...(incoming.vision !== undefined ? { vision: Boolean(incoming.vision) } : {}),
        ...(incoming.cachedModels !== undefined ? { cachedModels: incoming.cachedModels } : {})
      }
      if (incoming.clearApiKey === true) {
        nextRaw.apiKey = ''
      } else if (typeof incoming.apiKey === 'string' && incoming.apiKey.trim() !== '') {
        nextRaw.apiKey = incoming.apiKey.trim()
      }
      const next = normalizeCustomConfig(nextRaw)
      await atomicWriteFile(AG_LLM_CONFIG_FILE, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 })
      cachedConfig = next
      return next
    })
  }

  async function detectAgy({ force = false } = {}) {
    const now = Date.now()
    if (!force && now - agyCache.checkedAt < AGY_CACHE_TTL_MS) return agyCache
    const bin = process.platform === 'win32' ? 'agy.exe' : 'agy'
    const fallbackBin = 'agy'
    let foundBin = ''
    for (const candidate of process.platform === 'win32' ? [bin, fallbackBin] : [fallbackBin]) {
      try {
        await execFileAsync(candidate, ['--version'], { timeout: 3000, windowsHide: true })
        foundBin = candidate
        break
      } catch {
        // try next
      }
    }
    if (!foundBin) {
      agyCache = { checkedAt: now, available: false, path: '', models: [] }
      return agyCache
    }
    let models = []
    try {
      const { stdout } = await execFileAsync(foundBin, ['models'], { timeout: 5000, windowsHide: true })
      models = parseAgyModelsOutput(stdout)
    } catch {
      models = []
    }
    if (models.length === 0) models = [...FALLBACK_AGY_MODELS]
    agyCache = { checkedAt: now, available: true, path: foundBin, models }
    return agyCache
  }

  function activeEnvProviders() {
    return ENV_PROVIDERS.filter((entry) => String(process.env[entry.envKey] ?? '').trim() !== '')
  }

  function customModelsList(custom) {
    const list = []
    const seen = new Set()
    if (custom.defaultModel) {
      seen.add(custom.defaultModel)
      list.push({
        id: custom.defaultModel,
        name: custom.defaultModel,
        vision: custom.vision === true || guessVisionCapable(custom.defaultModel, custom.protocol, false)
      })
    }
    for (const m of custom.cachedModels) {
      if (seen.has(m.id)) continue
      seen.add(m.id)
      list.push(m)
    }
    return list
  }

  function currentSelectionSync() {
    if (cachedConfig && isCustomReady(cachedConfig)) {
      return { provider: 'custom', model: cachedConfig.defaultModel }
    }
    if (hasMcpSampling()) {
      return { provider: 'mcp-sampling', model: 'default' }
    }
    if (agyCache.available && agyCache.models.length > 0) {
      return { provider: 'antigravity-cli', model: agyCache.models[0].id }
    }
    const envList = activeEnvProviders()
    if (envList.length > 0) {
      return { provider: envList[0].provider, model: envList[0].models[0].id }
    }
    return null
  }

  function resolveAttachment(ref) {
    if (!ref) return null
    const key = typeof ref === 'string' ? ref : ref.id
    return key ? attachmentStore.get(key) ?? null : null
  }

  async function callOpenAi({ baseUrl, apiKey, model, system, messages, tools, toolChoice, maxTokens, temperature, signal }) {
    const url = normalizeOpenAiEndpoint(baseUrl, '/chat/completions')
    const wireMessages = []
    if (system && String(system).trim()) {
      wireMessages.push({ role: 'system', content: String(system) })
    }
    for (const msg of messages ?? []) {
      const role = msg?.role === 'assistant' ? 'assistant' : 'user'
      const parts = Array.isArray(msg?.content) ? msg.content : []
      const hasImage = parts.some((p) => p?.type === 'image')
      if (!hasImage) {
        const text = parts
          .filter((p) => p?.type === 'text')
          .map((p) => String(p.text ?? ''))
          .join('\n')
        wireMessages.push({ role, content: text })
      } else {
        const contentArr = []
        for (const p of parts) {
          if (p?.type === 'text' && p.text) {
            contentArr.push({ type: 'text', text: String(p.text) })
          } else if (p?.type === 'image') {
            const att = resolveAttachment(p.attachment)
            if (att) {
              contentArr.push({
                type: 'image_url',
                image_url: { url: `data:${att.mediaType};base64,${att.base64}` }
              })
            }
          }
        }
        wireMessages.push({ role, content: contentArr })
      }
    }

    const payload = {
      model,
      messages: wireMessages,
      stream: false,
      ...(Number(maxTokens) > 0 ? { max_tokens: Number(maxTokens) } : {}),
      ...(Number.isFinite(temperature) ? { temperature: Number(temperature) } : {})
    }
    if (Array.isArray(tools) && tools.length > 0) {
      payload.tools = tools.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description || '',
          parameters: t.parameters || { type: 'object', properties: {} }
        }
      }))
      if (toolChoice === 'required') payload.tool_choice = 'required'
      else if (toolChoice === 'auto') payload.tool_choice = 'auto'
      else if (typeof toolChoice === 'string' && toolChoice !== '') {
        payload.tool_choice = { type: 'function', function: { name: toolChoice } }
      } else if (toolChoice && typeof toolChoice === 'object' && toolChoice.name) {
        payload.tool_choice = { type: 'function', function: { name: toolChoice.name } }
      }
    }

    const headers = { 'Content-Type': 'application/json' }
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`
    const proxy = await resolveOutboundProxy(url)
    const resp = await httpRequest({
      url,
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      proxy,
      signal,
      timeoutMs: 180000,
      totalTimeoutMs: 180000
    })
    const data = parseJsonStrict(resp.body, resp.status)
    if (resp.status < 200 || resp.status >= 300) {
      const msg = data?.error?.message || data?.message || JSON.stringify(data).slice(0, 240)
      const err = new Error(`HTTP ${resp.status}: ${msg}`)
      err.status = resp.status
      throw err
    }

    const choice = data?.choices?.[0]
    const message = choice?.message ?? {}
    const chunks = []
    if (typeof message.content === 'string' && message.content !== '') {
      chunks.push({ type: 'text-delta', index: 0, text: message.content })
    } else if (Array.isArray(message.content)) {
      const joined = message.content
        .map((c) => (typeof c === 'string' ? c : typeof c?.text === 'string' ? c.text : ''))
        .join('')
      if (joined) chunks.push({ type: 'text-delta', index: 0, text: joined })
    }
    if (Array.isArray(message.tool_calls)) {
      for (const [idx, tc] of message.tool_calls.entries()) {
        chunks.push({
          type: 'block-end',
          index: idx,
          block: {
            type: 'tool-call',
            id: String(tc?.id ?? `call_${idx}`),
            name: String(tc?.function?.name ?? ''),
            arguments:
              typeof tc?.function?.arguments === 'string'
                ? tc.function.arguments
                : JSON.stringify(tc?.function?.arguments ?? {})
          }
        })
      }
    }
    if (data?.usage) {
      chunks.push({
        type: 'usage',
        usage: {
          inputTokens: data.usage.prompt_tokens ?? 0,
          outputTokens: data.usage.completion_tokens ?? 0,
          totalTokens: data.usage.total_tokens ?? 0
        }
      })
    }
    const finishReason = choice?.finish_reason === 'length' ? 'length' : 'stop'
    chunks.push({ type: 'finish', reason: { kind: finishReason } })
    return chunks
  }

  async function callGemini({ baseUrl, apiKey, model, system, messages, tools, toolChoice, maxTokens, temperature, signal }) {
    const cleanModel = String(model).replace(/^models\//, '')
    const base = normalizeGeminiBase(baseUrl)
    const url = `${base}/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`
    const contents = []
    for (const msg of messages ?? []) {
      const role = msg?.role === 'assistant' ? 'model' : 'user'
      const parts = []
      for (const p of msg?.content ?? []) {
        if (p?.type === 'text' && p.text) {
          parts.push({ text: String(p.text) })
        } else if (p?.type === 'image') {
          const att = resolveAttachment(p.attachment)
          if (att) {
            parts.push({ inlineData: { mimeType: att.mediaType, data: att.base64 } })
          }
        }
      }
      if (parts.length > 0) contents.push({ role, parts })
    }

    const payload = {
      contents,
      ...(system && String(system).trim() ? { systemInstruction: { parts: [{ text: String(system) }] } } : {}),
      generationConfig: {
        ...(Number(maxTokens) > 0 ? { maxOutputTokens: Number(maxTokens) } : {}),
        ...(Number.isFinite(temperature) ? { temperature: Number(temperature) } : {})
      }
    }
    if (Array.isArray(tools) && tools.length > 0) {
      payload.tools = [
        {
          functionDeclarations: tools.map((t) => ({
            name: t.name,
            description: t.description || '',
            parameters: t.parameters || { type: 'object', properties: {} }
          }))
        }
      ]
      if (toolChoice === 'required') {
        payload.toolConfig = { functionCallingConfig: { mode: 'ANY' } }
      } else if (typeof toolChoice === 'string' && toolChoice && toolChoice !== 'auto') {
        payload.toolConfig = { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [toolChoice] } }
      }
    }

    const headers = { 'Content-Type': 'application/json' }
    if (apiKey) headers['x-goog-api-key'] = apiKey
    const proxy = await resolveOutboundProxy(url)
    const resp = await httpRequest({
      url,
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      proxy,
      signal,
      timeoutMs: 180000,
      totalTimeoutMs: 180000
    })
    const data = parseJsonStrict(resp.body, resp.status)
    if (resp.status < 200 || resp.status >= 300) {
      const msg = data?.error?.message || data?.message || JSON.stringify(data).slice(0, 240)
      const err = new Error(`HTTP ${resp.status}: ${msg}`)
      err.status = resp.status
      throw err
    }

    const cand = data?.candidates?.[0]
    const parts = cand?.content?.parts ?? []
    const chunks = []
    let textOut = ''
    let callIdx = 0
    for (const part of parts) {
      if (typeof part?.text === 'string' && part.text) textOut += part.text
      if (part?.functionCall?.name) {
        chunks.push({
          type: 'block-end',
          index: callIdx++,
          block: {
            type: 'tool-call',
            id: `gemini_call_${callIdx}`,
            name: String(part.functionCall.name),
            arguments: JSON.stringify(part.functionCall.args ?? {})
          }
        })
      }
    }
    if (textOut) chunks.unshift({ type: 'text-delta', index: 0, text: textOut })
    if (data?.usageMetadata) {
      chunks.push({
        type: 'usage',
        usage: {
          inputTokens: data.usageMetadata.promptTokenCount ?? 0,
          outputTokens: data.usageMetadata.candidatesTokenCount ?? 0,
          totalTokens: data.usageMetadata.totalTokenCount ?? 0
        }
      })
    }
    const kind = cand?.finishReason === 'MAX_TOKENS' ? 'length' : 'stop'
    chunks.push({ type: 'finish', reason: { kind } })
    return chunks
  }

  async function callAgyCli({ model, system, messages, signal }) {
    const info = await detectAgy()
    if (!info.available || !info.path) {
      throw new Error('未检测到官方 Antigravity CLI (agy)，请先安装并登录 agy 或改用自定义 API 接口')
    }
    const promptText = flattenMessagesToPrompt(system, messages)
    const args = ['-p', promptText, '--output-format', 'json']
    if (model && model !== 'default') args.push('--model', model)
    const { stdout } = await execFileAsync(info.path, args, {
      timeout: 180000,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      signal
    })
    let parsed = null
    try {
      parsed = JSON.parse(String(stdout ?? '').trim())
    } catch {
      parsed = { status: 'SUCCESS', response: String(stdout ?? '').trim() }
    }
    if (parsed?.error) throw new Error(String(parsed.error))
    const text = String(parsed?.response ?? '').trim()
    const chunks = []
    if (text) chunks.push({ type: 'text-delta', index: 0, text })
    if (parsed?.usage) {
      chunks.push({
        type: 'usage',
        usage: {
          inputTokens: parsed.usage.input_tokens ?? 0,
          outputTokens: parsed.usage.output_tokens ?? 0,
          totalTokens: parsed.usage.total_tokens ?? 0
        }
      })
    }
    chunks.push({ type: 'finish', reason: { kind: 'stop' } })
    return chunks
  }

  async function callMcpSampling({ system, messages, maxTokens, temperature }) {
    if (!hasMcpSampling() || typeof requestMcpClient !== 'function') {
      throw new Error('当前 MCP 宿主未开放 sampling/createMessage 能力')
    }
    const mcpMessages = []
    for (const msg of messages ?? []) {
      const role = msg?.role === 'assistant' ? 'assistant' : 'user'
      const parts = Array.isArray(msg?.content) ? msg.content : []
      for (const p of parts) {
        if (p?.type === 'text' && p.text) {
          mcpMessages.push({ role, content: { type: 'text', text: String(p.text) } })
        } else if (p?.type === 'image') {
          const att = resolveAttachment(p.attachment)
          if (att) {
            mcpMessages.push({ role, content: { type: 'image', data: att.base64, mimeType: att.mediaType } })
          }
        }
      }
    }
    const res = await requestMcpClient(
      'sampling/createMessage',
      {
        messages: mcpMessages,
        ...(system ? { systemPrompt: String(system) } : {}),
        maxTokens: Number(maxTokens) > 0 ? Number(maxTokens) : 4096,
        ...(Number.isFinite(temperature) ? { temperature: Number(temperature) } : {})
      },
      180000
    )
    const content = res?.content
    let text = ''
    if (typeof content?.text === 'string') text = content.text
    else if (Array.isArray(content)) {
      text = content.map((c) => (typeof c?.text === 'string' ? c.text : '')).join('')
    }
    const chunks = []
    if (text) chunks.push({ type: 'text-delta', index: 0, text })
    chunks.push({ type: 'finish', reason: { kind: 'stop' } })
    return chunks
  }

  async function fetchRemoteModels(override = {}) {
    const saved = await loadCustomConfig()
    const protocol = override?.protocol === 'gemini' ? 'gemini' : override?.protocol === 'openai' ? 'openai' : saved.protocol
    const baseUrl = String(override?.baseUrl ?? '').trim() || saved.baseUrl
    const apiKey =
      typeof override?.apiKey === 'string' && override.apiKey.trim() !== ''
        ? override.apiKey.trim()
        : saved.apiKey
    if (!baseUrl) throw new Error('请先填写 API 地址（Base URL）')
    if (!apiKey && !isLocalUrl(baseUrl)) throw new Error('请先填写 API Key（本地 Ollama 除外）')

    let models = []
    if (protocol === 'gemini') {
      const url = `${normalizeGeminiBase(baseUrl)}/v1beta/models?pageSize=100`
      const headers = {}
      if (apiKey) headers['x-goog-api-key'] = apiKey
      const proxy = await resolveOutboundProxy(url)
      const resp = await httpRequest({ url, method: 'GET', headers, proxy, timeoutMs: 25000, totalTimeoutMs: 30000 })
      const data = parseJsonStrict(resp.body, resp.status)
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`HTTP ${resp.status}: ${data?.error?.message || data?.message || '拉取模型列表失败'}`)
      }
      models = (Array.isArray(data?.models) ? data.models : [])
        .filter((m) => !Array.isArray(m?.supportedGenerationMethods) || m.supportedGenerationMethods.includes('generateContent'))
        .map((m) => {
          const id = String(m?.name ?? '').replace(/^models\//, '').trim()
          const name = String(m?.displayName ?? id).trim() || id
          return { id, name, vision: guessVisionCapable(id, 'gemini', true) }
        })
        .filter((m) => m.id !== '')
    } else {
      const url = normalizeOpenAiEndpoint(baseUrl, '/models')
      const headers = {}
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`
      const proxy = await resolveOutboundProxy(url)
      const resp = await httpRequest({ url, method: 'GET', headers, proxy, timeoutMs: 25000, totalTimeoutMs: 30000 })
      const data = parseJsonStrict(resp.body, resp.status)
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`HTTP ${resp.status}: ${data?.error?.message || data?.message || '拉取模型列表失败'}`)
      }
      const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : []
      models = rows
        .map((m) => {
          const id = String(m?.id ?? m?.name ?? '').trim()
          return id ? { id, name: id, vision: guessVisionCapable(id, 'openai', false) } : null
        })
        .filter(Boolean)
        .sort((a, b) => a.id.localeCompare(b.id))
    }

    if (models.length > 0) {
      await saveCustomConfig({ cachedModels: models })
    }
    return { ok: true, count: models.length, models }
  }

  async function testCustomConnection(override = {}) {
    const saved = await loadCustomConfig()
    const protocol = override?.protocol === 'gemini' ? 'gemini' : override?.protocol === 'openai' ? 'openai' : saved.protocol
    const baseUrl = String(override?.baseUrl ?? '').trim() || saved.baseUrl
    const apiKey =
      typeof override?.apiKey === 'string' && override.apiKey.trim() !== ''
        ? override.apiKey.trim()
        : saved.apiKey
    const model = String(override?.defaultModel ?? '').trim() || saved.defaultModel
    if (!baseUrl) throw new Error('请先填写 API 地址（Base URL）')
    if (!model) throw new Error('请先填写或拉取选择一个模型 ID')
    if (!apiKey && !isLocalUrl(baseUrl)) throw new Error('请先填写 API Key')

    const t0 = Date.now()
    const testReq = {
      baseUrl,
      apiKey,
      model,
      system: 'Reply with OK only.',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Reply OK' }] }],
      maxTokens: 32,
      temperature: 0
    }
    const chunks = protocol === 'gemini' ? await callGemini(testReq) : await callOpenAi(testReq)
    const reply = chunks
      .filter((c) => c.type === 'text-delta')
      .map((c) => c.text)
      .join('')
      .trim()
    return { ok: true, protocol, model, latencyMs: Date.now() - t0, reply: reply.slice(0, 120) }
  }

  async function getSnapshot({ refreshAgy = false } = {}) {
    const [custom, agy] = await Promise.all([loadCustomConfig(), detectAgy({ force: refreshAgy })])
    return {
      standalone: true,
      host: 'antigravity',
      mcpSamplingAvailable: hasMcpSampling(),
      agyAvailable: agy.available,
      agyPath: agy.path,
      agyModels: agy.models,
      envProviders: activeEnvProviders().map((p) => ({ provider: p.provider, label: p.label, envKey: p.envKey })),
      custom: {
        enabled: custom.enabled,
        ready: isCustomReady(custom),
        protocol: custom.protocol,
        baseUrl: custom.baseUrl,
        hasApiKey: custom.apiKey !== '',
        apiKeyMasked: maskSecret(custom.apiKey),
        defaultModel: custom.defaultModel,
        vision: custom.vision,
        cachedModels: custom.cachedModels
      }
    }
  }

  // Hydrate custom config synchronously on startup so `currentSelection()` has zero first-request race.
  try {
    const rawText = readFileSync(AG_LLM_CONFIG_FILE, 'utf8').replace(/^\uFEFF/, '')
    cachedConfig = normalizeCustomConfig(JSON.parse(rawText))
  } catch {
    cachedConfig = normalizeCustomConfig(DEFAULT_CUSTOM)
  }
  detectAgy().catch(() => {})

  const llmService = {
    hostLabel: 'Antigravity',
    unconfiguredReason:
      'Antigravity 桌面端未向插件暴露内置账号模型：请在下方填写自定义 API（Gemini / OpenAI 兼容 / Ollama），或安装并登录官方 agy CLI 后点刷新',

    async listProviders() {
      const [custom, agy] = await Promise.all([loadCustomConfig(), detectAgy()])
      const providers = []
      if (isCustomReady(custom)) {
        providers.push({
          provider: 'custom',
          displayName: `自定义 API (${custom.protocol === 'gemini' ? 'Gemini' : 'OpenAI 兼容'})`
        })
      }
      if (hasMcpSampling()) {
        providers.push({ provider: 'mcp-sampling', displayName: 'MCP Host Sampling (宿主采样)' })
      }
      if (agy.available) {
        providers.push({ provider: 'antigravity-cli', displayName: 'Antigravity CLI (agy)' })
      }
      for (const envProv of activeEnvProviders()) {
        providers.push({ provider: envProv.provider, displayName: envProv.label })
      }
      return providers
    },

    async listModels(provider) {
      if (provider === 'custom') {
        const custom = await loadCustomConfig()
        if (!isCustomReady(custom)) return []
        return customModelsList(custom).map((m) => ({
          id: m.id,
          name: m.name,
          inputModalities: m.vision ? ['text', 'image'] : ['text']
        }))
      }
      if (provider === 'mcp-sampling') {
        return hasMcpSampling()
          ? [{ id: 'default', name: 'Host Sampling Default', inputModalities: ['text', 'image'] }]
          : []
      }
      if (provider === 'antigravity-cli') {
        const agy = await detectAgy()
        return agy.available
          ? agy.models.map((m) => ({ id: m.id, name: m.name, inputModalities: ['text'] }))
          : []
      }
      const envProv = activeEnvProviders().find((p) => p.provider === provider)
      if (envProv) {
        return envProv.models.map((m) => ({
          id: m.id,
          name: m.name,
          inputModalities: m.vision ? ['text', 'image'] : ['text']
        }))
      }
      return []
    },

    async resolveModelInfo(provider, model) {
      const list = await llmService.listModels(provider)
      const hit = list.find((m) => m.id === model)
      if (hit) return hit
      if (provider === 'custom') {
        const custom = await loadCustomConfig()
        const vision = custom.vision === true || guessVisionCapable(model, custom.protocol, false)
        return { id: model, name: model, inputModalities: vision ? ['text', 'image'] : ['text'] }
      }
      return { id: model, name: model, inputModalities: ['text'] }
    },

    async *stream(request) {
      const provider = String(request?.provider ?? '').trim()
      const model = String(request?.model ?? '').trim()
      let chunks = []

      if (provider === 'custom') {
        const custom = await loadCustomConfig()
        if (!isCustomReady(custom)) throw new Error('自定义提示词模型接口未启用或配置不完整')
        const targetModel = model || custom.defaultModel
        const callArgs = {
          baseUrl: custom.baseUrl,
          apiKey: custom.apiKey,
          model: targetModel,
          system: request.system,
          messages: request.messages,
          tools: request.tools,
          toolChoice: request.toolChoice,
          maxTokens: request.maxTokens,
          temperature: request.temperature,
          signal: request.signal
        }
        chunks = custom.protocol === 'gemini' ? await callGemini(callArgs) : await callOpenAi(callArgs)
      } else if (provider === 'mcp-sampling') {
        chunks = await callMcpSampling(request)
      } else if (provider === 'antigravity-cli') {
        chunks = await callAgyCli(request)
      } else {
        const envProv = activeEnvProviders().find((p) => p.provider === provider)
        if (!envProv) throw new Error(`未知或未启用的提示词模型提供方：${provider}`)
        const apiKey = String(process.env[envProv.envKey] ?? '').trim()
        const callArgs = {
          baseUrl: envProv.baseUrl,
          apiKey,
          model: model || envProv.models[0].id,
          system: request.system,
          messages: request.messages,
          tools: request.tools,
          toolChoice: request.toolChoice,
          maxTokens: request.maxTokens,
          temperature: request.temperature,
          signal: request.signal
        }
        chunks = envProv.protocol === 'gemini' ? await callGemini(callArgs) : await callOpenAi(callArgs)
      }

      for (const chunk of chunks) yield chunk
    }
  }

  const agentDefaultModelService = {
    currentSelection() {
      return currentSelectionSync()
    }
  }

  const attachmentsService = {
    async saveImage({ data, mediaType, name }) {
      const id = `ag-att-${randomUUID()}`
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data)
      attachmentStore.set(id, {
        id,
        name: String(name ?? 'image'),
        mediaType: String(mediaType || 'image/png'),
        base64: buf.toString('base64')
      })
      if (attachmentStore.size > MAX_ATTACHMENTS) {
        const oldestKey = attachmentStore.keys().next().value
        if (oldestKey) attachmentStore.delete(oldestKey)
      }
      return { id, mediaType: String(mediaType || 'image/png'), name: String(name ?? 'image') }
    }
  }

  return {
    llmService,
    agentDefaultModelService,
    attachmentsService,
    getSnapshot,
    saveCustomConfig,
    fetchRemoteModels,
    testCustomConnection,
    detectAgy
  }
}
