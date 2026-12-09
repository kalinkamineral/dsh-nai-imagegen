const React = require('react')
const { API } = require('../api.js')

const h = React.createElement

/**
 * NovelAI V4.5 / V5 Precise Reference card (Character / Style / Character&Style / V5 Outfit)
 * with local saved-preset reuse.
 *
 * V5 (Nov 24, 2026 spec): hides Fidelity slider, exposes Strength 0–5, Outfit, and Prefer same outfit.
 * V4.5: exposes Strength 0–1 + Fidelity 0–1 + Character / Style / Character&Style.
 */
function PreciseRefCard({
  model = '',
  refs = [],
  onChange,
  characters = [],
  shots = [],
  savedPresets = [],
  onSavePreset,
  onDeletePreset,
  compact = false,
  t
}) {
  const isV5 = /^nai-diffusion-5/.test(String(model))
  const isV45 = /^nai-diffusion-4-5/.test(String(model))
  const supported = isV5 || isV45
  const maxStrength = isV5 ? 5 : 1
  const fileInput = React.useRef(null)
  const [pickSource, setPickSource] = React.useState('') // '' | 'saved' | 'char' | 'gallery'
  const [savingId, setSavingId] = React.useState('')

  const charsWithCover = React.useMemo(
    () => (characters ?? []).filter((c) => c && c.hasCover === true),
    [characters]
  )

  const addRef = (entry) => {
    if (refs.length >= 6) return
    onChange([
      ...refs,
      {
        id: `pr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'character',
        strength: 1,
        fidelity: 1,
        preferSameOutfit: false,
        ...entry
      }
    ])
  }

  const updateRef = (id, patch) => {
    onChange(refs.map((row) => (row.id === id ? { ...row, ...patch } : row)))
  }

  const removeRef = (id) => {
    onChange(refs.filter((row) => row.id !== id))
  }

  const onFilePick = async (event) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    for (const file of files) {
      if (refs.length >= 6) break
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result ?? ''))
        reader.onerror = () => reject(new Error('read failed'))
        reader.readAsDataURL(file)
      }).catch(() => '')
      if (!dataUrl) continue
      addRef({ previewUrl: dataUrl, dataUrl, label: file.name })
    }
  }

  const handleSavePreset = async (row) => {
    if (typeof onSavePreset !== 'function') return
    setSavingId(row.id)
    try {
      await onSavePreset(row)
    } finally {
      setSavingId('')
    }
  }

  if (!supported) {
    return h('p', { className: 'nai-s-hint' }, t('preciseRefUnsupported'))
  }

  const typeOptions = [
    ['character', t('preciseRefTypeChar')],
    ['character&style', t('preciseRefTypeCharStyle')],
    ['style', t('preciseRefTypeStyle')],
    ...(isV5 ? [['outfit', t('preciseRefTypeOutfit')]] : [])
  ]

  const typeLabelOf = (val) => {
    const found = typeOptions.find(([k]) => k === val)
    return found ? found[1] : val
  }

  return h(
    'div',
    { className: 'nai-s-stack' },
    compact ? null : h('p', { className: 'nai-s-hint' }, isV5 ? t('preciseRefHintV5') : t('preciseRefHintV45')),
    h(
      'div',
      { className: 'nai-s-row' },
      h(
        'button',
        {
          type: 'button',
          className: 'nai-s-btn',
          'data-size': 's',
          disabled: refs.length >= 6,
          onClick: () => fileInput.current?.click()
        },
        `＋ ${t('preciseRefUpload')}`
      ),
      savedPresets.length > 0
        ? h(
            'button',
            {
              type: 'button',
              className: 'nai-s-btn',
              'data-kind': 'ghost',
              'data-size': 's',
              'aria-pressed': pickSource === 'saved' ? 'true' : 'false',
              disabled: refs.length >= 6,
              onClick: () => setPickSource((cur) => (cur === 'saved' ? '' : 'saved'))
            },
            `${t('preciseRefSaved')} (${savedPresets.length})`
          )
        : null,
      charsWithCover.length > 0
        ? h(
            'button',
            {
              type: 'button',
              className: 'nai-s-btn',
              'data-kind': 'ghost',
              'data-size': 's',
              'aria-pressed': pickSource === 'char' ? 'true' : 'false',
              disabled: refs.length >= 6,
              onClick: () => setPickSource((cur) => (cur === 'char' ? '' : 'char'))
            },
            t('preciseRefFromChar')
          )
        : null,
      shots.length > 0
        ? h(
            'button',
            {
              type: 'button',
              className: 'nai-s-btn',
              'data-kind': 'ghost',
              'data-size': 's',
              'aria-pressed': pickSource === 'gallery' ? 'true' : 'false',
              disabled: refs.length >= 6,
              onClick: () => setPickSource((cur) => (cur === 'gallery' ? '' : 'gallery'))
            },
            t('preciseRefFromGallery')
          )
        : null,
      refs.length > 0
        ? [
            h('span', { key: 'sp', className: 'nai-s-sp' }),
            h(
              'button',
              {
                key: 'clr',
                type: 'button',
                className: 'nai-s-btn',
                'data-kind': 'ghost',
                'data-size': 's',
                onClick: () => onChange([])
              },
              t('sideClear')
            )
          ]
        : null,
      h('input', { ref: fileInput, type: 'file', accept: 'image/png,image/jpeg,image/webp', multiple: true, hidden: true, onChange: onFilePick })
    ),

    pickSource === 'saved'
      ? h(
          'div',
          { className: 'nai-s-pref-picker' },
          savedPresets.map((preset) => {
            const url = `${API}/precise-ref-image?id=${encodeURIComponent(preset.id)}`
            return h(
              'div',
              { key: preset.id, className: 'nai-s-pref-pick-wrap' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'nai-s-pref-pick',
                  title: `${preset.label} · ${typeLabelOf(preset.type)} · ${preset.strength}`,
                  onClick: () => {
                    addRef({
                      previewUrl: url,
                      presetId: preset.id,
                      label: preset.label,
                      type: !isV5 && preset.type === 'outfit' ? 'character' : preset.type,
                      strength: Math.min(maxStrength, Number(preset.strength ?? 1)),
                      fidelity: Number(preset.fidelity ?? 1),
                      preferSameOutfit: preset.preferSameOutfit === true
                    })
                    setPickSource('')
                  }
                },
                h('img', { src: url, alt: preset.label, loading: 'lazy' }),
                h('span', null, preset.label)
              ),
              typeof onDeletePreset === 'function'
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'nai-s-pref-pick-del',
                      title: t('sideRemove'),
                      onClick: (e) => {
                        e.stopPropagation()
                        onDeletePreset(preset.id)
                      }
                    },
                    '×'
                  )
                : null
            )
          })
        )
      : null,

    pickSource === 'char'
      ? h(
          'div',
          { className: 'nai-s-pref-picker' },
          charsWithCover.slice(0, 24).map((char) => {
            const url = `${API}/character-image?id=${encodeURIComponent(char.id)}&v=${encodeURIComponent(char.coverVersion ?? '')}`
            return h(
              'button',
              {
                key: char.id,
                type: 'button',
                className: 'nai-s-pref-pick',
                title: char.name,
                onClick: () => {
                  addRef({ previewUrl: url, characterId: char.id, label: char.name, type: 'character' })
                  setPickSource('')
                }
              },
              h('img', { src: url, alt: char.name, loading: 'lazy' }),
              h('span', null, char.name)
            )
          })
        )
      : null,

    pickSource === 'gallery'
      ? h(
          'div',
          { className: 'nai-s-pref-picker' },
          shots.slice(0, 18).map((file) => {
            const url = `${API}/file?name=${encodeURIComponent(file.name)}&preview=1`
            return h(
              'button',
              {
                key: file.name,
                type: 'button',
                className: 'nai-s-pref-pick',
                title: file.name,
                onClick: () => {
                  addRef({ previewUrl: url, galleryName: file.name, label: file.name, type: 'character' })
                  setPickSource('')
                }
              },
              h('img', { src: url, alt: file.name, loading: 'lazy' }),
              h('span', null, file.name.replace(/\.png$/i, '').slice(-12))
            )
          })
        )
      : null,

    refs.map((row) =>
      h(
        'div',
        { key: row.id, className: 'nai-s-pref-row' },
        h('img', { className: 'nai-s-pref-thumb', src: row.previewUrl, alt: row.label }),
        h(
          'div',
          { className: 'nai-s-pref-body' },
          h(
            'div',
            { className: 'nai-s-row' },
            h('span', { className: 'nai-s-pref-name', title: row.label }, row.label),
            h('span', { className: 'nai-s-sp' }),
            typeof onSavePreset === 'function' && !row.presetId
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'nai-s-btn',
                    'data-kind': 'ghost',
                    'data-size': 's',
                    disabled: savingId === row.id,
                    title: t('preciseRefSaveHint'),
                    onClick: () => handleSavePreset(row)
                  },
                  savingId === row.id ? '…' : `☆ ${t('preciseRefSaveBtn')}`
                )
              : null,
            h(
              'button',
              {
                type: 'button',
                className: 'nai-s-btn',
                'data-kind': 'ghost',
                'data-size': 's',
                title: t('sideRemove'),
                onClick: () => removeRef(row.id)
              },
              '×'
            )
          ),
          h(
            'div',
            { className: 'nai-s-chips', role: 'group' },
            typeOptions.map(([val, label]) =>
              h(
                'button',
                {
                  key: val,
                  type: 'button',
                  className: 'nai-s-chip',
                  'aria-pressed': row.type === val ? 'true' : 'false',
                  onClick: () => updateRef(row.id, { type: val })
                },
                label
              )
            )
          ),
          isV5
            ? h(
                'label',
                { className: 'nai-s-field' },
                h('span', { className: 'nai-s-label' }, `${t('preciseRefStrength')} ${Number(row.strength ?? 1).toFixed(2)}`),
                h('input', {
                  className: 'nai-s-range',
                  type: 'range',
                  min: 0,
                  max: maxStrength,
                  step: 0.05,
                  value: Math.min(maxStrength, Number(row.strength ?? 1)),
                  onChange: (event) => updateRef(row.id, { strength: Number(event.target.value) })
                })
              )
            : h(
                'div',
                { className: 'nai-s-grid' },
                h(
                  'label',
                  { className: 'nai-s-field' },
                  h('span', { className: 'nai-s-label' }, `${t('preciseRefStrength')} ${Number(row.strength ?? 1).toFixed(2)}`),
                  h('input', {
                    className: 'nai-s-range',
                    type: 'range',
                    min: 0,
                    max: maxStrength,
                    step: 0.05,
                    value: Math.min(maxStrength, Number(row.strength ?? 1)),
                    onChange: (event) => updateRef(row.id, { strength: Number(event.target.value) })
                  })
                ),
                h(
                  'label',
                  { className: 'nai-s-field' },
                  h('span', { className: 'nai-s-label' }, `${t('preciseRefFidelity')} ${Number(row.fidelity ?? 1).toFixed(2)}`),
                  h('input', {
                    className: 'nai-s-range',
                    type: 'range',
                    min: 0,
                    max: 1,
                    step: 0.05,
                    value: Number(row.fidelity ?? 1),
                    onChange: (event) => updateRef(row.id, { fidelity: Number(event.target.value) })
                  })
                )
              ),
          isV5 && (row.type === 'character' || row.type === 'character&style')
            ? h(
                'label',
                { className: 'nai-s-check-inline' },
                h('input', {
                  type: 'checkbox',
                  checked: row.preferSameOutfit === true,
                  onChange: (event) => updateRef(row.id, { preferSameOutfit: event.target.checked })
                }),
                t('preciseRefSameOutfit')
              )
            : null
        )
      )
    )
  )
}

module.exports = { PreciseRefCard }
