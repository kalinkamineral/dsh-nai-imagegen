/** MCP App presentation hints only. The normal tool text remains usable on
 * clients without Apps. Never send local paths or the full sidecar in a card. */
export const CARD_URI = 'ui://nai-imagegen/chat-card.html'
export const CARD_TOOLS = new Set(['nai_write_prompt', 'nai_generate', 'nai_img2img', 'nai_inpaint', 'nai_director'])
const renderName = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z(?:-\d+)?\.png$/

export function cardResult(name, value) {
  if (!CARD_TOOLS.has(name)) return null
  if (name === 'nai_write_prompt') {
    try {
      const { prompt, negative_prompt, characters, width, height } = JSON.parse(String(value).trim().split('\n').at(-1))
      if (typeof prompt !== 'string') return null
      return { kind: 'prompt', args: { prompt, negative_prompt, characters, width, height } }
    } catch { return null }
  }
  // Image editing tools still return strings; only accept the explicit marker
  // emitted by formatInlineDisplayBlock, never a path from arbitrary prose.
  const files = typeof value === 'string'
    ? Array.from(value.matchAll(/^!\[生成图片 · NAI ([^\]]+)\]\(</gm), (match) => match[1])
    : (value?.files ?? []).map((file) => file.name)
  const names = [...new Set(files.filter((file) => renderName.test(file)))]
  return names.length ? { kind: 'gallery', names } : null
}
