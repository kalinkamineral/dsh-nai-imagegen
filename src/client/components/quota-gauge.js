/**
 * NovelAI Energy & Anlas visual quota gauge (top-bar mini meter + rich popover + multi-key list).
 */
const React = require('react')
const h = React.createElement
const { fmtCount, fmtDuration } = require('../utils/workbench.js')

function QuotaStatus({ balance, busy, t }) {
  const rows = balance?.keys ?? []
  const count = rows.filter((key) => key.ok).length
  const date = Date.parse(balance?.checkedAt)
  const time = Number.isFinite(date) ? new Date(date).toLocaleTimeString([], { hour12: false }) : ''
  const partial = count > 0 && count < rows.length
  const status = busy ? t('quotaRefreshing')
    : balance?.error ? [t('quotaFailed') + ': ' + balance.error, time && t('quotaStale') + ' ' + time].filter(Boolean).join(' · ')
    : !time ? t('sideBalanceHint')
    : [t('quotaUpdated') + ' ' + time, partial && t('quotaPartial') + ' ' + count + '/' + rows.length].filter(Boolean).join(' · ')
  return h('div', { className: 'nai-s-quota-status', role: 'status', 'aria-atomic': true,
    'data-warning': !busy && (balance?.error || partial) ? '1' : undefined }, status)
}

function tierLabelOf(tier) {
  if (tier === 3) return 'Opus'
  if (tier === 2) return 'Scroll'
  if (tier === 1) return 'Tablet'
  if (tier === 0) return 'Paper'
  return tier !== null && tier !== undefined ? `Tier ${tier}` : ''
}

function energyToneOf(energy) {
  if (!energy || energy.unavailable || energy.percent == null || !Number.isFinite(Number(energy.percent))) return 'muted'
  const pct = Number(energy.percent)
  if (pct >= 50) return 'ok'
  if (pct >= 20) return 'warn'
  return 'bad'
}

