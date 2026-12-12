#!/usr/bin/env node
/**
 * Antigravity MCP Server + MCP App host adapter for `dsh-nai-imagegen`.
 *
 * - Mounts repository root `index.js` without modifying DSH host code.
 * - Isolates runtime data under `antigravity/data` by default, or honors
 *   `NAI_PLUGIN_DATA_HOME` / `DSH_HOME` when set by the user.
 * - Exposes all `nai_*` tools over MCP stdio (JSON-RPC 2.0).
 * - Starts a loopback HTTP server (`127.0.0.1:<ephemeral-port>`) hosting:
 *     - `/nai-imagegen/api/*` (upstream HTTP API, with CORS headers for MCP App iframe)
 *     - `/` (standalone browser fallback Studio UI)
 * - Serves `ui://nai-imagegen/studio.html` (`text/html;profile=mcp-app`) for
 *   Antigravity's `aux_pane` and `global` sidebar entrypoints.
 */
import http from 'node:http'
import { CARD_TOOLS, CARD_URI, cardResult } from './card-result.mjs'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createInterface } from 'node:readline'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ADAPTER_ROOT = resolve(__dirname, '..')
const REPO_ROOT = resolve(__dirname, '..', '..')
const rawPluginData = process.env.NAI_PLUGIN_DATA_HOME || ''
const cleanPluginData = rawPluginData && !rawPluginData.includes('${') ? rawPluginData : ''
const DATA_HOME = cleanPluginData || process.env.DSH_HOME || join(ADAPTER_ROOT, 'data')
const STUDIO_BUNDLE_PATH = join(ADAPTER_ROOT, 'dist', 'studio-app.html')
const STUDIO_URI = 'ui://nai-imagegen/studio.html'
const SESSION_TOKEN = randomBytes(24).toString('hex')

// Configure DSH_HOME BEFORE importing upstream modules so state paths resolve cleanly.
process.env.DSH_HOME = DATA_HOME

// Redirect any stray console.log/info/warn to stderr so MCP stdio stays clean.
const logErr = (...args) => {
  const line = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')
  process.stderr.write(`[nai-imagegen-mcp] ${line}\n`)
}
console.log = logErr
console.info = logErr
console.warn = logErr
console.debug = () => {}

let pkgVersion = '1.0.0'
try {
  const pkg = JSON.parse(await readFile(join(REPO_ROOT, 'package.json'), 'utf8'))
  if (pkg?.version) pkgVersion = String(pkg.version)
} catch {
  // fallback to default version
}

// Dynamically import repository root `index.js` and the Antigravity LLM adapter AFTER setting DSH_HOME.
const upstream = await import(pathToFileURL(join(REPO_ROOT, 'index.js')).href)
const { createAntigravityLlmAdapter } = await import(pathToFileURL(join(__dirname, 'llm-adapter.mjs')).href)

/** @type {Record<string, any>} */
let clientCapabilities = {}
/** @type {Map<string, { resolve: (v: any) => void, reject: (e: Error) => void, timer: any }>} */
const pendingClientRequests = new Map()
let serverReqSeq = 0

function requestMcpClient(method, params = {}, timeoutMs = 180000) {
  return new Promise((resolveReq, rejectReq) => {
    const id = `srv-${++serverReqSeq}`
    const timer = setTimeout(() => {
      pendingClientRequests.delete(id)
      rejectReq(new Error(`MCP client request timeout: ${method}`))
    }, timeoutMs)
    pendingClientRequests.set(id, { resolve: resolveReq, reject: rejectReq, timer })
    sendMessage({ jsonrpc: '2.0', id, method, params })
  })
}

const llmAdapter = createAntigravityLlmAdapter({
  hasMcpSampling: () => Boolean(clientCapabilities?.sampling),
  requestMcpClient
})

/** @type {Map<string, any>} */
const registeredTools = new Map()
/** @type {Array<{ path: string, handler: (req: http.IncomingMessage, res: http.ServerResponse) => any }>} */
const webRoutes = []
/** @type {Array<() => void>} */
const disposers = []

