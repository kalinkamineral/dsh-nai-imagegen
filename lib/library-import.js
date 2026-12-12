/**
 * dsh-nai-imagegen — unified smart library format detector & importer.
 *
 * Users often carry three different JSON library exports together:
 *   1. 画师库.json (`[{ name, sequence, positivePrompt, negativePrompt, referenceImage }]` or wrapped)
 *   2. 角色库.json (`{ schemaVersion: 1, kind: "character", groups, characters }`)
 *   3. 标签库.json (`{ schemaVersion: 1, kind: "tag", libraries, entries }` or SillyTavern world book)
 *
 * This module detects the format from the JSON content itself (not just the
 * filename) and routes it to the right store(s) cleanly:
 *   - `tag`       -> imports into Tag Market (`lib/market.js`) AND syncs Reference Library JSONL (`lib/library.js`)
 *   - `character` -> imports into Character DNA (`lib/characters.js`) AND syncs `同人库8.5` JSONL (`lib/library.js`)
 *   - `artist`    -> saves archive & builds/updates Artist Index (`lib/artists.js`)
 */
import { extractArtistRecords, importArtistArchive, isArtistRecord } from './artists.js'
import { dedupeArtists } from './artist-library.js'
import { importCharacters, withCoverFlags } from './characters.js'
import { indexLibraryPayload, listLibraries } from './library.js'
import { importMarket, worldBookToCatalog } from './market.js'

/**
 * Detect which library format a parsed JSON payload represents.
 * @param raw - parsed JSON value.
 * @returns `'tag' | 'character' | 'artist' | null`.
 */
export function detectLibraryKind(raw) {
  if (raw === null || raw === undefined || typeof raw !== 'object') return null
  const value = !Array.isArray(raw) && raw.data && typeof raw.data === 'object' && raw.kind === undefined ? raw.data : raw

  if (!Array.isArray(value)) {
    const kind = String(value.kind ?? '').toLowerCase()
    if (kind === 'tag' || (Array.isArray(value.libraries) && Array.isArray(value.entries))) return 'tag'
    if (kind === 'character' || kind === 'nai-imagegen.characters' || (Array.isArray(value.groups) && Array.isArray(value.characters))) {
      return 'character'
    }
    if (kind === 'artist') return 'artist'
    if ('fixedFeatures' in value && typeof value.fixedFeatures === 'string') return 'character'
    if (worldBookToCatalog(value) !== null) return 'tag'
  }

  // Bare arrays or wrapped arrays (`{ artists/entries/items: [...] }`).
  const artistRows = extractArtistRecords(value)
  if (artistRows && artistRows.length > 0) {
    if (artistRows.some(isArtistRecord)) return 'artist'
    if (artistRows.some((row) => row && typeof row === 'object' && typeof row.fixedFeatures === 'string')) return 'character'
  }
  return null
}

/**
 * Auto-detect and import one JSON library document into the appropriate store(s).
 *
 * @param options - `{ payload, rawText?, filename?, config, onDuplicate?, syncIndex? }`.
 * @returns a structured summary with `detected: 'tag' | 'character' | 'artist'`.
 */
export async function importAnyLibrary({
  payload,
  rawText,
  filename = 'import.json',
  config,
  onDuplicate = 'overwrite',
  syncIndex = true
}) {
  let parsed = payload
  if (parsed === undefined && typeof rawText === 'string') {
    try {
      parsed = JSON.parse(rawText.replace(/^\uFEFF/, ''))
    } catch (error) {
      throw Object.assign(new Error(`文件不是有效的 JSON：${error.message}`), { status: 400 })
    }
  }
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed.replace(/^\uFEFF/, ''))
    } catch (error) {
      throw Object.assign(new Error(`文件不是有效的 JSON：${error.message}`), { status: 400 })
    }
  }
  if (parsed === null || parsed === undefined || typeof parsed !== 'object') {
    throw Object.assign(new Error('导入内容必须是有效的 JSON 对象或数组'), { status: 400 })
  }

  const detected = detectLibraryKind(parsed)
  if (detected === null) {
    throw Object.assign(
      new Error('无法识别该 JSON 文件的类型（支持：画师库、角色库、标签库或 SillyTavern 世界书）'),
      { status: 400 }
    )
  }

  if (detected === 'tag') {
    const stem = String(filename || '标签库').replace(/\.json$/i, '')
    const market = await importMarket(parsed, { fallbackName: stem, merge: true })
    let indexed = []
    let written = []
    if (syncIndex && config?.libraryDir) {
      const idx = await indexLibraryPayload(parsed, { libraryDir: config.libraryDir, sourceName: filename })
      written = idx.written
      indexed = await listLibraries(config.libraryDir)
    }
    return {
      ok: true,
      detected: 'tag',
      filename,
      count: market.added,
      total: market.count,
      libraries: market.libraries,
      normalizedKeys: market.normalizedKeys,
      signature: market.signature,
      written,
      indexed
    }
  }

  if (detected === 'character') {
    const result = await importCharacters(parsed, { onDuplicate })
    let indexed = []
    let written = []
    if (syncIndex && config?.libraryDir) {
      const idx = await indexLibraryPayload(parsed, { libraryDir: config.libraryDir, sourceName: filename })
      written = idx.written
      indexed = await listLibraries(config.libraryDir)
    }
    return {
      ok: true,
      detected: 'character',
      filename,
      groups: result.groups,
      characters: result.characters,
      imported: result.imported,
      skipped: result.skipped,
      renamed: result.renamed,
      doc: await withCoverFlags(result.doc),
      written,
      indexed
    }
  }

  // detected === 'artist'
  const result = await importArtistArchive({
    payload: parsed,
    rawText,
    filename,
    indexPath: config.artistIndex
  })
  const deduped = await dedupeArtists(config).catch(() => ({ removed: 0 }))
  return {
    ok: true,
    detected: 'artist',
    filename,
    ...result,
    mergedUser: deduped.removed ?? 0
  }
}
