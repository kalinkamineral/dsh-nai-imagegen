/** Local /market catalog helpers. No React or host dependencies. */
const MARKET_PAGE_SIZE = 60
const RECENT_LIMIT = 24
const RECENT_KEY = 'nai-imagegen:tag-market-recent:v1'

/** Template headings are searchable, but must not be inserted into a caption. */
function cleanMarketTag(value) {
  const raw = String(value ?? '').trim()
  if (!raw.includes('\n')) return raw
  const lines = raw.split(/\r?\n/)
  let i = 0
  while (i < lines.length && (lines[i].trim() === '' || lines[i].trim().startsWith('>'))) i += 1
  return lines.slice(i).join('\n').trim() || raw
}

function normalizeMarketText(text) {
  return String(text ?? '').normalize('NFKC').toLowerCase().replace(/[\s_,、;·]+/g, ' ').trim()
}

function group(name) {
  return { name, rows: [], children: new Map() }
}

// Keep references in import order at each prefix. Browsing a path then costs
// only its depth, and a leaf named like a category never becomes a category.
function addToGroup(node, row) {
  node.rows.push(row)
  for (let depth = 0; depth < row.path.length - 1; depth += 1) {
    const part = row.path[depth]
    if (!node.children.has(part)) node.children.set(part, group(part))
    node = node.children.get(part)
    node.rows.push(row)
  }
}

function buildMarketIndex(catalog) {
  const all = group('')
  const libraries = new Map()
  const byId = new Map()
  for (const lib of Array.isArray(catalog?.libraries) ? catalog.libraries : []) {
    if (lib?.id) libraries.set(lib.id, group(lib.name || lib.id))
  }
  for (const entry of Array.isArray(catalog?.entries) ? catalog.entries : []) {
    const key = String(entry?.key ?? '').trim()
    const path = key.split(/[·：]/).map((part) => part.trim()).filter(Boolean)
    const value = String(entry?.value ?? '').trim()
    if (!entry?.id || !path.length || !value || byId.has(entry.id)) continue
    const library = libraries.get(entry.libraryId)
    const leaf = path[path.length - 1]
    const tag = cleanMarketTag(value)
    const row = {
      id: entry.id, libraryId: entry.libraryId, key, path, leaf, value, tag,
      nameText: normalizeMarketText(leaf),
      tagText: normalizeMarketText(tag),
      contextText: normalizeMarketText([library?.name, ...path.slice(0, -1), value === tag ? '' : value].join(' '))
    }
    byId.set(row.id, row)
    addToGroup(all, row)
    if (library) addToGroup(library, row)
  }
  return { all, libraries, byId }
}

/** Resolve only the valid prefix of a saved draft after an import. */
function marketScope(index, libraryId, requestedPath) {
  const library = index.libraries.get(libraryId)
  let node = library || index.all
  const path = []
  const levels = []
  while (node.children.size > 0) {
    const name = requestedPath?.[path.length]
    const next = node.children.get(name)
    levels.push({ options: node.children, total: node.rows.length, chosen: next ? name : '' })
    if (!next) break
    path.push(name)
    node = next
  }
  return { libraryId: library ? libraryId : '', path, levels, rows: node.rows }
}

/** All words must match. Stable buckets avoid sorting a large result set. */
function searchMarket(rows, query) {
  const phrase = normalizeMarketText(query)
  if (!phrase) return rows
  const words = [...new Set(phrase.split(' '))]
  const exact = [], prefix = [], partial = [], mixed = [], context = []
  for (const row of rows) {
    const { nameText: name, tagText: tag, contextText: extra } = row
    if (name === phrase || tag === phrase) exact.push(row)
    else if (name.startsWith(phrase) || tag.startsWith(phrase)) prefix.push(row)
    else if (name.includes(phrase) || tag.includes(phrase)) partial.push(row)
    else {
      let bucket = mixed
      for (const word of words) {
        if (name.includes(word) || tag.includes(word)) continue
        if (!extra.includes(word)) {
          bucket = null
          break
        }
        bucket = context
      }
      if (bucket) bucket.push(row)
    }
  }
  return exact.concat(prefix, partial, mixed, context)
}

function marketPage(rows, requestedPage) {
  const pages = Math.max(1, Math.ceil(rows.length / MARKET_PAGE_SIZE))
  const page = Math.max(1, Math.min(pages, Math.trunc(requestedPage) || 1))
  const start = (page - 1) * MARKET_PAGE_SIZE
  return { page, pages, items: rows.slice(start, start + MARKET_PAGE_SIZE) }
}

function readMarketRecent() {
  try {
    const records = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]')
    return Array.isArray(records) ? records.slice(0, RECENT_LIMIT) : []
  } catch {
    return []
  }
}

// World-book imports can reuse IDs for unrelated tags. Resolve against the
// current catalog and never store a prompt, template body or caption field.
function resolveMarketRecent(index, records) {
  const rows = []
  for (const record of records) {
    const row = index.byId.get(record?.id)
    if (row && row.libraryId === record.libraryId && row.key === record.key && !rows.includes(row)) rows.push(row)
  }
  return rows
}

function rememberMarketTag(row, recentRows) {
  const records = [row, ...recentRows.filter((item) => item.id !== row.id)]
    .slice(0, RECENT_LIMIT)
    .map(({ id, libraryId, key }) => ({ id, libraryId, key }))
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(records))
  } catch {
    // Private mode / quota: keep recents usable for this mount.
  }
  return records
}

module.exports = {
  MARKET_PAGE_SIZE, RECENT_LIMIT, cleanMarketTag, buildMarketIndex, marketScope,
  searchMarket, marketPage, readMarketRecent, resolveMarketRecent, rememberMarketTag
}