const mockCtx = {
  tools: {
    register(toolDef) {
      if (!toolDef?.name) return () => {}
      registeredTools.set(toolDef.name, toolDef)
      return () => {
        registeredTools.delete(toolDef.name)
      }
    }
  },
  webServer: {
    register(route) {
      webRoutes.push(route)
      return () => {
        const idx = webRoutes.indexOf(route)
        if (idx >= 0) webRoutes.splice(idx, 1)
      }
    }
  },
  effect(fn) {
    try {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
    } catch (err) {
      logErr('effect error:', err?.message ?? String(err))
    }
  },
  get(serviceName) {
    if (serviceName === 'llm') return llmAdapter.llmService
    if (serviceName === 'agentDefaultModel') return llmAdapter.agentDefaultModelService
    if (serviceName === 'attachments') return llmAdapter.attachmentsService
    return undefined
  }
}

upstream.apply(mockCtx)

/** Load built studio HTML and inject the active loopback API base URL + session token. */
async function buildStudioHtml(origin, uri = STUDIO_URI) {
  try {
    const template = await readFile(STUDIO_BUNDLE_PATH, 'utf8')
    return template
      .replace('data-nai-view="studio"', uri === CARD_URI ? 'data-nai-view="card"' : 'data-nai-view="studio"')
      .replace(
        'window.__NAI_API_ORIGIN__ = "__NAI_INJECTED_ORIGIN__";',
        `window.__NAI_API_ORIGIN__ = ${JSON.stringify(origin)};`
      )
      .replace(
        'window.__NAI_SESSION_TOKEN__ = "__NAI_INJECTED_TOKEN__";',
        `window.__NAI_SESSION_TOKEN__ = ${JSON.stringify(SESSION_TOKEN)};`
      )
      .replace('<!--__NAI_BASE_TAG__-->', `<base href="${origin}/">`)
  } catch (err) {
    return `<!doctype html><html><head><meta charset="utf-8"><title>NovelAI Studio</title></head><body style="font-family:system-ui,sans-serif;padding:24px;"><h2>NovelAI Studio bundle not built</h2><p>Run <code>npm install &amp;&amp; npm run build:studio</code> inside <code>antigravity/</code>.</p><p>${String(err?.message ?? err)}</p></body></html>`
  }
}

/** Constant-time check for the per-process loopback session token. */
function hasValidSession(req, urlObj) {
  const candidate = String(req.headers['x-nai-session'] || urlObj.searchParams.get('nai_st') || '')
  if (candidate.length !== SESSION_TOKEN.length) return false
  return timingSafeEqual(Buffer.from(candidate, 'utf8'), Buffer.from(SESSION_TOKEN, 'utf8'))
}

/** Add loopback CORS headers for authenticated MCP App iframe requests. */
function applyCors(req, res) {
  const origin = req.headers.origin || '*'
  res.setHeader('Access-Control-Allow-Origin', origin === 'null' ? '*' : origin)
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, X-Nai-Session')
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
}

let apiOrigin = 'http://127.0.0.1:0'

