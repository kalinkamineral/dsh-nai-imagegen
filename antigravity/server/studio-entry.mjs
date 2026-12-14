import React from 'react'
import { studioCardComponents } from './studio-cards.mjs'
import { createRoot } from 'react-dom/client'
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables
} from '@modelcontextprotocol/ext-apps'

const rawOrigin = typeof window.__NAI_API_ORIGIN__ === 'string' ? window.__NAI_API_ORIGIN__ : ''
const API_ORIGIN = rawOrigin && !/^__NAI_/.test(rawOrigin) ? rawOrigin : ''
const rawToken = typeof window.__NAI_SESSION_TOKEN__ === 'string' ? window.__NAI_SESSION_TOKEN__ : ''
const SESSION_TOKEN = rawToken && !/^__NAI_/.test(rawToken) ? rawToken : ''
const APP_VERSION = window.__NAI_VERSION__ || '1.0.0'

function isNaiApiUrl(url) {
  if (typeof url !== 'string') return false
  if (url.startsWith('/nai-imagegen/api')) return true
  if (API_ORIGIN && url.startsWith(`${API_ORIGIN}/nai-imagegen/api`)) return true
  return false
}

function rewriteApiUrl(url, withQueryToken = false) {
  if (!isNaiApiUrl(url)) return url
  let full = url.startsWith('/nai-imagegen/api') && API_ORIGIN ? `${API_ORIGIN}${url}` : url
  if (withQueryToken && SESSION_TOKEN && !/[?&]nai_st=/.test(full)) {
    full += `${full.includes('?') ? '&' : '?'}nai_st=${encodeURIComponent(SESSION_TOKEN)}`
  }
  return full
}

// Patch fetch so all relative `/nai-imagegen/api/*` requests hit the loopback server
// with the per-session `X-Nai-Session` header inside the isolated MCP App iframe.
if (API_ORIGIN && typeof window.fetch === 'function') {
  const nativeFetch = window.fetch.bind(window)
  window.fetch = (input, init) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof Request ? input.url : ''
    if (isNaiApiUrl(rawUrl)) {
      const nextUrl = rewriteApiUrl(rawUrl, false)
      const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined))
      if (SESSION_TOKEN) headers.set('X-Nai-Session', SESSION_TOKEN)
      if (input instanceof Request) {
        return nativeFetch(new Request(nextUrl, input), { ...init, headers })
      }
      return nativeFetch(nextUrl, { ...init, headers })
    }
    return nativeFetch(input, init)
  }
}

// Patch HTMLImageElement.prototype.src, HTMLAnchorElement.prototype.href, setAttribute,
// and `new Image()` so React `<img>`/`<a>` elements and Inpaint `<canvas>` loads all carry
// the loopback origin, `crossOrigin = 'anonymous'`, and `?nai_st=` session token.
if (API_ORIGIN && typeof HTMLImageElement !== 'undefined') {
  const imgSrcDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')
  if (imgSrcDesc?.set && imgSrcDesc?.get) {
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      configurable: true,
      enumerable: true,
      get() {
        return imgSrcDesc.get.call(this)
      },
      set(val) {
        if (isNaiApiUrl(val)) {
          this.crossOrigin = 'anonymous'
          imgSrcDesc.set.call(this, rewriteApiUrl(val, true))
        } else {
          imgSrcDesc.set.call(this, val)
        }
      }
    })
  }
  if (typeof HTMLAnchorElement !== 'undefined') {
    const aHrefDesc = Object.getOwnPropertyDescriptor(HTMLAnchorElement.prototype, 'href')
    if (aHrefDesc?.set && aHrefDesc?.get) {
      Object.defineProperty(HTMLAnchorElement.prototype, 'href', {
        configurable: true,
        enumerable: true,
        get() {
          return aHrefDesc.get.call(this)
        },
        set(val) {
          aHrefDesc.set.call(this, isNaiApiUrl(val) ? rewriteApiUrl(val, true) : val)
        }
      })
    }
  }
  const origSetAttr = Element.prototype.setAttribute
  Element.prototype.setAttribute = function patchedSetAttribute(name, value) {
    const lower = String(name).toLowerCase()
    if ((lower === 'src' || lower === 'href') && isNaiApiUrl(String(value))) {
      if (this.tagName === 'IMG') this.crossOrigin = 'anonymous'
      return origSetAttr.call(this, name, rewriteApiUrl(String(value), true))
    }
    return origSetAttr.call(this, name, value)
  }
}

// Receive the prebuilt upstream client bundle loaded right before this script.
let loadedModule = null
window.__ModuleLoader__ = {
  load({ factory }) {
    loadedModule = factory((spec) => {
      if (spec === 'react') return React
      throw new Error(`Unsupported host module: ${spec}`)
    })
    return loadedModule
  }
}

function makeTranslator(dict) {
  return function t(key, vars) {
    const raw = Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : key
    if (!vars || typeof raw !== 'string') return raw
    return raw.replace(/(?<!\{)\{([a-zA-Z0-9_]+)\}(?!\})/g, (m, name) =>
      Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : m
    )
  }
}

let currentTheme = 'light'
function syncThemeDom(theme) {
  if (!theme) return
  currentTheme = theme
  document.documentElement.dataset.theme = theme
  if (document.body) {
    document.body.toggleAttribute('data-ds-dark-theme', theme === 'dark')
  }
}

