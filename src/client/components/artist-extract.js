/** Local-only extraction. No model calls or renders. */
const React = require('react')
const h = React.createElement
const { artistTags, selectionText } = require('../utils/artist-tags.js')

const kindKeys = { artist: 'artCredit', style: 'artStyle', quality: 'artQuality', year: 'artYear' }
function action(label, onClick, options = {}) {
  return h('button', { type: 'button', className: 'nai-s-btn', 'data-size': 's', onClick, ...options }, label)
}

function ArtistExtract({ source, filename, onSave, initialOpen = false, t }) {
  const tokens = React.useMemo(() => artistTags(source), [source])
  const detected = React.useMemo(() => new Set(tokens.flatMap((tag, i) => tag.kind === 'artist' ? [i] : [])), [tokens])
  const [chosen, setChosen] = React.useState(detected)
  const [selection, setSelection] = React.useState('')
  const original = React.useRef(null)
  React.useEffect(() => {
    const field = original.current
    if (!field) return
    // Native select also covers touch handles and programmatic selection, while
    // selectionchange/mouseup/keyup keep older WebViews and Safari in sync.
    const refresh = () => setSelection(field.value.slice(field.selectionStart, field.selectionEnd).trim().replace(/^[,，、\s]+|[,，、\s]+$/g, ''))
    field.addEventListener('select', refresh)
    field.addEventListener('selectionchange', refresh)
    field.addEventListener('mouseup', refresh)
    field.addEventListener('keyup', refresh)
    return () => {
      field.removeEventListener('select', refresh)
      field.removeEventListener('selectionchange', refresh)
      field.removeEventListener('mouseup', refresh)
      field.removeEventListener('keyup', refresh)
    }
  }, [])
  const [open, setOpen] = React.useState(Boolean(initialOpen))
  const [manual, setManual] = React.useState(null)
  const [name, setName] = React.useState(() => filename.replace(/\.[^.]+$/, ''))
  const [suffix, setSuffix] = React.useState('')
  const [negative, setNegative] = React.useState('')
  const [saving, setSaving] = React.useState(false)
  const [saved, setSaved] = React.useState(null)
  const [error, setError] = React.useState('')
  const text = manual ?? selectionText(source, tokens, chosen)
  const draft = { name: name.trim(), positivePrompt: text.trim(), positiveSuffix: suffix.trim(), negativePrompt: negative.trim() }
  const signature = JSON.stringify(draft)
  const unchanged = saved?.signature === signature
  const save = async (apply) => {
    if (saving || unchanged || !draft.name || !draft.positivePrompt) return
    setSaving(true)
    setError('')
    try {
      const result = await onSave(draft, apply)
      setSaved({ signature, applied: result.applied })
      if (result.applyError) setError(`${t('artApplyFailed')}: ${result.applyError}`)
    } catch (err) {
      setError(err.message || t('failed'))
    } finally {
      setSaving(false)
    }
  }
  const pick = (items) => {
    setManual(null)
    setChosen(items)
  }
  const toggle = (i) => {
    const next = new Set(chosen)
    if (next.has(i)) next.delete(i)
    else next.add(i)
    pick(next)
  }
  const edit = (label, value, change) => h('label', { className: 'nai-s-field' },
    h('span', { className: 'nai-s-label' }, label),
    h('textarea', { className: 'nai-s-in nai-s-mono', rows: 2, spellCheck: false, value, onChange: (e) => change(e.target.value) }))
  return h('div', { className: 'nai-s-art-extract' },
    h('label', { className: 'nai-s-reader-field' },
      h('span', null, t('sideArtPositive')),
      h('textarea', { ref: original, className: 'nai-s-reader-val', readOnly: true, rows: 4, value: source, spellCheck: false })
    ),
    h('div', { className: 'nai-s-row' },
      action(open ? t('sideArtTextClose') : `${t('artExtract')}${detected.size ? ` (${detected.size})` : ''}`, () => setOpen(!open), { 'aria-expanded': open }),
      selection ? action(t('artUseSelection'), () => { setOpen(true); setManual(selection) }, { disabled: saving }) : null,
      !open && !selection ? h('span', { className: 'nai-s-hint' }, t('artSelectHint')) : null
    ),
    open ? h('fieldset', { className: 'nai-s-extract-fields', disabled: saving, 'aria-label': t('artExtract') },
      h('div', { className: 'nai-s-row' },
        manual === null ? h('strong', null, `${t('artSelected')} ${chosen.size}/${tokens.length}`) : null,
        manual === null && detected.size === 0 ? h('span', { className: 'nai-s-hint' }, t('artNoCredits')) : null,
        action(manual === null ? t('artAuto') : t('artRepick'), () => pick(manual === null ? detected : chosen), { 'data-kind': 'ghost' }),
        manual === null ? action(t('sideClear'), () => pick(new Set()), { 'data-kind': 'ghost' }) : null
      ),
      manual === null ? h('div', { className: 'nai-s-art-tokens', role: 'group', 'aria-label': t('artExtract') },
        tokens.map((tag, i) => h('button', {
          key: i, type: 'button', className: 'nai-s-chip', 'aria-pressed': chosen.has(i), title: tag.standalone,
          onClick: () => toggle(i)
        }, tag.kind !== 'other' ? h('span', null, t(kindKeys[tag.kind])) : null, tag.standalone))) : null,
      edit(t('sideArtistNew'), text, setManual),
      h('details', null, h('summary', null, t('artMore')), edit(t('sideArtSuffix'), suffix, setSuffix), edit(t('sideArtNegative'), negative, setNegative)),
      h('label', { className: 'nai-s-field' }, h('span', { className: 'nai-s-label' }, t('sideArtName')),
        h('input', { className: 'nai-s-in', value: name, placeholder: t('sideArtistNewNamePh'), onChange: (e) => setName(e.target.value) })),
      unchanged ? h('span', { role: 'status' }, saved.applied ? t('artApplied') : t('sideArtCreated')) : h('div', { className: 'nai-s-row' },
        action(saving ? t('sideArtistNewSaving') : t('sideArtistNewSaveOnly'), () => save(false), { 'data-kind': 'primary', disabled: !draft.name || !draft.positivePrompt }),
        action(t('sideArtistNewSave'), () => save(true), { disabled: !draft.name || !draft.positivePrompt })
      ),
      error ? h('span', { role: 'alert' }, error) : null
    ) : null
  )
}

module.exports = { ArtistExtract }
