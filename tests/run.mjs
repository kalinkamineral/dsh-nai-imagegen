/** Offline checks run with an isolated home, including default library paths. */
import './test-home.mjs'

await import('./tag-market.mjs')
await import('./artist-extract.mjs')
await import('./chat-render.mjs')
await import('./studio-cards.mjs')
await import('./verify.mjs')