const httpServer = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    applyCors(req, res)
    res.statusCode = 204
    res.end()
    return
  }

  const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1')
  const pathname = parsedUrl.pathname

  // Require per-session token on both fallback UI and API routes so arbitrary websites
  // visited in the user's browser cannot probe or mutate local NovelAI credentials/state.
  if (!hasValidSession(req, parsedUrl)) {
    applyCors(req, res)
    res.statusCode = 403
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify({ error: 'Forbidden: invalid or missing session token' }))
    return
  }

  // Browser fallback Studio page (never sets Access-Control-Allow-Origin)
  if (pathname === '/' || pathname === '/studio' || pathname === '/studio.html') {
    const html = await buildStudioHtml(apiOrigin)
    res.statusCode = 200
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.end(html)
    return
  }

  applyCors(req, res)
  if (parsedUrl.searchParams.has('nai_st')) {
    parsedUrl.searchParams.delete('nai_st')
    const qs = parsedUrl.searchParams.toString()
    req.url = qs ? `${pathname}?${qs}` : pathname
  }

  // Antigravity standalone LLM configuration routes (only present in MCP adapter, never touches DSH host)
  if (pathname.startsWith('/nai-imagegen/api/antigravity/llm')) {
    const sendApiJson = (status, data) => {
      res.statusCode = status
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.end(JSON.stringify(data))
    }
    const readBodyJson = async () => {
      const chunks = []
      let total = 0
      for await (const chunk of req) {
        total += chunk.length
        if (total > 1024 * 1024) throw new Error('Request body too large')
        chunks.push(chunk)
      }
      const text = Buffer.concat(chunks).toString('utf8').trim()
      return text ? JSON.parse(text) : {}
    }
    try {
      if (req.method === 'GET' && pathname === '/nai-imagegen/api/antigravity/llm') {
        const refreshAgy = parsedUrl.searchParams.get('refresh') === '1'
        return sendApiJson(200, await llmAdapter.getSnapshot({ refreshAgy }))
      }
      if (req.method === 'POST' && pathname === '/nai-imagegen/api/antigravity/llm') {
        const body = await readBodyJson()
        await llmAdapter.saveCustomConfig(body)
        return sendApiJson(200, await llmAdapter.getSnapshot())
      }
      if (req.method === 'POST' && pathname === '/nai-imagegen/api/antigravity/llm/fetch-models') {
        const body = await readBodyJson()
        return sendApiJson(200, await llmAdapter.fetchRemoteModels(body))
      }
      if (req.method === 'POST' && pathname === '/nai-imagegen/api/antigravity/llm/test') {
        const body = await readBodyJson()
        return sendApiJson(200, await llmAdapter.testCustomConnection(body))
      }
      return sendApiJson(404, { error: 'Not found' })
    } catch (err) {
      return sendApiJson(Number(err?.status) >= 400 && Number(err?.status) < 600 ? Number(err.status) : 400, {
        error: String(err?.message ?? err)
      })
    }
  }

  for (const route of webRoutes) {
    if (pathname === route.path || pathname.startsWith(`${route.path}/`)) {
      try {
        await route.handler(req, res)
      } catch (err) {
        if (!res.headersSent) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(JSON.stringify({ error: String(err?.message ?? err) }))
        }
      }
      return
    }
  }

  res.statusCode = 404
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify({ error: 'Not found' }))
})

await new Promise((resolveListen, rejectListen) => {
  httpServer.once('error', rejectListen)
  httpServer.listen(0, '127.0.0.1', () => {
    const addr = httpServer.address()
    if (addr && typeof addr === 'object') {
      apiOrigin = `http://127.0.0.1:${addr.port}`
    }
    resolveListen()
  })
})

logErr(`Ready. Version=${pkgVersion}, Tools=${registeredTools.size}, HTTP=${apiOrigin}, DSH_HOME=${DATA_HOME}`)

// ------------------------------------------------------------------ MCP I/O --

