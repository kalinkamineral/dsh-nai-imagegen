/** Match whole tags (including multi-tag templates), never a substring of a name. */
function matchTag(text, tag) {
  const value = String(tag ?? '').trim()
  if (!value) return null
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`(^|[,，\\n])[ \\t]*(${escaped})[ \\t]*(?=[,，\\n]|$)`, 'i').exec(text)
  if (!match) return null
  return { start: match.index + match[1].length, end: match.index + match[0].length }
}

/** Edit only the target caption. Keep the caret useful for consecutive clicks. */
function toggleCaptionTag(text, tag, focus = {}) {
  const value = String(tag ?? '').trim()
  if (!value) return null
  const hit = matchTag(text, value)
  if (hit) {
    let { start, end } = hit
    if (start > 0) start--
    else if (end < text.length) end += /^[,，\n][ \t]*/.exec(text.slice(end))[0].length
    const cursor = Number.isInteger(focus.start) ? focus.start : text.length
    const caret = Math.min(cursor, start) + Math.max(0, cursor - end)
    return { text: text.slice(0, start) + text.slice(end), caret }
  }
  const start = Number.isInteger(focus.start) ? Math.min(text.length, Math.max(0, focus.start)) : text.length
  const end = Number.isInteger(focus.end) ? Math.max(start, focus.end) : start
  const before = text.slice(0, start)
  const after = text.slice(end)
  const left = /(?:^|[,，\n])[ \t]*$/.test(before) ? before : `${before.trimEnd()}, `
  const right = /^[ \t]*(?:[,，\n]|$)/.test(after) ? after : `, ${after.trimStart()}`
  return { text: left + value + right, caret: left.length + value.length }
}

module.exports = { matchTag, toggleCaptionTag }
