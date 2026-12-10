/**
 * About & Auto-Update tab for Desktop DSH.
 *
 * Displays plugin version, installation mode (Git vs ZIP), update status &
 * release notes, one-click update with live progress bar, auto-update settings,
 * GitHub mirror option, and sanitized diagnostic export.
 */
const React = require('react')
const h = React.createElement
const { api } = require('../api.js')
const { copyTextToClipboard } = require('../dom/image-menu.js')
const { formatBytes, wbLogTime } = require('../utils/workbench.js')

function AboutTab({
  visible,
  about,
  updateJob,
  checking,
  applying,
  form,
  setForm,
  onCheckUpdate,
  onApplyUpdate,
  onRunDoctor,
  onToast,
  t
}) {
  const [diagBusy, setDiagBusy] = React.useState(false)
  const update = about?.update ?? {}
  const latest = update.latest ?? null
  const job = updateJob ?? update.job ?? { status: 'idle' }
  const jobRunning = ['checking', 'downloading', 'verifying', 'backing-up', 'applying'].includes(job.status)
  const pct = job.total && job.total > 0 ? Math.min(100, Math.round((job.received / job.total) * 100)) : null

  const onCopyDiagnostics = async () => {
    setDiagBusy(true)
    try {
      const diag = await api('/diagnostics')
      await copyTextToClipboard(JSON.stringify(diag, null, 2))
      onToast?.(t('aboutDiagCopied'))
    } catch (err) {
      onToast?.(err?.message || t('failed'), 'bad')
    } finally {
      setDiagBusy(false)
    }
  }

  return h(
    'div',
    { className: 'nai-s-pane nai-s-about', hidden: !visible },

    // ---- Restart required banner ----
    update.pendingRestart
      ? h(
          'div',
          { className: 'nai-s-flash', 'data-tone': 'ok', style: { margin: 0 } },
          h(
            'span',
            null,
            `${t('aboutPendingRestart')} v${update.appliedVersion || latest?.version || ''}。${t('aboutPendingRestartHint')}`
          )
        )
      : null,

    // ---- Hero / Version & Environment card ----
    h(
      'section',
      { className: 'nai-s-about-card' },
      h(
        'div',
        { className: 'nai-s-about-hero' },
        h(
          'div',
          { className: 'nai-s-about-title-wrap' },
          h('strong', { className: 'nai-s-about-name' }, about?.name || 'dsh-nai-imagegen'),
          h('span', { className: 'nai-s-pill nai-s-mono' }, `v${about?.version || '—'}`),
          h(
            'span',
            { className: 'nai-s-pill', 'data-tone': about?.installMode === 'git' ? 'ok' : undefined },
            about?.installMode === 'git'
              ? `Git · ${about.git?.branch || 'HEAD'}@${about.git?.commit || ''}${about.git?.dirty ? ' *' : ''}`
              : t('aboutInstallZip')
          )
        ),
        h('p', { className: 'nai-s-hint' }, t('aboutSubtitle'))
      ),
      h(
        'div',
        { className: 'nai-s-about-kv' },
        h('span', { className: 'nai-s-label' }, t('aboutCreators')),
        h('span', null, t('aboutCreatorsValue')),
        h('span', { className: 'nai-s-label' }, t('aboutRuntime')),
        h('span', { className: 'nai-s-mono' }, `${about?.nodeVersion || '—'} · ${about?.platform || '—'}/${about?.arch || '—'}`),
        h('span', { className: 'nai-s-label' }, t('aboutInstallDir')),
        h('span', { className: 'nai-s-path' }, about?.packageRoot || '—'),
        h('span', { className: 'nai-s-label' }, t('aboutLicense')),
        h('span', { className: 'nai-s-mono' }, about?.license || 'MIT')
      ),
      h(
        'div',
        { className: 'nai-s-row' },
        about?.homepage
          ? h('a', { className: 'nai-s-btn', 'data-kind': 'ghost', 'data-size': 's', href: about.homepage, target: '_blank', rel: 'noreferrer' }, 'GitHub')
          : null,
        about?.releasesUrl
          ? h('a', { className: 'nai-s-btn', 'data-kind': 'ghost', 'data-size': 's', href: about.releasesUrl, target: '_blank', rel: 'noreferrer' }, 'Releases')
          : null,
        about?.issuesUrl
          ? h('a', { className: 'nai-s-btn', 'data-kind': 'ghost', 'data-size': 's', href: about.issuesUrl, target: '_blank', rel: 'noreferrer' }, 'Issues')
          : null
      )
    ),

    // ---- Update Status & One-Click Update card ----
    h(
      'section',
      { className: 'nai-s-about-card' },
      h(
        'div',
        { className: 'nai-s-row' },
        h('strong', { style: { fontSize: 13 } }, t('aboutUpdateTitle')),
        h(
          'span',
          {
            className: 'nai-s-pill',
            'data-tone': update.pendingRestart ? 'ok' : update.available ? 'warn' : update.lastError ? 'bad' : 'ok'
          },
          update.pendingRestart
            ? `${t('aboutStatusReady')} v${update.appliedVersion}`
            : update.available
              ? `${t('aboutStatusAvailable')} ${latest?.tag || `v${latest?.version}`}`
              : update.lastError
                ? t('aboutStatusError')
                : latest
                  ? t('aboutStatusLatest')
                  : t('aboutStatusUnchecked')
        ),
        h('span', { className: 'nai-s-sp' }),
        h(
          'button',
          {
            type: 'button',
            className: 'nai-s-btn',
            'data-size': 's',
            disabled: checking || applying || jobRunning,
            onClick: () => onCheckUpdate(true)
          },
          checking ? t('aboutChecking') : t('aboutCheckNow')
        ),
        update.available && !update.pendingRestart
          ? h(
              'button',
              {
                type: 'button',
                className: 'nai-s-btn',
                'data-kind': 'primary',
                'data-size': 's',
                disabled: applying || jobRunning || (about?.installMode === 'git' && about?.git?.dirty),
                title: about?.installMode === 'git' && about?.git?.dirty ? t('aboutGitDirtyHint') : undefined,
                onClick: onApplyUpdate
              },
              applying || jobRunning ? t('aboutUpdating') : t('aboutUpdateNow')
            )
          : null
      ),
      update.lastCheckedAt
        ? h('p', { className: 'nai-s-hint nai-s-mono' }, `${t('aboutLastChecked')}: ${wbLogTime(update.lastCheckedAt)}`)
        : null,
      about?.installMode === 'git' && about?.git?.dirty
        ? h('p', { className: 'nai-s-hint', style: { color: 'var(--warn)' } }, t('aboutGitDirtyHint'))
        : null,
      jobRunning || job.status === 'done'
        ? h(
            'div',
            { className: 'nai-s-progress' },
            h(
              'div',
              { className: 'nai-s-row' },
              h('span', { className: 'nai-s-hint', style: { color: 'var(--ink2)' } }, job.stage || t('aboutUpdating')),
              h('span', { className: 'nai-s-sp' }),
              job.received > 0
                ? h('span', { className: 'nai-s-mono nai-s-hint' }, `${formatBytes(job.received)}${job.total ? ` / ${formatBytes(job.total)} (${pct}%)` : ''}`)
                : null
            ),
            h(
              'div',
              { className: 'nai-s-progress-track' },
              h('div', {
                className: 'nai-s-progress-bar',
                'data-indeterminate': pct === null && jobRunning ? '1' : undefined,
                style: { width: job.status === 'done' ? '100%' : pct !== null ? `${pct}%` : '40%' }
              })
            )
          )
        : null,
      (job.status === 'error' && job.error) || update.lastError
        ? h('p', { className: 'nai-s-hint', style: { color: 'var(--bad)' } }, job.error || update.lastError)
        : null,
      latest
        ? h(
            'details',
            { className: 'nai-s-card', open: update.available ? true : undefined },
            h(
              'summary',
              null,
              h('span', { className: 'nai-s-card-title' }, `${latest.name || latest.tag}`),
              h('span', { className: 'nai-s-card-sum nai-s-mono' }, latest.publishedAt ? latest.publishedAt.slice(0, 10) : '')
            ),
            h(
              'div',
              { className: 'nai-s-card-body' },
              h('pre', { className: 'nai-s-release-notes' }, latest.body || t('aboutNoNotes')),
              latest.htmlUrl
                ? h('a', { className: 'nai-s-hint', href: latest.htmlUrl, target: '_blank', rel: 'noreferrer' }, t('aboutOpenRelease'))
                : null
            )
          )
        : null
    ),

    // ---- Auto-Update Preferences ----
    h(
      'section',
      { className: 'nai-s-about-card' },
      h('strong', { style: { fontSize: 13 } }, t('aboutPrefsTitle')),
      h(
        'div',
        { className: 'nai-s-switch' },
        h('div', null, h('div', { className: 'nai-s-switch-name' }, t('aboutAutoCheck')), h('p', { className: 'nai-s-hint' }, t('aboutAutoCheckHint'))),
        h('button', {
          type: 'button',
          role: 'switch',
          'aria-checked': form?.autoCheckUpdate !== false ? 'true' : 'false',
          'aria-label': t('aboutAutoCheck'),
          className: 'nai-s-switch-btn',
          onClick: () => setForm((prev) => ({ ...prev, autoCheckUpdate: prev.autoCheckUpdate === false }))
        })
      ),
      h(
        'div',
        { className: 'nai-s-switch' },
        h('div', null, h('div', { className: 'nai-s-switch-name' }, t('aboutAutoApply')), h('p', { className: 'nai-s-hint' }, t('aboutAutoApplyHint'))),
        h('button', {
          type: 'button',
          role: 'switch',
          'aria-checked': form?.autoApplyUpdate === true ? 'true' : 'false',
          'aria-label': t('aboutAutoApply'),
          className: 'nai-s-switch-btn',
          onClick: () => setForm((prev) => ({ ...prev, autoApplyUpdate: prev.autoApplyUpdate !== true }))
        })
      ),
      h(
        'label',
        { className: 'nai-s-field' },
        h('span', { className: 'nai-s-label' }, t('aboutMirror')),
        h('input', {
          className: 'nai-s-in nai-s-mono',
          spellCheck: false,
          placeholder: 'https://gh-proxy.com/',
          value: form?.updateMirror ?? '',
          onChange: (event) => setForm((prev) => ({ ...prev, updateMirror: event.target.value }))
        }),
        h('span', { className: 'nai-s-hint' }, t('aboutMirrorHint'))
      ),
      h('p', { className: 'nai-s-hint' }, t('aboutSaveHint'))
    ),

    // ---- Quick Diagnostics ----
    h(
      'section',
      { className: 'nai-s-about-card' },
      h('strong', { style: { fontSize: 13 } }, t('aboutDiagTitle')),
      h('p', { className: 'nai-s-hint' }, t('aboutDiagHint')),
      h(
        'div',
        { className: 'nai-s-row' },
        h('button', { type: 'button', className: 'nai-s-btn', 'data-size': 's', onClick: onRunDoctor }, t('sideHealthRun')),
        h('button', { type: 'button', className: 'nai-s-btn', 'data-kind': 'ghost', 'data-size': 's', disabled: diagBusy, onClick: onCopyDiagnostics }, diagBusy ? t('loading') : t('aboutCopyDiag'))
      )
    )
  )
}

module.exports = { AboutTab }