function formatClockEta(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return ''
  const dt = new Date(Date.now() + seconds * 1000)
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(dt.getHours())}:${pad(dt.getMinutes())}`
}

/**
 * Visual multi-key quota breakdown list (used inside both the popover and Settings).
 */
function QuotaList(props) {
  const { rows = [], checkedAt = '', t = (k) => k } = props
  const checkedMs = checkedAt ? Date.parse(checkedAt) : 0
  const elapsedSec = checkedMs > 0 ? Math.max(0, Math.floor((Date.now() - checkedMs) / 1000)) : 0

  return h(
    'div',
    { className: 'nai-s-qlist' },
    rows.map((row, idx) => {
      const ePct = row.ok && row.energy && !row.energy.unavailable && row.energy.percent != null && Number.isFinite(Number(row.energy.percent)) ? Math.max(0, Math.min(100, Number(row.energy.percent))) : null
      const tone = energyToneOf(row.energy)
      const refill =
        row.ok && row.energy && !row.energy.unavailable && Number.isFinite(Number(row.energy.refillSeconds)) && row.energy.refillSeconds > 0
          ? Math.max(0, Math.round(row.energy.refillSeconds - elapsedSec))
          : 0
      const tier = tierLabelOf(row.tier)
      const fixed = Math.max(0, Number(row.anlas?.fixed) || 0)
      const purchased = Math.max(0, Number(row.anlas?.purchased) || 0)
      const total = Math.max(fixed + purchased, Number(row.anlas?.total) || 0)
      const fixedPct = total > 0 ? Math.round((fixed / total) * 100) : 0

      return h(
        'div',
        { key: row.id ?? row.fingerprint ?? idx, className: 'nai-s-qrow' },
        h(
          'div',
          { className: 'nai-s-qrow-head' },
          h('span', { className: 'nai-s-dot', 'data-ok': row.ok ? '1' : '0' }),
          h('span', { className: 'nai-s-qrow-name' }, row.label || row.fingerprint || t('sideUnnamedKey')),
          tier ? h('span', { className: 'nai-s-qtier' }, tier) : null,
          h('span', { className: 'nai-s-sp' }),
          row.ok
            ? h('span', { className: 'nai-s-mono nai-s-qrow-total' }, `✦ ${fmtCount(total)}`)
            : h('span', { className: 'nai-s-hint', style: { color: 'var(--bad)' } }, row.error || t('failed'))
        ),
        row.ok
          ? h(
              'div',
              { className: 'nai-s-qrow-bars' },
              ePct !== null
                ? h(
                    'div',
                    { className: 'nai-s-qrow-meter', title: `${t('sideEnergy')} ${ePct}%` },
                    h('span', { className: 'nai-s-mono nai-s-qrow-lbl' }, `⚡${ePct}%`),
                    h(
                      'span',
                      { className: 'nai-s-qbar-track' },
                      h('span', { className: 'nai-s-qbar-fill', 'data-tone': tone, style: { width: `${ePct}%` } })
                    ),
                    refill > 0 ? h('span', { className: 'nai-s-mono nai-s-qrow-sub' }, fmtDuration(refill)) : null
                  )
                : h('span', { className: 'nai-s-hint' }, t('quotaEnergyUnavailableShort')),
              total > 0
                ? h(
                    'div',
                    { className: 'nai-s-qrow-meter', title: `${t('quotaFixed')} ${fmtCount(fixed)} + ${t('quotaPurchased')} ${fmtCount(purchased)}` },
                    h(
                      'span',
                      { className: 'nai-s-qbar-track nai-s-qbar-anlas' },
                      fixedPct > 0 ? h('span', { className: 'nai-s-qbar-seg', 'data-seg': 'fixed', style: { width: `${fixedPct}%` } }) : null,
                      fixedPct < 100 ? h('span', { className: 'nai-s-qbar-seg', 'data-seg': 'purchased', style: { width: `${100 - fixedPct}%` } }) : null
                    ),
                    h('span', { className: 'nai-s-mono nai-s-qrow-sub' }, `${fmtCount(fixed)}+${fmtCount(purchased)}`)
                  )
                : null
            )
          : null
      )
    })
  )
}

/**
 * Compact header quota trigger + rich interactive popover.
 */
function QuotaGauge(props) {
  const { balance, busy = false, credentialOk = false, onRefresh, onOpenSettings, t = (k) => k } = props
  const [open, setOpen] = React.useState(false)
  const [, setTick] = React.useState(0)
  const hasCountdown = balance?.keys?.some((key) => key.ok && key.energy?.refillSeconds > 0)
  const wrapRef = React.useRef(null)

  React.useEffect(() => {
    if (!open) return undefined
    const timer = hasCountdown ? setInterval(() => setTick((n) => n + 1), 1000) : null
    const onPointerDown = (event) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpen(false)
    }
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        setOpen(false)
        wrapRef.current?.querySelector('.nai-s-quota-pill')?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      clearInterval(timer)
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open, hasCountdown])

  if (!credentialOk) return null

  const rows = Array.isArray(balance?.keys) ? balance.keys : []
  const okRows = rows.filter((row) => row.ok)
  const primary = okRows[0] ?? null

  const checkedMs = balance?.checkedAt ? Date.parse(balance.checkedAt) : 0
  const elapsedSec = checkedMs > 0 ? Math.max(0, Math.floor((Date.now() - checkedMs) / 1000)) : 0

  const energy = primary?.energy ?? null
  const hasEnergy = Boolean(energy && !energy.unavailable && energy.percent != null && Number.isFinite(Number(energy.percent)))
  const ePct = hasEnergy ? Math.max(0, Math.min(100, Number(energy.percent))) : null
  const eTone = energyToneOf(energy)
  const liveRefill =
    hasEnergy && Number.isFinite(Number(energy.refillSeconds)) && energy.refillSeconds > 0
      ? Math.max(0, Math.round(energy.refillSeconds - elapsedSec))
      : hasEnergy && energy.refillSeconds === 0
        ? 0
        : null

  // Aggregate Anlas across healthy keys when multiple keys exist, or show primary
  const fixedTotal = okRows.reduce((sum, r) => sum + Math.max(0, Number(r.anlas?.fixed) || 0), 0)
  const purchasedTotal = okRows.reduce((sum, r) => sum + Math.max(0, Number(r.anlas?.purchased) || 0), 0)
  const anlasTotal = okRows.reduce((sum, r) => sum + Math.max(
    Number(r.anlas?.total) || 0, (Number(r.anlas?.fixed) || 0) + (Number(r.anlas?.purchased) || 0), 0
  ), 0)
  const fixedPct = anlasTotal > 0 ? Math.min(100, Math.round((fixedTotal / anlasTotal) * 100)) : 0
  const purchasedPct = anlasTotal > 0 ? Math.max(0, 100 - fixedPct) : 0
  const preciseRefEst = Math.floor(anlasTotal / 5)
  const primaryTier = tierLabelOf(primary?.tier)

  // SVG Ring constants (r = 26 -> circumference ≈ 163.36)
  const ringR = 26
  const ringCirc = 2 * Math.PI * ringR
  const ringOffset = ePct === null ? ringCirc : ringCirc * (1 - ePct / 100)

  const handleToggle = () => {
    const next = !open
    setOpen(next)
    if (next && (!balance || balance.error) && !busy && typeof onRefresh === 'function') {
      onRefresh()
    }
  }

  return h(
    'div',
    { ref: wrapRef, className: 'nai-s-quota-wrap' },
    h(
      'button',
      {
        type: 'button',
        className: 'nai-s-quota-pill',
        'aria-expanded': open ? 'true' : 'false',
        title: t('quotaClickHint'),
        onClick: handleToggle
      },
      primary === null
        ? h('span', { className: 'nai-s-mono' }, busy ? '⚡ …' : `⚡ ${t('quotaShort')}`)
        : [
            hasEnergy
              ? h(
                  'span',
                  { key: 'e', className: 'nai-s-quota-mini' },
                  h('span', { className: 'nai-s-mono' }, `⚡${ePct}%`),
                  h(
                    'span',
                    { className: 'nai-s-quota-minibar' },
                    h('span', { className: 'nai-s-quota-minifill', 'data-tone': eTone, style: { width: `${ePct}%` } })
                  )
                )
              : null,
            h(
              'span',
              { key: 'a', className: 'nai-s-quota-mini' },
              h('span', { className: 'nai-s-mono' }, `✦ ${fmtCount(anlasTotal)}`),
              anlasTotal > 0
                ? h(
                    'span',
                    { className: 'nai-s-quota-minibar nai-s-quota-minibar-anlas' },
                    fixedPct > 0 ? h('span', { className: 'nai-s-qbar-seg', 'data-seg': 'fixed', style: { width: `${fixedPct}%` } }) : null,
                    purchasedPct > 0 ? h('span', { className: 'nai-s-qbar-seg', 'data-seg': 'purchased', style: { width: `${purchasedPct}%` } }) : null
                  )
                : null
            ),
            okRows.length > 1 ? h('span', { key: 'k', className: 'nai-s-quota-kcount nai-s-mono' }, `${okRows.length}K`) : null
          ]
    ),
    open
      ? h(
          'div',
          { className: 'nai-s-quota-pop', role: 'dialog', 'aria-label': t('quotaTitle') },
          h(
            'div',
            { className: 'nai-s-quota-pop-head' },
            h('strong', null, t('quotaTitle')),
            primaryTier ? h('span', { className: 'nai-s-qtier' }, primaryTier) : null,
            h('span', { className: 'nai-s-sp' }),
            h(
              'button',
              {
                type: 'button',
                className: 'nai-s-btn',
                'aria-busy': busy,
                'data-size': 's',
                disabled: busy,
                onClick: () => onRefresh && onRefresh()
              },
              busy ? t('quotaRefreshing') : t('sideBalanceRefresh')
            )
          ),
          h(QuotaStatus, { balance, busy, t }),
          primary === null ? null : h(
                  'div',
                  { className: 'nai-s-quota-hero' },
                  // Energy Ring + Refill ETA
                  h(
                    'div',
                    { className: 'nai-s-quota-ring-row' },
                    h(
                      'div',
                      { className: 'nai-s-quota-ring-box', 'data-tone': eTone },
                      h(
                        'svg',
                        { width: 64, height: 64, viewBox: '0 0 64 64', 'aria-hidden': 'true' },
                        h('circle', {
                          cx: 32,
                          cy: 32,
                          r: ringR,
                          fill: 'none',
                          stroke: 'var(--line)',
                          strokeWidth: 5.5
                        }),
                        h('circle', {
                          className: 'nai-s-quota-ring-arc',
                          cx: 32,
                          cy: 32,
                          r: ringR,
                          fill: 'none',
                          strokeWidth: 5.5,
                          strokeLinecap: 'round',
                          strokeDasharray: `${ringCirc.toFixed(2)}`,
                          strokeDashoffset: `${ringOffset.toFixed(2)}`,
                          transform: 'rotate(-90 32 32)'
                        })
                      ),
                      h('span', { className: 'nai-s-quota-ring-val nai-s-mono' }, ePct === null ? '—' : `${ePct}%`)
                    ),
                    h(
                      'div',
                      { className: 'nai-s-quota-ring-info' },
                      h('div', { className: 'nai-s-quota-sec-title' }, `⚡ ${t('quotaEnergyTitle')}`),
                      !hasEnergy
                        ? h('div', { className: 'nai-s-hint' }, t('quotaEnergyUnavailable'))
                        : liveRefill === 0 || ePct >= 100
                          ? h('div', { className: 'nai-s-quota-ok' }, t('quotaEnergyFullDesc'))
                          : liveRefill !== null && liveRefill > 0
                            ? h(
                                'div',
                                { className: 'nai-s-quota-eta' },
                                `${t('quotaRefillIn')} `,
                                h('strong', { className: 'nai-s-mono' }, fmtDuration(liveRefill)),
                                formatClockEta(liveRefill) ? ` (${t('quotaAround')} ${formatClockEta(liveRefill)})` : ''
                              )
                            : h('div', { className: 'nai-s-hint' }, `${t('sideEnergy')} ${ePct}%`),
                      primary?.tier === 3
                        ? h('div', { className: 'nai-s-hint' }, t('quotaOpusFreeNote'))
                        : null
                    )
                  ),
                  // Anlas Stacked Breakdown
                  h(
                    'div',
                    { className: 'nai-s-quota-anlas-card' },
                    h(
                      'div',
                      { className: 'nai-s-row' },
                      h('span', { className: 'nai-s-quota-sec-title' }, `✦ ${t('quotaAnlasTitle')}`),
                      h('span', { className: 'nai-s-sp' }),
                      h('strong', { className: 'nai-s-mono', style: { fontSize: 14 } }, fmtCount(anlasTotal))
                    ),
                    h(
                      'div',
                      { className: 'nai-s-qbar-track nai-s-qbar-anlas nai-s-qbar-lg' },
                      fixedPct > 0 ? h('span', { className: 'nai-s-qbar-seg', 'data-seg': 'fixed', style: { width: `${fixedPct}%` } }) : null,
                      purchasedPct > 0 ? h('span', { className: 'nai-s-qbar-seg', 'data-seg': 'purchased', style: { width: `${purchasedPct}%` } }) : null
                    ),
                    h(
                      'div',
                      { className: 'nai-s-quota-legend' },
                      h(
                        'span',
                        { className: 'nai-s-quota-leg-item' },
                        h('i', { className: 'nai-s-quota-swatch', 'data-seg': 'fixed' }),
                        `${t('quotaFixed')} `,
                        h('b', { className: 'nai-s-mono' }, fmtCount(fixedTotal))
                      ),
                      h(
                        'span',
                        { className: 'nai-s-quota-leg-item' },
                        h('i', { className: 'nai-s-quota-swatch', 'data-seg': 'purchased' }),
                        `${t('quotaPurchased')} `,
                        h('b', { className: 'nai-s-mono' }, fmtCount(purchasedTotal))
                      )
                    ),
                    h(
                      'div',
                      { className: 'nai-s-quota-est nai-s-hint' },
                      anlasTotal > 0 ? `≈ ${fmtCount(preciseRefEst)} ${t('quotaEstPreciseRef')}` : t('quotaZeroAnlas')
                    )
                  ),
                  rows.length > 1
                    ? h(
                        'div',
                        { className: 'nai-s-quota-pool' },
                        h('div', { className: 'nai-s-label' }, `${t('keys')} (${okRows.length}/${rows.length})`),
                        h(QuotaList, { rows, checkedAt: balance?.checkedAt, t })
                      )
                    : null,
                  onOpenSettings
                    ? h(
                        'div',
                        { className: 'nai-s-row', style: { justifyContent: 'flex-end' } },
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'nai-s-btn',
                            'data-kind': 'ghost',
                            'data-size': 's',
                            onClick: () => {
                              setOpen(false)
                              onOpenSettings()
                            }
                          },
                          `${t('keys')} →`
                        )
                      )
                    : null
                )
        )
      : null
  )
}

module.exports = { QuotaGauge, QuotaList, QuotaStatus }
