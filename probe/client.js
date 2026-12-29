// DSH serves this as one classic script, not an ES module.
;(() => {
  const id = '@local/teaching-probe', kind = 'teaching-probe'

  function open(sidebar, sessionId, guide) {
    if (!sessionId || sidebar.mounted.getSnapshot() !== sessionId || guide?.signal.aborted) return
    // Native openTab deduplicates only within the target pane.
    const existing = sidebar.tabsIn(sessionId).find(tab => tab.kind === kind)
    if (existing) {
      if (!sidebar.isExpanded()) sidebar.toggleExpanded()
      sidebar.focus(existing.id)
      guide?.actions.close()
    } else if (guide) guide.actions.openTab(kind, { replaceTab: true })
    else sidebar.openTab(kind)
  }

  function pause(signal) {
    return new Promise(resolve => {
      const timer = setTimeout(finish, 120)
      function finish() {
        clearTimeout(timer)
        signal.removeEventListener('abort', finish)
        resolve()
      }
      signal.addEventListener('abort', finish, { once: true })
    })
  }

  function eligible(owner, connection, sidebar, hidden) {
    return !!owner.sessionId && owner.visible && !owner.signal.aborted && !hidden && connection.isLoopback &&
      owner.online && connection.generation.getSnapshot() === owner.online &&
      sidebar.mounted.getSnapshot() === owner.sessionId && sidebar.isExpanded()
  }

  async function send(connection, method, payload, signal) {
    const timeout = AbortSignal.timeout(3800)
    const response = await connection.rpc.call('/teaching-probe', method, payload,
      signal ? AbortSignal.any([signal, timeout]) : timeout)
    if (!response.ok) throw Error(response.error?.code === 'teaching/busy' ? 'busy' : 'closed')
    return response.value
  }

  // The browser loads a standalone classic script. Reject incompatible projections
  // before any field reaches the board, including accessible labels.
  const index = n => Number.isSafeInteger(n) && n >= 0
  const kinds = new Set(['prompt_received', 'turn_started', 'step_started', 'next_step', 'step_ended',
    'model_reply', 'tool_request', 'tool_result_success', 'tool_result_failure', 'turn_ended',
    'turn_canceled', 'turn_stopped', 'unknown', 'unattributed'])
  const fields = new Set(['kind', 'seq', 'ms', 'turn', 'step', 'call', 'requestSeq', 'visibility',
    'interrupted', 'missingPendingResult', 'schedule', 'error', 'text', 'added'])
  const only = (value, ...keys) => !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(k => keys.includes(k))
  const aliasPattern = /^[\u4e00-\u9fff]{1,16}[0-9]{0,2}$/u
  function choices(text) {
    if (!text.trim()) return []
    const rows = text.trim().split(/\n/)
    if (rows.length > 8) return null
    const allow = new Map()
    for (const row of rows) {
      const match = /^([^:：]+)[:：]([1-9]\d{0,5}(?:[,，][1-9]\d{0,5}){0,31})$/.exec(row.trim())
      if (!match || !aliasPattern.test(match[1]) || allow.has(match[1])) return null
      const lines = match[2].split(/[,，]/).map(Number)
      if (new Set(lines).size !== lines.length) return null
      allow.set(match[1], { alias: match[1], lines })
    }
    return [...allow.values()]
  }
  function validateContent(view, content) {
    if (view.version !== 1 || content.version !== 1 || !Array.isArray(view.fragments) || view.fragments.length > 128 ||
        !Array.isArray(view.requests) || view.requests.length > (content.context ? 32 : 0) ||
        (view.stopped || view.gaps.length) && (view.fragments.length || view.requests.length)) throw Error()
    const records = new Map(view.records.map(r => [r.seq, r]))
    const fragments = new Map(), allowed = new Map(content.materials.map(m => [m.alias, m.lines]))
    for (const f of view.fragments) {
      if (!only(f, 'id', 'source', 'text', 'partial') || !index(f.id) || fragments.has(f.id) ||
          typeof f.partial !== 'boolean' || typeof f.text !== 'string' || !f.text.trim() || Array.from(f.text).length > 512) throw Error()
      const row = records.get(f.id)
      if (row?.fragmentId !== f.id || row.interrupted) throw Error()
      if (f.source === '材料') {
        const lines = allowed.get(records.get(row.requestSeq)?.read?.alias)
        if (!lines || !row.added || row.kind !== 'tool_result_success' || !f.partial ||
            f.text.split('\n').some(line => !lines.includes(Number(/^([1-9]\d{0,5}): .+$/u.exec(line)?.[1])))) throw Error()
      } else if (!content.dialogue || !(f.source === '提问' && row.kind === 'prompt_received' ||
          f.source === '回答' && row.kind === 'model_reply')) throw Error()
      fragments.set(f.id, f)
    }
    for (const r of view.records) {
      if (r.read !== undefined && (view.gaps.length || view.stopped || r.kind !== 'tool_request' || !only(r.read, 'alias', 'offset', 'limit') ||
          !allowed.has(r.read.alias) || !aliasPattern.test(r.read.alias) || [r.read.offset, r.read.limit].some(n =>
            n !== undefined && (!index(n) || !n || n > 999999)))) throw Error()
      if (r.fragmentId !== undefined && (r.fragmentId !== r.seq || !fragments.has(r.seq))) throw Error()
      if (r.added && fragments.get(r.seq)?.source !== '材料') throw Error()
      if (r.error && !records.get(r.requestSeq)?.read) throw Error()
    }
    let previous, ids = new Set()
    for (const [i, request] of view.requests.entries()) {
      const { id, turn, step, after, coverage, parts, delta, verified } = request
      if (!only(request, 'id', 'turn', 'step', 'after', 'coverage', 'parts', 'delta', 'verified') || id !== i + 1 ||
          !index(turn) || !index(step) || !records.has(after) || after < previous?.after || !['完整', '局部'].includes(coverage) ||
          !Array.isArray(parts) || parts.length > 128) throw Error()
      const prior = ids
      ids = new Set()
      for (const p of parts) {
        if (!only(p, 'role', 'source', 'seq', 'fragmentId', 'id', 'name', 'fields') ||
            !['user', 'assistant', 'tool', 'system', 'developer', 'definition', 'unknown'].includes(p.role) ||
            !['当前提问', '历史消息', '工具返回', '工具定义', '系统指令', '开发指令', '运行上下文', '未关联'].includes(p.source)) throw Error()
        if (p.source === '未关联') {
          if (coverage !== '局部' || !only(p, 'role', 'source')) throw Error()
          continue
        }
        if (!index(p.id) || !p.id || ids.has(p.id)) throw Error()
        const permitted = { user: ['当前提问', '历史消息', '运行上下文'], assistant: ['历史消息'], tool: ['工具返回'],
          system: ['系统指令'], developer: ['开发指令'], definition: ['工具定义'] }
        if (!permitted[p.role]?.includes(p.source) || (['历史消息', '当前提问', '工具返回'].includes(p.source) !== index(p.seq))) throw Error()
        ids.add(p.id)
        if (p.seq !== undefined) {
          const r = records.get(p.seq)
          if (!r || p.seq > after || r.fragmentId !== p.fragmentId || !(p.role === 'user' && r.kind === 'prompt_received' ||
              p.role === 'assistant' && r.kind === 'model_reply' || p.role === 'tool' && r.kind.startsWith('tool_result_'))) throw Error()
        } else if (p.fragmentId !== undefined) throw Error()
        if ((p.name !== undefined || p.fields !== undefined) && (p.role !== 'definition' || p.name !== 'read' ||
            !Array.isArray(p.fields) || p.fields.length > 3 || p.fields.some(k => !['file_path', 'offset', 'limit'].includes(k)))) throw Error()
      }
      if (verified !== undefined) {
        if (content.verifiedAdditions !== true || delta !== undefined || !previous || !only(verified, 'from', 'added') ||
            verified.from !== previous.id || coverage === '完整' && previous.coverage === '完整' ||
            !Array.isArray(verified.added) || !verified.added.length || verified.added.length > parts.length ||
            [previous, request].some(r => r.coverage === '局部' && !r.parts.some(p => p.source === '未关联'))) throw Error()
        // Only the host can rule out late association of a previously anonymous object.
        const seqs = new Set()
        let matched = 0
        for (const p of parts) {
          if (p.seq === undefined) continue
          if (seqs.has(p.seq)) throw Error()
          seqs.add(p.seq)
          if (p.id !== verified.added[matched]) continue
          if (prior.has(p.id) || p.seq <= previous.after || records.get(p.seq).interrupted) throw Error()
          matched++
        }
        if (matched !== verified.added.length) throw Error()
      }
      if (delta !== undefined) {
        if (!only(delta, 'from', 'kept', 'added', 'removed', 'changed', 'omitted') || previous?.coverage !== '完整' ||
            coverage !== '完整' || delta.from !== previous.id) throw Error()
        const used = new Set()
        for (const key of ['kept', 'added', 'removed', 'changed', 'omitted']) {
          if (!Array.isArray(delta[key]) || delta[key].length > 128) throw Error()
          for (const ref of delta[key]) {
            if (key === 'omitted') {
              if (ref <= previous.after || ref > after || !records.get(ref)?.kind.startsWith('tool_result_') || parts.some(p => p.seq === ref)) throw Error()
            } else {
              if (used.has(ref) || prior.has(ref) !== (key !== 'added') || ids.has(ref) !== (key !== 'removed')) throw Error()
              used.add(ref)
            }
          }
        }
        if (used.size !== new Set([...prior, ...ids]).size) throw Error()
      }
      previous = request
    }
  }
  async function validate(view, permission) {
    const content = permission && typeof permission === 'object' ? permission : null
    const allowApprovedLine = permission === true
    if (!only(view, 'source', 'records', 'gaps', 'stopped', 'latestSeq', 'coverage', 'requestInclusion',
        ...content ? ['version', 'fragments', 'requests'] : []) || new TextEncoder().encode(JSON.stringify(view)).length > 131072) throw Error()
    if (view?.source !== '实测' || typeof view.stopped !== 'boolean' || view.requestInclusion !== '未知' ||
        !Array.isArray(view.records) || view.records.length > 128 || !Array.isArray(view.gaps) || view.gaps.length > 4 ||
        view.gaps.some(g => !['容量已满', '观测中断', '调用冲突', '记录不完整'].includes(g)) ||
        view.coverage !== (view.gaps.length ? '有缺口' : '局部')) throw Error()
    let previous = -1, line
    const requests = new Map()
    for (const row of view.records) {
      const { seq, kind, turn, step, call, requestSeq, schedule, visibility, text } = row
      const success = kind === 'tool_result_success', failure = kind === 'tool_result_failure'
      const excerpt = content && index(row.fragmentId)
      if (!kinds.has(kind) || Object.keys(row).some(key => !fields.has(key) && !(content && ['fragmentId', 'read'].includes(key))) || !index(seq) || seq <= previous ||
          !index(row.ms) || (kind !== 'prompt_received' || turn !== undefined) && !index(turn) ||
          (step !== undefined || ['step_started', 'next_step', 'step_ended', 'model_reply'].includes(kind)) && !index(step) ||
          [schedule, row.added, row.interrupted, row.missingPendingResult].some(v => v !== undefined && v !== true) ||
          (row.error !== undefined && (!failure || !schedule && !content || row.error !== '文件未找到')) ||
          (content && (schedule || text !== undefined || visibility !== (excerpt ? '局部' : '隐藏'))) ||
          (!content && visibility !== '隐藏' && !(success && schedule && ['截断', '局部'].includes(visibility)))) throw Error()
      previous = seq
      if (kind === 'tool_request' || success || failure) {
        if (!index(step) || !index(call) || !call || call > 32) throw Error()
        if (kind === 'tool_request') {
          if (requests.has(call) || requestSeq !== undefined) throw Error()
          requests.set(call, row)
        } else {
          const request = requests.get(call)
          if (!request || request.seq !== requestSeq || request.turn !== turn || request.step !== step ||
              request.schedule !== schedule || request.matched) throw Error()
          requests.set(call, { matched: true })
        }
      } else if (call !== undefined || requestSeq !== undefined || schedule) throw Error()
      if (!content && (text !== undefined || row.added || visibility === '局部')) {
        if (!allowApprovedLine || view.stopped || view.gaps.length || visibility !== '局部' || !row.added ||
            typeof text !== 'string' || text.length > 96 || (line !== undefined && line !== text)) throw Error()
        line = text
      }
    }
    if (content) validateContent(view, content)
    if (line !== undefined) {
      // Independently pin the reviewed line, never its plaintext, even for a stale Host.
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(line))
      const hash = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
      if (hash !== '370b6ef254cfae66f878e673e1e7720ffe52ea72c26e70d8a142e9dbff8350bf') throw Error()
    }
  }

  // One ticket across all retained tabs. Only the current occurrence can stop it.
  function presentation(send, eligible) {
    let run, state = {}
    const listeners = new Set()
    function publish(next) { state = next; for (const fn of listeners) fn() }
    function release(key) { if (key) send('stop', { key }).catch(() => {}) }
    function stop(owner, reason = 'stopped') {
      if (!run || run.owner !== owner) return
      const old = run
      run = undefined
      publish({ owner, reason })
      old.abort.abort()
      release(old.key)
    }
    function show(owner) {
      owner.visible = true
      function leave() {
        owner.visible = false
        owner.signal.removeEventListener('abort', leave)
        stop(owner, 'lost')
      }
      owner.signal.addEventListener('abort', leave, { once: true })
      return leave
    }
    function check() {
      if (run && !eligible(run.owner)) stop(run.owner, 'lost')
    }
    async function start(owner, permission = false) {
      if (run) return
      if (!eligible(owner)) return publish({ owner, reason: 'unavailable' })
      const ticket = run = { owner, abort: new AbortController() }
      const { signal } = ticket.abort
      const current = () => { check(); return run === ticket }
      publish({ owner, phase: 'authorizing' })
      try {
        const input = { sessionId: owner.sessionId }
        if (permission === true) input.allowApprovedLine = true
        else if (permission) input.content = permission
        const { key } = await send('prepare', input, signal)
        if (typeof key !== 'string' || !key) throw Error()
        if (!current()) return release(key)
        ticket.key = key
        let next = await send('start', { key }, signal)
        let last = -1
        while (current()) {
          const { phase, revision, view } = next
          if (!Number.isSafeInteger(revision) || revision < 0 || revision < last) throw Error()
          if (revision === last) {
            // A heartbeat carries no evidence; keep the latest complete projection.
            if (phase !== state.phase || view !== undefined) throw Error()
          } else if (phase === 'waiting' && !state.view && view === undefined) {
            publish({ owner, phase })
          } else {
            if (phase !== 'connected') throw Error()
            await validate(view, permission)
            if (!current()) return
            publish({ owner, phase, view })
          }
          last = revision
          if (!current()) return
          await pause(signal)
          if (!current()) return
          next = await send('watch', { key, revision }, signal)
        }
      } catch (error) {
        if (run === ticket) stop(owner, state.phase !== 'authorizing' ? 'disconnected' :
          error?.message === 'busy' ? 'busy' : 'unavailable')
      }
    }
    return { show, start, stop, check, clear: () => stop(run?.owner, 'lost'),
      getSnapshot: () => state, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) } }
  }

  // A pin holds identity and a count baseline, never a copy of the old evidence.
  function pin(records, seq, fixed) {
    const after = records.find(item => item.seq === seq)?.request?.after
    return { seq, after, seen: fixed?.seen ?? new Set(records.map(item => item.seq)) }
  }
  function position({ records }, fixed) {
    // An unknown observation must not leave the previous result on screen as current.
    let index = fixed ? records.findIndex(item => item.seq === fixed.seq) : records.length - 1
    const row = records[index]
    if (!row && fixed?.after !== undefined) index = records.findLastIndex(r => typeof r.seq === 'number' && r.seq <= fixed.after)
    const added = fixed ? new Set(records.filter(item => !fixed.seen.has(item.seq)).map(item => item.seq)).size : 0
    return { index, row, added }
  }
  // Request positions are local strings, never counterfeit Session sequence numbers.
  function timeline(view) {
    if (!view.version) return view.records
    const fragments = new Map(view.fragments.map(f => [f.id, f]))
    const records = [], bySeq = new Map()
    let i = 0
    for (const row of view.records) {
      const f = fragments.get(row.fragmentId)
      const item = { ...row, text: f?.text, partial: f?.partial, read: row.read ?? bySeq.get(row.requestSeq)?.read }
      records.push(item)
      bySeq.set(row.seq, item)
      while (view.requests[i]?.after === row.seq) {
        const request = view.requests[i++]
        records.push({ kind: 'assembled', seq: `R${request.id}`, turn: request.turn, step: request.step, request })
      }
    }
    return records
  }
  function focus(past) {
    const start = past.findLastIndex(r => r.kind === 'turn_started')
    const turn = past.slice(Math.max(0, start))
    const prompt = turn.findLast(r => r.kind === 'prompt_received')
    const latest = turn.slice(Math.max(0, turn.lastIndexOf(prompt)))
    const tool = latest.findLast(r => r.kind.startsWith('tool_'))
    const answer = latest.findLast(r => r.kind === 'model_reply' || r.kind === 'tool_request')
    const assembled = latest.findLast(r => r.request)
    return { prompt, answer, tool, assembled, turn: past.at(-1)?.turn ?? past[start]?.turn, latest }
  }
  function partChanges({ delta, verified }) {
    const changes = new Map()
    for (const id of (delta ?? verified)?.added ?? []) changes.set(id, '新增')
    if (delta) {
      for (const id of delta.kept) changes.set(id, '沿用')
      for (const id of delta.changed) changes.set(id, '变化')
      for (const id of delta.removed) changes.set(id, '移除')
    }
    return changes
  }
  if (typeof window === 'undefined') return { open, eligible, send, presentation, pin, position, choices, validate, timeline, focus, partChanges }

  window.__ModuleLoader__.load({ id, factory(require) {
    const { createElement: h, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } = require('react')
    const button = (label, onClick, props) => h('button', { type: 'button', onClick, ...props }, label)
    const box = (className, ...children) => h('div', { className }, ...children)
    const bold = text => h('strong', null, text)
    const marks = {
      user: 'M4 21a8 7 0 0 1 16 0M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
      app: 'M3 3h18v18H3zM3 9h18M10 9v12', model: 'M12 2v4m0 12v4M2 12h4m12 0h4M5 5l3 3m8 8 3 3M5 19l3-3m8-8 3-3M18 12a6 6 0 1 1-12 0 6 6 0 1 1 12 0',
      tool: 'M21 5a7 7 0 0 1-8 9L6 21a2 2 0 0 1-3-3l7-7a7 7 0 0 1 9-9l-5 5 3 3z',
      space: 'M2 5h8l2 3h10v12H2z', file: 'M5 2h10l4 4v16H5zM14 2v5h5M9 12h6m-6 4h4',
      hide: 'M4 21 20 3M8 6q-4 1-6 6l3 4m5 2q8 1 12-6l-3-4M9 12a3 3 0 0 1 3-3m3 3a3 3 0 0 1-3 3',
      view: 'M2 12q10-15 20 0-10 15-20 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
      stop: 'M5 5h14v14H5z', pin: 'M6 3h12v18l-6-4-6 4z', replay: 'M4 10a8 8 0 1 1 1 7M4 4v6h6',
      latest: 'M3 12h13m-6-6 6 6-6 6M21 4v16', back: 'm15 6-6 6 6 6', next: 'm9 6 6 6-6 6',
      ok: 'm4 12 5 5L20 6', fail: 'm7 7 10 10M17 7 7 17', gap: 'M2 12h4m12 0h4M12 4 7 20M17 4l-5 16',
      request: 'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0', wait: 'M5 3h14M5 21h14M7 3v4l10 10v4M17 3v4L7 17v4',
      start: 'M6 4v16l13-8z', end: 'M6 21V3l12 4-12 5', cancel: 'M4 4h16v16H4zM4 20 20 4',
      lock: 'M5 11h14v10H5zM8 11V7a4 4 0 1 1 8 0v4M12 15v2',
      unknown: 'M8 8a4 4 0 1 1 6 3q-2 1-2 4m0 4v.5', stack: 'M3 6h18M3 12h15M3 18h10',
      link: 'M3 12h18m-6-6 6 6-6 6', add: 'M4 12h16M12 4v16',
    }
    function icon(name, label) {
      return h('svg', { width: '1.25em', height: '1.25em', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', role: label ? 'img' : undefined,
        'aria-label': label, 'aria-hidden': !label }, h('path', { d: marks[name] }))
    }
    function Icon({ size = 22 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('rect', { x: 2, y: 3, width: 20, height: 14, rx: 2 }),
        h('path', { d: 'M12 17v4M8 21h8M7 10h10m-3-3 3 3-3 3' }))
    }

    function apply(ctx) {
      const { connection, sidebarRight: sidebar, locale } = ctx
      const { generation } = connection
      const onMount = fn => sidebar.mounted.subscribe(fn)
      const mountedSession = () => sidebar.mounted.getSnapshot()
      const useMounted = () => useSyncExternalStore(onMount, mountedSession)
      const language = () => locale.getSnapshot().active
      const subscribeLanguage = fn => locale.subscribe(fn)
      const useEnglish = () => useSyncExternalStore(subscribeLanguage, language)?.startsWith('en')
      const label = () => language()?.startsWith('en') ? 'Classroom' : '课堂示教'
      const available = owner => eligible(owner, connection, sidebar, document.hidden)
      const stream = presentation(send.bind(null, connection), available)
      const hidden = () => document.hidden
      function observePage(fn) {
        document.addEventListener('visibilitychange', fn)
        return () => document.removeEventListener('visibilitychange', fn)
      }
      ctx.effect(() => {
        const off = generation.subscribe(stream.check), unmount = sidebar.mounted.subscribe(stream.check)
        const unlisten = observePage(stream.check)
        window.addEventListener('pagehide', stream.clear)
        return () => {
          off(); unmount(); stream.clear()
          unlisten()
          window.removeEventListener('pagehide', stream.clear)
        }
      })

      function Entry({ sessionId }) {
        const mounted = useMounted()
        const en = useEnglish()
        if (!sessionId || sessionId !== mounted || !connection.isLoopback) return null
        return box('tp-entry', h('style', null, entryStyle), button(en ? 'Classroom' : '课堂示教', () => open(sidebar, sessionId)))
      }
      function Guide({ sessionId, useTabInfo, title }) {
        const { tab } = useTabInfo()
        return box('tp-entry', h('style', null, entryStyle), button(
          h('span', { className: 'tp-card' }, h(Icon), bold(title)),
          () => open(sidebar, sessionId, tab), { className: 'tp-guide', 'data-sidebar-right-guide-entry': kind }))
      }
      function Setup({ owner, reason }) {
        const en = useEnglish()
        const [dialogue, setDialogue] = useState(false), [context, setContext] = useState(false)
        const [selection, setSelection] = useState(''), [confirmed, confirm] = useState(false)
        const materials = choices(selection)
        const requested = dialogue || context || !!selection.trim()
        const check = (value, update, label) => h('label', { className: 'tp-row' }, h('input', {
          type: 'checkbox', checked: value, onChange: e => { confirm(false); update(e.target.checked) } }), label)
        const status = {
          busy: en ? 'In use' : '已占用', unavailable: en ? 'Unavailable' : '不可用',
          disconnected: en ? 'Disconnected' : '已断开',
          restored: en ? 'Reconnected · authorize again' : '已重连，请重新授权',
        }[reason]
        const boundary = en ? 'Only the sidebar is filtered. Check the entire window before sharing.' : '仅右栏筛选，投屏前检查整窗'
        return box('tp-setup', box('tp-row', h('h2', null, en ? 'Classroom' : '课堂示教'),
          status ? box('tp-row', icon(reason === 'busy' ? 'lock' : 'gap'), bold(status)) : reason && icon('ok', en ? 'Cleared' : '已清空')),
          h('div', { className: 'tp-boundary', role: 'img', 'aria-label': boundary },
            box('tp-unfiltered', icon('user'), icon('gap')), box('tp-filtered', icon('lock'))),
          h('section', { className: 'tp-choice' }, h('h3', null, en ? 'Current conversation' : '当前会话'),
            check(dialogue, setDialogue, en ? 'Questions and public replies' : '提问与公开回答'),
            check(context, setContext, en ? 'Request composition and changes' : '请求组成与变化'),
            h('label', null, en ? 'Before sharing · reviewed alias:lines' : '投屏前填写 · 已审别名：行号',
              h('textarea', { rows: 2, value: selection, maxLength: 2048, autoComplete: 'off', spellCheck: false,
                placeholder: '实验记录：2,3', 'aria-invalid': !materials,
                onChange: e => { confirm(false); const value = e.target.value; setSelection(/[^\u4e00-\u9fff0-9:：,，\n]/u.test(value) ? '' : value) } })),
            requested && check(confirmed, confirm, en ? 'Confirm dedicated classroom session and scope' : '确认这是专用教学会话，允许展示以上内容'),
            button(requested ? (en ? 'Authorize selected content' : '授权本次示教内容') : (en ? 'Observe status only' : '仅观察状态'),
              () => stream.start(owner, requested ? { version: 1, dialogue, context, materials,
                ...context ? { verifiedAdditions: true } : {} } : false),
              { disabled: !!requested && (!confirmed || !materials), className: 'tp-primary' })))
      }
      function Panel({ sessionId, useTabInfo }) {
        const { tab, sidebar: layout, panel } = useTabInfo()
        const online = useSyncExternalStore(generation.subscribe, generation.getSnapshot)
        const mounted = useMounted()
        const state = useSyncExternalStore(stream.subscribe, stream.getSnapshot)
        const owner = useMemo(() => ({ sessionId, signal: tab.signal, online, visible: false }), [sessionId, tab.signal, online])
        const background = useSyncExternalStore(observePage, hidden)
        const visible = tab.visible && layout.expanded && !!sessionId && mounted === sessionId && !panel.isFloating && !background
        useLayoutEffect(() => visible ? stream.show(owner) : undefined, [owner, visible])
        if (!tab.visible || background) return null
        const stop = () => stream.stop(owner)
        let content
        if (!visible || !connection.isLoopback || tab.signal.aborted) content = box('tp-row', icon('lock'), '不可用')
        else if (!online) content = box('tp-row', icon('gap'), '已断开')
        else if (state.phase && state.owner !== owner) content = box('tp-row', icon('lock'), '已占用')
        else if (state.view) content = h(Board, { view: state.view, stop })
        else if (state.phase) content = box('tp-row', icon('wait'), bold(state.phase === 'waiting' ? '等待会话激活' : '授权中'), button('停止并清空', stop))
        else {
          const reconnected = state.owner?.signal === tab.signal && state.owner.online !== online
          content = h(Setup, { key: online.id, owner, reason: reconnected ? 'restored' : state.owner === owner ? state.reason : undefined })
        }
        return h('div', { className: 'tp-class', 'data-large': layout.fullscreen }, h('style', null, style), content)
      }
      ctx.effect(() => ctx.sidebarRightTabs.register({ id, kind, keepMounted: true, title: label,
        guide: [{ id: kind, order: 50, title: label, icon: Icon, description: () => '' }] }))
      function register(name, component, options) {
        ctx.effect(() => ctx.slots.inject(name, () => ctx.slots.register({ name, ...options,
          inject: sessionId => ({ sessionId }) }, component)))
      }
      register('sidebar.right.pane.tab', Panel, { key: id })
      register('sidebar.right.tab.guide.entry', Guide, { key: id })
      register('conversation.input.dock', Entry, { id, order: 5 })
    }

    const roles = { user: '提问者', app: '应用', model: '模型', tool: '工具', space: '工作空间' }
    // Only observed handoffs have a sender. A step boundary is not a model call.
    function action(row) {
      switch (row?.kind) {
        case 'turn_started': return { title: '轮次开始', mark: 'start' }
        case 'prompt_received': return { title: '提问', mark: 'user', from: 'user' }
        case 'assembled': return { title: `组装请求 ${row.request.id}`, mark: 'stack' }
        case 'step_started': case 'next_step': return { title: `步骤 ${row.step}`, mark: 'start' }
        case 'step_ended': return { title: `步骤 ${row.step} 结束`, mark: 'end' }
        case 'tool_request': return { title: row.read || row.schedule ? '请求读取' : '请求工具', mark: 'request', from: 'model' }
        case 'tool_result_success': return { title: row.read || row.schedule ? '读取成功' : '工具成功', mark: 'ok', from: 'tool' }
        case 'tool_result_failure': return { title: row.read || row.schedule ? '读取失败' : '工具失败', mark: 'fail', from: 'tool' }
        case 'model_reply': return { title: row.text ? '公开回答' : '模型消息', mark: row.interrupted ? 'gap' : 'model', from: 'model' }
        case 'turn_ended': return { title: '轮次结束', mark: 'end' }
        case 'turn_canceled': return { title: '取消', mark: 'cancel' }
        case 'turn_stopped': return { title: '轮次中止', mark: 'gap' }
        case 'unattributed': return { mark: 'gap', label: '归属不明' }
        case 'unknown': return { mark: 'unknown', label: '未确认' }
        default: return { mark: 'wait', label: '等待' }
      }
    }

    // Measure both sides: resizing, font changes and scrolling can expose either edge.
    function Fade({ className, children, area, vertical = false }) {
      const local = useRef(null), ref = area || local
      useLayoutEffect(() => {
        const el = ref.current
        function measure() {
          const start = vertical ? el.scrollTop : el.scrollLeft
          const total = vertical ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth
          el.classList.toggle('tp-before', start > 1)
          el.classList.toggle('tp-after', total - start > 1)
        }
        const observer = new ResizeObserver(measure)
        observer.observe(el)
        observer.observe(el.firstElementChild)
        el.addEventListener('scroll', measure, { passive: true })
        measure()
        return () => { observer.disconnect(); el.removeEventListener('scroll', measure) }
      }, [ref, vertical])
      return h('div', { ref, className: `tp-fade ${className}`, 'data-vertical': vertical }, children)
    }
    function payload(row, full = false, vertical = false) {
      if (row.text) return h('div', { className: 'tp-fragment', role: 'group', 'aria-label': '获准摘录' },
        full ? box('tp-quote', row.text, row.partial && h('span', { className: 'tp-cut', role: 'img', 'aria-label': '局部摘录' })) : h(Fade, { className: 'tp-excerpt', vertical }, h('span', null, row.text)))
      if (row.error) return bold(row.error)
      if (row.read && row.kind === 'tool_request') return box('tp-row tp-params', icon('file'), bold(row.read.alias),
        row.read.offset && h('span', null, `起始行 ${row.read.offset}`), row.read.limit && h('span', null, `最多 ${row.read.limit} 行`))
      if (row.visibility === '截断') return h('span', { className: 'tp-cut', role: 'img', 'aria-label': '源端截断' })
      return icon('hide', '正文隐藏')
    }

    // Each route stays attached to the measured chamber edges. Layout never drives
    // playback: the CSS motion path changes in place, keyed only by event/replay.
    function Wires({ from, mark, tick }) {
      const svg = useRef(null)
      const [routes, update] = useState([])
      useLayoutEffect(() => {
        const root = svg.current.parentElement
        const nodes = [...root.querySelectorAll('[data-role]')]
        function measure() {
          const base = svg.current.getBoundingClientRect()
          const rects = Object.fromEntries(nodes.map(el => [el.dataset.role, el.getBoundingClientRect()]))
          const { app, tool } = rects
          const column = rects.model.bottom <= app.top
          function point(rect, x, y) {
            return [rect.left - base.left + x * rect.width, rect.top - base.top + y * rect.height]
          }
          update(['user', 'model', 'tool', 'space'].map(name => {
            const user = name === 'user', lower = name === 'tool', link = name === 'space'
            const vertical = link ? rects.space.top >= tool.bottom : column
            const a = point(rects[name], vertical ? .5 : user ? 1 : 0, vertical ? lower || link ? 0 : 1 : .5)
            const b = link ? point(tool, vertical ? .5 : 1, vertical ? 1 : .5) : column ?
              point(app, name === 'model' ? .74 : .26, lower ? 1 : 0) : point(app, user ? 0 : 1, user ? .5 : lower ? .75 : .25)
            const [x, y] = a, [u, v] = b, mx = (x + u) / 2, my = (y + v) / 2
            const curve = vertical ? `${x} ${my},${u} ${my}` : `${mx} ${y},${mx} ${v}`
            const angle = Math.atan2(vertical ? v - y : 0, vertical ? 0 : u - x) * 180 / Math.PI
            return { name, a, b, d: `M${x} ${y} C${curve},${u} ${v}`, mx, my, angle }
          }))
        }
        const observer = new ResizeObserver(measure)
        for (const el of [root, ...nodes]) observer.observe(el)
        measure()
        return () => observer.disconnect()
      }, [])
      return h('svg', { ref: svg, className: 'tp-wires', 'aria-hidden': true }, routes.map(({ name, d, a, b, mx, my, angle }) => {
        const active = name === from, failed = active && mark === 'fail'
        const track = { offsetPath: `path("${d}")` }
        return h('g', { key: name, className: active ? 'tp-lit' : undefined },
          h('path', { d, className: 'tp-rail', pathLength: 100, strokeDasharray: failed ? '34 32 34' : undefined }),
          h('circle', { cx: a[0], cy: a[1], r: 4.5 }), h('circle', { cx: b[0], cy: b[1], r: 4.5 }),
          active && h('g', { key: tick },
            h('circle', { cx: a[0], cy: a[1], r: 8, className: 'tp-origin' }),
            failed ? h('path', { d: 'M-6 7 -1 -7 M1 7 6 -7', className: 'tp-break', transform: `translate(${mx} ${my})` }) :
              h('path', { d: 'M-6 -5 1 0 -6 5', className: 'tp-tip', transform: `translate(${b}) rotate(${angle}) translate(-8 0)` }),
            !failed && h('circle', { cx: b[0], cy: b[1], r: 10, className: 'tp-arrive' }),
            h('path', { className: 'tp-packet', style: track, d: failed ? 'M-3 -7h6l4 4v6l-4 4h-6l-4-4v-6z' :
              mark === 'ok' ? 'M-7 -5h14V5H-7z' : 'M-6 0a6 6 0 1 0 12 0 6 6 0 1 0-12 0' })))
      }))
    }
    function summary(request) {
      if (!request.parts.length) return request.coverage === '完整' ? '无消息或工具定义' : '组成未确认'
      const counts = new Map()
      for (const { source } of request.parts) counts.set(source, (counts.get(source) ?? 0) + 1)
      return [...counts].map(([source, count]) => source + (count > 1 ? ` ×${count}` : '')).join(' · ')
    }
    function partialComparison(request) {
      if (!request.verified) return request.coverage === '局部' && '局部'
      return box('tp-row tp-counts', h('span', null, '局部对照'),
        h('strong', null, `已确认新增 ${request.verified.added.length} 条`))
    }
    function RequestDetail({ request, past, select }) {
      const { parts, delta } = request
      const changes = partChanges(request)
      const bySeq = new Map(past.map(item => [item.seq, item]))
      const previous = bySeq.get(`R${delta?.from}`)?.request
      const labels = { user: '用户', assistant: '模型', system: '系统', developer: '开发者', tool: '工具', definition: '定义', unknown: '未知' }
      function part(p, i, removed = false) {
        const item = bySeq.get(p.seq)
        const change = changes.get(p.id) ?? ''
        return h('div', { key: `${removed}-${i}`, className: 'tp-part', 'data-change': change },
          box('tp-row', change && bold(change), h('span', null, p.source), p.role !== 'definition' && h('span', null, labels[p.role]),
            item && button(`[${p.seq}]`, () => select(p.seq)), !item?.text && !item?.error && !p.name && icon('hide', '仅组成')),
          p.name && box('tp-row', bold('读取'), p.fields.map(field => ({ file_path: '文件', offset: '起始行', limit: '行数' })[field]).join(' · ')),
          item?.text ? payload(item, true) : item?.error && bold(item.error))
      }
      // Group only adjacent metadata with the same role and baseline. Keep every item in order.
      const groups = []
      for (const [i, p] of parts.entries()) {
        const fold = !p.name && p.seq === undefined && (!delta || changes.get(p.id) === '沿用')
        const last = groups.at(-1)
        if (!fold || !last?.fold || last.source !== p.source || last.role !== p.role)
          groups.push({ fold, role: p.role, source: p.source, key: i, items: [] })
        groups.at(-1).items.push(part(p, i))
      }
      return box('tp-parts', groups.map(({ source, key, items }) => items.length === 1 ? items[0] :
        h('details', { key }, h('summary', null, `${delta ? '沿用 ' : ''}${source} ×${items.length}`), items)),
        previous?.parts.filter(p => changes.get(p.id) === '移除').map((p, i) => part(p, i, true)),
        delta?.omitted.map(seq => button(`未纳入 · 工具返回 [${seq}]`, () => select(seq), { key: seq })))
    }
    function Scene({ row, frame, current, tick, inspect, content }) {
      const { from, mark } = current
      const { prompt, answer, tool, assembled, latest } = frame
      const messages = latest.filter(item => action(item).from)
      const request = assembled?.request
      const inspectItem = item => item && button(payload(item, false, true), () => inspect(item.seq), { className: 'tp-peek' })
      function node(role, body) {
        const lit = role === from || (role === 'app' && current.title)
        return h('div', { className: 'tp-node', 'data-role': role, 'data-lit': !!lit },
          box('tp-cap', icon(role), bold(role === 'tool' && row?.schedule ? '读取工具' : roles[role])), body)
      }
      const slot = box('tp-slot', box('tp-row tp-events', bold(content ? '本轮会话' : '交接记录'),
        messages.length > 4 && h('span', null, `+${messages.length - 4}`),
        messages.slice(-4).map(item => {
          const { title, mark } = action(item)
          return button(box('tp-row', icon(mark), title, item.call && ` #${item.call}`, item.added && icon('add', '会话新增')), () => inspect(item.seq),
            { key: item.seq, className: 'tp-message', 'data-mark': mark, 'aria-current': item === row })
        })),
        content && tool && (tool.text || tool.error) && button(payload(tool, false, true), () => inspect(tool.seq),
          { className: 'tp-result', 'data-mark': action(tool).mark }),
        content ? request && button(box('tp-request-body', box('tp-row', icon('stack'), bold(`请求组成 ${request.id}`),
          icon('next'), partialComparison(request), request.delta &&
          box('tp-row tp-counts', h('span', null, `沿用 ${request.delta.kept.length}`), h('strong', null, `新增 ${request.delta.added.length}`),
            h('span', null, `移除 ${request.delta.removed.length}`), request.delta.changed.length > 0 && h('span', null, `变化 ${request.delta.changed.length}`))),
          h('span', null, summary(request))), () => inspect(assembled.seq),
          { className: 'tp-request-card', 'aria-current': row === assembled }) : h('div', { className: 'tp-context', 'data-added': !!row?.added },
          box('tp-row', icon('stack'), bold('会话记录'), row?.added ?
            box('tp-delta', icon('add', '会话新增'), `#${row.call}`) : icon('unknown', '变化未知')),
          row?.added && payload(row)))
      const target = row?.schedule && box('tp-file', icon('file'), '课程安排表')
      return h('div', { className: 'tp-scene', 'data-active': !!from },
        node('user', content ? inspectItem(prompt) : from === 'user' && payload(row)), node('app', slot),
        node('model', content ? inspectItem(answer) : from === 'model' && (row.kind === 'tool_request' ? box('tp-row', icon('request'), `#${row.call}`, target) : payload(row))),
        box('tp-barrier', icon('lock', '职责隔离')),
        node('tool', content ? tool && button(box('tp-row', icon(action(tool).mark), action(tool).title, `#${tool.call}`), () => inspect(tool.seq)) : from === 'tool' && box('tp-row', icon(mark), `#${row.call}`, !row.added && payload(row))),
        node('space', content && tool?.read ? box('tp-paper', bold(tool.read.alias), tool.kind !== 'tool_request' && inspectItem(tool)) : icon('hide', '内容不可见')),
        h(Wires, { from, mark, tick }))
    }
    function evidence(row, current, select, past) {
      const comparison = row.request?.delta ?? row.request?.verified
      return h(Fade, { className: 'tp-evidence', vertical: true, key: row.seq }, h('aside', { 'aria-label': '当前依据' },
        box('tp-row', bold(row.request ? `请求 ${row.request.id}` : `[${row.seq}]`), row.request && partialComparison(row.request),
          row.step !== undefined && h('span', null, `步骤 ${row.step}`), index(row.ms) && h('span', null, `+${row.ms} ms`),
          comparison && button(`对照请求 ${comparison.from}`, () => select(`R${comparison.from}`)),
          row.requestSeq !== undefined && button(box('tp-row', icon('back'), `请求 [${row.requestSeq}]`), () => select(row.requestSeq)),
          row.added && box('tp-row', icon('link'), icon('add'), '会话新增', !row.read && icon('unknown', '后续请求包含未知'))),
        row.schedule && box('tp-row', icon('file'), '课程安排表', row.text && h('span', null, 'L2')),
        row.request ? h(RequestDetail, { request: row.request, past, select }) : current.from && payload(row, true)))
    }
    function Board({ view, stop }) {
      const [fixed, setFixed] = useState(null), [expanded, expand] = useState(false), [replay, repeat] = useState(0)
      const { gaps, stopped } = view
      const records = useMemo(() => timeline(view), [view])
      const { index, row, added } = position({ records }, fixed)
      useLayoutEffect(() => { if (!row) expand(false) }, [!!row])
      const current = fixed && !row ? { mark: 'gap', title: '依据已撤回' } : action(row), past = records.slice(0, index + 1)
      const frame = focus(past)
      const canPlay = !!current.from && !stopped && !gaps.length
      const tick = `${row?.seq}-${replay}`
      const selected = useRef(null), viewport = useRef(null), locate = useRef(false), moveFocus = useRef(false)
      function select(seq) {
        locate.current = true
        setFixed(pin(records, seq, fixed))
      }
      const step = delta => {
        const next = records[index + (delta < 0 && !row ? 0 : delta)]
        if (next) select(next.seq)
      }
      const toggle = () => { if (row) { select(row.seq); expand(!expanded) } }
      const inspect = seq => { select(seq); expand(true) }
      const follow = () => { if (fixed) { locate.current = true; setFixed(null); expand(false) } }
      const play = () => { if (canPlay) { select(row.seq); repeat(n => n + 1) } }
      // Only a teacher action moves the vertical viewport. Never scroll a host ancestor.
      useLayoutEffect(() => {
        if (!locate.current) return
        locate.current = false
        const area = viewport.current
        const target = current.from && area.querySelector(`[data-role=${current.from}]`)
        area.scrollTop = target ? target.getBoundingClientRect().top - area.getBoundingClientRect().top + area.scrollTop - 12 : 0
        if (moveFocus.current) selected.current?.focus({ preventScroll: true })
        moveFocus.current = false
      }, [fixed, expanded])
      useLayoutEffect(() => {
        const item = selected.current, strip = item?.parentElement.parentElement
        if (!strip) return
        function reveal() {
          const left = item.offsetLeft - 20, right = item.offsetLeft + item.offsetWidth + 20
          if (left < strip.scrollLeft) strip.scrollLeft = left
          else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = right - strip.clientWidth
        }
        reveal()
        const observer = new ResizeObserver(reveal)
        observer.observe(strip); observer.observe(item.parentElement)
        return () => observer.disconnect()
      }, [row?.seq])
      function key(event) {
        if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.isComposing || event.defaultPrevented ||
            event.target.isContentEditable || !event.currentTarget.contains(event.target) || event.target.closest('input,textarea,select')) return
        const action = { arrowleft: () => step(-1), arrowright: () => step(1), e: toggle, l: follow, r: play,
          escape: expanded && row ? toggle : fixed ? follow : undefined }[event.key.toLowerCase()]
        if (!action) return
        if (event.key.startsWith('Arrow') && event.target.closest('.tp-history')) moveFocus.current = true
        event.preventDefault(); event.stopPropagation(); action()
      }
      function control(name, label, fn, disabled, props) {
        return button(icon(name), fn, { 'aria-label': label, title: label, disabled, ...props })
      }
      return h('section', { className: 'tp-board', tabIndex: 0, 'aria-label': '课堂示教', onKeyDown: key,
        'data-fixed': !!fixed, 'data-motion': canPlay, 'data-mark': current.mark },
        box('tp-head', box('tp-source', h(Icon, { size: 17 }), '实测', !records.length && !stopped && !gaps.length && '已连接'),
          fixed && box('tp-row tp-fixed', icon('pin'), '已固定'), stopped && icon('stop', '已停止接收'),
          row && frame.turn !== undefined && h('span', null, `第 ${frame.turn} 轮`),
          (gaps.length > 0 || (fixed && !row)) && box('tp-gap', icon('gap', gaps.join('、') || '记录缺失')),
          button(box('tp-row', icon('stop'), '停止并清空'), stop, { className: 'tp-stop' }),
          box('tp-banner', h('h2', { className: 'tp-row', 'aria-live': 'polite' }, icon(current.mark, current.label), current.title,
          row?.call && ` #${row.call}`, row?.missingPendingResult && icon('gap', '缺少返回')),
          current.from && box('tp-route', roles[current.from], ' → ', roles.app),
          control('view', expanded ? '收起依据' : '展开依据', toggle, !row, { 'aria-expanded': expanded }))),
        box('tp-main', h(Fade, { className: 'tp-scroll', area: viewport, vertical: true },
          h(Scene, { row, current, tick, frame, inspect, content: view.version === 1 })), expanded && row && evidence(row, current, select, past)),
        box('tp-foot', h(Fade, { className: 'tp-strip' }, h('div', { className: 'tp-history' },
          (fixed ? past : records).map(item => {
            const { mark, title, label } = action(item)
            return button(box('tp-row', icon(mark, label), title, item.call && ` #${item.call}`),
              () => row === item && canPlay ? play() : select(item.seq),
              { key: item.seq, ref: row === item ? selected : null, 'aria-pressed': row === item, 'data-mark': mark })
          }))), box('tp-row', control('back', '上一条', () => step(-1), index < 1),
          control('next', '下一条', () => step(1), !records[index + 1]), control('replay', '重播动作', play, !canPlay),
          button(box('tp-row', icon('latest'), '返回最新', added > 0 && ` +${added}`), follow, { disabled: !fixed }))))
    }

    const entryStyle = `
.tp-entry{display:flex;color:var(--dsw-alias-label-primary);font-size:13px}
.tp-entry button{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:4px 10px;color:inherit;background:transparent;cursor:pointer;font:inherit}
.tp-entry button.tp-guide{width:100%;border-radius:20px;text-align:start;padding:12px 16px}
.tp-entry button:hover,.tp-entry button:focus-visible{border-color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,currentColor 6%,transparent)}
.tp-entry .tp-card{display:flex;align-items:center;gap:12px}`
    const style = `
.tp-class{container:teaching / inline-size;height:100%;width:100%;min-height:0;overflow:auto;overscroll-behavior:contain;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);--accent:var(--dsw-alias-brand-primary);--line:var(--dsw-alias-border-l1);--tint:color-mix(in srgb,var(--accent) 9%,transparent);line-height:1.45;overflow-wrap:anywhere}
.tp-class *{box-sizing:border-box;min-width:0}
.tp-class :is(h2,h3,p){margin:0;line-height:1.3}.tp-class h2{font-size:1.38em}.tp-class h3{font-size:1.12em}
.tp-class button{font:inherit;font-size:.92em;line-height:1.45;padding:.4em .65em;cursor:pointer;border:1px solid var(--line);border-radius:9px;color:inherit;background:var(--dsw-alias-bg-base);max-width:100%}
.tp-class button:hover:not(:disabled),.tp-class button[aria-pressed=true],.tp-class button.tp-primary:not(:disabled){background:var(--tint);border-color:var(--accent)}
.tp-class :focus-visible{outline:2px solid var(--accent);outline-offset:-2px}.tp-class button:disabled{opacity:.55;cursor:default}
.tp-class :is(.tp-setup,.tp-board){font-size:clamp(14px,1.3cqi + 7px,19px);--pad:clamp(7px,1.4cqi,16px)}
.tp-class .tp-setup{margin:auto;max-width:680px;padding:var(--pad);display:grid;gap:1em}
.tp-class .tp-choice{display:grid;gap:.65em;padding:1em;border-radius:12px;border:1px solid var(--line)}
.tp-class .tp-choice textarea{display:block;margin-top:.4em;width:100%;background:transparent;color:inherit;font:inherit;padding:.5em;border:1px solid var(--line);border-radius:8px;resize:vertical}.tp-class .tp-choice textarea[aria-invalid=true]{border-color:#b91c1c}
.tp-class :is(.tp-row,.tp-head,.tp-banner,.tp-cap,.tp-source,.tp-boundary,.tp-boundary>div){display:flex;align-items:center;gap:.45em;flex-wrap:wrap}
.tp-class svg{flex:none;display:block}.tp-class .tp-boundary{gap:0;max-width:16em;border:1px solid var(--line);border-radius:8px;overflow:hidden}
.tp-class .tp-boundary>div{justify-content:center;padding:.7em;flex:1}.tp-class .tp-unfiltered{color:#b45309}.tp-class .tp-filtered{background:#d1fae5;color:#065f46}
.tp-class .tp-board{height:100%;display:flex;flex-direction:column;gap:.5em;padding:var(--pad);font-family:'HarmonyOS Sans SC','Source Han Sans SC','Noto Sans SC','PingFang SC','Microsoft YaHei',sans-serif;color:#0f172a;background:#ebf1f8;--line:#cfd9e6;--accent:#1d4ed8;--tint:#e1ebff;--ink:#334155;--dsw-alias-bg-base:#fff;color-scheme:light;font-variant-numeric:tabular-nums}
.tp-class [data-mark=request]{--ink:#1d4ed8}.tp-class [data-mark=ok]{--ink:#047857}.tp-class [data-mark=fail]{--ink:#b91c1c}
.tp-class :is(.tp-head,.tp-foot,.tp-evidence,.tp-node,.tp-scene){background:white;border:1px solid var(--line);border-radius:11px;box-shadow:0 2px 6px #0f172a0b,0 6px 15px #33415508}
.tp-class :is(.tp-head,.tp-foot){flex:none;padding:.45em;gap:.45em}
.tp-class .tp-head{border-top:4px solid var(--ink)}.tp-class .tp-source{background:#0f172a;color:white;font-size:.88em;font-weight:700;border-radius:6px;padding:.42em .6em}
.tp-class .tp-fixed{color:#92400e;background:#fef3c7;padding:.3em .55em;border-radius:6px;font-size:.9em;font-weight:700;gap:.2em}.tp-class .tp-fixed svg{fill:#fcd34d}.tp-class .tp-gap{color:#b91c1c}
.tp-class button.tp-stop{margin-inline-start:auto;background:#fff7f7;color:#991b1b;border-color:#dc9a9a;font-weight:600}
.tp-class .tp-banner{flex:1 0 100%;color:var(--ink)}.tp-class .tp-banner h2{font-size:1.24em;gap:.3em;margin-right:auto}
.tp-class .tp-head>span{font-size:.9em}.tp-class .tp-board button[aria-expanded=true]{background:var(--tint);border-color:var(--accent)}
.tp-class .tp-fade{--direction:to right;--left:0px;--right:0px;mask-image:linear-gradient(var(--direction),transparent,#000 var(--left),#000 calc(100% - var(--right)),transparent);overscroll-behavior:contain}
.tp-class .tp-before{--left:1.65em}.tp-class .tp-after{--right:1.9em}.tp-class .tp-fade[data-vertical=true]{--direction:to bottom}
.tp-class .tp-main{flex:1;min-height:10em;display:flex;flex-direction:column;gap:.55em}
.tp-class .tp-scroll{flex:1;overflow:auto;container:cutaway / inline-size;overflow-anchor:none}
.tp-class .tp-scene{min-height:100%;position:relative;display:grid;align-content:center;grid-template-columns:1fr 2.2em 1fr;grid-template-areas:'user . model' '. . .' 'app app app' '. . wall' 'tool . space';grid-template-rows:auto minmax(2.4em,1fr) auto minmax(2.6em,1fr) auto;padding:.72em;background:radial-gradient(#cfd9e6 1px,transparent 1px) 0 0/19px 19px,#f8fafd}
.tp-class .tp-node{--cap:#dce4ee;--fg:#0f172a;align-self:stretch;border-color:#afbed0;min-height:4.5em;text-align:center;padding-bottom:.42em}
.tp-class .tp-node[data-role=user]{grid-area:user}.tp-class .tp-node[data-role=app]{grid-area:app;--cap:#0f172a;--fg:white;border-color:#334155;box-shadow:0 6px 18px #0f172a1c}
.tp-class .tp-node[data-role=model]{grid-area:model;--cap:#1e3a8a;--fg:white;background:#f4f7ff;display:flex;flex-direction:column}
.tp-class .tp-node[data-role=model]>.tp-peek{margin:auto}.tp-class .tp-params{justify-content:center}
.tp-class .tp-node[data-role=tool]{grid-area:tool;--cap:#115e59;--fg:white}.tp-class .tp-node[data-role=space]{grid-area:space;--cap:#334155;--fg:white}
.tp-class .tp-cap{background:var(--cap);color:var(--fg);border-radius:9px 9px 0 0;padding:.4em .55em;margin-bottom:.32em;gap:.38em;justify-content:center;line-height:1.2}
.tp-class .tp-node>:is(svg,.tp-row){margin:auto;justify-content:center;color:var(--ink);font-weight:700}
.tp-class .tp-node[data-lit=true]{border-color:var(--ink);box-shadow:0 0 0 2px var(--ink),0 6px 16px #0f172a18}
.tp-class .tp-scene[data-active=true] .tp-node[data-lit=false]:not(:has(.tp-peek)){opacity:.75}
.tp-class .tp-node:is([data-role=tool],[data-role=space]):not(:has(button,.tp-paper)){border-style:dashed;--cap:#e2e8f0;--fg:#475569}
.tp-class .tp-barrier{grid-area:wall;display:grid;place-items:center;align-self:center;padding:.16em;background:repeating-linear-gradient(-45deg,#e1e7ef 0 7px,#f4f7fb 7px 14px);border:1px solid #afbed0;border-radius:6px}
.tp-class .tp-barrier svg{padding:.1em;background:white;border-radius:3px}
.tp-class .tp-file{display:flex;align-items:center;gap:.25em;font-size:.9em}
.tp-class :where(.tp-history button,.tp-message,.tp-node[data-lit=false]){--ink:#334155}
.tp-class .tp-slot{margin:0 .42em;background:#eef3f9;padding:.4em;border:1px solid #d5deeb;display:grid;gap:.42em;border-radius:8px;font-size:.92em}
.tp-class .tp-events{gap:.36em}.tp-class .tp-counts{margin-inline-start:auto;font-size:.94em;column-gap:.75em}.tp-class .tp-counts strong{color:#047857}
.tp-class .tp-params span{background:#e1ebff;border-radius:5px;padding:.12em .4em;white-space:normal;font-weight:500;font-size:.94em}
.tp-class .tp-route{background:var(--tint);border-radius:2em;padding:.24em .75em;font-weight:650;font-size:.9em}
.tp-class button.tp-peek{width:calc(100% - .65em);border:0;background:transparent;padding:.16em .38em;font-size:1.08em;font-weight:650}
.tp-class .tp-excerpt[data-vertical=true]{white-space:pre-wrap;line-height:1.45;max-height:9lh;text-wrap:pretty}
.tp-class .tp-excerpt[data-vertical=true] span,.tp-class .tp-quote{overflow-wrap:anywhere;max-width:100%}
.tp-class .tp-node[data-role=model] .tp-excerpt{text-align:center;font-size:1.1em;color:#193d83}
.tp-class .tp-request-body,.tp-class .tp-parts{display:grid;gap:.3em;text-align:start;width:100%}
.tp-class button.tp-result{font-size:1.08em;font-weight:700;color:var(--ink);border-inline-start:4px solid currentColor}
.tp-class .tp-parts summary{cursor:pointer;padding:.4em .6em;background:#f1f5f9;color:#475569}
.tp-class .tp-part button{padding:.1em .4em;margin-inline-start:auto}.tp-class .tp-part>.tp-row>span+span{color:#475569;font-size:.9em}
.tp-class button.tp-request-card{background:#e1ebff;border:1px solid #8daeed;color:#193d83;text-align:start;font-size:1em}
.tp-class .tp-part{padding:.5em;border-left:3px solid #94a3b8;background:#f1f5f9}.tp-class .tp-part[data-change=新增]{border-color:#047857;background:#ecfdf5;color:#065f46}
.tp-class .tp-part[data-change=移除]{border-color:#be123c;background:#fff1f2;color:#881337}.tp-class .tp-part[data-change=变化]{border-color:#a16207;background:#fffbeb}
.tp-class .tp-paper{margin:.4em;background:#f8fafc;border:1px solid var(--line);border-radius:4px;padding:.4em}
.tp-class .tp-cut{display:inline-block;width:2.8em;height:.65em;margin-inline-start:.35em;background:repeating-linear-gradient(-55deg,currentColor 0 1px,transparent 1px 4px);mask-image:linear-gradient(to right,#000,transparent)}
.tp-class button.tp-message{display:grid;padding:.32em .45em;gap:.18em;font-size:1em;color:var(--ink);border-radius:6px}
.tp-class button.tp-message[aria-current=true]{border-color:var(--ink);font-weight:700}
.tp-class .tp-context{padding:.32em .45em;border-radius:6px;border:1px dashed #afbed0;color:#475569}
.tp-class .tp-context>.tp-row{gap:.22em}.tp-class .tp-delta{display:flex;align-items:center;white-space:nowrap}
.tp-class .tp-context[data-added=true]{background:#dcfce7;color:var(--ink);border:1px solid currentColor;font-weight:700}
.tp-class .tp-fragment{display:grid;grid-template-columns:minmax(0,1fr);text-align:left;padding:.24em .35em;border-block:1px solid color-mix(in srgb,currentColor 18%,transparent)}
.tp-class .tp-excerpt{white-space:nowrap;overflow:hidden;text-align:left}.tp-class .tp-excerpt span{display:inline-block}
.tp-class .tp-evidence{flex:none;overflow:auto;max-height:42%;border-top:4px solid var(--ink)}
.tp-class .tp-evidence aside{display:grid;gap:.38em;padding:.5em .65em}.tp-class .tp-evidence aside>.tp-row button{padding:.22em .45em}
.tp-class .tp-evidence .tp-fragment{padding:.25em 0 0;border:0}.tp-class .tp-quote{font-size:1.06em;white-space:pre-wrap;padding:.24em .45em;border-left:3px solid currentColor}
.tp-class .tp-foot{display:grid}.tp-class .tp-foot>.tp-row{justify-content:center;gap:.35em}.tp-class .tp-foot>.tp-row button:last-child{margin-left:auto}
.tp-class .tp-strip{position:relative;overflow-x:auto;scrollbar-width:thin}.tp-class .tp-history{display:flex;gap:.48em;width:max-content;min-width:100%;min-height:2.5em;padding:3px 2px 5px;background:linear-gradient(var(--line),var(--line)) center/100% 2px no-repeat}
.tp-class .tp-history button{color:var(--ink);flex:none}.tp-class .tp-history button[aria-pressed=true]{font-weight:700;border-color:var(--ink);background:#f8fafd;box-shadow:0 0 0 1px var(--ink)}
.tp-class [data-fixed=true] .tp-history button[aria-pressed=true]{background:#fffbeb;box-shadow:0 0 0 2px #d97706;border-color:transparent}
.tp-class .tp-wires{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;fill:white;stroke:#9cacc1;stroke-width:1.6}
.tp-class .tp-rail,.tp-class .tp-tip,.tp-class .tp-break,.tp-class .tp-arrive,.tp-class .tp-origin{fill:none}
.tp-class .tp-lit{stroke:var(--ink);stroke-width:2.6}.tp-class .tp-tip{stroke-linejoin:round}.tp-class .tp-packet{offset-distance:100%;fill:var(--ink);stroke:white;stroke-width:1.7}
.tp-class [data-mark=request] .tp-lit .tp-rail{stroke-dasharray:6 6}.tp-class [data-mark=request] .tp-packet{fill:white;stroke:var(--ink);stroke-width:3}
.tp-class [data-mark=fail] .tp-packet{offset-distance:29%}.tp-class .tp-arrive{stroke-width:1.6}
@container cutaway (max-width:520px){
 .tp-class .tp-scene{grid-template-columns:1fr 1.8em .28fr 1.8em 1fr;grid-template-areas:'user user user . model' '. . . . .' 'app app app app app' '. . wall wall wall' 'tool . space space space';padding:.45em;grid-template-rows:auto minmax(2em,1fr) auto minmax(2.1em,1fr) auto}
 .tp-class button.tp-peek{font-size:1em;padding:.1em;width:calc(100% - .45em)}.tp-class .tp-cap{font-size:.95em;padding:.28em;gap:.25em}
 .tp-class .tp-slot{margin:0 .25em;padding:.25em}.tp-class .tp-message,.tp-class button.tp-request-card{padding:.25em .35em}
}
@container cutaway (min-width:1100px){
 .tp-class .tp-scene{grid-template-columns:1.6fr 2.4em 2fr 2.4em 1fr 1.3em 1.45fr;grid-template-rows:1fr 3em 1fr;grid-template-areas:'user . app . model model model' 'user . app . wall wall wall' 'user . app . tool . space'}
 .tp-class .tp-node:is([data-role=user],[data-role=app]){align-self:center}.tp-class .tp-node[data-role=model]{align-self:end;min-height:7em}
 .tp-class .tp-node:is([data-role=tool],[data-role=space]){align-self:start;min-height:8.5em}.tp-class .tp-cap{padding-inline:.2em;gap:.22em;font-size:.94em}
}
@container teaching (max-width:1039px){
 .tp-class .tp-main:has(.tp-evidence) .tp-slot{font-size:.86em;gap:.25em;padding:.25em}
}
@container teaching (min-width:1040px){.tp-class .tp-main{flex-direction:row}.tp-class .tp-evidence{width:37%;max-height:none;font-size:.9em}}
@container teaching (min-width:560px){.tp-class .tp-foot{grid-template-columns:1fr auto}}
@container teaching (min-width:740px){
 .tp-class .tp-banner{flex:1 1 auto;padding-inline-start:.7em;border-left:1px solid var(--line)}.tp-class button.tp-stop{order:1}
 .tp-class[data-large=true] :is(.tp-board,.tp-setup){font-size:clamp(19px,1.6cqi,24px)}
}
@media (prefers-reduced-motion:no-preference){
 .tp-class [data-motion=true] .tp-packet{animation:tp-travel .65s cubic-bezier(.3,0,.2,1)}
 .tp-class [data-motion=true] .tp-origin{animation:tp-ring .45s ease-out}
 .tp-class [data-motion=true] .tp-arrive{animation:tp-ring .48s .55s ease-out}
}
@keyframes tp-travel{from{offset-distance:0%}}
@keyframes tp-ring{0%{r:4px;opacity:1}90%{r:19px;opacity:.1}}`
    return { inject: ['slots', 'connection', 'locale', 'sidebarRight', 'sidebarRightTabs'], apply }
  } })
})()
