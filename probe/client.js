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
  const workspacePermission = Object.freeze({ version: 3, dialogue: true, context: true, verifiedAdditions: true, workspace: true })
  const paged = content => content?.version === 2 || content?.version === 3
  const positive = n => index(n) && n > 0
  const label = text => typeof text === 'string' && text.length > 0 && text.length <= 128 && !/[\x00-\x1f\x7f]/.test(text)
  const operations = { read: '读取', write: '写入', create: '新建', edit: '修改', delete: '删除', move: '移动',
    search: '搜索', list: '目录检索', hit: '命中', patch: '补丁' }
  const outcomes = { pending: '待返回', ok: '成功', missing: '文件未找到', denied: '被拒绝', cancelled: '已取消',
    failed: '失败', unknown: '未确认', skipped: '已跳过' }
  function relativeName(name) {
    if (name === '.') return true
    if (typeof name !== 'string' || name.length > 240 || !name.isWellFormed()) return false
    return name.split('/').every(component => {
      const part = component.normalize('NFKC')
      return part && part === part.trim() && !part.startsWith('.') && !part.endsWith('.') && part !== '~' &&
        !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>:"/\\|?*]|%[\da-f]{2}/iu.test(part) &&
        !/^(?:con|prn|aux|nul|conin\$|conout\$|com\d|lpt\d) *(?:\.|$)/iu.test(part)
    })
  }
  function checkActivities(row, request, references) {
    const asking = row.kind === 'tool_request', list = row.activities
    if (!Array.isArray(list) || !list.length || list.length > 32 || !asking && !request?.activities) throw Error()
    const replacements = new Map()
    for (const item of list) {
      if (!only(item, 'id', 'name', 'op', 'state', 'offset', 'limit', 'partial', 'body', 'replaces') ||
          !positive(item.id) || item.name !== undefined && !relativeName(item.name) ||
          typeof item.op !== 'string' || !Object.hasOwn(operations, item.op) ||
          typeof item.state !== 'string' || !Object.hasOwn(outcomes, item.state) || asking !== (item.state === 'pending') ||
          item.partial !== undefined && item.partial !== true || [item.offset, item.limit].some(n => n !== undefined && !positive(n))) throw Error()
      if (item.body !== undefined) {
        if (!item.name || item.state !== 'ok') throw Error()
        checkBody(item.body, references)
      }
      const { replaces, id } = item
      if (replaces === undefined) continue
      if (asking || !positive(replaces) || replaces === id || !request?.activities?.some(a => a.id === replaces) ||
          replacements.has(replaces) && replacements.get(replaces) !== id) throw Error()
      replacements.set(replaces, id)
    }
  }
  const compactFields = new Map([
    ['compaction_start', []], ['compaction_summary', ['auxiliary']], ['compaction_end', ['failed']],
    ['compaction_prune', []], ['compaction_replaced', ['before', 'shadowed', 'omitted', 'cut', 'originals', 'body', 'quoted']]
  ])
  function checkBody(body, references) {
    if (!only(body, 'id', 'pages', 'masked', 'truncated', 'quoted') || !positive(body.id) ||
        !positive(body.pages) || body.pages > 33 || typeof body.masked !== 'boolean' ||
        typeof body.truncated !== 'boolean' || body.quoted !== undefined && body.quoted !== true) throw Error()
    if (!references) return
    const known = references.get(body.id)
    if (known && ['pages', 'masked', 'truncated', 'quoted'].some(field => known[field] !== body[field])) throw Error()
    references.set(body.id, body)
  }
  function checkPage(body, page, value) {
    checkBody(body)
    if (!index(page) || page >= body.pages || !only(value, 'page', 'pages', 'masked', 'truncated', 'text') ||
        value.page !== page || value.pages !== body.pages || value.masked !== body.masked || value.truncated !== body.truncated ||
        typeof value.text !== 'string' || value.text.length > 4096) throw Error()
    return value.text
  }
  function checkCompact(row, references) {
    if (!only(row, 'kind', 'seq', 'ms', 'turn', 'visibility', 'compact', ...compactFields.get(row.kind)) ||
        !positive(row.compact) || [row.auxiliary, row.failed, row.cut, row.quoted].some(v => v !== undefined && v !== true)) throw Error()
    if (row.kind !== 'compaction_replaced') return
    if (row.before !== undefined && !positive(row.before)) throw Error()
    for (const list of [row.shadowed, row.omitted]) {
      if (!Array.isArray(list) || list.length > 512 || new Set(list).size !== list.length ||
          list.some(seq => !index(seq) || seq >= row.seq)) throw Error()
    }
    if (!row.shadowed.length || row.omitted.some(seq => !row.shadowed.includes(seq))) throw Error()
    if (row.originals !== undefined) {
      if (!Array.isArray(row.originals) || row.originals.length > 512 || new Set(row.originals.map(r => r.seq)).size !== row.originals.length) throw Error()
      for (const item of row.originals) {
        if (!only(item, 'seq', 'role', 'body') || !row.shadowed.includes(item.seq) ||
            !['user', 'assistant', 'system', 'developer', 'tool'].includes(item.role)) throw Error()
        if (item.body !== undefined) {
          if (item.role === 'tool') throw Error()
          checkBody(item.body, references)
        }
      }
    }
  }
  function validateContent(view, content, references) {
    const rich = paged(content), workspace = content.version === 3
    if (workspace ? !only(content, ...Object.keys(workspacePermission)) ||
        Object.entries(workspacePermission).some(([key, value]) => content[key] !== value) : content.workspace !== undefined) throw Error()
    if (view.version !== content.version || (rich ? typeof view.windowed !== 'boolean' || !content.context || !content.dialogue ||
        content.verifiedAdditions !== true : content.version !== 1) || !Array.isArray(view.fragments) || view.fragments.length > 128 ||
        !Array.isArray(view.requests) || view.requests.length > (content.context ? 32 : 0) ||
        (view.stopped || view.gaps.length) && (view.fragments.length || view.requests.length)) throw Error()
    const records = new Map(view.records.map(r => [r.seq, r]))
    const fragments = new Map(), allowed = new Map(workspace ? [] : content.materials.map(m => [m.alias, m.lines]))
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
      if ((view.stopped || view.gaps.length) && (r.body || r.name || r.originals || r.before || r.activities)) throw Error()
      if (r.before && view.requests.findLast(item => item.after < r.seq)?.id !== r.before) throw Error()
      if (r.kind === 'tool_result_success' && r.body && !(workspace ? r.activities?.some(a => a.name && a.state === 'ok') : records.get(r.requestSeq)?.read)) throw Error()
      if (r.read !== undefined && (view.gaps.length || view.stopped || r.kind !== 'tool_request' || !only(r.read, 'alias', 'offset', 'limit') ||
          !allowed.has(r.read.alias) || !aliasPattern.test(r.read.alias) || [r.read.offset, r.read.limit].some(n =>
            n !== undefined && (!index(n) || !n || n > 999999)))) throw Error()
      if (r.fragmentId !== undefined && (r.fragmentId !== r.seq || !fragments.has(r.seq))) throw Error()
      if (r.added && fragments.get(r.seq)?.source !== '材料') throw Error()
      if (r.error && !records.get(r.requestSeq)?.read) throw Error()
    }
    let previous, ids = new Set(), total = 0
    for (const [i, request] of view.requests.entries()) {
      const { id, turn, step, after, coverage, parts, delta, verified } = request
      if (!only(request, 'id', 'turn', 'step', 'after', 'coverage', 'parts', 'delta', 'verified',
          ...rich ? ['model', 'inputTokens', 'usageSeq', 'contextWindow'] : []) ||
          (rich ? !positive(id) || id <= (previous?.id ?? 0) : id !== i + 1) ||
          !index(turn) || !index(step) || !records.has(after) || after < previous?.after || !['完整', '局部'].includes(coverage) ||
          !Array.isArray(parts) || parts.length > (rich ? 512 : 128)) throw Error()
      total += parts.length
      if (rich) {
        const { model, contextWindow, inputTokens, usageSeq } = request
        const usage = records.get(usageSeq)
        if (total > 2048 || model !== undefined && !label(model) || contextWindow !== undefined && !positive(contextWindow) ||
            (usageSeq !== undefined || inputTokens !== undefined) && (!index(inputTokens) || !index(usageSeq) || usageSeq <= after ||
              usage?.kind !== 'model_reply' || usage.turn !== turn || usage.step !== step) ||
            (delta || verified) && view.records.some(r => r.seq > previous?.after && r.seq <= after && compactFields.has(r.kind))) throw Error()
      }
      const prior = ids
      ids = new Set()
      for (const p of parts) {
        if (!only(p, 'role', 'source', 'seq', 'fragmentId', 'id', 'name', 'fields', ...rich ? ['body', 'compact'] : []) ||
            !['user', 'assistant', 'tool', 'system', 'developer', 'definition', 'unknown'].includes(p.role) ||
            (p.compact !== undefined && p.source !== '压缩摘要')) throw Error()
        if (p.body !== undefined) {
          if (p.source === '运行上下文' || p.role === 'unknown' || records.get(p.seq)?.interrupted ||
              p.role === 'tool' && records.get(p.seq)?.body?.id !== p.body?.id) throw Error()
          checkBody(p.body, references)
        }
        if (p.source === '未关联') {
          if (coverage !== '局部' || !only(p, 'role', 'source', ...rich ? ['body'] : [])) throw Error()
          continue
        }
        if (!index(p.id) || !p.id || ids.has(p.id)) throw Error()
        ids.add(p.id)
        if (rich && p.source === '压缩摘要') {
          const checkpoint = records.get(p.seq)
          if (!only(p, 'role', 'source', 'seq', 'compact', 'id', 'body') || p.role !== 'user' || p.seq > after ||
              checkpoint?.kind !== 'compaction_replaced' || p.compact !== checkpoint.compact) throw Error()
          continue
        }
        const permitted = { user: ['当前提问', '历史消息', '运行上下文'], assistant: ['历史消息'], tool: ['工具返回'],
          system: ['系统指令'], developer: ['开发指令'], definition: ['工具定义'] }
        if (!permitted[p.role]?.includes(p.source) || (['历史消息', '当前提问', '工具返回'].includes(p.source) !== index(p.seq))) throw Error()
        if (p.seq !== undefined) {
          const r = records.get(p.seq)
          if (!r || p.seq > after || r.fragmentId !== p.fragmentId || !(p.role === 'user' && r.kind === 'prompt_received' ||
              p.role === 'assistant' && r.kind === 'model_reply' || p.role === 'tool' && r.kind.startsWith('tool_result_'))) throw Error()
        } else if (p.fragmentId !== undefined) throw Error()
        if (rich && p.name !== undefined && p.fields === undefined) {
          if (p.role !== 'definition' || !label(p.name)) throw Error()
        } else if ((p.name !== undefined || p.fields !== undefined) && (p.role !== 'definition' || p.name !== 'read' ||
            !Array.isArray(p.fields) || p.fields.length > 3 || p.fields.some(k => !['file_path', 'offset', 'limit'].includes(k)))) throw Error()
      }
      if (verified !== undefined) {
        if (content.verifiedAdditions !== true || delta !== undefined || !previous || !only(verified, 'from', 'added') ||
            verified.from !== previous.id || coverage === '完整' && previous.coverage === '完整' ||
            !Array.isArray(verified.added) || !verified.added.length || verified.added.length > parts.length ||
            [previous, request].some(r => r.coverage === '局部' && !r.parts.some(p => p.source === '未关联' ||
              rich && (!p.body || p.body.masked || p.body.truncated)))) throw Error()
        // Only the host can rule out late association of a previously anonymous object.
        const seqs = new Set()
        let matched = 0
        for (const p of parts) {
          if (p.seq === undefined) continue
          if (seqs.has(p.seq)) throw Error()
          seqs.add(p.seq)
          if (p.id !== verified.added[matched]) continue
          if (prior.has(p.id) || p.seq <= previous.after || records.get(p.seq).interrupted || p.source === '压缩摘要') throw Error()
          matched++
        }
        if (matched !== verified.added.length) throw Error()
      }
      if (delta !== undefined) {
        if (!only(delta, 'from', 'kept', 'added', 'removed', 'changed', 'omitted') || previous?.coverage !== '完整' ||
            coverage !== '完整' || delta.from !== previous.id) throw Error()
        const used = new Set()
        for (const key of ['kept', 'added', 'removed', 'changed', 'omitted']) {
          if (!Array.isArray(delta[key]) || delta[key].length > (rich ? 512 : 128)) throw Error()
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
    const rich = paged(content), workspace = content?.version === 3
    const allowApprovedLine = permission === true
    if (!only(view, 'source', 'records', 'gaps', 'stopped', 'latestSeq', 'coverage', 'requestInclusion',
        ...content ? ['version', 'fragments', 'requests'] : [], ...rich ? ['windowed'] : []) ||
        new TextEncoder().encode(JSON.stringify(view)).length > (rich ? 2097152 : 131072)) throw Error()
    if (view?.source !== '实测' || typeof view.stopped !== 'boolean' || view.requestInclusion !== '未知' ||
        !Array.isArray(view.records) || view.records.length > 128 || !Array.isArray(view.gaps) || view.gaps.length > 4 ||
        view.gaps.some(g => !['容量已满', '观测中断', '调用冲突', '记录不完整'].includes(g)) ||
        view.coverage !== (view.gaps.length ? '有缺口' : '局部')) throw Error()
    let previous = -1, lastCall = 0, line, activities = 0
    const requests = new Map(), references = new Map()
    for (const row of view.records) {
      const { seq, kind, turn, step, call, requestSeq, schedule, visibility, text } = row
      const success = kind === 'tool_result_success', failure = kind === 'tool_result_failure'
      const unconfirmed = workspace && kind === 'tool_result_unknown'
      const tool = kind === 'tool_request' || success || failure || unconfirmed
      const excerpt = content && index(row.fragmentId)
      const compact = rich && compactFields.has(kind)
      if (compact) checkCompact(row, references)
      else if (!kinds.has(kind) && !unconfirmed || Object.keys(row).some(key => !fields.has(key) && !(content && ['fragmentId', 'read'].includes(key)) &&
          !(rich && ['name', 'body'].includes(key)) && !(workspace && tool && key === 'activities'))) throw Error()
      if (workspace && (row.read !== undefined || row.error !== undefined || row.added !== undefined)) throw Error()
      if (row.name !== undefined && (kind !== 'tool_request' || !label(row.name))) throw Error()
      if (row.body !== undefined) {
        if (row.interrupted || !['prompt_received', 'model_reply', 'tool_request', 'tool_result_success', 'compaction_replaced'].includes(kind)) throw Error()
        checkBody(row.body, references)
      }
      if (!index(seq) || seq <= previous || !index(row.ms) || ((!compact && kind !== 'prompt_received') || turn !== undefined) && !index(turn) ||
          (step !== undefined || ['step_started', 'next_step', 'step_ended', 'model_reply'].includes(kind)) && !index(step) ||
          [schedule, row.added, row.interrupted, row.missingPendingResult].some(v => v !== undefined && v !== true) ||
          (row.error !== undefined && (!failure || !schedule && !content || row.error !== '文件未找到')) ||
          (content && (schedule || text !== undefined || visibility !== (excerpt ? '局部' : '隐藏'))) ||
          (!content && visibility !== '隐藏' && !(success && schedule && ['截断', '局部'].includes(visibility)))) throw Error()
      previous = seq
      if (tool) {
        if (!index(step) || !positive(call) || !rich && call > 32) throw Error()
        if (row.activities !== undefined) {
          checkActivities(row, requests.get(call), references)
          activities += row.activities.length
          if (activities > 512) throw Error()
        }
        if (kind === 'tool_request') {
          if (requests.has(call) || requestSeq !== undefined || rich && call <= lastCall) throw Error()
          lastCall = call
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
    if (content) validateContent(view, content, references)
    if (line !== undefined) {
      // Independently pin the reviewed line, never its plaintext, even for a stale Host.
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(line))
      const hash = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
      if (hash !== '370b6ef254cfae66f878e673e1e7720ffe52ea72c26e70d8a142e9dbff8350bf') throw Error()
    }
  }

  // Permission belongs to the page's connection generation, not the tab body.
  // Only the active ticket may retain a view or request a body page.
  function presentation(send, eligible, foreground) {
    let run, state = {}, switching
    const listeners = new Set(), grants = new Map()
    function publish(next) { state = next; for (const fn of listeners) fn() }
    function release(key) { if (key) send('stop', { key }).catch(() => {}) }
    function forget(grant) {
      if (grants.get(grant.id) !== grant) return
      grants.delete(grant.id)
      release(grant.key)
    }
    function stop(owner, reason = 'stopped', hidden = false) {
      if (!run || run.owner !== owner) return
      const old = run
      run = undefined
      publish({ owner, reason })
      old.abort.abort()
      if (!old.grant) release(old.key)
      else if (!hidden) forget(old.grant)
      else if (old.reader) send('hide', { key: old.key, reader: old.reader }).catch(() => {})
    }
    function show(owner) {
      owner.visible = true
      function leave() {
        owner.visible = false
        owner.signal.removeEventListener('abort', leave)
        stop(owner, 'lost', true)
      }
      owner.signal.addEventListener('abort', leave, { once: true })
      check()
      const grant = grants.get(owner.sessionId)
      if (grant && grant.online === owner.online && eligible(owner)) start(owner, grant.permission)
      return leave
    }
    function check() {
      if (run && !eligible(run.owner)) stop(run.owner, 'lost', true)
      if (!foreground) return
      const { sessionId, online } = foreground()
      let arriving
      for (const grant of grants.values()) {
        if (grant.online !== online) { forget(grant); continue }
        const selected = grant.id === sessionId
        if (selected === grant.selected) continue
        grant.selected = selected
        if (selected) arriving = grant
        else {
          grant.interrupted = true
          // Send the release before admitting another session, even if both
          // changes are published within a single React commit.
          const epoch = ++grant.epoch
          switching = send('suspend', { key: grant.key, epoch }).catch(() => {
            if (grant.epoch === epoch) forget(grant)
          })
        }
      }
      if (arriving) {
        const { key, id } = arriving, epoch = ++arriving.epoch
        Promise.resolve(switching).then(() => {
          if (grants.get(id) !== arriving || arriving.epoch !== epoch) return
          return send('foreground', { key, epoch })
        }).catch(error => {
          if (arriving.epoch === epoch && error?.message !== 'busy') forget(arriving)
        })
      }
    }
    function keep() {
      check()
      for (const grant of grants.values()) {
        const epoch = grant.epoch
        send('keep', { key: grant.key }).catch(() => {
          if (epoch !== grant.epoch) return
          if (run?.grant === grant) stop(run.owner, 'disconnected')
          else forget(grant)
        })
      }
    }
    function clear() {
      stop(run?.owner, 'lost')
      for (const grant of grants.values()) forget(grant)
    }
    async function start(owner, permission = false) {
      if (run) return
      if (!eligible(owner)) return publish({ owner, reason: 'unavailable' })
      const id = owner.sessionId, online = owner.online, saved = grants.get(id)
      if (saved) permission = saved.permission
      const modern = paged(permission)
      const ticket = run = { owner, abort: new AbortController(), grant: saved, key: saved?.key }
      const { signal } = ticket.abort
      const current = () => { check(); return run === ticket }
      publish({ owner, phase: saved ? 'resuming' : 'authorizing' })
      try {
        if (switching) await switching
        if (!current()) return
        if (!saved) {
          const input = { sessionId: id }
          if (permission === true) input.allowApprovedLine = true
          else if (permission) input.content = permission
          const { key } = await send('prepare', input, signal)
          if (typeof key !== 'string' || !key) throw Error()
          if (!current()) return release(key)
          ticket.key = key
        }
        const { key } = ticket
        let next = saved ? await send('resume', { key, epoch: ++saved.epoch }, signal) : await send('start', { key }, signal)
        if (!current()) {
          if (saved && next?.reader) send('hide', { key, reader: next.reader }).catch(() => {})
          return
        }
        if (modern) {
          if (typeof next.reader !== 'string' || !next.reader) throw Error()
          ticket.reader = next.reader
        }
        const reader = modern ? { reader: ticket.reader } : {}
        let last = -1
        while (current()) {
          const { phase, revision, view } = next
          if (!index(revision) || revision < last || next.reader !== ticket.reader) throw Error()
          if (revision === last) {
            // A heartbeat carries no evidence; keep the latest complete projection.
            if (phase !== state.phase || view !== undefined) throw Error()
          } else {
            if (phase === 'connected') await validate(view, permission)
            else if (phase !== 'waiting' || state.view || view !== undefined) throw Error()
            if (!current()) return
            if (modern && !ticket.grant) {
              ticket.grant = { key, id, online, permission, epoch: 0, selected: true }
              grants.set(id, ticket.grant)
            }
            const readPage = async ({ id, page }, cancel) => {
              const active = () => current() && state.revision === revision && !cancel?.aborted
              if (!modern || !active()) throw Error()
              const result = await send('page', { key, ...reader, revision, id, page },
                cancel ? AbortSignal.any([signal, cancel]) : signal)
              if (!active()) throw Error()
              return result
            }
            publish({ owner, phase, view, revision, resumed: !!saved && last < 0, interrupted: !!saved?.interrupted, readPage })
          }
          last = revision
          if (!current()) return
          await pause(signal)
          if (!current()) return
          next = await send('watch', { key, ...reader, revision }, signal)
        }
      } catch (error) {
        if (run !== ticket) return
        if (state.phase === 'resuming' && error?.message === 'busy') return publish({ owner, phase: 'busy' })
        stop(owner, state.phase !== 'authorizing' ? 'disconnected' : error?.message === 'busy' ? 'busy' : 'unavailable')
      }
    }
    function retry(owner) {
      if (state.phase !== 'busy' || state.owner !== owner || !grants.has(owner.sessionId)) return
      stop(owner, 'lost', true)
      return start(owner)
    }
    return { show, start, stop, check, clear, keep, retry,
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
  function through(records, index) {
    const past = records.slice(0, index + 1)
    const limit = past.at(-1)?.request?.after ?? past.at(-1)?.seq
    return past.map(row => {
      if (!(row.request?.usageSeq > limit)) return row
      const { inputTokens, usageSeq, ...request } = row.request
      return { ...row, request }
    })
  }
  // Resolve temporary identities only inside the matching request, and only
  // from results already present in this playback frame. Names are not keys.
  function resourcesAt(turn) {
    const resolved = new Map(), resources = new Map()
    const closed = turn.some(row => ['turn_ended', 'turn_canceled', 'turn_stopped'].includes(row.kind))
    const returned = new Map()
    for (const row of turn) {
      if (row.requestSeq !== undefined) returned.set(row.requestSeq, new Set())
      for (const a of row.activities ?? []) {
        returned.get(row.requestSeq)?.add(a.replaces ?? a.id)
        if (a.replaces) resolved.set(`${row.requestSeq}:${a.replaces}`, a.id)
      }
    }
    for (const row of turn) {
      row.activities?.forEach((item, index) => {
        const id = resolved.get(`${row.seq}:${item.id}`) ?? item.id
        const resource = resources.get(id) ?? { id, history: [] }
        const results = returned.get(row.seq)
        if (item.state === 'pending' && (results ? !results.has(item.id) : closed)) item = { ...item, state: 'unknown' }
        resource.history.push({ row, item, index })
        resources.delete(id)
        resources.set(id, resource)
      })
    }
    return [...resources.values()].reverse()
  }
  function handoff(row) {
    if (!row?.kind.startsWith('tool_result_')) return
    const directions = new Set()
    for (const { op, state } of row.activities ?? []) {
      if (state === 'ok') directions.add(['read', 'search', 'list', 'hit'].includes(op) ? 'space' : 'tool')
    }
    // A single wire cannot convey two opposite directions without guessing.
    if (directions.size === 1) return [...directions][0]
  }
  function toolAction(row) {
    const items = row.activities
    const read = items?.length === 1 && items[0].op === 'read' ? items[0] : null
    const legacy = row.read || row.schedule
    if (row.kind === 'tool_request') return { title: read || legacy ? '请求读取' : '请求工具', mark: 'request', from: 'model' }
    const from = 'tool'
    if (items?.every(a => a.state === 'cancelled' || a.state === 'denied')) {
      const denied = items.some(a => a.state === 'denied'), cancelled = items.some(a => a.state === 'cancelled')
      const status = denied && cancelled ? '取消或拒绝' : denied ? '被拒绝' : '已取消'
      return { title: `${read ? '读取' : '工具'}${status}`, mark: denied ? 'lock' : 'cancel', from }
    }
    if (row.kind === 'tool_result_success') {
      if (items?.some(item => item.state !== 'ok')) {
        const states = new Set(items.map(item => item.state))
        const failed = states.has('failed') || states.has('missing')
        const status = failed ? states.size > 1 ? '部分失败' : '操作失败' : states.has('unknown') ? '有未确认项' : '有未完成项'
        return { title: `工具返回 · ${status}`, mark: 'gap', from }
      }
      return { title: read || legacy ? '读取成功' : '工具成功', mark: 'ok', from }
    }
    if (row.kind === 'tool_result_failure') return { title: read && ['missing', 'failed'].includes(read.state) || legacy ? '读取失败' : '工具失败', mark: 'fail', from }
    return { title: '工具结果未确认', mark: 'unknown', from }
  }
  function focus(past) {
    const start = past.findLastIndex(r => r.kind === 'turn_started')
    const turn = past.slice(Math.max(0, start))
    const prompt = turn.findLast(r => r.kind === 'prompt_received')
    const latest = turn.slice(Math.max(0, turn.lastIndexOf(prompt)))
    const tool = latest.findLast(r => r.kind.startsWith('tool_'))
    const answer = latest.findLast(r => r.kind === 'model_reply' || r.kind === 'tool_request')
    // New questions and tool results do not change the last model input.
    const assembled = past.findLast(r => r.request)
    const currentTurn = turn.findLast(row => row.turn !== undefined)?.turn
    const resources = resourcesAt(turn.filter(row => row.turn === currentTurn))
    return { prompt, answer, tool, assembled, turn: currentTurn, latest, resources }
  }
  function navigate(state, event, records) {
    const reading = state.reading ? { context: true } : null
    switch (event.type) {
      case 'toggle': return { ...state, reading: state.reading ? null : { context: true } }
      case 'resource': {
        const { seq, index } = event
        const item = records.find(row => row.seq === seq)?.activities?.[index]
        return item ? { ...state, reading: { resource: item.id, seq, index, exact: !!event.exact } } : state
      }
      case 'read': {
        const item = records.find(r => r.seq === event.seq)
        if (!item) return state
        return { ...state, reading: item.request ? { context: true, jump: event.jump, request: item.request.id } :
          { seq: item.seq, at: event.at, turn: event.turn } }
      }
      case 'seek': {
        const item = records.find(r => r.seq === event.seq)
        const inspect = item?.compact || (reading && (item?.kind.startsWith('tool_') || ['model_reply', 'prompt_received'].includes(item?.kind)))
        return { fixed: pin(records, event.seq, state.fixed), reading: inspect ? { seq: item.seq, turn: item.turn } : reading }
      }
      case 'live': return { fixed: null, reading }
      default: return state
    }
  }
  function resourceAt(resources, anchor) {
    return resources.find(resource => resource.history.some(({ row, item, index }) =>
      row.seq === anchor.seq && item.id === anchor.resource && index === anchor.index))
  }
  function readingAt(reading, frame, past) {
    if (reading?.resource) {
      const resource = resourceAt(frame.resources, reading)
      if (!resource) return
      const entry = reading.exact ? resource.history.find(e => e.row.seq === reading.seq && e.index === reading.index) : resource.history.at(-1)
      return { ...resource, entry }
    }
    if (reading && !reading.context && (reading.seq === past.at(-1)?.seq ||
        reading.turn === frame.turn && reading.at === frame.assembled?.seq)) return past.find(item => item.seq === reading.seq)
    return frame.assembled
  }
  // The retained timeline is the queue. A deadline carries no payload, and is
  // measured from display time (not from the host's publication timestamp).
  const dwell = new Map([['prompt_received', 650], ['assembled', 800], ['model_reply', 900],
    ['tool_request', 950], ['tool_result_success', 1100], ['tool_result_failure', 1100], ['tool_result_unknown', 1100],
    ['compaction_start', 750], ['compaction_summary', 850], ['compaction_replaced', 1200],
    ['compaction_end', 650], ['compaction_prune', 800], ['turn_canceled', 650], ['turn_stopped', 650], ['turn_ended', 600]])
  function playback(records, cursor, now, catchUp = false) {
    if (!records.length) return null
    const last = records.length - 1
    let i = cursor ? records.findIndex(r => r.seq === cursor.seq) : -1
    if (i === last) return cursor
    if (catchUp || (cursor && i < 0)) i = last
    else if (i >= 0 && now < cursor.until) return cursor
    else {
      do { i++ } while (i < last && !dwell.has(records[i].kind))
    }
    return { seq: records[i].seq, until: now + (dwell.get(records[i].kind) ?? 0) }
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
  // A later replacement without an intervening request has no intermediate
  // model input. Never infer provenance from similar text or a shared role.
  function compressionAt(past, compact) {
    const events = past.filter(r => r.compact === compact)
    const replaced = events.find(r => r.kind === 'compaction_replaced')
    if (!replaced) return { events }
    const before = past.find(r => r.request && r.request.id === replaced.before)?.request
    const next = past.slice(past.indexOf(replaced) + 1).find(r => r.request || r.kind === 'compaction_replaced')
    // An evicted intermediate request cannot be replaced by the first newer
    // one still in the window. The retained IDs must start at this boundary.
    const missing = !!next?.request && !before && next.request.id > 1 && !past.some(r => r.request && r.request.id < next.request.id)
    const after = missing ? undefined : next?.request, changes = new Map()
    const prior = new Map(before?.parts.map(p => [p.id, p]))
    for (const p of after?.parts ?? []) {
      if (!p.id) continue
      const old = prior.get(p.id)
      if (p.compact === compact && p.seq === replaced.seq) changes.set(p.id, '压缩摘要')
      else if (old && old.role === p.role && old.body && old.body.id === p.body?.id && !old.body.masked && !old.body.truncated) changes.set(p.id, '保留')
      else if (before && !old && p.seq > before.after && !p.compact) changes.set(p.id, '另行新增')
      else if (before && !old && before.coverage === '完整') changes.set(p.id, '其他变化')
    }
    return { events, replaced, before, after, changes, missing, superseded: next?.kind === 'compaction_replaced' }
  }
  if (typeof window === 'undefined') return { open, eligible, send, presentation, pin, position, workspacePermission, validate, timeline, focus, navigate, playback, partChanges, checkPage, through, compressionAt, readingAt, handoff, toolAction }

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
      stop: 'M5 5h14v14H5z', pause: 'M8 5v14M16 5v14', pin: 'M6 3h12v18l-6-4-6 4z', replay: 'M4 10a8 8 0 1 1 1 7M4 4v6h6',
      latest: 'M3 12h13m-6-6 6 6-6 6M21 4v16', back: 'm15 6-6 6 6 6', next: 'm9 6 6 6-6 6', close: 'M18 6 6 18M6 6l12 12',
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
      const stream = presentation(send.bind(null, connection), available,
        () => ({ sessionId: mountedSession(), online: connection.isLoopback && generation.getSnapshot() }))
      const hidden = () => document.hidden
      function observePage(fn) {
        document.addEventListener('visibilitychange', fn)
        return () => document.removeEventListener('visibilitychange', fn)
      }
      ctx.effect(() => {
        const off = generation.subscribe(stream.check), unmount = sidebar.mounted.subscribe(stream.check)
        const unlisten = observePage(stream.check)
        const keep = setInterval(stream.keep, 45000)
        window.addEventListener('pagehide', stream.clear)
        return () => {
          clearInterval(keep)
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
        const status = {
          busy: en ? 'In use' : '已占用', unavailable: en ? 'Unavailable' : '不可用',
          disconnected: en ? 'Disconnected' : '已断开',
          restored: en ? 'Reconnected · authorize again' : '已重连，请重新授权',
        }[reason]
        const boundary = en ? 'Only the sidebar is filtered. Check the entire window before sharing.' : '仅右栏筛选，投屏前检查整窗'
        const scopes = en ? ['Public Q&A', 'Model inputs', 'Current workspace'] : ['公开问答', '模型输入', '当前工作区']
        return box('tp-setup',
          box('tp-setup-head',
            box('tp-row', h(Icon, { size: 22 }), h('h2', null, en ? 'Classroom' : '课堂示教')),
            status ? box('tp-row tp-setup-status', icon(reason === 'busy' ? 'lock' : 'gap'), bold(status)) : reason && icon('ok', en ? 'Cleared' : '已清空')),
          h('div', { className: 'tp-boundary', role: 'img', 'aria-label': boundary },
            box('tp-unfiltered', icon('user'), icon('gap')),
            box('tp-filtered', icon('lock'), h(Icon, { size: 18 }))),
          h('section', { className: 'tp-choice' },
            h('h3', null, en ? 'Dedicated, non-sensitive conversation only' : '仅用于无敏教学专用会话'),
            box('tp-scope-tags', scopes.map(item => h('span', { key: item, className: 'tp-scope-tag' }, item))),
            h('p', null, en ? 'Show public Q&A, model inputs (including instructions and tool definitions), and activity and shareable content in the current workspace. Closing the sidebar keeps this permission. Changing workspaces requires approval again.' :
              '展示公开问答、模型输入（含指令和工具定义），以及当前工作区的实际操作和可公开内容。关闭右栏后授权仍有效，切换工作区须重新启用。'),
            h('p', { className: 'tp-boundary-note' }, boundary),
            button(en ? 'Enable for this conversation' : '启用本会话示教',
              () => stream.start(owner, workspacePermission), { className: 'tp-primary' })))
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
        else if (state.phase === 'busy') content = box('tp-row', icon('lock'), bold('已占用'),
          button('重试', () => stream.retry(owner)), button('撤销授权', stop))
        else if (state.view) content = h(Board, { view: state.view, revision: state.revision, readPage: state.readPage,
          resumed: state.resumed, interrupted: state.interrupted, stop })
        else if (state.phase) content = box('tp-row', icon('wait'),
          bold(state.phase === 'waiting' ? '等待会话激活' : state.phase === 'resuming' ? '恢复中' : '授权中'),
          button(state.phase === 'authorizing' ? '取消' : '撤销授权', stop))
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
    const objectName = item => item.name ?? `对象 #${item.id}`
    const statusIcons = { pending: 'request', ok: 'ok', missing: 'fail', failed: 'fail', denied: 'lock',
      cancelled: 'cancel', unknown: 'unknown', skipped: 'gap' }
    function activityLabel(item, row) {
      const op = operations[item.op]
      if (['search', 'list'].includes(item.op) && item.state === 'ok' && !item.partial && !row.activities.some(a => a.op === 'hit')) return `${op} · 未命中`
      return item.state === 'pending' ? `请求${op}` : `${op} · ${outcomes[item.state]}`
    }
    // Only observed handoffs have a sender. A step boundary is not a model call.
    function isToolCallOnly(text) {
      if (typeof text !== 'string') return false
      const trimmed = text.trim()
      if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return false
      const calls = parseToolCalls(trimmed)
      return calls.length > 0
    }
    function parseToolCalls(text) {
      if (typeof text !== 'string') return []
      const s = text.trim()
      if (!s.startsWith('{')) return []
      const out = []
      let depth = 0, inStr = false, esc = false, start = -1
      for (let i = 0; i < s.length; i++) {
        const ch = s[i]
        if (inStr) {
          if (esc) esc = false
          else if (ch === '\\') esc = true
          else if (ch === '"') inStr = false
          continue
        }
        if (ch === '"') { inStr = true; continue }
        if (ch === '{') { if (depth === 0) start = i; depth++ }
        else if (ch === '}') {
          depth--
          if (depth < 0) return []
          if (depth === 0 && start >= 0) {
            try {
              const obj = JSON.parse(s.slice(start, i + 1))
              if (typeof obj?.name !== 'string' || !obj.arguments || typeof obj.arguments !== 'object') return []
              out.push(obj)
            } catch { return [] }
            start = -1
          }
        } else if (depth === 0 && !/\s/.test(ch)) return []
      }
      return depth === 0 ? out : []
    }
    function formatToolCallSummary(calls) {
      return calls.map(c => {
        const args = c.arguments ?? {}
        const details = []
        if (args.offset) details.push(`起始行 ${args.offset}`)
        if (args.limit) details.push(`${args.limit} 行`)
        return `调用 ${c.name}${details.length ? `（${details.join('，')}）` : ''}`
      }).join(' · ')
    }
    function action(row) {
      if (row?.kind.startsWith('tool_')) return toolAction(row)
      switch (row?.kind) {
        case 'turn_started': return { title: '轮次开始', mark: 'start' }
        case 'prompt_received': return { title: '提问', mark: 'user', from: 'user' }
        case 'assembled': return { title: `组装请求 ${row.request.id}`, mark: 'stack', from: 'app', to: 'model' }
        case 'step_started': case 'next_step': return { title: `步骤 ${row.step}`, mark: 'start' }
        case 'step_ended': return { title: `步骤 ${row.step} 结束`, mark: 'end' }
        case 'model_reply': return { title: isToolCallOnly(row.text) ? '模型决定调用' : row.text ? '公开回答' : '模型消息', mark: row.interrupted ? 'gap' : 'model', from: 'model' }
        case 'turn_ended': return { title: '轮次结束', mark: 'end' }
        case 'turn_canceled': return { title: '取消', mark: 'cancel' }
        case 'turn_stopped': return { title: '轮次中止', mark: 'gap' }
        case 'compaction_start': return { title: '开始压缩', mark: 'start' }
        case 'compaction_summary': return { title: row.auxiliary ? '辅助摘要调用' : '压缩摘要', mark: 'stack' }
        case 'compaction_replaced': return { title: '压缩替换', mark: 'stack' }
        case 'compaction_end': return { title: row.failed ? '压缩未完成' : '压缩结束', mark: row.failed ? 'gap' : 'end' }
        case 'compaction_prune': return { title: '工具裁剪', mark: 'stack' }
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
      if (row.text) {
        const calls = !full && row.kind === 'model_reply' ? parseToolCalls(row.text) : []
        const display = calls.length ? formatToolCallSummary(calls) : row.text
        return h('div', { className: 'tp-fragment', role: 'group', 'aria-label': '获准摘录' },
          full ? box('tp-quote', display, row.partial && h('span', { className: 'tp-cut', role: 'img', 'aria-label': '局部摘录' })) : h(Fade, { className: 'tp-excerpt', vertical }, h('span', null, display)))
      }
      if (row.error) return bold(row.error)
      if (row.activities) {
        const first = row.activities[0]
        if (row.kind !== 'tool_request' && row.activities.length > 1) {
          const byOp = new Map(), failed = new Map()
          for (const { op, state } of row.activities) {
            if (state === 'ok') byOp.set(op, (byOp.get(op) ?? 0) + 1)
            else failed.set(state, (failed.get(state) ?? 0) + 1)
          }
          const parts = [
            ...Array.from(byOp, ([op, count]) => `${operations[op]} ${count} 项`),
            ...Array.from(failed, ([state, count]) => `${outcomes[state]} ${count} 项`),
          ]
          return h(Fade, { className: 'tp-excerpt', vertical }, h('span', null, parts.join(' · ')))
        }
        const suffix = row.kind !== 'tool_request' && first.state !== 'ok' ? ` · ${outcomes[first.state]}` : ''
        return h(Fade, { className: 'tp-excerpt', vertical }, h('span', null,
          objectName(first), suffix, row.activities.length > 1 && ` 等 ${row.activities.length} 项`))
      }
      if (row.read && row.kind === 'tool_request') return box('tp-row tp-params', icon('file'), bold(row.read.alias),
        row.read.offset && h('span', null, `起始行 ${row.read.offset}`), row.read.limit && h('span', null, `最多 ${row.read.limit} 行`))
      if (row.visibility === '截断') return h('span', { className: 'tp-cut', role: 'img', 'aria-label': '源端截断' })
      return icon('hide', '正文隐藏')
    }

    // Each route stays attached to the measured chamber edges. Layout never drives
    // playback: the CSS motion path changes in place, keyed only by event/replay.
    function Wires({ from, to, mark, tick, transfer }) {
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
            return { name, a, b, vertical }
          }))
        }
        const observer = new ResizeObserver(measure)
        for (const el of [root, ...nodes]) observer.observe(el)
        measure()
        return () => observer.disconnect()
      }, [])
      return h('svg', { ref: svg, className: 'tp-wires', 'aria-hidden': true }, routes.map(({ name, a, b, vertical }) => {
        const workspace = name === 'space'
        const reverse = workspace ? transfer === 'tool' : from === 'app' && to === name
        const active = workspace ? !!transfer : reverse || name === from, failed = active && !workspace && mark === 'fail'
        const [x, y] = reverse ? b : a, [u, v] = reverse ? a : b, mx = (x + u) / 2, my = (y + v) / 2
        const curve = vertical ? `${x} ${my},${u} ${my}` : `${mx} ${y},${mx} ${v}`
        const angle = Math.atan2(vertical ? v - y : 0, vertical ? 0 : u - x) * 180 / Math.PI
        const d = `M${x} ${y} C${curve},${u} ${v}`
        const delay = !workspace && name === 'tool' && transfer === 'space' ? '.14s' : workspace && transfer === 'tool' ? '.14s' : undefined
        const track = delay ? { offsetPath: `path("${d}")`, animationDelay: delay } : { offsetPath: `path("${d}")` }
        const portA = active ? (reverse ? 'receiver' : 'sender') : undefined
        const portB = active ? (reverse ? 'sender' : 'receiver') : undefined
        return h('g', { key: name, className: active ? 'tp-lit' : undefined, 'data-mark': workspace && active ? 'ok' : undefined },
          active && h('path', { d, className: 'tp-glow', pathLength: 100, strokeDasharray: failed ? '34 32 34' : undefined }),
          h('path', { d, className: 'tp-rail', pathLength: 100, strokeDasharray: failed ? '34 32 34' : undefined }),
          h('circle', { cx: a[0], cy: a[1], r: 4.5, className: 'tp-port', 'data-port': portA }),
          h('circle', { cx: b[0], cy: b[1], r: 4.5, className: 'tp-port', 'data-port': portB }),
          active && h('g', { key: tick },
            h('circle', { cx: x, cy: y, r: 8, className: 'tp-origin', style: delay ? { animationDelay: delay } : undefined }),
            failed ? h('path', { d: 'M-6 7 -1 -7 M1 7 6 -7', className: 'tp-break', transform: `translate(${mx} ${my})` }) :
              h('path', { d: 'M-6 -5 1 0 -6 5', className: 'tp-tip', transform: `translate(${u} ${v}) rotate(${angle}) translate(-8 0)` }),
            !failed && h('circle', { cx: u, cy: v, r: 10, className: 'tp-arrive', style: delay ? { animationDelay: delay } : undefined }),
            h('path', { className: 'tp-packet', style: track, d: failed ? 'M-3 -7h6l4 4v6l-4 4h-6l-4-4v-6z' :
              workspace || mark === 'ok' ? 'M-7 -5h14V5H-7z' : 'M-6 0a6 6 0 1 0 12 0 6 6 0 1 0-12 0' })))
      }))
    }
    function ContextOutline({ items, jump }) {
      const ref = useRef(null)
      const tail = items.at(-1)
      useLayoutEffect(() => {
        const el = ref.current
        if (!el) return
        const pinEnd = () => { el.scrollTop = el.scrollHeight }
        pinEnd()
        const observer = new ResizeObserver(pinEnd)
        observer.observe(el)
        if (el.firstElementChild) observer.observe(el.firstElementChild)
        return () => observer.disconnect()
      }, [items.length, tail?.i, tail?.change])
      const recent = items.length > 10 ? [items[0], null, ...items.slice(-8)] : items
      return h(Fade, { area: ref, className: 'tp-ctx-outline', vertical: true }, box('tp-ctx-list', recent.map((entry, idx) => {
        if (!entry) return button(`… 展开中间 ${items.length - 9} 项`, () => jump(items[1].i), { key: `gap-${idx}`, className: 'tp-ctx-gap' })
        const tag = entry.compact ? '摘要' : labels[entry.role]
        const title = entry.compact ? '压缩摘要' : entry.source === '历史消息' ? `${labels[entry.role]}消息` : entry.source
        return button(box('tp-ctx-row',
          h('span', { className: 'tp-role-pill', 'data-kind': entry.role, 'data-source': entry.source }, tag),
          entry.change && h('span', { className: 'tp-ctx-badge', 'data-change': entry.change }, entry.change === '新增' ? '+' : 'Δ'),
          h('span', { className: 'tp-ctx-text' }, entry.snippet || `${title}${entry.count > 1 ? ` ×${entry.count}` : ''}`)),
          () => jump(entry.i), { key: entry.i, className: 'tp-ctx-item', 'data-change': entry.change || undefined })
      })))
    }
    function summary(request, jump, past) {
      const { parts, inputTokens, contextWindow } = request
      const changes = partChanges(request), groups = []
      const bySeq = past ? new Map(past.map(item => [item.seq, item])) : null
      let definitions = 0, firstDefinition
      const previewItems = []
      for (const [i, part] of parts.entries()) {
        const { source, role } = part
        if (role === 'definition') {
          firstDefinition ??= i
          definitions++
          continue
        }
        const change = changes.get(part.id), previous = groups.at(-1)
        if (previous?.source === source && previous.role === role && previous.change === change) previous.count++
        else groups.push({ source, role, change, i, count: 1 })
        const item = bySeq?.get(part.seq)
        const prev = previewItems.at(-1)
        if (source === '运行上下文' && !change && prev?.source === '运行上下文' && !prev.change) prev.count++
        else {
          let snippet = ''
          if (item?.text) {
            const calls = item.kind === 'model_reply' ? parseToolCalls(item.text) : []
            snippet = (calls.length ? formatToolCallSummary(calls) : item.text).replace(/\s+/g, ' ').trim()
          } else if (item?.activities?.length) {
            const first = item.activities[0]
            snippet = `${objectName(first)}${item.activities.length > 1 ? ` 等 ${item.activities.length} 项` : ''}`
          } else if (item?.error) snippet = item.error
          previewItems.push({ i, role, source, change, count: 1, snippet, compact: part.compact })
        }
      }
      // Preserve the start and most recent inputs in a bounded overview. Each
      // block jumps to the original position, including across the omitted span.
      const visible = groups.length > 7 ? [groups[0], null, ...groups.slice(-5)] : groups
      const short = { 系统指令: '系统', 开发指令: '开发', 压缩摘要: '摘要', 当前提问: '提问', 工具返回: '返回', 运行上下文: '环境', 未关联: '未知' }
      const blocks = visible.map((group, idx) => {
        if (!group) return button('…', () => jump(groups[1].i), { key: 'more', className: 'tp-block-more', 'aria-label': '查看中间消息' })
        const { source, role, change, i, count } = group
        const name = short[source] ?? (role === 'assistant' ? '模型' : '用户')
        const marker = change === '新增' ? '+' : change === '变化' ? 'Δ' : ''
        const mid = visible.length > 4 && idx > 0 && idx < visible.length - 2
        return button([marker, name, count > 1 && h('small', { key: 'count' }, ` ×${count}`)], () => jump(i),
          { key: i, className: 'tp-context-block', 'data-source': source, 'data-kind': role, 'data-change': change,
            'data-mid': mid || undefined, 'aria-label': `${change ?? ''}${source} · ${name} ×${count}` })
      })
      const measured = index(inputTokens) && contextWindow > 0
      const ratio = measured ? Math.min(100, Math.round(inputTokens / contextWindow * 1000) / 10) : 0
      return box('tp-composition', box('tp-blocks', blocks.length ? blocks : !definitions &&
        (request.coverage === '完整' ? '无消息或工具定义' : '组成未确认')),
        box('tp-meta', definitions > 0 && button(`工具定义 ${definitions}`, () => jump(firstDefinition), { className: 'tp-definitions' }),
          measured && box('tp-usage-wrap',
            h('span', { className: 'tp-meter', 'aria-hidden': true }, h('span', { style: { width: `${ratio}%` } })),
            h('span', { className: 'tp-usage' }, `${inputTokens} / ${contextWindow} Token`))),
        previewItems.length > 0 && h(ContextOutline, { items: previewItems, jump }))
    }
    function partialComparison(request) {
      if (!request.verified) return request.coverage === '局部' && '局部'
      return box('tp-row tp-counts', h('span', null, '局部对照'),
        h('strong', null, `已确认新增 ${request.verified.added.length} 条`))
    }
    const labels = { user: '用户', assistant: '模型', system: '系统', developer: '开发者', tool: '工具', definition: '定义', unknown: '未知' }
    // Only an expanded block has a reader. IDs are immutable within a grant;
    // a changed revision cancels pending reads and a missing ID unmounts it.
    function parseDiffText(text) {
      if (typeof text !== 'string' || !text.startsWith('修改前\n')) return null
      const rest = text.slice(4)
      const split = rest.indexOf('\n\n修改后\n')
      if (split >= 0) return { before: rest.slice(0, split), after: rest.slice(split + 6) }
      if (rest.endsWith('\n\n已删除')) return { before: rest.slice(0, -5), after: null }
      return null
    }
    function highlightDiffPair(before, after) {
      if (after === null || before.includes('\n') || after.includes('\n') || before.length > 260 || after.length > 260) {
        return { beforeNode: before, afterNode: after }
      }
      const tokenize = s => s.match(/\d+(?:\.\d+)?|[A-Za-z_]+|\s+|./gu) ?? []
      const a = tokenize(before), b = tokenize(after), m = a.length, n = b.length
      if (m * n > 25000) return { beforeNode: before, afterNode: after }
      const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1))
      for (let i = m - 1; i >= 0; i--) {
        for (let j = n - 1; j >= 0; j--) {
          dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
        }
      }
      const beforeParts = [], afterParts = []
      const push = (list, text, changed) => {
        const last = list.at(-1)
        if (last && last.changed === changed) last.text += text
        else list.push({ text, changed })
      }
      let i = 0, j = 0
      while (i < m && j < n) {
        if (a[i] === b[j]) { push(beforeParts, a[i], false); push(afterParts, b[j], false); i++; j++ }
        else if (dp[i + 1][j] >= dp[i][j + 1]) { push(beforeParts, a[i++], true) }
        else { push(afterParts, b[j++], true) }
      }
      while (i < m) push(beforeParts, a[i++], true)
      while (j < n) push(afterParts, b[j++], true)
      return {
        beforeNode: h('span', null, beforeParts.map((p, k) => p.changed ? h('del', { key: k, className: 'tp-diff-hl' }, p.text) : p.text)),
        afterNode: h('span', null, afterParts.map((p, k) => p.changed ? h('ins', { key: k, className: 'tp-diff-hl' }, p.text) : p.text)),
      }
    }
    function Body({ body, readPage, definition, diff = false, label }) {
      const [pages, setPages] = useState([]), [target, load] = useState(0)
      const [query, search] = useState(''), [raw, setRaw] = useState(false)
      const [failed, fail] = useState(false), [hit, choose] = useState(0)
      const [finding, setFinding] = useState(false)
      const page = pages.length, { id, masked, truncated } = body
      useLayoutEffect(() => {
        if (page > target || page >= body.pages) return
        const abort = new AbortController()
        async function read() {
          try {
            const value = await readPage({ id, page }, abort.signal)
            const text = checkPage(body, page, value)
            if (!abort.signal.aborted) setPages(prev => [...prev, text])
          } catch { if (!abort.signal.aborted) fail(true) }
        }
        fail(false); read()
        return () => abort.abort()
      }, [id, page, target, readPage])
      const text = pages.join(''), more = page < body.pages
      let contents = text
      if (query) {
        let pos = -1
        for (let i = 0; i <= hit; i++) {
          pos = text.indexOf(query, pos < 0 ? 0 : pos + query.length)
          if (pos < 0) break
        }
        if (pos >= 0) contents = h('span', null, text.slice(0, pos), h('mark', null, query), text.slice(pos + query.length))
      }
      const region = useRef(null)
      useLayoutEffect(() => {
        const target = region.current.querySelector('mark'), pane = region.current.closest('.tp-evidence')
        const head = pane?.querySelector('.tp-reader-head')?.offsetHeight ?? 0
        if (target && pane) pane.scrollTop += target.getBoundingClientRect().top - pane.getBoundingClientRect().top - head - 24
      }, [query, hit, page])
      let schema
      if (definition && !more && !truncated && !query) {
        try { schema = JSON.parse(text) } catch { /* show the screened text verbatim */ }
      }
      const parsedDiff = diff && !more && !query ? parseDiffText(text) : null
      const diffView = parsedDiff && highlightDiffPair(parsedDiff.before, parsedDiff.after)
      const showSearch = finding || !!query || body.pages > 1 || text.length > 120
      const hasBar = !!label || showSearch || schema || masked || truncated || body.quoted || text.length > 0
      return h('section', { ref: region, className: 'tp-body' },
        hasBar && box(showSearch ? 'tp-row tp-find' : 'tp-row tp-find tp-find-slim',
          label && h('span', { className: 'tp-body-label' }, label),
          showSearch ? h('input', { type: 'search', placeholder: '查找本项', 'aria-label': '查找本项', maxLength: 128,
            value: query, autoFocus: finding && !query, onChange: e => { search(e.target.value); choose(0); if (e.target.value) load(body.pages - 1) } }) :
            button('查找', () => setFinding(true), { className: 'tp-find-toggle' }),
          query && button(typeof contents === 'string' ? hit ? '回到首处' : more ? '查找中' : '未找到' : '下一处',
            () => choose(typeof contents === 'string' ? 0 : hit + 1)),
          schema && button(raw ? '描述与参数' : '原始定义', () => setRaw(!raw)),
          masked && h('span', { className: 'tp-tag' }, '局部遮盖'),
          truncated && h('span', { className: 'tp-tag' }, '已截断'),
          body.quoted && h('span', { className: 'tp-tag' }, '含近期引用 · 局部可见')),
        schema && !raw ? box('tp-quote', typeof schema.description === 'string' && h('p', null, schema.description),
          schema.parameters !== undefined && h('div', null, bold('参数约束'), '\n', JSON.stringify(schema.parameters, null, 2))) :
          parsedDiff ? box('tp-quote tp-diff',
            box('tp-diff-block tp-diff-before', h('span', { className: 'tp-diff-label' }, '− 修改前'), box('tp-diff-text', diffView.beforeNode)),
            parsedDiff.after === null ? box('tp-diff-block tp-diff-before', h('span', { className: 'tp-diff-label' }, '已删除')) :
              box('tp-diff-block tp-diff-after', h('span', { className: 'tp-diff-label' }, '+ 修改后'), box('tp-diff-text', diffView.afterNode))) :
          box('tp-quote', text ? contents : page ? '空内容' : !failed && '读取中…'),
        failed ? '正文不可用' : more && button(`继续阅读 · ${page}/${body.pages}`, () => load(page), { disabled: page <= target }))
    }
    function bodyView(body, readPage, definition = false, diff = false, label) {
      return h(Body, { key: body.id, body, readPage, definition, diff, label })
    }
    function RequestDetail({ request, past, select, readPage, jump, compare, special }) {
      const { parts } = request, delta = compare && request.delta
      const partialCompare = compare && !delta && !!request.verified
      const changes = special ?? (compare ? partChanges(request) : new Map())
      const bySeq = new Map(past.map(item => [item.seq, item]))
      const previous = bySeq.get(`R${delta?.from}`)?.request
      const [active, setActive] = useState(jump), tools = useRef(null), keptRef = useRef(null), chosen = useRef(null)
      useLayoutEffect(() => { setActive(jump) }, [jump])
      useLayoutEffect(() => {
        if (!chosen.current) return
        if (parts[active]?.role === 'definition' && tools.current) tools.current.open = true
        const collapsed = delta ? changes.get(parts[active]?.id) === '沿用' : partialCompare && !changes.get(parts[active]?.id)
        if (collapsed && keptRef.current) keptRef.current.open = true
        const pane = chosen.current.closest('.tp-evidence')
        const head = pane?.querySelector('.tp-reader-head')?.offsetHeight ?? 0
        if (pane) pane.scrollTop += chosen.current.getBoundingClientRect().top - pane.getBoundingClientRect().top - head - 12
      }, [active])
      function part(p, i, extraCount = 1) {
        const item = bySeq.get(p.seq), change = changes.get(p.id) ?? '', open = i === active
        const definition = p.role === 'definition'
        const roleTag = p.compact ? '摘要' : definition ? '定义' : labels[p.role]
        const toolCalls = !open && p.role === 'assistant' && item?.text ? parseToolCalls(item.text) : []
        const title = p.compact ? '应用 · 压缩摘要' : definition ? (p.name ?? '名称不可见') :
          toolCalls.length ? '模型工具调用' : p.source
        return h('div', { key: i, ref: open ? chosen : null, className: 'tp-part', 'data-role': p.role, 'data-source': p.source, 'data-change': change, 'data-focused': open && jump === i },
          h('details', { open }, h('summary', { onClick: e => { e.preventDefault(); setActive(open ? undefined : i) } },
            h('span', { className: 'tp-role-pill', 'data-kind': p.role, 'data-source': p.source }, roleTag),
            change && h('strong', { className: 'tp-change-pill' }, change),
            h('span', { className: 'tp-part-title' }, title, extraCount > 1 && h('span', { className: 'tp-env-count' }, `×${extraCount}`))),
          open && (p.body ? bodyView(p.body, readPage, definition) : item?.text ? payload(item, true) : '正文不可用')),
          item && button(`定位交接 [${p.seq}]`, () => select(p.seq), { className: 'tp-part-loc' }),
          !open && (toolCalls.length ? box('tp-quote tp-call-preview', formatToolCallSummary(toolCalls)) :
            item?.text && payload(item, true)), item?.error && bold(item.error))
      }
      const messages = [], kept = [], definitions = []
      const appendGrouped = (target, list) => {
        for (let idx = 0; idx < list.length; idx++) {
          const { p, i } = list[idx]
          if (p.source === '运行上下文' && !changes.get(p.id) && !p.body && i !== active) {
            let count = 1
            while (idx + 1 < list.length && list[idx + 1].p.source === '运行上下文' &&
                !changes.get(list[idx + 1].p.id) && !list[idx + 1].p.body && list[idx + 1].i !== active) {
              idx++; count++
            }
            target.push(part(p, i, count))
          } else target.push(part(p, i))
        }
      }
      const keptRaw = [], msgRaw = []
      parts.forEach((p, i) => {
        if (p.role === 'definition') definitions.push(part(p, i))
        else if (delta && changes.get(p.id) === '沿用') keptRaw.push({ p, i })
        else if (partialCompare && !changes.get(p.id)) keptRaw.push({ p, i })
        else msgRaw.push({ p, i })
      })
      appendGrouped(kept, keptRaw)
      appendGrouped(messages, msgRaw)
      const keptLabel = delta ? `沿用 · ${keptRaw.length} 项` : `较早输入（未标新增）· ${keptRaw.length} 项`
      return box('tp-parts', !parts.length && (request.coverage === '完整' ? '输入为空' : '组成未确认'),
        kept.length > 0 && h('details', { ref: keptRef, className: 'tp-kept-group' }, h('summary', null, keptLabel), kept),
        messages,
        definitions.length > 0 && h('details', { ref: tools, className: 'tp-tools' }, h('summary', null, `工具定义 · ${definitions.length}`), definitions),
        previous?.parts.filter(p => changes.get(p.id) === '移除').map((p, i) => part(p, `old${i}`)),
        delta && delta.omitted.map(seq => button(`未纳入 · 工具返回 [${seq}]`, () => select(seq), { key: seq })))
    }
    function Resources({ resources, openResource, selected }) {
      const area = useRef(null), focused = useRef(null)
      const last = resources[0].history.at(-1)
      useLayoutEffect(() => {
        const pane = area.current, owner = focused.current && resourceAt(resources, focused.current)
        const target = owner && pane.querySelector(`[data-resource="${owner.id}"]`)
        if (!target) { pane.scrollTop = 0; return }
        // The focused temporary button may have merged into an earlier one.
        if (document.activeElement !== target) target.focus({ preventScroll: true })
        const bounds = pane.getBoundingClientRect(), item = target.getBoundingClientRect()
        if (item.top < bounds.top) pane.scrollTop += item.top - bounds.top
        else if (item.bottom > bounds.bottom) pane.scrollTop += item.bottom - bounds.bottom
      }, [last.row.seq, last.index, last.item.id])
      return h(Fade, { area, className: 'tp-resources', vertical: true }, box('tp-stack', resources.map(({ id, history }) => {
        const { item, row, index } = history.at(-1)
        const calls = new Set(history.map(e => e.row.call)).size
        return button(h('span', { className: 'tp-resource-row' },
          h('span', { className: 'tp-resource-name', title: objectName(item) }, objectName(item)),
          h('span', { className: 'tp-action' }, icon(statusIcons[item.state]),
            h('span', { className: 'tp-action-text' }, activityLabel(item, row), item.partial && ' · 局部'),
            calls > 1 && h('span', { className: 'tp-op-count' }, `×${calls}`))),
        () => openResource(row.seq, index), { key: id, className: 'tp-resource', 'aria-pressed': selected === id, 'data-resource': id,
          onFocus: () => { focused.current = { seq: row.seq, index, resource: item.id } },
          onBlur: () => queueMicrotask(() => { if (!area.current?.contains(document.activeElement)) focused.current = null }),
          'data-recent': row.seq === last.row.seq, 'data-op': item.op, 'data-state': item.state })
      })))
    }
    function CallStrip({ calls, inspect }) {
      const strip = useRef(null)
      const tail = calls.at(-1)
      useLayoutEffect(() => {
        const el = strip.current
        if (!el) return
        const pinEnd = () => { el.scrollLeft = el.scrollWidth }
        pinEnd()
        const observer = new ResizeObserver(pinEnd)
        observer.observe(el)
        if (el.firstElementChild) observer.observe(el.firstElementChild)
        return () => observer.disconnect()
      }, [calls.length, tail?.call, tail?.mark])
      return h(Fade, { area: strip, className: 'tp-call-strip' }, box('tp-call-inner',
        calls.length > 4 && h('span', { className: 'tp-call-more' }, `+${calls.length - 4}`),
        calls.slice(-4).map(c => button(box('tp-row', icon(c.mark), h('span', null, `#${c.call} ${c.name}`)),
          () => inspect(c.seq), { key: c.call, className: 'tp-call-chip', 'data-mark': c.mark }))))
    }
    function Scene({ row, frame, current, tick, inspect, openResource, selected, past }) {
      const { from, to = 'app', mark } = current
      const { prompt, answer, tool, assembled, latest } = frame
      const transfer = handoff(row)
      const request = assembled?.request
      const assembling = !!request && row?.seq === assembled.seq
      const call = latest.findLastIndex(item => item.seq === assembled?.seq)
      const output = answer && latest.lastIndexOf(answer) > call ? answer : null
      const returned = tool && tool.kind !== 'tool_request'
      const operation = returned ? latest.find(item => item.seq === tool.requestSeq) : tool
      const pending = new Set(), calls = [], callMap = new Map()
      for (const item of latest) {
        if (item.kind === 'tool_request') {
          pending.add(item.seq)
          const entry = { call: item.call, name: item.read?.alias ?? item.name ?? `#${item.call}`, mark: 'request', seq: item.seq }
          callMap.set(item.call, entry)
          calls.push(entry)
        }
        if (item.requestSeq !== undefined) pending.delete(item.requestSeq)
        if (item.kind.startsWith('tool_result_') && callMap.has(item.call)) {
          const entry = callMap.get(item.call)
          entry.mark = action(item).mark
          entry.seq = item.seq
        }
      }
      function roleCue(role) {
        if (role === 'space' && transfer) return transfer === 'space' ? '已访问' : '已变更'
        if (!from) return null
        if (role === from) return mark === 'request' ? '提出请求' : mark === 'fail' ? '返回失败' :
          from === 'user' ? '发起提问' : from === 'app' ? '组装输入' : from === 'tool' ? '返回结果' : '输出回复'
        if (role === to) return mark === 'request' ? '接收请求' : mark === 'fail' ? '收到错误' :
          to === 'model' ? '接收输入' : '收拢'
        return null
      }
      function node(role, body, label) {
        const lit = !!(from && (role === from || role === to) || transfer && (role === 'space' || role === 'tool'))
        const cue = lit ? roleCue(role) : null
        return h('div', { className: 'tp-node', 'data-role': role, 'data-lit': lit },
          box('tp-cap', icon(role), bold(roles[role]), label && h('span', { className: 'tp-cap-meta' }, label),
            cue && h('span', { className: 'tp-role-cue', 'data-mark': role === 'space' && transfer ? 'ok' : mark }, cue)), body)
      }
      function preview(item) {
        if (!item) return null
        const asking = item.kind === 'tool_request'
        return button(box('tp-preview', asking && bold(`${action(item).title}${item.name ? ` · ${item.name}` : ''}`),
          item.schedule ? box('tp-file', icon('file'), '课程安排表') : payload(item, false, true)),
        () => inspect(item.seq), { className: 'tp-peek', 'data-kind': item.kind })
      }
      const dispatch = box('tp-dispatch',
        box('tp-dispatch-head', bold('任务调度'),
          pending.size > 0 ? h('span', { className: 'tp-pending-badge' }, `${pending.size} 项待返回`) :
          calls.length > 0 ? h('span', { className: 'tp-dispatch-stat' }, `调用 ${calls.length} 次`) :
          request && h('span', { className: 'tp-dispatch-stat' }, `主请求 #${request.id}`)),
        calls.length > 0 ? h(CallStrip, { calls, inspect }) :
        box('tp-dispatch-body',
          from ? box('tp-direction', roles[from], ' → ', roles[to]) : h('span', { className: 'tp-dispatch-idle' }, current.title ?? current.label)))
      const context = box('tp-context', !request ? box('tp-row tp-context-idle', icon('stack'), bold('模型上下文')) :
        button(box('tp-request-body', box('tp-row', icon('stack'), bold(`模型上下文 ${request.id}`), icon('next')),
          partialComparison(request), request.delta && box('tp-row tp-counts', bold(`新增 ${request.delta.added.length}`),
            h('span', null, `移除 ${request.delta.removed.length}`), request.delta.changed.length > 0 && h('span', null, `变化 ${request.delta.changed.length}`))),
        () => inspect(assembled.seq), { className: 'tp-request-card', 'aria-current': assembling }),
        request && summary(request, i => inspect(assembled.seq, i), past))
      const status = tool && action(tool)
      const observed = tool && box('tp-operation',
        operation && button(box('tp-action', icon('request'), h('span', null, action(operation).title,
          (operation.read || operation.name) && ` · ${operation.read?.alias ?? operation.name}`)),
          () => inspect(operation.seq), { className: 'tp-invoke' }),
        returned && button(box('tp-preview', box('tp-action', icon(status.mark), bold(status.title)), payload(tool, false, true)),
          () => inspect(tool.seq), { className: 'tp-result', 'data-mark': status.mark }))
      const resource = frame.resources.length ? h(Resources, { resources: frame.resources, openResource, selected }) :
        returned && (tool.read || tool.schedule) ? box('tp-paper',
          box('tp-action', icon('file'), bold(tool.read?.alias ?? '课程安排表')),
          box('tp-action', icon(status.mark), tool.error ?? status.title)) :
        box('tp-empty-space', icon('file'))
      const auxiliary = row?.kind === 'compaction_summary' && row.auxiliary
      const model = auxiliary ? box('tp-action', icon('stack'), '压缩摘要') :
        output ? preview(output) : assembling && box('tp-action tp-waiting', icon('wait'), '等待返回')
      return h('div', { className: 'tp-scene', 'data-active': !!(from || transfer) },
        node('user', preview(prompt)), node('app', box('tp-slot', dispatch, context)),
        node('model', model, !auxiliary && call >= 0 && `#${request.id}${request.model ? ` · ${request.model}` : ''}`),
        box('tp-barrier', h('span', { className: 'tp-barrier-pill' }, icon('lock', '职责隔离'),
          h('span', { className: 'tp-barrier-text' }, '职责隔离 · 模型不直接接触文件'))),
        node('tool', observed), node('space', resource, frame.resources.length ? `${frame.resources.length} 项` : null), h(Wires, { from, to, mark, tick, transfer }))
    }
    function Compression({ compact, past, select, readPage, gaps }) {
      const { events, replaced, before, after, changes, superseded, missing } = compressionAt(past, compact)
      const [original, setOriginal] = useState(null)
      const originals = new Map(replaced?.originals?.map(item => [item.seq, item]))
      const rows = new Map(past.map(item => [item.seq, item]))
      return box('tp-compression', box('tp-row', bold(`压缩 ${compact}`), events.map(event =>
        button(action(event).title, () => select(event.seq), { key: event.seq }))),
        !replaced ? events.some(e => e.kind === 'compaction_prune') ? '仅裁剪' : '未确认替换' :
          box('tp-parts', before ? button(`压缩前 · 请求 ${before.id}`, () => select(`R${before.id}`)) : '压缩前请求不可用',
            h('details', null, h('summary', null, `被替换原文 · ${replaced.shadowed.length} 项`),
              replaced.shadowed.map(seq => {
                const source = originals.get(seq), item = rows.get(seq), body = source?.body ?? item?.body
                return h('div', { key: seq }, button(`[${seq}] ${labels[source?.role] ?? (item && action(item).title) ?? '不可用'}`,
                  () => setOriginal(original === seq ? null : seq), { disabled: !body }),
                replaced.omitted.includes(seq) && ' 摘要生成时略过', body && original === seq && bodyView(body, readPage))
              })),
            replaced.cut && '生成摘要时另有工具裁剪', bold('实际替换消息 · 应用'),
            replaced.body ? bodyView(replaced.body, readPage) : '正文不可用',
            after ? box('tp-parts', button(`压缩后 · 请求 ${after.id}`, () => select(`R${after.id}`)),
              !after.parts.some(p => p.compact === compact) && '未确认带入这份摘要',
              h(RequestDetail, { request: after, special: changes, past, select, readPage })) :
              superseded ? '再次替换前未见主请求' : gaps || missing ? '后续请求未确认' : '等待后续主请求'))
    }
    function ResourceDetail({ resource, inspect, select, readPage, windowed }) {
      const [choice, choose] = useState(null), selected = useRef(null)
      const { history } = resource
      const key = entry => `${entry.row.seq}:${entry.index}`
      const active = choice ?? key(resource.entry)
      useLayoutEffect(() => {
        const item = selected.current, pane = item?.closest('.tp-evidence')
        const head = pane?.querySelector('.tp-reader-head')?.offsetHeight ?? 0
        if (pane && item.previousElementSibling) pane.scrollTop += item.getBoundingClientRect().top - pane.getBoundingClientRect().top - head - 10
      }, [active])
      return box('tp-parts tp-resource-detail', windowed && '仅显示窗口内的记录',
        choice && !history.some(entry => key(entry) === choice) && '所选记录不可用',
        history.slice().reverse().map(entry => {
          const { item, row } = entry, open = key(entry) === active
          const asking = row.kind === 'tool_request'
          const change = ['edit', 'patch', 'write', 'create', 'delete', 'move'].includes(item.op)
          return h('details', { key: key(entry), open, ref: open ? selected : null },
            h('summary', { onClick: e => { e.preventDefault(); choose(open ? false : key(entry)) } },
              `#${row.call} · ${activityLabel(item, row)}`, item.partial && ' · 局部'),
            open && box('tp-parts', bold(objectName(item)),
              box('tp-row tp-meta-tags',
                item.offset && h('span', { className: 'tp-range-tag' }, `起始行 ${item.offset}`),
                item.limit && h('span', { className: 'tp-range-tag' }, asking ? `最多 ${item.limit} 行` : `共 ${item.limit} 行`),
                button(asking ? '查看工具请求' : '查看工具返回', () => inspect(row.seq)),
                button(`定位交接 [${row.seq}]`, () => select(row.seq))),
              item.body ? box('tp-parts', bodyView(item.body, readPage, false, change, change ? '变更片段' : '获准内容')) :
                asking ? item.state === 'unknown' ? '未见返回' : '此时仅见请求' : change ? '无可核实的差异' : '正文不可用'))
        }))
    }
    function Reader({ row, assembled, reading, past, select, readPage, inspect, gaps, openResource, windowed, large, enlarge, onClose }) {
      const [mode, choose] = useState(row.compact ? 'compact' : 'input')
      const { request } = row, comparison = request?.delta ?? request?.verified
      const options = [...new Set(past.map(item => item.compact).filter(Boolean))]
      const [choice, pick] = useState(null)
      const compact = options.includes(choice) ? choice : row.compact ?? options.at(-1)
      const compare = mode === 'compare' && !!comparison
      const resource = !!reading.resource
      const heading = resource ? '工作空间 · 操作记录' : request ? `模型上下文 ${request.id}` : action(row).title
      return h(Fade, { className: 'tp-evidence', vertical: true }, h('aside', { 'aria-label': resource ? '工作空间' : '模型上下文', 'data-zoom': large },
        box('tp-reader-head',
          box('tp-row tp-reader-top',
            box('tp-row tp-reader-title', icon(resource ? 'space' : request ? 'stack' : action(row).mark), bold(heading)),
            request && partialComparison(request),
            box('tp-row tp-reader-actions',
              button(large ? '还原字号' : '放大正文', () => enlarge(!large), { className: 'tp-zoom-btn', 'aria-pressed': large }),
              button(box('tp-row', icon('close'), h('span', null, '收起')), onClose,
                { className: 'tp-close-btn', 'aria-label': '关闭阅读区', title: '关闭阅读区 (Esc)' }))),
          (assembled || request || compact) && box('tp-row tp-reader-tabs',
            resource && button('操作记录', () => {}, { 'aria-pressed': true }),
            assembled && button('本次输入', () => request ? choose('input') : inspect(assembled.seq),
              { 'aria-pressed': !!request && mode === 'input' }),
            request && button('与上次对比', () => choose('compare'), { disabled: !comparison, 'aria-pressed': compare }),
            compact && button('压缩对照', () => choose('compact'), { 'aria-pressed': mode === 'compact' }),
            mode === 'compact' && options.length > 1 && h('select', { 'aria-label': '选择压缩操作', value: compact,
              onChange: e => pick(Number(e.target.value)) }, options.map(id => h('option', { key: id, value: id }, `压缩 ${id}`))))),
        box('tp-reader-content',
          mode === 'compact' && compact ? h(Compression, { key: compact, compact, past, select, readPage, gaps }) :
            resource ? h(ResourceDetail, { resource: row, inspect, select, readPage, windowed }) :
            request ? box('tp-parts-wrap', compare && button(`上次 · 请求 ${comparison.from}`, () => select(`R${comparison.from}`), { className: 'tp-jump-prev' }),
              h(RequestDetail, { request, past, select, readPage, compare, jump: reading.request === request.id ? reading.jump : undefined })) :
              box('tp-parts', row.name && bold(row.name), row.requestSeq !== undefined && button(`工具请求 [${row.requestSeq}]`, () => inspect(row.requestSeq)),
                row.activities?.map((item, index) => button(`${objectName(item)} · ${activityLabel(item, row)}`,
                  () => openResource(row.seq, index, true), { key: index })),
                row.body ? bodyView(row.body, readPage) : row.text || row.error || row.read ? payload(row, true) : '正文不可用'))))
    }
    function Board({ view, stop, revision, resumed, readPage, interrupted }) {
      const [{ fixed, reading }, setNavigation] = useState({ fixed: null, reading: null })
      const [replay, repeat] = useState(0)
      const [large, enlarge] = useState(false)
      const expanded = !!reading
      const { gaps, stopped } = view
      const records = useMemo(() => timeline(view).filter(r => !['step_started', 'step_ended', 'next_step'].includes(r.kind)), [view])
      const [cursor, setCursor] = useState(() => playback(records, null, performance.now(), resumed))
      const liveIndex = cursor ? records.findIndex(r => r.seq === cursor.seq) : -1
      const { index, row, added } = fixed ? position({ records }, fixed) :
        { index: liveIndex, row: records[liveIndex], added: 0 }
      const backlog = fixed ? added : records.length - 1 - liveIndex
      useLayoutEffect(() => {
        if (fixed) return
        const next = playback(records, cursor, performance.now(), stopped || gaps.length > 0)
        if (next !== cursor) { setCursor(next); return }
        if (backlog > 0) {
          let timer
          function advance() {
            const now = performance.now()
            if (now < cursor.until) timer = setTimeout(advance, Math.ceil(cursor.until - now))
            else setCursor(playback(records, cursor, now))
          }
          advance()
          return () => clearTimeout(timer)
        }
      }, [records, fixed, cursor, backlog, stopped, gaps.length])
      const current = fixed && !row ? { mark: 'gap', title: view.windowed ? '已移出回看窗口' : '记录不可用' } : action(row)
      const past = useMemo(() => row ? through(records, index) : [], [records, index, row])
      const frame = useMemo(() => focus(past), [past])
      const detail = readingAt(reading, frame, past)
      const waiting = interrupted && !view.requests?.length ? '切换期间未观察，等待下一次请求' : '等待模型请求'
      const canPlay = !!current.from && !stopped && !gaps.length
      const tick = `${row?.seq}-${replay}`
      const boardRef = useRef(null), wasExpanded = useRef(false)
      const selected = useRef(null), viewport = useRef(null), locate = useRef(false), moveFocus = useRef(false)
      function move(event) { setNavigation(state => navigate(state, event, records)) }
      function select(seq) {
        locate.current = true
        move({ type: 'seek', seq })
      }
      const step = delta => {
        const next = records[index + (delta < 0 && !row ? 0 : delta)]
        if (next) select(next.seq)
      }
      const toggle = () => move({ type: 'toggle' })
      const inspect = (seq, jump) => move({ type: 'read', seq, jump, turn: frame.turn, at: frame.assembled?.seq })
      const openResource = (seq, index, exact) => move({ type: 'resource', seq, index, exact })
      const follow = () => {
        locate.current = true
        setCursor(playback(records, null, performance.now(), true))
        move({ type: 'live' })
      }
      const play = () => { if (canPlay) { select(row.seq); repeat(n => n + 1) } }
      useLayoutEffect(() => {
        if (wasExpanded.current && !expanded && boardRef.current && document.activeElement === document.body) {
          boardRef.current.focus({ preventScroll: true })
        }
        wasExpanded.current = expanded
      }, [expanded])
      // Only a teacher action moves the vertical viewport. Never scroll a host ancestor.
      useLayoutEffect(() => {
        if (!locate.current) return
        locate.current = false
        const area = viewport.current
        const target = current.from && area.querySelector(`[data-role=${current.from}]`)
        area.scrollTop = target ? target.getBoundingClientRect().top - area.getBoundingClientRect().top + area.scrollTop - 12 : 0
        if (moveFocus.current) selected.current?.focus({ preventScroll: true })
        moveFocus.current = false
      }, [fixed, expanded, cursor])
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
          escape: expanded ? toggle : fixed ? follow : undefined }[event.key.toLowerCase()]
        if (!action) return
        if (event.key.startsWith('Arrow') && event.target.closest('.tp-history')) moveFocus.current = true
        event.preventDefault(); event.stopPropagation(); action()
      }
      function control(name, label, fn, disabled, props) {
        const { title = label, ...rest } = props ?? {}
        return button(icon(name), fn, { 'aria-label': label, title, disabled, ...rest })
      }
      const toggleLabel = reading?.resource ? '收起工作空间详情' : expanded ? '收起模型上下文' : '展开模型上下文'
      return h('section', { ref: boardRef, className: 'tp-board', tabIndex: 0, 'aria-label': '课堂示教', onKeyDown: key,
        'data-fixed': !!fixed, 'data-motion': canPlay, 'data-mark': current.mark, 'data-expanded': expanded,
        'data-position': row?.seq, 'data-backlog': backlog, 'data-revision': revision },
        box('tp-head',
          box('tp-meta-bar',
            box('tp-source', h(Icon, { size: 15 }), '实测', !records.length && !stopped && !gaps.length && '已连接'),
            fixed ? box('tp-row tp-fixed', icon('pin'), '回放') : !stopped && box('tp-live', h('span', { className: 'tp-live-dot', 'aria-hidden': true }), backlog ? `待播 ${backlog}` : '实时'),
            stopped && icon('stop', '已停止接收'), view.windowed && icon('gap', '较早记录已移出'),
            row && frame.turn !== undefined && h('span', { className: 'tp-turn-pill' }, `第 ${frame.turn} 轮`),
            (gaps.length > 0 || (fixed && !row)) && box('tp-gap', icon('gap', gaps.join('、') || '记录缺失'))),
          box('tp-banner',
            box('tp-focal-glyph', icon(current.mark, current.label)),
            h('h2', { className: 'tp-row', 'aria-live': 'polite' },
              !row && !fixed && interrupted ? waiting : current.title ?? current.label,
              row?.call && h('span', { className: 'tp-call-num' }, `#${row.call}`),
              row?.missingPendingResult && icon('gap', '缺少返回')),
            current.from && box('tp-route', roles[current.from], ' → ', roles[current.to ?? 'app']),
            button(box('tp-row', icon('view'), h('span', { className: 'tp-toggle-text' }, toggleLabel)), toggle,
              { className: 'tp-toggle-btn', 'aria-label': toggleLabel, title: `${toggleLabel} (E)`, disabled: !row && !expanded, 'aria-expanded': expanded })),
          button(box('tp-row', icon('stop'), '撤销授权'), stop, { className: 'tp-stop' })),
        box('tp-main', h(Fade, { className: 'tp-scroll', area: viewport, vertical: true },
          h(Scene, { row: past.at(-1), current, tick, frame, inspect, openResource, selected: reading?.resource && detail?.id, past })), expanded &&
          (detail ? h(Reader, { key: reading.resource ? `file:${reading.seq}:${reading.index}:${reading.exact}` : `${detail.seq}:${reading.jump ?? ''}`,
            row: detail, assembled: frame.assembled, reading, past, select, readPage, inspect, openResource, windowed: view.windowed,
            gaps: !!gaps.length || stopped, large, enlarge, onClose: toggle }) :
            box('tp-evidence', reading.resource || fixed && !row || gaps.length || stopped ? '记录不可用' : waiting))),
        box('tp-foot', h(Fade, { className: 'tp-strip' }, h('div', { className: 'tp-history' },
          past.map(item => {
            const { mark, title, label } = action(item)
            const boundary = item.kind === 'turn_started' || item.kind === 'turn_ended'
            return button(box('tp-row', icon(mark, label), title, item.call && ` #${item.call}`),
              () => row.seq === item.seq && canPlay ? play() : select(item.seq),
              { key: item.seq, ref: row.seq === item.seq ? selected : null, 'aria-pressed': row.seq === item.seq,
                'data-mark': mark, 'data-boundary': boundary || undefined })
          }))), box('tp-row tp-controls',
          box('tp-transport',
            control('back', '上一条', () => step(-1), index < 1, { title: '上一条 (←)' }),
            control('pause', '暂停', () => select(row.seq), !row || !!fixed, { title: '暂停' }),
            control('next', '下一条', () => step(1), !records[index + 1], { title: '下一条 (→)' }),
            control('replay', '重播动作', play, !canPlay, { title: '重播动作 (R)' })),
          button(box('tp-row', icon('latest'), '返回实时', added > 0 && h('span', { className: 'tp-unread-pill' }, `+${added}`)), follow,
            { className: 'tp-return-live', 'data-attention': !!(fixed || backlog > 0), disabled: !fixed && !backlog, title: '返回实时 (L)' }))))
    }

    const entryStyle = `
.tp-entry{display:flex;color:var(--dsw-alias-label-primary);font-size:13px}
.tp-entry button{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:4px 10px;color:inherit;background:transparent;cursor:pointer;font:inherit}
.tp-entry button.tp-guide{width:100%;border-radius:20px;text-align:start;padding:12px 16px}
.tp-entry button:hover,.tp-entry button:focus-visible{border-color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,currentColor 6%,transparent)}
.tp-entry .tp-card{display:flex;align-items:center;gap:12px}`
    const style = `
.tp-class{container:teaching / size;height:100%;width:100%;min-height:0;overflow:auto;overscroll-behavior:contain;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);--accent:var(--dsw-alias-brand-primary);--line:var(--dsw-alias-border-l1);--tint:color-mix(in srgb,var(--accent) 9%,transparent);line-height:1.45;overflow-wrap:anywhere}
.tp-class *{box-sizing:border-box;min-width:0}
.tp-class :is(h2,h3,p){margin:0;line-height:1.35}.tp-class h2{font-size:1.3em}.tp-class h3{font-size:1.08em}
.tp-class button{font:inherit;font-size:.9em;line-height:1.4;padding:.36em .62em;cursor:pointer;border:1px solid var(--line);border-radius:8px;color:inherit;background:var(--dsw-alias-bg-base);max-width:100%;transition:background .15s ease,border-color .15s ease,color .15s ease,box-shadow .15s ease}
.tp-class button:hover:not(:disabled),.tp-class button[aria-pressed=true],.tp-class button.tp-primary:not(:disabled){background:var(--tint);border-color:var(--accent)}
.tp-class :focus-visible{outline:2px solid var(--accent);outline-offset:-2px}.tp-class button:disabled{opacity:.48;cursor:default}
.tp-class :is(.tp-setup,.tp-board){font-size:clamp(13.5px,min(1.08cqi + 7px,1.32cqb + 3px),26px);--pad:clamp(6px,1.1cqi,16px)}
.tp-class .tp-setup{margin:auto;max-width:600px;padding:clamp(14px,2.4cqi,28px);display:grid;gap:1em}
.tp-class .tp-setup-head{display:flex;align-items:center;justify-content:space-between;gap:.6em;flex-wrap:wrap}
.tp-class .tp-setup-status{padding:.24em .65em;border-radius:999px;background:#fef3c7;color:#92400e;border:1px solid #f59e0b;font-size:.86em}
.tp-class .tp-choice{display:grid;gap:.75em;padding:1.15em;border-radius:14px;border:1px solid var(--line);background:color-mix(in srgb,var(--dsw-alias-bg-base) 96%,#e2e8f0);box-shadow:0 4px 14px #0f172a0d}
.tp-class .tp-scope-tags{display:flex;flex-wrap:wrap;gap:.42em}
.tp-class .tp-scope-tag{font-size:.82em;font-weight:600;padding:.22em .62em;border-radius:999px;background:var(--tint);color:var(--accent);border:1px solid color-mix(in srgb,var(--accent) 28%,transparent)}
.tp-class .tp-boundary-note{font-size:.88em;opacity:.82}
.tp-class button.tp-primary{justify-self:start;padding:.55em 1.25em;font-weight:650;font-size:.96em;background:var(--accent);color:#fff;border-color:var(--accent);box-shadow:0 2px 8px color-mix(in srgb,var(--accent) 30%,transparent)}
.tp-class button.tp-primary:hover:not(:disabled){background:color-mix(in srgb,var(--accent) 88%,#000);border-color:color-mix(in srgb,var(--accent) 88%,#000);color:#fff}
.tp-class :is(.tp-row,.tp-cap,.tp-source,.tp-boundary>div){display:flex;align-items:center;gap:.42em;flex-wrap:wrap}
.tp-class svg{flex:none;display:block}
.tp-class .tp-boundary{display:grid;grid-template-columns:3fr 7fr;max-width:22em;border:1.5px solid var(--line);border-radius:10px;overflow:hidden;box-shadow:0 2px 6px #0f172a0a}
.tp-class .tp-boundary>div{justify-content:center;padding:.72em .5em;gap:.45em}
.tp-class .tp-unfiltered{background:#fffbeb;color:#b45309;border-right:1.5px dashed #f59e0b}
.tp-class .tp-filtered{background:#ecfdf5;color:#047857}
.tp-class .tp-board{height:100%;display:flex;flex-direction:column;gap:.45em;padding:var(--pad);font-family:'HarmonyOS Sans SC','Source Han Sans SC','Noto Sans SC','PingFang SC','Microsoft YaHei',sans-serif;color:#0f172a;background:#ebf1f8;--line:#cfd9e6;--accent:#1d4ed8;--tint:#e1ebff;--ink:#1e293b;--ink-bg:#ffffff;--ink-soft:#f1f5f9;--ink-ring:rgba(30,41,59,.14);--dsw-alias-bg-base:#fff;color-scheme:light;font-variant-numeric:tabular-nums;position:relative}
.tp-class .tp-board[data-fixed=true]{box-shadow:inset 0 0 0 3px #d97706}
.tp-class .tp-board[data-fixed=true] .tp-scene{border-color:#d97706;background-color:#fffdf8}
.tp-class [data-mark=request]{--ink:#1d4ed8;--ink-bg:#eff6ff;--ink-soft:#dbeafe;--ink-ring:rgba(37,99,235,.2)}
.tp-class [data-mark=ok]{--ink:#047857;--ink-bg:#ecfdf5;--ink-soft:#d1fae5;--ink-ring:rgba(5,150,105,.22)}
.tp-class [data-mark=fail]{--ink:#b91c1c;--ink-bg:#fef2f2;--ink-soft:#fee2e2;--ink-ring:rgba(220,38,38,.22)}
.tp-class [data-mark=gap],.tp-class [data-mark=cancel]{--ink:#b45309;--ink-bg:#fff7ed;--ink-soft:#ffedd5;--ink-ring:rgba(234,88,12,.18)}
.tp-class :is(.tp-head,.tp-foot,.tp-evidence,.tp-node,.tp-scene){background:#fff;border:1px solid var(--line);border-radius:11px;box-shadow:0 2px 6px #0f172a0b,0 6px 14px #33415508}
.tp-class :is(.tp-head,.tp-foot){flex:none}
.tp-class .tp-head{position:relative;overflow:hidden;display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-rows:2.1em 2.85em;padding-top:4px;border-color:color-mix(in srgb,var(--ink) 32%,var(--line));white-space:nowrap}
.tp-class .tp-head::before{content:'';position:absolute;top:0;left:0;right:0;height:4px;background:var(--ink);z-index:2}
.tp-class .tp-board[data-mark=request] .tp-head::before{background:repeating-linear-gradient(90deg,#2563eb 0 11px,#dbeafe 11px 17px)}
.tp-class .tp-board[data-mark=fail] .tp-head::before{background:repeating-linear-gradient(-45deg,#dc2626 0 7px,#fca5a5 7px 14px)}
.tp-class .tp-meta-bar{grid-column:1;grid-row:1;display:flex;align-items:center;gap:.4em;padding:0 .55em;background:#f8fafc;border-bottom:1px solid #e2e8f0;font-size:.85em;overflow:hidden}
.tp-class .tp-meta-bar>*{flex:none}
.tp-class .tp-source{background:#1e293b;color:#f8fafc;font-size:.9em;font-weight:700;border-radius:5px;padding:.18em .5em;flex-wrap:nowrap;letter-spacing:.02em}
.tp-class .tp-live{display:inline-flex;align-items:center;gap:.32em;color:#047857;background:#ecfdf5;border:1px solid #a7f3d0;padding:.14em .5em;border-radius:999px;font-weight:650;font-size:.92em}
.tp-class .tp-live-dot{width:7px;height:7px;border-radius:50%;background:#059669;flex:none}
.tp-class .tp-fixed{color:#92400e;background:#fef3c7;border:1px solid #f59e0b;padding:.14em .52em;border-radius:999px;font-size:.92em;font-weight:700;gap:.22em;flex-wrap:nowrap}
.tp-class .tp-fixed svg{fill:#fbbf24}
.tp-class .tp-turn-pill{color:#475569;background:#edf2f7;padding:.14em .46em;border-radius:5px;font-weight:600;font-size:.92em}
.tp-class .tp-gap{display:inline-flex;align-items:center;gap:.25em;color:#b91c1c;font-weight:650}
.tp-class button.tp-stop{grid-column:2;grid-row:1;align-self:stretch;border-radius:0;border:0;border-left:1px solid #e2e8f0;border-bottom:1px solid #e2e8f0;background:#f8fafc;color:#991b1b;padding:0 .65em;font-size:.84em;font-weight:600}
.tp-class button.tp-stop:hover:not(:disabled){background:#b91c1c;border-color:#b91c1c;color:#fff}
.tp-class .tp-banner{grid-column:1 / -1;grid-row:2;display:flex;align-items:center;gap:.5em;padding:0 .6em;background:var(--ink-bg);color:var(--ink);flex-wrap:nowrap;overflow:hidden;transition:background .18s ease}
.tp-class .tp-focal-glyph{width:2em;height:2em;border-radius:7px;display:grid;place-items:center;flex:none;background:var(--ink);color:#fff;border:1.5px solid var(--ink);box-shadow:0 2px 5px var(--ink-ring)}
.tp-class .tp-board[data-mark=request] .tp-focal-glyph{background:#fff;color:#1d4ed8;border-style:dashed;border-color:#2563eb}
.tp-class .tp-banner h2{font-size:1.18em;font-weight:700;gap:.32em;margin-right:auto;flex:1 1 auto;flex-wrap:nowrap;overflow:hidden;text-overflow:ellipsis;color:#0f172a}
.tp-class .tp-call-num{font-size:.82em;font-weight:700;padding:.08em .42em;border-radius:5px;background:var(--ink-soft);color:var(--ink);border:1px solid color-mix(in srgb,var(--ink) 28%,transparent)}
.tp-class .tp-route{flex:none;background:var(--ink);color:#fff;border-radius:6px;padding:.24em .68em;font-weight:650;font-size:.86em;letter-spacing:.02em;box-shadow:0 1px 4px var(--ink-ring)}
.tp-class button.tp-toggle-btn{flex:none;padding:.3em .65em;font-size:.86em;font-weight:650;background:#fff;border-color:#94a3b8;color:#0f172a}
.tp-class button.tp-toggle-btn .tp-row{flex-wrap:nowrap;gap:.35em}
.tp-class button.tp-toggle-btn[aria-expanded=true]{background:#1e293b;border-color:#1e293b;color:#fff}
.tp-class .tp-head .tp-row{flex-wrap:nowrap}
.tp-class .tp-fade{--direction:to right;--left:0px;--right:0px;mask-image:linear-gradient(var(--direction),transparent,#000 var(--left),#000 calc(100% - var(--right)),transparent);overscroll-behavior:contain}
.tp-class .tp-before{--left:1.65em}.tp-class .tp-after{--right:2em}.tp-class .tp-fade[data-vertical=true]{--direction:to bottom}
.tp-class .tp-main{flex:1;min-height:10em;display:flex;flex-direction:column;gap:.5em}
.tp-class .tp-scroll{flex:1;overflow:auto;container:cutaway / inline-size;overflow-anchor:none}
.tp-class .tp-scene{height:100%;min-height:31em;position:relative;display:grid;grid-template-columns:minmax(0,1fr) 2.2em minmax(0,1fr);grid-template-areas:'user . model' '. . .' 'app app app' '. . wall' 'tool . space';grid-template-rows:minmax(0,1.05fr) 1.9em minmax(0,1.28fr) 2.1em minmax(0,1.05fr);padding:.65em;background:radial-gradient(#cbd5e1 1px,transparent 1px) 0 0/20px 20px,#f8fafd}
.tp-class .tp-node{--cap:#dce4ee;--fg:#0f172a;display:grid;grid-template-rows:2.15em minmax(0,1fr);align-items:center;border:1.5px solid #b8c6d8;min-height:0;overflow:hidden;text-align:center;transition:opacity .22s ease,border-color .18s ease,box-shadow .22s ease}
.tp-class .tp-node[data-role=user]{grid-area:user}
.tp-class .tp-node[data-role=app]{grid-area:app;--cap:#0f172a;--fg:#f8fafc;border-color:#475569;box-shadow:0 6px 18px #0f172a18}
.tp-class .tp-node[data-role=model]{grid-area:model;--cap:#1e3a8a;--fg:#eff6ff;background:#f5f8ff;border-color:#b8c7e8}
.tp-class .tp-node[data-role=tool]{grid-area:tool;--cap:#115e59;--fg:#f0fdfa;background:#fafdfd}
.tp-class .tp-node[data-role=space]{grid-area:space;container:space / inline-size;--cap:#334155;--fg:#f8fafc;background:#f8fafc}
.tp-class .tp-params{justify-content:center}
.tp-class .tp-cap{align-self:stretch;background:var(--cap);color:var(--fg);padding:0 .55em;gap:.35em;line-height:1.2;flex-wrap:nowrap;white-space:nowrap;font-size:.92em}
.tp-class .tp-cap strong{flex:none;letter-spacing:.01em}
.tp-class .tp-cap-meta{overflow:hidden;text-overflow:ellipsis;font-size:.86em;opacity:.88}
.tp-class .tp-role-cue{margin-inline-start:auto;flex:none;font-size:.76em;font-weight:700;padding:.12em .48em;border-radius:999px;background:#fff;color:#0f172a;border:1px solid #334155;line-height:1.25}
.tp-class .tp-role-cue[data-mark=request]{background:#dbeafe;color:#1e40af;border-color:#2563eb}
.tp-class .tp-role-cue[data-mark=ok]{background:#d1fae5;color:#065f46;border-color:#059669}
.tp-class .tp-role-cue[data-mark=fail]{background:#fee2e2;color:#991b1b;border-color:#dc2626}
.tp-class .tp-node[data-lit=true]{border-color:var(--ink);box-shadow:0 0 0 2.5px var(--ink),0 0 0 5.5px var(--ink-ring),0 8px 20px #0f172a18;z-index:2}
.tp-class .tp-board[data-mark=request] .tp-node[data-lit=true]{border-style:dashed}
.tp-class .tp-scene[data-active=true] .tp-node[data-lit=false]{opacity:.62}
.tp-class .tp-scene[data-active=true] .tp-node[data-lit=false]:is(:hover,:focus-within){opacity:1}
.tp-class .tp-node:is([data-role=tool],[data-role=space]):not(:has(.tp-result,.tp-paper,.tp-resource)){border-style:dashed;border-color:#bdcad8;--cap:#e2e8f0;--fg:#475569;background:#f8fafc99;box-shadow:none}
.tp-class .tp-barrier{grid-area:wall;display:grid;place-items:center;align-self:center;padding:.2em .45em;background:repeating-linear-gradient(-45deg,#e2e8f0 0 7px,#f1f5f9 7px 14px);border:1px solid #94a3b8;border-radius:7px;z-index:2}
.tp-class .tp-barrier-pill{display:inline-flex;align-items:center;gap:.35em;padding:.12em .55em;background:#fff;border:1px solid #64748b;border-radius:999px;color:#1e293b;font-size:.76em;font-weight:650;white-space:nowrap;box-shadow:0 1px 2px #0f172a12}
.tp-class .tp-barrier-text{display:none}
.tp-class :is(.tp-action,.tp-file,.tp-handoff){display:flex;align-items:center;justify-content:center;gap:.3em}
.tp-class :where(.tp-history button,.tp-node[data-lit=false]){--ink:#334155;--ink-bg:#f8fafc;--ink-soft:#e2e8f0;--ink-ring:rgba(51,65,85,.12)}
.tp-class .tp-slot{align-self:stretch;background:#eef3f9;padding:.42em;display:grid;grid-template-columns:34fr 66fr;grid-template-rows:minmax(0,1fr);gap:.42em;font-size:.94em}
.tp-class :is(.tp-dispatch,.tp-context){display:grid;align-content:center;gap:.32em;background:#fff;border:1px solid #d2dce9;border-radius:8px;overflow:hidden;padding:.38em .45em}
.tp-class .tp-dispatch{color:var(--ink);background:color-mix(in srgb,var(--ink-bg) 42%,#fff)}
.tp-class .tp-dispatch-head{display:flex;align-items:center;justify-content:space-between;gap:.35em;flex-wrap:nowrap}
.tp-class .tp-dispatch-head>strong{font-size:.82em;font-weight:700;color:#475569;letter-spacing:.02em;white-space:nowrap}
.tp-class .tp-dispatch-stat{font-size:.78em;font-weight:650;color:#475569;background:#eef3f9;padding:.06em .44em;border-radius:999px;white-space:nowrap}
.tp-class .tp-dispatch-idle{font-size:.82em;color:#64748b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tp-class .tp-pending-badge{font-size:.76em;font-weight:700;padding:.08em .42em;border-radius:999px;background:#fef3c7;color:#92400e;border:1px solid #f59e0b;white-space:nowrap}
.tp-class .tp-dispatch-body{display:flex;align-items:center;justify-content:center;gap:.35em;flex-wrap:nowrap;overflow:hidden}
.tp-class .tp-call-strip{overflow-x:auto;scrollbar-width:none}
.tp-class .tp-call-inner{display:inline-flex;align-items:center;gap:.26em;flex-wrap:nowrap;width:max-content;min-width:100%}
.tp-class .tp-call-more{font-size:.76em;font-weight:700;color:#64748b;flex:none}
.tp-class button.tp-call-chip{flex:none;max-width:11em;padding:.12em .42em;font-size:.78em;font-weight:650;border-radius:5px;background:#fff;border-color:#cbd5e1;color:#334155}
.tp-class button.tp-call-chip .tp-row{flex-wrap:nowrap;gap:.22em}
.tp-class button.tp-call-chip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tp-class button.tp-call-chip[data-mark=request]{border-style:dashed;border-color:#60a5fa;color:#1d4ed8;background:#eff6ff}
.tp-class button.tp-call-chip[data-mark=ok]{border-color:#34d399;color:#047857;background:#ecfdf5}
.tp-class button.tp-call-chip[data-mark=fail]{border-color:#f87171;color:#b91c1c;background:#fef2f2}
.tp-class .tp-handoff{font-size:.98em}.tp-class .tp-direction{font-size:.82em;font-weight:600;padding:.06em .42em;border-radius:5px;background:var(--ink-soft);color:var(--ink);white-space:nowrap}
.tp-class .tp-context{container:composition / inline-size;color:#1e3a8a;background:#f7faff;border-color:#b6cbee;align-content:stretch;grid-template-rows:auto minmax(0,1fr)}
.tp-class .tp-context-idle{justify-content:center;align-self:center;color:#475569}
.tp-class .tp-counts{margin-inline-start:auto;font-size:.88em;column-gap:.6em}.tp-class .tp-counts strong{color:#047857}
.tp-class .tp-params span{background:#e1ebff;color:#1e3a8a;border-radius:5px;padding:.12em .42em;white-space:normal;font-weight:600;font-size:.88em}
.tp-class :is(button.tp-peek,button.tp-result){position:relative;align-self:stretch;container-type:size;overflow:hidden;padding:.24em .42em;font-size:1em;font-weight:600;text-align:left}
.tp-class button.tp-peek{border:1px solid transparent;border-radius:7px;margin:.2em;background:color-mix(in srgb,#0f172a 2%,transparent);font-size:1.02em}
.tp-class button.tp-peek:hover:not(:disabled){background:#eff6ff;border-color:#93c5fd}
.tp-class :is(button.tp-peek,button.tp-result):has(.tp-after)::after{content:'';position:absolute;left:0;right:0;bottom:0;height:1.15em;pointer-events:none;background:radial-gradient(circle 1.6px at calc(50% - 7px) 52%,color-mix(in srgb,currentColor 55%,transparent) 99%,transparent),radial-gradient(circle 1.6px at 50% 52%,color-mix(in srgb,currentColor 55%,transparent) 99%,transparent),radial-gradient(circle 1.6px at calc(50% + 7px) 52%,color-mix(in srgb,currentColor 55%,transparent) 99%,transparent),linear-gradient(to bottom,transparent,color-mix(in srgb,var(--ink-bg) 88%,#fff) 84%)}
.tp-class .tp-preview{display:grid;gap:.24em;align-content:center;justify-items:start;text-align:left;width:100%}
.tp-class .tp-preview>strong{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.tp-class .tp-result .tp-action{justify-content:start}
.tp-class .tp-preview .tp-excerpt[data-vertical=true]{white-space:pre-wrap;line-height:1.45;max-height:calc(100cqh - .5em);text-wrap:pretty}
.tp-class .tp-result .tp-preview .tp-excerpt[data-vertical=true],.tp-class .tp-preview>strong+.tp-excerpt[data-vertical=true]{max-height:calc(100cqh - 2.25em)}
.tp-class .tp-excerpt[data-vertical=true] span,.tp-class .tp-quote{overflow-wrap:anywhere;max-width:100%}
.tp-class .tp-node[data-role=model] .tp-excerpt{text-align:left;font-size:1.04em;color:#172554}
.tp-class .tp-waiting{color:#1d4ed8;font-weight:650}
.tp-class .tp-empty-space{display:grid;place-items:center;height:100%;color:#94a3b8;opacity:.55}
.tp-class .tp-empty-space svg{width:2.1em;height:2.1em}
.tp-class .tp-request-body,.tp-class .tp-parts{display:grid;gap:.35em;text-align:start;width:100%}
.tp-class .tp-operation{align-self:stretch;padding:.32em;display:grid;gap:.26em;overflow:hidden;align-content:start}
.tp-class .tp-operation:has(.tp-result){grid-template-rows:1.75em minmax(0,1fr);align-content:stretch}
.tp-class button.tp-invoke{padding:.12em .38em;background:#f1f5f9;border-color:#cbd5e1;font-size:.86em;border-radius:6px}
.tp-class .tp-operation:not(:has(.tp-result)) button.tp-invoke{border-style:dashed;background:#f8fafc;color:#64748b}
.tp-class .tp-invoke .tp-action{white-space:nowrap;justify-content:start}
.tp-class .tp-invoke span{overflow:hidden;text-overflow:ellipsis}
.tp-class button.tp-result{color:var(--ink);background:var(--ink-bg);border-color:color-mix(in srgb,var(--ink) 45%,var(--line));border-inline-start:4px solid var(--ink);border-radius:7px}
.tp-class button.tp-request-card{background:#e6efff;border:1px solid #93b4f0;padding:.28em .48em;font-size:.96em;border-radius:7px}
.tp-class button.tp-request-card:hover:not(:disabled){background:#dbeafe;border-color:#2563eb}
.tp-class button.tp-request-card[aria-current=true]{border-color:#1d4ed8;box-shadow:0 0 0 1.5px #1d4ed840}
.tp-class .tp-request-body{display:flex;align-items:center;flex-wrap:wrap;justify-content:space-between;gap:.15em .45em}
.tp-class .tp-request-body .tp-row{gap:.28em}.tp-class .tp-request-body .tp-counts{margin:0;column-gap:.45em}
.tp-class .tp-paper{margin:.4em;background:#f8fafc;border:1px solid var(--line);border-radius:6px;padding:.42em;display:grid;gap:.2em}
.tp-class .tp-resources{align-self:stretch;min-height:0;overflow-x:hidden;overflow-y:auto;scrollbar-width:thin;overflow-anchor:none;background:#eef3f9}
.tp-class .tp-resources .tp-stack{display:grid;gap:.28em;padding:.32em}
.tp-class button.tp-resource{display:grid;width:100%;padding:.2em .4em;border:1px solid #d5dfec;border-inline-start:3.5px solid #94a3b8;border-radius:6px;text-align:start;background:#fff}
.tp-class .tp-resource-row{display:grid;gap:.12em;width:100%;align-items:center}
.tp-class button.tp-resource[aria-pressed=true]{background:#eff6ff;border-color:#2563eb;box-shadow:0 0 0 1px #2563eb}
.tp-class .tp-resource-name{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:650;font-size:.9em;color:#0f172a}
.tp-class .tp-resource .tp-action{justify-content:start;gap:.24em;color:#475569;font-size:.82em}
.tp-class .tp-action-text{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tp-class .tp-op-count{flex:none;font-size:.84em;font-weight:700;padding:.02em .36em;border-radius:999px;background:#e2e8f0;color:#334155}
.tp-class .tp-resource[data-state=pending]{border-inline-start-color:#2563eb}.tp-class .tp-resource[data-state=pending] .tp-action{color:#1d4ed8}
.tp-class .tp-resource[data-state=ok]{border-inline-start-color:#059669}.tp-class .tp-resource[data-state=ok] .tp-action{color:#047857}
.tp-class .tp-resource:is([data-state=missing],[data-state=failed],[data-state=denied]){border-inline-start-color:#dc2626}
.tp-class .tp-resource:is([data-state=missing],[data-state=failed],[data-state=denied]) .tp-action{color:#b91c1c}
.tp-class .tp-resource[data-recent=true]{background:#f8fbff}.tp-class .tp-resource[data-recent=true] .tp-action{font-weight:700}
.tp-class .tp-resource[data-recent=true] .tp-action::after{content:'';margin-inline-start:auto;border-block:.28em solid transparent;border-inline-start:.38em solid currentColor}
.tp-class .tp-cut{display:inline-block;width:1.4em;height:.5em;margin-inline-start:.35em;vertical-align:middle;background:radial-gradient(circle 1.5px at 22% 55%,currentColor 99%,transparent),radial-gradient(circle 1.5px at 50% 55%,currentColor 99%,transparent),radial-gradient(circle 1.5px at 78% 55%,currentColor 99%,transparent);opacity:.55}
.tp-class .tp-composition{display:grid;grid-template-rows:auto auto minmax(0,1fr);align-content:start;gap:.34em;min-height:0;overflow:hidden}
.tp-class :is(.tp-blocks,.tp-meta){display:flex;align-items:center;gap:.26em}
.tp-class .tp-blocks button{padding:.28em .18em;border-radius:6px;font-size:.84em}
.tp-class button.tp-block-more{flex:0 0 auto;padding:.28em .38em;color:#64748b;background:#f1f5f9}
.tp-class button.tp-context-block{flex:1;color:#334155;background:#e2e8f0;border-color:#cbd5e1;font-weight:650;white-space:nowrap}
.tp-class .tp-context-block[data-kind=user]{color:#1e3a8a;background:#dbeafe;border-color:#bfdbfe}
.tp-class .tp-context-block[data-kind=assistant]{color:#3730a3;background:#e0e7ff;border-color:#c7d2fe}
.tp-class .tp-context-block[data-kind=tool]{color:#065f46;background:#d1fae5;border-color:#a7f3d0}
.tp-class .tp-context-block[data-source=运行上下文]{color:#155e75;background:#cffafe;border-color:#a5f3fc}
.tp-class .tp-context-block[data-source=压缩摘要]{color:#6b21a8;background:#f3e8ff;border-color:#e9d5ff}
.tp-class .tp-context-block[data-change=新增]{border-color:#047857;box-shadow:inset 0 -2px 0 #059669}
.tp-class .tp-context-block[data-change=变化]{border-color:#b45309;box-shadow:inset 0 -2px 0 #d97706}
.tp-class .tp-ctx-outline{min-height:0;overflow-x:hidden;overflow-y:auto;scrollbar-width:thin;border-top:1px dashed #cbd5e1;padding-top:.26em}
.tp-class .tp-ctx-list{display:grid;gap:.2em}
.tp-class button.tp-ctx-item{width:100%;padding:.2em .38em;border-radius:6px;border-color:#dbe5f2;background:#fff;text-align:left;font-size:.82em;color:#334155}
.tp-class button.tp-ctx-item:hover:not(:disabled){background:#eff6ff;border-color:#93c5fd}
.tp-class button.tp-ctx-item[data-change=新增]{background:#f0fdf7;border-color:#6ee7b7;border-inline-start:3px solid #059669}
.tp-class button.tp-ctx-item[data-change=变化]{background:#fffbeb;border-color:#fcd34d;border-inline-start:3px solid #d97706}
.tp-class .tp-ctx-row{display:flex;align-items:center;gap:.3em;flex-wrap:nowrap;overflow:hidden}
.tp-class .tp-ctx-row .tp-role-pill{flex:none;font-size:.84em;padding:.04em .36em}
.tp-class .tp-ctx-badge{flex:none;font-size:.78em;font-weight:700;padding:.02em .3em;border-radius:4px;background:#047857;color:#fff}
.tp-class .tp-ctx-badge[data-change=变化]{background:#b45309}
.tp-class .tp-ctx-text{flex:1 1 auto;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#1e293b}
.tp-class button.tp-ctx-gap{width:100%;padding:.14em .38em;border-style:dashed;border-color:#cbd5e1;background:#f8fafc;color:#64748b;font-size:.76em;text-align:center}
.tp-class .tp-meta:not(:empty){justify-content:space-between;color:#475569;gap:.4em;flex-wrap:wrap}
.tp-class button.tp-definitions{padding:.14em .5em;white-space:nowrap;font-size:.84em;font-weight:600;background:#fff;border-color:#93c5fd;color:#1e40af}
.tp-class .tp-usage-wrap{display:inline-flex;align-items:center;gap:.4em;margin-inline-start:auto}
.tp-class .tp-meter{width:3.4em;height:6px;border-radius:999px;background:#dbeafe;overflow:hidden;flex:none}
.tp-class .tp-meter>span{display:block;height:100%;background:#1d4ed8;border-radius:999px}
.tp-class .tp-usage{font-size:.82em;font-weight:600;white-space:nowrap}
@container composition (max-width:22em){.tp-class .tp-context-block small,.tp-class .tp-meter{display:none}}
@container composition (max-width:19em){.tp-class .tp-context-block[data-mid=true]{display:none}}
@container composition (max-width:15em){.tp-class .tp-meta{gap:.2em}.tp-class .tp-blocks{gap:.14em}.tp-class .tp-blocks button{font-size:.8em;padding:.22em .1em}}
.tp-class .tp-fragment{display:grid;grid-template-columns:minmax(0,1fr);text-align:left;padding:.22em .35em;border-block:1px solid color-mix(in srgb,currentColor 16%,transparent);width:100%}
.tp-class .tp-excerpt{white-space:nowrap;overflow:hidden;text-align:left;width:100%}.tp-class .tp-excerpt span{display:inline-block}
.tp-class .tp-evidence{flex:none;overflow-x:hidden;overflow-y:auto;height:39%;border-top:4px solid var(--ink);scrollbar-gutter:stable}
.tp-class .tp-evidence aside{display:grid;align-content:start;gap:.5em;padding:0 0 .65em}
.tp-class .tp-evidence aside[data-zoom=true] :is(.tp-quote,.tp-resource-detail details>.tp-parts>strong){font-size:1.38em}
.tp-class .tp-reader-head{position:sticky;top:0;z-index:5;background:#fff;display:grid;gap:.38em;padding:.52em .7em .46em;border-bottom:1px solid #e2e8f0}
.tp-class .tp-reader-top{justify-content:space-between;gap:.45em}
.tp-class .tp-reader-title{color:#0f172a;font-size:1.02em;gap:.35em}
.tp-class .tp-reader-actions{margin-inline-start:auto;gap:.3em;flex-wrap:nowrap}
.tp-class .tp-reader-actions button{padding:.22em .52em;font-size:.84em;font-weight:600}
.tp-class button.tp-close-btn .tp-row{flex-wrap:nowrap;gap:.24em}
.tp-class .tp-reader-tabs{background:#eef3f9;padding:.2em;border-radius:8px;gap:.2em;width:fit-content;max-width:100%}
.tp-class .tp-reader-tabs button{border:0;background:transparent;padding:.22em .6em;border-radius:6px;font-size:.86em;font-weight:600;color:#475569}
.tp-class .tp-reader-tabs button[aria-pressed=true]{background:#fff;color:#0f172a;box-shadow:0 1px 3px #0f172a18}
.tp-class .tp-reader-tabs select{font:inherit;font-size:.84em;padding:.18em .4em;border-radius:6px;border:1px solid var(--line);background:#fff;color:#0f172a}
.tp-class .tp-reader-content{display:grid;gap:.45em;padding:0 .7em}
.tp-class button.tp-jump-prev{justify-self:start;font-size:.84em;padding:.22em .55em;margin-bottom:.2em;background:#f8fafc}
.tp-class .tp-parts{display:grid;gap:.18em;text-align:start;width:100%}
.tp-class .tp-parts summary{cursor:pointer;padding:.3em .42em;background:transparent;color:#334155;border-radius:5px;display:flex;align-items:center;gap:.38em;flex-wrap:wrap;font-size:.9em;font-weight:600}
.tp-class .tp-parts summary:hover{background:#f1f5f9}
.tp-class .tp-parts summary::-webkit-details-marker{color:#64748b}
.tp-class .tp-role-pill{display:inline-flex;align-items:center;padding:.06em .44em;border-radius:4px;font-size:.8em;font-weight:700;background:#e2e8f0;color:#334155}
.tp-class .tp-role-pill[data-kind=user]{background:#dbeafe;color:#1e3a8a}
.tp-class .tp-role-pill[data-kind=assistant]{background:#e0e7ff;color:#3730a3}
.tp-class .tp-role-pill[data-kind=tool]{background:#d1fae5;color:#065f46}
.tp-class .tp-role-pill[data-kind=definition]{background:#e0f2fe;color:#0369a1}
.tp-class .tp-role-pill[data-source=运行上下文]{background:#cffafe;color:#155e75}
.tp-class .tp-role-pill[data-source=压缩摘要]{background:#f3e8ff;color:#6b21a8}
.tp-class .tp-change-pill{font-size:.78em;padding:.05em .4em;border-radius:4px;background:#047857;color:#fff}
.tp-class .tp-part[data-change=移除] .tp-change-pill{background:#be123c}
.tp-class .tp-part[data-change=变化] .tp-change-pill{background:#b45309}
.tp-class .tp-part-title{color:#1e293b;display:inline-flex;align-items:center;gap:.32em}
.tp-class .tp-env-count{font-size:.8em;font-weight:700;padding:.04em .38em;border-radius:999px;background:#cffafe;color:#155e75}
.tp-class .tp-call-preview{color:#3730a3;font-size:.92em;border-left-color:#818cf8;background:#f5f7ff;border-radius:0 5px 5px 0}
.tp-class .tp-range-tag{font-size:.82em;font-weight:600;padding:.14em .48em;border-radius:5px;background:#eef3f9;color:#334155;border:1px solid #d5dfec}
.tp-class .tp-diff{display:grid;gap:.36em;padding:0;border-left:0}
.tp-class .tp-diff-block{display:grid;gap:.16em;padding:.34em .52em;border-radius:6px;border-left:3.5px solid #94a3b8}
.tp-class .tp-diff-before{background:#fef2f2;border-left-color:#dc2626;color:#7f1d1d}
.tp-class .tp-diff-after{background:#ecfdf5;border-left-color:#059669;color:#065f46}
.tp-class .tp-diff-label{font-size:.8em;font-weight:700;letter-spacing:.02em;opacity:.88}
.tp-class .tp-diff-text{color:#0f172a;white-space:pre-wrap;overflow-wrap:anywhere}
.tp-class del.tp-diff-hl{text-decoration:none;background:#fecaca;color:#991b1b;padding:0 2px;border-radius:3px;font-weight:700}
.tp-class ins.tp-diff-hl{text-decoration:none;background:#a7f3d0;color:#065f46;padding:0 2px;border-radius:3px;font-weight:700}
.tp-class .tp-part{position:relative;padding:.3em .42em;border-bottom:1px solid #e6edf5;border-left:3px solid #94a3b8;border-radius:0 5px 5px 0;background:transparent;display:grid;gap:.2em}
.tp-class .tp-part:has(.tp-part-loc)>details>summary{padding-right:7.2em}
.tp-class button.tp-part-loc{position:absolute;top:.3em;right:.35em;padding:.12em .44em;font-size:.78em;font-weight:600;color:#475569;background:#f8fafc;border-color:#d5dfec;border-radius:5px}
.tp-class button.tp-part-loc:hover:not(:disabled){color:#1d4ed8;border-color:#93c5fd;background:#eff6ff}
.tp-class .tp-part[data-change=新增]{border-left-color:#059669;background:#f0fdf7;color:#065f46}
.tp-class .tp-part[data-change=移除]{border-left-color:#be123c;background:#fff1f2;color:#881337}
.tp-class .tp-part[data-change=变化]{border-left-color:#d97706;background:#fffbeb}
.tp-class .tp-kept-group{border:1px dashed #cbd5e1;border-radius:7px;background:#f8fafc;overflow:hidden;margin-bottom:.15em}
.tp-class .tp-kept-group>summary{background:#f1f5f9;color:#475569;font-size:.86em;padding:.32em .55em}
.tp-class .tp-kept-group>.tp-part{background:#fff}
.tp-class .tp-body{display:grid;gap:.26em;padding-top:.2em}
.tp-class .tp-find{background:#f8fafc;padding:.22em .34em;border:1px solid #dbe4ef;border-radius:6px;gap:.28em}
.tp-class .tp-find-slim{background:transparent;border:0;padding:0;gap:.38em}
.tp-class .tp-body-label{font-size:.86em;font-weight:650;color:#475569}
.tp-class button.tp-find-toggle{padding:.12em .42em;font-size:.78em;color:#475569;background:#f8fafc;border-color:#d5dfec}
.tp-class .tp-find input{flex:1 1 7em;color:inherit;background:#fff;border:1px solid var(--line);padding:.18em .4em;font:inherit;font-size:.85em;border-radius:4px}
.tp-class .tp-find button{padding:.16em .44em;font-size:.8em}
.tp-class .tp-tag{font-size:.76em;font-weight:600;padding:.1em .4em;border-radius:4px;background:#e2e8f0;color:#475569}
.tp-class .tp-evidence mark{color:#713f12;background:#fef08a;padding:0 2px;border-radius:2px}
.tp-class .tp-tools{margin-top:.15em}
.tp-class .tp-tools>summary{background:#eff6ff;color:#1e3a8a;border:1px solid #bfdbfe;font-weight:650;padding:.34em .55em}
.tp-class .tp-compression{display:grid;gap:.5em}.tp-class .tp-compression>.tp-row{color:#6b21a8}
.tp-class .tp-resource-detail details{border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;background:#fff}
.tp-class .tp-resource-detail details[open]>summary{background:#eff6ff;color:#1e3a8a;border-bottom:1px solid #dbeafe}
.tp-class .tp-resource-detail details>.tp-parts{padding:.48em .55em}
.tp-class .tp-evidence .tp-fragment{padding:.12em 0 0;border:0}
.tp-class .tp-quote{font-size:1.02em;line-height:1.48;white-space:pre-wrap;padding:.24em .48em;border-left:2.5px solid color-mix(in srgb,currentColor 45%,transparent);background:transparent}
.tp-class .tp-foot{display:grid;grid-template-rows:3.1em 2.35em;align-items:center;padding:.35em .55em;gap:.35em}
.tp-class .tp-controls{justify-content:space-between;gap:.45em;flex-wrap:nowrap;white-space:nowrap}
.tp-class .tp-transport{display:inline-flex;align-items:center;gap:.2em;padding:.15em;border-radius:8px;background:#f1f5f9;border:1px solid #dbe4ef}
.tp-class .tp-transport button{border-color:transparent;background:transparent;padding:.24em .42em;border-radius:6px}
.tp-class .tp-transport button:hover:not(:disabled){background:#fff;border-color:#cbd5e1}
.tp-class button.tp-return-live{font-weight:650;padding:.3em .65em;font-size:.88em}
.tp-class button.tp-return-live .tp-row{flex-wrap:nowrap;gap:.3em}
.tp-class button.tp-return-live[data-attention=true]{background:#fffbeb;border-color:#d97706;color:#92400e;box-shadow:0 1px 4px rgba(217,119,6,.18)}
.tp-class button.tp-return-live[data-attention=true]:hover:not(:disabled){background:#fef3c7;border-color:#b45309}
.tp-class .tp-unread-pill{display:inline-flex;align-items:center;padding:.04em .42em;border-radius:999px;background:#d97706;color:#fff;font-size:.84em;font-weight:700}
.tp-class .tp-strip{position:relative;overflow-x:auto;scrollbar-width:thin}
.tp-class .tp-history{display:flex;align-items:center;gap:.42em;width:max-content;min-width:100%;min-height:2.45em;padding:3px 2px 4px;background:linear-gradient(#cbd5e1,#cbd5e1) center/100% 2px no-repeat}
.tp-class .tp-history button{color:var(--ink);flex:none;padding:.28em .55em;font-size:.88em;border-width:1.5px;background:#fff}
.tp-class .tp-history button[data-mark=request]{border-style:dashed;border-color:#60a5fa}
.tp-class .tp-history button[data-mark=ok]{border-color:#34d399}
.tp-class .tp-history button[data-mark=fail]{border-color:#f87171}
.tp-class .tp-history button[data-boundary=true]{font-size:.8em;padding:.2em .44em;border-radius:999px;color:#64748b;background:#f8fafc;border-color:#cbd5e1}
.tp-class .tp-history button[aria-pressed=true]{font-weight:700;border-style:solid;border-color:var(--ink);background:var(--ink-bg);box-shadow:0 0 0 1.5px var(--ink)}
.tp-class [data-fixed=true] .tp-history button[aria-pressed=true]{background:#fffbeb;box-shadow:0 0 0 2px #d97706;border-color:#d97706;color:#92400e}
.tp-class .tp-wires{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;fill:#fff;stroke:#94a3b8;stroke-width:1.8}
.tp-class .tp-port{stroke-width:2;fill:#fff}
.tp-class .tp-rail,.tp-class .tp-glow,.tp-class .tp-tip,.tp-class .tp-break,.tp-class .tp-arrive,.tp-class .tp-origin{fill:none;stroke-linecap:round;stroke-linejoin:round}
.tp-class .tp-glow{stroke:var(--ink);stroke-width:11;opacity:.16}
.tp-class .tp-lit{stroke:var(--ink)}
.tp-class .tp-lit .tp-rail{stroke-width:3.2}
.tp-class .tp-lit .tp-port[data-port=sender]{fill:var(--ink-bg);stroke:var(--ink)}
.tp-class .tp-lit .tp-port[data-port=receiver]{fill:var(--ink);stroke:var(--ink)}
.tp-class .tp-tip{stroke-width:2.6}
.tp-class .tp-break{stroke-width:2.8}
.tp-class .tp-packet{offset-distance:100%;fill:var(--ink);stroke:#fff;stroke-width:1.8}
.tp-class [data-mark=request] .tp-lit .tp-rail{stroke-dasharray:8 6}
.tp-class [data-mark=request] .tp-lit .tp-packet{fill:#fff;stroke:var(--ink);stroke-width:3}
.tp-class [data-mark=fail] .tp-lit:not([data-mark=ok]) .tp-packet{offset-distance:29%}
.tp-class .tp-arrive,.tp-class .tp-origin{stroke-width:1.8}
@container cutaway (max-width:520px){
 .tp-class .tp-scene{grid-template-columns:minmax(0,1fr) 1.6em minmax(0,1fr);min-height:30em;padding:.45em;grid-template-rows:minmax(0,1fr) 1.9em minmax(0,1.45fr) 2em minmax(0,1fr)}
 .tp-class button.tp-peek{font-size:.96em;padding:.12em .2em;margin:.18em}
 .tp-class .tp-cap{font-size:.88em;padding:0 .32em;gap:.22em}
 .tp-class .tp-role-cue{display:none}
 .tp-class .tp-slot{gap:.25em;padding:.25em}
 .tp-class :is(.tp-dispatch,.tp-context){padding:.24em;gap:.2em}
 .tp-class .tp-handoff{flex-direction:column;font-size:.94em}.tp-class .tp-params{font-size:.88em;gap:.15em}
}
@container cutaway (min-width:840px){
 .tp-class .tp-scene{min-height:19em;grid-template-columns:minmax(0,1.06fr) 2.7em minmax(0,1.52fr) 2.7em minmax(0,1.05fr) 2.1em minmax(0,1.25fr);grid-template-rows:minmax(0,1fr) 2.2em minmax(0,1fr);grid-template-areas:'user . app . model model model' 'user . app . wall wall wall' 'user . app . tool . space'}
 .tp-class .tp-board[data-expanded=true] .tp-scene{min-height:17.5em}
 .tp-class .tp-slot{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr);gap:.34em}
 .tp-class .tp-dispatch{padding:.26em .42em;gap:.18em}
 .tp-class .tp-dispatch-body{justify-content:space-between}
 .tp-class .tp-barrier-text{display:inline}
}
@container cutaway (min-width:1120px){
 .tp-class .tp-scene{grid-template-columns:minmax(0,1.12fr) 3em minmax(0,1.62fr) 3em minmax(0,1.1fr) 2.3em minmax(0,1.35fr);padding:.75em}
}
@container space (min-width:340px){
 .tp-class .tp-resource-row{grid-template-columns:minmax(0,1fr) auto;gap:.45em}
 .tp-class .tp-resource .tp-action{justify-content:end;white-space:nowrap;flex:none}
 .tp-class .tp-resource[data-recent=true] .tp-action::after{margin-inline-start:.2em}
}
@container teaching (min-width:820px){
 .tp-class .tp-head{grid-template-columns:auto minmax(0,1fr) auto;grid-template-rows:2.95em}
 .tp-class .tp-meta-bar{grid-column:1;grid-row:1;border-bottom:0;border-right:1px solid #e2e8f0}
 .tp-class .tp-banner{grid-column:2;grid-row:1}
 .tp-class button.tp-stop{grid-column:3;grid-row:1;border-bottom:0}
}
@container teaching (max-width:1159px){
 .tp-class .tp-main:has(.tp-evidence) .tp-slot{font-size:.88em;gap:.25em;padding:.28em}
 .tp-class .tp-main:has(.tp-evidence) .tp-ctx-outline{display:none}
}
@container teaching (max-width:520px){
 .tp-class .tp-toggle-text{display:none}
 .tp-class .tp-meta-bar{font-size:.82em;gap:.3em;padding:0 .45em}
 .tp-class .tp-banner{gap:.35em;padding:0 .45em}
}
@container teaching (max-width:420px){
 .tp-class .tp-source svg,.tp-class button.tp-stop svg{display:none}
 .tp-class .tp-banner h2{font-size:1.04em}.tp-class .tp-route{padding:.18em .42em;font-size:.8em}
 .tp-class .tp-transport button{padding:.2em .32em}
}
@container teaching (min-width:640px){
 .tp-class .tp-foot{grid-template-columns:minmax(0,1fr) auto;grid-template-rows:3.1em}
}
@container teaching (min-width:1160px){
 .tp-class .tp-main{flex-direction:row}
 .tp-class .tp-evidence{width:clamp(360px,36%,480px);height:100%;border-top:1px solid var(--line);border-left:4px solid var(--ink);font-size:.92em}
}
@container teaching (min-width:740px){
 .tp-class[data-large=true] :is(.tp-board,.tp-setup){font-size:clamp(17px,min(1.35cqi,1.55cqb),30px)}
}
@media (prefers-reduced-motion:no-preference){
 .tp-class [data-motion=true] .tp-packet{animation:tp-travel .65s cubic-bezier(.3,0,.2,1) both}
 .tp-class [data-motion=true] .tp-origin{animation:tp-ring .48s ease-out both}
 .tp-class [data-motion=true] .tp-arrive{animation:tp-ring .48s .55s ease-out both}
 .tp-class [data-motion=true][data-mark=request] .tp-lit .tp-rail{animation:tp-dash 1.4s linear infinite}
 .tp-class .tp-part[data-focused=true]{animation:tp-flash .8s ease-out 1}
}
@keyframes tp-travel{from{offset-distance:0%}}
@keyframes tp-ring{0%{r:4px;opacity:1}90%{r:19px;opacity:.1}}
@keyframes tp-dash{to{stroke-dashoffset:-28}}
@keyframes tp-flash{0%{box-shadow:0 0 0 3px rgba(37,99,235,.45)}100%{box-shadow:0 0 0 0 transparent}}`
    return { inject: ['slots', 'connection', 'locale', 'sidebarRight', 'sidebarRightTabs'], apply }
  } })
})()
