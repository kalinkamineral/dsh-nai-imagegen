/**
 * dsh-nai-imagegen — local saved Precise Reference presets.
 *
 * NovelAI Precise Reference runs on raw image bytes per generation (+5 Anlas each),
 * so unlike `.naiv4vibe` there is no server-side pre-encoded vector to cache.
 * Still, users frequently reuse the same OC sheets, outfits, and style plates
 * with tuned strength/mode settings — this store keeps those local reference
 * cards ready for 1-click reuse without re-uploading or re-tuning every session.
 *
 * Stored in:
 *   STATE_DIR/precise-refs.json
 *   STATE_DIR/precise-refs/images/<id>.<ext>
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { STATE_DIR } from './config.js'
import { atomicWriteFile, fileRevision, readJsonSafe, withFileLock } from './json-store.js'
import { optionalNumber } from './num.js'

export const PRECISE_REFS_FILE = join(STATE_DIR, 'precise-refs.json')
export const PRECISE_REFS_DIR = join(STATE_DIR, 'precise-refs', 'images')

const ALLOWED_TYPES = new Set(['character', 'style', 'character&style', 'outfit', 'costume'])

function normalizeRefType(raw) {
  const s = String(raw ?? 'character')
  if (s === 'costume') return 'outfit'
  return ALLOWED_TYPES.has(s) ? s : 'character'
}

let cache = null
let cacheStamp = null

const now = () => new Date().toISOString()

function detectImageType(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 12) return null
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { mime: 'image/png', ext: 'png' }
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' }
  }
  if (bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { mime: 'image/webp', ext: 'webp' }
  }
  return null
}

function safeId(raw) {
  const clean = String(raw ?? '').trim()
  return /^[A-Za-z0-9_-]{1,80}$/.test(clean) ? clean : ''
}

function normalize(raw) {
  const items = (Array.isArray(raw?.items) ? raw.items : [])
    .filter((row) => row && typeof row === 'object' && safeId(row.id) !== '')
    .map((row) => {
      const type = normalizeRefType(row.type)
      const ext = row.ext === 'jpg' || row.ext === 'webp' ? row.ext : 'png'
      const mime = ext === 'jpg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : 'image/png'
      const s = optionalNumber(row.strength)
      const f = optionalNumber(row.fidelity)
      return {
        id: safeId(row.id),
        label: String(row.label ?? '').trim() || '未命名参考图',
        type,
        strength: s !== null ? Math.min(5, Math.max(0, s)) : 1,
        fidelity: f !== null ? Math.min(1, Math.max(0, f)) : 1,
        preferSameOutfit: row.preferSameOutfit === true,
        ext,
        mime,
        createdAt: String(row.createdAt || now()),
        updatedAt: String(row.updatedAt || now())
      }
    })
  return { schemaVersion: 1, items }
}

export async function loadPreciseRefPresets() {
  const stamp = await fileRevision(PRECISE_REFS_FILE)
  if (cache !== null && stamp === cacheStamp) return structuredClone(cache)
  const loaded = await readJsonSafe(PRECISE_REFS_FILE)
  const doc = normalize(loaded.data ?? {})
  cache = doc
  cacheStamp = stamp
  return structuredClone(doc)
}

async function store(doc) {
  const next = normalize(doc)
  await atomicWriteFile(PRECISE_REFS_FILE, `${JSON.stringify(next, null, 2)}\n`)
  cache = next
  cacheStamp = await fileRevision(PRECISE_REFS_FILE)
  return structuredClone(next)
}

export function preciseRefImageFile(id, ext = 'png') {
  const clean = safeId(id)
  if (!clean) throw Object.assign(new Error('invalid preset id'), { status: 400 })
  const safeExt = ext === 'jpg' || ext === 'webp' ? ext : 'png'
  return join(PRECISE_REFS_DIR, `${clean}.${safeExt}`)
}

/** Save a new (or update an existing) local Precise Reference preset. */
export async function savePreciseRefPreset({ id, label, type = 'character', strength = 1, fidelity = 1, preferSameOutfit = false, imageBytes }) {
  const cleanLabel = String(label ?? '').trim() || '未命名参考图'
  const cleanType = normalizeRefType(type)
  const s = optionalNumber(strength)
  const f = optionalNumber(fidelity)
  const cleanStrength = s !== null ? Math.min(5, Math.max(0, s)) : 1
  const cleanFidelity = f !== null ? Math.min(1, Math.max(0, f)) : 1

  return withFileLock(PRECISE_REFS_FILE, async () => {
    const doc = await loadPreciseRefPresets()
    const targetId = safeId(id)
    const existingIdx = targetId ? doc.items.findIndex((row) => row.id === targetId) : -1
    let itemId = existingIdx >= 0 ? targetId : `pr-${randomUUID().slice(0, 8)}`
    let ext = existingIdx >= 0 ? doc.items[existingIdx].ext : 'png'
    let mime = existingIdx >= 0 ? doc.items[existingIdx].mime : 'image/png'

    if (Buffer.isBuffer(imageBytes) && imageBytes.length > 0) {
      const detected = detectImageType(imageBytes)
      if (!detected) throw Object.assign(new Error('参考图必须是 PNG、JPEG 或 WebP 图片'), { status: 400 })
      ext = detected.ext
      mime = detected.mime
      await mkdir(PRECISE_REFS_DIR, { recursive: true })
      await atomicWriteFile(preciseRefImageFile(itemId, ext), imageBytes)
    } else if (existingIdx < 0) {
      throw Object.assign(new Error('保存参考预设需要提供图片'), { status: 400 })
    }

    const entry = {
      id: itemId,
      label: cleanLabel,
      type: cleanType,
      strength: cleanStrength,
      fidelity: cleanFidelity,
      preferSameOutfit: preferSameOutfit === true,
      ext,
      mime,
      createdAt: existingIdx >= 0 ? doc.items[existingIdx].createdAt : now(),
      updatedAt: now()
    }
    if (existingIdx >= 0) doc.items[existingIdx] = entry
    else doc.items.unshift(entry)

    const saved = await store(doc)
    return { ok: true, item: saved.items.find((r) => r.id === itemId) ?? entry, items: saved.items }
  })
}

/** Delete a saved Precise Reference preset and its stored image file. */
export async function deletePreciseRefPreset(id) {
  const targetId = safeId(id)
  if (!targetId) throw Object.assign(new Error('preset id is required'), { status: 400 })
  return withFileLock(PRECISE_REFS_FILE, async () => {
    const doc = await loadPreciseRefPresets()
    const existing = doc.items.find((row) => row.id === targetId)
    doc.items = doc.items.filter((row) => row.id !== targetId)
    const saved = await store(doc)
    if (existing) {
      await rm(preciseRefImageFile(existing.id, existing.ext), { force: true }).catch(() => {})
    }
    return { ok: true, items: saved.items }
  })
}

/** Read a saved preset's raw image bytes + mime type. */
export async function readPreciseRefImage(id) {
  const targetId = safeId(id)
  if (!targetId) throw Object.assign(new Error('invalid preset id'), { status: 400 })
  const doc = await loadPreciseRefPresets()
  const item = doc.items.find((row) => row.id === targetId)
  if (!item) throw Object.assign(new Error('参考图预设不存在'), { status: 404 })
  try {
    const bytes = await readFile(preciseRefImageFile(item.id, item.ext))
    return { item, bytes, mime: item.mime }
  } catch {
    throw Object.assign(new Error('参考图预设文件已丢失'), { status: 404 })
  }
}
