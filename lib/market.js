/**
 * dsh-nai-imagegen — the tag market 「标签超市」.
 *
 * A clickable palette of tags, fed by a catalog the user imports whole. Supports:
 *   1. nai-dbgen's tag envelope (`{ schemaVersion: 1, kind: "tag", libraries, entries }`),
 *      including both `·`-separated keys (`服装·上衣·衬衫`), full-width colon keys
 *      (`背景：卧室`, `动作/姿势/性爱：...`), and single-segment keys (`精灵`, `汉服`)
 *      which automatically inherit their owning library's name as category prefix.
 *   2. SillyTavern world-book JSON (`{ entries: { "0": { uid, comment, key, content } } }`),
 *      converted into a single-library tag catalog on import.
 *
 * Explicit catalog imports replace the file. Smart imports and online sync
 * merge by library id under the same lock as the final atomic write.
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { STATE_DIR } from './config.js'
import { atomicWriteFile, fileRevision, withFileLock } from './json-store.js'

/** The catalog file. */
export const MARKET_FILE = join(STATE_DIR, 'market.json')
/** How many problems a refusal lists before summarising the rest. */
const MAX_LISTED = 6
/** Cached market catalog keyed by file revision. */
let marketCache = null
let marketStamp = null

/** Split a category/key string on `·` or full-width `：`. */
function splitKeySegments(text) {
  return String(text ?? '')
    .split(/[·：]/)
    .map((part) => part.trim())
}

/**
 * Normalize one entry's `key` into a `·`-separated path of at least 2 segments.
 *
 * - `背景：卧室` -> `['背景', '卧室']`
 * - `动作/姿势/性爱：其他版本1·变体` -> `['动作/姿势/性爱', '其他版本1', '变体']`
 * - Single-segment `精灵` in library `标签库 9.5 · 特征` -> `['标签库 9.5', '特征', '精灵']`
 *
 * Returns `{ parts, emptySegment }` so validation can still catch malformed
 * keys like `服装··衬衫` or blank keys.
 */
export function normalizeKeyParts(rawKey, libraryName = '') {
  const key = String(rawKey ?? '').trim()
  if (key === '') return { parts: [], emptySegment: true }
  const rawParts = splitKeySegments(key)
  if (rawParts.some((part) => part === '')) return { parts: rawParts, emptySegment: true }
  if (rawParts.length >= 2) return { parts: rawParts, emptySegment: false }
  const libParts = splitKeySegments(libraryName).filter(Boolean)
  if (libParts.length > 0) return { parts: [...libParts, rawParts[0]], emptySegment: false }
  return { parts: rawParts, emptySegment: false }
}

/**
 * Convert a SillyTavern world-book JSON (`{ entries: { "0": { ... } } }`) into
 * a tag-market catalog envelope so users can import world books directly.
 */
export function worldBookToCatalog(raw, fallbackName = '世界书标签库') {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  if (raw.kind !== undefined || Array.isArray(raw.entries) || raw.entries === null || typeof raw.entries !== 'object') return null
  const rows = Object.values(raw.entries).filter((row) => row !== null && typeof row === 'object')
  if (rows.length === 0) return null
  const looksLikeWorldBook = rows.some((row) => typeof row.content === 'string' && ('comment' in row || 'key' in row || 'uid' in row))
  if (!looksLikeWorldBook) return null
  const libName = String(raw.name ?? fallbackName).trim() || '世界书标签库'
  const libId = `worldbook-${signatureOf(libName)}`
  const entries = []
  rows
    .sort((a, b) => (Number(a.uid) || 0) - (Number(b.uid) || 0))
    .forEach((row, index) => {
      const value = String(row.content ?? '').trim()
      if (value === '') return
      const keyText =
        String(row.comment ?? '').trim() ||
        (Array.isArray(row.key) ? row.key.map((k) => String(k).trim()).filter(Boolean).join(',') : String(row.key ?? '').trim()) ||
        `条目 ${index + 1}`
      entries.push({
        schemaVersion: 1,
        id: `${libId}-${row.uid ?? index}-${index}`,
        libraryId: libId,
        key: keyText,
        value,
        active: row.disable !== true
      })
    })
  if (entries.length === 0) return null
  return {
    schemaVersion: 1,
    kind: 'tag',
    exportedAt: new Date().toISOString(),
    libraries: [{ schemaVersion: 1, id: libId, name: libName, active: true, kind: 'feature' }],
    entries
  }
}

