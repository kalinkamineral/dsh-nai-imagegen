/** Conservative, local hints. Only explicit credits are selected by default. */
const CREDIT = /^(?:artist\s*[:：]|by\s+|画师\s*[:：])\s*(.+)$/i
const STYLE = /^(?:style\s*[:：].+|.+\s+\(style\)|watercolou?r(?: \(medium\))?|oil painting(?: \(medium\))?|traditional media|digital painting|painterly|impasto|cel shading|flat colou?rs?|pastel colou?rs?|monochrome|line ?art|sketch|pixel art|anime colou?ring|anime style|manga(?: style)?|comic|photorealistic|realistic|3d|cinematic lighting|dramatic lighting|volumetric lighting)$/i
const QUALITY = /^(?:masterpiece|best quality|great quality|amazing quality|high quality|very aesthetic|aesthetic|absurdres|highres|no text|very detailed|ultra detailed|highly detailed|location masterpiece)$/i
const WEIGHT = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))::/

function classifyArtistTag(label) {
  const key = label.trim().replace(/[_\s]+/g, ' ')
  if (/^by (?:the|a|an|my|your|his|her|their|candlelight|moonlight|firelight|sunlight|starlight|oneself|hand|chance|accident)\b/i.test(key)) return 'other'
  const credit = CREDIT.exec(key)?.[1]?.trim()
  if (credit && !/^(?:collaboration|request|unknown|anonymous|various artists)$/i.test(credit)) return 'artist'
  if (/^year(?:\s*[:：]\s*|\s+)\d{4}$/i.test(key)) return 'year'
  if (QUALITY.test(key)) return 'quality'
  if (STYLE.test(key)) return 'style'
  return 'other'
}

function escapeRe(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function hasClosingParenOnLine(source, from) {
  for (let j = from + 1; j < source.length; j++) {
    const c = source[j]
    if (c === '\\') { j++; continue }
    if (c === '\n') return false
    if (c === ')') return true
  }
  return false
}

// A source span includes the delimiters actually written on that tag. In a shared
// group each extracted tag also needs the inherited weight/braces to stand alone.
function artistTags(text) {
  const source = String(text ?? '')
  const tags = []
  const stack = []
  let start = 0
  let groupStart = 0
  let parens = 0
  for (let i = 0; i <= source.length; i++) {
    const ch = source[i]
    if (ch === '\\' && i + 1 < source.length) { i++; continue }
    if (ch === '\n') parens = 0
    if (ch === '(' && hasClosingParenOnLine(source, i)) parens++
    if (ch === ')' && parens) parens--
    if (i < source.length && (parens || !/[,，、\n]/.test(ch))) continue
    const part = source.slice(start, i)
    const raw = part.trim()
    const offset = start + part.indexOf(raw)
    start = i + 1
    if (!raw) continue
    let body = raw
    const inherited = stack.length
    if (!inherited) groupStart = tags.length
    while (body && stack.length < 24) {
      const numeric = WEIGHT.exec(body)?.[0]
      const open = numeric || (body[0] === '{' || body[0] === '[' ? body[0] : '')
      if (!open) break
      stack.push({ open, close: numeric ? '::' : open === '{' ? '}' : ']' })
      body = body.slice(open.length).trimStart()
    }
    const prefix = stack.map((item) => item.open).join('')
    const suffix = stack.slice().reverse().map((item) => item.close).join('')
    // Closing marks at the right edge are in reverse nesting order (allowing optional spaces between closers).
    let closes = 0
    for (let k = 0; k < stack.length; k++) {
      const pattern = stack.slice(k).reverse().map((item) => escapeRe(item.close)).join('\\s*')
      const match = new RegExp(`(?:\\s*${pattern})$`).exec(body)
      if (match) {
        closes = stack.length - k
        body = body.slice(0, match.index).trimEnd()
        break
      }
    }
    stack.length -= closes
    if (!body) continue
    const grouped = inherited > 0 || stack.length > 0
    const standalone = grouped ? `${prefix}${body}${suffix}` : raw
    tags.push({ start: offset, end: offset + raw.length, label: body, kind: classifyArtistTag(body),
      standalone, groupStart, groupEnd: stack.length === 0 })
  }
  return tags
}

/** Preserve exact source syntax for complete groups and unrelated text. */
function selectionText(text, tokens, selected) {
  const result = []
  for (let i = 0; i < tokens.length;) {
    const first = tokens[i]
    if (!selected.has(i)) { i++; continue }
    let last = i
    while (selected.has(last + 1) && last + 1 < tokens.length) last++
    const chunk = text.slice(first.start, tokens[last].end)
    if (first.groupStart === i && tokens[last].groupEnd) result.push(chunk)
    else for (let k = i; k <= last; k++) result.push(tokens[k].standalone)
    i = last + 1
  }
  return result.join(', ')
}

module.exports = { artistTags, classifyArtistTag, selectionText }