function sendMessage(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`)
}

function sendResult(id, result) {
  sendMessage({ jsonrpc: '2.0', id, result })
}

function sendError(id, code, message, data) {
  const err = { code, message }
  if (data !== undefined) err.data = data
  sendMessage({ jsonrpc: '2.0', id, error: err })
}

function listMcpTools() {
  const tools = []

  // Dedicated Studio UI entrypoint (aux_pane + global sidebar)
  tools.push({
    name: 'nai_open_studio',
    title: 'NovelAI Studio',
    description:
      'Open the interactive NovelAI Studio UI panel in Antigravity (side pane or full-page sidebar) to manage tokens, key pool, artists, characters, gallery, img2img/inpaint, and settings.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    },
    _meta: {
      ui: { resourceUri: STUDIO_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'NovelAI Studio' },
          { type: 'global', title: 'NovelAI Studio' }
        ]
      }
    }
  })

  for (const toolDef of registeredTools.values()) {
    tools.push({
      name: toolDef.name,
      description: toolDef.description || '',
      inputSchema: toolDef.parameters || { type: 'object', properties: {} },
      ...(CARD_TOOLS.has(toolDef.name) ? { _meta: { ui: { resourceUri: CARD_URI } } } : {})
    })
  }

  return tools
}

function studioResourceDescriptor(uri = STUDIO_URI) {
  const card = uri === CARD_URI
  return {
    uri,
    name: card ? 'NovelAI result' : 'NovelAI Studio',
    description: card ? 'Review prompts and browse a generated image batch' : 'Interactive NovelAI ImageGen Studio panel',
    mimeType: 'text/html;profile=mcp-app',
    _meta: {
      ui: {
        prefersBorder: false,
        csp: {
          connectDomains: [apiOrigin],
          resourceDomains: [apiOrigin],
          baseUriDomains: [apiOrigin]
        }
      }
    }
  }
}

async function handleToolCall(name, args) {
  if (name === 'nai_open_studio') {
    let statusSummary = 'NovelAI Studio is ready in the side pane.'
    const statusTool = registeredTools.get('nai_status')
    if (statusTool) {
      try {
        const val = await statusTool.execute({}, { signal: new AbortController().signal })
        const rendered = statusTool.output?.render?.({}, val)
        const text = Array.isArray(rendered) ? rendered.map((b) => b.text).join('\n') : ''
        if (text) statusSummary = text
      } catch {
        // ignore
      }
    }
    return {
      content: [{ type: 'text', text: statusSummary }],
      structuredContent: {
        apiOrigin,
        dataHome: DATA_HOME,
        toolCount: registeredTools.size
      }
    }
  }

  const toolDef = registeredTools.get(name)
  if (!toolDef) {
    return {
      isError: true,
      content: [{ type: 'text', text: `Unknown tool: ${name}` }]
    }
  }

  try {
    const controller = new AbortController()
    const value = await toolDef.execute(args ?? {}, { signal: controller.signal })
    const rendered = toolDef.output?.render?.(args ?? {}, value)
    const content =
      Array.isArray(rendered) && rendered.length > 0
        ? rendered
        : [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }]
    const naiCard = cardResult(name, value)
    return naiCard ? { content, structuredContent: { naiCard } } : { content }
  } catch (err) {
    return {
      isError: true,
      content: [{ type: 'text', text: `Error in ${name}: ${String(err?.message ?? err)}` }]
    }
  }
}

async function handleRequest(msg) {
  const { id, method, params } = msg
  // Notifications have no id
  if (id === undefined || id === null) {
    return
  }

  try {
    switch (method) {
      case 'initialize': {
        const clientVersion = params?.protocolVersion || '2025-03-26'
        clientCapabilities = params?.capabilities && typeof params.capabilities === 'object' ? params.capabilities : {}
        sendResult(id, {
          protocolVersion: clientVersion,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false }
          },
          serverInfo: {
            name: 'nai-imagegen',
            version: pkgVersion
          }
        })
        return
      }
      case 'ping': {
        sendResult(id, {})
        return
      }
      case 'tools/list': {
        sendResult(id, { tools: listMcpTools() })
        return
      }
      case 'tools/call': {
        const result = await handleToolCall(params?.name, params?.arguments)
        sendResult(id, result)
        return
      }
      case 'resources/list': {
        sendResult(id, { resources: [studioResourceDescriptor(), studioResourceDescriptor(CARD_URI)] })
        return
      }
      case 'resources/read': {
        const uri = params?.uri
        if (uri !== STUDIO_URI && uri !== CARD_URI) {
          sendError(id, -32602, `Unknown resource URI: ${uri}`)
          return
        }
        const html = await buildStudioHtml(apiOrigin, uri)
        sendResult(id, {
          contents: [
            {
              uri,
              mimeType: 'text/html;profile=mcp-app',
              text: html,
              _meta: studioResourceDescriptor(uri)._meta
            }
          ]
        })
        return
      }
      default: {
        sendError(id, -32601, `Method not found: ${method}`)
      }
    }
  } catch (err) {
    sendError(id, -32603, String(err?.message ?? err))
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  let msg
  try {
    msg = JSON.parse(trimmed)
  } catch (err) {
    logErr('Invalid JSON from stdin:', err?.message ?? String(err))
    return
  }
  // Handle JSON-RPC responses to server-initiated requests (e.g. sampling/createMessage)
  if (msg.method === undefined && msg.id !== undefined && pendingClientRequests.has(String(msg.id))) {
    const entry = pendingClientRequests.get(String(msg.id))
    pendingClientRequests.delete(String(msg.id))
    clearTimeout(entry.timer)
    if (msg.error) entry.reject(new Error(String(msg.error?.message ?? 'MCP client request failed')))
    else entry.resolve(msg.result)
    return
  }
  handleRequest(msg).catch((err) => logErr('Unhandled request error:', err?.message ?? String(err)))
})

function shutdown() {
  for (const dispose of disposers) {
    try {
      dispose()
    } catch {
      // ignore
    }
  }
  httpServer.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 1000).unref()
}

rl.on('close', shutdown)
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