/**
 * Check one catalog against tag-market rules.
 *
 * Accepts `·`-separated keys, `：`-separated keys (`背景：卧室`), and single-segment
 * keys belonging to a named library (`标签库 9.5 · 特征` + `精灵`). Still refuses
 * structurally broken catalogs, duplicate IDs, dangling `libraryId`, empty keys
 * or empty segments (`服装··衬衫`), empty values, and review placeholders.
 *
 * @param catalog - the parsed JSON.
 * @returns the problems found, in Chinese; empty when the catalog is valid.
 */
export function validateCatalog(catalog) {
  const problems = []
  if (catalog === null || typeof catalog !== 'object' || Array.isArray(catalog)) return ['文件内容必须是一个 JSON 对象']
  if (catalog.kind !== 'tag') problems.push(`kind 必须是 "tag"（现在是 ${JSON.stringify(catalog.kind ?? null)}）`)
  if (!Array.isArray(catalog.libraries)) problems.push('缺少 libraries 数组')
  if (!Array.isArray(catalog.entries)) problems.push('缺少 entries 数组')
  if (problems.length > 0) return problems

  const libraryNames = new Map()
  catalog.libraries.forEach((library, index) => {
    const id = typeof library?.id === 'string' ? library.id.trim() : ''
    const name = typeof library?.name === 'string' ? library.name.trim() : ''
    if (id === '') problems.push(`libraries[${index}] 缺少 id`)
    else if (libraryNames.has(id)) problems.push(`库 id 重复：${id}`)
    else libraryNames.set(id, name)
    if (name === '') problems.push(`libraries[${index}] 缺少 name`)
  })

  const entryIds = new Set()
  catalog.entries.forEach((entry, index) => {
    const id = typeof entry?.id === 'string' ? entry.id.trim() : ''
    const where = id === '' ? `entries[${index}]` : `条目 ${id}`
    if (id === '') problems.push(`entries[${index}] 缺少 id`)
    else if (entryIds.has(id)) problems.push(`条目 id 重复：${id}`)
    else entryIds.add(id)
    const libraryId = typeof entry?.libraryId === 'string' ? entry.libraryId.trim() : ''
    if (!libraryNames.has(libraryId)) problems.push(`${where} 的 libraryId「${libraryId}」不存在`)
    const key = typeof entry?.key === 'string' ? entry.key : ''
    const { parts, emptySegment } = normalizeKeyParts(key, libraryNames.get(libraryId) ?? '')
    if (emptySegment || parts.length < 2) {
      problems.push(`${where} 的 key「${key}」至少要有「分类·名称」两段，且每段不能为空`)
    } else if (parts.some((part) => part.startsWith('待审核-') || part.startsWith('待命名-') || part === '待分类')) {
      problems.push(`${where} 的 key「${key}」尚未完成分类或命名审核`)
    }
    if (typeof entry?.value !== 'string' || entry.value.trim() === '') problems.push(`${where} 的 value 为空`)
  })
  if (catalog.entries.length === 0) problems.push('entries 里至少要有一条标签')
  return problems
}

/**
 * A short content hash, so the browser can tell a replaced catalog from the one
 * its inserted-tag records refer to.
 * @param text - the stored file text.
 * @returns 12 hex characters, or `''` for no catalog.
 */
export function signatureOf(text) {
  return text === null || text === '' ? '' : createHash('sha256').update(text).digest('hex').slice(0, 12)
}

/** @returns `{ catalog, signature }`; `catalog` is `null` before the first import. */
export async function loadMarket() {
  const stamp = await fileRevision(MARKET_FILE)
  if (stamp === null) {
    marketCache = null
    marketStamp = null
    return { catalog: null, signature: '' }
  }
  if (marketCache !== null && stamp === marketStamp) return marketCache
  let text
  try {
    text = await readFile(MARKET_FILE, 'utf8')
  } catch {
    return { catalog: null, signature: '' }
  }
  try {
    const result = { catalog: JSON.parse(text.replace(/^\uFEFF/, '')), signature: signatureOf(text) }
    marketCache = result
    marketStamp = stamp
    return result
  } catch {
    // A hand-damaged file reads as "nothing imported" rather than breaking the panel.
    return { catalog: null, signature: '' }
  }
}

