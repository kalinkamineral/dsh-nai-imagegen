/**
 * Shared constants, API client and CSS style injection for the browser half.
 */
const SIDE_CSS = require('./styles/side.css') + '\n' + require('./styles/chat.css')

const NS = 'naiImagegen'
const API = '/nai-imagegen/api'
const PANEL_ID = 'nai-imagegen'
const HEAVY_UNITS = 4

const SAMPLERS = ['k_euler_ancestral', 'k_euler', 'k_dpmpp_2s_ancestral', 'k_dpmpp_2m_sde', 'k_dpmpp_2m', 'k_dpmpp_sde', 'ddim_v3']

const MODEL_FALLBACK = [
  { id: 'nai-diffusion-5-curated', label: 'NAI Diffusion V5 Curated', family: 'v5' },
  { id: 'nai-diffusion-5-full', label: 'NAI Diffusion V5 Full', family: 'v5' },
  { id: 'nai-diffusion-4-5-curated', label: 'NAI Diffusion V4.5 Curated', family: 'v4.5' },
  { id: 'nai-diffusion-4-5-full', label: 'NAI Diffusion V4.5 Full', family: 'v4.5' },
  { id: 'nai-diffusion-4-curated-preview', label: 'NAI Diffusion V4 Curated', family: 'v4' },
  { id: 'nai-diffusion-4-full', label: 'NAI Diffusion V4 Full', family: 'v4' },
  { id: 'nai-diffusion-3', label: 'NAI Diffusion Anime V3', family: 'v3' }
]
const MODELS = MODEL_FALLBACK.map((model) => model.id)

const FORM_FIELDS = [
  'baseUrl', 'model', 'decode', 'proxy', 'requestTimeoutMs', 'useNewSharedTrial',
  'width', 'height', 'steps', 'scale', 'sampler', 'ucPreset', 'header',
  'negativePrompt', 'outputDir', 'sourceDir', 'libraryDir', 'librarySourceDir',
  'maxImagesPerCall', 'keepImages', 'inlinePreviewJpg', 'inlinePreviewQuality', 'inlinePreviewMaxEdge', 'cfgRescale', 'noiseSchedule', 'variety', 'smea',
  'llmProvider', 'llmModel', 'llmMaxTokens', 'writerRetries',
  'autoCheckUpdate', 'autoApplyUpdate', 'updateMirror'
]

/**
 * One API call against the Host half.
 * @param {string} path
 * @param {RequestInit} [init]
 */
async function api(path, init) {
  const response = await fetch(`${API}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init
  })
  const text = await response.text()
  let body
  try {
    body = text ? JSON.parse(text) : {}
  } catch {
    throw new Error(`${response.status}: ${text.slice(0, 200)}`)
  }
  if (!response.ok) throw Object.assign(new Error(body.error || `HTTP ${response.status}`), body, { status: response.status })
  return body
}

const token = (name, fallback) => `var(${name}, ${fallback})`

let sideStylesReady = false
function ensureSideStyles() {
  if (sideStylesReady || typeof document === 'undefined' || typeof document.createElement !== 'function') return
  let node = document.getElementById('nai-imagegen-side-css')
  if (node === null) {
    node = document.createElement('style')
    node.id = 'nai-imagegen-side-css'
    document.head.appendChild(node)
  }
  node.textContent = SIDE_CSS
  sideStylesReady = true
}

/** Shared live controller for the transcript scanner (`codeButtons`). */
const blockButtonsState = {
  set: () => {},
  active: false,
  dispose: null
}

module.exports = {
  NS,
  API,
  PANEL_ID,
  HEAVY_UNITS,
  SAMPLERS,
  MODEL_FALLBACK,
  MODELS,
  FORM_FIELDS,
  api,
  token,
  ensureSideStyles,
  blockButtonsState
}
