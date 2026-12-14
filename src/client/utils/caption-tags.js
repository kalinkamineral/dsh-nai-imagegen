/** Match whole tags (including multi-tag templates), never a substring of a name. */
function matchTag(text, tag) {
  const source = String(text ?? '')
  const value = String(tag ?? '').trim()
  if (!value) return null
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`(^|[,，、\\r\\n])[ \\t]*(${escaped})[ \\t]*(?=[,，、\\r\\n]|$)`, 'i').exec(source)
  if (!match) return null
  return { start: match.index + match[1].length, end: match.index + match[0].length }
}

/** Edit only the target caption. Keep the caret useful for consecutive clicks. */
function toggleCaptionTag(text, tag, focus = {}) {
  const source = String(text ?? '')
  const value = String(tag ?? '').trim()
  if (!value) return null
  const hit = matchTag(source, value)
  if (hit) {
    let { start, end } = hit
    if (start > 0) {
      start--
      if (source[start] === '\n' && start > 0 && source[start - 1] === '\r') start--
    } else if (end < source.length) {
      const sep = /^(?:\r?\n|[,，、])[ \t]*/.exec(source.slice(end))
      if (sep) end += sep[0].length
    }
    const cursor = Number.isInteger(focus.start) ? focus.start : source.length
    const caret = Math.min(cursor, start) + Math.max(0, cursor - end)
    return { text: source.slice(0, start) + source.slice(end), caret }
  }
  const start = Number.isInteger(focus.start) ? Math.min(source.length, Math.max(0, focus.start)) : source.length
  const end = Number.isInteger(focus.end) ? Math.max(start, focus.end) : start
  const before = source.slice(0, start)
  const after = source.slice(end)
  const left = /(?:^|[,，、\r\n])[ \t]*$/.test(before) ? before : `${before.trimEnd()}, `
  const right = /^[ \t]*(?:[,，、\r\n]|$)/.test(after) ? after : `, ${after.trimStart()}`
  return { text: left + value + right, caret: left.length + value.length }
}

module.exports = { matchTag, toggleCaptionTag }