/**
 * Validate and store a catalog. Set merge to refresh only the supplied libraries.
 * @param catalog - the parsed catalog (or its JSON text).
 * @param options - optional `{ fallbackName, merge }` when converting a SillyTavern world book.
 * @returns `{ ok, count, libraries, normalizedKeys, signature }`.
 * @throws an Error with `status: 400` and `issues` when the catalog is invalid.
 */
export async function importMarket(catalog, options = {}) {
  let value = catalog
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value.replace(/^\uFEFF/, ''))
    } catch (error) {
      throw Object.assign(new Error(`标签超市文件不是有效的 JSON：${error.message}`), { status: 400 })
    }
  }
  // Unwrap `{ data: { kind: 'tag', ... } }` if present.
  if (value && typeof value === 'object' && !Array.isArray(value) && value.data && typeof value.data === 'object' && value.kind === undefined) {
    value = value.data
  }
  // Convert SillyTavern world-book objects into a tag catalog automatically.
  const converted = worldBookToCatalog(value, options.fallbackName)
  if (converted !== null) value = converted

  const problems = validateCatalog(value)
  if (problems.length > 0) {
    const listed = problems.slice(0, MAX_LISTED).map((line) => `· ${line}`).join('\n')
    const more = problems.length > MAX_LISTED ? `\n……另有 ${problems.length - MAX_LISTED} 处问题` : ''
    throw Object.assign(new Error(`标签超市没有导入，共 ${problems.length} 处问题：\n${listed}${more}`), {
      status: 400,
      issues: problems.slice(0, 50)
    })
  }
  const libraryNameById = new Map()
  const libraries = value.libraries.map((lib) => {
    const id = lib.id.trim()
    const name = lib.name.trim()
    libraryNameById.set(id, name)
    return { ...lib, id, name }
  })
  let normalizedKeys = 0
  const entries = value.entries.map((entry) => {
    const libraryId = entry.libraryId.trim()
    const rawKey = String(entry.key ?? '').trim()
    const { parts } = normalizeKeyParts(rawKey, libraryNameById.get(libraryId) ?? '')
    const nextKey = parts.join('·')
    if (nextKey !== rawKey) normalizedKeys += 1
    return {
      ...entry,
      id: entry.id.trim(),
      libraryId,
      key: nextKey,
      value: entry.value.trim()
    }
  })
  const normalized = {
    ...value,
    libraries,
    entries
  }
  return withFileLock(MARKET_FILE, async () => {
    let next = normalized
    if (options.merge) {
      const current = (await loadMarket()).catalog
      if (current && typeof current === 'object' && Array.isArray(current.libraries) && Array.isArray(current.entries)) {
        next = mergeCatalogs(current, normalized)
      } else if (await fileRevision(MARKET_FILE) !== null) {
        throw Object.assign(new Error('现有标签库无法读取，请先备份并修复。'), { status: 409 })
      }
    }
    const text = JSON.stringify(next, null, 2) + '\n'
    const signature = signatureOf(text)
    await atomicWriteFile(MARKET_FILE, text)
    marketCache = { catalog: next, signature }
    marketStamp = await fileRevision(MARKET_FILE)
    return { ok: true, count: next.entries.length, libraries: next.libraries.length, normalizedKeys, signature,
      ...(options.merge ? { added: normalized.entries.length } : {}) }
  })
}

/** A short entry id may legitimately occur in two independent exports. */
function mergeCatalogs(current, incoming) {
  const replacing = new Set(incoming.libraries.map((lib) => lib.id))
  const oldBook = current.libraries.find((lib) => lib.id === 'worldbook-import')
  if (oldBook && replacing.has(`worldbook-${signatureOf(oldBook.name)}`)) replacing.add(oldBook.id)
  const libraries = current.libraries.filter((lib) => !replacing.has(lib.id))
  const entries = current.entries.filter((entry) => !replacing.has(entry.libraryId))
  const used = new Set(entries.map((entry) => entry.id))
  for (const entry of incoming.entries) {
    let id = entry.id
    if (used.has(id)) {
      const base = entry.libraryId + ':' + id
      id = base
      for (let n = 2; used.has(id); n++) id = base + ':' + n
    }
    used.add(id)
    entries.push(id === entry.id ? entry : { ...entry, id })
  }
  return { ...current, exportedAt: new Date().toISOString(), libraries: [...libraries, ...incoming.libraries], entries }
}

export function mergeMarket(incoming) {
  return importMarket(incoming, { merge: true })
}
