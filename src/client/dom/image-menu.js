/**
 * Right-click context menu for images produced by this plugin.
 */
const IMG_ATTR = 'data-nai-imagegen-image'
const GENERATED_ALT = '生成图片'

let imageMenu = null
let imageMenuTimer = null

function nameFromSrc(image) {
  const src = String(image?.getAttribute?.('src') ?? image?.src ?? '')
  const last = src.split(/[?#]/)[0].split(/[\\/]/).pop() ?? ''
  if (!/\.(png|jpe?g|webp)$/i.test(last)) return ''
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

function isOurOutput(image) {
  const src = String(image?.getAttribute?.('src') ?? image?.src ?? '')
  const alt = String(image?.getAttribute?.('alt') ?? '')
  if (alt === GENERATED_ALT) return true
  if (/_out[\\/]nai[\\/]|[\\/]nai-imagegen[\\/]/i.test(src)) return true
  if (/^nai-\d{8}-\d{6}/i.test(nameFromSrc(image))) return true
  if (/\/attachments\/v1\/objects\//i.test(src)) {
    const width = Number(image?.naturalWidth ?? image?.width ?? 0)
    const height = Number(image?.naturalHeight ?? image?.height ?? 0)
    return width >= 256 && height >= 256
  }
  return false
}

function markImage(image, info = {}) {
  image.setAttribute(IMG_ATTR, '1')
  if (typeof info.name === 'string' && info.name !== '') image.setAttribute('data-nai-name', info.name)
  if (typeof info.path === 'string' && info.path !== '') image.setAttribute('data-nai-path', info.path)
  if (typeof info.kind === 'string' && info.kind !== '') image.setAttribute('data-nai-kind', info.kind)
  return image
}

function closeImageMenu() {
  if (imageMenuTimer !== null) {
    clearTimeout(imageMenuTimer)
    imageMenuTimer = null
  }
  if (imageMenu !== null) {
    imageMenu.remove()
    imageMenu = null
  }
}

async function toPng(blob) {
  const bitmap = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  canvas.getContext('2d').drawImage(bitmap, 0, 0)
  if (typeof bitmap.close === 'function') bitmap.close()
  return await new Promise((resolve, reject) => {
    canvas.toBlob((out) => (out === null ? reject(new Error('转成 PNG 失败')) : resolve(out)), 'image/png')
  })
}

/** Strip `&preview=1` so right-click Copy/Save always fetches the lossless original PNG. */
function originalImageSrc(image) {
  const src = String(image?.src ?? '')
  try {
    const parsed = new URL(src, window.location?.href || 'http://127.0.0.1')
    if (parsed.searchParams.has('preview')) {
      parsed.searchParams.delete('preview')
      return parsed.toString()
    }
  } catch {
    // ignore malformed URL
  }
  return src.replace(/([?&])preview=1(?:&|$)/, (_m, sep) => (sep === '?' ? '?' : '')).replace(/\?$/, '')
}

async function copyImageToClipboard(image) {
  if (navigator.clipboard === undefined || typeof ClipboardItem === 'undefined') {
    throw new Error('这个环境不支持把图片写进剪贴板')
  }
  const response = await fetch(originalImageSrc(image))
  if (!response.ok) throw new Error(`读取图片失败（HTTP ${response.status}）`)
  const blob = await response.blob()
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob.type === 'image/png' ? blob : await toPng(blob) })])
}

async function copyTextToClipboard(value) {
  if (navigator.clipboard === undefined || typeof navigator.clipboard.writeText !== 'function') {
    throw new Error('这个环境不支持写剪贴板')
  }
  await navigator.clipboard.writeText(value)
}

