/**
 * Desktop Studio & Sidebar Workbench (`NaiPanel`).
 */
const React = require('react')
const h = React.createElement
const { API, FORM_FIELDS, HEAVY_UNITS, MODEL_FALLBACK, MODELS, SAMPLERS, api, blockButtonsState } = require('./api.js')
const { IMG_ATTR, copyTextToClipboard } = require('./dom/image-menu.js')
const { getAutoRender, rescanBlocks, setAutoRender } = require('./dom/code-blocks.js')
const { registerPanel, sendToPanel, setChatDefaults } = require('./dom/chat-model.js')
const { openWbViewer } = require('./dom/viewer.js')
const { WB_MAX_CHARACTERS, formatBytes, fmtCount, fmtDuration, readWbDraft, wbCellOf, wbCellPoint, wbLogTime, wbPromptTags, wbRowKey, writeWbDraft } = require('./utils/workbench.js')
const { adjustSelectionWeight } = require('./utils/prompt-weights.js')
const { NavIcon } = require('./components/icon.js')
const { ToastStack } = require('./components/toast.js')
const { CommandPalette } = require('./components/command-palette.js')
const { VirtualGrid } = require('./components/virtual-grid.js')
const { SourcePickerModal, GalleryPickerModal } = require('./components/picker-modals.js')
const { CompareSlider } = require('./components/compare-slider.js')
const { PromptTokenBar } = require('./components/prompt-tools.js')
const { LocalTagMarket } = require('./components/tag-market.js')
const { matchTag, toggleCaptionTag } = require('./utils/caption-tags.js')
const { ArtistExtract } = require('./components/artist-extract.js')
const { SessionTimeline } = require('./components/session-timeline.js')
const { GalleryInspector } = require('./components/gallery-inspector.js')
const { FolderBar, CollectionPickerModal } = require('./components/folder-bar.js')
const { PreciseRefCard } = require('./components/precise-ref.js')
const { AspectRatioPicker } = require('./components/aspect-picker.js')
const { QuotaGauge, QuotaList, QuotaStatus } = require('./components/quota-gauge.js')
const { ArtistGallery } = require('./components/artist-gallery.js')
const { AboutTab } = require('./tabs/about.js')