function applyThemeContext(ctx) {
  if (!ctx) return
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme)
    syncThemeDom(ctx.theme)
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables)
  }
  const maxH = Number(ctx.containerDimensions?.maxHeight)
  if (Number.isFinite(maxH) && maxH >= 200) {
    document.documentElement.style.setProperty('--nai-ag-max-height', `${Math.round(maxH)}px`)
  }
}

const cardView = document.documentElement.dataset.naiView === 'card'
let currentResult = null
let currentInput = null
let publishResult = null
let publishInput = null
let unmount = null
let disposed = false
function receiveResult(result) {
  if (!cardView || disposed) return
  currentResult = result
  publishResult?.(result)
}
function receiveInput(input) {
  if (!cardView || disposed) return
  currentInput = input
  publishInput?.(input)
}

async function initMcpAppBridge() {
  // Only connect the MCP App postMessage bridge when embedded in an iframe.
  if (window.parent === window) {
    const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches
    syncThemeDom(prefersDark ? 'dark' : 'light')
    return null
  }
  try {
    const app = new App({ name: 'NovelAI Studio', version: APP_VERSION }, {})
    // The host may deliver tool input/result before React mounts. Buffer the last
    // notification; tool input is read-only preview and must never submit a render.
    app.ontoolinput = receiveInput
    app.ontoolresult = receiveResult
    app.ontoolcancelled = () => receiveResult({ cancelled: true })
    app.onteardown = async () => {
      disposed = true
      unmount?.()
      return {}
    }
    app.onhostcontextchanged = (ctx) => applyThemeContext(ctx)
    await app.connect()
    applyThemeContext(app.getHostContext())
    return app
  } catch (err) {
    console.warn('[nai-imagegen-studio] MCP App connect skipped:', err)
    return null
  }
}

function mountStudio() {
  syncThemeDom(currentTheme)
  if (typeof window.__NAI_RUN_UPSTREAM_CLIENT__ === 'function') {
    window.__NAI_RUN_UPSTREAM_CLIENT__()
  }
  const mod = loadedModule
  const rootEl = document.getElementById('root')
  if (!rootEl) return
  if (!mod || !mod.NaiPanel) {
    rootEl.innerHTML = '<div style="padding:24px;font-family:system-ui,sans-serif">Failed to load NovelAI Studio panel.</div>'
    return
  }

  const lang = String(navigator.language || 'zh').toLowerCase().startsWith('en') ? 'en' : 'zh'
  const dict = lang === 'en' && mod.en ? mod.en : mod.zh || {}
  const t = makeTranslator(dict)

  const h = React.createElement
  const { Shelf, Card } = studioCardComponents(React, mod.studioCards, t)
  function Workbench({ action, shelf }) {
    const [narrow, setNarrow] = React.useState(() => window.innerWidth < 720)
    React.useEffect(() => {
      const onResize = () => setNarrow(window.innerWidth < 720)
      window.addEventListener('resize', onResize)
      return () => window.removeEventListener('resize', onResize)
    }, [])

    return React.createElement(
      'div',
      { className: narrow ? 'nai-ag-shell is-side' : 'nai-ag-shell is-page' },
      h(mod.NaiPanel, { t, layout: narrow ? 'side' : 'page', studio: true,
        studioAction: action, studioChat: shelf ? h(Shelf) : null })
    )
  }

  function ResultApp() {
    const [result, setResult] = React.useState(currentResult)
    const [toolInput, setToolInput] = React.useState(currentInput)
    const [action, setAction] = React.useState(null)
    const [inStudio, setInStudio] = React.useState(false)
    React.useEffect(() => {
      publishResult = (next) => { setResult(next); setInStudio(false) }
      publishInput = setToolInput
      setResult(currentResult)
      setToolInput(currentInput)
      return () => { publishResult = null; publishInput = null }
    }, [])
    const panelAction = React.useCallback((command, name) => {
      setAction({ action: command, name })
      setInStudio(true)
      return true
    }, [])
    const data = result?.structuredContent?.naiCard
    const pendingPrompt = !result && typeof toolInput?.arguments?.prompt === 'string'
      ? toolInput.arguments.prompt.trim().slice(0, 140)
      : ''
    const message = !result
      ? (pendingPrompt ? `${t('agWaiting')} · ${pendingPrompt}` : t('agWaiting'))
      : result.cancelled ? t('sideRenderCancelled')
        : result.isError ? result.content?.find((row) => row.type === 'text')?.text || t('failed')
          : data ? '' : t('sideViewerNoMeta')
    return h('div', { className: 'nai-ag-result' },
      h('div', { hidden: inStudio }, message
        ? h('div', { className: 'nai-ag-note', role: result?.isError ? 'alert' : 'status' }, message)
        : h(Card, { data, panelAction })),
      action ? h('div', { hidden: !inStudio },
        h('button', { type: 'button', className: 'nai-ag-return', onClick: () => setInStudio(false) }, t('agReturn')),
        h(Workbench, { action })) : null)
  }
  document.documentElement.lang = lang
  const root = createRoot(rootEl)
  const removeMenu = mod.installImageMenu(t)
  unmount = () => {
    document.querySelectorAll('[data-nai-viewer]').forEach((node) => node.remove())
    root.unmount()
    removeMenu()
    currentResult = null
    currentInput = null
    unmount = null
  }
  root.render(cardView ? h(ResultApp) : h(Workbench, { shelf: true }))
}

initMcpAppBridge().finally(() => {
  if (!disposed) mountStudio()
})
