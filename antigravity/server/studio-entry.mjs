import React from 'react'
import { createRoot } from 'react-dom/client'
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables
} from '@modelcontextprotocol/ext-apps'

const API_ORIGIN = window.__NAI_API_ORIGIN__ || ''
const APP_VERSION = window.__NAI_VERSION__ || '1.0.0'

function rewriteApiUrl(url) {
  if (typeof url === 'string' && API_ORIGIN && url.startsWith('/nai-imagegen/api')) {
    return `${API_ORIGIN}${url}`
  }
  return url
}

// Patch fetch so all relative `/nai-imagegen/api/*` requests hit the loopback server
// cleanly even inside an isolated MCP App iframe origin.
if (API_ORIGIN && typeof window.fetch === 'function') {
  const nativeFetch = window.fetch.bind(window)
  window.fetch = (input, init) => {
    if (typeof input === 'string') {
      return nativeFetch(rewriteApiUrl(input), init)
    }
    if (input instanceof Request && input.url) {
      const nextUrl = rewriteApiUrl(input.url)
      if (nextUrl !== input.url) {
        return nativeFetch(new Request(nextUrl, input), init)
      }
    }
    return nativeFetch(input, init)
  }
}

// Patch Image so canvas reads (e.g. inpaint mask editor) never hit tainted-canvas errors
// across the iframe origin -> 127.0.0.1 loopback boundary.
if (API_ORIGIN && typeof window.Image === 'function') {
  const NativeImage = window.Image
  window.Image = function PatchedImage(width, height) {
    const img = arguments.length > 0 ? new NativeImage(width, height) : new NativeImage()
    img.crossOrigin = 'anonymous'
    const proto = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')
    if (proto?.set && proto?.get) {
      Object.defineProperty(img, 'src', {
        configurable: true,
        get() {
          return proto.get.call(this)
        },
        set(val) {
          if (typeof val === 'string' && val.startsWith('/nai-imagegen/api')) {
            this.crossOrigin = 'anonymous'
            proto.set.call(this, `${API_ORIGIN}${val}`)
          } else {
            proto.set.call(this, val)
          }
        }
      })
    }
    return img
  }
  window.Image.prototype = NativeImage.prototype
}

// Receive the prebuilt upstream client bundle loaded right before/after this script.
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

function applyThemeContext(ctx) {
  if (!ctx) return
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme)
    document.documentElement.dataset.theme = ctx.theme
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables)
  }
}

async function initMcpAppBridge() {
  // Only connect the MCP App postMessage bridge when embedded in an iframe.
  if (window.parent === window) {
    const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches
    document.documentElement.dataset.theme = prefersDark ? 'dark' : 'light'
    return null
  }
  try {
    const app = new App({ name: 'NovelAI Studio', version: APP_VERSION }, {})
    app.ontoolinput = () => {}
    app.ontoolresult = () => {}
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

  function StudioRoot() {
    const [narrow, setNarrow] = React.useState(() => window.innerWidth < 720)
    React.useEffect(() => {
      const onResize = () => setNarrow(window.innerWidth < 720)
      window.addEventListener('resize', onResize)
      return () => window.removeEventListener('resize', onResize)
    }, [])

    return React.createElement(
      'div',
      { className: narrow ? 'nai-ag-shell is-side' : 'nai-ag-shell is-page' },
      React.createElement(mod.NaiPanel, { t, layout: narrow ? 'side' : 'page' })
    )
  }

  createRoot(rootEl).render(React.createElement(StudioRoot))
}

initMcpAppBridge().finally(() => {
  mountStudio()
})