function NaiPanel(props) {
  const t = props.t ?? ((key) => key)
  const [status, setStatus] = React.useState(null)
  const [form, setForm] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [error, setError] = React.useState('')
  const [notice, setNotice] = React.useState('')
  const [prompt, setPrompt] = React.useState('1girl, solo, standing, looking at viewer')
  const [variants, setVariants] = React.useState(1)
  const [shots, setShots] = React.useState([])
  const [probed, setProbed] = React.useState(null)
  // ---- image-to-image ----
  const [sources, setSources] = React.useState([])
  const [sourceName, setSourceName] = React.useState('')
  const [pickerOpen, setPickerOpen] = React.useState(false)
  /** Hidden `<input type="file">`; clicking it opens the OS file picker. */
  const fileInput = React.useRef(null)
  const [strength, setStrength] = React.useState(0.5)
  const [noise, setNoise] = React.useState(0)
  // Empty means "use the panel default size"; the field shows the resolved
  // number, so what is sent is always visible before the click.
  const [i2iWidth, setI2iWidth] = React.useState('')
  const [i2iHeight, setI2iHeight] = React.useState('')
  // ---- inpaint (mask editor) ----
  const [brush, setBrush] = React.useState(28)
  const [eraseMode, setEraseMode] = React.useState(false)
  const [maskDirty, setMaskDirty] = React.useState(false)
  const [inpaintStrength, setInpaintStrength] = React.useState(1)
  // The inpaint source is a finished render from the output gallery, not a
  // file in the source directory: the usual case is refining what this plugin
  // just produced. Its size is derived from the image so the request stays in
  // the free band, so these two are display-only.
  const [inpaintSource, setInpaintSource] = React.useState('')
  const [inpaintPickerOpen, setInpaintPickerOpen] = React.useState(false)
  /** Full gallery listing for the inpaint picker (the wall only holds the newest 120). */
  const [inpaintShots, setInpaintShots] = React.useState([])
  // Paged listings: one page of thumbnails is loaded, the rest on request.
  const [sourceTotal, setSourceTotal] = React.useState(0)
  const [inpaintTotal, setInpaintTotal] = React.useState(0)
  const [moreLoading, setMoreLoading] = React.useState(false)
  const [inpaintWidth, setInpaintWidth] = React.useState('')
  const [inpaintHeight, setInpaintHeight] = React.useState('')
  // ---- director tools ----
  const [directorType, setDirectorType] = React.useState('lineart')
  const [directorEmotion, setDirectorEmotion] = React.useState('')
  const baseCanvas = React.useRef(null)
  const maskCanvas = React.useRef(null)
  const paintingRef = React.useRef(false)
  const maskLastRef = React.useRef(null)
  // ---- Inpaint Undo/Redo, Zoom & Live Brush Ring (Option B) ----
  const maskUndoRef = React.useRef([])
  const maskRedoRef = React.useRef([])
  const [maskHistVer, setMaskHistVer] = React.useState(0)
  const [maskZoom, setMaskZoom] = React.useState(1)
  const [brushCursor, setBrushCursor] = React.useState(null)
  // ---- Desktop Studio & About/Updater (Option B + C) ----
  const [about, setAbout] = React.useState(null)
  const [updateJob, setUpdateJob] = React.useState(null)
  const [updateChecking, setUpdateChecking] = React.useState(false)
  const [updateApplying, setUpdateApplying] = React.useState(false)
  const [toasts, setToasts] = React.useState([])
  const toastSeq = React.useRef(0)
  const [cmdOpen, setCmdOpen] = React.useState(false)
  const [timeline, setTimeline] = React.useState([])
  const [comparePair, setComparePair] = React.useState(null)
  const [galleryInspectName, setGalleryInspectName] = React.useState('')
  const basePromptRef = React.useRef(null)
  // ---- sidebar layout ----
  // 插件页位置（layout !== 'side'）也渲染同一套侧栏布局：两处再也不会出现
  // 「网页版一套、插件页另一套」的分叉。宽度在下面按 layout 加约束。
  const side = true
  /** The config as last loaded or saved; the form is diffed against it. */
  const [baseline, setBaseline] = React.useState(null)
  const [sideNav, setSideNav] = React.useState('create')
  const [editTool, setEditTool] = React.useState('i2i')
  const [libView, setLibView] = React.useState('artists')
  const [libInfo, setLibInfo] = React.useState(null)
  const [libMode, setLibMode] = React.useState('lookup')
  const [libFilter, setLibFilter] = React.useState('')
  const [libQuery, setLibQuery] = React.useState('')
  const [libResult, setLibResult] = React.useState(null)
  const [libOpen, setLibOpen] = React.useState({})
  const [doctor, setDoctor] = React.useState(null)
  // ---- artist-string picker (sidebar) ----
  const [artistGroup, setArtistGroup] = React.useState('')
  const [artistGroupsList, setArtistGroupsList] = React.useState([])
  const [artistStyleTags, setArtistStyleTags] = React.useState([])
  const [artistFavCount, setArtistFavCount] = React.useState(0)
  const [artistStyleTag, setArtistStyleTag] = React.useState('')
  const [artistFavOnly, setArtistFavOnly] = React.useState(false)
  const artistStyleTagRef = React.useRef('')
  artistStyleTagRef.current = artistStyleTag
  const artistFavOnlyRef = React.useRef(false)
  artistFavOnlyRef.current = artistFavOnly
  const [stylePulse, setStylePulse] = React.useState(false)
  const [freshShotName, setFreshShotName] = React.useState('')
  const [artistSubTab, setArtistSubTab] = React.useState('all') // 'all' | 'favorites'
  const [gallerySubTab, setGallerySubTab] = React.useState('history') // 'history' | 'favorites'
  const [galleryAllTotal, setGalleryAllTotal] = React.useState(0)
  const [galleryFavTotal, setGalleryFavTotal] = React.useState(0)
  const [collectTarget, setCollectTarget] = React.useState(null)
  const [artistFolders, setArtistFolders] = React.useState([])
  const [artistFolder, setArtistFolder] = React.useState('')
  const artistFolderRef = React.useRef('')
  artistFolderRef.current = artistFolder
  const [galleryFolders, setGalleryFolders] = React.useState([])
  const [galleryFolder, setGalleryFolder] = React.useState('')
  const galleryFolderRef = React.useRef('')
  galleryFolderRef.current = galleryFolder
  const [preciseRefs, setPreciseRefs] = React.useState([])
  const [preciseRefPresets, setPreciseRefPresets] = React.useState([])
  const [samplingOpen, setSamplingOpen] = React.useState(false)
  const [marketMode, setMarketMode] = React.useState('local') // 'local' | 'danbooru'
  const [dbQuery, setDbQuery] = React.useState('')
  const [dbCategory, setDbCategory] = React.useState('')
  const [dbTags, setDbTags] = React.useState([])
  const [dbBusy, setDbBusy] = React.useState('')
  const charEditorRef = React.useRef(null)
  const [stylePickerOpen, setStylePickerOpen] = React.useState(false)
  const [styleDetail, setStyleDetail] = React.useState(null)
  const styleSearch = React.useRef(null)
  // ---- workbench (sidebar) ----
  /** The draft as it was when the panel mounted; read once. */
  const wbDraft = React.useRef(null)
  if (wbDraft.current === null) wbDraft.current = side ? readWbDraft() : {}
  const draft0 = wbDraft.current
  const [nlText, setNlText] = React.useState(() => String(draft0.nlText ?? ''))
  // Per-write switch shown next to 「描述画面」; null means "follow the settings".
  const [writeToolCall, setWriteToolCall] = React.useState(null)
  const [refImage, setRefImage] = React.useState(null)
  /**
   * 氛围转移 references: `[{ key, dataUrl, name, uploaded }]`. The bytes stay
   * in the page until render time; the Host needs a file name inside the
   * source directory, so each one is uploaded lazily on first use.
   */
  const [vibes, setVibes] = React.useState([])
  const [vibeStrength, setVibeStrength] = React.useState(0.6)
  const [vibeInfo, setVibeInfo] = React.useState(0.6)
  /**
   * Uploaded names, mirrored out of state. `sideExtras()` runs synchronously
   * right after `uploadVibes()` resolves, and reading React state there would
   * still see the pre-upload value — the render would silently go out with
   * no reference at all.
   */
  const uploadedVibes = React.useRef([])
  const vibeFileInput = React.useRef(null)
  /** A NovelAI record read from a PNG (`/png-meta`), for 「按原图复现」. */
  const [pngMeta, setPngMeta] = React.useState(null)
  /** The record read by 「读图参数」, shown in its own block — never typed into the prompt box on its own. */
  const [pngRead, setPngRead] = React.useState(null)
  const readSeq = React.useRef(0)
  const pngFileInput = React.useRef(null)
  const [pickedRefs, setPickedRefs] = React.useState(() => (Array.isArray(draft0.pickedRefs) ? draft0.pickedRefs : []))
  const [pickedChars, setPickedChars] = React.useState(() => (Array.isArray(draft0.pickedChars) ? draft0.pickedChars : []))
  const [baseNeg, setBaseNeg] = React.useState(() => String(draft0.baseNeg ?? ''))
  const [charRows, setCharRows] = React.useState(() =>
    (Array.isArray(draft0.charRows) ? draft0.charRows : [])
      .slice(0, WB_MAX_CHARACTERS)
      .map((row) => ({
        key: wbRowKey(),
        ...(row?.charId ? { charId: String(row.charId) } : {}),
        name: String(row?.name ?? ''),
        positive: String(row?.positive ?? ''),
        negative: String(row?.negative ?? ''),
        center: row?.center ?? null,
        open: row?.open !== false
      }))
  )
  const [replaceKw, setReplaceKw] = React.useState(() => draft0.replaceKw === true)
  const [seedText, setSeedText] = React.useState(() => String(draft0.seedText ?? ''))
  const [lastSeed, setLastSeed] = React.useState(null)
  const [callSize, setCallSize] = React.useState(() => (draft0.callSize && Number(draft0.callSize.width) > 0 ? draft0.callSize : null))
  const [lastWrite, setLastWrite] = React.useState(null)
  const writeAbort = React.useRef(null)
  const refFileInput = React.useRef(null)
  const [writeDrop, setWriteDrop] = React.useState(false)
  /** Highlight state for the vibe strip only; the write box has its own. */
  const [vibeDrop, setVibeDrop] = React.useState(false)
  const [llmInfo, setLlmInfo] = React.useState(null)
  const [llmModelList, setLlmModelList] = React.useState(null)
  const [agLlm, setAgLlm] = React.useState(null)
  const [agLlmForm, setAgLlmForm] = React.useState({
    enabled: true,
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    defaultModel: '',
    vision: true
  })
  const [agLlmBusy, setAgLlmBusy] = React.useState('')
  const [agLlmMsg, setAgLlmMsg] = React.useState(null)
  const [presetData, setPresetData] = React.useState(null)
  const [presetTab, setPresetTab] = React.useState('write')
  /** The preset being edited: id + editable copy of its text. */
  const [presetEdit, setPresetEdit] = React.useState({ id: '', name: '', segments: [], builtin: false })
  /** The rendered preview of the active preset (system + messages). */
  const [presetPreview, setPresetPreview] = React.useState(null)
  const presetFileInput = React.useRef(null)
  const [charDoc, setCharDoc] = React.useState(null)
  const [charQuery, setCharQuery] = React.useState('')
  const [charEdit, setCharEdit] = React.useState(null)
  const [dnaOpen, setDnaOpen] = React.useState(false)
  const [dnaImage, setDnaImage] = React.useState(null)
  const [dnaHint, setDnaHint] = React.useState('')
  const [dnaDrop, setDnaDrop] = React.useState(false)
  const [aiEditText, setAiEditText] = React.useState('')
  const [aiEditNote, setAiEditNote] = React.useState('')
  const dnaFileInput = React.useRef(null)
  const charImportInput = React.useRef(null)
  const artistImportInput = React.useRef(null)
  const smartImportInput = React.useRef(null)
  const [groupEdit, setGroupEdit] = React.useState(null)
  const [market, setMarket] = React.useState(null)
  const [marketLib, setMarketLib] = React.useState('')
  const [marketPath, setMarketPath] = React.useState(() => (Array.isArray(draft0.marketPath) ? draft0.marketPath : []))
  const [marketQuery, setMarketQuery] = React.useState('')
  const marketImportInput = React.useRef(null)
  const capFocus = React.useRef({ field: 'base', start: null, end: null })
  const [capTarget, setCapTarget] = React.useState('base')
  const selectCaption = (field) => {
    capFocus.current = { field, start: null, end: null }
    setCapTarget(field)
  }
  const [artistText, setArtistText] = React.useState(() =>
    draft0.artistText && typeof draft0.artistText === 'object' ? draft0.artistText : null
  )
  const [artEditOpen, setArtEditOpen] = React.useState(false)
  // 新建画师串：一条空白草稿，不依赖「先选一条再另存」，直接在任何时候填。
  const [newArtistDraft, setNewArtistDraft] = React.useState(null)
  const [confirmKey, setConfirmKey] = React.useState('')
  // ---- batch 3 ----
  const renderAbort = React.useRef(null)
  const [renderProgress, setRenderProgress] = React.useState(null)
  const [busySince, setBusySince] = React.useState(0)
  const [, setTick] = React.useState(0)
  const [modelCustom, setModelCustom] = React.useState(false)
  const [balance, setBalance] = React.useState(null)
  const [balanceBusy, setBalanceBusy] = React.useState(false)
  const nlRef = React.useRef(null)
  const [galleryList, setGalleryList] = React.useState(null)
  const [galleryTotal, setGalleryTotal] = React.useState(0)
  const [galleryStats, setGalleryStats] = React.useState(null)
  const [gallerySel, setGallerySel] = React.useState([])
  const [gallerySelecting, setGallerySelecting] = React.useState(false)
  const [trimKeep, setTrimKeep] = React.useState('')
  const [charRefVariant, setCharRefVariant] = React.useState('')
  const [charRefArtist, setCharRefArtist] = React.useState(true)
  // ---- debug log ----
  const [logData, setLogData] = React.useState(null)
  const [logFilter, setLogFilter] = React.useState('all')
  const [logOpenId, setLogOpenId] = React.useState('')
  const [logBusy, setLogBusy] = React.useState(false)
  const [errorLog, setErrorLog] = React.useState(null)
  const [writeFail, setWriteFail] = React.useState(null)
  const logCardRef = React.useRef(null)

  const refresh = React.useCallback(async () => {
    try {
      const next = await api('/status')
      setStatus(next)
      setShots(next.newest ?? [])
    } catch (err) {
      setError(err.message)
    }
  }, [])

  /**
   * Re-read the source directory.
   *
   * The list is a snapshot of a folder the user edits outside the panel, so
   * the current pick is kept only while it still exists — a deleted base
   * image must not stay selected and fail at render time.
   */
  const loadSources = React.useCallback(async () => {
    setBusy('sources')
    try {
      const body = await api('/sources?limit=120&offset=0')
      const files = body.files ?? []
      setSources(files)
      setSourceTotal(body.total ?? files.length)
      setSourceName((prev) => (prev !== '' && files.some((file) => file.name === prev) ? prev : (files[0]?.name ?? '')))
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }, [])

  /** Append the next source page; already-known names are skipped. */
  const loadMoreSources = async () => {
    if (moreLoading) return
    setMoreLoading(true)
    try {
      const body = await api(`/sources?limit=120&offset=${sources.length}`)
      const files = body.files ?? []
      setSources((prev) => [...prev, ...files.filter((file) => !prev.some((row) => row.name === file.name))])
      setSourceTotal(body.total ?? sources.length + files.length)
    } catch (err) {
      setError(err.message)
    } finally {
      setMoreLoading(false)
    }
  }

  React.useEffect(() => {
    let live = true
    ;(async () => {
      try {
        const [statusBody, configBody, sourcesBody] = await Promise.all([
          api('/status'),
          api('/config'),
          api('/sources?limit=120&offset=0')
        ])
        if (!live) return
        setStatus(statusBody)
        setShots(statusBody.newest ?? [])
        setForm({ ...configBody, token: '' })
        setBaseline({ ...configBody, token: '' })
        const files = sourcesBody.files ?? []
        setSources(files)
        setSourceTotal(sourcesBody.total ?? files.length)
        setSourceName(files[0]?.name ?? '')
      } catch (err) {
        if (live) setError(err.message)
      }
    })()
    return () => {
      live = false
    }
  }, [])

  const set = (key) => (event) => setForm((prev) => ({ ...prev, [key]: event.target.value }))

  /**
   * Form fields that differ from what was last loaded or saved.
   *
   * Saving only these matters: the instant switches (auto-render, code-block
   * buttons, quality tags) and the per-mode studio write the config on their
   * own, and posting the whole form would put back the values it was loaded
   * with, silently undoing those switches.
   */
  const changedFields = () => {
    if (form === null) return []
    if (baseline === null) return Object.keys(form).filter((key) => key !== 'token')
    return FORM_FIELDS.filter((key) => String(form[key] ?? '') !== String(baseline[key] ?? ''))
  }

  const onSave = async () => {
    setBusy('save')
    setError('')
    setNotice('')
    try {
      const patch = {}
      for (const key of changedFields()) patch[key] = form[key]
      if (form.token) patch.token = form.token
      if (Object.keys(patch).length === 0) {
        setNotice(t('saved'))
        return
      }
      // ucPreset 也在列：面板用 <select> 渲染它，取到的是字符串 "2"。
      // 后端 normalize 会强转，但其余数字字段都在这里转了，漏掉它会让
      // 「数字字段」的协议前后不一致，日后排查时容易误判。
      for (const numeric of ['width', 'height', 'steps', 'scale', 'ucPreset', 'maxImagesPerCall', 'keepImages', 'inlinePreviewQuality', 'inlinePreviewMaxEdge', 'cfgRescale', 'llmMaxTokens', 'writerRetries', 'requestTimeoutMs']) {
        if (patch[numeric] !== undefined && patch[numeric] !== '') patch[numeric] = Number(patch[numeric])
      }
      if (!patch.token) delete patch.token
      const body = await api('/config', { method: 'POST', body: JSON.stringify(patch) })
      setStatus(body.status)
      setShots(body.status.newest ?? [])
      setBaseline({ ...form, token: '' })
      setForm((prev) => ({ ...prev, token: '' }))
      setNotice(t('saved'))
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  const onRender = async () => {
    setBusy('render')
    const controller = new AbortController()
    renderAbort.current = controller
    setError('')
    setNotice('')
    const requestId = `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
    const stopProgress = watchRenderProgress(requestId)
    try {
      // 氛围转移: the Host needs a file name in the source directory, so any
      // reference not yet uploaded goes out first. One short upload, and the
      // encode itself happens on the Host and is free.
      if (vibes.length > 0) await uploadVibes()
      else uploadedVibes.current = []
      const body = await api('/generate', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          prompt,
          nSamples: Number(variants) || 1,
          requestId,
          ...sideExtras(),
          ...(side && callSize ? { width: callSize.width, height: callSize.height } : {})
        })
      })
      noteSeed(body)
      if (side) loadBalance()
      recordTimeline(body, prompt)
      if (body.files?.[0]?.name) {
        const newestName = body.files[0].name
        setFreshShotName(newestName)
        setTimeout(() => setFreshShotName((cur) => (cur === newestName ? '' : cur)), 2000)
      }
      setNotice(`${t('renderDoneToast')} · ${body.files.length} 张${Number(body.weight) > 0 ? ` · 相对消耗 ${body.weight}` : ''}`)
      await refresh()
    } catch (err) {
      if (err?.name === 'AbortError') setNotice(t('sideRenderCancelled'))
      else failWith(err)
    } finally {
      stopProgress()
      renderAbort.current = null
      setBusy('')
    }
  }

  /**
   * Render one image-to-image.
   *
   * The panel never holds the base image bytes: it sends the file name and
   * the Host reads the file under the source directory (`readBaseImage`),
   * which is also what enforces the size/format limits.
   */
  const onImg2Img = async () => {
    if (sourceName === '') {
      setError(t('i2iNoSources'))
      return
    }
    setBusy('i2i')
    const controller = new AbortController()
    renderAbort.current = controller
    setError('')
    setNotice('')
    const requestId = `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
    const stopProgress = watchRenderProgress(requestId)
    try {
      if (vibes.length > 0) await uploadVibes()
      else uploadedVibes.current = []
      // Clamped here as well as on the Host: the notice reports the value
      // that was actually sent, so 1.2 typed into the field must not be
      // echoed as 1.2 when the request carried 0.99.
      const nextStrength = Math.min(0.99, Math.max(0.01, Number(strength) || 0.5))
      const nextNoise = Math.min(0.99, Math.max(0, Number(noise) || 0))
      const body = await api('/generate', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          prompt,
          sourceImage: sourceName,
          strength: nextStrength,
          noise: nextNoise,
          requestId,
          width: Number(i2iWidth) || status?.width,
          height: Number(i2iHeight) || status?.height,
          ...sideExtras()
        })
      })
      noteSeed(body)
      if (side) loadBalance()
      setStrength(nextStrength)
      setNoise(nextNoise)
      if (body.files?.[0]?.name) {
        setComparePair({
          beforeSrc: `${API}/source-file?name=${encodeURIComponent(sourceName)}`,
          afterSrc: `${API}/file?name=${encodeURIComponent(body.files[0].name)}`,
          beforeLabel: sourceName,
          afterLabel: body.files[0].name,
          afterName: body.files[0].name
        })
      }
      setNotice(`${body.files.length} · strength ${nextStrength} · ${body.weight}`)
      await refresh()
    } catch (err) {
      if (err?.name === 'AbortError') setNotice(t('sideRenderCancelled'))
      else failWith(err)
    } finally {
      stopProgress()
      renderAbort.current = null
      setBusy('')
    }
  }

  /**
   * Open the OS file picker.
   *
   * DSH's client services expose a directory picker but no file picker, so
   * this is the browser's own `<input type="file">` — the same dialog, no
   * native bridge needed. The picked bytes then travel to the Host, which
   * sniffs and stores them in the source directory; the renderer never
   * hands a path over.
   */
  const onPickFile = () => fileInput.current?.click()

  const onFileChosen = (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) return uploadSourceFile(file)
  }
  const uploadSourceFile = async (file) => {
    setBusy('upload')
    setError('')
    setNotice('')
    try {
      const response = await fetch(`${API}/source-upload?name=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: await file.arrayBuffer()
      })
      const text = await response.text()
      let body = {}
      try {
        body = text === '' ? {} : JSON.parse(text)
      } catch {
        body = { error: text.slice(0, 200) }
      }
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`)
      const latest = await api('/sources?limit=600')
      const files = latest.files ?? []
      setSources(files)
      setSourceTotal(latest.total ?? files.length)
      // The upload becomes the single selection; nothing else is retained.
      setSourceName(body.name ?? files[0]?.name ?? '')
      setPickerOpen(false)
      setNotice(t('i2iUploaded'))
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  // ---- inpaint: canvas mask editor -----------------------------------
  /** Snap to the same grid the Host uses, so the exported mask matches. */
  const snapAxis = (value, fallback) => {
    const n = Number(value)
    const base = Number.isFinite(n) && n > 0 ? n : Number(fallback) || 832
    return Math.min(2048, Math.max(64, Math.round(base / 64) * 64))
  }

  /** Largest snapped size with the image's ratio that stays inside the free band. */
  const freeBandSize = (width, height) => {
    const limit = 1024 * 1024
    const ratio = width > 0 && height > 0 ? width / height : 0.684
    let outWidth = Math.floor(Math.sqrt(limit * ratio) / 64) * 64
    let outHeight = Math.floor(outWidth / ratio / 64) * 64
    while (outWidth > 64 && outHeight > 64 && outWidth * outHeight > limit) {
      outWidth -= 64
      outHeight = Math.floor(outWidth / ratio / 64) * 64
    }
    return { width: Math.max(64, outWidth), height: Math.max(64, outHeight) }
  }

  /**
   * Pick a gallery render as the inpaint base.
   *
   * The canvas size comes from the image's own aspect ratio and the free-band
   * limit, so a portrait render redraws at ~832x1216, a landscape one at
   * ~1216x832 and a square one at 1024x1024 — all billed at 0 Anlas on Opus.
   */
  const chooseInpaintImage = (name) => {
    setInpaintSource(name)
    setInpaintPickerOpen(false)
    const image = new Image()
    image.onload = () => {
      const size = freeBandSize(image.naturalWidth, image.naturalHeight)
      setInpaintWidth(String(size.width))
      setInpaintHeight(String(size.height))
    }
    image.src = `${API}/file?name=${encodeURIComponent(name)}`
  }

  /** Open the inpaint picker with the gallery's first page. */
  const openInpaintPicker = async () => {
    setInpaintPickerOpen(true)
    try {
      const body = await api('/gallery?limit=120&offset=0')
      const files = body.files ?? []
      setInpaintShots(files)
      setInpaintTotal(body.total ?? files.length)
    } catch (err) {
      setError(err.message)
    }
  }

  /** Append the next gallery page for the inpaint picker. */
  const loadMoreInpaint = async () => {
    if (moreLoading) return
    setMoreLoading(true)
    try {
      const body = await api(`/gallery?limit=120&offset=${inpaintShots.length}`)
      const files = body.files ?? []
      setInpaintShots((prev) => [...prev, ...files.filter((file) => !prev.some((row) => row.name === file.name))])
      setInpaintTotal(body.total ?? inpaintShots.length + files.length)
    } catch (err) {
      setError(err.message)
    } finally {
      setMoreLoading(false)
    }
  }

  React.useEffect(() => {
    const bottom = baseCanvas.current
    const top = maskCanvas.current
    if (bottom === null || top === null) return undefined
    const width = snapAxis(inpaintWidth, status?.width)
    const height = snapAxis(inpaintHeight, status?.height)
    for (const canvas of [bottom, top]) {
      canvas.width = width
      canvas.height = height
    }
    const context = bottom.getContext('2d')
    context.clearRect(0, 0, width, height)
    top.getContext('2d').clearRect(0, 0, width, height)
    maskUndoRef.current = []
    maskRedoRef.current = []
    setMaskHistVer((v) => v + 1)
    setMaskDirty(false)
    if (inpaintSource === '') return undefined
    // A load that finishes after another selection must not paint over it.
    let live = true
    const image = new Image()
    image.onload = () => {
      if (live) context.drawImage(image, 0, 0, width, height)
    }
    image.src = `${API}/file?name=${encodeURIComponent(inpaintSource)}`
    return () => {
      live = false
    }
  }, [inpaintSource, inpaintWidth, inpaintHeight, status?.width, status?.height])

  const maskPoint = (event) => {
    const canvas = maskCanvas.current
    if (canvas === null) return null
    const rect = canvas.getBoundingClientRect()
    if (!(rect.width > 0 && rect.height > 0)) return null
    return {
      x: (event.clientX - rect.left) * (canvas.width / rect.width),
      y: (event.clientY - rect.top) * (canvas.height / rect.height)
    }
  }

  const paintAt = (event) => {
    const canvas = maskCanvas.current
    if (canvas === null) return
    const point = maskPoint(event)
    if (point === null) return
    const context = canvas.getContext('2d')
    const size = Number(brush) || 28
    context.globalCompositeOperation = eraseMode ? 'destination-out' : 'source-over'
    context.fillStyle = '#ff3b30'
    context.beginPath()
    context.arc(point.x, point.y, size / 2, 0, Math.PI * 2)
    context.fill()
    maskLastRef.current = point
    setMaskDirty(true)
  }

  const pushMaskSnapshot = () => {
    const canvas = maskCanvas.current
    if (!canvas || !(canvas.width > 0 && canvas.height > 0)) return
    const ctx2d = canvas.getContext('2d')
    if (!ctx2d || typeof ctx2d.getImageData !== 'function') return
    try {
      const snap = ctx2d.getImageData(0, 0, canvas.width, canvas.height)
      maskUndoRef.current = [...maskUndoRef.current.slice(-24), snap]
      maskRedoRef.current = []
      setMaskHistVer((v) => v + 1)
    } catch {
      /* ignore canvas read failure */
    }
  }

  const undoMask = () => {
    const canvas = maskCanvas.current
    if (!canvas || maskUndoRef.current.length === 0) return
    const ctx2d = canvas.getContext('2d')
    if (!ctx2d) return
    try {
      const current = ctx2d.getImageData(0, 0, canvas.width, canvas.height)
      const prev = maskUndoRef.current.pop()
      maskRedoRef.current = [...maskRedoRef.current.slice(-24), current]
      ctx2d.putImageData(prev, 0, 0)
      setMaskHistVer((v) => v + 1)
      setMaskDirty(maskUndoRef.current.length > 0)
    } catch {
      /* ignore */
    }
  }

  const redoMask = () => {
    const canvas = maskCanvas.current
    if (!canvas || maskRedoRef.current.length === 0) return
    const ctx2d = canvas.getContext('2d')
    if (!ctx2d) return
    try {
      const current = ctx2d.getImageData(0, 0, canvas.width, canvas.height)
      const next = maskRedoRef.current.pop()
      maskUndoRef.current = [...maskUndoRef.current.slice(-24), current]
      ctx2d.putImageData(next, 0, 0)
      setMaskHistVer((v) => v + 1)
      setMaskDirty(true)
    } catch {
      /* ignore */
    }
  }

  const updateBrushRing = (event) => {
    const canvas = maskCanvas.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    if (!(rect.width > 0 && rect.height > 0)) return
    const scale = rect.width / Math.max(1, canvas.width)
    setBrushCursor({
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      size: Math.max(6, (Number(brush) || 28) * scale)
    })
  }

  const onMaskDown = (event) => {
    pushMaskSnapshot()
    paintingRef.current = true
    event.currentTarget.setPointerCapture?.(event.pointerId)
    updateBrushRing(event)
    paintAt(event)
  }

  const onMaskMove = (event) => {
    updateBrushRing(event)
    if (!paintingRef.current) return
    const canvas = maskCanvas.current
    if (canvas === null) return
    const point = maskPoint(event)
    if (point === null) return
    const prev = maskLastRef.current ?? point
    const context = canvas.getContext('2d')
    context.globalCompositeOperation = eraseMode ? 'destination-out' : 'source-over'
    context.strokeStyle = '#ff3b30'
    context.lineWidth = Number(brush) || 28
    context.lineCap = 'round'
    context.lineJoin = 'round'
    context.beginPath()
    context.moveTo(prev.x, prev.y)
    context.lineTo(point.x, point.y)
    context.stroke()
    maskLastRef.current = point
    setMaskDirty(true)
  }

  const onMaskUp = () => {
    paintingRef.current = false
    maskLastRef.current = null
  }

  const clearMask = () => {
    const canvas = maskCanvas.current
    if (canvas === null) return
    if (maskDirty) pushMaskSnapshot()
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height)
    setMaskDirty(false)
  }

  /**
   * Repaint only the painted region.
   *
   * Both images are exported from the canvases at the snapped canvas size,
   * so base dims == mask dims == request dims by construction — the Host
   * checks that and the upstream API requires it.
   */
  const onInpaint = async () => {
    if (inpaintSource === '') {
      setError(t('i2iNoPick'))
      return
    }
    if (!maskDirty) {
      setError(t('inpaintNoMask'))
      return
    }
    setBusy('inpaint')
    const controller = new AbortController()
    renderAbort.current = controller
    setError('')
    setNotice('')
    try {
      const width = snapAxis(inpaintWidth, status?.width)
      const height = snapAxis(inpaintHeight, status?.height)
      const body = await api('/inpaint', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          prompt,
          width,
          height,
          inpaintStrength: Number.isFinite(Number(inpaintStrength)) ? Math.min(1, Math.max(0, Number(inpaintStrength))) : 1,
          base: baseCanvas.current.toDataURL('image/png'),
          mask: maskCanvas.current.toDataURL('image/png'),
          ...sideExtras()
        })
      })
      noteSeed(body)
      if (side) loadBalance()
      if (body.files?.[0]?.name) {
        setComparePair({
          beforeSrc: `${API}/file?name=${encodeURIComponent(inpaintSource)}`,
          afterSrc: `${API}/file?name=${encodeURIComponent(body.files[0].name)}`,
          beforeLabel: inpaintSource,
          afterLabel: body.files[0].name,
          afterName: body.files[0].name
        })
      }
      setNotice(`${body.files.length} · ${body.request.width}×${body.request.height} · ${body.request.model}`)
      await refresh()
    } catch (err) {
      if (err?.name === 'AbortError') setNotice(t('sideRenderCancelled'))
      else failWith(err)
    } finally {
      renderAbort.current = null
      setBusy('')
    }
  }

  /** Run the selected Director Tool on the gallery image picked above. */
  const onDirector = async () => {
    if (inpaintSource === '') {
      setError(t('i2iNoPick'))
      return
    }
    setBusy('director')
    setError('')
    setNotice('')
    try {
      const body = await api('/director', {
        method: 'POST',
        body: JSON.stringify({
          name: inpaintSource,
          type: directorType,
          ...(directorType === 'emotion' && directorEmotion.trim() !== '' ? { emotion: directorEmotion.trim() } : {})
        })
      })
      if (body.files?.[0]?.name) {
        setComparePair({
          beforeSrc: `${API}/file?name=${encodeURIComponent(inpaintSource)}`,
          afterSrc: `${API}/file?name=${encodeURIComponent(body.files[0].name)}`,
          beforeLabel: inpaintSource,
          afterLabel: `${directorType} · ${body.files[0].name}`,
          afterName: body.files[0].name
        })
      }
      setNotice(`${body.files.length} · ${directorType}`)
      await refresh()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  const onProbe = async () => {
    setBusy('probe')
    setError('')
    setNotice('')
    try {
      setProbed(await api('/probe', { method: 'POST', body: '{}' }))
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  // ------------------------------------------------------- artist archive --
  const [artists, setArtists] = React.useState([])
  const [artistQuery, setArtistQuery] = React.useState('')
  const [artistCount, setArtistCount] = React.useState(0)
  const [newToken, setNewToken] = React.useState('')
  const [newLabel, setNewLabel] = React.useState('')

  const artistReqSeq = React.useRef(0)
  const loadArtists = React.useCallback(async (query, group, folder, opts = {}) => {
    const seq = (artistReqSeq.current += 1)
    const activeFolder = folder !== undefined ? folder : artistFolderRef.current
    const activeStyleTagVal = opts.styleTag !== undefined ? opts.styleTag : artistStyleTagRef.current
    const activeFavVal = opts.favoriteOnly !== undefined ? opts.favoriteOnly : artistFavOnlyRef.current
    try {
      const body = await api(
        `/artists?limit=1000&q=${encodeURIComponent(query ?? '')}${group ? `&group=${encodeURIComponent(group)}` : ''}${activeFolder ? `&folder=${encodeURIComponent(activeFolder)}` : ''}${activeStyleTagVal ? `&styleTag=${encodeURIComponent(activeStyleTagVal)}` : ''}${activeFavVal ? '&favorite=1' : ''}`
      )
      if (seq !== artistReqSeq.current) return
      setArtists(body.artists ?? [])
      setArtistCount(body.count ?? 0)
      if (Array.isArray(body.folders)) setArtistFolders(body.folders)
      if (Array.isArray(body.groups)) setArtistGroupsList(body.groups)
      if (Array.isArray(body.styleTags)) setArtistStyleTags(body.styleTags)
      if (Number.isFinite(Number(body.favoriteCount))) setArtistFavCount(Number(body.favoriteCount))
    } catch (err) {
      if (seq === artistReqSeq.current) setError(err.message)
    }
  }, [])

  const onArtistFilterChange = (next) => {
    const nextGroup = next.group !== undefined ? next.group : artistGroup
    const nextStyleTag = next.styleTag !== undefined ? next.styleTag : artistStyleTag
    const nextFav = next.favoriteOnly !== undefined ? Boolean(next.favoriteOnly) : artistFavOnly
    setArtistGroup(nextGroup)
    setArtistStyleTag(nextStyleTag)
    setArtistFavOnly(nextFav)
    artistStyleTagRef.current = nextStyleTag
    artistFavOnlyRef.current = nextFav
    loadArtists(artistQuery, nextGroup, artistFolderRef.current, { styleTag: nextStyleTag, favoriteOnly: nextFav })
  }

  const onToggleArtistFavorite = async (id, nextFav) => {
    setError('')
    setArtists((list) => list.map((row) => (row.id === id ? { ...row, favorite: nextFav } : row)))
    setArtistFavCount((c) => Math.max(0, c + (nextFav ? 1 : -1)))
    try {
      await api('/artists/favorite', { method: 'POST', body: JSON.stringify({ id, favorite: nextFav }) })
      await loadArtists(artistQuery, artistGroup, artistFolderRef.current)
    } catch (err) {
      setError(routeError(err))
      await loadArtists(artistQuery, artistGroup, artistFolderRef.current)
    }
  }

  const onDedupeArtists = async () => {
    setBusy('artist-dedupe')
    setError('')
    try {
      const body = await api('/artists/dedupe', { method: 'POST', body: '{}' })
      const mergedTotal = Number(body?.removed ?? body?.mergedUser) || 0
      await loadArtists(artistQuery, artistGroup, artistFolderRef.current)
      await refreshStatus()
      const msg = mergedTotal > 0 ? `${t('artistDedupeDone')} ${mergedTotal}` : t('artistDedupeClean')
      setNotice(msg)
    } catch (err) {
      setError(routeError(err))
    } finally {
      setBusy('')
    }
  }

  const onGenerateArtistSampleCover = async (row) => {
    if (!row || !Number.isInteger(row.id) || row.id < 0) return
    const controller = new AbortController()
    renderAbort.current = controller
    setBusy(`artcover:${row.id}`)
    setError('')
    setNotice('')
    const requestId = `ac${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    const stopProgress = watchRenderProgress(requestId)
    try {
      const body = await api('/generate', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          prompt: '1girl, solo, upper body, looking at viewer, gentle smile, simple background, soft lighting',
          artistId: row.id,
          width: 832,
          height: 1216,
          steps: Math.min(28, Number(status?.steps) || 28),
          nSamples: 1,
          requestId
        })
      })
      const fileName = body?.files?.[0]?.name
      if (fileName) {
        await api('/artists/user/cover', { method: 'POST', body: JSON.stringify({ id: row.id, from: fileName }) })
        setFreshShotName(fileName)
        setTimeout(() => setFreshShotName((cur) => (cur === fileName ? '' : cur)), 2000)
      }
      await loadArtists(artistQuery, artistGroup, artistFolderRef.current)
      if (activeStyleId === row.id) {
        api(`/artist?id=${row.id}`).then((entry) => setStyleDetail(entry)).catch(() => {})
      }
      await refresh()
      loadBalance()
      setNotice(`${t('artistGenCoverDone')}：${row.name}`)
    } catch (err) {
      if (err?.name === 'AbortError') setNotice(t('sideRenderCancelled'))
      else failWith(err)
    } finally {
      stopProgress()
      renderAbort.current = null
      setBusy('')
    }
  }

  const onSaveArtistFolder = async (input) => {
    setBusy('artist-folder')
    setError('')
    try {
      const body = await api('/artists/folders/save', { method: 'POST', body: JSON.stringify(input) })
      setArtistFolders(body.folders ?? [])
      await loadArtists(artistQuery, artistGroup, artistFolderRef.current)
    } catch (err) {
      setError(routeError(err))
    } finally {
      setBusy('')
    }
  }
  const onDeleteArtistFolder = async (id) => {
    setBusy('artist-folder')
    setError('')
    try {
      const body = await api('/artists/folders/delete', { method: 'POST', body: JSON.stringify({ id }) })
      setArtistFolders(body.folders ?? [])
      const fallback = artistSubTab === 'favorites' ? '__favorites__' : ''
      const nextFolder = artistFolderRef.current === id ? fallback : artistFolderRef.current
      setArtistFolder(nextFolder)
      await loadArtists(artistQuery, artistGroup, nextFolder)
    } catch (err) {
      setError(routeError(err))
    } finally {
      setBusy('')
    }
  }
  const onAssignArtistFolder = async (ids, folderId) => {
    setBusy('artist-folder')
    setError('')
    try {
      const body = await api('/artists/folders/assign', { method: 'POST', body: JSON.stringify({ ids, folderId }) })
      setArtistFolders(body.folders ?? [])
      if (Number.isFinite(Number(body.favoriteCount))) setArtistFavCount(Number(body.favoriteCount))
      await loadArtists(artistQuery, artistGroup, artistFolderRef.current)
      pushToast(folderId === '' ? t('favRemovedToast') : t('folderMoved'), 'ok')
    } catch (err) {
      setError(routeError(err))
    } finally {
      setBusy('')
    }
  }
  const onBatchDeleteArtists = async (ids) => {
    if (!Array.isArray(ids) || ids.length === 0) return
    setBusy('artist-batch-del')
    setError('')
    try {
      const body = await api('/artists/batch-delete', { method: 'POST', body: JSON.stringify({ ids }) })
      if (body.status) setStatus(body.status)
      else await refreshStatus()
      if (Array.isArray(body.folders)) setArtistFolders(body.folders)
      if (Number.isFinite(Number(body.favoriteCount))) setArtistFavCount(Number(body.favoriteCount))
      await loadArtists(artistQuery, artistGroup, artistFolderRef.current)
      setNotice(`${t('artistBatchDeleted')} ${body.deletedCount ?? ids.length}`)
    } catch (err) {
      setError(routeError(err))
    } finally {
      setBusy('')
    }
  }

  const openArtistCollect = (ids, title, currentFolderId = '') => {
    const cleanIds = (Array.isArray(ids) ? ids : [ids]).filter((x) => Number.isInteger(Number(x)))
    if (cleanIds.length === 0) return
    setCollectTarget({ kind: 'artist', ids: cleanIds, title, currentFolderId })
  }
  const openGalleryCollect = (names, title, currentFolderId = '') => {
    const cleanNames = (Array.isArray(names) ? names : [names]).filter(Boolean)
    if (cleanNames.length === 0) return
    setCollectTarget({ kind: 'gallery', names: cleanNames, title, currentFolderId })
  }
  const onConfirmCollectFolder = async (folderId) => {
    if (!collectTarget) return
    const cur = collectTarget
    setBusy('collect')
    setError('')
    try {
      if (cur.kind === 'artist') {
        const body = await api('/artists/folders/assign', { method: 'POST', body: JSON.stringify({ ids: cur.ids, folderId }) })
        const list = body.folders ?? artistFolders
        setArtistFolders(list)
        if (Number.isFinite(Number(body.favoriteCount))) setArtistFavCount(Number(body.favoriteCount))
        await loadArtists(artistQuery, artistGroup, artistFolderRef.current)
        const folderName = list.find((f) => f.id === folderId)?.name ?? ''
        pushToast(folderId === '' ? t('favRemovedToast') : `${t('favSavedToast')}「${folderName}」`, 'ok')
      } else {
        const body = await api('/gallery/folders/assign', { method: 'POST', body: JSON.stringify({ names: cur.names, folderId }) })
        const list = body.folders ?? galleryFolders
        setGalleryFolders(list)
        setGallerySel([])
        await loadGallery(0, false, galleryFolderRef.current)
        const folderName = list.find((f) => f.id === folderId)?.name ?? ''
        pushToast(folderId === '' ? t('favRemovedToast') : `${t('favSavedToast')}「${folderName}」`, 'ok')
      }
      setCollectTarget(null)
    } catch (err) {
      setError(routeError(err))
    } finally {
      setBusy('')
    }
  }
  const onCreateAndCollectFolder = async (folderName) => {
    if (!collectTarget) return
    const cur = collectTarget
    setBusy('collect')
    setError('')
    try {
      if (cur.kind === 'artist') {
        const saved = await api('/artists/folders/save', { method: 'POST', body: JSON.stringify({ name: folderName }) })
        const fid = saved.folder?.id
        if (fid) {
          const body = await api('/artists/folders/assign', { method: 'POST', body: JSON.stringify({ ids: cur.ids, folderId: fid }) })
          setArtistFolders(body.folders ?? saved.folders ?? [])
          if (Number.isFinite(Number(body.favoriteCount))) setArtistFavCount(Number(body.favoriteCount))
          await loadArtists(artistQuery, artistGroup, artistFolderRef.current)
          pushToast(`${t('favSavedToast')}「${saved.folder.name}」`, 'ok')
        }
      } else {
        const saved = await api('/gallery/folders/save', { method: 'POST', body: JSON.stringify({ name: folderName }) })
        const fid = saved.folder?.id
        if (fid) {
          const body = await api('/gallery/folders/assign', { method: 'POST', body: JSON.stringify({ names: cur.names, folderId: fid }) })
          setGalleryFolders(body.folders ?? saved.folders ?? [])
          setGallerySel([])
          await loadGallery(0, false, galleryFolderRef.current)
          pushToast(`${t('favSavedToast')}「${saved.folder.name}」`, 'ok')
        }
      }
      setCollectTarget(null)
    } catch (err) {
      setError(routeError(err))
    } finally {
      setBusy('')
    }
  }

  React.useEffect(() => {
    loadArtists('')
  }, [loadArtists])

  // Searching the archive is a request that re-reads a 151 KB index on the
  // host, so it is debounced rather than fired once per keystroke.
  const artistTimer = React.useRef(null)
  const onArtistQuery = (value) => {
    setArtistQuery(value)
    if (artistTimer.current !== null) clearTimeout(artistTimer.current)
    artistTimer.current = setTimeout(() => {
      artistTimer.current = null
      loadArtists(value, artistGroupRef.current)
    }, 200)
  }
  React.useEffect(
    () => () => {
      if (artistTimer.current !== null) clearTimeout(artistTimer.current)
    },
    []
  )

  // Bring the remembered selection into view. The grid is 96 tiles tall and the
  // pick is usually well past the fold, so without this the panel looks like it
  // forgot — which is exactly how a working setting gets reported as broken.
  const selectedArtistRow = React.useRef(null)
  React.useEffect(() => {
    const node = selectedArtistRow.current
    if (node !== null && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest' })
    }
  }, [status?.artistId, artists])

  // The code-block watcher lives outside the component tree, so the toggle
  // writes through to its flag instead of recreating it. Turning it on also
  // forces a pass, so prompts already on screen render rather than waiting
  // for the transcript to change.
  React.useEffect(() => {
    if (!status) return
    setChatDefaults(status)
    if (props.studio) return
    const wanted = status.autoGenerate === true
    const turningOn = wanted && !getAutoRender()
    setAutoRender(wanted)
    if (turningOn) rescanBlocks({ autoLastOnly: true })
  }, [status])

  /** Re-read status after any mutation, so the panel never shows stale state. */
  const refreshStatus = React.useCallback(async (body) => {
    setStatus(body?.status ?? (await api('/status')))
  }, [])

  const onPickArtist = async (id) => {
    setBusy(`artist:${id}`)
    setError('')
    setNotice('')
    try {
      const patch = { artistId: id }
      await refreshStatus(await api('/config', { method: 'POST', body: JSON.stringify(patch) }))
      const picked = artists.find((row) => row.id === id) ?? (styleDetail?.id === id ? styleDetail : null)
      setStylePulse(true)
      setTimeout(() => setStylePulse(false), 500)
      if (id < 0) {
        setNotice(t('artistSwitchedOffToast'))
      } else {
        const favSuffix = picked?.folderName ? ` · ★ ${picked.folderName}` : ''
        setNotice(`${t('artistPicked')}${picked ? `「${picked.name}」${favSuffix}` : ''}`)
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  const onKeyAction = async (route, body) => {
    setBusy(`key:${route}`)
    setError('')
    setNotice('')
    try {
      await refreshStatus(await api(route, { method: 'POST', body: JSON.stringify(body ?? {}) }))
      if (route === '/keys/add') {
        setNewToken('')
        setNewLabel('')
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  const onToggleAuto = async () => {
    setBusy('auto')
    setError('')
    try {
      await refreshStatus(
        await api('/config', { method: 'POST', body: JSON.stringify({ autoGenerate: status?.autoGenerate !== true }) })
      )
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  /**
   * Toggle the transcript scanner itself.
   *
   * The setting is persisted, and the live controller is switched in the same
   * click so the buttons appear/disappear without a reload.
   */
  /** 写词的输出通道开关。 */
  const onToggleWriterOption = async (field) => {
    setBusy(`writer:${field}`)
    setError('')
    try {
      const next = status?.[field] !== true
      await refreshStatus(
        await api('/config', { method: 'POST', body: JSON.stringify({ [field]: next }) })
      )
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  const onToggleCodeButtons = async () => {
    setBusy('codeButtons')
    setError('')
    try {
      const next = status?.codeButtons !== true
      await refreshStatus(
        await api('/config', { method: 'POST', body: JSON.stringify({ codeButtons: next }) })
      )
      blockButtonsState.set(next)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  /** 官方质量词开关。与 auto-render 同一个「读 status、写 config」的模式。 */
  const onToggleTransparent = async () => {
    setBusy('transparent')
    setError('')
    try {
      await refreshStatus(
        await api('/config', { method: 'POST', body: JSON.stringify({ transparentBackground: status?.transparentBackground !== true }) })
      )
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  const onToggleQuality = async () => {
    setBusy('quality')
    setError('')
    try {
      await refreshStatus(
        await api('/config', { method: 'POST', body: JSON.stringify({ qualityToggle: status?.qualityToggle !== true }) })
      )
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  // ------------------------------------------------- sidebar-only wiring --
  // Renders also arrive from the Agent and the code-block buttons, so the
  // sidebar re-reads status on a timer. Only status-derived state is touched,
  // never the form, so an edit in progress is not overwritten.
  React.useEffect(() => {
    if (!side) return undefined
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      api('/status')
        .then((next) => {
          setStatus(next)
          setShots(next.newest ?? [])
        })
        .catch(() => {})
    }, 15000)
    return () => clearInterval(timer)
  }, [side])

  /** A 404 from a route added in this version means the host half is older. */
  const routeError = (err) => (/unknown route|HTTP 404/.test(String(err?.message)) ? t('sideNeedsRestart') : err.message)

  const loadLibInfo = React.useCallback(async () => {
    try {
      setLibInfo(await api('/libraries'))
    } catch (err) {
      setLibInfo({ error: routeError(err) })
    }
  }, [])

  React.useEffect(() => {
    if (side && sideNav === 'library' && libInfo === null) loadLibInfo()
  }, [side, sideNav, libInfo, loadLibInfo])

  const onLibSearch = async () => {
    const q = libQuery.trim()
    if (q === '') return
    setBusy('lib')
    setError('')
    try {
      const route =
        libMode === 'resolve'
          ? `/resolve?q=${encodeURIComponent(q)}&limit=12`
          : `/lookup?q=${encodeURIComponent(q)}&limit=24${libFilter ? `&library=${encodeURIComponent(libFilter)}` : ''}`
      setLibResult(await api(route))
      setLibOpen({})
    } catch (err) {
      setError(routeError(err))
    } finally {
      setBusy('')
    }
  }

  const onReindex = async () => {
    setBusy('reindex')
    setError('')
    setNotice('')
    try {
      // The rebuild reads the saved directories, so unsaved edits to them go first.
      const pending = changedFields().filter((key) => key === 'libraryDir' || key === 'librarySourceDir')
      if (pending.length > 0) {
        const patch = {}
        for (const key of pending) patch[key] = form[key]
        await api('/config', { method: 'POST', body: JSON.stringify(patch) })
        setBaseline((prev) => ({ ...(prev ?? {}), ...patch }))
      }
      const body = await api('/index', { method: 'POST', body: '{}' })
      setLibInfo((prev) => ({ ...(prev ?? {}), indexed: body.indexed ?? [] }))
      setNotice(
        body.written.length > 0
          ? `${t('libReindexed')}：${body.written.map((row) => `${row.library} ${row.entries}`).join('、')}`
          : t('libReindexNone')
      )
      await refreshStatus()
    } catch (err) {
      setError(routeError(err))
    } finally {
      setBusy('')
    }
  }

  const onDoctor = async () => {
    setBusy('doctor')
    setError('')
    try {
      // The doctor answers 500 when any check fails, with the report as the
      // body, so it is read directly rather than through `api`.
      const response = await fetch(`${API}/doctor`)
      setDoctor(JSON.parse(await response.text()))
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  /** Append a tag string to the shared prompt, comma-separated. */
  const appendPrompt = (text) => {
    setPrompt((prev) => {
      const base = String(prev ?? '').replace(/[\s,，]+$/, '')
      return base === '' ? text : `${base}, ${text}`
    })
  }

  /** The artist string a plain render uses: the illustration mode's, resolved. */
  const activeStyleId = Number(status?.artistId ?? -1)
  React.useEffect(() => {
    if (!side || !(activeStyleId >= 0)) {
      setStyleDetail(null)
      return undefined
    }
    let live = true
    api(`/artist?id=${activeStyleId}`)
      .then((entry) => {
        if (live) setStyleDetail(entry)
      })
      .catch(() => {
        if (live) setStyleDetail(null)
      })
    return () => {
      live = false
    }
  }, [side, activeStyleId])
  React.useEffect(() => {
    if (stylePickerOpen && styleSearch.current !== null) styleSearch.current.focus()
  }, [stylePickerOpen])
  React.useEffect(() => {
    setStylePickerOpen(false)
  }, [sideNav])

  // 聊天窗口里用 nai_artist_save 存了画师串（或另开了一个面板标签），这里轮询
  // 一个便宜的版本号，变了就把列表和当前详情重新拉一遍——不用刷新整个页面。
  const artistQueryRef = React.useRef('')
  const artistGroupRef = React.useRef('')
  const activeStyleIdRef = React.useRef(-1)
  React.useEffect(() => {
    artistQueryRef.current = artistQuery
  }, [artistQuery])
  React.useEffect(() => {
    artistGroupRef.current = artistGroup
  }, [artistGroup])
  React.useEffect(() => {
    activeStyleIdRef.current = activeStyleId
  }, [activeStyleId])
  React.useEffect(() => {
    if (!side) return undefined
    let alive = true
    let last = null
    const tick = async () => {
      if (typeof document !== 'undefined' && document.hidden) return
      try {
        const body = await api('/artists/version')
        if (!alive) return
        const rev = String(body?.rev ?? '')
        if (last !== null && rev !== last) {
          loadArtists(artistQueryRef.current, artistGroupRef.current)
          refreshStatus().catch(() => {})
          const currentId = activeStyleIdRef.current
          if (currentId >= 0) {
            try {
              const entry = await api(`/artist?id=${currentId}`)
              if (alive) setStyleDetail(entry)
            } catch {
              /* 选中的那条可能被删掉了，交给 status 轮询处理 */
            }
          }
        }
        last = rev
      } catch {
        /* 宿主端还没有这个路由（旧版本），忽略即可 */
      }
    }
    tick()
    const timer = setInterval(tick, 4000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [side, loadArtists, refreshStatus])

  /** Send a finished render to the edit tab as the inpaint / director base. */
  const editRender = (name) => {
    chooseInpaintImage(name)
    setEditTool('inpaint')
    setSideNav('edit')
  }

  // ------------------------------------------------------ workbench wiring --
  // The prompt itself predates the workbench; restore it from the draft once.
  React.useEffect(() => {
    // The first default ended in `transparent background`, which made every render
    // transparent; an untouched copy of it in a saved draft is replaced.
    if (side && typeof draft0.prompt === 'string' && draft0.prompt !== '') setPrompt(draft0.prompt === '1girl, solo, standing, looking at viewer, transparent background' ? '1girl, solo, standing, looking at viewer' : draft0.prompt)
  }, [])
  // Draft autosave, debounced: the whole sidebar survives a reload.
  React.useEffect(() => {
    if (!side) return undefined
    const timer = setTimeout(() => {
      writeWbDraft({
        prompt,
        nlText,
        pickedRefs,
        pickedChars,
        baseNeg,
        charRows: charRows.map(({ key: _key, ...row }) => row),
        replaceKw,
        seedText,
        callSize,
        marketPath,
        artistText
      })
    }, 400)
    return () => clearTimeout(timer)
  }, [side, prompt, nlText, pickedRefs, pickedChars, baseNeg, charRows, replaceKw, seedText, callSize, marketPath, artistText])

  const loadLlm = React.useCallback(async () => {
    try {
      setLlmInfo(await api('/llm/status'))
    } catch (err) {
      setLlmInfo({ available: false, reason: routeError(err) })
    }
  }, [])
  const loadLlmModels = React.useCallback(async () => {
    try {
      setLlmModelList((await api('/llm/models')).providers ?? [])
    } catch {
      setLlmModelList([])
    }
  }, [])
  const loadAgLlm = React.useCallback(async (refresh = false) => {
    try {
      const data = await api(refresh ? '/antigravity/llm?refresh=1' : '/antigravity/llm')
      if (data && data.standalone === true) {
        setAgLlm(data)
        const c = data.custom ?? {}
        setAgLlmForm((prev) => ({
          enabled: c.enabled === true || !c.defaultModel ? true : Boolean(c.enabled),
          protocol: c.protocol === 'gemini' ? 'gemini' : 'openai',
          baseUrl: String(c.baseUrl || (c.protocol === 'gemini' ? 'https://generativelanguage.googleapis.com' : 'https://api.openai.com/v1')),
          apiKey: '',
          defaultModel: String(c.defaultModel ?? ''),
          vision: c.vision === undefined ? true : Boolean(c.vision)
        }))
      }
    } catch {
      // Non-Antigravity hosts (DSH) do not mount `/antigravity/llm`; keep hidden.
    }
  }, [])
  const loadChars = React.useCallback(async () => {
    try {
      setCharDoc(await api('/characters'))
    } catch (err) {
      setCharDoc({ groups: [], characters: [], error: routeError(err) })
    }
  }, [])
  const loadMarket = React.useCallback(async () => {
    try {
      setMarket(await api('/market'))
    } catch (err) {
      setMarket({ catalog: null, error: routeError(err) })
    }
  }, [])
  const loadPreciseRefPresets = React.useCallback(async () => {
    try {
      const body = await api('/precise-refs')
      setPreciseRefPresets(Array.isArray(body?.items) ? body.items : [])
    } catch {
      setPreciseRefPresets([])
    }
  }, [])
  const onSavePreciseRefPreset = async (row) => {
    try {
      const body = await api('/precise-refs/save', {
        method: 'POST',
        body: JSON.stringify({
          label: row.label || '参考图',
          type: row.type || 'character',
          strength: Number(row.strength ?? 1),
          fidelity: Number(row.fidelity ?? 1),
          preferSameOutfit: row.preferSameOutfit === true,
          ...(row.dataUrl ? { dataUrl: row.dataUrl } : {}),
          ...(row.characterId ? { characterId: row.characterId } : {}),
          ...(row.galleryName ? { galleryName: row.galleryName } : {})
        })
      })
      setPreciseRefPresets(Array.isArray(body?.items) ? body.items : [])
      if (body?.item?.id) {
        const url = `${API}/precise-ref-image?id=${encodeURIComponent(body.item.id)}`
        setPreciseRefs((list) =>
          list.map((item) => (item.id === row.id ? { ...item, presetId: body.item.id, previewUrl: url, dataUrl: undefined } : item))
        )
      }
      pushToast(t('preciseRefSavedToast'), 'ok')
    } catch (err) {
      setError(routeError(err))
      pushToast(routeError(err), 'bad')
    }
  }
  const onDeletePreciseRefPreset = async (id) => {
    try {
      const body = await api('/precise-refs/delete', { method: 'POST', body: JSON.stringify({ id }) })
      setPreciseRefPresets(Array.isArray(body?.items) ? body.items : [])
    } catch (err) {
      setError(routeError(err))
    }
  }
  const onPickAspectRatio = async (w, hh) => {
    setForm((prev) => (prev ? { ...prev, width: w, height: hh } : prev))
    setCallSize(null)
    try {
      await api('/config', { method: 'POST', body: JSON.stringify({ width: w, height: hh }) })
      setBaseline((prev) => (prev ? { ...prev, width: w, height: hh } : prev))
      setStatus((prev) => (prev ? { ...prev, width: w, height: hh } : prev))
    } catch (err) {
      setError(routeError(err))
    }
  }
  const addCharacterAsPreciseRef = (character) => {
    if (!character || !character.hasCover) return
    const url = `${API}/character-image?id=${encodeURIComponent(character.id)}&v=${encodeURIComponent(character.coverVersion ?? '')}`
    setPreciseRefs((list) => {
      if (list.some((r) => r.characterId === character.id)) return list
      if (list.length >= 6) return list
      return [
        ...list,
        {
          id: `pr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          previewUrl: url,
          characterId: character.id,
          label: character.name,
          type: 'character',
          strength: 1,
          fidelity: 1,
          preferSameOutfit: false
        }
      ]
    })
    setSideNav('create')
    pushToast(`${t('preciseRefAddedToast')}：${character.name}`, 'ok')
  }
  /** The active preset entry of one kind, or null. */
  const presetItemOf = (data, kind) => {
    const view = data?.kinds?.[kind]
    return view?.items?.find((row) => row.id === view.activeId) ?? view?.items?.[0] ?? null
  }
  /** Load the named-preset list; the active entry becomes the editor draft. */
  const loadPresets = React.useCallback(async () => {
    try {
      const body = await api('/presets')
      setPresetData(body)
    } catch (err) {
      setPresetData({ error: routeError(err) })
    }
  }, [])
  React.useEffect(() => {
    const item = presetItemOf(presetData, presetTab)
    if (item === null) return
    setPresetEdit({ id: item.id, name: item.name, segments: (item.segments ?? []).map((segment) => ({ ...segment })), builtin: item.builtin === true })
  }, [presetData, presetTab])
  React.useEffect(() => {
    if (!side) return
    loadLlm()
    loadChars()
    loadMarket()
    loadPreciseRefPresets()
  }, [side])
  React.useEffect(() => {
    if (!side || sideNav !== 'settings') return
    if (llmModelList === null) loadLlmModels()
    if (agLlm === null) loadAgLlm(false)
    if (presetData === null) loadPresets()
  }, [side, sideNav])
  // A saved model choice changes which model writes prompts; re-read it.
  const llmRouteKey = `${status?.llmProvider ?? ''}\u0000${status?.llmModel ?? ''}`
  const llmRouteSeen = React.useRef(null)
  React.useEffect(() => {
    if (!side || status === null) return
    if (llmRouteSeen.current !== null && llmRouteSeen.current !== llmRouteKey) loadLlm()
    llmRouteSeen.current = llmRouteKey
    // `status === null` is a dependency so the first load records the route;
    // without it the first save after opening the panel went unnoticed.
  }, [side, llmRouteKey, status === null])
  // A per-render artist text belongs to one artist string; picking another drops it.
  React.useEffect(() => {
    if (artistText !== null && artistText.forId !== activeStyleId) {
      setArtistText(null)
      setArtEditOpen(false)
    }
  }, [activeStyleId])
  // NovelAI's own img2img defaults differ for V5 (spec: 0.7 / 0 against 0.6 / 0.1).
  const i2iDefaultsSet = React.useRef(false)
  React.useEffect(() => {
    if (!side || i2iDefaultsSet.current || !status?.model) return
    i2iDefaultsSet.current = true
    if (/^nai-diffusion-5/.test(String(status.model))) {
      setStrength(0.7)
      setNoise(0)
    } else {
      setStrength(0.6)
      setNoise(0.1)
    }
  }, [side, status?.model])
  React.useEffect(() => {
    if (confirmKey === '') return undefined
    const timer = setTimeout(() => setConfirmKey(''), 3500)
    return () => clearTimeout(timer)
  }, [confirmKey])

  // ---- batch 3 wiring ----
  /** A render is in flight: the elapsed time ticks and the cancel line shows. */
  const rendering = busy === 'render' || busy === 'i2i' || busy === 'inpaint' || String(busy).startsWith('charprev:') || String(busy).startsWith('artcover:')
  React.useEffect(() => {
    if (!rendering) {
      setBusySince(0)
      return undefined
    }
    setBusySince(Date.now())
    const timer = setInterval(() => setTick((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [rendering])
  const onCancelRender = () => renderAbort.current?.abort()
  React.useEffect(
    () => () => {
      renderAbort.current?.abort()
      writeAbort.current?.abort()
    },
    []
  )

  /** Poll the Host for the render's received bytes once a second. */
  const watchRenderProgress = (requestId) => {
    let stopped = false
    setRenderProgress(null)
    const timer = setInterval(async () => {
      try {
        const info = await api(`/render-progress?id=${encodeURIComponent(requestId)}`)
        if (!stopped && info && info.status !== 'unknown') setRenderProgress(info)
      } catch {
        // Progress is informational; a failed poll changes nothing.
      }
    }, 1000)
    return () => {
      stopped = true
      clearInterval(timer)
      setRenderProgress(null)
    }
  }

  // Refreshes can overlap after a render or a key change. Never let a slow
  // response overwrite the last request or show another account's balance.
  const balanceRequest = React.useRef(0)
  const loadBalance = React.useCallback(async () => {
    const seq = ++balanceRequest.current
    setBalanceBusy(true)
    try {
      const next = await api('/balance', { cache: 'no-store' })
      if (seq !== balanceRequest.current) return
      const rows = Array.isArray(next.keys) ? next.keys : []
      if (!rows.length) setBalance({ keys: [], error: t('quotaNoKeys') })
      else if (rows.some((row) => row.ok)) setBalance(next)
      else setBalance((last) => ({ ...last, error: rows[0].error || t('failed') }))
    } catch (err) {
      if (seq === balanceRequest.current) setBalance((last) => ({ ...last, error: routeError(err) }))
    } finally {
      if (seq === balanceRequest.current) setBalanceBusy(false)
    }
  }, [])
  const balanceAccount = status?.tokenSet || status?.keySummary?.usableKeyCount
    ? JSON.stringify([status.baseUrl, (status.keys ?? []).filter((row) => row.enabled).map((row) => [row.id, row.fingerprint])])
    : ''
  React.useEffect(() => {
    setBalance(null)
    if (balanceAccount) loadBalance()
    else setBalanceBusy(false)
    return () => { balanceRequest.current++ }
  }, [balanceAccount, loadBalance])

  /** Put a character's keyword into the description, so the writer picks its DNA. */
  const insertCharKeyword = (id) => {
    const character = (charDoc?.characters ?? []).find((row) => row.id === id)
    if (!character) return
    const keyword = (character.keywords ?? []).find((word) => !/^\/.+\/[a-z]*$/i.test(word)) ?? character.name
    const el = nlRef.current
    const text = nlText
    const start = el && Number.isInteger(el.selectionStart) ? el.selectionStart : text.length
    const end = el && Number.isInteger(el.selectionEnd) ? el.selectionEnd : start
    const before = text.slice(0, start)
    const after = text.slice(end)
    const lead = before === '' || /[\s，,、。]$/.test(before) ? '' : '、'
    setNlText(`${before}${lead}${keyword}${after}`)
    // A disabled group never matches; send that character explicitly.
    const group = (charDoc?.groups ?? []).find((row) => row.id === character.groupId)
    if (group && group.active === false && !pickedChars.includes(id)) setPickedChars((list) => [...list, id])
    setTimeout(() => {
      const node = nlRef.current
      if (node) {
        const caret = before.length + lead.length + keyword.length
        node.focus()
        node.setSelectionRange(caret, caret)
      }
    }, 0)
  }

  const galleryLoadingRef = React.useRef(false)
  const loadGallery = React.useCallback(async (offset = 0, append = false, folderArg) => {
    if (append && galleryLoadingRef.current) return
    if (append) galleryLoadingRef.current = true
    const activeFolder = folderArg !== undefined ? folderArg : galleryFolderRef.current
    try {
      const body = await api(`/gallery?limit=60&offset=${offset}${activeFolder ? `&folder=${encodeURIComponent(activeFolder)}` : ''}`)
      const files = Array.isArray(body.files) ? body.files : []
      setGalleryList((prev) => {
        if (!append) return files
        const base = prev ?? []
        const seen = new Set(base.map((row) => row.name))
        return [...base, ...files.filter((row) => !seen.has(row.name))]
      })
      if (Array.isArray(body.folders)) setGalleryFolders(body.folders)
      setGalleryTotal(Number(body.total ?? files.length) || 0)
      setGalleryAllTotal(Number(body.allTotal ?? body.total ?? files.length) || 0)
      setGalleryFavTotal(Number(body.favoriteTotal ?? 0) || 0)
      setGalleryStats(await api('/gallery/stats').catch(() => null))
    } catch (err) {
      setError(routeError(err))
      setGalleryList((prev) => prev ?? [])
    } finally {
      if (append) galleryLoadingRef.current = false
    }
  }, [])
  const onSaveGalleryFolder = async (input) => {
    setBusy('gallery')
    setError('')
    try {
      const body = await api('/gallery/folders/save', { method: 'POST', body: JSON.stringify(input) })
      setGalleryFolders(body.folders ?? [])
      await loadGallery(0, false, galleryFolderRef.current)
    } catch (err) {
      setError(routeError(err))
    } finally {
      setBusy('')
    }
  }
  const onDeleteGalleryFolder = async (id) => {
    setBusy('gallery')
    setError('')
    try {
      const body = await api('/gallery/folders/delete', { method: 'POST', body: JSON.stringify({ id }) })
      setGalleryFolders(body.folders ?? [])
      const fallback = gallerySubTab === 'favorites' ? '__favorites__' : ''
      const nextFolder = galleryFolderRef.current === id ? fallback : galleryFolderRef.current
      setGalleryFolder(nextFolder)
      await loadGallery(0, false, nextFolder)
    } catch (err) {
      setError(routeError(err))
    } finally {
      setBusy('')
    }
  }
  const onAssignGalleryFolder = async (names, folderId) => {
    if (!Array.isArray(names) || names.length === 0) return
    setBusy('gallery')
    setError('')
    try {
      const body = await api('/gallery/folders/assign', { method: 'POST', body: JSON.stringify({ names, folderId }) })
      setGalleryFolders(body.folders ?? [])
      setGallerySel([])
      await loadGallery(0, false, galleryFolderRef.current)
      pushToast(t('folderMoved'), 'ok')
    } catch (err) {
      setError(routeError(err))
    } finally {
      setBusy('')
    }
  }
  React.useEffect(() => {
    if (side && sideNav === 'gallery' && galleryList === null) loadGallery(0, false)
  }, [side, sideNav, galleryList])
  /** Delete renders (PNG + sidecar) and refresh every list that shows them. */
  const deleteRenders = async (names) => {
    if (names.length === 0) return
    setBusy('gallery')
    setError('')
    try {
      const body = await api('/gallery/delete', { method: 'POST', body: JSON.stringify({ names }) })
      setNotice(`${t('sideDeleted')} ${body.deleted ?? names.length}`)
      setGallerySel((list) => list.filter((name) => !names.includes(name)))
      await refresh()
      if (galleryList !== null) await loadGallery(0, false)
    } catch (err) {
      setError(routeError(err))
      throw err
    } finally {
      setBusy('')
    }
  }
  const onTrim = async (keepArg) => {
    const keep = keepArg ?? Number(trimKeep)
    if (!Number.isInteger(keep) || keep < 0) return
    setBusy('gallery')
    setError('')
    try {
      const body = await api('/gallery/trim', { method: 'POST', body: JSON.stringify({ keep }) })
      setNotice(`${t('sideDeleted')} ${body.deleted ?? 0}`)
      setTrimKeep('')
      await refresh()
      await loadGallery(0, false)
    } catch (err) {
      setError(routeError(err))
    } finally {
      setBusy('')
    }
  }

  /** Render a character's reference image (its tags + optional variant) and keep it as the cover. */
  const onCharPreview = async (id, opts = {}) => {
    const controller = new AbortController()
    renderAbort.current = controller
    setBusy(`charprev:${id}`)
    setError('')
    setNotice('')
    try {
      const variant = opts.variant === undefined || opts.variant === '' ? undefined : Number(opts.variant)
      const body = await api('/characters/preview', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          id,
          ...(Number.isInteger(variant) ? { variant } : {}),
          ...(opts.useArtist === false ? { artistId: -1 } : activeStyleId >= 0 ? { artistId: activeStyleId } : {})
        })
      })
      noteSeed(body)
      await loadChars()
      await refresh()
      setNotice(t('sideCharRefDone'))
      loadBalance()
    } catch (err) {
      if (err?.name === 'AbortError') setNotice(t('sideRenderCancelled'))
      else failWith(err)
    } finally {
      renderAbort.current = null
      setBusy('')
    }
  }

  // ---- debug log wiring ----
  const logReqSeq = React.useRef(0)
  const loadLogs = React.useCallback(async (filter) => {
    const seq = (logReqSeq.current += 1)
    const which = filter ?? 'all'
    const query = which === 'all' ? '' : which === 'error' ? '&level=warn,error' : `&event=${encodeURIComponent(which)}`
    setLogBusy(true)
    try {
      const data = await api(`/logs?limit=200${query}`)
      if (seq === logReqSeq.current) setLogData(data)
    } catch (err) {
      if (seq === logReqSeq.current) setLogData({ error: routeError(err), entries: [] })
    } finally {
      if (seq === logReqSeq.current) setLogBusy(false)
    }
  }, [])
  React.useEffect(() => {
    if (side && sideNav === 'settings') loadLogs(logFilter)
  }, [side, sideNav, logFilter])
  /** Show an error, remembering its log entry so the flash can offer 查看日志. */
  const failWith = (err) => {
    const message = routeError(err)
    setError(message)
    setErrorLog(err?.logId ? { message, id: String(err.logId) } : null)
  }
  /** Jump to one log entry in 设置 → 日志 and open it. */
  const openLogEntry = (id) => {
    setLogFilter('all')
    setLogOpenId(String(id ?? ''))
    setSideNav('settings')
    setTimeout(() => {
      const card = logCardRef.current
      if (card) {
        card.open = true
        card.scrollIntoView({ block: 'start', behavior: 'smooth' })
      }
      document.querySelector(`[data-log-id="${CSS.escape(String(id ?? ''))}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }, 350)
  }
  const onClearLogs = async () => {
    setLogBusy(true)
    try {
      const body = await api('/logs/clear', { method: 'POST', body: '{}' })
      setNotice(`${t('sideLogCleared')} ${body.removed ?? ''}`)
      await loadLogs(logFilter)
    } catch (err) {
      failWith(err)
    } finally {
      setLogBusy(false)
    }
  }

  /** Two clicks to delete: the first arms the button, the second within 3.5 s acts. */
  const confirmThen = (key, action) => {
    if (confirmKey === key) {
      setConfirmKey('')
      action()
    } else setConfirmKey(key)
  }

  /** The caption the editor holds, or `null` when it is a plain prompt. */
  const sideCaption = () => {
    const rows = charRows.filter((row) => String(row.positive).trim() !== '')
    if (rows.length === 0 && String(baseNeg).trim() === '') return null
    return {
      base: prompt,
      baseNegative: baseNeg,
      characters: rows.map((row) => ({ name: row.name, positive: row.positive, negative: row.negative, center: row.center ?? null }))
    }
  }
  /** The per-render artist text, when it differs from the stored one. */
  const artistOverride = () => {
    if (artistText === null || artistText.forId !== activeStyleId || styleDetail === null) return undefined
    const pos = String(artistText.positivePrompt ?? '')
    const suf = String(artistText.positiveSuffix ?? '')
    const neg = String(artistText.negativePrompt ?? '')
    if (pos === String(styleDetail.positivePrompt ?? '') && suf === String(styleDetail.positiveSuffix ?? '') && neg === String(styleDetail.negativePrompt ?? '')) return undefined
    return { positivePrompt: pos, positiveSuffix: suf, negativePrompt: neg }
  }
  /** Fields every sidebar render adds on top of what the page sends. */
  const sideExtras = () => {
    if (!side) return {}
    const out = { replaceCharacterKeywords: replaceKw }
    const caption = sideCaption()
    if (caption !== null) out.caption = caption
    const override = artistOverride()
    if (override !== undefined) out.artistOverride = override
    const seed = Number(seedText)
    if (seedText.trim() !== '' && Number.isInteger(seed) && seed > 0) out.seed = seed
    // 氛围转移: supports both uploaded image filenames and pre-encoded `.naiv4vibe` tensors.
    const resolvedVibes = vibes
      .map((row, idx) => {
        if (row.encodedBase64) {
          return { base64: row.encodedBase64, file: row.name || 'vibe.naiv4vibe', strength: vibeStrength, info: row.info ?? vibeInfo }
        }
        const file = uploadedVibes.current?.[idx] || row.uploaded || ''
        return file ? { file, strength: vibeStrength, info: vibeInfo } : null
      })
      .filter(Boolean)
    if (resolvedVibes.length > 0) {
      out.vibes = resolvedVibes
    }
    if (preciseRefs.length > 0) {
      out.preciseRefs = preciseRefs.map((row) => ({
        ...(row.dataUrl ? { dataUrl: row.dataUrl } : {}),
        ...(row.presetId ? { presetId: row.presetId } : {}),
        ...(row.characterId ? { characterId: row.characterId } : {}),
        ...(row.galleryName ? { galleryName: row.galleryName } : {}),
        label: row.label ?? '',
        type: row.type ?? 'character',
        strength: Number(row.strength ?? 1),
        fidelity: Number(row.fidelity ?? 1),
        preferSameOutfit: row.preferSameOutfit === true
      }))
    }
    return out
  }
  /**
   * The uploaded vibe file names. Read from the mirror that `uploadVibes`
   * fills, so the value seen here is the one just uploaded rather than the
   * stale pre-upload state.
   */
  const vibeNames = () => (uploadedVibes.current ?? []).filter((name) => name !== '' && name !== undefined)
  /** Remember the seed of the newest render, for 「沿用上次种子」. */
  const noteSeed = (body) => {
    const seed = (body?.files ?? []).map((file) => file.seed).find((value) => Number.isFinite(Number(value)) && Number(value) > 0)
    if (seed !== undefined) setLastSeed(Number(seed))
  }

  /** Snap one axis to the grid NovelAI accepts. */
  const snap64 = (value) => Math.min(2048, Math.max(64, Math.round(Number(value) / 64) * 64))
  /** Put a caption from the writer, a pasted file or the viewer into the editor. */
  const applyCaption = (caption) => {
    if (caption === null || typeof caption !== 'object') return
    selectCaption('base')
    setPrompt(String(caption.base ?? ''))
    setBaseNeg(String(caption.baseNegative ?? ''))
    setCharRows(
      (Array.isArray(caption.characters) ? caption.characters : []).slice(0, WB_MAX_CHARACTERS).map((row) => ({
        key: wbRowKey(),
        name: String(row?.name ?? ''),
        positive: String(row?.positive ?? ''),
        negative: String(row?.negative ?? ''),
        center: row?.center && typeof row.center === 'object' ? row.center : null,
        open: true
      }))
    )
  }

  /** 写提示词 / 反推: the natural language (and the reference image) to a caption. */
  const onWrite = async () => {
    if (busy === 'write') return
    if (nlText.trim() === '' && refImage === null) {
      setError(t('sideWriteEmpty'))
      return
    }
    const controller = new AbortController()
    writeAbort.current = controller
    setBusy('write')
    setError('')
    setNotice('')
    try {
      const response = await fetch(`${API}/write`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          naturalLanguage: nlText,
          toolCall: writeToolCall === null ? status?.writerToolCall === true : writeToolCall,
          image: refImage?.dataUrl,
          references: pickedRefs.map(({ library, title, content }) => ({ library, title, content })),
          characterIds: [...new Set([...pickedChars, ...charRows.map((row) => row.charId).filter(Boolean)])],
          width: Number(callSize?.width ?? status?.width) || undefined,
          height: Number(callSize?.height ?? status?.height) || undefined
        })
      })
      const text = await response.text()
      let body = {}
      try {
        body = text === '' ? {} : JSON.parse(text)
      } catch {
        throw new Error(text.slice(0, 200))
      }
      if (!response.ok) throw Object.assign(new Error(body.error || `HTTP ${response.status}`), body, { status: response.status })
      setWriteFail(null)
      applyCaption(body.caption)
      const size = body.size && Number(body.size.width) > 0 && Number(body.size.height) > 0 ? { width: snap64(body.size.width), height: snap64(body.size.height) } : null
      setCallSize(size !== null && (size.width !== Number(status?.width) || size.height !== Number(status?.height)) ? size : null)
      setLastWrite({ analysis: String(body.analysis ?? ''), matched: body.matchedCharacters ?? [], route: body.route ?? null, attempts: body.attempts ?? 1, reverse: refImage !== null })
      setNotice(refImage !== null ? t('sideReverseDone') : t('sideWriteDone'))
    } catch (err) {
      if (err?.name === 'AbortError') setNotice(t('sideWriteCancelled'))
      else if (err?.code === 'WRITER_REFUSED' || err?.code === 'WORKBENCH_CAPTION_INVALID') {
        // A refusal or a bad reply has details worth reading; they go in the card
        // under the writer instead of a one-line flash.
        setLastWrite(null)
        setWriteFail({
          code: err.code,
          message: err.message,
          issues: Array.isArray(err.issues) ? err.issues : [],
          raw: String(err.raw ?? ''),
          attempts: err.attempts ?? null,
          route: err.route ?? null,
          characters: Array.isArray(err.characters) ? err.characters : [],
          logId: err.logId ?? null
        })
      } else failWith(err)
    } finally {
      writeAbort.current = null
      setBusy('')
    }
  }
  const onWriteCancel = () => writeAbort.current?.abort()

  /** Read a picked or dropped image into a data URL (≤ 8 MB, like the reference). */
  const readImageFile = (file) =>
    new Promise((resolve, reject) => {
      if (!file || !/^image\/(png|jpeg|webp|gif)$/.test(file.type)) return reject(new Error(t('sideImageType')))
      if (file.size > 8 * 1024 * 1024) return reject(new Error(t('sideImageBig')))
      const reader = new FileReader()
      reader.onload = () => resolve({ dataUrl: String(reader.result), name: file.name || 'image.png' })
      reader.onerror = () => reject(new Error(t('failed')))
      reader.readAsDataURL(file)
    })
  const takeRefImage = async (file) => {
    try {
      setRefImage(await readImageFile(file))
    } catch (err) {
      setError(err.message)
    }
  }
  // ---------------------------------------------------------- 氛围转移 --
  /** Take one vibe reference from an image file or a pre-encoded `.naiv4vibe` JSON file. */
  const takeVibe = async (file) => {
    if (vibes.length >= 3) {
      setError(t('vibeLimit'))
      return
    }
    try {
      if (/\.naiv4vibe$/i.test(file.name) || file.type === 'application/json') {
        const parsed = JSON.parse(await file.text())
        const encodings = parsed?.encodings && typeof parsed.encodings === 'object' ? parsed.encodings : null
        let chosen = null
        if (encodings) {
          const buckets = Object.values(encodings).filter((b) => b && typeof b === 'object')
          for (const bucket of buckets) {
            const first = Object.values(bucket).find((v) => v && typeof v.encoding === 'string' && v.encoding !== '')
            if (first) {
              chosen = first
              break
            }
          }
        }
        if (!chosen) throw new Error('无效的 .naiv4vibe 文件（未找到预编码向量）')
        const preview = typeof parsed.image === 'string' && parsed.image !== ''
          ? (parsed.image.startsWith('data:') ? parsed.image : `data:image/png;base64,${parsed.image}`)
          : ''
        setVibes((list) =>
          list.length >= 3
            ? list
            : [
                ...list,
                {
                  key: `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
                  name: String(parsed.name || file.name),
                  dataUrl: preview,
                  encodedBase64: chosen.encoding,
                  info: Number(chosen?.params?.information_extracted) || 0.6,
                  uploaded: ''
                }
              ]
        )
        pushToast(t('vibeFileLoaded'), 'ok')
        return
      }
      const read = await readImageFile(file)
      setVibes((list) =>
        list.length >= 3
          ? list
          : [...list, { key: `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, ...read, uploaded: '' }]
      )
    } catch (err) {
      setError(err.message)
    }
  }
  const dropVibe = (key) =>
    setVibes((list) => {
      const next = list.filter((row) => row.key !== key)
      uploadedVibes.current = next.map((row) => row.uploaded || '')
      return next
    })
  const uploadVibes = async () => {
    const out = []
    const next = []
    for (const row of vibes) {
      if (row.encodedBase64) {
        out.push('')
        next.push(row)
        continue
      }
      if (row.uploaded !== '') {
        out.push(row.uploaded)
        next.push(row)
        continue
      }
      const bytes = await (await fetch(row.dataUrl)).arrayBuffer()
      const response = await fetch(`${API}/source-upload?name=${encodeURIComponent(row.name)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: bytes
      })
      const body = JSON.parse((await response.text()) || '{}')
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`)
      const name = body.name ?? row.name
      out.push(name)
      next.push({ ...row, uploaded: name })
    }
    setVibes(next)
    uploadedVibes.current = out
    return out
  }
  const takeDnaImage = async (file) => {
    try {
      setDnaImage(await readImageFile(file))
    } catch (err) {
      setError(err.message)
    }
  }
  /** First image in a paste or drop, if any. */
  const imageFromTransfer = (transfer) => [...(transfer?.files ?? [])].find((file) => /^image\//.test(file.type)) ?? null

  /**
   * 读图参数: send the PNG bytes to the Host, which reads the NovelAI record
   * (text chunks, or the alpha-channel copy). The result is shown in its own
   * read-only block (`pngRead`) — it does NOT overwrite 「当前提示词」. A second
   * click (「填入编辑器」) is what copies it into the prompt box, so reading a
   * picture never destroys work already typed there.
   */
  const readPngInto = async (file) => {
    if (!file) return
    const seq = ++readSeq.current
    setBusy('png-read')
    setError('')
    setNotice('')
    try {
      const response = await fetch(`${API}/png-meta?name=${encodeURIComponent(file.name || 'image.png')}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: await file.arrayBuffer()
      })
      const body = JSON.parse((await response.text()) || '{}')
      if (!response.ok || body.ok !== true) throw new Error(body.error || body.reason || `HTTP ${response.status}`)
      // Reset the local extraction draft even when two files share a name.
      if (seq !== readSeq.current) return
      setPngRead({
        seq,
        ok: body.ok === true,
        name: file.name || 'image.png',
        caption: body.caption ?? { base: '', baseNegative: '', characters: [] },
        params: body.params ?? {},
        notes: Array.isArray(body.notes) ? body.notes : [],
        model: body.model ?? null,
        source: body.source ?? null,
        // PNG / webp / jpeg: shown in the reader so the source format is visible.
        container: body.container ?? null,
        // 复现用的完整记录留在这里，「填入编辑器」后再交给 onReplay。
        replay: body.replay ?? null
      })
      setPngMeta(null)
    } catch (err) {
      if (seq === readSeq.current) setError(err.message)
    } finally {
      if (seq === readSeq.current) setBusy('')
    }
  }

  /** 把「读图参数」里的提示词与角色抄进编辑器，并接上复现记录。 */
  const loadPngReadIntoEditor = () => {
    if (pngRead === null) return
    applyCaption(pngRead.caption)
    const seed = Number(pngRead.params?.seed)
    if (Number(seed) > 0) setSeedText(String(seed))
    setPngMeta({ ...pngRead, params: pngRead.params, editor: true })
    setNotice(t('sidePngLoaded'))
  }

  /**
   * 按原图复现: render with the record exactly.
   *
   * Unless 「填入编辑器」 was clicked first (`pngMeta.editor`), the recorded
   * caption is what goes out — the prompt box never had to be touched. Once
   * it was filled in, the editor's caption wins instead, so a read-in image
   * can be tweaked (a tag changed, a character moved) and still keep every
   * recorded switch.
   */
  const onReplay = async (newSeed, record = null) => {
    const source = record ?? pngMeta
    if (source === null) return
    setBusy('render')
    const controller = new AbortController()
    renderAbort.current = controller
    setError('')
    setNotice('')
    const requestId = `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
    const stopProgress = watchRenderProgress(requestId)
    try {
      const fromEditor = source.editor === true
      const caption = fromEditor ? sideCaption() : null
      const exact = {
        ...source.replay,
        prompt: fromEditor ? (caption === null ? prompt : String(caption.base ?? '')) : String(source.replay?.prompt ?? ''),
        negativePrompt: fromEditor
          ? caption === null
            ? baseNeg
            : String(caption.baseNegative ?? '')
          : String(source.replay?.negativePrompt ?? ''),
        characters: fromEditor
          ? caption === null
            ? []
            : (caption.characters ?? []).map((row) => ({
                positive: String(row.positive ?? ''),
                negative: String(row.negative ?? ''),
                center: row.center && typeof row.center === 'object' ? row.center : null
              }))
          : (Array.isArray(source.replay?.characters) ? source.replay.characters : [])
      }
      const seed = Number(seedText)
      const pinned = newSeed
        ? Math.floor(Math.random() * 4294967294) + 1
        : fromEditor && seedText.trim() !== '' && Number.isInteger(seed) && seed > 0
          ? seed
          : Number(source.replay?.seed) > 0
            ? Number(source.replay.seed)
            : null
      const body = await api('/generate', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          prompt: exact.prompt || ' ',
          exact,
          replayFrom: source.name,
          nSamples: Number(variants) || 1,
          requestId,
          ...(pinned === null ? {} : { seed: pinned })
        })
      })
      noteSeed(body)
      if (side) loadBalance()
      setNotice(`${t('sidePngReplayDone')} · ${body.files.length} 张 · seed ${body.files.map((row) => row.seed).join(', ')}`)
      await refresh()
    } catch (err) {
      if (err?.name === 'AbortError') setNotice(t('sideRenderCancelled'))
      else failWith(err)
    } finally {
      stopProgress()
      renderAbort.current = null
      setBusy('')
    }
  }

  /** Send the reference image to the img2img tab as its base. */
  const refToImg2Img = async () => {
    if (refImage === null) return
    setBusy('upload')
    setError('')
    try {
      const bytes = await (await fetch(refImage.dataUrl)).arrayBuffer()
      const response = await fetch(`${API}/source-upload?name=${encodeURIComponent(refImage.name)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: bytes
      })
      const body = JSON.parse((await response.text()) || '{}')
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`)
      await loadSources()
      setSourceName(body.name ?? '')
      setEditTool('i2i')
      setSideNav('edit')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  // ---- caption rows ----
  const setRow = (index, patch) => setCharRows((rows) => rows.map((row, at) => (at === index ? { ...row, ...patch } : row)))
  const addRow = (row) =>
    setCharRows((rows) =>
      rows.length >= WB_MAX_CHARACTERS
        ? rows
        : [...rows, { key: wbRowKey(), name: '', positive: '', negative: '', center: null, open: true, ...(row ?? {}) }]
    )
  const removeRow = (index) => {
    if (capTarget.startsWith(`row:${charRows[index].key}:`)) selectCaption('base')
    setCharRows((rows) => rows.filter((_, at) => at !== index))
  }
  const moveRow = (index, delta) =>
    setCharRows((rows) => {
      const target = index + delta
      if (target < 0 || target >= rows.length) return rows
      const next = rows.slice()
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  /** One caption row from a character's DNA, optionally with one variable feature. */
  const rowFromCharacter = (character, variantIndex) => {
    const variant = Number.isInteger(variantIndex) ? character.variableFeatures?.[variantIndex] : null
    return {
      charId: character.id,
      name: variant ? `${character.name} · ${variant.name}` : character.name,
      // Only the tags: a DNA written for the prompt writer can carry a Chinese description.
      positive: [wbPromptTags(character.fixedFeatures) || character.fixedFeatures, wbPromptTags(variant?.prompt)].filter((part) => String(part ?? '').trim() !== '').join(', '),
      negative: String(character.negative ?? '')
    }
  }
  const onClearCaption = () => {
    selectCaption('base')
    setPrompt('')
    setBaseNeg('')
    setCharRows([])
    setCallSize(null)
    setLastWrite(null)
  }

  // ---- picked references and characters ----
  const refKey = (hit) => `${hit.library}#${hit.uid ?? hit.title}`
  const togglePickedRef = (hit) =>
    setPickedRefs((list) =>
      list.some((row) => row.key === refKey(hit))
        ? list.filter((row) => row.key !== refKey(hit))
        : [...list, { key: refKey(hit), library: hit.library, title: hit.title || '—', content: String(hit.content ?? '').slice(0, 4000) }]
    )
  const togglePickedChar = (id) => setPickedChars((list) => (list.includes(id) ? list.filter((row) => row !== id) : [...list, id]))

  // ---- character library ----
  const charCall = async (route, payload, done) => {
    setBusy(`char:${route}`)
    setError('')
    try {
      const body = await api(route, { method: 'POST', body: JSON.stringify(payload) })
      const doc = body?.doc ?? (Array.isArray(body?.characters) ? body : null)
      if (doc) setCharDoc(doc)
      else await loadChars()
      if (typeof done === 'function') done(body)
      return body
    } catch (err) {
      setError(routeError(err))
      return null
    } finally {
      setBusy('')
    }
  }
  const newCharDraft = (groupId) => ({
    id: undefined,
    groupId: groupId ?? charDoc?.groups?.[0]?.id ?? '',
    name: '',
    keywordsText: '',
    fixedFeatures: '',
    variableFeatures: [],
    negative: '',
    matchOverrides: null
  })
  const editCharacter = (character) => {
    setAiEditText('')
    setAiEditNote('')
    if (charEdit?.id === character.id) {
      setCharEdit(null)
      return
    }
    setCharEdit({ ...character, keywordsText: (character.keywords ?? []).join(', '), variableFeatures: (character.variableFeatures ?? []).map((row) => ({ ...row })) })
    setTimeout(() => {
      charEditorRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
    }, 40)
  }
  const onSaveCharacter = () => {
    if (charEdit === null) return
    if (String(charEdit.name ?? '').trim() === '') {
      setError(t('sideCharNameNeeded'))
      return
    }
    const { keywordsText, notes: _notes, ...rest } = charEdit
    charCall('/characters/save', { character: { ...rest, keywords: keywordsText } }, () => {
      setCharEdit(null)
      setAiEditText('')
      setAiEditNote('')
      setNotice(t('sideCharSaved'))
    })
  }
  const onDnaFromImage = async () => {
    if (dnaImage === null) {
      setError(t('sideDnaNoImage'))
      return
    }
    setBusy('dna')
    setError('')
    try {
      const body = await api('/characters/from-image', { method: 'POST', body: JSON.stringify({ image: dnaImage.dataUrl, hint: dnaHint }) })
      const draft = body.draft ?? {}
      setCharEdit({
        ...newCharDraft(),
        name: String(draft.name ?? ''),
        keywordsText: (Array.isArray(draft.keywords) ? draft.keywords : []).join(', '),
        fixedFeatures: String(draft.fixedFeatures ?? ''),
        variableFeatures: Array.isArray(draft.variableFeatures) ? draft.variableFeatures.map((row) => ({ name: String(row.name ?? ''), prompt: String(row.prompt ?? '') })) : [],
        negative: String(draft.negative ?? ''),
        notes: String(draft.notes ?? '')
      })
      setDnaOpen(false)
      setAiEditText('')
      setAiEditNote('')
      setNotice(t('sideDnaDone'))
    } catch (err) {
      failWith(err)
    } finally {
      setBusy('')
    }
  }
  /**
   * 「用提示词改特征」: one model call rewrites the character from the text in
   * the box, then fills the edit form. Nothing is saved here — the form's own
   * 保存 is still the only write, so the user can read the rewrite first.
   */
  const onAiEditCharacter = async () => {
    if (charEdit === null) return
    const instruction = String(aiEditText).trim()
    if (instruction === '') {
      setError(t('sideCharAiEmpty'))
      return
    }
    setBusy('aiedit')
    setError('')
    setAiEditNote('')
    try {
      const body = await api('/characters/ai-edit', {
        method: 'POST',
        body: JSON.stringify({
          id: charEdit.id ?? null,
          instruction,
          // The unsaved form is what the user is looking at, so that is what
          // the model rewrites; the stored record is only the fallback.
          character: {
            name: charEdit.name,
            keywords: charEdit.keywordsText,
            fixedFeatures: charEdit.fixedFeatures,
            variableFeatures: charEdit.variableFeatures ?? [],
            negative: charEdit.negative ?? ''
          }
        })
      })
      const draft = body.draft ?? {}
      setCharEdit((current) =>
        current === null
          ? current
          : {
              ...current,
              name: String(draft.name ?? current.name ?? ''),
              keywordsText: Array.isArray(draft.keywords) ? draft.keywords.join(', ') : current.keywordsText,
              fixedFeatures: String(draft.fixedFeatures ?? current.fixedFeatures ?? ''),
              variableFeatures: Array.isArray(draft.variableFeatures)
                ? draft.variableFeatures.map((row) => ({ name: String(row.name ?? ''), prompt: String(row.prompt ?? '') }))
                : current.variableFeatures,
              negative: String(draft.negative ?? current.negative ?? '')
            }
      )
      const model = body.route && body.route.provider ? `${body.route.provider}/${body.route.model}` : ''
      setAiEditNote([String(body.analysis ?? '').trim(), model].filter((part) => part !== '').join(' · ') || t('sideCharAiDone'))
      setNotice(t('sideCharAiDone'))
    } catch (err) {
      failWith(err)
    } finally {
      setBusy('')
    }
  }
  // ---- unified smart library importer (画师库 / 角色库 / 标签库 / 世界书) ----
  const importLibraryFiles = async (fileList) => {
    const files = Array.from(fileList ?? [])
    if (files.length === 0) return
    setBusy('market')
    setError('')
    const notes = []
    const failures = []
    let touchedArtists = false
    let touchedChars = false
    let touchedMarket = false
    let touchedBooks = false
    try {
      for (const file of files) {
        try {
          const rawText = await file.text()
          const body = await api('/libraries/import', {
            method: 'POST',
            body: JSON.stringify({ rawText, filename: file.name, onDuplicate: 'overwrite' })
          })
          if (body.detected === 'artist') {
            touchedArtists = true
            const ow = (Number(body.overwritten) || 0) + (Number(body.mergedUser) || 0)
            notes.push(`${file.name} → ${t('artist')}「${body.group}」${body.added ?? body.count ?? 0}${ow > 0 ? `（${t('artistOverwrittenNote')} ${ow}）` : ''}`)
          } else if (body.detected === 'character') {
            touchedChars = true
            if (Array.isArray(body.written) && body.written.length > 0) touchedBooks = true
            if (body.doc) setCharDoc(body.doc)
            notes.push(`${file.name} → ${t('sideChars')} ${body.characters ?? body.imported ?? 0}`)
          } else if (body.detected === 'tag') {
            touchedMarket = true
            if (Array.isArray(body.written) && body.written.length > 0) touchedBooks = true
            notes.push(`${file.name} → ${t('sideMarket')} ${body.count ?? 0}`)
          }
        } catch (err) {
          failures.push(`${file.name}: ${err instanceof SyntaxError ? t('sideJsonBad') : routeError(err)}`)
        }
      }
      if (touchedArtists) await loadArtists(artistQuery, artistGroup)
      if (touchedChars) await loadChars()
      if (touchedMarket) {
        await loadMarket()
        setMarketLib('')
        setMarketPath([])
      }
      if (touchedBooks) {
        await loadLibInfo()
      }
      if (touchedArtists || touchedChars || touchedMarket || touchedBooks) {
        await refreshStatus()
      }
      if (notes.length > 0) {
        const msg = `${t('sideImportSummary')}：${notes.join(' · ')}`
        setNotice(msg)
        pushToast(msg, 'ok')
      }
      if (failures.length > 0) {
        const msg = failures.join('\n')
        setError(msg)
        pushToast(failures[0], 'bad')
      }
    } finally {
      setBusy('')
    }
  }
  const onCharImport = async (event) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    await importLibraryFiles(files)
  }
  const onArtistImport = async (event) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    await importLibraryFiles(files)
  }

  // ---- tag market ----
  const onMarketImport = async (event) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    await importLibraryFiles(files)
  }

  /** The text of one caption field and its setter. */
  const captionField = (field) => {
    if (field === 'base') return [prompt, setPrompt]
    if (field === 'baseNeg') return [baseNeg, setBaseNeg]
    const match = /^row:(.+):(pos|neg)$/.exec(field)
    if (match) {
      const index = charRows.findIndex((row) => row.key === match[1])
      const key = match[2] === 'pos' ? 'positive' : 'negative'
      const row = charRows[index]
      if (row) return [row[key], (value) => setRow(index, { [key]: typeof value === 'function' ? value(row[key]) : value })]
    }
    return [prompt, setPrompt]
  }
  // A positive and a negative caption can legitimately contain the same tag.
  const [targetValue, setTargetValue] = captionField(capTarget)
  const tagInCaption = (tag) => matchTag(targetValue, tag) !== null
  const toggleTag = (tag) => {
    const next = toggleCaptionTag(targetValue, tag, capFocus.current)
    if (!next) return
    capFocus.current = { field: capTarget, start: next.caret, end: next.caret }
    setTargetValue(next.text)
  }
  const trackCaret = (field) => (event) => {
    capFocus.current = { field, start: event.target.selectionStart, end: event.target.selectionEnd }
    setCapTarget(field)
  }

  // ---- Danbooru live search & sync (inside Tag Market) ----
  const dbSearchSeq = React.useRef(0)
  const onSearchDanbooru = React.useCallback(async (q = dbQuery, cat = dbCategory) => {
    const seq = ++dbSearchSeq.current
    setDbBusy('search')
    setError('')
    try {
      const body = await api(
        `/market/danbooru/search?q=${encodeURIComponent(q ?? '')}${cat !== '' ? `&category=${encodeURIComponent(cat)}` : ''}&limit=50`
      )
      if (seq === dbSearchSeq.current) setDbTags(body.tags ?? [])
    } catch (err) {
      if (seq === dbSearchSeq.current) setError(routeError(err))
    } finally {
      if (seq === dbSearchSeq.current) setDbBusy('')
    }
  }, [dbQuery, dbCategory])
  const onSyncDanbooru = async () => {
    setDbBusy('sync')
    setError('')
    try {
      const body = await api('/market/danbooru/sync', { method: 'POST', body: JSON.stringify({ perCategory: 60 }) })
      await loadMarket()
      setMarketMode('local')
      const msg = `${t('danbooruSynced')}（+${body.added ?? body.count ?? 0}）`
      setNotice(msg)
      pushToast(msg, 'ok')
    } catch (err) {
      setError(routeError(err))
      pushToast(routeError(err), 'bad')
    } finally {
      setDbBusy('')
    }
  }
  React.useEffect(() => {
    if (side && marketMode === 'danbooru' && dbTags.length === 0 && dbBusy === '') {
      onSearchDanbooru('', '')
    }
  }, [side, marketMode])

  // ---- per-render artist text ----
  const openArtistText = () => {
    if (styleDetail === null || !(activeStyleId >= 0)) return
    if (artistText === null || artistText.forId !== activeStyleId) {
      setArtistText({
        forId: activeStyleId,
        name: String(styleDetail.name ?? ''),
        positivePrompt: String(styleDetail.positivePrompt ?? ''),
        positiveSuffix: String(styleDetail.positiveSuffix ?? ''),
        negativePrompt: String(styleDetail.negativePrompt ?? ''),
        folderId: String(styleDetail.folderId ?? '')
      })
    }
    setArtEditOpen((open) => !open)
  }
  const refreshStyle = async (id) => {
    await refreshStatus()
    loadArtists(artistQuery, artistGroup, artistFolderRef.current)
    try {
      setStyleDetail(await api(`/artist?id=${id}`))
    } catch {
      /* the status refresh will settle it */
    }
  }
  const onArtistSave = async (asNew) => {
    if (artistText === null) return
    setBusy('artist-save')
    setError('')
    try {
      const name = String(artistText.name ?? '').trim() || String(styleDetail?.name ?? '')
      const body = await api('/artists/user/save', {
        method: 'POST',
        body: JSON.stringify({
          ...(asNew ? {} : { id: activeStyleId }),
          name: asNew && name === String(styleDetail?.name ?? '') ? `${name} · ${t('sideArtCopy')}` : name,
          positivePrompt: artistText.positivePrompt,
          positiveSuffix: artistText.positiveSuffix ?? '',
          negativePrompt: artistText.negativePrompt,
          ...(artistText.folderId !== undefined ? { folderId: artistText.folderId } : {})
        })
      })
      setArtistText(null)
      setArtEditOpen(false)
      if (asNew && Number.isFinite(Number(body.id))) await onPickArtist(Number(body.id))
      await refreshStyle(asNew ? Number(body.id) : activeStyleId)
      setNotice(asNew ? t('sideArtCreated') : t('sideArtSaved'))
    } catch (err) {
      setError(routeError(err))
    } finally {
      setBusy('')
    }
  }
  // Saving and applying are separate commits. An apply failure must not invite
  // the user to create a duplicate by repeating an already successful save.
  const saveExtractedArtist = async (draft, apply) => {
    const body = await api('/artists/user/save', { method: 'POST', body: JSON.stringify(draft) })
    loadArtists(artistQuery, artistGroup, artistFolderRef.current)
    if (!apply) return { applied: false }
    try {
      if (!Number.isInteger(body.id)) throw new Error(t('failed'))
      await refreshStatus(await api('/config', { method: 'POST', body: JSON.stringify({ artistId: body.id }) }))
      return { applied: true }
    } catch (err) {
      return { applied: false, applyError: routeError(err) }
    }
  }
  /** 打开「新建画师串」：给一张空草稿，保存后自动选中它。 */
  const openNewArtist = () => {
    setNewArtistDraft({ name: '', positivePrompt: '', positiveSuffix: '', negativePrompt: '', folderId: artistFolder && artistFolder !== '__unfiled__' ? artistFolder : '' })
    setStylePickerOpen(false)
  }
  /** 保存这张新建草稿；`useNow` 为真时顺手把它设为当前画师串。 */
  const onNewArtistSave = async (useNow) => {
    if (newArtistDraft === null) return
    const name = String(newArtistDraft.name ?? '').trim()
    if (name === '') {
      setError(t('sideArtNameNeeded'))
      return
    }
    if (String(newArtistDraft.positivePrompt ?? '').trim() === '' && String(newArtistDraft.positiveSuffix ?? '').trim() === '') {
      setError(t('sideArtPromptNeeded'))
      return
    }
    setBusy('artist-new')
    setError('')
    try {
      const body = await api('/artists/user/save', {
        method: 'POST',
        body: JSON.stringify({
          name,
          positivePrompt: newArtistDraft.positivePrompt,
          positiveSuffix: newArtistDraft.positiveSuffix ?? '',
          negativePrompt: newArtistDraft.negativePrompt,
          ...(newArtistDraft.folderId ? { folderId: newArtistDraft.folderId } : {})
        })
      })
      setNewArtistDraft(null)
      await loadArtists(artistQuery, artistGroup, artistFolderRef.current)
      if (Number.isFinite(Number(body.id)) && useNow) {
        await onPickArtist(Number(body.id))
        await refreshStyle(Number(body.id))
      }
      setNotice(t('sideArtCreated'))
    } catch (err) {
      setError(routeError(err))
    } finally {
      setBusy('')
    }
  }
  const onArtistCover = async (name) => {        if (!(activeStyleId >= 0)) throw new Error(t('sideArtNone'))
    await api('/artists/user/cover', { method: 'POST', body: JSON.stringify({ id: activeStyleId, from: name }) })
    await refreshStyle(activeStyleId)
    setNotice(t('sideArtCoverDone'))
  }
  const onArtistRevert = async () => {
    setBusy('artist-save')
    setError('')
    try {
      await api('/artists/user/delete', { method: 'POST', body: JSON.stringify({ id: activeStyleId }) })
      setArtistText(null)
      setArtEditOpen(false)
      if (styleDetail?.user) await onPickArtist(-1)
      await refreshStyle(activeStyleId)
      setNotice(styleDetail?.user ? t('sideArtDeleted') : t('sideArtReverted'))
    } catch (err) {
      setError(routeError(err))
    } finally {
      setBusy('')
    }
  }

  // ---- viewer ----
  /** Open the shared viewer on pictures that are not renders (artist previews, character covers). */
  const openPictures = (entries, at) => {
    if (entries.length === 0) return
    openWbViewer({ entries, index: Math.max(0, at), t })
  }
  /** Every artist string that has a preview, so ←/→ browses styles while looking. */
  const openArtistPreview = (id) => {
    const rows = artists.filter((row) => row.hasThumb || row.hasImage || row.hasCover)
    const at = rows.findIndex((row) => row.id === id)
    openPictures(
      rows.map((row) => ({ name: row.name, kind: 'artist', src: `${API}/artist-image?id=${row.id}${row.coverVersion ? `&v=${encodeURIComponent(row.coverVersion)}` : ''}` })),
      at < 0 ? 0 : at
    )
  }
  /** Every character that has a cover, for the same reason. */
  const openCharacterPreview = (id) => {
    const rows = (charDoc?.characters ?? []).filter((row) => row.hasCover)
    const at = rows.findIndex((row) => row.id === id)
    openPictures(
      rows.map((row) => ({ name: row.name, kind: 'character', src: `${API}/character-image?id=${encodeURIComponent(row.id)}&v=${encodeURIComponent(row.coverVersion ?? '')}` })),
      at < 0 ? 0 : at
    )
  }
  const openViewer = async (name, preset) => {
    let files = preset ?? shots
    if (!preset) try {
      const body = await api('/gallery?limit=120&offset=0')
      if (Array.isArray(body.files) && body.files.length > 0) files = body.files
    } catch {
      /* the newest list is enough */
    }
    const index = Math.max(0, files.findIndex((file) => file.name === name))
    openWbViewer({
      entries: files.map((file) => ({ name: file.name, kind: 'gallery', src: `${API}/file?name=${encodeURIComponent(file.name)}` })),
      index,
      t,
      onEdit: (file) => editRender(file),
      onCover: activeStyleId >= 0 ? onArtistCover : null,
      onDelete: (file) => deleteRenders([file]),
      onLoad: (meta, shown) => {
        const request = meta?.request ?? {}
        const current = shown ?? name
        if (request.caption && typeof request.caption === 'object') applyCaption(request.caption)
        else applyCaption({ base: String(request.userPrompt ?? request.prompt ?? ''), baseNegative: '', characters: [] })
        if (typeof request.replaceCharacterKeywords === 'boolean') setReplaceKw(request.replaceCharacterKeywords)
        const seed = (meta?.files ?? []).find((row) => row.name === current)?.seed ?? meta?.files?.[0]?.seed
        if (Number(seed) > 0) setLastSeed(Number(seed))
        // Keep the image's own record too, so 「按原图复现」 is one click away.
        api(`/png-meta?name=${encodeURIComponent(current)}`)
          .then((body) => {
            if (body?.ok === true) setPngMeta({ ...body, name: current, editor: true })
          })
          .catch(() => {})
        setSideNav('create')
        setNotice(t('sideViewerLoaded'))
      }
    })
  }

  // ---- named prompt presets ----
  const applyPresetList = (body) => {
    setPresetData(body.list ?? body)
    const item = presetItemOf(body.list ?? body, presetTab)
    if (item !== null) setPresetEdit({ id: item.id, name: item.name, segments: (item.segments ?? []).map((segment) => ({ ...segment })), builtin: item.builtin === true })
    return item
  }
  const onPresetAction = async (route, payload, note) => {
    setBusy('presets')
    setError('')
    try {
      applyPresetList(await api(route, { method: 'POST', body: JSON.stringify(payload) }))
      if (note !== undefined) setNotice(note)
    } catch (err) {
      setError(routeError(err))
    } finally {
      setBusy('')
    }
  }
  const onPresetSelect = (id) => {
    setPresetPreview(null)
    return onPresetAction('/presets/select', { kind: presetTab, id })
  }
  /** Replace the editor's segment list. */
  const setSegments = (update) =>
    setPresetEdit((prev) => ({ ...prev, segments: typeof update === 'function' ? update(prev.segments) : update }))
  const patchSegment = (index, patch) =>
    setSegments((list) => list.map((segment, at) => (at === index ? { ...segment, ...patch } : segment)))
  const addSegment = (index) =>
    setSegments((list) => [
      ...list.slice(0, index),
      {
        id: `seg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        name: t('sideSegNew'),
        role: 'user',
        enabled: true,
        content: ''
      },
      ...list.slice(index)
    ])
  const moveSegment = (index, delta) =>
    setSegments((list) => {
      const target = index + delta
      if (target < 0 || target >= list.length) return list
      const next = list.slice()
      const [row] = next.splice(index, 1)
      next.splice(target, 0, row)
      return next
    })
  const removeSegment = (index) => setSegments((list) => list.filter((_row, at) => at !== index))

  const onPresetSave = () =>
    onPresetAction(
      '/presets/save',
      { kind: presetTab, id: presetEdit.id, name: presetEdit.name, segments: presetEdit.segments },
      t('saved')
    )
  const onPresetCreate = () => onPresetAction('/presets/create', { kind: presetTab }, t('saved'))
  const onPresetPreview = async () => {
    setBusy('presets')
    setError('')
    try {
      setPresetPreview(await api('/presets/preview', { method: 'POST', body: JSON.stringify({ kind: presetTab }) }))
    } catch (err) {
      setError(routeError(err))
    } finally {
      setBusy('')
    }
  }
  const onPresetDuplicate = () =>
    onPresetAction('/presets/duplicate', { kind: presetTab, fromId: presetEdit.id, name: `${presetEdit.name} 副本` }, t('saved'))
  const onPresetDelete = () => onPresetAction('/presets/delete', { kind: presetTab, id: presetEdit.id }, t('saved'))
  const onPresetReset = () => onPresetAction('/presets/reset', { kind: presetTab })
  const onPresetExport = async () => {
    try {
      const body = await api('/presets/export')
      const blob = new Blob([JSON.stringify(body, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'nai-writer-presets.json'
      document.body.append(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 4000)
    } catch (err) {
      setError(routeError(err))
    }
  }
  const onPresetImportChosen = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setBusy('presets')
    setError('')
    try {
      const document = JSON.parse(await file.text())
      applyPresetList(await api('/presets/import', { method: 'POST', body: JSON.stringify({ document }) }))
      setNotice(t('saved'))
    } catch (err) {
      setError(routeError(err))
    } finally {
      setBusy('')
    }
  }

  // ---- Toast, About/Updater, Session Timeline & Global Shortcuts ----
  const dismissToast = React.useCallback((id) => {
    setToasts((list) => list.filter((item) => item.id !== id))
  }, [])
  const pushToast = React.useCallback((text, tone = 'ok') => {
    const msg = String(text ?? '').trim()
    if (msg === '') return
    const id = (toastSeq.current += 1)
    setToasts((list) => [...list.slice(-3), { id, text: msg, tone }])
    setTimeout(() => setToasts((list) => list.filter((item) => item.id !== id)), 3400)
  }, [])

  const recordTimeline = (body, usedPrompt) => {
    const first = body?.files?.[0]
    if (!first?.name) return
    const now = new Date()
    const pad = (n) => String(n).padStart(2, '0')
    const time = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      fileName: first.name,
      seed: first.seed ?? null,
      size: body?.request?.width && body?.request?.height ? `${body.request.width}×${body.request.height}` : first.size || '',
      prompt: String(usedPrompt ?? ''),
      baseNeg: String(baseNeg ?? ''),
      time
    }
    setTimeline((list) => [entry, ...list.slice(0, 19)])
  }

  const restoreTimelineItem = (item) => {
    if (!item) return
    setPrompt(item.prompt ?? '')
    if (item.baseNeg !== undefined) setBaseNeg(item.baseNeg)
    if (item.seed) setSeedText(String(item.seed))
    pushToast(t('timelineRestored'))
  }

  const loadAbout = React.useCallback(async () => {
    try {
      const info = await api('/about')
      setAbout(info)
      if (info?.update?.job) setUpdateJob(info.update.job)
    } catch {
      /* older host without /about */
    }
  }, [])

  React.useEffect(() => {
    loadAbout()
  }, [loadAbout])

  const onCheckUpdate = React.useCallback(
    async (force = true) => {
      setUpdateChecking(true)
      try {
        const res = await api('/update/check', { method: 'POST', body: JSON.stringify({ force }) })
        if (res?.about) {
          setAbout(res.about)
          setUpdateJob(res.about.update?.job ?? null)
          if (res.about.update?.available) {
            pushToast(`${t('aboutUpdateFoundToast')}: ${res.about.update.latest?.tag || res.about.update.latest?.version}`, 'warn')
          } else if (force) {
            pushToast(t('aboutAlreadyLatestToast'))
          }
        }
      } catch (err) {
        pushToast(err?.message || t('failed'), 'bad')
        loadAbout()
      } finally {
        setUpdateChecking(false)
      }
    },
    [loadAbout, pushToast, t]
  )

  const onApplyUpdate = React.useCallback(async () => {
    setUpdateApplying(true)
    try {
      const res = await api('/update/apply', { method: 'POST', body: JSON.stringify({ mirror: form?.updateMirror }) })
      if (res?.job) setUpdateJob(res.job)
      else if (res?.about) {
        setAbout(res.about)
        setUpdateJob(res.about.update?.job ?? null)
      }
    } catch (err) {
      pushToast(err?.message || t('failed'), 'bad')
      setUpdateApplying(false)
      loadAbout()
    }
  }, [form?.updateMirror, loadAbout, pushToast, t])

  // Poll `/update/status` while an update job is actively downloading/applying.
  const updateJobRunning = updateApplying || ['checking', 'downloading', 'verifying', 'backing-up', 'applying'].includes(updateJob?.status)
  React.useEffect(() => {
    if (!updateJobRunning) return undefined
    let alive = true
    const timer = setInterval(async () => {
      try {
        const res = await api('/update/status')
        if (!alive) return
        if (res?.about) setAbout(res.about)
        if (res?.job) {
          setUpdateJob(res.job)
          if (res.job.status === 'done') {
            setUpdateApplying(false)
            pushToast(t('aboutUpdateDoneToast'))
          } else if (res.job.status === 'error' || res.job.status === 'idle') {
            setUpdateApplying(false)
            if (res.job.status === 'error' && res.job.error) pushToast(res.job.error, 'bad')
          }
        }
      } catch {
        /* transient poll error */
      }
    }, 500)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [updateJobRunning, pushToast, t])

  // Mirror notice into non-blocking ToastStack and clear inline notice.
  React.useEffect(() => {
    if (!side || notice === '') return undefined
    pushToast(notice, 'ok')
    const timer = setTimeout(() => setNotice(''), 3200)
    return () => clearTimeout(timer)
  }, [side, notice, pushToast])

  // Desktop keyboard shortcuts: Ctrl+K (command palette), Ctrl+Z/Y (inpaint undo/redo).
  React.useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const onGlobalKey = (event) => {
      const mod = event.ctrlKey || event.metaKey
      if (mod && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setCmdOpen((v) => !v)
        return
      }
      const tag = String(event.target?.tagName ?? '').toLowerCase()
      const editable = tag === 'input' || tag === 'textarea' || tag === 'select' || event.target?.isContentEditable
      if (mod && !editable && sideNav === 'edit' && editTool === 'inpaint') {
        if (event.key.toLowerCase() === 'z' && !event.shiftKey) {
          event.preventDefault()
          undoMask()
        } else if (event.key.toLowerCase() === 'y' || (event.key.toLowerCase() === 'z' && event.shiftKey)) {
          event.preventDefault()
          redoMask()
        }
      }
    }
    window.addEventListener('keydown', onGlobalKey)
    return () => window.removeEventListener('keydown', onGlobalKey)
  }, [sideNav, editTool])

  const bumpBasePromptWeight = (delta) => {
    const el = basePromptRef.current
    const start = el && Number.isInteger(el.selectionStart) ? el.selectionStart : prompt.length
    const end = el && Number.isInteger(el.selectionEnd) ? el.selectionEnd : start
    const next = adjustSelectionWeight(prompt, start, end, delta)
    if (next === null) return
    setPrompt(next.text)
    if (el) {
      setTimeout(() => {
        el.focus()
        el.setSelectionRange(next.start, next.end)
      }, 0)
    }
  }

  // Memoized derived data (kept before early return to respect Rules of Hooks).
  const { familyPrefixes, familyCounts } = React.useMemo(() => {
    const prefixes = new Set()
    const countsMap = new Map()
    const counts = new Map()
    for (const row of artists) {
      const name = String(row.name ?? '')
      for (let n = 1; n <= Math.min(4, name.length - 1); n += 1) counts.set(name.slice(0, n), (counts.get(name.slice(0, n)) ?? 0) + 1)
    }
    for (const [prefix, count] of counts) {
      if (count < 5) continue
      prefixes.add(prefix)
      countsMap.set(prefix, count)
    }
    return { familyPrefixes: prefixes, familyCounts: countsMap }
  }, [artists])

  // Chat sends a selected gallery file only to a visible, idle workbench.
  const panelRoot = React.useRef(null)
  const [pendingInpaintName, setPendingInpaintName] = React.useState('')
  const panelActionRef = React.useRef(null)
  panelActionRef.current = (action, name) => {
    const root = panelRoot.current
    if (!root?.getClientRects().length || busy) return false
    const scroll = (selector) => requestAnimationFrame(() => root.querySelector(selector)?.scrollIntoView({ block: 'nearest' }))
    if (action === 'inpaint') {
      if (maskDirty) {
        // Non-modal inline confirmation works in both DSH and sandboxed MCP App iframes (no window.confirm).
        setPendingInpaintName(name)
        setSideNav('edit')
        setEditTool('inpaint')
        return true
      }
      setPendingInpaintName('')
      editRender(name)
    } else if (action === 'gallery') {
      setGallerySubTab('history')
      setGalleryFolder('')
      setGallerySel([])
      setGalleryInspectName(name)
      setSideNav('gallery')
      loadGallery(0, false, '')
      // Compact layouts hide the inspector; an older file can also be outside
      // the first page. Open that exact file, not the newest gallery entry.
      if (props.layout === 'side' || window.innerWidth < 920 || !galleryList?.slice(0, 60).some((f) => f.name === name)) {
        openViewer(name, [{ name }, ...(galleryList ?? []).filter((f) => f.name !== name)])
      }
    } else if (action === 'read') {
      const seq = ++readSeq.current
      setBusy('png-read')
      setPngMeta(null)
      setError('')
      setNotice('')
      api('/png-meta?name=' + encodeURIComponent(name)).then((record) => {
        if (seq !== readSeq.current) return
        setPngRead({ ...record, name, seq, autoOpen: true })
        setSideNav('create')
        scroll('.nai-s-reader')
      }).catch((err) => {
        if (seq === readSeq.current) setError(routeError(err))
      }).finally(() => { if (seq === readSeq.current) setBusy('') })
    } else if (action === 'i2i') {
      setBusy('upload')
      fetch(API + '/file?name=' + encodeURIComponent(name)).then(async (res) => {
        if (!res.ok) throw new Error(t('chatMissing'))
        const file = new File([await res.blob()], name, { type: 'image/png' })
        setSideNav('edit')
        setEditTool('i2i')
        await uploadSourceFile(file)
      }).catch((err) => { setError(routeError(err)); setBusy('') })
    } else return false
    return true
  }
  React.useEffect(() => registerPanel((action, name) => panelActionRef.current?.(action, name) ?? false), [])

  // A result App may open its own panel on an explicit user action. Wait
  // for the initial form before handing the action to the registered panel.
  const pendingAction = props.studioAction
  const handled = React.useRef(null)
  React.useEffect(() => {
    if (!form || !pendingAction || handled.current === pendingAction) return
    if (!panelRoot.current?.getClientRects().length) return
    handled.current = pendingAction
    if (!sendToPanel(pendingAction.action, pendingAction.name)) setError(t('chatOpenPanel'))
  }, [pendingAction, form])

  if (form === null) {
    return h('div', { style: { padding: 24, fontSize: 13 } }, error || t('loading'))
  }

  const heavy =
    (Number(form.width) * Number(form.height)) / (832 * 1216) * (Number(form.steps) / 28) > HEAVY_UNITS

  // Unified DESIGN.md picker modals (dark/light isomorphic).
  const sourcePickerModal = h(SourcePickerModal, {
    open: pickerOpen,
    sources,
    sourceName,
    sourceTotal,
    moreLoading,
    onPick: (name) => {
      setSourceName(name)
      setPickerOpen(false)
    },
    onLoadMore: loadMoreSources,
    onClose: () => setPickerOpen(false),
    t
  })
  const galleryPickerModal = h(GalleryPickerModal, {
    open: inpaintPickerOpen,
    shots: inpaintShots,
    selectedName: inpaintSource,
    total: inpaintTotal,
    moreLoading,
    onPick: chooseInpaintImage,
    onLoadMore: loadMoreInpaint,
    onClose: () => setInpaintPickerOpen(false),
    t
  })

  // ======================================================= sidebar layout ==
  // The same state and handlers as the page below, laid out for a narrow
  // column: four tabs (create / edit / library / settings), cards that keep
  // a one-line summary of their values when collapsed, and one save bar for
  // every form field.
  if (side) {
    const credentialOk = status?.tokenSet === true || Number(status?.keySummary?.usableKeyCount ?? 0) > 0
    const keySum = status?.keySummary ?? null
    const dirty = changedFields().length > 0 || Boolean(form.token)
    const sw = Number(status?.width) || 0
    const shh = Number(status?.height) || 0
    const freeBand = sw * shh <= 1048576 && Number(status?.steps ?? 28) <= 28
    const variantCap = Math.max(1, Math.min(8, Number(status?.maxImagesPerCall) || 4))
    const ucNames = [t('uc0'), t('uc1'), t('uc2'), t('uc3'), t('uc4')]
    const onOff = (flag) => (flag ? t('sideOn') : t('sideOff'))

    const btn = (text, onClick, opts = {}) =>
      h(
        'button',
        {
          key: opts.key,
          type: 'button',
          className: 'nai-s-btn',
          'data-kind': opts.kind,
          'data-size': opts.size,
          'aria-pressed': opts.pressed,
          disabled: opts.disabled === true,
          title: opts.title,
          onClick
        },
        text
      )
    const field = (key, title, opts = {}) =>
      h(
        'label',
        { className: `nai-s-field${opts.wide ? ' nai-s-wide' : ''}` },
        h('span', { className: 'nai-s-label' }, title),
        h('input', {
          className: `nai-s-in${opts.mono ? ' nai-s-mono' : ''}`,
          type: opts.type ?? 'text',
          step: opts.step,
          min: opts.min,
          max: opts.max,
          list: opts.list,
          placeholder: opts.placeholder,
          spellCheck: false,
          value: form[key] ?? '',
          onChange: set(key)
        })
      )
    const panelCard = (title, summary, open, ...body) =>
      h(
        'details',
        { className: 'nai-s-card', open: open ? true : undefined },
        h(
          'summary',
          null,
          h('span', { className: 'nai-s-card-title' }, title),
          summary ? h('span', { className: 'nai-s-card-sum nai-s-mono' }, summary) : null
        ),
        h('div', { className: 'nai-s-card-body' }, ...body)
      )
    const switchRow = (name, hint, on, onToggle, isBusy) =>
      h(
        'div',
        { className: 'nai-s-switch' },
        h('div', null, h('div', { className: 'nai-s-switch-name' }, name), hint ? h('p', { className: 'nai-s-hint' }, hint) : null),
        h('button', {
          type: 'button',
          role: 'switch',
          'aria-checked': on ? 'true' : 'false',
          'aria-label': name,
          className: 'nai-s-switch-btn',
          disabled: isBusy,
          onClick: onToggle
        })
      )
    const fileUrl = (name) => `${API}/file?name=${encodeURIComponent(name)}`
    const previewUrl = (name) => `${API}/file?name=${encodeURIComponent(name)}&preview=1`
    const shot = (file, hero) =>
      h(
        'div',
        { key: file.name, className: 'nai-s-shot', 'data-hero': hero ? '1' : undefined, 'data-fresh': freshShotName === file.name ? '1' : undefined },
        h(
          'a',
          {
            href: fileUrl(file.name),
            target: '_blank',
            rel: 'noreferrer',
            title: file.name,
            style: { display: 'block', height: '100%' },
            // A plain click opens the in-app viewer; modified clicks keep the browser's own behaviour.
            onClick: (event) => {
              if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
                event.preventDefault()
                openViewer(file.name)
              }
            }
          },
          h('img', {
            src: previewUrl(file.name),
            alt: file.name,
            loading: 'lazy',
            [IMG_ATTR]: '1',
            'data-nai-name': file.name,
            'data-nai-kind': 'gallery'
          })
        ),
        h(
          'div',
          { className: 'nai-s-shot-act' },
          btn(t('sideEditThis'), () => editRender(file.name), { size: 's' }),
          btn(confirmKey === `shot:${file.name}` ? t('sideConfirmDelete') : '🗑', () => confirmThen(`shot:${file.name}`, () => deleteRenders([file.name]).catch(() => {})), {
            size: 's',
            kind: 'danger',
            title: t('sideDeleteRender'),
            disabled: busy === 'gallery'
          })
        )
      )
    const seg = (value, onPick, options) =>
      h(
        'div',
        { className: 'nai-s-seg', role: 'group' },
        options.map(([key, text]) =>
          h('button', { key, type: 'button', 'aria-pressed': value === key ? 'true' : 'false', onClick: () => onPick(key) }, text)
        )
      )
    const pickBox = (src, name, ...actions) =>
      h(
        'div',
        { className: 'nai-s-pick' },
        h('div', { className: 'nai-s-pick-thumb' }, src ? h('img', { src, alt: '' }) : null),
        h(
          'div',
          { className: 'nai-s-pick-body' },
          h('div', { className: 'nai-s-pick-name' }, name),
          h('div', { className: 'nai-s-row' }, ...actions)
        )
      )
    const promptBox = (rows) =>
      h('textarea', {
        className: 'nai-s-in nai-s-mono',
        rows,
        spellCheck: false,
        value: prompt,
        onChange: (event) => setPrompt(event.target.value)
      })

    // ------------------------------------------------------- style bar --
    // `v` busts the browser cache when a cover is replaced (the archive pictures cache for a day).
    const artistThumb = (id, version) => `${API}/artist-image?id=${id}&thumb=1${version ? `&v=${encodeURIComponent(version)}` : ''}`
    const groups = status?.artistGroups ?? []
    const artistTotal = artistCount || status?.artistCount || 0
    // Entries without a preview get a tinted tile with a short label. A whole
    // archive often shares a naming prefix (every 「梦…」), so that prefix is
    // dropped per group, otherwise all of its tiles would read the same.
    // Naming families inside an archive (「梦…」, 「W.O…」) are memoized above.
    /** A stable tint plus a few characters that tell entries apart. */
    const swatch = (name) => {
      const full = String(name ?? '').trim()
      let hash = 0
      for (const char of full) hash = (hash * 31 + char.codePointAt(0)) >>> 0
      // The family is the run of prefixes that keep (nearly) all of its members:
      // 「W」「W.」「W.O」 → 「W.O」, but 「梦」 → 「梦清线」 narrows to a few, so 「梦」.
      let prefix = ''
      for (let n = 1; n <= Math.min(4, full.length - 1); n += 1) {
        const candidate = full.slice(0, n)
        if (!familyPrefixes.has(candidate)) {
          if (prefix !== '') break
          continue
        }
        if (prefix !== '' && familyCounts.get(candidate) < familyCounts.get(prefix) * 0.8) break
        prefix = candidate
      }
      const rest = full.slice(prefix.length)
      const head = rest.split(/[-－—（(\s/·]/).find((part) => part !== '') ?? rest
      return h('span', { className: 'nai-s-swatch', style: { '--hue': hash % 360 } }, Array.from(head).slice(0, 4).join(''))
    }
    const pickGroup = (group) => {
      setArtistGroup(group)
      loadArtists(artistQuery, group)
    }
    const groupChips = () =>
      groups.length > 1
        ? h(
            'div',
            { className: 'nai-s-chips' },
            h('button', { type: 'button', className: 'nai-s-chip', 'aria-pressed': artistGroup === '' ? 'true' : 'false', onClick: () => pickGroup('') }, t('sideStyleAll'), h('span', { className: 'nai-s-chip-n' }, String(artistTotal))),
            groups.map((row) =>
              h(
                'button',
                {
                  key: row.group,
                  type: 'button',
                  className: 'nai-s-chip',
                  title: row.group,
                  'aria-pressed': artistGroup === row.group ? 'true' : 'false',
                  onClick: () => pickGroup(row.group)
                },
                row.group,
                h('span', { className: 'nai-s-chip-n' }, String(row.count))
              )
            )
          )
        : null
    const styleName = styleDetail?.name ?? status?.artistName ?? ''
    const styleOn = activeStyleId >= 0
    const styleArea = (where) =>
      h(
        'div',
        { className: 'nai-s-style', 'data-open': stylePickerOpen && sideNav === where ? '1' : undefined, 'data-pulse': stylePulse ? '1' : undefined },
        h(
          'div',
          { className: 'nai-s-stylebar', 'data-empty': styleOn ? undefined : '1' },
          h(
            'button',
            {
              type: 'button',
              className: 'nai-s-stylebar-art',
              'aria-label': t('sideStyleChange'),
              onClick: () => setStylePickerOpen((open) => !open)
            },
            styleOn ? (styleDetail?.id === activeStyleId && (styleDetail?.thumb || styleDetail?.image || styleDetail?.hasCover) ? h('img', { src: artistThumb(activeStyleId, styleDetail?.coverVersion), alt: '' }) : swatch(styleName, styleDetail?.group)) : h('span', { className: 'nai-s-swatch', 'data-blank': '1' }, '∅')
          ),
          h(
            'div',
            { className: 'nai-s-stylebar-text' },
            h(
              'span',
              { className: 'nai-s-stylebar-label' },
              `${t('sideStyle')}${styleOn ? ` · #${activeStyleId}` : ''}`,
              styleOn && artistOverride() !== undefined
                ? h('span', { className: 'nai-s-badge', style: { marginLeft: 6 } }, t('sideArtOverrideBadge'))
                : styleOn && (styleDetail?.edited || styleDetail?.user)
                  ? h('span', { className: 'nai-s-badge', style: { marginLeft: 6 } }, styleDetail?.user ? t('sideArtMine') : t('sideArtEdited'))
                  : null
            ),
            h('span', { className: 'nai-s-stylebar-name' }, styleOn ? styleName || `#${activeStyleId}` : t('sideStyleNone')),
            styleOn && styleDetail?.positivePrompt
              ? h('span', { className: 'nai-s-stylebar-tags nai-s-mono', title: styleDetail.positivePrompt }, styleDetail.positivePrompt.replace(/\s+/g, ' '))
              : null
          ),
          h(
            'div',
            { className: 'nai-s-stylebar-acts' },
            styleOn && styleDetail
              ? btn(artEditOpen && sideNav === where ? t('sideArtTextClose') : t('sideArtText'), openArtistText, { kind: 'ghost', size: 's', pressed: artEditOpen && sideNav === where ? 'true' : 'false', title: t('sideArtTextHint') })
              : null,
            styleOn ? btn(t('sideStyleRemove'), () => onPickArtist(-1), { kind: 'ghost', size: 's', disabled: busy === 'artist:-1' }) : null,
            btn(
              stylePickerOpen && sideNav === where ? t('sideStyleClose') : styleOn ? t('sideStyleChange') : t('sideStyleChoose'),
              () => setStylePickerOpen((open) => !open),
              { size: 's', kind: styleOn || (stylePickerOpen && sideNav === where) ? undefined : 'primary', pressed: stylePickerOpen && sideNav === where ? 'true' : 'false' }
            )
          )
        ),
        styleOn && artEditOpen && artistText !== null && sideNav === where
          ? h(
              'div',
              { className: 'nai-s-artedit' },
              h('p', { className: 'nai-s-hint' }, t('sideArtTextHint')),
              h(
                'div',
                { className: artistFolders.length > 0 ? 'nai-s-grid' : undefined },
                h(
                  'label',
                  { className: 'nai-s-field' },
                  h('span', { className: 'nai-s-label' }, t('sideArtName')),
                  h('input', { className: 'nai-s-in', value: artistText.name ?? '', onChange: (event) => setArtistText({ ...artistText, name: event.target.value }) })
                ),
                artistFolders.length > 0
                  ? h(
                      'label',
                      { className: 'nai-s-field' },
                      h('span', { className: 'nai-s-label' }, t('folderAssignLabel')),
                      h(
                        'select',
                        { className: 'nai-s-in', value: artistText.folderId ?? '', onChange: (event) => setArtistText({ ...artistText, folderId: event.target.value }) },
                        h('option', { value: '' }, t('folderUnfiled')),
                        artistFolders.map((f) => h('option', { key: f.id, value: f.id }, f.name))
                      )
                    )
                  : null
              ),
              h(
                'label',
                { className: 'nai-s-field' },
                h('span', { className: 'nai-s-label' }, t('sideArtPositive')),
                h('textarea', { className: 'nai-s-in nai-s-mono', rows: 4, spellCheck: false, value: artistText.positivePrompt, onChange: (event) => setArtistText({ ...artistText, positivePrompt: event.target.value }) })
              ),
              h(
                'label',
                { className: 'nai-s-field' },
                h('span', { className: 'nai-s-label' }, t('sideArtSuffix')),
                h('textarea', { className: 'nai-s-in nai-s-mono', rows: 2, spellCheck: false, placeholder: t('sideArtSuffixPh'), value: artistText.positiveSuffix ?? '', onChange: (event) => setArtistText({ ...artistText, positiveSuffix: event.target.value }) })
              ),
              h(
                'label',
                { className: 'nai-s-field' },
                h('span', { className: 'nai-s-label' }, t('sideArtNegative')),
                h('textarea', { className: 'nai-s-in nai-s-mono', rows: 3, spellCheck: false, value: artistText.negativePrompt, onChange: (event) => setArtistText({ ...artistText, negativePrompt: event.target.value }) })
              ),
              h(
                'div',
                { className: 'nai-s-row' },
                btn(t('sideArtSave'), () => onArtistSave(false), { kind: 'primary', size: 's', disabled: busy === 'artist-save' }),
                btn(t('sideArtSaveNew'), () => onArtistSave(true), { size: 's', disabled: busy === 'artist-save' }),
                shots[0] ? btn(t('sideArtCover'), () => onArtistCover(shots[0].name).catch((err) => setError(routeError(err))), { kind: 'ghost', size: 's', title: t('sideArtCoverHint') }) : null,
                h('span', { className: 'nai-s-sp' }),
                btn(t('sideArtDiscard'), () => {
                  setArtistText(null)
                  setArtEditOpen(false)
                }, { kind: 'ghost', size: 's' }),
                styleDetail?.edited || styleDetail?.user
                  ? btn(
                      confirmKey === `art:${activeStyleId}` ? t('sideConfirmDelete') : styleDetail?.user ? t('sideArtDelete') : t('sideArtRevert'),
                      () => confirmThen(`art:${activeStyleId}`, onArtistRevert),
                      { kind: 'danger', size: 's', disabled: busy === 'artist-save' }
                    )
                  : null
              )
            )
          : null,
        stylePickerOpen && sideNav === where
          ? h(
              'div',
              {
                className: 'nai-s-stylepick',
                onKeyDown: (event) => {
                  if (event.key === 'Escape') setStylePickerOpen(false)
                }
              },
              h('input', {
                ref: styleSearch,
                className: 'nai-s-in',
                placeholder: t('sideStyleSearch'),
                value: artistQuery,
                onChange: (event) => onArtistQuery(event.target.value)
              }),
              h(ArtistGallery, {
                artists,
                activeId: activeStyleId,
                totalCount: artistTotal,
                favoriteCount: artistFavCount,
                folders: artistFolders,
                activeFolder: artistFolder,
                busy,
                compact: true,
                includeNoneCard: true,
                artistThumb,
                onPick: (id) => {
                  onPickArtist(id)
                  if (id >= 0) setStylePickerOpen(false)
                },
                onPreview: openArtistPreview,
                onPromptCollect: (row) => openArtistCollect([row.id], row.name, row.folderId),
                onFolderQuickSelect: (fid) => {
                  setArtistFolder(fid)
                  setArtistSubTab(fid ? 'favorites' : 'all')
                  loadArtists(artistQuery, '', fid, { styleTag: '' })
                },
                onGenerateCover: onGenerateArtistSampleCover,
                t
              }),
              h(
                'div',
                { className: 'nai-s-row' },
                h('span', { className: 'nai-s-hint', style: { flex: 1 } }, `${artistTotal} ${t('sideStyleTotal')} · ${t('sideStyleApplies')}`)
              )
            )
          : null
      )

    // ------------------------------------------------------ batch 3 helpers --
    // An empty reference library is hidden rather than shown as five dead chips;
    // its index card moves to 设置 with a note on how to fill it.
    const hasBooks = (libInfo?.indexed ?? status?.libraries ?? []).some((row) => Number(row?.entries) > 0)
    const elapsed = busySince > 0 ? Math.max(0, Math.round((Date.now() - busySince) / 1000)) : 0
    const estRenderSec = Math.max(8, Math.round(((Number(status?.steps) || 28) / 28) * 11))
    const renderPct =
      renderProgress && renderProgress.received > 0
        ? renderProgress.total > 0
          ? 82 + Math.min(18, Math.round((renderProgress.received / renderProgress.total) * 18))
          : 90
        : Math.max(6, Math.min(82, Math.round(82 * (1 - Math.exp(-(elapsed + 0.5) / (estRenderSec * 0.65))))))
    const renderStageText = String(busy).startsWith('artcover:')
      ? t('artistGenCoverRunning')
      : renderProgress && renderProgress.received > 0
        ? t('renderStageStream')
        : elapsed < 2
          ? t('renderStagePrep')
          : elapsed < 10
            ? t('renderStageSample')
            : elapsed < 25
              ? t('renderStageDetail')
              : t('renderStageQueue')
    const net = status?.network ?? null
    const modelOptions = (Array.isArray(status?.models) && status.models.length > 0 ? status.models : MODEL_FALLBACK).filter(
      (model) => model && model.id && !model.inpaint && !/-inpainting$/.test(model.id)
    )
    const modelKnown = modelOptions.some((model) => model.id === form.model)
    const familyLabel = { v5: 'V5', 'v4.5': 'V4.5', v4: 'V4', v3: 'V3' }
    const modelPicker = () =>
      h(
        'label',
        { className: 'nai-s-field' },
        h('span', { className: 'nai-s-label' }, t('model')),
        h(
          'select',
          {
            className: 'nai-s-in',
            value: modelKnown && !modelCustom ? String(form.model) : '__custom',
            onChange: (event) => {
              if (event.target.value === '__custom') setModelCustom(true)
              else {
                setModelCustom(false)
                setForm((prev) => ({ ...prev, model: event.target.value }))
              }
            }
          },
          [...new Set(modelOptions.map((model) => model.family ?? 'other'))].map((family) =>
            h(
              'optgroup',
              { key: family, label: familyLabel[family] ?? family },
              modelOptions.filter((model) => (model.family ?? 'other') === family).map((model) => h('option', { key: model.id, value: model.id }, model.label ?? model.id))
            )
          ),
          h('option', { value: '__custom' }, t('sideModelCustom'))
        ),
        !modelKnown || modelCustom
          ? h('input', { className: 'nai-s-in nai-s-mono', spellCheck: false, placeholder: 'nai-diffusion-…', value: form.model ?? '', onChange: set('model') })
          : null,
        h('span', { className: 'nai-s-hint' }, t('sideModelHint'))
      )
    const energyText = (energy) =>
      energy === null || energy === undefined
        ? null
        : energy.unavailable
          ? t('sideEnergyEmpty')
          : `${t('sideEnergy')} ${energy.percent ?? '—'}%${energy.refillSeconds === 0 ? ` · ${t('sideEnergyFull')}` : energy.refillSeconds > 0 ? ` · ${fmtDuration(energy.refillSeconds)} ${t('sideEnergyRefill')}` : ''}`
    const balanceRows = Array.isArray(balance?.keys) ? balance.keys : []

    const fmtBytes = (bytes) => {
      const n = Number(bytes) || 0
      return n >= 1073741824 ? `${(n / 1073741824).toFixed(2)} GB` : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`
    }

    // ------------------------------------------------------------ create --
    const charList = charDoc?.characters ?? []
    const charById = new Map(charList.map((row) => [row.id, row]))
    const visionOff = llmInfo?.available === true && llmInfo.vision === false
    const llmLine = llmInfo === null ? '' : llmInfo.available ? `${llmInfo.provider}/${llmInfo.model}` : String(llmInfo.reason ?? '')
    const writing = busy === 'write'
    const sentChars = charRows.filter((row) => String(row.positive).trim() !== '').length
    const renderSize = callSize ?? { width: status?.width, height: status?.height }
    const seedValid = seedText.trim() === '' || (/^\d+$/.test(seedText.trim()) && Number(seedText) > 0 && Number(seedText) <= 4294967295)

    /** A positive/negative textarea pair with Ctrl+↑/↓ weight adjustment and Ctrl+Enter render. */
    const captionPair = (posField, negField, posValue, negValue, onPos, onNeg, rows, posPlaceholder, posRef) =>
      h(
        'div',
        { className: 'nai-s-cap-pair' },
        h('textarea', {
          ref: posRef,
          className: 'nai-s-in nai-s-mono',
          rows,
          spellCheck: false,
          'aria-label': t('sidePositive'),
          placeholder: posPlaceholder ?? t('sidePositive'),
          value: posValue,
          onChange: (event) => {
            onPos(event.target.value)
            trackCaret(posField)(event)
          },
          onFocus: trackCaret(posField),
          onSelect: trackCaret(posField),
          onKeyDown: (event) => {
            const mod = event.ctrlKey || event.metaKey
            if (mod && event.key === 'Enter' && busy !== 'render') {
              event.preventDefault()
              onRender()
            } else if (mod && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
              event.preventDefault()
              const el = event.currentTarget
              const next = adjustSelectionWeight(posValue, el.selectionStart, el.selectionEnd, event.key === 'ArrowUp' ? 0.1 : -0.1)
              if (next !== null) {
                onPos(next.text)
                setTimeout(() => {
                  el.focus()
                  el.setSelectionRange(next.start, next.end)
                }, 0)
              }
            }
          }
        }),
        h('textarea', {
          className: 'nai-s-in nai-s-mono nai-s-neg',
          rows,
          spellCheck: false,
          'aria-label': t('sideNegative'),
          placeholder: t('sideNegative'),
          value: negValue,
          onChange: (event) => {
            onNeg(event.target.value)
            trackCaret(negField)(event)
          },
          onFocus: trackCaret(negField),
          onSelect: trackCaret(negField),
          onKeyDown: (event) => {
            const mod = event.ctrlKey || event.metaKey
            if (mod && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
              event.preventDefault()
              const el = event.currentTarget
              const next = adjustSelectionWeight(negValue, el.selectionStart, el.selectionEnd, event.key === 'ArrowUp' ? 0.1 : -0.1)
              if (next !== null) {
                onNeg(next.text)
                setTimeout(() => {
                  el.focus()
                  el.setSelectionRange(next.start, next.end)
                }, 0)
              }
            }
          }
        })
      )

    /** NovelAI's 5×5 position grid for one character; clicking the chosen cell again means "auto". */
    const positionGrid = (row, index) => {
      const cell = wbCellOf(row.center)
      const pick = (col, r) => setRow(index, { center: cell && cell.col === col && cell.row === r ? null : wbCellPoint(col, r) })
      const onKey = (event) => {
        const moves = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
        if (moves[event.key]) {
          event.preventDefault()
          const from = cell ?? { col: 2, row: 2 }
          const col = Math.min(4, Math.max(0, from.col + moves[event.key][0]))
          const r = Math.min(4, Math.max(0, from.row + moves[event.key][1]))
          setRow(index, { center: wbCellPoint(col, r) })
        } else if (event.key === 'Delete' || event.key === 'Backspace' || event.key === 'Escape') {
          event.preventDefault()
          setRow(index, { center: null })
        }
      }
      return [
        h(
          'div',
          {
            key: 'grid',
            className: 'nai-s-grid5',
            role: 'grid',
            tabIndex: 0,
            'aria-label': `${t('sidePosition')} ${cell ? cell.label : t('sidePosAuto')}`,
            title: t('sidePositionHint'),
            'data-auto': cell ? undefined : '1',
            onKeyDown: onKey
          },
          Array.from({ length: 25 }, (_, n) => {
            const col = n % 5
            const r = Math.floor(n / 5)
            return h('span', {
              key: n,
              'data-on': cell && cell.col === col && cell.row === r ? '1' : undefined,
              'data-mid': col === 2 && r === 2 ? '1' : undefined,
              title: `${'ABCDE'[col]}${r + 1}`,
              onClick: () => pick(col, r)
            })
          })
        ),
        h('span', { key: 'cap', className: 'nai-s-grid5-cap' }, cell ? cell.label : t('sidePosAuto'))
      ]
    }

    /**
     * The one place a character is added to a render: the library first, then
     * an empty row for a character that is not in it. What it adds shows up as
     * a chip under the prompt, so there is no second button to find.
     */
    const characterAdder = () =>
      h(
        'select',
        {
          className: 'nai-s-in nai-s-adder',
          'aria-label': t('sideAddChar'),
          value: '',
          disabled: charRows.length >= WB_MAX_CHARACTERS,
          onChange: (event) => {
            const value = String(event.target.value)
            if (value === '__blank') {
              addRow({ open: true })
              return
            }
            const [id, variant] = value.split('::')
            const character = charById.get(id)
            if (character) addRow({ ...rowFromCharacter(character, variant === undefined ? undefined : Number(variant)), charId: id, open: true })
          }
        },
        h('option', { value: '' }, `＋ ${t('sideAddChar')}`),
        h('option', { value: '__blank' }, t('sideAddCharBlank')),
        (charDoc?.groups ?? []).map((group) =>
          h(
            'optgroup',
            { key: group.id, label: group.name },
            charList
              .filter((row) => row.groupId === group.id)
              .flatMap((row) => [
                h('option', { key: row.id, value: row.id }, row.name),
                ...(row.variableFeatures ?? []).flatMap((variant, at) =>
                  wbPromptTags(variant.prompt) === ''
                    ? []
                    : [h('option', { key: `${row.id}::${at}`, value: `${row.id}::${at}` }, `　${row.name} · ${variant.name || at + 1}`)]
                )
              ])
          )
        )
      )

    const catalog = market?.catalog ?? null
    const marketTargets = [
      ['base', t('sidePositive')], ['baseNeg', t('sideNegative')],
      ...charRows.flatMap((row, i) => {
        const name = row.name || (t('sideCharTok') + ' ' + (i + 1))
        return [[`row:${row.key}:pos`, `${name} · ${t('sidePositive')}`], [`row:${row.key}:neg`, `${name} · ${t('sideNegative')}`]]
      })
    ]

    const activeModel = String(form?.model ?? status?.model ?? '')
    const isV5Model = /^nai-diffusion-5/.test(activeModel)
    const isV45Model = /^nai-diffusion-4-5/.test(activeModel)
    const samplingSummary = `${activeModel.replace(/^nai-diffusion-/, '')} · ${form.width}×${form.height} · ${form.steps} · cfg ${form.scale} · ${String(form.sampler ?? '').replace(/^k_/, '')}${Number(form.cfgRescale) > 0 ? ` · rescale ${form.cfgRescale}` : ''}${form.variety === true ? ' · variety' : ''}${status?.transparentBackground === true && isV5Model ? ` · ${t('sideTransparent')}` : ''}`
    const samplingDock = h(
      'section',
      { className: 'nai-s-sampling-dock' },
      h(
        'div',
        {
          className: 'nai-s-sampling-dock-head',
          role: 'button',
          tabIndex: 0,
          'aria-expanded': samplingOpen ? 'true' : 'false',
          onClick: () => setSamplingOpen((open) => !open),
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              setSamplingOpen((open) => !open)
            }
          }
        },
        h('span', { className: 'nai-s-sampling-dock-title' }, samplingOpen ? '▾' : '▸', ' ', t('sideSampling')),
        h('span', { className: 'nai-s-sampling-dock-meta nai-s-mono', title: samplingSummary }, samplingSummary),
        h('span', { className: 'nai-s-btn', 'data-kind': 'ghost', 'data-size': 's' }, samplingOpen ? t('samplingLess') : t('samplingMore'))
      ),
      h(AspectRatioPicker, {
        width: form.width,
        height: form.height,
        compact: !samplingOpen,
        onPick: onPickAspectRatio,
        t
      }),
      samplingOpen
        ? h(
            'div',
            { className: 'nai-s-sampling-dock-body' },
            modelPicker(),
            h(
              'div',
              { className: 'nai-s-grid' },
              field('width', t('width'), { type: 'number', step: 64, mono: true }),
              field('height', t('height'), { type: 'number', step: 64, mono: true }),
              field('steps', t('steps'), { type: 'number', min: 1, max: 50, mono: true }),
              field('scale', t('scale'), { type: 'number', step: 0.1, mono: true }),
              field('sampler', t('sampler'), { list: 'nai-s-samplers', mono: true }),
              h(
                'label',
                { className: 'nai-s-field' },
                h('span', { className: 'nai-s-label' }, t('ucPreset')),
                h('select', { className: 'nai-s-in', value: String(form.ucPreset ?? 3), onChange: set('ucPreset') }, ucNames.map((name, index) => h('option', { key: index, value: String(index) }, `${index} · ${name}`)))
              ),
              field('cfgRescale', 'CFG Rescale', { type: 'number', min: 0, max: 1, step: 0.01, mono: true }),
              h(
                'label',
                { className: 'nai-s-field' },
                h('span', { className: 'nai-s-label' }, t('sideNoiseSchedule')),
                h(
                  'select',
                  {
                    className: 'nai-s-in',
                    value: isV5Model ? 'karras' : String(form.noiseSchedule ?? 'karras'),
                    disabled: isV5Model,
                    title: isV5Model ? t('sideNoiseV5') : undefined,
                    onChange: set('noiseSchedule')
                  },
                  ['karras', 'native', 'exponential', 'polyexponential'].map((name) => h('option', { key: name, value: name }, name))
                )
              )
            ),
            isV45Model
              ? switchRow('Variety+', t('sideVarietyHint'), form.variety === true, () => setForm((prev) => ({ ...prev, variety: prev.variety !== true })), false)
              : null,
            isV5Model
              ? switchRow(t('sideTransparent'), t('sideTransparentHint'), status?.transparentBackground === true, onToggleTransparent, busy === 'transparent')
              : h('p', { className: 'nai-s-hint' }, t('sideTransparentV5')),
            /^nai-diffusion-3|^nai-diffusion-furry-3/.test(activeModel)
              ? h(
                  'label',
                  { className: 'nai-s-field' },
                  h('span', { className: 'nai-s-label' }, 'SMEA'),
                  h(
                    'select',
                    { className: 'nai-s-in', value: String(form.smea ?? 'off'), onChange: set('smea') },
                    [['off', t('sideOff')], ['smea', 'SMEA'], ['smea_dyn', 'SMEA DYN']].map(([value, text]) => h('option', { key: value, value }, text))
                  ),
                  h('span', { className: 'nai-s-hint' }, t('sideSmeaHint'))
                )
              : null,
            heavy ? h('p', { className: 'nai-s-hint', style: { color: 'var(--warn)' } }, t('heaviest')) : null
          )
        : null
    )

    const createPane = h(
      'div',
      { className: 'nai-s-pane', hidden: sideNav !== 'create' },
      h(
        'div',
        { className: 'nai-s-split nai-s-split-create' },
        h(
          'div',
          { className: 'nai-s-split-left' },
          props.studioChat ?? null,
          styleArea('create'),
          samplingDock,

      // 写提示词: natural language (+ reference image, references, characters) → caption.
      h(
        'div',
        {
          className: 'nai-s-write',
          'data-drop': writeDrop ? '1' : undefined,
          onDragOver: (event) => {
            if ([...(event.dataTransfer?.items ?? [])].some((item) => item.kind === 'file')) {
              event.preventDefault()
              setWriteDrop(true)
            }
          },
          onDragLeave: (event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setWriteDrop(false)
          },
          onDrop: (event) => {
            setWriteDrop(false)
            const file = imageFromTransfer(event.dataTransfer)
            if (file) {
              event.preventDefault()
              takeRefImage(file)
            }
          }
        },
        h('div', { className: 'nai-s-write-head' }, h('span', { style: { flex: 1 } }, t('sideWriteTitle')), llmLine ? h('span', { className: 'nai-s-mono', title: t('sideWriteModel') }, llmLine) : null),
        h('textarea', {
          ref: nlRef,
          'aria-label': t('sideWriteTitle'),
          placeholder: t('sideWritePlaceholder'),
          value: nlText,
          onChange: (event) => setNlText(event.target.value),
          onPaste: (event) => {
            const file = imageFromTransfer(event.clipboardData)
            if (file) {
              event.preventDefault()
              takeRefImage(file)
            }
          },
          onKeyDown: (event) => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !writing) {
              event.preventDefault()
              onWrite()
            }
          }
        }),
        refImage !== null || pickedRefs.length > 0 || pickedChars.length > 0
          ? h(
              'div',
              { className: 'nai-s-attach' },
              refImage !== null
                ? h(
                    'span',
                    { className: 'nai-s-tok', title: refImage.name },
                    h('img', { src: refImage.dataUrl, alt: '' }),
                    h('span', null, t('sideRefImage')),
                    h('button', { type: 'button', 'aria-label': t('sideRemove'), onClick: () => setRefImage(null) }, '×')
                  )
                : null,
              pickedChars.map((id) =>
                h(
                  'span',
                  { key: id, className: 'nai-s-tok', 'data-kind': 'char' },
                  h('span', null, `${t('sideCharTok')} · ${charById.get(id)?.name ?? '?'}`),
                  h('button', { type: 'button', 'aria-label': t('sideRemove'), onClick: () => togglePickedChar(id) }, '×')
                )
              ),
              pickedRefs.map((row) =>
                h(
                  'span',
                  { key: row.key, className: 'nai-s-tok', title: row.content.slice(0, 300) },
                  h('span', null, `${row.library} · ${row.title}`),
                  h('button', { type: 'button', 'aria-label': t('sideRemove'), onClick: () => setPickedRefs((list) => list.filter((item) => item.key !== row.key)) }, '×')
                )
              )
            )
          : null,
        h(
          'div',
          { className: 'nai-s-write-bar' },
          btn(t('sideAttachImage'), () => refFileInput.current?.click(), { kind: 'ghost', size: 's', title: t('sideAttachHint') }),
          btn(busy === 'png-read' ? t('testing') : t('sidePngRead'), () => pngFileInput.current?.click(), {
            kind: 'ghost',
            size: 's',
            title: t('sidePngReadHint'),
            disabled: busy === 'png-read'
          }),
          h('input', {
            ref: pngFileInput,
            type: 'file',
            accept: 'image/png,image/webp,image/jpeg,.png,.webp,.jpg,.jpeg',
            hidden: true,
            onChange: (event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) readPngInto(file)
            }
          }),
          refImage !== null && /\.(png|webp|jpe?g)$/i.test(refImage.name)
            ? btn(t('sidePngReadRef'), async () => {
                try {
                  const blob = await (await fetch(refImage.dataUrl)).blob()
                  const mimeEnd = refImage.dataUrl.indexOf(';')
                  const mime = mimeEnd > 5 ? refImage.dataUrl.slice(5, mimeEnd) : blob.type || 'image/png'
                  await readPngInto(new File([blob], refImage.name, { type: mime }))
                } catch (err) {
                  setError(err?.message || t('failed'))
                }
              }, {
                kind: 'ghost',
                size: 's',
                title: t('sidePngReadHint')
              })
            : null,
          h('input', {
            ref: refFileInput,
            type: 'file',
            accept: 'image/png,image/jpeg,image/webp,image/gif',
            hidden: true,
            onChange: (event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) takeRefImage(file)
            }
          }),
          charList.length > 0
            ? h(
                'select',
                {
                  className: 'nai-s-in nai-s-write-char',
                  'aria-label': t('sideInsertChar'),
                  title: t('sideInsertCharHint'),
                  value: '',
                  onChange: (event) => insertCharKeyword(event.target.value)
                },
                h('option', { value: '' }, `＋ ${t('sideInsertChar')}`),
                (charDoc?.groups ?? []).map((group) =>
                  h(
                    'optgroup',
                    { key: group.id, label: group.name },
                    charList.filter((row) => row.groupId === group.id).map((row) => h('option', { key: row.id, value: row.id }, row.name))
                  )
                )
              )
            : null,
          refImage !== null ? btn(t('sideRefToI2i'), refToImg2Img, { kind: 'ghost', size: 's', disabled: busy === 'upload' }) : null,
          // Per-write switches: the stored settings are the defaults, but a
          // single write can opt into (or out of) them.
          h(
            'label',
            { className: 'nai-s-check-inline', title: t('sideToolCallHint') },
            h('input', {
              type: 'checkbox',
              checked: writeToolCall === null ? status?.writerToolCall === true : writeToolCall,
              disabled: writing,
              onChange: () => setWriteToolCall(!(writeToolCall === null ? status?.writerToolCall === true : writeToolCall))
            }),
            t('sideToolCallShort')
          ),
          h('span', { className: 'nai-s-sp' }),
          writing ? btn(t('sideCancel'), onWriteCancel, { size: 's' }) : null,
          btn(writing ? t('sideWriting') : refImage !== null ? t('sideReverse') : t('sideWrite'), onWrite, {
            kind: 'primary',
            size: 's',
            disabled: writing || llmInfo?.available === false,
            title: refImage !== null ? t('sideReverseHint') : t('sideWriteHint')
          })
        )
      ),
      llmInfo?.available === false
        ? h('p', { className: 'nai-s-hint', style: { color: 'var(--bad)' } }, `${t('sideLlmOff')}：${llmInfo.reason ?? ''}`)
        : refImage !== null && visionOff
          ? h('p', { className: 'nai-s-hint', style: { color: 'var(--warn)' } }, t('sideVisionOff'))
          : null,
      writeFail !== null
        ? h(
            'div',
            { className: 'nai-s-failcard', role: 'alert' },
            h(
              'div',
              { className: 'nai-s-failcard-head' },
              h('strong', null, writeFail.code === 'WRITER_REFUSED' ? t('sideWriteRefused') : t('sideWriteInvalid')),
              h('span', { className: 'nai-s-sp' }),
              writeFail.logId ? btn(t('sideLogOpen'), () => openLogEntry(writeFail.logId), { kind: 'ghost', size: 's' }) : null,
              btn('×', () => setWriteFail(null), { kind: 'ghost', size: 's', title: t('sideRemove') })
            ),
            h('p', { className: 'nai-s-failcard-msg' }, writeFail.message),
            writeFail.code !== 'WRITER_REFUSED' && writeFail.issues.length > 0
              ? h('ul', { className: 'nai-s-failcard-issues' }, writeFail.issues.map((issue, at) => h('li', { key: at }, issue)))
              : null,
            h(
              'p',
              { className: 'nai-s-hint nai-s-mono' },
              [writeFail.route ? `${writeFail.route.provider}/${writeFail.route.model}` : null, writeFail.attempts ? t('sideWriteAttempts').replace('{n}', String(writeFail.attempts)) : null, writeFail.characters.length ? `${t('sideCharTok')} ${writeFail.characters.join('、')}` : null]
                .filter(Boolean)
                .join(' · ')
            ),
            writeFail.raw
              ? h(
                  'details',
                  { className: 'nai-s-failcard-raw' },
                  h('summary', null, `${t('sideWriteRaw')}（${writeFail.raw.length}）`),
                  h('pre', { className: 'nai-s-logjson' }, writeFail.raw.slice(0, 4000)),
                  h('div', null, btn(t('sideCopy'), () => copyTextToClipboard(writeFail.raw).then(() => setNotice(t('sideCopied'))).catch(() => {}), { kind: 'ghost', size: 's' }))
                )
              : null
          )
        : lastWrite !== null
        ? h(
            'details',
            { className: 'nai-s-card' },
            h(
              'summary',
              null,
              h('span', { className: 'nai-s-card-title' }, lastWrite.reverse ? t('sideReverseResult') : t('sideWriteResult')),
              h(
                'span',
                { className: 'nai-s-card-sum nai-s-mono' },
                [lastWrite.matched?.length ? `${t('sideCharTok')} ${lastWrite.matched.join('、')}` : null, lastWrite.attempts > 1 ? `${t('sideAttempts')} ${lastWrite.attempts}` : null, lastWrite.route?.model]
                  .filter(Boolean)
                  .join(' · ')
              )
            ),
            h('div', { className: 'nai-s-card-body' }, h('p', { className: 'nai-s-hint', style: { whiteSpace: 'pre-wrap' } }, lastWrite.analysis || t('sideNoAnalysis')))
          )
        : null,

      // 读图参数: its own block, never typed into 「当前提示词」.
      pngRead !== null
        ? h(
            'div',
            { className: 'nai-s-reader' },
            h(
              'div',
              { className: 'nai-s-reader-head' },
              h('strong', null, t('sidePngReaderTitle')),
              h('span', { className: 'nai-s-reader-file nai-s-mono', title: pngRead.source ?? '' }, pngRead.name),
              h('span', { className: 'nai-s-sp' }),
              btn(t('sidePngToEditor'), loadPngReadIntoEditor, { kind: 'primary', size: 's' }),
              btn(t('artCloseReader'), () => setPngRead(null), { kind: 'ghost', size: 's' })
            ),
            h(
              'div',
              { className: 'nai-s-reader-meta' },
              [
                pngRead.container ? String(pngRead.container).toUpperCase() : null,
                pngRead.model,
                pngRead.params?.width && pngRead.params?.height ? `${pngRead.params.width}×${pngRead.params.height}` : null,
                pngRead.params?.seed !== null && pngRead.params?.seed !== undefined ? `seed ${pngRead.params.seed}` : null,
                pngRead.params?.sampler,
                pngRead.params?.steps !== null && pngRead.params?.steps !== undefined ? `${pngRead.params.steps} steps` : null,
                pngRead.params?.scale !== null && pngRead.params?.scale !== undefined ? `cfg ${pngRead.params.scale}` : null,
                pngRead.params?.cfgRescale ? `rescale ${pngRead.params.cfgRescale}` : null
              ]
                .filter(Boolean)
                .map((text, index) => h('span', { key: index, className: 'nai-s-pill' }, text))
            ),
            String(pngRead.caption?.base ?? '').trim() === '' && (pngRead.caption?.characters ?? []).length === 0
              ? h('p', { className: 'nai-s-hint', style: { margin: 0 } }, t('sidePngReaderEmpty'))
              : String(pngRead.caption?.base ?? '').trim()
                ? h(ArtistExtract, { key: pngRead.seq, source: pngRead.caption.base, filename: pngRead.name, initialOpen: pngRead.autoOpen === true, onSave: saveExtractedArtist, t })
                : null,
            String(pngRead.caption?.baseNegative ?? '').trim() === ''
              ? null
              : h(
                  'label',
                  { className: 'nai-s-reader-field' },
                  h('span', null, t('sideArtNegative')),
                  h('pre', { className: 'nai-s-reader-val' }, String(pngRead.caption.baseNegative))
                ),
            (pngRead.caption?.characters ?? []).map((row, index) =>
              String(row?.positive ?? '').trim() === '' && String(row?.negative ?? '').trim() === ''
                ? null
                : h(
                    'label',
                    { key: index, className: 'nai-s-reader-field' },
                    h('span', null, `${t('sideCharTok')} ${row?.name ?? `#${index + 1}`}`),
                    h(
                      'pre',
                      { className: 'nai-s-reader-val' },
                      [String(row?.positive ?? '').trim(), String(row?.negative ?? '').trim() ? `${t('sideArtNegative')}: ${String(row.negative).trim()}` : '']
                        .filter(Boolean)
                        .join('\n')
                    )
                  )
            ),
            (pngRead.notes ?? []).length > 0
              ? h('p', { className: 'nai-s-hint', style: { margin: 0, color: 'var(--warn)' } }, `${t('sidePngNotes')}：${pngRead.notes.join('；')}`)
              : null,
            h(
              'div',
              { className: 'nai-s-reader-row' },
              Number(pngRead.params?.seed) > 0
                ? btn(t('sidePngUseSeed'), () => setSeedText(String(Number(pngRead.params.seed))), { kind: 'ghost', size: 's' })
                : null,
              pngRead.replay !== null
                ? btn(busy === 'render' ? t('testing') : t('sidePngReplay'), () => onReplay(false, { ...pngRead, editor: false }), {
                    size: 's',
                    title: t('sidePngReplayHint'),
                    disabled: busy === 'render'
                  })
                : null,
              pngRead.replay !== null
                ? btn(t('sidePngReplaySeed'), () => onReplay(true, { ...pngRead, editor: false }), { size: 's', disabled: busy === 'render' })
                : null
            )
          )
        : null,

      // 当前提示词: what 出图 sends.
      h(
        'div',
        { className: 'nai-s-cap' },
        h(
          'div',
          { className: 'nai-s-cap-head' },
          h('strong', null, t('sideCaption')),
          h('span', { className: 'nai-s-sp' }),
          btn(t('sideClear'), onClearCaption, { kind: 'ghost', size: 's' })
        ),
        captionPair('base', 'baseNeg', prompt, baseNeg, setPrompt, setBaseNeg, 4, t('sideScenePlaceholder'), basePromptRef),
        h(PromptTokenBar, { text: prompt, onBumpWeight: bumpBasePromptWeight, t }),
        h(
          'div',
          { className: 'nai-s-charrow' },
          charRows.map((row, index) =>
            h(
              'span',
              { key: row.key, className: 'nai-s-chartag', 'data-open': row.open !== false ? '1' : undefined },
              h(
                'button',
                {
                  type: 'button',
                  className: 'nai-s-chartag-main',
                  'aria-expanded': row.open !== false ? 'true' : 'false',
                  title: t('sideCharTagHint'),
                  onClick: () => setRow(index, { open: row.open === false })
                },
                h('span', { className: 'nai-s-chartag-name' }, row.name || `#${index + 1}`),
                h('span', { className: 'nai-s-chartag-pos' }, wbCellOf(row.center)?.label ?? t('sidePosAuto'))
              ),
              h('button', { type: 'button', className: 'nai-s-chartag-x', 'aria-label': t('sideRemove'), onClick: () => removeRow(index) }, '×')
            )
          ),
          characterAdder()
        ),
        charRows.map((row, index) =>
          row.open === false
            ? null
            : h(
            'div',
            { key: row.key, className: 'nai-s-row-card' },
            ...positionGrid(row, index),
            h(
              'div',
              { className: 'nai-s-row-top' },
              h('span', { className: 'nai-s-row-num' }, `#${index + 1}`),
              h('input', {
                className: 'nai-s-in',
                placeholder: t('sideRowName'),
                value: row.name,
                onChange: (event) => setRow(index, { name: event.target.value })
              }),
              btn('↑', () => moveRow(index, -1), { kind: 'ghost', size: 's', disabled: index === 0, title: t('sideMoveUp') }),
              btn('↓', () => moveRow(index, 1), { kind: 'ghost', size: 's', disabled: index === charRows.length - 1, title: t('sideMoveDown') }),
              btn('×', () => removeRow(index), { kind: 'ghost', size: 's', title: t('sideRemove') })
            ),
            captionPair(
              `row:${row.key}:pos`,
              `row:${row.key}:neg`,
              row.positive,
              row.negative,
              (value) => setRow(index, { positive: value }),
              (value) => setRow(index, { negative: value }),
              3,
              t('sideRowPlaceholder')
            )
          )
        ),
        h(
          'div',
          { className: 'nai-s-row' },
          h('span', { className: 'nai-s-sp' }),
          h(
            'label',
            { className: 'nai-s-check-inline', title: t('sideReplaceKwHint') },
            h('input', { type: 'checkbox', checked: replaceKw, onChange: (event) => setReplaceKw(event.target.checked) }),
            t('sideReplaceKw')
          )
        )
      ),

      // --------------------------------- 视觉参考区（独立卡片，避免与下方出图按钮粘连） --
      isV5Model
        ? h(
            'div',
            { className: 'nai-s-ref-card' },
            h(
              'div',
              { className: 'nai-s-vibe-head' },
              h('span', { className: 'nai-s-vibe-title' }, t('preciseRefTitle')),
              h('span', { className: 'nai-s-sp' }),
              h('span', { className: 'nai-s-hint nai-s-mono' }, preciseRefs.length > 0 ? `×${preciseRefs.length} · +${preciseRefs.length * 5} Anlas` : t('preciseRefEmpty'))
            ),
            h(PreciseRefCard, {
              model: activeModel,
              refs: preciseRefs,
              onChange: setPreciseRefs,
              characters: charList,
              shots,
              savedPresets: preciseRefPresets,
              onSavePreset: onSavePreciseRefPreset,
              onDeletePreset: onDeletePreciseRefPreset,
              compact: true,
              t
            }),
            h('span', { className: 'nai-s-hint' }, t('vibeV5Note'))
          )
        : h(
            'div',
            {
              className: 'nai-s-vibe',
              style: { margin: 0 },
              'data-on': vibes.length > 0 ? '1' : '0',
              'data-drop': vibeDrop ? '1' : undefined,
              onDragOver: (event) => {
                if ([...(event.dataTransfer?.items ?? [])].some((item) => item.kind === 'file')) {
                  event.preventDefault()
                  event.stopPropagation()
                  setVibeDrop(true)
                }
              },
              onDragLeave: (event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) setVibeDrop(false)
              },
              onDrop: (event) => {
                setVibeDrop(false)
                const file = [...(event.dataTransfer?.files ?? [])].find((f) => /^image\//.test(f.type) || /\.naiv4vibe$/i.test(f.name)) ?? null
                if (file) {
                  event.preventDefault()
                  event.stopPropagation()
                  takeVibe(file)
                }
              },
              onPaste: (event) => {
                const file = imageFromTransfer(event.clipboardData)
                if (file) {
                  event.preventDefault()
                  takeVibe(file)
                }
              }
            },
            h(
              'div',
              { className: 'nai-s-vibe-head' },
              h('span', { className: 'nai-s-vibe-title' }, t('vibeTitle')),
              h('span', { className: 'nai-s-sp' }),
              vibes.length > 0 ? h('span', { className: 'nai-s-hint' }, `${vibes.length}/3`) : null,
              btn(t('vibeAdd'), () => vibeFileInput.current?.click(), {
                kind: 'ghost',
                size: 's',
                title: `${t('vibeHint')} · ${t('vibeImportFile')}`,
                disabled: vibes.length >= 3
              })
            ),
            vibes.length === 0
              ? h('span', { className: 'nai-s-hint' }, t('vibeEmpty'))
              : h(
                  'div',
                  { className: 'nai-s-vibe-list' },
                  vibes.map((row) =>
                    h(
                      'span',
                      { key: row.key, className: 'nai-s-tok', title: row.encodedBase64 ? `${row.name} (.naiv4vibe)` : row.name },
                      row.dataUrl ? h('img', { src: row.dataUrl, alt: '' }) : h('span', { className: 'nai-s-mono', style: { padding: '0 4px', fontSize: 10 } }, 'VIBE'),
                      h('button', { type: 'button', 'aria-label': t('sideRemove'), onClick: () => dropVibe(row.key) }, '×')
                    )
                  )
                ),
            vibes.length > 0
              ? h(
                  'div',
                  { className: 'nai-s-vibe-knobs' },
                  h(
                    'label',
                    { className: 'nai-s-vibe-knob', title: t('vibeStrengthHint') },
                    h('span', null, `${t('vibeStrength')} ${vibeStrength.toFixed(2)}`),
                    h('input', {
                      type: 'range',
                      min: 0,
                      max: 1,
                      step: 0.05,
                      value: vibeStrength,
                      onChange: (event) => setVibeStrength(Number(event.target.value))
                    })
                  ),
                  h(
                    'label',
                    { className: 'nai-s-vibe-knob', title: t('vibeInfoHint') },
                    h('span', null, `${t('vibeInfo')} ${vibeInfo.toFixed(2)}`),
                    h('input', {
                      type: 'range',
                      min: 0,
                      max: 1,
                      step: 0.05,
                      value: vibeInfo,
                      onChange: (event) => setVibeInfo(Number(event.target.value))
                    })
                  )
                )
              : null,
            vibes.length > 0 ? h('span', { className: 'nai-s-hint' }, t('vibeNote')) : null,
            h('input', {
              ref: vibeFileInput,
              type: 'file',
              accept: 'image/png,image/jpeg,image/webp,.naiv4vibe,application/json',
              style: { display: 'none' },
              onChange: (event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) takeVibe(file)
              }
            })
          ),

      // 出图动作栏（独立卡片）
      h(
        'div',
        { className: 'nai-s-composer' },
        pngMeta !== null
          ? h(
              'div',
              { className: 'nai-s-composer-bar nai-s-composer-bar-meta', style: { borderTop: 0, flexWrap: 'wrap', gap: 6 } },
              h(
                'span',
                { className: 'nai-s-receipt nai-s-mono', title: pngMeta.source ?? '', style: { flexBasis: '100%' } },
                [
                  pngMeta.name,
                  pngMeta.model,
                  `${pngMeta.params?.width}×${pngMeta.params?.height}`,
                  `seed ${pngMeta.params?.seed}`,
                  pngMeta.params?.sampler,
                  `${pngMeta.params?.steps} steps`,
                  `cfg ${pngMeta.params?.scale}`,
                  `rescale ${pngMeta.params?.cfgRescale}`,
                  pngMeta.params?.skipCfgAboveSigma != null ? 'variety' : null
                ]
                  .filter(Boolean)
                  .join(' · ')
              ),
              (pngMeta.notes ?? []).length > 0
                ? h('span', { className: 'nai-s-hint', style: { flexBasis: '100%', color: 'var(--warn)' } }, `${t('sidePngNotes')}：${pngMeta.notes.join('；')}`)
                : null,
              h('span', { className: 'nai-s-sp' }),
              btn(t('sidePngClear'), () => setPngMeta(null), { kind: 'ghost', size: 's' }),
              btn(t('sidePngReplaySeed'), () => onReplay(true), { size: 's', disabled: busy === 'render' }),
              btn(busy === 'render' ? t('testing') : t('sidePngReplay'), () => onReplay(false), {
                kind: 'primary',
                size: 's',
                title: t('sidePngReplayHint'),
                disabled: busy === 'render' || !seedValid
              })
            )
          : null,
        h(
          'div',
          { className: 'nai-s-composer-bar', style: { borderTop: 0, flexWrap: 'wrap' } },
          h(
            'span',
            { className: 'nai-s-receipt nai-s-mono' },
            `${renderSize.width ?? '—'}×${renderSize.height ?? '—'} · ${status?.steps ?? '—'} steps · cfg ${status?.scale ?? '—'}${sentChars > 0 ? ` · ${sentChars} ${t('sideCharsShort')}` : ''}`
          ),
          h(
            'span',
            { className: 'nai-s-seed' },
            h('input', {
              className: 'nai-s-in nai-s-mono',
              inputMode: 'numeric',
              placeholder: t('sideSeedRandom'),
              'aria-label': t('sideSeed'),
              'aria-invalid': seedValid ? undefined : 'true',
              value: seedText,
              onChange: (event) => setSeedText(event.target.value.replace(/[^\d]/g, ''))
            }),
            lastSeed !== null ? btn('↺', () => setSeedText(String(lastSeed)), { kind: 'ghost', size: 's', title: `${t('sideSeedReuse')} ${lastSeed}` }) : null,
            seedText !== '' ? btn('×', () => setSeedText(''), { kind: 'ghost', size: 's', title: t('sideSeedRandom') }) : null
          ),
          h(
            'select',
            { className: 'nai-s-in', 'aria-label': t('variants'), value: String(variants), onChange: (event) => setVariants(Number(event.target.value)) },
            Array.from({ length: variantCap }, (_, index) => index + 1).map((n) => h('option', { key: n, value: String(n) }, `×${n}`))
          ),
          btn(busy === 'render' ? t('testing') : t('sideRender'), onRender, { kind: 'primary', disabled: busy === 'render' || !seedValid })
        )
      ),
      h(
        'div',
        { className: 'nai-s-pills' },
        credentialOk ? null : h('button', { type: 'button', className: 'nai-s-pill', 'data-tone': 'bad', onClick: () => setSideNav('settings') }, t('sideNoTokenPill')),
        Number(variants) > 1
          ? h('span', { className: 'nai-s-pill', 'data-tone': 'warn' }, t('sideNotFreeVariants'))
          : h('span', { className: 'nai-s-pill', 'data-tone': freeBand && callSize === null ? 'ok' : 'warn' }, freeBand && callSize === null ? t('sideFree') : t('sideNotFree')),
        callSize !== null
          ? h('button', { type: 'button', className: 'nai-s-pill', 'data-tone': 'warn', title: t('sideCallSizeHint'), onClick: () => setCallSize(null) }, `${t('sideCallSize')} ${callSize.width}×${callSize.height} ×`)
          : null,
        replaceKw ? h('span', { className: 'nai-s-pill' }, t('sideReplaceKwOn')) : null,
        status?.transparentBackground === true && /^nai-diffusion-5/.test(String(status?.model))
          ? h('button', { type: 'button', className: 'nai-s-pill', 'data-tone': 'warn', title: t('sideTransparentOffHint'), onClick: onToggleTransparent, disabled: busy === 'transparent' }, `${t('sideTransparent')} ×`)
          : null,
        artistOverride() !== undefined ? h('span', { className: 'nai-s-pill', 'data-tone': 'warn' }, t('sideArtOverrideOn')) : null,
        preciseRefs.length > 0
          ? h('span', { className: 'nai-s-pill', 'data-tone': 'warn' }, `${t('preciseRefPill')} ×${preciseRefs.length} (+${preciseRefs.length * 5} Anlas)`)
          : null
      ),
      isV45Model
        ? panelCard(
            t('preciseRefTitle'),
            preciseRefs.length > 0 ? `×${preciseRefs.length} · +${preciseRefs.length * 5} Anlas` : t('preciseRefEmpty'),
            false,
            h(PreciseRefCard, {
              model: activeModel,
              refs: preciseRefs,
              onChange: setPreciseRefs,
              characters: charList,
              shots,
              savedPresets: preciseRefPresets,
              onSavePreset: onSavePreciseRefPreset,
              onDeletePreset: onDeletePreciseRefPreset,
              t
            })
          )
        : null,
      panelCard(
        t('sideMarket'),
        marketMode === 'danbooru'
          ? `Danbooru · ${dbTags.length}`
          : catalog
            ? `${catalog.entries?.length ?? 0} ${t('sideMarketTags')}`
            : t('sideMarketNone'),
        false,
        h(
          'div',
          { className: 'nai-s-row nai-s-market-mode' },
          seg(marketMode, setMarketMode, [
            ['local', t('danbooruLocalTab')],
            ['danbooru', t('danbooruOnlineTab')]
          ]),
          h('span', { className: 'nai-s-sp' }),
          btn(dbBusy === 'sync' ? t('danbooruSyncing') : t('danbooruSyncBtn'), onSyncDanbooru, {
            size: 's',
            kind: 'ghost',
            disabled: dbBusy !== ''
          })
        ),
        h('label', { className: 'nai-s-row nai-s-market-target' },
          h('span', null, t('sideMarketTarget')),
          h('select', { className: 'nai-s-in', value: capTarget, onChange: (event) => selectCaption(event.target.value) },
            marketTargets.map(([field, label]) => h('option', { key: field, value: field }, label)))
        ),
        marketMode === 'danbooru'
          ? h(
              'div',
              { className: 'nai-s-market' },
              h(
                'form',
                {
                  className: 'nai-s-row',
                  onSubmit: (event) => {
                    event.preventDefault()
                    if (!dbBusy) onSearchDanbooru(dbQuery, dbCategory)
                  }
                },
                h('input', {
                  className: 'nai-s-in',
                  style: { flex: 1, width: 'auto' },
                  type: 'search',
                  'aria-label': t('danbooruSearchPh'),
                  placeholder: t('danbooruSearchPh'),
                  value: dbQuery,
                  onChange: (event) => setDbQuery(event.target.value)
                }),
                h(
                  'button',
                  { type: 'submit', className: 'nai-s-btn', 'data-kind': 'primary', 'data-size': 's', disabled: dbBusy !== '' },
                  dbBusy === 'search' ? t('sideSearching') : t('sideSearch')
                )
              ),
              h(
                'div',
                { className: 'nai-s-market-tabs', role: 'group' },
                [
                  ['', t('danbooruCatAll')],
                  ['0', t('danbooruCat0')],
                  ['4', t('danbooruCat4')],
                  ['3', t('danbooruCat3')],
                  ['1', t('danbooruCat1')],
                  ['5', t('danbooruCat5')]
                ].map(([catVal, catLabel]) =>
                  h(
                    'button',
                    {
                      key: catVal || 'all',
                      type: 'button',
                      className: 'nai-s-chip',
                      'aria-pressed': dbCategory === catVal ? 'true' : 'false',
                      disabled: dbBusy === 'sync',
                      onClick: () => {
                        setDbCategory(catVal)
                        onSearchDanbooru(dbQuery, catVal)
                      }
                    },
                    catLabel
                  )
                )
              ),
              dbTags.length === 0
                ? h('div', { className: 'nai-s-empty' }, dbBusy === 'search' ? t('sideSearching') : t('sideNoHits'))
                : h(
                    'div',
                    { className: 'nai-s-market-grid' },
                    dbTags.map((row) => {
                      const countText = row.postCount >= 1000 ? `${(row.postCount / 1000).toFixed(row.postCount >= 10000 ? 0 : 1)}k` : String(row.postCount)
                      return h(
                        'button',
                        {
                          key: `${row.id}-${row.rawName}`,
                          type: 'button',
                          className: 'nai-s-tag',
                          title: `${row.categoryLabel} · ${row.rawName} (${row.postCount} posts)`,
                          'aria-pressed': tagInCaption(row.tag) ? 'true' : 'false',
                          onMouseDown: (event) => event.preventDefault(),
                          onClick: () => toggleTag(row.tag)
                        },
                        h('b', null, row.tag, h('span', { className: 'nai-s-db-count' }, countText)),
                        h('i', null, row.categoryLabel)
                      )
                    })
                  ),
              h('p', { className: 'nai-s-hint' }, t('danbooruHint'))
            )
          : catalog === null
          ? h('p', { className: 'nai-s-hint' }, market?.error ?? t('sideMarketEmpty'))
          : h(LocalTagMarket, { catalog, marketPath, setMarketPath, marketLib, setMarketLib,
              marketQuery, setMarketQuery, tagInCaption, toggleTag, t }),
        h(
          'div',
          { className: 'nai-s-row' },
          btn(busy === 'market' ? t('sideImporting') : t('sideImport'), () => marketImportInput.current?.click(), { size: 's', disabled: busy === 'market', title: t('sideSmartImportHint') }),
          catalog ? h('a', { className: 'nai-s-btn', 'data-size': 's', href: `${API}/market/export`, download: 'nai-tag-market.json' }, t('sideExport')) : null,
          h('input', { ref: marketImportInput, type: 'file', accept: 'application/json,.json', multiple: true, hidden: true, onChange: onMarketImport })
        )
      )
        ),
        // ---- Desktop Studio Right Column (sticky preview, timeline & sampling params) ----
        h(
          'div',
          { className: 'nai-s-split-right' },
          h('div', { className: 'nai-s-sect', style: { marginTop: 0, paddingTop: 0, borderTop: 0 } }, h('span', { className: 'nai-s-sp' }, t('sideLatest')), btn(t('refresh'), refresh, { kind: 'ghost', size: 's' })),
          rendering && (busy === 'render' || String(busy).startsWith('artcover:'))
            ? h(
                'div',
                {
                  className: 'nai-s-render-canvas',
                  style: { aspectRatio: `${Number(renderSize.width) || 832} / ${Number(renderSize.height) || 1216}` }
                },
                h(
                  'svg',
                  { className: 'nai-s-ldr-ring', viewBox: '0 0 40 40', 'aria-hidden': 'true' },
                  h('circle', { className: 'nai-s-ldr-track', cx: 20, cy: 20, r: 16 }),
                  h('circle', { className: 'nai-s-ldr-car', cx: 20, cy: 20, r: 16 })
                ),
                h('div', { className: 'nai-s-render-stage' }, renderStageText),
                h(
                  'div',
                  { className: 'nai-s-render-prog' },
                  h('div', { className: 'nai-s-render-bar' }, h('span', { style: { width: `${renderPct}%` } })),
                  h(
                    'div',
                    { className: 'nai-s-render-meta nai-s-mono' },
                    h('span', null, `${renderPct}%`),
                    h('span', null, `${renderSize.width ?? 832}×${renderSize.height ?? 1216} · ${elapsed}s`)
                  )
                ),
                btn(t('sideCancel'), onCancelRender, { kind: 'ghost', size: 's' })
              )
            : shots.length === 0
              ? h('div', { className: 'nai-s-empty' }, t('sideGalleryEmpty'))
              : shot(shots[0], true),
          shots.length > 1 ? h('div', { className: 'nai-s-shots' }, shots.slice(1, 13).map((file) => shot(file, false))) : null,
          h(SessionTimeline, {
            items: timeline,
            currentPrompt: prompt,
            onRestore: restoreTimelineItem,
            onView: (name) => openViewer(name),
            onClear: () => setTimeline([]),
            t
          }),
          panelCard(
            t('sideExtras'),
            [status?.header ? `+ ${status.header}` : t('sideNoHeader'), `${t('quality')} ${onOff(status?.qualityToggle === true)}`, `UC ${String(status?.negativePrompt ?? '').length}`].join(' · '),
            false,
            field('header', t('header'), { mono: true, placeholder: 'fur dataset' }),
            h('p', { className: 'nai-s-hint' }, t('headerHint')),
            switchRow(t('quality'), t('qualityHint'), status?.qualityToggle === true, onToggleQuality, busy === 'quality'),
            h(
              'label',
              { className: 'nai-s-field' },
              h('span', { className: 'nai-s-label' }, t('negative')),
              h('textarea', { className: 'nai-s-in nai-s-mono', rows: 4, spellCheck: false, value: form.negativePrompt ?? '', onChange: set('negativePrompt') })
            )
          )
        )
      )
    )

    // -------------------------------------------------------------- edit --
    const editPane = h(
      'div',
      { className: 'nai-s-pane', hidden: sideNav !== 'edit' },
      seg(editTool, setEditTool, [
        ['i2i', t('i2iTitle')],
        ['inpaint', t('sideInpaint')],
        ['director', t('sideDirector')]
      ]),
      editTool === 'director' ? null : styleArea('edit'),
      editTool === 'director'
        ? null
        : h('label', { className: 'nai-s-field' }, h('span', { className: 'nai-s-label' }, t('sideSharedPrompt')), promptBox(3)),
      editTool !== 'director' && (isV5Model || isV45Model)
        ? panelCard(
            t('preciseRefSharedTitle'),
            preciseRefs.length > 0 ? `×${preciseRefs.length} · +${preciseRefs.length * 5} Anlas` : t('preciseRefEmpty'),
            preciseRefs.length > 0,
            h(PreciseRefCard, {
              model: activeModel,
              refs: preciseRefs,
              onChange: setPreciseRefs,
              characters: charList,
              shots,
              savedPresets: preciseRefPresets,
              onSavePreset: onSavePreciseRefPreset,
              onDeletePreset: onDeletePreciseRefPreset,
              compact: true,
              t
            })
          )
        : null,
      editTool !== 'director' && sentChars > 0 ? h('p', { className: 'nai-s-hint' }, `${t('sideEditWithChars')} ${sentChars}`) : null,
      // image-to-image
      h(
        'div',
        { className: 'nai-s-stack', hidden: editTool !== 'i2i' },
        pickBox(
          sourceName ? `${API}/source-file?name=${encodeURIComponent(sourceName)}` : '',
          sourceName || t('i2iNoPick'),
          btn(sourceName ? t('i2iPickChange') : t('i2iPick'), () => setPickerOpen(true), { size: 's' }),
          btn(busy === 'upload' ? t('i2iUploading') : t('i2iUpload'), onPickFile, { size: 's', disabled: busy === 'upload' }),
          sourceName ? btn(t('i2iRelease'), () => setSourceName(''), { size: 's', kind: 'ghost' }) : null
        ),
        h(
          'div',
          { className: 'nai-s-grid' },
          h(
            'label',
            { className: 'nai-s-field' },
            h('span', { className: 'nai-s-label' }, `strength ${strength}`),
            h('input', {
              className: 'nai-s-range',
              type: 'range',
              min: 0.01,
              max: 0.99,
              step: 0.01,
              value: strength,
              onChange: (event) => setStrength(event.target.value)
            })
          ),
          h(
            'label',
            { className: 'nai-s-field' },
            h('span', { className: 'nai-s-label' }, `noise ${noise}`),
            h('input', {
              className: 'nai-s-range',
              type: 'range',
              min: 0,
              max: 0.99,
              step: 0.01,
              value: noise,
              onChange: (event) => setNoise(event.target.value)
            })
          ),
          h(
            'label',
            { className: 'nai-s-field' },
            h('span', { className: 'nai-s-label' }, t('width')),
            h('input', {
              className: 'nai-s-in nai-s-mono',
              type: 'number',
              step: 64,
              value: i2iWidth === '' ? (status?.width ?? '') : i2iWidth,
              onChange: (event) => setI2iWidth(event.target.value)
            })
          ),
          h(
            'label',
            { className: 'nai-s-field' },
            h('span', { className: 'nai-s-label' }, t('height')),
            h('input', {
              className: 'nai-s-in nai-s-mono',
              type: 'number',
              step: 64,
              value: i2iHeight === '' ? (status?.height ?? '') : i2iHeight,
              onChange: (event) => setI2iHeight(event.target.value)
            })
          )
        ),
        h(
          'div',
          { className: 'nai-s-row' },
          btn(busy === 'i2i' ? t('i2iRunning') : t('i2iRun'), onImg2Img, { kind: 'primary', disabled: busy === 'i2i' || sourceName === '' }),
          h('span', { className: 'nai-s-sp' }),
          btn(t('i2iRefresh'), loadSources, { kind: 'ghost', size: 's', disabled: busy === 'sources' })
        ),
        h('p', { className: 'nai-s-hint' }, t('sideI2iHint')),
        h('div', { className: 'nai-s-path' }, `${t('i2iSourceDir')}: ${status?.sourceDir ?? ''}`)
      ),
      // inpaint and director share the picked render
      editTool === 'i2i'
        ? null
        : pickBox(
            inpaintSource ? fileUrl(inpaintSource) : '',
            inpaintSource ? `${inpaintSource}${inpaintWidth ? ` · ${inpaintWidth}×${inpaintHeight}` : ''}` : t('sideNoRenderPicked'),
            btn(inpaintSource ? t('inpaintPickChange') : t('inpaintPick'), openInpaintPicker, { size: 's' })
          ),
      h(
        'div',
        { className: 'nai-s-stack', hidden: editTool !== 'inpaint' },
        h('p', { className: 'nai-s-hint' }, t('sideInpaintHint')),
        h(
          'div',
          { className: 'nai-s-grid' },
          h(
            'label',
            { className: 'nai-s-field' },
            h('span', { className: 'nai-s-label' }, `${t('inpaintBrush')} ${brush}`),
            h('input', { className: 'nai-s-range', type: 'range', min: 4, max: 120, step: 2, value: brush, onChange: (event) => setBrush(event.target.value) })
          ),
          h(
            'label',
            { className: 'nai-s-field' },
            h('span', { className: 'nai-s-label' }, `${t('inpaintStrength')} ${inpaintStrength}`),
            h('input', {
              className: 'nai-s-range',
              type: 'range',
              min: 0,
              max: 1,
              step: 0.05,
              value: inpaintStrength,
              onChange: (event) => setInpaintStrength(event.target.value)
            })
          )
        ),
        h(
          'div',
          { className: 'nai-s-row' },
          btn(eraseMode ? t('inpaintEraseOn') : t('inpaintErase'), () => setEraseMode((value) => !value), { size: 's', pressed: eraseMode ? 'true' : 'false' }),
          btn(`${t('inpaintUndo')}`, undoMask, { size: 's', kind: 'ghost', disabled: maskUndoRef.current.length === 0, title: 'Ctrl+Z' }),
          btn(`${t('inpaintRedo')}`, redoMask, { size: 's', kind: 'ghost', disabled: maskRedoRef.current.length === 0, title: 'Ctrl+Y' }),
          btn(t('inpaintClear'), clearMask, { size: 's', kind: 'ghost' }),
          h(
            'div',
            { className: 'nai-s-seg', role: 'group', style: { width: 108 } },
            [1, 1.5, 2].map((z) =>
              h('button', { key: z, type: 'button', 'aria-pressed': maskZoom === z ? 'true' : 'false', onClick: () => setMaskZoom(z) }, `${z}×`)
            )
          ),
          h('span', { className: 'nai-s-sp' }),
          btn(busy === 'inpaint' ? t('inpaintRunning') : t('inpaintRun'), onInpaint, { kind: 'primary', disabled: busy === 'inpaint' || inpaintSource === '' })
        ),
        h(
          'div',
          { className: 'nai-s-canvas-viewport', hidden: inpaintSource === '' },
          h(
            'div',
            {
              className: 'nai-s-canvas',
              style: {
                '--ar': Number(inpaintWidth) > 0 && Number(inpaintHeight) > 0 ? Number(inpaintWidth) / Number(inpaintHeight) : 0.684,
                transform: maskZoom !== 1 ? `scale(${maskZoom})` : undefined
              }
            },
            h('canvas', { ref: baseCanvas }),
            h('canvas', {
              ref: maskCanvas,
              onPointerDown: onMaskDown,
              onPointerMove: onMaskMove,
              onPointerUp: onMaskUp,
              onPointerCancel: onMaskUp,
              onPointerLeave: () => {
                onMaskUp()
                setBrushCursor(null)
              }
            }),
            brushCursor
              ? h('span', {
                  className: 'nai-s-brush-ring',
                  'data-erase': eraseMode ? '1' : undefined,
                  style: { left: brushCursor.x, top: brushCursor.y, width: brushCursor.size, height: brushCursor.size }
                })
              : null
          )
        )
      ),
      comparePair
        ? h(CompareSlider, {
            beforeSrc: comparePair.beforeSrc,
            afterSrc: comparePair.afterSrc,
            beforeLabel: comparePair.beforeLabel,
            afterLabel: comparePair.afterLabel,
            onOpenViewer: comparePair.afterName ? () => openViewer(comparePair.afterName) : undefined,
            onDismiss: () => setComparePair(null),
            t
          })
        : null,
      h(
        'div',
        { className: 'nai-s-stack', hidden: editTool !== 'director' },
        h('p', { className: 'nai-s-hint' }, t('directorHint')),
        h(
          'div',
          { className: 'nai-s-grid' },
          h(
            'label',
            { className: 'nai-s-field' },
            h('span', { className: 'nai-s-label' }, t('directorTool')),
            h(
              'select',
              { className: 'nai-s-in', value: directorType, onChange: (event) => setDirectorType(event.target.value) },
              [
                ['lineart', t('directorLineart')],
                ['sketch', t('directorSketch')],
                ['colorize', t('directorColorize')],
                ['emotion', t('directorEmotionTool')],
                ['declutter', t('directorDeclutter')]
              ].map(([value, text]) => h('option', { key: value, value }, text))
            )
          ),
          directorType === 'emotion'
            ? h(
                'label',
                { className: 'nai-s-field' },
                h('span', { className: 'nai-s-label' }, t('directorEmotion')),
                h('input', {
                  className: 'nai-s-in nai-s-mono',
                  placeholder: 'happy / sad / angry',
                  value: directorEmotion,
                  onChange: (event) => setDirectorEmotion(event.target.value)
                })
              )
            : null
        ),
        h(
          'div',
          null,
          btn(busy === 'director' ? t('directorRunning') : t('directorRun'), onDirector, { kind: 'primary', disabled: busy === 'director' || inpaintSource === '' })
        )
      )
    )

    // ----------------------------------------------------------- library --
    const indexedRows = libInfo?.indexed ?? (status?.libraries ?? []).filter((row) => row.entries > 0)
    const indexedMap = new Map(indexedRows.filter((row) => row.entries > 0).map((row) => [row.library, row.entries]))
    const knownLibs = libInfo?.known ?? (status?.libraries ?? []).map((row) => row.library)
    const rosterTag = (content) => {
      const line = String(content ?? '').split('\n').find((row) => /^\s*-\s*[^:：]+[:：]/.test(row))
      if (!line) return ''
      return line.replace(/^\s*-\s*[^:：]+[:：]\s*/, '').trim()
    }
    const libViewShown = libView === 'chars' ? 'chars' : 'artists'
    /** The reference-library index card (Agent background index): lives in Settings. */
    const indexCard = () =>
      panelCard(
        t('sideIndexCard'),
        indexedMap.size > 0 ? `${indexedMap.size}/${knownLibs.length}` : t('sideNotIndexed'),
        false,
        hasBooks ? null : h('p', { className: 'nai-s-hint', style: { color: 'var(--ink2)' } }, t('sideBooksEmptyHint')),
        field('librarySourceDir', t('librarySourceDir'), { mono: true }),
        field('libraryDir', t('libraryDir'), { mono: true }),
        h('p', { className: 'nai-s-hint' }, t('sideIndexHint')),
        h(
          'div',
          { className: 'nai-s-row' },
          btn(busy === 'reindex' ? t('sideReindexing') : t('sideReindex'), onReindex, { kind: 'primary', disabled: busy === 'reindex' }),
          btn(busy === 'market' ? t('sideImporting') : t('sideSmartImport'), () => smartImportInput.current?.click(), { size: 's', disabled: busy === 'market', title: t('sideSmartImportHint') }),
          h('input', { ref: smartImportInput, type: 'file', accept: 'application/json,.json', multiple: true, hidden: true, onChange: onMarketImport })
        )
      )
    const charEditorCard =
      charEdit !== null
        ? h(
            'div',
            { ref: charEditorRef, className: charEdit.id ? 'nai-s-editor nai-s-char-inline-edit' : 'nai-s-editor' },
            h('div', { className: 'nai-s-editor-title' }, charEdit.id ? t('sideCharEdit') : t('sideCharNew'), charEdit.notes ? h('span', { className: 'nai-s-badge' }, t('sideDnaDraft')) : null),
            charEdit.notes ? h('p', { className: 'nai-s-hint' }, charEdit.notes) : null,
            charEdit.id
              ? (() => {
                  const saved = (charDoc?.characters ?? []).find((row) => row.id === charEdit.id) ?? charEdit
                  const variants = (saved.variableFeatures ?? []).map((variant, at) => ({ variant, at })).filter(({ variant }) => wbPromptTags(variant.prompt) !== '')
                  return h(
                    'div',
                    { className: 'nai-s-cover' },
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'nai-s-cover-art',
                        'aria-label': saved.hasCover ? t('sideCharPreview') : t('sideCharRef'),
                        onClick: saved.hasCover ? () => openCharacterPreview(saved.id) : undefined,
                        disabled: !saved.hasCover
                      },
                      saved.hasCover
                        ? h('img', { src: `${API}/character-image?id=${encodeURIComponent(saved.id)}&v=${encodeURIComponent(saved.coverVersion ?? '')}`, alt: '' })
                        : h('span', { className: 'nai-s-swatch', 'data-blank': '1' }, t('sideCharRefNone')),
                      saved.hasCover
                        ? [
                            h('span', { key: 'scrim', className: 'nai-s-cover-scrim' }),
                            h(
                              'span',
                              { key: 'text', className: 'nai-s-cover-text' },
                              h('span', { className: 'nai-s-cover-title' }, saved.name),
                              h('span', { className: 'nai-s-cover-sub' }, [wbPromptTags(saved.fixedFeatures).slice(0, 60) || null, saved.coverVersion ? new Date(saved.coverVersion).toLocaleDateString() : null].filter(Boolean).join(' · '))
                            ),
                            h('span', { key: 'zoom', className: 'nai-s-cover-zoom' }, '⤢')
                          ]
                        : null
                    ),
                    h(
                      'div',
                      { className: 'nai-s-cover-body' },
                      h(
                        'div',
                        { className: 'nai-s-row' },
                        variants.length > 0
                          ? h(
                              'select',
                              { className: 'nai-s-in', style: { width: 'auto', maxWidth: '52%', height: 26 }, value: charRefVariant, onChange: (event) => setCharRefVariant(event.target.value) },
                              h('option', { value: '' }, t('sideCharRefVariantNone')),
                              variants.map(({ variant, at }) => h('option', { key: at, value: String(at) }, variant.name || `#${at + 1}`))
                            )
                          : null,
                        h(
                          'label',
                          { className: 'nai-s-check-inline' },
                          h('input', { type: 'checkbox', checked: charRefArtist, onChange: (event) => setCharRefArtist(event.target.checked) }),
                          t('sideCharRefArtist')
                        )
                      ),
                      h(
                        'div',
                        { className: 'nai-s-row' },
                        btn(busy === `charprev:${saved.id}` ? `${t('sideCharRefRunning')} ${elapsed}s` : t('sideCharRefGen'), () => onCharPreview(saved.id, { variant: charRefVariant, useArtist: charRefArtist }), {
                          kind: 'primary',
                          size: 's',
                          disabled: busy !== ''
                        }),
                        shots[0] ? btn(t('sideCharRefLatest'), () => charCall('/characters/cover', { id: saved.id, from: shots[0].name }), { kind: 'ghost', size: 's' }) : null,
                        saved.hasCover ? btn(t('sideCharRefRemove'), () => charCall('/characters/cover/delete', { id: saved.id }), { kind: 'ghost', size: 's' }) : null
                      ),
                      h('p', { className: 'nai-s-hint' }, t('sideCharRefHint'))
                    )
                  )
                })()
              : null,
            h(
              'div',
              { className: 'nai-s-grid' },
              h('label', { className: 'nai-s-field' }, h('span', { className: 'nai-s-label' }, t('sideCharName')), h('input', { className: 'nai-s-in', value: charEdit.name, onChange: (event) => setCharEdit({ ...charEdit, name: event.target.value }) })),
              h(
                'label',
                { className: 'nai-s-field' },
                h('span', { className: 'nai-s-label' }, t('sideCharGroup')),
                h('select', { className: 'nai-s-in', value: charEdit.groupId, onChange: (event) => setCharEdit({ ...charEdit, groupId: event.target.value }) }, (charDoc?.groups ?? []).map((group) => h('option', { key: group.id, value: group.id }, group.name)))
              )
            ),
            h(
              'label',
              { className: 'nai-s-field' },
              h('span', { className: 'nai-s-label' }, t('sideCharKeywords')),
              h('input', { className: 'nai-s-in', placeholder: 'miku, 初音, /hatsune\\s*miku/i', value: charEdit.keywordsText, onChange: (event) => setCharEdit({ ...charEdit, keywordsText: event.target.value }) }),
              h('span', { className: 'nai-s-hint' }, t('sideCharKeywordsHint'))
            ),
            h(
              'label',
              { className: 'nai-s-field' },
              h('span', { className: 'nai-s-label' }, t('sideCharDna')),
              h('textarea', { className: 'nai-s-in nai-s-mono', rows: 4, spellCheck: false, value: charEdit.fixedFeatures, onChange: (event) => setCharEdit({ ...charEdit, fixedFeatures: event.target.value }) }),
              h('span', { className: 'nai-s-hint' }, t('sideCharDnaHint'))
            ),
            h(
              'div',
              { className: 'nai-s-field' },
              h('span', { className: 'nai-s-label' }, t('sideCharAiEdit')),
              h('textarea', {
                className: 'nai-s-in',
                rows: 2,
                placeholder: t('sideCharAiPh'),
                value: aiEditText,
                onChange: (event) => setAiEditText(event.target.value)
              }),
              h(
                'div',
                { className: 'nai-s-row' },
                btn(busy === 'aiedit' ? t('sideCharAiRunning') : t('sideCharAiRun'), onAiEditCharacter, {
                  kind: 'primary',
                  size: 's',
                  disabled: busy === 'aiedit' || String(aiEditText).trim() === '' || llmInfo?.available === false
                })
              ),
              aiEditNote !== ''
                ? h('p', { className: 'nai-s-hint' }, aiEditNote)
                : h(
                    'span',
                    { className: 'nai-s-hint' },
                    llmInfo?.available === false ? `${t('sideLlmOff')}：${llmInfo.reason ?? ''}` : t('sideCharAiHint')
                  )
            ),
            h('div', { className: 'nai-s-label' }, t('sideCharVariable')),
            (charEdit.variableFeatures ?? []).map((row, index) =>
              h(
                'div',
                { key: index, className: 'nai-s-varrow' },
                h('input', {
                  className: 'nai-s-in',
                  placeholder: t('sideCharVarName'),
                  value: row.name,
                  onChange: (event) => setCharEdit({ ...charEdit, variableFeatures: charEdit.variableFeatures.map((item, at) => (at === index ? { ...item, name: event.target.value } : item)) })
                }),
                h('textarea', {
                  className: 'nai-s-in nai-s-mono',
                  rows: 2,
                  spellCheck: false,
                  placeholder: t('sideCharVarPrompt'),
                  value: row.prompt,
                  onChange: (event) => setCharEdit({ ...charEdit, variableFeatures: charEdit.variableFeatures.map((item, at) => (at === index ? { ...item, prompt: event.target.value } : item)) })
                }),
                btn('×', () => setCharEdit({ ...charEdit, variableFeatures: charEdit.variableFeatures.filter((_, at) => at !== index) }), { kind: 'ghost', size: 's', title: t('sideRemove') })
              )
            ),
            h('div', null, btn(`＋ ${t('sideCharVarAdd')}`, () => setCharEdit({ ...charEdit, variableFeatures: [...(charEdit.variableFeatures ?? []), { name: '', prompt: '' }] }), { kind: 'ghost', size: 's' })),
            h(
              'label',
              { className: 'nai-s-field' },
              h('span', { className: 'nai-s-label' }, t('sideCharNegative')),
              h('input', { className: 'nai-s-in nai-s-mono', spellCheck: false, value: charEdit.negative ?? '', onChange: (event) => setCharEdit({ ...charEdit, negative: event.target.value }) })
            ),
            h(
              'div',
              { className: 'nai-s-row' },
              h(
                'label',
                { className: 'nai-s-check-inline' },
                h('input', {
                  type: 'checkbox',
                  checked: charEdit.matchOverrides !== null && charEdit.matchOverrides !== undefined,
                  onChange: (event) => setCharEdit({ ...charEdit, matchOverrides: event.target.checked ? { caseSensitive: false, matchWholeWords: false } : null })
                }),
                t('sideCharOwnRules')
              ),
              charEdit.matchOverrides
                ? [
                    h(
                      'label',
                      { key: 'cs', className: 'nai-s-check-inline' },
                      h('input', { type: 'checkbox', checked: charEdit.matchOverrides.caseSensitive === true, onChange: (event) => setCharEdit({ ...charEdit, matchOverrides: { ...charEdit.matchOverrides, caseSensitive: event.target.checked } }) }),
                      t('sideCharCase')
                    ),
                    h(
                      'label',
                      { key: 'ww', className: 'nai-s-check-inline' },
                      h('input', { type: 'checkbox', checked: charEdit.matchOverrides.matchWholeWords === true, onChange: (event) => setCharEdit({ ...charEdit, matchOverrides: { ...charEdit.matchOverrides, matchWholeWords: event.target.checked } }) }),
                      t('sideCharWhole')
                    )
                  ]
                : null
            ),
            h(
              'div',
              { className: 'nai-s-row' },
              btn(t('save'), onSaveCharacter, { kind: 'primary', size: 's', disabled: busy === 'char:/characters/save' }),
              btn(t('sideCancel'), () => setCharEdit(null), { kind: 'ghost', size: 's' }),
              h('span', { className: 'nai-s-sp' }),
              charEdit.id
                ? btn(confirmKey === `char:${charEdit.id}` ? t('sideConfirmDelete') : t('keyRemove'), () => confirmThen(`char:${charEdit.id}`, () => charCall('/characters/delete', { id: charEdit.id }, () => setCharEdit(null))), { kind: 'danger', size: 's' })
                : null
            )
          )
        : null

    const libraryPane = h(
      'div',
      { className: 'nai-s-pane', hidden: sideNav !== 'library' },
      seg(libViewShown, setLibView, [
        ['artists', t('artist')],
        ['chars', t('sideChars')]
      ]),
      // artist strings
      h(
        'div',
        { className: 'nai-s-stack', hidden: libViewShown !== 'artists' },
        styleOn
          ? h(
              'div',
              { className: 'nai-s-current' },
              styleDetail?.id === activeStyleId && (styleDetail?.image || styleDetail?.hasCover) ? h('img', { src: `${API}/artist-image?id=${activeStyleId}${styleDetail?.coverVersion ? `&v=${encodeURIComponent(styleDetail.coverVersion)}` : ''}`, alt: '' }) : swatch(styleName, styleDetail?.group),
              h(
                'div',
                { style: { flex: 1, minWidth: 0 } },
                h('div', { style: { fontWeight: 600, wordBreak: 'break-word' } }, styleName || t('artistMissing')),
                h('div', { className: 'nai-s-mono', style: { color: 'var(--ink3)' } }, `#${activeStyleId}`)
              ),
              btn(t('artistNone'), () => onPickArtist(-1), { size: 's', disabled: busy === 'artist:-1' })
            )
          : null,
        h(
          'div',
          { className: 'nai-s-row' },
          h('input', {
            className: 'nai-s-in',
            style: { flex: 1, width: 'auto' },
            placeholder: t('artistSearch'),
            value: artistQuery,
            onChange: (event) => onArtistQuery(event.target.value)
          }),
          btn(t('refresh'), () => loadArtists(artistQuery, artistGroup), { kind: 'ghost', size: 's' }),
          btn(busy === 'market' ? t('sideImporting') : t('sideImport'), () => artistImportInput.current?.click(), {
            kind: 'ghost',
            size: 's',
            disabled: busy === 'market',
            title: t('sideSmartImportHint')
          }),
          h('input', { ref: artistImportInput, type: 'file', accept: 'application/json,.json', multiple: true, hidden: true, onChange: onArtistImport }),
          btn(t('sideArtistNew'), () => (newArtistDraft === null ? openNewArtist() : setNewArtistDraft(null)), {
            kind: newArtistDraft === null ? 'primary' : 'ghost',
            size: 's',
            pressed: newArtistDraft !== null ? 'true' : 'false',
            title: t('sideArtistNewHint')
          })
        ),
        newArtistDraft !== null
          ? h(
              'div',
              { className: 'nai-s-artedit', style: { marginTop: 6 } },
              h('p', { className: 'nai-s-hint' }, t('sideArtistNewHint')),
              h(
                'label',
                { className: 'nai-s-field' },
                h('span', { className: 'nai-s-label' }, t('sideArtName')),
                h('input', {
                  className: 'nai-s-in',
                  placeholder: t('sideArtistNewNamePh'),
                  value: newArtistDraft.name,
                  onChange: (event) => setNewArtistDraft({ ...newArtistDraft, name: event.target.value })
                })
              ),
              h(
                'label',
                { className: 'nai-s-field' },
                h('span', { className: 'nai-s-label' }, t('sideArtPositive')),
                h('textarea', {
                  className: 'nai-s-in nai-s-mono',
                  rows: 4,
                  spellCheck: false,
                  placeholder: t('sideArtistNewPromptPh'),
                  value: newArtistDraft.positivePrompt,
                  onChange: (event) => setNewArtistDraft({ ...newArtistDraft, positivePrompt: event.target.value })
                })
              ),
              h(
                'label',
                { className: 'nai-s-field' },
                h('span', { className: 'nai-s-label' }, t('sideArtSuffix')),
                h('textarea', {
                  className: 'nai-s-in nai-s-mono',
                  rows: 2,
                  spellCheck: false,
                  placeholder: t('sideArtSuffixPh'),
                  value: newArtistDraft.positiveSuffix ?? '',
                  onChange: (event) => setNewArtistDraft({ ...newArtistDraft, positiveSuffix: event.target.value })
                })
              ),
              h(
                'label',
                { className: 'nai-s-field' },
                h('span', { className: 'nai-s-label' }, t('sideArtNegative')),
                h('textarea', {
                  className: 'nai-s-in nai-s-mono',
                  rows: 3,
                  spellCheck: false,
                  value: newArtistDraft.negativePrompt,
                  onChange: (event) => setNewArtistDraft({ ...newArtistDraft, negativePrompt: event.target.value })
                })
              ),
              artistFolders.length > 0
                ? h(
                    'label',
                    { className: 'nai-s-field' },
                    h('span', { className: 'nai-s-label' }, t('folderAssignLabel')),
                    h(
                      'select',
                      { className: 'nai-s-in', value: newArtistDraft.folderId ?? '', onChange: (event) => setNewArtistDraft({ ...newArtistDraft, folderId: event.target.value }) },
                      h('option', { value: '' }, t('folderUnfiled')),
                      artistFolders.map((f) => h('option', { key: f.id, value: f.id }, f.name))
                    )
                  )
                : null,
              h(
                'div',
                { className: 'nai-s-row' },
                btn(busy === 'artist-new' ? t('sideArtistNewSaving') : t('sideArtistNewSave'), () => onNewArtistSave(true), {
                  kind: 'primary',
                  size: 's',
                  disabled: busy === 'artist-new'
                }),
                btn(t('sideArtistNewSaveOnly'), () => onNewArtistSave(false), { size: 's', disabled: busy === 'artist-new' }),
                h('span', { className: 'nai-s-sp' }),
                btn(t('sideArtDiscard'), () => setNewArtistDraft(null), { kind: 'ghost', size: 's', disabled: busy === 'artist-new' })
              )
            )
          : null,
        seg(
          artistSubTab,
          (nextTab) => {
            setArtistSubTab(nextTab)
            setArtistGroup('')
            setArtistStyleTag('')
            artistStyleTagRef.current = ''
            const nextFolder = nextTab === 'favorites' ? '__favorites__' : ''
            setArtistFolder(nextFolder)
            loadArtists(artistQuery, '', nextFolder, { styleTag: '' })
          },
          [
            ['all', `${t('artistTabAll')} (${artistTotal})`],
            ['favorites', `★ ${t('favTabCollections')}${artistFavCount > 0 ? ` (${artistFavCount})` : ''}`]
          ]
        ),
        artistSubTab === 'favorites'
          ? h(FolderBar, {
              folders: artistFolders,
              active: artistFolder || '__favorites__',
              favoritesMode: true,
              totalCount: artistFavCount,
              onSelect: (fid) => {
                setArtistFolder(fid)
                loadArtists(artistQuery, '', fid, { styleTag: '' })
              },
              onSaveFolder: onSaveArtistFolder,
              onDeleteFolder: onDeleteArtistFolder,
              confirmKey,
              confirmThen,
              busy: busy === 'artist-folder',
              t
            })
          : null,
        h(ArtistGallery, {
          artists,
          activeId: activeStyleId,
          totalCount: artistTotal,
          summaryText: `${artistSubTab === 'favorites' ? `${t('favTabCollections')} ${artists.length}` : `${t('artistCount')} ${artistTotal}`} · ${t('artistCurrent')}：${styleOn ? styleName : t('artistNone')}`,
          busy,
          compact: false,
          favoritesView: artistSubTab === 'favorites',
          includeNoneCard: false,
          confirmKey,
          confirmThen,
          artistThumb,
          onPick: onPickArtist,
          onPreview: openArtistPreview,
          onPromptCollect: (row) => openArtistCollect([row.id], row.name, row.folderId),
          onGenerateCover: onGenerateArtistSampleCover,
          onDedupe: onDedupeArtists,
          onBatchCollect: (ids) => openArtistCollect(ids, `${ids.length} 条画师串`, ''),
          onBatchUncollect: (ids) => onAssignArtistFolder(ids, ''),
          onBatchDelete: onBatchDeleteArtists,
          t
        }),
      ),
      // character DNA
      h(
        'div',
        { className: 'nai-s-stack', hidden: libViewShown !== 'chars' },
        charDoc?.error ? h('div', { className: 'nai-s-flash', 'data-tone': 'bad', style: { margin: 0 } }, h('span', null, charDoc.error)) : null,
        h(
          'div',
          { className: 'nai-s-row' },
          h('input', { className: 'nai-s-in', type: 'search', style: { flex: 1, width: 'auto' }, placeholder: t('sideCharSearch'), value: charQuery, onChange: (event) => setCharQuery(event.target.value) }),
          btn(`＋ ${t('sideCharNew')}`, () => {
            setAiEditText('')
            setAiEditNote('')
            setCharEdit(newCharDraft())
          }, { kind: 'primary', size: 's' })
        ),
        h(
          'div',
          { className: 'nai-s-row' },
          btn(t('sideDnaFromImage'), () => setDnaOpen((open) => !open), { size: 's', pressed: dnaOpen ? 'true' : 'false' }),
          btn(`＋ ${t('sideGroupNew')}`, () => setGroupEdit({ name: '' }), { kind: 'ghost', size: 's' }),
          h('span', { className: 'nai-s-sp' }),
          btn(t('sideImport'), () => charImportInput.current?.click(), { kind: 'ghost', size: 's', title: t('sideSmartImportHint') }),
          h('a', { className: 'nai-s-btn', 'data-kind': 'ghost', 'data-size': 's', href: `${API}/characters/export`, download: 'nai-characters.json' }, t('sideExport')),
          h('input', { ref: charImportInput, type: 'file', accept: 'application/json,.json', multiple: true, hidden: true, onChange: onCharImport })
        ),
        groupEdit !== null
          ? h(
              'form',
              {
                className: 'nai-s-row',
                onSubmit: (event) => {
                  event.preventDefault()
                  if (String(groupEdit.name).trim() === '') return
                  charCall('/characters/group', { group: { ...groupEdit, name: String(groupEdit.name).trim() } }, () => setGroupEdit(null))
                }
              },
              h('input', { className: 'nai-s-in', style: { flex: 1, width: 'auto' }, autoFocus: true, placeholder: t('sideGroupName'), value: groupEdit.name, onChange: (event) => setGroupEdit({ ...groupEdit, name: event.target.value }) }),
              h('button', { type: 'submit', className: 'nai-s-btn', 'data-kind': 'primary', 'data-size': 's' }, t('save')),
              btn(t('sideCancel'), () => setGroupEdit(null), { kind: 'ghost', size: 's' })
            )
          : null,

        // 从图片生成角色 DNA
        dnaOpen
          ? h(
              'div',
              { className: 'nai-s-editor' },
              h('div', { className: 'nai-s-editor-title' }, t('sideDnaFromImage')),
              h(
                'div',
                {
                  className: 'nai-s-drop',
                  role: 'button',
                  tabIndex: 0,
                  'data-drop': dnaDrop ? '1' : undefined,
                  onClick: () => dnaFileInput.current?.click(),
                  onKeyDown: (event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      dnaFileInput.current?.click()
                    }
                  },
                  onDragOver: (event) => {
                    event.preventDefault()
                    setDnaDrop(true)
                  },
                  onDragLeave: () => setDnaDrop(false),
                  onDrop: (event) => {
                    event.preventDefault()
                    setDnaDrop(false)
                    const file = imageFromTransfer(event.dataTransfer)
                    if (file) takeDnaImage(file)
                  },
                  onPaste: (event) => {
                    const file = imageFromTransfer(event.clipboardData)
                    if (file) takeDnaImage(file)
                  }
                },
                dnaImage !== null ? h('img', { src: dnaImage.dataUrl, alt: dnaImage.name }) : null,
                h('span', null, dnaImage !== null ? t('sideDnaChange') : t('sideDnaDrop'))
              ),
              h('input', {
                ref: dnaFileInput,
                type: 'file',
                accept: 'image/png,image/jpeg,image/webp,image/gif',
                hidden: true,
                onChange: (event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  if (file) takeDnaImage(file)
                }
              }),
              h('textarea', { className: 'nai-s-in', rows: 2, placeholder: t('sideDnaHintPh'), value: dnaHint, onChange: (event) => setDnaHint(event.target.value) }),
              visionOff ? h('p', { className: 'nai-s-hint', style: { color: 'var(--warn)' } }, t('sideVisionOff')) : h('p', { className: 'nai-s-hint' }, t('sideDnaHelp')),
              h(
                'div',
                { className: 'nai-s-row' },
                btn(busy === 'dna' ? t('sideDnaRunning') : t('sideDnaRun'), onDnaFromImage, { kind: 'primary', size: 's', disabled: busy === 'dna' || dnaImage === null || llmInfo?.available === false }),
                btn(t('sideCancel'), () => setDnaOpen(false), { kind: 'ghost', size: 's' })
              )
            )
          : null,

        // new-character editor at top (existing character editors anchor directly under their card)
        charEdit !== null && !charEdit.id ? charEditorCard : null,

        // character list by group
        (charDoc?.groups ?? []).length === 0 && charDoc !== null && !charDoc.error ? h('div', { className: 'nai-s-empty' }, t('sideCharEmpty')) : null,
        h(
          'div',
          { className: 'nai-s-chars' },
          (charDoc?.groups ?? []).map((group) => {
            const q = charQuery.trim().toLowerCase()
            const rows = charList.filter(
              (row) => row.groupId === group.id && (q === '' || `${row.name} ${(row.keywords ?? []).join(' ')} ${row.fixedFeatures}`.toLowerCase().includes(q))
            )
            if (q !== '' && rows.length === 0 && !String(group.name).toLowerCase().includes(q)) return null
            return h(
              'section',
              { key: group.id, className: 'nai-s-cgroup', 'data-off': group.active ? undefined : '1' },
              h(
                'div',
                { className: 'nai-s-cgroup-head' },
                h('button', {
                  type: 'button',
                  role: 'switch',
                  className: 'nai-s-switch-btn',
                  'aria-checked': group.active ? 'true' : 'false',
                  'aria-label': `${group.name} ${t('sideGroupActive')}`,
                  title: t('sideGroupActiveHint'),
                  onClick: () => charCall('/characters/group', { group: { ...group, active: !group.active } })
                }),
                h('strong', null, group.name),
                h('span', { className: 'nai-s-chip-n' }, String(charList.filter((row) => row.groupId === group.id).length)),
                btn('＋', () => setCharEdit(newCharDraft(group.id)), { kind: 'ghost', size: 's', title: t('sideCharNew') }),
                btn('✎', () => setGroupEdit({ ...group }), { kind: 'ghost', size: 's', title: t('sideGroupRename') }),
                (charDoc?.groups ?? []).length > 1
                  ? btn(confirmKey === `group:${group.id}` ? t('sideConfirmDelete') : '×', () => confirmThen(`group:${group.id}`, () => charCall('/characters/group/delete', { id: group.id })), { kind: 'ghost', size: 's', title: t('sideGroupDelete') })
                  : null
              ),
              rows.map((row, rowIdx) =>
                h(
                  'article',
                  {
                    key: row.id,
                    className: 'nai-s-char',
                    'data-picked': pickedChars.includes(row.id) ? '1' : undefined,
                    style: { animationDelay: `${Math.min(rowIdx, 8) * 20}ms` }
                  },
                  h(
                    'div',
                    { className: 'nai-s-char-head' },
                    row.hasCover
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'nai-s-char-thumb',
                            'aria-label': t('sideCharPreview'),
                            title: t('sideCharPreview'),
                            onClick: () => openCharacterPreview(row.id)
                          },
                          h('img', { src: `${API}/character-image?id=${encodeURIComponent(row.id)}&v=${encodeURIComponent(row.coverVersion ?? '')}`, alt: '', loading: 'lazy' })
                        )
                      : null,
                    h('strong', null, row.name), (row.variableFeatures ?? []).length > 0 ? h('span', { className: 'nai-s-chip-n' }, `+${row.variableFeatures.length}`) : null),
                  (row.keywords ?? []).length > 0 ? h('div', { className: 'nai-s-char-keys' }, row.keywords.join(', ')) : null,
                  h('div', { className: 'nai-s-char-dna', title: row.fixedFeatures }, wbPromptTags(row.fixedFeatures) || row.fixedFeatures || t('sideCharNoDna')),
                  h(
                    'div',
                    { className: 'nai-s-char-acts' },
                    btn(t('sideCharToRow'), () => {
                      addRow(rowFromCharacter(row))
                      setSideNav('create')
                    }, { size: 's', disabled: charRows.length >= WB_MAX_CHARACTERS }),
                    (row.variableFeatures ?? [])
                      .map((variant, varIdx) => ({ variant, varIdx }))
                      .filter(({ variant }) => wbPromptTags(variant.prompt) !== '')
                      .map(({ variant, varIdx }) =>
                        btn(`＋${variant.name || varIdx + 1}`, () => {
                          addRow(rowFromCharacter(row, varIdx))
                          setSideNav('create')
                        }, { key: varIdx, kind: 'ghost', size: 's', disabled: charRows.length >= WB_MAX_CHARACTERS, title: variant.prompt })
                      ),
                    btn(pickedChars.includes(row.id) ? t('sideCharUnpick') : t('sideCharPick'), () => togglePickedChar(row.id), {
                      kind: 'ghost',
                      size: 's',
                      pressed: pickedChars.includes(row.id) ? 'true' : 'false',
                      title: t('sideCharPickHint')
                    }),
                    h('span', { className: 'nai-s-sp' }),
                    row.hasCover
                      ? btn(t('preciseRefCharBtn'), () => addCharacterAsPreciseRef(row), {
                          kind: 'ghost',
                          size: 's',
                          pressed: preciseRefs.some((r) => r.characterId === row.id) ? 'true' : 'false'
                        })
                      : null,
                    btn(busy === `charprev:${row.id}` ? `${t('sideCharRefRunning')} ${elapsed}s` : t('sideCharRefGen'), () => onCharPreview(row.id, { useArtist: true }), {
                      kind: 'ghost',
                      size: 's',
                      disabled: busy !== '',
                      title: t('sideCharRefHint')
                    }),
                    btn(charEdit?.id === row.id ? t('sideArtTextClose') : t('sideCharEditShort'), () => editCharacter(row), {
                      kind: 'ghost',
                      size: 's',
                      pressed: charEdit?.id === row.id ? 'true' : 'false'
                    })
                  ),
                  charEdit?.id === row.id ? charEditorCard : null
                )
              )
            )
          })
        ),
        h('p', { className: 'nai-s-hint' }, t('sideCharHowTo'))
      ),
    )

    // ------------------------------------------------------------ gallery --
    const inspectedFile = (galleryList ?? []).find((f) => f.name === galleryInspectName) ?? (galleryList ?? [])[0] ?? null
    const galleryPane = h(
      'div',
      { className: 'nai-s-pane', hidden: sideNav !== 'gallery' },
      // Gallery virtual folder bar + controls
      h(
        'div',
        { className: 'nai-s-split nai-s-split-gallery' },
        h(
          'div',
          { className: 'nai-s-split-left' },
          seg(
            gallerySubTab,
            (nextTab) => {
              setGallerySubTab(nextTab)
              const nextFolder = nextTab === 'favorites' ? '__favorites__' : ''
              setGalleryFolder(nextFolder)
              setGallerySel([])
              loadGallery(0, false, nextFolder)
            },
            [
              ['history', `${t('favTabHistory')}${galleryAllTotal > 0 ? ` (${galleryAllTotal})` : ''}`],
              ['favorites', `★ ${t('favTabCollections')}${galleryFavTotal > 0 ? ` (${galleryFavTotal})` : ''}`]
            ]
          ),
          gallerySubTab === 'favorites'
            ? h(FolderBar, {
                folders: galleryFolders,
                active: galleryFolder || '__favorites__',
                favoritesMode: true,
                totalCount: galleryFavTotal,
                onSelect: (fid) => {
                  setGalleryFolder(fid)
                  setGallerySel([])
                  loadGallery(0, false, fid)
                },
                onSaveFolder: onSaveGalleryFolder,
                onDeleteFolder: onDeleteGalleryFolder,
                confirmKey,
                confirmThen,
                busy: busy === 'gallery',
                t
              })
            : null,
          h(
            'div',
            { className: 'nai-s-row' },
            h('span', { className: 'nai-s-hint', style: { flex: 1 } }, `${galleryTotal} ${t('sideGalleryCount')}${galleryStats ? ` · ${fmtBytes(galleryStats.bytes)}` : ''}`),
            btn(t('refresh'), () => loadGallery(0, false), { kind: 'ghost', size: 's' }),
            btn(gallerySelecting ? t('sideCancel') : t('sideSelect'), () => {
              setGallerySelecting((on) => !on)
              setGallerySel([])
            }, { size: 's', pressed: gallerySelecting ? 'true' : 'false' })
          ),
          gallerySelecting
            ? h(
                'div',
                { className: 'nai-s-row nai-s-batchbar' },
                btn(
                  gallerySel.length === (galleryList ?? []).length && gallerySel.length > 0 ? t('batchClearSel') : t('sideSelectAll'),
                  () => setGallerySel(gallerySel.length === (galleryList ?? []).length ? [] : (galleryList ?? []).map((file) => file.name)),
                  { kind: 'ghost', size: 's' }
                ),
                h('span', { className: 'nai-s-hint nai-s-mono' }, `${gallerySel.length} / ${(galleryList ?? []).length}`),
                h('span', { className: 'nai-s-sp' }),
                btn(
                  `★ ${t('favBatchCollectBtn')}`,
                  () => openGalleryCollect(gallerySel, `${gallerySel.length} 张作品`, ''),
                  { size: 's', disabled: gallerySel.length === 0 || busy === 'gallery' }
                ),
                gallerySubTab === 'favorites'
                  ? btn(
                      t('favRemoveShort'),
                      () => onAssignGalleryFolder(gallerySel, ''),
                      { kind: 'ghost', size: 's', disabled: gallerySel.length === 0 || busy === 'gallery' }
                    )
                  : null,
                btn(confirmKey === 'gal:sel' ? t('sideConfirmDelete') : `${t('sideDeleteSelected')} ${gallerySel.length}`, () => confirmThen('gal:sel', () => deleteRenders(gallerySel).catch(() => {})), {
                  kind: 'danger',
                  size: 's',
                  disabled: gallerySel.length === 0 || busy === 'gallery'
                })
              )
            : null,
          galleryList === null
            ? h('p', { className: 'nai-s-hint' }, t('loading'))
            : galleryList.length === 0
              ? h('div', { className: 'nai-s-empty' }, gallerySubTab === 'favorites' ? t('favGalleryEmpty') : t('sideGalleryEmptyAll'))
              : h(VirtualGrid, {
                  items: galleryList,
                  minItemWidth: 92,
                  rowHeight: 138,
                  gap: 6,
                  maxHeight: 620,
                  renderItem: (file) => {
                    const chosen = gallerySel.includes(file.name)
                    const isInspected = !gallerySelecting && inspectedFile?.name === file.name
                    const isFav = Boolean(file.folderId)
                    return h(
                      'div',
                      {
                        key: file.name,
                        className: 'nai-s-shot nai-s-gal-tile nai-s-gal-tile-wrap',
                        'data-inspected': isInspected ? '1' : undefined,
                        'aria-pressed': gallerySelecting ? (chosen ? 'true' : 'false') : undefined
                      },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'nai-s-gal-tile-btn',
                          title: file.folderName ? `${file.name} · ★ ${file.folderName}` : file.name,
                          onClick: () => {
                            if (gallerySelecting) {
                              setGallerySel((list) => (list.includes(file.name) ? list.filter((name) => name !== file.name) : [...list, file.name]))
                            } else if (props.layout === 'side' || (typeof window !== 'undefined' && window.innerWidth < 920)) {
                              openViewer(file.name, galleryList)
                            } else {
                              setGalleryInspectName(file.name)
                            }
                          },
                          onDoubleClick: () => {
                            if (!gallerySelecting) openViewer(file.name, galleryList)
                          }
                        },
                        h('img', { src: previewUrl(file.name), alt: '', loading: 'lazy', [IMG_ATTR]: '1', 'data-nai-name': file.name, 'data-nai-kind': 'gallery' })
                      ),
                      gallerySelecting
                        ? h('span', { className: 'nai-s-gal-check', 'data-on': chosen ? '1' : undefined, style: { pointerEvents: 'none' } }, chosen ? '✓' : '')
                        : h(
                            'button',
                            {
                              type: 'button',
                              className: 'nai-s-gal-fav',
                              'data-on': isFav ? '1' : undefined,
                              title: file.folderName ? `★ ${file.folderName}` : t('favPickTitle'),
                              onClick: (event) => {
                                event.stopPropagation()
                                openGalleryCollect([file.name], file.name, file.folderId)
                              }
                            },
                            isFav ? '★' : '☆'
                          )
                    )
                  }
                }),
          galleryList !== null && galleryList.length < galleryTotal
            ? h('div', null, btn(t('loadMore'), () => loadGallery(galleryList.length, true), { size: 's' }))
            : null,
          panelCard(
            t('sideGalleryManage'),
            `${galleryTotal} · keep ${status?.keepImages ?? '—'}`,
            false,
            h('p', { className: 'nai-s-hint' }, t('sideGalleryHint')),
            h(
              'div',
              { className: 'nai-s-row' },
              h('input', {
                className: 'nai-s-in nai-s-mono',
                style: { width: 96 },
                type: 'number',
                min: 0,
                placeholder: String(status?.keepImages ?? 500),
                value: trimKeep,
                onChange: (event) => setTrimKeep(event.target.value.replace(/[^\d]/g, ''))
              }),
              btn(confirmKey === 'gal:trim' ? t('sideConfirmDelete') : t('sideTrimKeep'), () => confirmThen('gal:trim', () => onTrim()), { size: 's', disabled: trimKeep === '' || busy === 'gallery' }),
              h('span', { className: 'nai-s-sp' }),
              btn(confirmKey === 'gal:all' ? t('sideConfirmDeleteAll') : t('sideDeleteAll'), () => confirmThen('gal:all', () => onTrim(0)), { kind: 'danger', size: 's', disabled: busy === 'gallery' })
            ),
            field('keepImages', t('keepImages'), { type: 'number', min: 0, mono: true }),
            h('div', { className: 'nai-s-path' }, `${t('outputDir')}: ${galleryStats?.outputDir ?? status?.outputDir ?? ''}`)
          )
        ),
        h(
          'div',
          { className: 'nai-s-split-right nai-s-gallery-inspector-col' },
          h(GalleryInspector, {
            file: inspectedFile,
            folders: galleryFolders,
            onAssignFolder: (name, fid) => onAssignGalleryFolder([name], fid),
            onOpenViewer: (name) => openViewer(name, galleryList),
            onEdit: (name) => editRender(name),
            onLoadMeta: (meta, current) => {
              const request = meta?.request ?? {}
              if (request.caption && typeof request.caption === 'object') applyCaption(request.caption)
              else applyCaption({ base: String(request.userPrompt ?? request.prompt ?? ''), baseNegative: '', characters: [] })
              if (typeof request.replaceCharacterKeywords === 'boolean') setReplaceKw(request.replaceCharacterKeywords)
              const seed = (meta?.files ?? []).find((row) => row.name === current)?.seed ?? meta?.files?.[0]?.seed
              if (Number(seed) > 0) setLastSeed(Number(seed))
              api(`/png-meta?name=${encodeURIComponent(current)}`)
                .then((body) => {
                  if (body?.ok === true) setPngMeta({ ...body, name: current, editor: true })
                })
                .catch(() => {})
              setSideNav('create')
              setNotice(t('sideViewerLoaded'))
            },
            onDelete: (name) => deleteRenders([name]).catch(() => {}),
            onCover: activeStyleId >= 0 ? (name) => onArtistCover(name).catch((err) => pushToast(routeError(err), 'bad')) : null,
            canCover: activeStyleId >= 0,
            confirmKey,
            confirmThen,
            onToast: pushToast,
            t
          })
        )
      )
    )

    // ---------------------------------------------------------- settings --
    const failed = (doctor?.checks ?? []).filter((check) => !check.ok)
    const settingsPane = h(
      'div',
      { className: 'nai-s-pane', hidden: sideNav !== 'settings' },
      panelCard(
        t('sideConnection'),
        `${credentialOk ? t('sideTokenOk') : t('sideTokenMissing')} · ${status?.model ?? ''}`,
        true,
        h(
          'label',
          { className: 'nai-s-field' },
          h('span', { className: 'nai-s-label' }, t('token')),
          h('input', {
            className: 'nai-s-in nai-s-mono',
            type: 'password',
            autoComplete: 'off',
            placeholder: t('tokenPlaceholder'),
            value: form.token ?? '',
            onChange: set('token')
          }),
          h(
            'span',
            { className: 'nai-s-hint' },
            status?.tokenSource === 'env' ? t('tokenFromEnv') : status?.tokenSet ? t('tokenSet') : t('tokenNone')
          )
        ),
        modelPicker(),
        field('baseUrl', t('baseUrl'), { mono: true, placeholder: 'https://image.novelai.net' }),
        h('p', { className: 'nai-s-hint', style: { marginTop: -4 } }, t('sideBaseUrlHint')),
        h(
          'label',
          { className: 'nai-s-field' },
          h('span', { className: 'nai-s-label' }, t('sideDecode')),
          h(
            'select',
            { className: 'nai-s-in', value: form.decode ?? 'json', onChange: set('decode') },
            [
              ['json', t('sideDecodeJson')],
              ['zip', t('sideDecodeZip')],
              ['auto', t('sideDecodeAuto')]
            ].map(([value, text]) => h('option', { key: value, value }, text))
          ),
          h('span', { className: 'nai-s-hint' }, t('sideDecodeHint'))
        ),
        h(
          'label',
          { className: 'nai-s-field' },
          h('span', { className: 'nai-s-label' }, t('proxy')),
          h('input', { className: 'nai-s-in nai-s-mono', spellCheck: false, placeholder: t('sideProxyPlaceholder'), value: form.proxy ?? '', onChange: set('proxy') }),
          h('span', { className: 'nai-s-hint' }, t('proxyHint'))
        ),
        h(
          'label',
          { className: 'nai-s-field' },
          h('span', { className: 'nai-s-label' }, t('sideRequestTimeout')),
          h('input', {
            className: 'nai-s-in nai-s-mono',
            type: 'number',
            min: 0,
            step: 1000,
            placeholder: '300000',
            value: form.requestTimeoutMs ?? '',
            onChange: set('requestTimeoutMs')
          }),
          h('span', { className: 'nai-s-hint' }, t('sideRequestTimeoutHint'))
        ),
        switchRow(
          t('sideSharedTrial'),
          t('sideSharedTrialHint'),
          form.useNewSharedTrial === true,
          () => setForm((prev) => ({ ...prev, useNewSharedTrial: prev.useNewSharedTrial !== true })),
          false
        ),
        h(
          'div',
          { className: 'nai-s-row' },
          btn(busy === 'probe' ? t('probing') : t('probe'), onProbe, { disabled: busy === 'probe' }),
          h('span', { className: 'nai-s-hint', style: { flex: 1 } }, t('probeHint'))
        ),
        h(
          'div',
          { className: 'nai-s-balance' },
          h(
            'div',
            { className: 'nai-s-row' },
            h('strong', { style: { fontSize: 12.5 } }, t('sideBalance')),
            h('span', { className: 'nai-s-sp' }),
            btn(balanceBusy ? t('loading') : t('sideBalanceRefresh'), loadBalance, { kind: 'ghost', size: 's', disabled: balanceBusy })
          ),
          h(QuotaStatus, { balance, busy: balanceBusy, t }),
          balanceRows.length ? h(QuotaList, { rows: balanceRows, checkedAt: balance.checkedAt, t }) : null
        ),
        probed === null
          ? null
          : h(
              'div',
              { className: 'nai-s-flash', 'data-tone': probed.ok ? 'ok' : 'bad', style: { margin: 0 } },
              h(
                'span',
                null,
                `${probed.ok ? t('sideProbeOk') : t('sideProbeFail')}${probed.status === undefined ? '' : ` · HTTP ${probed.status}`}`,
                probed.subscription?.tier === undefined || probed.subscription?.tier === null
                  ? null
                  : ` · tier ${probed.subscription.tier} · ${t('sideStepsLeft')} ${
                      (probed.subscription.fixedTrainingStepsLeft ?? 0) + (probed.subscription.purchasedTrainingStepsLeft ?? 0)
                    }`,
                probed.detail ? h('span', { style: { display: 'block' } }, probed.detail) : null,
                probed.hint ? h('span', { style: { display: 'block' } }, probed.hint) : null
              )
            )
      ),
      panelCard(
        t('sideLlm'),
        llmInfo === null ? '…' : llmInfo.available ? `${llmInfo.model}${llmInfo.vision ? ' · 👁' : ''}` : t('sideLlmOffShort'),
        false,
        h(
          'p',
          { className: 'nai-s-hint' },
          llmInfo === null
            ? t('loading')
            : llmInfo.available
              ? `${llmInfo.source === 'plugin' ? t('sideLlmPinned') : agLlm ? t('sideLlmAgDefault') : t('sideLlmDefault')}：${llmInfo.provider}/${llmInfo.model} · ${
                  llmInfo.vision === true ? t('sideLlmVisionYes') : llmInfo.vision === false ? t('sideLlmVisionNo') : t('sideLlmVisionUnknown')
                }`
              : `${t('sideLlmOff')}：${llmInfo.reason ?? ''}`
        ),
        (() => {
          const chosenProvider = String(form.llmProvider ?? '')
          const chosenModel = String(form.llmModel ?? '')
          const pending = chosenProvider !== String(status?.llmProvider ?? '') || chosenModel !== String(status?.llmModel ?? '')
          if (!pending) return null
          const entry = (llmModelList ?? []).find((p) => p.provider === chosenProvider)?.models.find((m) => m.id === chosenModel)
          const label = chosenModel === '' ? (agLlm ? t('sideLlmAgFollow') : t('sideLlmFollow')) : `${chosenProvider}/${chosenModel}`
          const vision = chosenModel === '' ? '' : entry?.vision ? ` · ${t('sideLlmVisionYes')}` : ` · ${t('sideLlmVisionNo')}`
          return h('p', { className: 'nai-s-hint', style: { color: 'var(--warn)' } }, `${t('sideLlmPending')}${label}${vision}`)
        })(),
        h(
          'label',
          { className: 'nai-s-field' },
          h('span', { className: 'nai-s-label' }, t('sideLlmRoute')),
          h(
            'select',
            {
              className: 'nai-s-in',
              value: form.llmProvider && form.llmModel ? `${form.llmProvider}\u0000${form.llmModel}` : '',
              onChange: (event) => {
                const [provider, model] = String(event.target.value).split('\u0000')
                setForm((prev) => ({ ...prev, llmProvider: model ? provider : '', llmModel: model ?? '' }))
              }
            },
            h('option', { value: '' }, agLlm ? t('sideLlmAgFollow') : t('sideLlmFollow')),
            (llmModelList ?? []).map((provider) =>
              h(
                'optgroup',
                { key: provider.provider, label: provider.label },
                provider.models.map((model) => h('option', { key: model.id, value: `${provider.provider}\u0000${model.id}` }, `${model.name}${model.vision ? '  👁' : ''}`))
              )
            ),
            form.llmProvider && form.llmModel && !(llmModelList ?? []).some((p) => p.provider === form.llmProvider && p.models.some((m) => m.id === form.llmModel))
              ? h('option', { value: `${form.llmProvider}\u0000${form.llmModel}` }, `${form.llmProvider}/${form.llmModel}`)
              : null
          ),
          h('span', { className: 'nai-s-hint' }, agLlm ? t('sideLlmAgRouteHint') : t('sideLlmRouteHint'))
        ),
        agLlm
          ? h(
              'div',
              {
                className: 'nai-s-stack',
                style: {
                  marginTop: '8px',
                  padding: '10px 12px',
                  border: '1px solid var(--bd)',
                  borderRadius: '10px',
                  background: 'var(--bg2)'
                }
              },
              h(
                'div',
                { className: 'nai-s-row', style: { justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px' } },
                h('span', { className: 'nai-s-label', style: { margin: 0 } }, t('sideLlmAgTitle')),
                h(
                  'div',
                  { className: 'nai-s-row', style: { gap: '4px', flexWrap: 'wrap' } },
                  h(
                    'span',
                    {
                      className: 'nai-s-tag',
                      style: { color: agLlm.custom?.ready ? 'var(--ok)' : 'var(--fg2)' }
                    },
                    agLlm.custom?.ready ? t('sideLlmAgBadgeCustomOn') : t('sideLlmAgBadgeCustomOff')
                  ),
                  h(
                    'span',
                    {
                      className: 'nai-s-tag',
                      style: { color: agLlm.agyAvailable ? 'var(--ok)' : 'var(--fg2)' }
                    },
                    agLlm.agyAvailable ? t('sideLlmAgBadgeAgyOn') : t('sideLlmAgBadgeAgyOff')
                  ),
                  h(
                    'span',
                    {
                      className: 'nai-s-tag',
                      style: { color: agLlm.mcpSamplingAvailable ? 'var(--ok)' : 'var(--fg2)' }
                    },
                    agLlm.mcpSamplingAvailable ? t('sideLlmAgBadgeSamplingOn') : t('sideLlmAgBadgeSamplingOff')
                  )
                )
              ),
              h(
                'div',
                { className: 'nai-s-row', style: { flexWrap: 'wrap', gap: '6px' } },
                [
                  { label: 'Gemini', protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com', defaultModel: 'gemini-2.5-flash', vision: true },
                  { label: 'OpenAI', protocol: 'openai', baseUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-4.1-mini', vision: true },
                  { label: 'DeepSeek', protocol: 'openai', baseUrl: 'https://api.deepseek.com/v1', defaultModel: 'deepseek-chat', vision: false },
                  { label: t('sideLlmAgOllama'), protocol: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', defaultModel: 'qwen2.5:7b', vision: false }
                ].map((preset) =>
                  btn(
                    preset.label,
                    () => {
                      setAgLlmForm((prev) => ({
                        ...prev,
                        enabled: true,
                        protocol: preset.protocol,
                        baseUrl: preset.baseUrl,
                        defaultModel: preset.defaultModel,
                        vision: preset.vision
                      }))
                      setAgLlmMsg(null)
                    },
                    { key: preset.label, kind: 'ghost', size: 's' }
                  )
                )
              ),
              h(
                'label',
                { className: 'nai-s-field' },
                h('span', { className: 'nai-s-label' }, t('sideLlmAgProtocol')),
                h(
                  'select',
                  {
                    className: 'nai-s-in',
                    value: agLlmForm.protocol,
                    onChange: (event) => {
                      const nextProto = event.target.value === 'gemini' ? 'gemini' : 'openai'
                      setAgLlmForm((prev) => ({
                        ...prev,
                        protocol: nextProto,
                        baseUrl:
                          nextProto === 'gemini' && prev.baseUrl.includes('openai.com')
                            ? 'https://generativelanguage.googleapis.com'
                            : nextProto === 'openai' && prev.baseUrl.includes('generativelanguage.googleapis.com')
                              ? 'https://api.openai.com/v1'
                              : prev.baseUrl
                      }))
                    }
                  },
                  h('option', { value: 'openai' }, t('sideLlmAgProtoOpenAi')),
                  h('option', { value: 'gemini' }, t('sideLlmAgProtoGemini'))
                )
              ),
              h(
                'label',
                { className: 'nai-s-field' },
                h('span', { className: 'nai-s-label' }, t('sideLlmAgBaseUrl')),
                h('input', {
                  className: 'nai-s-in nai-s-mono',
                  value: agLlmForm.baseUrl,
                  placeholder: agLlmForm.protocol === 'gemini' ? 'https://generativelanguage.googleapis.com' : 'https://api.openai.com/v1',
                  onChange: (event) => setAgLlmForm((prev) => ({ ...prev, baseUrl: event.target.value }))
                })
              ),
              h(
                'label',
                { className: 'nai-s-field' },
                h(
                  'span',
                  { className: 'nai-s-label' },
                  t('sideLlmAgApiKey'),
                  agLlm.custom?.hasApiKey ? ` · ${agLlm.custom.apiKeyMasked}` : ''
                ),
                h(
                  'div',
                  { className: 'nai-s-row', style: { gap: '6px' } },
                  h('input', {
                    className: 'nai-s-in nai-s-mono',
                    type: 'password',
                    style: { flex: 1 },
                    value: agLlmForm.apiKey,
                    placeholder: agLlm.custom?.hasApiKey ? t('sideLlmAgApiKeySaved') : 'sk-... / AIza...',
                    onChange: (event) => setAgLlmForm((prev) => ({ ...prev, apiKey: event.target.value }))
                  }),
                  agLlm.custom?.hasApiKey
                    ? btn(
                        t('sideLlmAgClearKey'),
                        async () => {
                          setAgLlmBusy('save')
                          setAgLlmMsg(null)
                          try {
                            await api('/antigravity/llm', { method: 'POST', body: JSON.stringify({ clearApiKey: true }) })
                            await Promise.all([loadAgLlm(false), loadLlm(), loadLlmModels()])
                          } catch (err) {
                            setAgLlmMsg({ tone: 'bad', text: routeError(err) })
                          } finally {
                            setAgLlmBusy('')
                          }
                        },
                        { kind: 'ghost', size: 's', disabled: agLlmBusy !== '' }
                      )
                    : null
                )
              ),
              h(
                'label',
                { className: 'nai-s-field' },
                h('span', { className: 'nai-s-label' }, t('sideLlmAgModel')),
                h('input', {
                  className: 'nai-s-in nai-s-mono',
                  list: 'nai-ag-llm-models',
                  value: agLlmForm.defaultModel,
                  placeholder: t('sideLlmAgModelPh'),
                  onChange: (event) => setAgLlmForm((prev) => ({ ...prev, defaultModel: event.target.value }))
                }),
                h(
                  'datalist',
                  { id: 'nai-ag-llm-models' },
                  (agLlm.custom?.cachedModels ?? []).map((m) => h('option', { key: m.id, value: m.id }))
                )
              ),
              h(
                'label',
                { className: 'nai-s-row', style: { gap: '6px', cursor: 'pointer' } },
                h('input', {
                  type: 'checkbox',
                  checked: agLlmForm.vision === true,
                  onChange: (event) => setAgLlmForm((prev) => ({ ...prev, vision: event.target.checked }))
                }),
                h('span', { className: 'nai-s-hint', style: { margin: 0 } }, t('sideLlmAgVision'))
              ),
              h(
                'label',
                { className: 'nai-s-row', style: { gap: '6px', cursor: 'pointer' } },
                h('input', {
                  type: 'checkbox',
                  checked: agLlmForm.enabled === true,
                  onChange: (event) => setAgLlmForm((prev) => ({ ...prev, enabled: event.target.checked }))
                }),
                h('span', { className: 'nai-s-hint', style: { margin: 0 } }, t('sideLlmAgEnable'))
              ),
              h(
                'div',
                { className: 'nai-s-row', style: { gap: '6px', flexWrap: 'wrap' } },
                btn(
                  agLlmBusy === 'save' ? t('saving') : t('sideLlmAgSave'),
                  async () => {
                    setAgLlmBusy('save')
                    setAgLlmMsg(null)
                    try {
                      await api('/antigravity/llm', {
                        method: 'POST',
                        body: JSON.stringify({
                          enabled: agLlmForm.enabled,
                          protocol: agLlmForm.protocol,
                          baseUrl: agLlmForm.baseUrl.trim(),
                          ...(agLlmForm.apiKey.trim() ? { apiKey: agLlmForm.apiKey.trim() } : {}),
                          defaultModel: agLlmForm.defaultModel.trim(),
                          vision: agLlmForm.vision
                        })
                      })
                      await Promise.all([loadAgLlm(false), loadLlm(), loadLlmModels()])
                      setAgLlmMsg({ tone: 'ok', text: t('sideLlmAgSavedOk') })
                    } catch (err) {
                      setAgLlmMsg({ tone: 'bad', text: routeError(err) })
                    } finally {
                      setAgLlmBusy('')
                    }
                  },
                  { kind: 'primary', size: 's', disabled: agLlmBusy !== '' }
                ),
                btn(
                  agLlmBusy === 'fetch' ? '…' : t('sideLlmAgFetch'),
                  async () => {
                    setAgLlmBusy('fetch')
                    setAgLlmMsg(null)
                    try {
                      const res = await api('/antigravity/llm/fetch-models', {
                        method: 'POST',
                        body: JSON.stringify({
                          protocol: agLlmForm.protocol,
                          baseUrl: agLlmForm.baseUrl.trim(),
                          ...(agLlmForm.apiKey.trim() ? { apiKey: agLlmForm.apiKey.trim() } : {})
                        })
                      })
                      if (!agLlmForm.defaultModel.trim() && Array.isArray(res?.models) && res.models.length > 0) {
                        setAgLlmForm((prev) => ({ ...prev, defaultModel: res.models[0].id }))
                      }
                      await Promise.all([loadAgLlm(false), loadLlmModels()])
                      setAgLlmMsg({ tone: 'ok', text: t('sideLlmAgFetchedOk', { count: res?.count ?? 0 }) })
                    } catch (err) {
                      setAgLlmMsg({ tone: 'bad', text: routeError(err) })
                    } finally {
                      setAgLlmBusy('')
                    }
                  },
                  { kind: 'ghost', size: 's', disabled: agLlmBusy !== '' }
                ),
                btn(
                  agLlmBusy === 'test' ? '…' : t('sideLlmAgTest'),
                  async () => {
                    setAgLlmBusy('test')
                    setAgLlmMsg(null)
                    try {
                      const res = await api('/antigravity/llm/test', {
                        method: 'POST',
                        body: JSON.stringify({
                          protocol: agLlmForm.protocol,
                          baseUrl: agLlmForm.baseUrl.trim(),
                          ...(agLlmForm.apiKey.trim() ? { apiKey: agLlmForm.apiKey.trim() } : {}),
                          defaultModel: agLlmForm.defaultModel.trim()
                        })
                      })
                      setAgLlmMsg({
                        tone: 'ok',
                        text: t('sideLlmAgTestOk', { ms: res?.latencyMs ?? 0, reply: res?.reply || 'OK' })
                      })
                    } catch (err) {
                      setAgLlmMsg({ tone: 'bad', text: routeError(err) })
                    } finally {
                      setAgLlmBusy('')
                    }
                  },
                  { kind: 'ghost', size: 's', disabled: agLlmBusy !== '' }
                )
              ),
              agLlmMsg
                ? h('div', { className: 'nai-s-flash', 'data-tone': agLlmMsg.tone, style: { margin: 0 } }, agLlmMsg.text)
                : null
            )
          : null,
        h(
          'div',
          { className: 'nai-s-grid' },
          field('llmMaxTokens', t('sideLlmMaxTokens'), { type: 'number', min: 256, step: 256, mono: true }),
          field('writerRetries', t('sideLlmRetries'), { type: 'number', min: 0, max: 5, mono: true })
        ),
        h('div', { className: 'nai-s-row' }, btn(t('refresh'), () => {
          loadLlm()
          loadLlmModels()
          if (agLlm) loadAgLlm(true)
        }, { kind: 'ghost', size: 's' }))
      ),
      panelCard(
        t('sidePresets'),
        presetData?.error
          ? t('failed')
          : presetEdit.id === ''
            ? t('sidePresetsSum')
            : `${presetEdit.builtin ? t('sidePresetBuiltin') : t('sidePresetCustom')} · ${presetEdit.name}`,
        false,
        presetData?.error
          ? h('p', { className: 'nai-s-hint', style: { color: 'var(--bad)' } }, presetData.error)
          : presetData === null
            ? h('p', { className: 'nai-s-hint' }, t('loading'))
            : h(
                'div',
                { className: 'nai-s-stack' },
                seg(presetTab, (next) => {
                  setPresetTab(next)
                  setPresetPreview(null)
                }, [['write', t('sidePresetWrite')], ['dna', t('sidePresetDna')]]),
                h('p', { className: 'nai-s-hint' }, presetTab === 'write' ? t('sidePresetWriteHint') : t('sidePresetDnaHint')),
                h(
                  'label',
                  { className: 'nai-s-field' },
                  h('span', { className: 'nai-s-label' }, t('sidePresetActive')),
                  h(
                    'select',
                    { className: 'nai-s-in', value: presetEdit.id, onChange: (event) => onPresetSelect(event.target.value) },
                    (presetData?.kinds?.[presetTab]?.items ?? []).map((item) =>
                      h('option', { key: item.id, value: item.id }, item.builtin ? `${item.name}（${t('sidePresetBuiltin')}）` : item.name)
                    )
                  )
                ),
                h(
                  'label',
                  { className: 'nai-s-field' },
                  h('span', { className: 'nai-s-label' }, t('sidePresetName')),
                  h('input', {
                    className: 'nai-s-in',
                    value: presetEdit.name,
                    onChange: (event) => setPresetEdit((prev) => ({ ...prev, name: event.target.value }))
                  })
                ),
                (presetEdit.segments ?? []).map((segment, index) =>
                  h(
                    'div',
                    { key: segment.id ?? index, className: 'nai-s-card', style: { padding: 8 } },
                    h(
                      'div',
                      { className: 'nai-s-row' },
                      h(
                        'label',
                        { className: 'nai-s-field', style: { flex: '1 1 160px' } },
                        h('span', { className: 'nai-s-label' }, t('sideSegName')),
                        h('input', {
                          className: 'nai-s-in',
                          value: segment.name ?? '',
                          onChange: (event) => patchSegment(index, { name: event.target.value })
                        })
                      ),
                      h(
                        'label',
                        { className: 'nai-s-field', style: { flex: '0 1 110px' } },
                        h('span', { className: 'nai-s-label' }, t('sideSegRole')),
                        h(
                          'select',
                          {
                            className: 'nai-s-in',
                            value: segment.role ?? 'user',
                            onChange: (event) => patchSegment(index, { role: event.target.value })
                          },
                          ['system', 'user', 'assistant'].map((role) =>
                            h('option', { key: role, value: role }, t(`sideSegRole_${role}`))
                          )
                        )
                      ),
                      h(
                        'label',
                        { className: 'nai-s-check-inline', style: { flex: 'none' } },
                        h('input', {
                          type: 'checkbox',
                          checked: segment.enabled !== false,
                          onChange: (event) => patchSegment(index, { enabled: event.target.checked })
                        }),
                        t('sideSegEnabled')
                      ),
                    ),
                    h('textarea', {
                      className: 'nai-s-in nai-s-mono',
                      rows: 5,
                      spellCheck: false,
                      value: segment.content ?? '',
                      onChange: (event) => patchSegment(index, { content: event.target.value })
                    }),
                    h(
                      'div',
                      { className: 'nai-s-row', style: { marginTop: 4 } },
                      btn(t('sideSegUp'), () => moveSegment(index, -1), { kind: 'ghost', size: 's', disabled: index === 0 }),
                      btn(t('sideSegDown'), () => moveSegment(index, 1), { kind: 'ghost', size: 's', disabled: index === presetEdit.segments.length - 1 }),
                      btn(t('sideSegInsertBefore'), () => addSegment(index), { kind: 'ghost', size: 's' }),
                      btn(t('sideSegInsertAfter'), () => addSegment(index + 1), { kind: 'ghost', size: 's' }),
                      h('span', { className: 'nai-s-sp' }),
                      btn(t('sideSegDelete'), () => removeSegment(index), { kind: 'ghost', size: 's' })
                    )
                  )
                ),
                h('div', { className: 'nai-s-row' }, btn(t('sideSegAdd'), () => addSegment(presetEdit.segments.length), { kind: 'ghost', size: 's' })),
                h(
                  'div',
                  { className: 'nai-s-row' },
                  btn(t('save'), onPresetSave, { kind: 'primary', size: 's', disabled: busy === 'presets' }),
                  btn(t('sidePresetNew'), onPresetCreate, { kind: 'ghost', size: 's', disabled: busy === 'presets', title: t('sidePresetNewHint') }),
                  btn(t('sidePresetDuplicate'), onPresetDuplicate, { kind: 'ghost', size: 's', disabled: busy === 'presets', title: t('sidePresetDuplicateHint') }),
                  btn(t('sidePresetReset'), onPresetReset, { kind: 'ghost', size: 's', disabled: busy === 'presets' }),
                  btn(
                    confirmKey === 'preset:del' ? t('sideConfirmDelete') : t('sidePresetDelete'),
                    () => confirmThen('preset:del', onPresetDelete),
                    {
                      kind: 'ghost',
                      size: 's',
                      disabled: busy === 'presets' || presetEdit.builtin || presetEdit.id === ''
                    }
                  ),
                  h('span', { className: 'nai-s-sp' }),
                  btn(t('sidePresetPreview'), onPresetPreview, { kind: 'ghost', size: 's', disabled: busy === 'presets' }),
                  btn(t('sidePresetExport'), onPresetExport, { kind: 'ghost', size: 's' }),
                  btn(t('sidePresetImport'), () => presetFileInput.current?.click(), { kind: 'ghost', size: 's' }),
                  h('input', {
                    ref: presetFileInput,
                    type: 'file',
                    accept: 'application/json,.json',
                    hidden: true,
                    onChange: onPresetImportChosen
                  })
                ),
                h('p', { className: 'nai-s-hint' }, t('sidePresetNamedHint')),
                presetPreview === null
                  ? null
                  : h(
                      'div',
                      { className: 'nai-s-stack' },
                      h(
                        'p',
                        { className: 'nai-s-hint' },
                        `${t('sidePresetPreviewFound')} ${presetPreview.preset?.name ?? ''}${presetPreview.preset?.builtin ? `（${t('sidePresetBuiltin')}）` : ''}`
                      ),
                      h(
                        'label',
                        { className: 'nai-s-field' },
                        h('span', { className: 'nai-s-label' }, 'system'),
                        h('textarea', { className: 'nai-s-in nai-s-mono', rows: 8, readOnly: true, value: presetPreview.system ?? '' })
                      ),
                      presetPreview.toolCall === true && presetPreview.tool !== null
                        ? h(
                            'label',
                            { className: 'nai-s-field' },
                            h('span', { className: 'nai-s-label' }, 'tool (submit_caption)'),
                            h('textarea', {
                              className: 'nai-s-in nai-s-mono',
                              rows: 10,
                              readOnly: true,
                              value: JSON.stringify(presetPreview.tool, null, 2)
                            })
                          )
                        : null,
                      presetPreview.argon
                        ? h(
                            'label',
                            { className: 'nai-s-field' },
                            h('span', { className: 'nai-s-label' }, 'argon tools'),
                            h('textarea', {
                              className: 'nai-s-in nai-s-mono',
                              rows: 12,
                              readOnly: true,
                              value: JSON.stringify(presetPreview.argon.tools, null, 2)
                            })
                          )
                        : null,
                      (presetPreview.messages ?? []).map((message, index) =>
                        h(
                          'label',
                          { key: index, className: 'nai-s-field' },
                          h('span', { className: 'nai-s-label' }, String(message.role)),
                          h('textarea', { className: 'nai-s-in nai-s-mono', rows: 5, readOnly: true, value: String(message.content ?? '') })
                        )
                      )
                    )
              )
      ),
      h(
        'details',
        { ref: logCardRef, className: 'nai-s-card' },
        h(
          'summary',
          null,
          h('span', { className: 'nai-s-card-title' }, t('sideLog')),
          h(
            'span',
            { className: 'nai-s-card-sum nai-s-mono' },
            logData?.entries
              ? `${logData.entries.length} ${t('sideLogItems')}${logData.entries.some((row) => row.level === 'error') ? ` · ${logData.entries.filter((row) => row.level === 'error').length} ${t('sideLogErrors')}` : ''}`
              : ''
          )
        ),
        h(
          'div',
          { className: 'nai-s-card-body' },
          h('p', { className: 'nai-s-hint' }, t('sideLogHint')),
          h(
            'div',
            { className: 'nai-s-row' },
            [['all', t('sideLogAll')], ['write', t('sideLogWrite')], ['render', t('sideLogRender')], ['dna', t('sideLogDna')], ['character', t('sideLogCharacter')], ['error', t('sideLogErrorsOnly')]].map(([key, text]) =>
              h('button', { key, type: 'button', className: 'nai-s-chip', 'aria-pressed': logFilter === key ? 'true' : 'false', onClick: () => setLogFilter(key) }, text)
            )
          ),
          logData?.error
            ? h('p', { className: 'nai-s-hint', style: { color: 'var(--bad)' } }, logData.error)
            : !logData || logData.entries.length === 0
              ? h('div', { className: 'nai-s-empty' }, logBusy ? t('loading') : t('sideLogEmpty'))
              : h(
                  'div',
                  { className: 'nai-s-loglist' },
                  logData.entries.map((entry) =>
                    h(
                      'div',
                      { key: entry.id, className: 'nai-s-logrow', 'data-level': entry.level, 'data-log-id': entry.id, 'data-open': logOpenId === entry.id ? '1' : undefined },
                      h(
                        'button',
                        { type: 'button', className: 'nai-s-logrow-head', 'aria-expanded': logOpenId === entry.id ? 'true' : 'false', onClick: () => setLogOpenId(logOpenId === entry.id ? '' : entry.id) },
                        h('span', { className: 'nai-s-logrow-time nai-s-mono' }, wbLogTime(entry.at)),
                        h('span', { className: 'nai-s-logrow-event' }, t(`sideLogEvent_${entry.event}`) === `sideLogEvent_${entry.event}` ? entry.event : t(`sideLogEvent_${entry.event}`)),
                        h('span', { className: 'nai-s-logrow-sum' }, entry.summary || entry.message || '')
                      ),
                      logOpenId === entry.id
                        ? h(
                            'div',
                            { className: 'nai-s-logrow-body' },
                            h('pre', { className: 'nai-s-logjson' }, JSON.stringify(entry, null, 2)),
                            h('div', null, btn(t('sideCopy'), () => copyTextToClipboard(JSON.stringify(entry, null, 2)).then(() => setNotice(t('sideCopied'))).catch(() => {}), { kind: 'ghost', size: 's' }))
                          )
                        : null
                    )
                  )
                ),
          h(
            'div',
            { className: 'nai-s-row' },
            btn(logBusy ? t('loading') : t('refresh'), () => loadLogs(logFilter), { kind: 'ghost', size: 's', disabled: logBusy }),
            h('a', { className: 'nai-s-btn', 'data-kind': 'ghost', 'data-size': 's', href: `${API}/logs/download?day=${new Date().toLocaleDateString('sv-SE')}`, download: '' }, t('sideLogDownload')),
            h('span', { className: 'nai-s-sp' }),
            btn(confirmKey === 'logs:clear' ? t('sideConfirmDelete') : t('sideLogClear'), () => confirmThen('logs:clear', onClearLogs), { kind: 'danger', size: 's', disabled: logBusy })
          ),
          logData?.dir ? h('div', { className: 'nai-s-path' }, `${t('sideLogDir')}: ${logData.dir}`) : null,
          Array.isArray(logData?.days) && logData.days.length > 0
            ? h('p', { className: 'nai-s-hint nai-s-mono' }, logData.days.slice(0, 7).map((day) => `${day.day} ${day.count}`).join(' · '))
            : null
        )
      ),
      panelCard(
        t('keys'),
        keySum ? `${keySum.usableKeyCount}/${keySum.keyCount} · ${t('concurrency')} ${keySum.concurrency}` : '',
        false,
        h('p', { className: 'nai-s-hint' }, t('sideKeysHint')),
        (status?.keys ?? []).length === 0
          ? null
          : h(
              'div',
              null,
              (status?.keys ?? []).map((key) =>
                h(
                  'div',
                  { key: key.id, className: 'nai-s-keyrow' },
                  h('span', {
                    className: 'nai-s-dot',
                    'data-ok': !key.enabled ? '0' : key.status === 'healthy' ? '1' : key.status === 'cooldown' ? 'w' : undefined
                  }),
                  h('span', { style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, key.label || t('sideUnnamedKey')),
                  h(
                    'span',
                    { className: 'nai-s-keyrow-acts' },
                    btn(key.enabled ? t('keyDisable') : t('keyEnable'), () => onKeyAction('/keys/update', { id: key.id, enabled: !key.enabled }), { size: 's' }),
                    btn(t('keyRemove'), () => onKeyAction('/keys/remove', { id: key.id }), { size: 's', kind: 'danger' })
                  ),
                  h(
                    'span',
                    { className: 'nai-s-mono', style: { color: 'var(--ink3)' } },
                    `${key.fingerprint} · ${key.status}${key.completed > 0 ? ` · ${key.completed}` : ''}${
                      key.subscription?.tier !== null && key.subscription?.tier !== undefined ? ` · tier ${key.subscription.tier}` : ''
                    }`
                  )
                )
              )
            ),
        (keySum?.keyIssues ?? []).map((issue) =>
          h('p', { key: issue.id, className: 'nai-s-hint', style: { color: 'var(--bad)' } }, `${issue.label}：${issue.error}`)
        ),
        h(
          'div',
          { className: 'nai-s-grid' },
          h('input', { className: 'nai-s-in', placeholder: t('keyLabel'), value: newLabel, onChange: (event) => setNewLabel(event.target.value) }),
          h('input', {
            className: 'nai-s-in nai-s-mono',
            type: 'password',
            autoComplete: 'off',
            placeholder: 'pst-…',
            value: newToken,
            onChange: (event) => setNewToken(event.target.value)
          })
        ),
        h(
          'div',
          { className: 'nai-s-row' },
          btn(t('keyAdd'), () => onKeyAction('/keys/add', { label: newLabel, token: newToken }), {
            kind: 'primary',
            disabled: busy === 'key:/keys/add' || newToken.trim() === ''
          }),
          btn(t('keyVerify'), () => onKeyAction('/keys/verify', {}), { disabled: busy === 'key:/keys/verify' })
        )
      ),
      props.studio ? null : panelCard(
        t('sideChat'),
        `${t('sideCodeBtnShort')} ${onOff(status?.codeButtons === true)} · ${t('sideAutoShort')} ${onOff(status?.autoGenerate === true)}`,
        false,
        switchRow(t('sideCodeBtn'), t('codeButtonsHint'), status?.codeButtons === true, onToggleCodeButtons, busy === 'codeButtons'),
        switchRow(t('sideAuto'), t('autoHint'), status?.autoGenerate === true, onToggleAuto, busy === 'auto'),
        h('p', { className: 'nai-s-hint' }, t('inlineHint'))
      ),
      panelCard(
        t('sideWriterCard'),
        `${t('sideToolCall')} ${onOff(status?.writerToolCall === true)}`,
        false,
        switchRow(
          t('sideToolCall'),
          t('sideToolCallHint'),
          status?.writerToolCall === true,
          () => onToggleWriterOption('writerToolCall'),
          busy === 'writer:writerToolCall'
        )
      ),
      indexCard(),
      panelCard(
        t('sideDirs'),
        `×${form.maxImagesPerCall ?? '—'} · keep ${form.keepImages ?? '—'}`,
        false,
        field('outputDir', t('outputDir'), { mono: true }),
        field('sourceDir', t('sideSourceDir'), { mono: true, placeholder: status?.sourceDir ?? '' }),
        h(
          'div',
          { className: 'nai-s-grid' },
          field('maxImagesPerCall', t('guard'), { type: 'number', min: 1, max: 16, mono: true }),
          field('keepImages', t('keepImages'), { type: 'number', min: 0, mono: true })
        ),
        h(
          'label',
          { className: 'nai-s-row', style: { gap: '6px', cursor: 'pointer', marginTop: '4px' } },
          h('input', {
            type: 'checkbox',
            checked: form.inlinePreviewJpg !== false,
            onChange: (event) => setForm((prev) => ({ ...prev, inlinePreviewJpg: event.target.checked }))
          }),
          h('span', { className: 'nai-s-label', style: { margin: 0 } }, t('sideInlinePreviewJpg'))
        ),
        form.inlinePreviewJpg !== false
          ? h(
              'div',
              { className: 'nai-s-grid' },
              field('inlinePreviewQuality', t('sideInlinePreviewQuality'), { type: 'number', min: 40, max: 95, mono: true }),
              field('inlinePreviewMaxEdge', t('sideInlinePreviewMaxEdge'), { type: 'number', min: 0, max: 4096, step: 64, mono: true })
            )
          : null,
        h('p', { className: 'nai-s-hint' }, t('sideInlinePreviewHint')),
        h('p', { className: 'nai-s-hint' }, t('sideDirsHint'))
      ),
      panelCard(
        t('sideHealth'),
        doctor === null ? t('sideHealthIdle') : failed.length === 0 ? t('sideHealthOk') : `${failed.length} ${t('sideHealthFail')}`,
        false,
        h('p', { className: 'nai-s-hint' }, t('sideHealthHint')),
        h('div', null, btn(busy === 'doctor' ? t('sideHealthRunning') : t('sideHealthRun'), onDoctor, { disabled: busy === 'doctor' })),
        doctor === null
          ? null
          : h(
              'div',
              { className: 'nai-s-checks' },
              [...failed, ...(doctor.checks ?? []).filter((check) => check.ok)].map((check, index) =>
                h(
                  'div',
                  { key: `${index}:${check.name}`, className: 'nai-s-check' },
                  h('span', { className: 'nai-s-dot', 'data-ok': check.ok ? '1' : '0' }),
                  h(
                    'span',
                    { className: 'nai-s-check-name' },
                    check.name,
                    !check.ok && check.detail ? h('span', { className: 'nai-s-check-detail' }, String(check.detail).slice(0, 220)) : null
                  )
                )
              )
            )
      )
    )

    // ------------------------------------------------------------- about --
    const aboutPane = h(AboutTab, {
      visible: sideNav === 'about',
      about,
      updateJob,
      checking: updateChecking,
      applying: updateApplying,
      form,
      setForm,
      onCheckUpdate,
      onApplyUpdate,
      onRunDoctor: () => {
        setSideNav('settings')
        onDoctor()
      },
      onToast: pushToast,
      t
    })

    // ------------------------------------------------------------- frame --
    const hasUpdateBadge = about?.update?.pendingRestart === true || about?.update?.available === true
    const navItems = [
      ['create', t('sideNavCreate')],
      ['edit', t('sideNavEdit')],
      ['gallery', t('sideNavGallery')],
      ['library', t('sideNavLibrary')],
      ['settings', t('sideNavSettings')],
      ['about', t('sideNavAbout')]
    ]

    const paletteCommands = [
      ...navItems.map(([key, text]) => ({
        id: `nav:${key}`,
        group: t('cmdGroupNav'),
        title: text,
        run: () => setSideNav(key)
      })),
      { id: 'act:render', group: t('cmdGroupAction'), title: t('sideRender'), hint: 'Ctrl+↵', run: () => { setSideNav('create'); onRender() } },
      { id: 'act:write', group: t('cmdGroupAction'), title: t('sideWrite'), run: () => { setSideNav('create'); onWrite() } },
      { id: 'act:balance', group: t('cmdGroupAction'), title: t('sideBalanceRefresh'), run: () => loadBalance() },
      { id: 'act:update', group: t('cmdGroupAction'), title: t('aboutCheckNow'), run: () => { setSideNav('about'); onCheckUpdate(true) } },
      { id: 'act:doctor', group: t('cmdGroupAction'), title: t('sideHealthRun'), run: () => { setSideNav('settings'); onDoctor() } },
      { id: 'art:none', group: t('cmdGroupArtist'), title: t('artistNone'), run: () => onPickArtist(-1) },
      ...artists.slice(0, 80).map((row) => ({
        id: `art:${row.id}`,
        group: t('cmdGroupArtist'),
        title: row.name,
        hint: `#${row.id}`,
        keywords: row.group || '',
        run: () => onPickArtist(row.id)
      })),
      ...modelOptions.map((m) => ({
        id: `model:${m.id}`,
        group: t('cmdGroupModel'),
        title: m.label ?? m.id,
        hint: m.family || '',
        run: () => {
          setModelCustom(false)
          setForm((prev) => ({ ...prev, model: m.id }))
          pushToast(`${t('model')}: ${m.label ?? m.id}`)
        }
      })),
      ...charList.slice(0, 40).map((row) => ({
        id: `char:${row.id}`,
        group: t('cmdGroupChar'),
        title: row.name,
        keywords: (row.keywords ?? []).join(' '),
        run: () => {
          addRow(rowFromCharacter(row))
          setSideNav('create')
          pushToast(`＋ ${row.name}`)
        }
      }))
    ]

    const sideFrame = h(
      'div',
      { className: 'nai-s', ref: panelRoot },
      h(
        'div',
        { className: 'nai-s-shell' },
        // Wide-screen left navigation rail (shown at >= 1100px on plugin page via CSS)
        h(
          'nav',
          { className: 'nai-s-rail', 'aria-label': t('title') },
          navItems.map(([key, text]) =>
            h(
              'button',
              {
                key,
                type: 'button',
                className: 'nai-s-rail-btn',
                'aria-selected': sideNav === key ? 'true' : 'false',
                onClick: () => setSideNav(key)
              },
              h(NavIcon, { name: key, size: 15 }),
              h('span', { style: { flex: 1 } }, text),
              key === 'about' && hasUpdateBadge
                ? h('span', { className: 'nai-s-tab-dot', 'data-ready': about?.update?.pendingRestart ? '1' : undefined })
                : null
            )
          ),
          h(
            'div',
            { className: 'nai-s-rail-foot' },
            h(
              'button',
              { type: 'button', className: 'nai-s-rail-btn', onClick: () => setCmdOpen(true) },
              h(NavIcon, { name: 'search', size: 14 }),
              h('span', { style: { flex: 1 } }, t('cmdOpenBtn')),
              h('kbd', { className: 'nai-s-kbd' }, 'Ctrl+K')
            ),
            h(
              'div',
              { className: 'nai-s-rail-ver' },
              h('span', null, `v${about?.version || status?.version || '—'}`),
              hasUpdateBadge
                ? h('span', { className: 'nai-s-tab-dot', 'data-ready': about?.update?.pendingRestart ? '1' : undefined })
                : null
            )
          )
        ),
        h(
          'div',
          { className: 'nai-s-main' },
          h(
            'div',
            { className: 'nai-s-head' },
            h(
              'div',
              { className: 'nai-s-status-bar' },
              h(
                'button',
                { type: 'button', className: 'nai-s-status', title: t('sideNavSettings'), onClick: () => setSideNav('settings') },
                h('span', { className: 'nai-s-dot', 'data-ok': status === null ? undefined : credentialOk ? '1' : '0' }),
                h(
                  'span',
                  { className: 'nai-s-status-txt' },
                  credentialOk ? t('sideTokenOk') : t('sideTokenMissing'),
                  ' · ',
                  h(
                    'span',
                    { className: 'nai-s-mono' },
                    `${status?.model ?? ''}${keySum && keySum.keyCount > 1 ? ` · ${keySum.usableKeyCount} keys` : ''}`
                  )
                )
              ),
              h(QuotaGauge, {
                balance,
                busy: balanceBusy,
                credentialOk,
                onRefresh: loadBalance,
                onOpenSettings: () => setSideNav('settings'),
                t
              }),
              hasUpdateBadge
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'nai-s-pill',
                      'data-tone': about?.update?.pendingRestart ? 'ok' : 'warn',
                      onClick: () => setSideNav('about')
                    },
                    about?.update?.pendingRestart ? t('aboutStatusReady') : `${about?.update?.latest?.tag || 'New'}`
                  )
                : null,
              h(
                'button',
                { type: 'button', className: 'nai-s-cmd-trigger', title: `${t('cmdPaletteTitle')} (Ctrl+K)`, onClick: () => setCmdOpen(true) },
                h(NavIcon, { name: 'search', size: 12 }),
                h('kbd', { className: 'nai-s-kbd', style: { border: 0, padding: 0, background: 'none' } }, '⌘K')
              )
            ),
            h(
              'div',
              { className: 'nai-s-nav', role: 'tablist' },
              navItems.map(([key, text]) =>
                h(
                  'button',
                  {
                    key,
                    type: 'button',
                    role: 'tab',
                    className: 'nai-s-tab',
                    'aria-selected': sideNav === key ? 'true' : 'false',
                    onClick: () => setSideNav(key)
                  },
                  h(
                    'span',
                    { className: 'nai-s-tab-inner' },
                    text,
                    key === 'about' && hasUpdateBadge
                      ? h('span', { className: 'nai-s-tab-dot', 'data-ready': about?.update?.pendingRestart ? '1' : undefined })
                      : null
                  )
                )
              )
            )
          ),
          pendingInpaintName
            ? h(
                'div',
                { className: 'nai-s-flash', 'data-tone': 'warn', role: 'alert' },
                h('span', null, t('chatDiscardMask')),
                h('button', {
                  type: 'button',
                  className: 'nai-s-flash-link',
                  onClick: () => {
                    const target = pendingInpaintName
                    setPendingInpaintName('')
                    editRender(target)
                  }
                }, t('chatConfirmSwitch')),
                h('button', { type: 'button', onClick: () => setPendingInpaintName('') }, t('sideCancel'))
              )
            : null,
          error
            ? h(
                'div',
                { className: 'nai-s-flash', 'data-tone': 'bad', role: 'alert' },
                h('span', null, error),
                pendingInpaintName
            ? h(
                'div',
                { className: 'nai-s-flash', 'data-tone': 'warn', role: 'alert' },
                h('span', null, t('chatDiscardMask')),
                h('button', {
                  type: 'button',
                  className: 'nai-s-flash-link',
                  onClick: () => {
                    const target = pendingInpaintName
                    setPendingInpaintName('')
                    editRender(target)
                  }
                }, t('chatConfirmSwitch')),
                h('button', { type: 'button', onClick: () => setPendingInpaintName('') }, t('sideCancel'))
              )
            : null,
          errorLog && errorLog.message === error ? h('button', { type: 'button', className: 'nai-s-flash-link', onClick: () => openLogEntry(errorLog.id) }, t('sideLogOpen')) : null,
                h('button', { type: 'button', 'aria-label': '×', onClick: () => { setError(''); setErrorLog(null) } }, '×')
              )
            : null,
          rendering
            ? h(
                'div',
                { className: 'nai-s-flash', 'data-tone': 'busy', role: 'status' },
                h(
                  'span',
                  null,
                  [
                    `${renderStageText} (${elapsed}s)`,
                    renderProgress && renderProgress.received > 0
                      ? ` · ${t('sideRenderReceived')} ${formatBytes(renderProgress.received)}${renderProgress.total ? ` / ${formatBytes(renderProgress.total)}` : ''}`
                      : ''
                  ].join('')
                ),
                h('button', { type: 'button', onClick: onCancelRender }, t('sideCancel'))
              )
            : null,
          h('div', { className: 'nai-s-body' }, createPane, editPane, galleryPane, libraryPane, settingsPane, aboutPane),
          dirty
            ? h(
                'div',
                { className: 'nai-s-savebar' },
                btn(busy === 'save' ? t('saving') : t('save'), onSave, { kind: 'primary', disabled: busy === 'save' }),
                btn(t('sideDiscard'), () => setForm({ ...baseline, token: '' }), { kind: 'ghost', size: 's', disabled: baseline === null }),
                h('span', null, t('sideUnsaved'))
              )
            : null
        )
      ),
      h('input', { ref: fileInput, type: 'file', accept: 'image/png,image/jpeg,image/webp', onChange: onFileChosen, hidden: true }),
      h('datalist', { id: 'nai-s-samplers' }, SAMPLERS.map((name) => h('option', { key: name, value: name }))),
      h('datalist', { id: 'nai-s-models' }, MODELS.map((name) => h('option', { key: name, value: name }))),
      sourcePickerModal,
      galleryPickerModal,
      h(CollectionPickerModal, {
        target: collectTarget,
        folders: collectTarget?.kind === 'gallery' ? galleryFolders : artistFolders,
        busy: busy === 'collect',
        onPickFolder: onConfirmCollectFolder,
        onCreateAndPick: onCreateAndCollectFolder,
        onClose: () => setCollectTarget(null),
        t
      }),
      h(CommandPalette, { open: cmdOpen, onClose: () => setCmdOpen(false), commands: paletteCommands, t }),
      h(ToastStack, { toasts, onDismiss: dismissToast })
    )
    return props.layout === 'side' ? sideFrame : h('div', { className: 'nai-s-page' }, sideFrame)
  }
}


module.exports = { NaiPanel }
