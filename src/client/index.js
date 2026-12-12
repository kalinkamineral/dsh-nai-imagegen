/**
 * Entry point for the browser half (`dsh-nai-imagegen`).
 * Registers dictionaries, transcript watchers, right-sidebar tab, and main panel.
 */
const React = require('react')
const h = React.createElement
const { NS, PANEL_ID, api, ensureSideStyles, blockButtonsState } = require('./api.js')
const zh = require('./i18n/zh.js')
const en = require('./i18n/en.js')
const { PanelIcon } = require('./components/icon.js')
const { NaiPanel } = require('./panel.js')
const {
  AUTO_RENDER_MAX,
  autoRenderedCount,
  decorate,
  hashOf,
  installCodeButtons,
  looksLikePrompt,
  rescanBlocks,
  setAutoRender
} = require('./dom/code-blocks.js')
const { installImageMenu, isOurOutput, markImage } = require('./dom/image-menu.js')
const { setChatDefaults, parseChatPrompt, appendBatch } = require('./dom/chat-model.js')
const { createCard } = require('./dom/chat-card.js')
const { RENDER_NAME } = require('./dom/image-menu.js')
const { adjustSelectionWeight, parsePromptTokens } = require('./utils/prompt-weights.js')

const SIDE_TAB_ID = 'dsh-nai-imagegen/quick'
const SIDE_TAB_KIND = 'nai-imagegen'

function installSideTab(ctx, t) {
  if (!ctx?.slots || typeof ctx.slots.inject !== 'function') return
  const Body = () => {
    ensureSideStyles()
    return h(NaiPanel, { t, layout: 'side' })
  }
  const Icon = (props) => h(PanelIcon, { size: props?.size ?? 16 })
  ctx.slots.inject('sidebar.right.pane.tab', () => {
    let disposed = false
    let timer = 0
    let off = null
    let attempts = 0
    const attempt = () => {
      if (disposed) return
      const tabs = typeof ctx.get === 'function' ? ctx.get('sidebarRightTabs') : null
      if (!tabs || typeof tabs.register !== 'function') {
        if ((attempts += 1) < 40) timer = setTimeout(attempt, 250)
        return
      }
      let disposeType = null
      let disposeBody = null
      try {
        disposeType = tabs.register({
          id: SIDE_TAB_ID,
          kind: SIDE_TAB_KIND,
          keepMounted: true,
          title: () => t('sideTab'),
          guide: [
            {
              order: 120,
              title: () => t('sideGuideTitle'),
              description: () => t('sideGuideDesc'),
              icon: Icon
            }
          ]
        })
        disposeBody = ctx.slots.register({ name: 'sidebar.right.pane.tab', key: SIDE_TAB_ID }, Body)
      } catch (err) {
        try { if (disposeBody) disposeBody() } catch {}
        try { if (disposeType) disposeType() } catch {}
        console.warn('[dsh-nai-imagegen] right sidebar tab not registered:', err)
        return
      }
      off = () => {
        try { disposeBody() } catch {}
        try { disposeType() } catch {}
      }
    }
    attempt()
    return () => {
      disposed = true
      if (timer) clearTimeout(timer)
      if (off) off()
      off = null
    }
  })
}

function apply(ctx) {
  ensureSideStyles()
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-nai-imagegen: dictionaries')
  const t = ctx.locale.bind(NS)

  blockButtonsState.set = (enabled) => {
    const on = enabled === true
    if (on === blockButtonsState.active) return
    if (on) {
      blockButtonsState.dispose = installCodeButtons(t)
      blockButtonsState.active = true
    } else {
      if (typeof blockButtonsState.dispose === 'function') blockButtonsState.dispose()
      blockButtonsState.dispose = null
      blockButtonsState.active = false
    }
  }
  ctx.effect(() => {
    let disposed = false
    api('/status')
      .then((status) => {
        if (disposed) return
        setChatDefaults(status)
        blockButtonsState.set(status.codeButtons === true)
      })
      .catch(() => {})
    return () => {
      disposed = true
      blockButtonsState.set(false)
    }
  }, 'dsh-nai-imagegen: prompt buttons')
  ctx.effect(() => installImageMenu(t), 'dsh-nai-imagegen: image menu')

  ctx.slots.inject('main', () =>
    ctx.slots.register(
      { name: 'main', key: PANEL_ID, locale: NS },
      (props) => {
        ensureSideStyles()
        return h(NaiPanel, props)
      }
    )
  )

  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      { name: 'sidebar.panellist', id: PANEL_ID, order: 30, locale: NS, label: () => t('panel') },
      PanelIcon
    )
  )

  installSideTab(ctx, t)
}

const inject = ['slots', 'locale']

module.exports = {
  apply,
  inject,
  NaiPanel,
  studioCards: { createCard, appendBatch, parseChatPrompt, setChatDefaults, renderName: RENDER_NAME, api },
  PanelIcon,
  looksLikePrompt,
  hashOf,
  decorate,
  installCodeButtons,
  installImageMenu,
  markImage,
  isOurOutput,
  setAutoRender,
  rescanBlocks,
  autoRenderedCount,
  AUTO_RENDER_MAX,
  adjustSelectionWeight,
  parsePromptTokens,
  zh,
  en
}
