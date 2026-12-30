export function createDraft(require) {

  const React = require('react')
  const h = React.createElement
  const { useCallback, useEffect, useLayoutEffect, useRef, useState } = React

  const NS = 'draftSuggest'
  const ROUTE = '/plugins/dsh-draft-suggest'
  const POLL_MS = 1200

  /* ── copy ───────────────────────────────────────────────────────────────── */

  const ZH = {
    acceptHint: '按 Tab 采纳这条建议',
    settingsTitle: '下一步建议',
    settingsSummary: '回复结束后预测下一步指令',
    summaryModel: '模型 {model}',
    description: 'DSH 回复完成后，用一个小模型预测你下一步最可能输入的指令，以浅灰字显示在输入框里，按 Tab 采纳。',
    enabled: '启用建议',
    enabledHint: '关闭后不再调用模型，也不会显示建议。',
    provider: '提供方',
    providerHint: '留空时按模型目录匹配。使用 Go 套餐可填写 opencode-go。',
    model: '模型',
    modelHint: '留空沿用当前会话的模型和账户。指定其他模型后，建议将使用所选线路的额度。',
    save: '保存',
    saving: '保存中…',
    saved: '已保存',
    saveFailed: '保存失败：{reason}',
    probe: '测试模型',
    probing: '测试中…',
    probeOk: '模型可用，示例：{text}',
    probeEmpty: '模型可用，但没有给出建议。',
    probeFailed: '测试失败：{code} {message}',
    loadFailed: '读取设置失败。',
    placeholderProvider: '例如 opencode-go',
    placeholderModel: '跟随当前会话',
    fileHint: '设置保存在 {file}',
    errorUnavailable: '下一步建议暂不可用',
    pendingHint: '正在生成下一步建议…',
    emptyHint: '本轮没有生成下一步建议',
    timeoutHint: '下一步建议生成超时',
    retry: '重试',
    errorSettingsHint: '设置 → 插件 → 下一步建议 里可以改模型',
  }

  const EN = {
    acceptHint: 'Press Tab to accept this suggestion',
    settingsTitle: 'Next-step suggestions',
    settingsSummary: 'Predicts your next instruction after each reply',
    summaryModel: 'model {model}',
    description: 'After DSH finishes a reply, a small model predicts the instruction you are most likely to type next and shows it as light-grey text in the composer. Press Tab to accept.',
    enabled: 'Enable suggestions',
    enabledHint: 'When off, no model is called and nothing is shown.',
    provider: 'Provider',
    providerHint: 'Leave blank to match the model in the catalog, or enter opencode-go for a Go plan.',
    model: 'Model',
    modelHint: 'Leave blank to use the current conversation’s model and account. A different route uses that account’s quota.',
    save: 'Save',
    saving: 'Saving…',
    saved: 'Saved',
    saveFailed: 'Save failed: {reason}',
    probe: 'Test model',
    probing: 'Testing…',
    probeOk: 'Model works. Sample: {text}',
    probeEmpty: 'Model works but returned no suggestion.',
    probeFailed: 'Test failed: {code} {message}',
    loadFailed: 'Could not read the settings.',
    placeholderProvider: 'e.g. opencode-go',
    placeholderModel: 'Use the current conversation',
    fileHint: 'Settings live in {file}',
    errorUnavailable: 'Next-step suggestions unavailable',
    pendingHint: 'Generating a next-step suggestion…',
    emptyHint: 'No next-step suggestion for this turn',
    timeoutHint: 'Next-step suggestion timed out',
    retry: 'Retry',
    errorSettingsHint: 'change the model under Settings → Plugins → Next-step suggestions',
  }

  /* ── styles ─────────────────────────────────────────────────────────────── */

  const CSS = `
    .dds-input:focus { outline: none; border-color: var(--dsw-alias-brand-primary) }
    .dds-btn { transition: background-color .14s ease, border-color .14s ease, color .14s ease }
    .dds-btn:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2) }
    .dds-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px }
  `

  const S = {
    tabBadge: {
      flex: 'none',
      font: 'inherit',
      fontSize: 11,
      lineHeight: '20px',
      padding: '0 6px',
      borderRadius: 4,
      border: '1px solid var(--dsw-alias-border-l2)',
      color: 'var(--dsw-alias-label-tertiary)',
      background: 'transparent',
      cursor: 'pointer',
    },
    card: {
      display: 'flex',
      flexDirection: 'column',
      gap: 12,
      padding: '4px 0 8px',
      fontSize: 13,
      lineHeight: 1.5,
      color: 'var(--dsw-alias-label-primary)',
    },
    row: { display: 'flex', flexDirection: 'column', gap: 5 },
    label: { fontSize: 12.5, fontWeight: 500 },
    hint: { fontSize: 11.5, color: 'var(--dsw-alias-label-tertiary)' },
    input: {
      boxSizing: 'border-box',
      width: '100%',
      height: 32,
      padding: '0 10px',
      borderRadius: 8,
      border: '1px solid var(--dsw-alias-border-l2)',
      background: 'var(--dsw-alias-bg-layer-1)',
      color: 'var(--dsw-alias-label-primary)',
      font: 'inherit',
      fontSize: 12.5,
    },
    checkRow: { display: 'flex', alignItems: 'center', gap: 8 },
    checkbox: { width: 15, height: 15, margin: 0, accentColor: 'var(--dsw-alias-brand-primary)' },
    actions: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
    btn: {
      display: 'inline-flex',
      alignItems: 'center',
      height: 30,
      padding: '0 12px',
      borderRadius: 8,
      border: '1px solid var(--dsw-alias-border-l2)',
      background: 'transparent',
      color: 'var(--dsw-alias-label-primary)',
      fontSize: 12.5,
      cursor: 'pointer',
    },
    btnPrimary: {
      borderColor: 'transparent',
      background: 'var(--dsw-alias-button-primary-fill)',
      color: 'var(--dsw-alias-label-primary-inverted)',
    },
    btnDisabled: { opacity: 0.55, cursor: 'default' },
    statusOk: { fontSize: 11.5, color: 'var(--dsw-alias-state-success-primary)' },
    statusError: { fontSize: 11.5, color: 'var(--dsw-alias-state-error-primary)' },
    summary: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' },
  }

  /* ── helpers ────────────────────────────────────────────────────────────── */

  async function requestJson(path, options) {
    const response = await fetch(path, {
      cache: 'no-store',
      headers: {
        accept: 'application/json',
        ...(options?.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...options,
    })
    const body = await response.json().catch(() => null)
    if (!response.ok) throw Object.assign(new Error('HTTP ' + response.status), { body })
    return body
  }

  function format(t, template, values) {
    let text = t(template)
    for (const [key, value] of Object.entries(values ?? {})) text = text.replaceAll('{' + key + '}', String(value))
    return text
  }

  /**
   * The composer hint is a lone text node in older DSH builds. DSH 0.3 renders
   * it through the inline `conversation.input.placeholder` chain outlet, which
   * wraps the fallback in a transparent `display: contents` span. Follow only
   * that known wrapper so a host-owned or third-party placeholder is untouched.
   */
  function placeholderTextNode(hint) {
    let node = hint?.firstChild
    while (node?.nodeType === 1) {
      if (node.getAttribute?.('data-slot') !== 'conversation.input.placeholder') return null
      if (!/display\s*:\s*contents/i.test(node.getAttribute('style') ?? '')) return null
      if (node.childNodes?.length !== 1) return null
      node = node.firstChild
    }
    return node?.nodeType === 3 ? node : null
  }

  /* ── native composer placeholder ────────────────────────────────────────── */

  function SuggestionControl(props) {
    const { sessionId, useInput, useSession, inputActions, t, getDefaultPlaceholder } = props
    const tr = typeof t === 'function' ? t : (key) => key
    const readInput = typeof useInput === 'function' ? useInput : () => ({ draft: '', phase: 'plain' })
    const input = readInput((state) => state) ?? {}
    const running = useSession?.((state) => state?.running === true) ?? false
    const setDraft = typeof inputActions?.setDraft === 'function' ? inputActions.setDraft : undefined

    const [suggestion, setSuggestion] = useState({ status: 'idle' })
    const [attached, setAttached] = useState(false)
    const buttonRef = useRef(null)
    const editorRef = useRef(null)
    const suggestionRef = useRef(suggestion)
    const requestVersion = useRef(0)
    const refreshRef = useRef(null)
    const dismissedRef = useRef(null)
    suggestionRef.current = suggestion

    const draft = typeof input.draft === 'string' ? input.draft : ''
    const phase = input.phase ?? 'inert'
    const sending = running || phase === 'submitting'
    const canPoll = !sending && draft === '' && phase === 'plain' && !input.attachmentIds?.length
    const current = canPoll && suggestion.sessionId === sessionId
    const showable = current && suggestion.status === 'ready'
      && typeof suggestion.text === 'string' && suggestion.text !== ''
    const failed = current && suggestion.status === 'error'
    const empty = current && suggestion.status === 'empty'
    const pending = current && suggestion.status === 'pending'
    let placeholder = ''
    if (showable) placeholder = suggestion.text
    else if (pending) placeholder = tr('pendingHint')
    else if (empty) placeholder = tr('emptyHint')
    else if (failed) placeholder = suggestion.code === 'TIMEOUT' ? tr('timeoutHint') : tr('errorUnavailable') + ' · ' + (suggestion.code ?? 'ERROR')

    useEffect(() => {
      setSuggestion({ status: 'idle' })
      dismissedRef.current = null
    }, [sessionId, sending])

    useEffect(() => {
      if (!canPoll || typeof sessionId !== 'string' || sessionId === '') return undefined
      let live = true
      let inFlight = 0
      const load = async (retryTurn) => {
        if (document.hidden || (inFlight && retryTurn === undefined)) return
        const version = ++requestVersion.current
        inFlight = version
        const retry = retryTurn === undefined ? '' : '&retry=' + encodeURIComponent(retryTurn)
        if (retry) setSuggestion({ sessionId, status: 'pending' })
        try {
          const body = await requestJson(ROUTE + '/suggestion?session=' + encodeURIComponent(sessionId) + retry, { method: 'POST' })
          if (!body?.status) throw new Error('Missing suggestion status')
          if (live && requestVersion.current === version) {
            const dismissed = dismissedRef.current
            const hidden = dismissed?.sessionId === sessionId && dismissed.turn === body.turn
            setSuggestion(hidden ? { status: 'idle' } : { ...body, sessionId })
          }
        } catch {
          if (live && requestVersion.current === version) setSuggestion({ sessionId, status: 'error', code: 'CONNECTION' })
        } finally {
          if (inFlight === version) inFlight = 0
        }
      }
      const poll = () => { void load() }
      refreshRef.current = load
      poll()
      const timer = setInterval(poll, POLL_MS)
      document.addEventListener?.('visibilitychange', poll)
      return () => {
        live = false
        refreshRef.current = null
        requestVersion.current++
        clearInterval(timer)
        document.removeEventListener?.('visibilitychange', poll)
      }
    }, [sessionId, canPoll])

    useLayoutEffect(() => {
      const card = buttonRef.current?.closest('[data-composer-card]')
      if (!card || !placeholder) {
        setAttached(false)
        return
      }
      let owned
      function release() {
        if (!owned) return
        const { editor, node, original, aria } = owned
        if (node.data === placeholder) node.data = editor.getAttribute('data-placeholder') ?? original
        if (editor.getAttribute('aria-placeholder') === placeholder) {
          if (aria === null) editor.removeAttribute('aria-placeholder')
          else editor.setAttribute('aria-placeholder', aria)
        }
        editorRef.current = null
        owned = undefined
      }
      function sync() {
        const editor = card.querySelector('[data-composer-input][contenteditable="true"]')
        const hint = editor?.nextElementSibling
        const node = hint?.hasAttribute('data-composer-placeholder') ? placeholderTextNode(hint) : null
        const original = editor?.getAttribute('data-placeholder')
        const eligible = node?.nodeType === 3 && original === getDefaultPlaceholder()
          && !editor.hasAttribute('data-composer-composing') && editor.getAttribute('aria-disabled') !== 'true'
        if (!eligible || owned?.node !== node || owned?.editor !== editor) release()
        if (eligible && (owned || node.data === original)) {
          owned ??= { editor, node, original, aria: editor.getAttribute('aria-placeholder') }
          // DSH owns the node and its layout, including the IME and empty-draft rules.
          if (node.data !== placeholder) node.data = placeholder
          if (editor.getAttribute('aria-placeholder') !== placeholder) editor.setAttribute('aria-placeholder', placeholder)
          editorRef.current = editor
        }
        setAttached(Boolean(owned))
      }
      sync()
      const observer = new MutationObserver(sync)
      observer.observe(card, {
        subtree: true, childList: true, characterData: true, attributes: true,
        attributeFilter: ['data-placeholder', 'data-composer-composing', 'contenteditable', 'aria-disabled'],
      })
      return () => {
        observer.disconnect()
        release()
      }
    }, [placeholder, sessionId, getDefaultPlaceholder])

    const dismiss = useCallback(() => {
      const turn = suggestionRef.current.turn
      if (turn !== undefined) dismissedRef.current = { sessionId, turn }
      requestVersion.current++
      suggestionRef.current = { status: 'idle' }
      setSuggestion({ status: 'idle' })
      if (typeof sessionId !== 'string' || sessionId === '') return
      const query = turn === undefined ? '' : '&turn=' + encodeURIComponent(turn)
      requestJson(ROUTE + '/dismiss?session=' + encodeURIComponent(sessionId) + query, { method: 'POST' }).catch(() => {})
    }, [sessionId])

    const accept = useCallback(() => {
      const current = suggestionRef.current
      const editor = editorRef.current
      if (!editor || editor.textContent !== '' || editor.hasAttribute('data-composer-composing')) return
      if (current?.status !== 'ready' || !current.text || !setDraft) return
      editor.focus({ preventScroll: true })
      setDraft(current.text)
    }, [setDraft])

    useLayoutEffect(() => {
      const card = buttonRef.current?.closest('[data-composer-card]')
      if (!card) return undefined
      const onKeyDown = (event) => {
        const current = suggestionRef.current
        if (current.status !== 'ready' || current.sessionId !== sessionId) return
        const editor = editorRef.current
        if (!editor?.contains(event.target) || editor.textContent !== '' || editor.hasAttribute('data-composer-composing')) return
        if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return
        if (event.key === 'Tab' && setDraft) {
          event.preventDefault()
          event.stopPropagation()
          accept()
          return
        }
        if (event.key === 'Escape') {
          dismiss()
        }
      }
      card.addEventListener('keydown', onKeyDown, true)
      return () => card.removeEventListener('keydown', onKeyDown, true)
    }, [accept, dismiss, sessionId, setDraft])

    return h('button', {
      ref: buttonRef,
      type: 'button',
      hidden: !attached || !(showable || failed || empty),
      style: S.tabBadge,
      title: tr(failed ? 'errorSettingsHint' : showable ? 'acceptHint' : 'retry'),
      'aria-label': tr(showable ? 'acceptHint' : 'retry'),
      'aria-description': showable ? suggestion.text : undefined,
      onMouseDown: (event) => event.preventDefault(),
      onClick: showable ? accept : () => { void refreshRef.current?.(suggestion.turn ?? 'lookup') },
    }, showable ? 'Tab' : tr('retry'))
  }

  /* ── settings card ──────────────────────────────────────────────────────── */

  /** The Plugins-page card: a summary line and the editable model settings. */
  function SettingsCard(props) {
    const { view, t } = props
    const [settings, setSettings] = useState(null)
    const [file, setFile] = useState('')
    const [busy, setBusy] = useState(false)
    const [testing, setTesting] = useState(false)
    const [status, setStatus] = useState(null)

    useEffect(() => {
      requestJson(ROUTE + '/settings')
        .then((body) => {
          if (body?.ok) {
            setSettings(body.settings)
            setFile(body.file ?? '')
          } else {
            setStatus({ kind: 'error', text: t('loadFailed') })
          }
        })
        .catch(() => setStatus({ kind: 'error', text: t('loadFailed') }))
    }, [t])

    const edit = (patch) => setSettings((current) => ({ ...(current ?? {}), ...patch }))

    const save = () => {
      if (settings === null || busy) return
      setBusy(true)
      setStatus(null)
      requestJson(ROUTE + '/settings', { method: 'POST', body: JSON.stringify(settings) })
        .then((body) => {
          if (body?.ok) {
            setSettings(body.settings)
            setFile(body.file ?? file)
            setStatus({ kind: 'ok', text: t('saved') })
          } else {
            setStatus({ kind: 'error', text: format(t, 'saveFailed', { reason: body?.message ?? body?.error ?? '' }) })
          }
        })
        .catch((error) => setStatus({ kind: 'error', text: format(t, 'saveFailed', { reason: error.message }) }))
        .finally(() => setBusy(false))
    }

    const probe = () => {
      if (testing) return
      setTesting(true)
      setStatus(null)
      requestJson(ROUTE + '/probe', { method: 'POST', body: '{}' })
        .then((body) => {
          if (body?.ok) {
            setStatus({
              kind: 'ok',
              text: body.text ? format(t, 'probeOk', { text: body.text }) : t('probeEmpty'),
            })
          } else {
            setStatus({
              kind: 'error',
              text: format(t, 'probeFailed', { code: body?.code ?? '', message: body?.message ?? '' }),
            })
          }
        })
        .catch((error) => setStatus({ kind: 'error', text: format(t, 'probeFailed', { code: 'HTTP', message: error.message }) }))
        .finally(() => setTesting(false))
    }

    if (view === 'summary') {
      if (settings === null) return h('span', { style: S.summary }, t('settingsSummary'))
      return h(
        'span',
        { style: S.summary },
        settings.enabled ? format(t, 'summaryModel', { model: settings.model || t('placeholderModel') }) : t('settingsSummary'),
      )
    }

    if (settings === null) {
      return h('div', { style: S.card }, h('span', { style: S.hint }, status?.text ?? t('loadFailed')))
    }

    const statusStyle = status?.kind === 'ok' ? S.statusOk : S.statusError

    return h(
      'div',
      { style: S.card },
      h('style', null, CSS),
      h('p', { style: { ...S.hint, margin: 0 } }, t('description')),
      h(
        'label',
        { style: S.checkRow },
        h('input', {
          type: 'checkbox',
          style: S.checkbox,
          checked: settings.enabled !== false,
          onChange: (event) => edit({ enabled: event.target.checked }),
        }),
        h('span', { style: S.label }, t('enabled')),
      ),
      h('span', { style: S.hint }, t('enabledHint')),
      h(
        'div',
        { style: S.row },
        h('span', { style: S.label }, t('model')),
        h('input', {
          className: 'dds-input',
          style: S.input,
          value: settings.model ?? '',
          placeholder: t('placeholderModel'),
          spellCheck: false,
          onChange: (event) => edit({ model: event.target.value }),
        }),
        h('span', { style: S.hint }, t('modelHint')),
      ),
      h(
        'div',
        { style: S.row },
        h('span', { style: S.label }, t('provider')),
        h('input', {
          className: 'dds-input',
          style: S.input,
          value: settings.provider ?? '',
          placeholder: t('placeholderProvider'),
          spellCheck: false,
          onChange: (event) => edit({ provider: event.target.value }),
        }),
        h('span', { style: S.hint }, t('providerHint')),
      ),
      h(
        'div',
        { style: S.actions },
        h('button', {
          type: 'button',
          className: 'dds-btn',
          style: { ...S.btn, ...S.btnPrimary, ...(busy ? S.btnDisabled : null) },
          disabled: busy,
          onClick: save,
        }, busy ? t('saving') : t('save')),
        h('button', {
          type: 'button',
          className: 'dds-btn',
          style: { ...S.btn, ...(testing ? S.btnDisabled : null) },
          disabled: testing,
          onClick: probe,
        }, testing ? t('probing') : t('probe')),
      ),
      status === null ? null : h('span', { style: statusStyle }, status.text),
      file === '' ? null : h('span', { style: { ...S.hint, opacity: 0.8 } }, format(t, 'fileHint', { file })),
    )
  }

  /* ── plugin ─────────────────────────────────────────────────────────────── */

  return {
    inject: ['slots', 'locale'],
    apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'draft-suggest: copy')
      const t = ctx.locale.bind(NS)
      const composerT = ctx.locale.bind('conversation')
      const getDefaultPlaceholder = () => composerT('placeholder.default')

      ctx.slots.inject('conversation.input.right', () =>
        ctx.slots.register(
          { name: 'conversation.input.right', id: 'draft-suggest', order: 4, locale: NS },
          props => h(SuggestionControl, { ...props, getDefaultPlaceholder }),
        ),
      )

      ctx.slots.inject('plugins.item', () =>
        ctx.slots.register(
          {
            name: 'plugins.item',
            id: 'draft-suggest',
            order: 80,
            label: () => t('settingsTitle'),
            locale: NS,
          },
          SettingsCard,
        ),
      )
    },
  }
}
