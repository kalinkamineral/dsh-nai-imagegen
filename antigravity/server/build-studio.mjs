#!/usr/bin/env node
/**
 * Builds `antigravity/dist/studio-app.html` — a single self-contained HTML document
 * bundling React, `@modelcontextprotocol/ext-apps`, the Antigravity bridge entry,
 * and the repository's prebuilt `client.js` Studio UI.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ADAPTER_ROOT = resolve(__dirname, '..')
const REPO_ROOT = resolve(__dirname, '..', '..')
const ENTRY_FILE = join(__dirname, 'studio-entry.mjs')
const UPSTREAM_CLIENT = join(REPO_ROOT, 'client.js')
const UPSTREAM_SIDE_CSS = join(REPO_ROOT, 'src', 'client', 'styles', 'side.css')
const DIST_DIR = join(ADAPTER_ROOT, 'dist')
const OUT_HTML = join(DIST_DIR, 'studio-app.html')

let pkgVersion = '1.0.0'
try {
  const pkg = JSON.parse(await readFile(join(REPO_ROOT, 'package.json'), 'utf8'))
  if (pkg?.version) pkgVersion = String(pkg.version)
} catch {
  // fallback to default version
}

const result = await build({
  entryPoints: [ENTRY_FILE],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2022'],
  write: false,
  define: {
    'process.env.NODE_ENV': '"production"'
  }
})

const entryJs = result.outputFiles[0].text
const upstreamClientJs = await readFile(UPSTREAM_CLIENT, 'utf8')
const upstreamSideCss = await readFile(UPSTREAM_SIDE_CSS, 'utf8')
const chatCss = await readFile(join(REPO_ROOT, 'src', 'client', 'styles', 'chat.css'), 'utf8')

// Escape closing script/style tags safely for inline HTML blocks.
const safeScript = (code) => code.replace(/<\/script/gi, '<\\/script')
const safeStyle = (css) => css.replace(/<\/style/gi, '<\\/style')

const html = `<!doctype html>
<html lang="zh-CN" data-nai-view="studio">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <!--__NAI_BASE_TAG__-->
  <title>NovelAI Studio</title>
  <style>
    :root {
      color-scheme: light dark;
      --dsw-alias-label-primary: var(--color-text-primary, #0f1115);
      --dsw-alias-label-secondary: var(--color-text-secondary, #5a6069);
      --dsw-alias-label-tertiary: var(--color-text-tertiary, #7b828c);
      --dsw-alias-label-caption: var(--color-text-disabled, #9aa1ab);
      --dsw-alias-border-l2: var(--color-border-primary, rgba(15, 17, 21, 0.14));
      --dsw-alias-border-l1: var(--color-border-secondary, rgba(15, 17, 21, 0.08));
      --dsw-alias-border-l4: var(--color-border-primary, rgba(15, 17, 21, 0.24));
      --dsw-alias-bg-base: var(--color-background-primary, #ffffff);
      --dsw-alias-bg-layer-1: var(--color-background-primary, #ffffff);
      --dsw-alias-bg-module-platform: var(--color-background-secondary, #f5f6f8);
      --dsw-alias-interactive-bg-hover: var(--color-background-tertiary, rgba(38, 49, 72, 0.07));
      --dsw-alias-fill-l1: var(--dsw-alias-interactive-bg-hover);
      --dsw-alias-interactive-bg-active: var(--color-background-tertiary, rgba(38, 49, 72, 0.13));
      --dsw-alias-brand-primary: var(--color-background-inverse, #181a20);
      --dsw-alias-label-primary-foreground: var(--color-text-inverse, #ffffff);
      --dsw-radius-sm: 8px;
      --dsw-radius-md: 12px;
      --dsw-font-markdown-code-font-family: ui-monospace, "Cascadia Code", Consolas, monospace;
    }
    html[data-theme="dark"] {
      --dsw-alias-label-primary: var(--color-text-primary, #eef0f4);
      --dsw-alias-label-secondary: var(--color-text-secondary, #b2b8c2);
      --dsw-alias-label-tertiary: var(--color-text-tertiary, #8a919c);
      --dsw-alias-label-caption: var(--color-text-disabled, #6c737e);
      --dsw-alias-border-l2: var(--color-border-primary, rgba(255, 255, 255, 0.14));
      --dsw-alias-border-l1: var(--color-border-secondary, rgba(255, 255, 255, 0.08));
      --dsw-alias-border-l4: var(--color-border-primary, rgba(255, 255, 255, 0.24));
      --dsw-alias-bg-base: var(--color-background-primary, #14161a);
      --dsw-alias-bg-layer-1: var(--color-background-primary, #14161a);
      --dsw-alias-bg-module-platform: var(--color-background-secondary, #1c1f26);
      --dsw-alias-interactive-bg-hover: var(--color-background-tertiary, rgba(255, 255, 255, 0.08));
      --dsw-alias-fill-l1: var(--dsw-alias-interactive-bg-hover);
      --dsw-alias-interactive-bg-active: var(--color-background-tertiary, rgba(255, 255, 255, 0.14));
      --dsw-alias-brand-primary: var(--color-background-inverse, #f0f2f6);
      --dsw-alias-label-primary-foreground: var(--color-text-inverse, #14161a);
    }
    html, body, #root, .nai-ag-shell {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: var(--dsw-alias-bg-layer-1);
      color: var(--dsw-alias-label-primary);
      font-family: var(--font-sans, system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif);
    }
  </style>
  <style id="nai-imagegen-side-css">
${safeStyle(upstreamSideCss)}
  </style>
  <style id="nai-ag-css">
${safeStyle(chatCss)}
    html[data-nai-view="card"], html[data-nai-view="card"] :is(body,#root) { height:auto; overflow:auto }
    /* Use fixed pixel caps inside auto-resizing inline MCP App iframes to avoid dvh ResizeObserver feedback loops. */
    html[data-nai-view="card"] .nai-chat-card img.nai-chat-photo { max-height:540px }
    html[data-nai-view="card"] .nai-chat-stage:not([data-count="1"]) img.nai-chat-photo { max-height:340px }
    html[data-nai-view="card"] .nai-chat-stage[data-count="4"] img.nai-chat-photo { max-height:260px }
    html[data-nai-view="card"] .nai-chat-stage[data-count="3"] .nai-chat-tile:not(:first-child) img.nai-chat-photo { max-height:176px }
    @container nai-chat (max-width:440px) {
      html[data-nai-view="card"] .nai-chat-card .nai-chat-stage[data-count] .nai-chat-tile img.nai-chat-photo { max-height:440px }
    }
    .nai-ag-result { max-width:664px; margin:auto; padding:8px; font-size:13px }
    .nai-ag-result .nai-chat-card { margin:0 auto }
    .nai-ag-result [hidden] { display:none !important }
    .nai-ag-result .nai-ag-shell { height:min(720px, calc(var(--nai-ag-max-height, 800px) - 56px)) }
    .nai-ag-result .nai-s-page { box-sizing:border-box }
    .nai-ag-result .nai-ag-return { margin:0 0 8px; cursor:pointer; padding:6px 10px; border:1px solid var(--dsw-alias-border-l2); border-radius:8px; color:inherit; background:var(--dsw-alias-bg-module-platform) }
    .nai-ag-result .nai-ag-note { padding:8px; overflow-wrap:anywhere; color:var(--dsw-alias-label-secondary) }
    .nai-ag-cards { min-width:0; max-width:100% }
    .nai-ag-cards > summary { cursor:pointer; font-weight:600; padding-block:8px }
    .nai-ag-cards .nai-chat-card { margin:8px 0 }
    .nai-ag-cards .nai-s-field { margin-bottom:8px }
  </style>
</head>
<body>
  <div id="root"></div>
  <script>
    window.__NAI_API_ORIGIN__ = "__NAI_INJECTED_ORIGIN__";
    window.__NAI_SESSION_TOKEN__ = "__NAI_INJECTED_TOKEN__";
    window.__NAI_VERSION__ = ${JSON.stringify(pkgVersion)};
    window.__NAI_RUN_UPSTREAM_CLIENT__ = function () {
${safeScript(upstreamClientJs)}
    };
  </script>
  <script>
${safeScript(entryJs)}
  </script>
</body>
</html>
`

await mkdir(DIST_DIR, { recursive: true })
await writeFile(OUT_HTML, html, 'utf8')
console.log(`Built ${OUT_HTML} (${(Buffer.byteLength(html, 'utf8') / 1024).toFixed(1)} KiB)`)