function openImageMenu(image, x, y, t) {
  closeImageMenu()
  const name = image.getAttribute('data-nai-name') ?? ''
  const path = image.getAttribute('data-nai-path') ?? ''
  const status = document.createElement('div')
  status.style.cssText = 'font-size:11px;color:var(--dsw-alias-label-tertiary,#888);padding:2px 8px;min-height:14px'

  const run = async (label, action) => {
    status.textContent = `${label}…`
    try {
      await action()
      status.textContent = `${label} ✓`
      if (imageMenuTimer !== null) clearTimeout(imageMenuTimer)
      imageMenuTimer = setTimeout(closeImageMenu, 700)
    } catch (error) {
      status.textContent = `${label} 失败：${error.message}`
    }
  }

  const item = (label, action) => {
    const row = document.createElement('button')
    row.type = 'button'
    row.textContent = label
    row.style.cssText =
      'display:block;width:100%;text-align:left;padding:6px 10px;font-size:12px;cursor:pointer;' +
      'border:0;background:transparent;color:inherit;border-radius:var(--dsw-radius-sm,4px)'
    row.addEventListener('mouseenter', () => {
      row.style.background = 'var(--dsw-alias-fill-l1,rgba(127,127,127,0.12))'
    })
    row.addEventListener('mouseleave', () => {
      row.style.background = 'transparent'
    })
    row.addEventListener('click', (event) => {
      event.stopPropagation()
      run(label, action)
    })
    return row
  }

  const menu = document.createElement('div')
  menu.setAttribute(IMG_ATTR, '1')
  menu.style.cssText =
    'position:fixed;z-index:2147483000;min-width:172px;padding:4px;' +
    'border-radius:var(--dsw-radius-md,6px);border:1px solid var(--dsw-alias-border-l1,#d0d0d5);' +
    'background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,inherit);' +
    'box-shadow:0 6px 24px rgba(0,0,0,0.18);font-size:12px'
  menu.append(
    item(t('copyImage'), () => copyImageToClipboard(image)),
    ...(name === '' ? [] : [item(t('copyName'), () => copyTextToClipboard(name))]),
    ...(path === '' ? [] : [item(t('copyPath'), () => copyTextToClipboard(path))]),
    ...(name === ''
      ? []
      : [
          item(t('saveAs'), async () => {
            const response = await fetch(originalImageSrc(image))
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
            const blob = await response.blob()
            const url = URL.createObjectURL(blob)
            const anchor = document.createElement('a')
            anchor.href = url
            anchor.download = name
            document.body.append(anchor)
            anchor.click()
            anchor.remove()
            setTimeout(() => URL.revokeObjectURL(url), 4000)
          })
        ]),
    status
  )
  document.body.append(menu)
  const box = menu.getBoundingClientRect()
  menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - box.width - 4))}px`
  menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - box.height - 4))}px`
  imageMenu = menu
}

function installImageMenu(t) {
  if (typeof document === 'undefined') return () => {}
  const onContextMenu = (event) => {
    const target = event.target
    if (target === null || typeof target.closest !== 'function') return
    let image = target.closest(`img[${IMG_ATTR}]`)
    if (image === null) {
      const candidate = target.closest('img')
      if (candidate !== null && isOurOutput(candidate)) {
        markImage(candidate, { kind: 'transcript', name: nameFromSrc(candidate) })
        image = candidate
      }
    }
    if (image === null) return
    event.preventDefault()
    event.stopPropagation()
    openImageMenu(image, event.clientX, event.clientY, t)
  }
  const onDismiss = () => closeImageMenu()
  const onKey = (event) => {
    if (event.key === 'Escape') closeImageMenu()
  }
  document.addEventListener('contextmenu', onContextMenu, true)
  document.addEventListener('click', onDismiss, true)
  document.addEventListener('scroll', onDismiss, true)
  document.addEventListener('keydown', onKey, true)
  return () => {
    closeImageMenu()
    document.removeEventListener('contextmenu', onContextMenu, true)
    document.removeEventListener('click', onDismiss, true)
    document.removeEventListener('scroll', onDismiss, true)
    document.removeEventListener('keydown', onKey, true)
  }
}

module.exports = {
  IMG_ATTR,
  GENERATED_ALT,
  isOurOutput,
  nameFromSrc,
  markImage,
  closeImageMenu,
  copyImageToClipboard,
  copyTextToClipboard,
  openImageMenu,
  installImageMenu
}
