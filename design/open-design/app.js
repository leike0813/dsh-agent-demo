/**
 * 智能体工作动态剖面 · 分层状态引擎、视觉引导与教学叙事动效渲染器
 *
 * 状态分层（规格书第 6、8 节）：
 * - auth: 授权状态、授权期号 (epoch)、会话 ID 与安全别名、已撤权会话黑名单
 * - observation: 观测健康度（live / interrupted）与缺口提示
 * - turn: 本轮任务状态（idle / active / ended / canceled）
 * - records: 当前授权期内的标准化事件序列（幂等去重）
 * - calls: 按 callNo 精确配对的调用索引（绝不按文件名或到达先后猜配）
 * - teacherView: 教师视角（follow / pinned、选中 seq、详情抽屉、未看新进展计数）
 *
 * 优先级：安全清空 > 证据修正 > 教师固定讲解 > 自动跟随
 */
(function () {
  'use strict';

  const {
    CLASSROOM_TOPIC,
    SAFE_SCOPE_LABEL,
    PRESET_PIPELINES,
    ANOMALY_FACTORIES
  } = window.DSH_SCENARIOS;

  /* ------------------------------------------------------------------------
     DOM 引用
     ------------------------------------------------------------------------ */
  const el = {
    projectionShell: document.getElementById('projectionShell'),
    sessionAlias: document.getElementById('sessionAlias'),
    sessionScope: document.getElementById('sessionScope'),
    modePill: document.getElementById('modePill'),
    modeIconWrap: document.getElementById('modeIconWrap'),
    modeLabel: document.getElementById('modeLabel'),
    turnBadge: document.getElementById('turnBadge'),
    turnLabel: document.getElementById('turnLabel'),

    btnToggleDetail: document.getElementById('btnToggleDetail'),
    btnToggleDetailText: document.getElementById('btnToggleDetailText'),
    btnReturnLatest: document.getElementById('btnReturnLatest'),
    unreadPill: document.getElementById('unreadPill'),
    btnStopClear: document.getElementById('btnStopClear'),

    focalBanner: document.getElementById('focalBanner'),
    focalGlyph: document.getElementById('focalGlyph'),
    focalRoutePill: document.getElementById('focalRoutePill'),
    routeFrom: document.getElementById('routeFrom'),
    routeArrowIcon: document.getElementById('routeArrowIcon'),
    routeTo: document.getElementById('routeTo'),
    focalKicker: document.getElementById('focalKicker'),
    pinBookmark: document.getElementById('pinBookmark'),
    focalTitle: document.getElementById('focalTitle'),
    focalVerdictCard: document.getElementById('focalVerdictCard'),
    focalVerdictEyebrow: document.getElementById('focalVerdictEyebrow'),
    focalVerdict: document.getElementById('focalVerdict'),

    workspaceBand: document.getElementById('workspaceBand'),
    cutawayStage: document.getElementById('cutawayStage'),
    stageAlertStrip: document.getElementById('stageAlertStrip'),
    stageAlertText: document.getElementById('stageAlertText'),
    stageAlertSub: document.getElementById('stageAlertSub'),
    handoffSvg: document.getElementById('handoffSvg'),

    nodeQuestioner: document.getElementById('nodeQuestioner'),
    nodeApp: document.getElementById('nodeApp'),
    nodeModel: document.getElementById('nodeModel'),
    nodeTool: document.getElementById('nodeTool'),
    nodeWorkspace: document.getElementById('nodeWorkspace'),
    toolWorkspaceFloor: document.getElementById('toolWorkspaceFloor'),
    toolRoleTag: document.getElementById('toolRoleTag'),
    workspaceFileChip: document.getElementById('workspaceFileChip'),
    workspaceFileLabel: document.getElementById('workspaceFileLabel'),
    workspaceFileSeal: document.getElementById('workspaceFileSeal'),

    badges: {
      questioner: document.getElementById('badgeQuestioner'),
      app: document.getElementById('badgeApp'),
      model: document.getElementById('badgeModel'),
      tool: document.getElementById('badgeTool'),
      workspace: document.getElementById('badgeWorkspace')
    },

    classroomTopicCard: document.getElementById('classroomTopicCard'),
    classroomTopicText: document.getElementById('classroomTopicText'),
    contextShelfCount: document.getElementById('contextShelfCount'),
    contextSlotList: document.getElementById('contextSlotList'),

    stageEmptyVeil: document.getElementById('stageEmptyVeil'),
    emptyCard: document.getElementById('emptyCard'),
    emptyCardTitle: document.getElementById('emptyCardTitle'),
    emptyCardBody: document.getElementById('emptyCardBody'),
    emptyCardMeta: document.getElementById('emptyCardMeta'),

    evidencePanel: document.getElementById('evidencePanel'),
    evidenceCallTitle: document.getElementById('evidenceCallTitle'),
    evidenceSubline: document.getElementById('evidenceSubline'),
    btnCloseEvidence: document.getElementById('btnCloseEvidence'),
    evidenceQuoteBox: document.getElementById('evidenceQuoteBox'),
    evidenceQuoteLabel: document.getElementById('evidenceQuoteLabel'),
    evidenceQuoteText: document.getElementById('evidenceQuoteText'),
    evidenceQuoteNote: document.getElementById('evidenceQuoteNote'),
    evidenceDiffSection: document.getElementById('evidenceDiffSection'),
    diffBeforeVal: document.getElementById('diffBeforeVal'),
    diffAfterVal: document.getElementById('diffAfterVal'),
    diffUnknownVal: document.getElementById('diffUnknownVal'),
    evidenceBoundaryNote: document.getElementById('evidenceBoundaryNote'),

    recordRail: document.getElementById('recordRail'),

    // Ports
    ports: {
      questionerRight: document.getElementById('portQuestionerRight'),
      appLeft: document.getElementById('portAppLeft'),
      appTopRight: document.getElementById('portAppTopRight'),
      appBottomRight: document.getElementById('portAppBottomRight'),
      modelLeft: document.getElementById('portModelLeft'),
      toolLeft: document.getElementById('portToolLeft'),
      toolRight: document.getElementById('portToolRight'),
      workspaceLeft: document.getElementById('portWorkspaceLeft')
    },

    // Reviewer Drawer Controls
    btnOpenReviewer: document.getElementById('btnOpenReviewer'),
    reviewerDrawer: document.getElementById('reviewerDrawer'),
    btnCloseReviewer: document.getElementById('btnCloseReviewer'),
    revViewportInfo: document.getElementById('revViewportInfo'),
    revQueueStatus: document.getElementById('revQueueStatus'),
    revDemoStatus: document.getElementById('revDemoStatus'),
    revLog: document.getElementById('revLog'),
    revAutoDemoA: document.getElementById('revAutoDemoA'),
    revAutoDemoB: document.getElementById('revAutoDemoB'),
    revReplayMotion: document.getElementById('revReplayMotion'),
    revStopDemo: document.getElementById('revStopDemo'),
    revLoadNoTool: document.getElementById('revLoadNoTool'),
    revLoadGroupA: document.getElementById('revLoadGroupA'),
    revLoadGroupB: document.getElementById('revLoadGroupB'),
    revStepNext: document.getElementById('revStepNext'),
    revBurstA: document.getElementById('revBurstA'),
    revInjectBFails: document.getElementById('revInjectBFails'),
    revEndNoResult: document.getElementById('revEndNoResult'),
    revOrphan: document.getElementById('revOrphan'),
    revDuplicate: document.getElementById('revDuplicate'),
    revParallel: document.getElementById('revParallel'),
    revConflict: document.getElementById('revConflict'),
    revCancelTurn: document.getElementById('revCancelTurn'),
    revDisconnect: document.getElementById('revDisconnect'),
    revRevokeLate: document.getElementById('revRevokeLate'),
    revToggleGray: document.getElementById('revToggleGray'),
    revToggleMotion: document.getElementById('revToggleMotion')
  };

  const ROLE_NAMES = {
    questioner: '提问者',
    app: '应用（DSH）',
    model: '模型',
    tool: '读取工具',
    workspace: '工作空间'
  };

  /* ------------------------------------------------------------------------
     统一功能图标 SVG 生成器（全部带 .od-icon，统一 2.2px 线宽）
     ------------------------------------------------------------------------ */
  function createIconSvg(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'od-icon');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    const paths = {
      request: [
        ['circle', { cx: '12', cy: '12', r: '8', 'stroke-dasharray': '5 4' }],
        ['path', { d: 'M12 8v4l2.5 2' }]
      ],
      success: [
        ['circle', { cx: '12', cy: '12', r: '9' }],
        ['path', { d: 'm8.5 12.5 2.5 2.5 4.8-5.5' }]
      ],
      failure: [
        ['polygon', { points: '7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2' }],
        ['line', { x1: '15', y1: '9', x2: '9', y2: '15' }],
        ['line', { x1: '9', y1: '9', x2: '15', y2: '15' }]
      ],
      warning: [
        ['path', { d: 'M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z' }],
        ['line', { x1: '12', y1: '9', x2: '12', y2: '13' }],
        ['line', { x1: '12', y1: '17', x2: '12.01', y2: '17' }]
      ],
      neutral: [
        ['rect', { x: '4', y: '4', width: '16', height: '16', rx: '2' }],
        ['path', { d: 'M8 10h8' }],
        ['path', { d: 'M8 14h5' }]
      ],
      idle: [
        ['rect', { x: '3', y: '4', width: '7', height: '16', rx: '1.5' }],
        ['rect', { x: '14', y: '4', width: '7', height: '7', rx: '1.5' }],
        ['rect', { x: '14', y: '14', width: '7', height: '6', rx: '1.5' }]
      ],
      pin: [
        ['path', { d: 'M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z' }]
      ],
      live: [
        ['circle', { cx: '12', cy: '12', r: '4', fill: 'currentColor' }],
        ['circle', { cx: '12', cy: '12', r: '9' }]
      ]
    };

    const defs = paths[name] || paths.neutral;
    defs.forEach(([tag, attrs]) => {
      const node = document.createElementNS(ns, tag);
      Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
      svg.appendChild(node);
    });
    return svg;
  }

  /* ------------------------------------------------------------------------
     动效与定时器运行时管理
     ------------------------------------------------------------------------ */
  let sessionCounter = 1;
  let pendingTimers = [];
  let autoDemoTimers = [];
  let autoDemoActiveName = '';
  let motionRafId = null;
  let layoutTrackRafId = null;
  let replayNonce = 0;
  let lastAnimatedStepKey = '';
  let lastRenderedRecordCount = 0;
  let lastRenderedUnread = 0;
  let lastRenderedDetailOpen = false;
  let lastRenderedFocalKey = '';

  function isMotionReduced() {
    return (
      document.body.classList.contains('is-reduced-motion') ||
      (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    );
  }

  function cancelActiveMotion() {
    if (motionRafId != null) {
      cancelAnimationFrame(motionRafId);
      motionRafId = null;
    }
    if (layoutTrackRafId != null) {
      cancelAnimationFrame(layoutTrackRafId);
      layoutTrackRafId = null;
    }
  }

  function clearPendingTimers() {
    pendingTimers.forEach((id) => clearTimeout(id));
    pendingTimers = [];
  }

  function stopAutoDemo(silent) {
    if (autoDemoTimers.length > 0 || autoDemoActiveName) {
      autoDemoTimers.forEach((id) => clearTimeout(id));
      autoDemoTimers = [];
      const prev = autoDemoActiveName;
      autoDemoActiveName = '';
      updateDemoButtonsUI();
      if (!silent && prev) {
        logReviewer(`已停止连续演示（${prev}）。`);
      }
    }
  }

  function updateDemoButtonsUI() {
    if (el.revStopDemo) {
      el.revStopDemo.disabled = !autoDemoActiveName;
    }
    if (el.revDemoStatus) {
      el.revDemoStatus.textContent = autoDemoActiveName
        ? `播放中：${autoDemoActiveName}`
        : '当前未在自动播放';
    }
  }

  function pulseCssClass(node, className, durationMs) {
    if (!node || isMotionReduced()) return;
    node.classList.remove(className);
    void node.offsetWidth;
    node.classList.add(className);
    const id = setTimeout(() => {
      node.classList.remove(className);
    }, durationMs || 600);
    pendingTimers.push(id);
  }

  /* ------------------------------------------------------------------------
     全局分层状态（单一事实源）
     ------------------------------------------------------------------------ */
  const state = {
    auth: {
      status: 'authorized', // 'authorized' | 'cleared' | 'revoked'
      epoch: 1,
      sessionId: 'sim-session-1',
      alias: '教学会话 · 01',
      scope: SAFE_SCOPE_LABEL,
      revokedSessions: new Set(),
      clearTitle: '',
      clearBody: '',
      clearMeta: ''
    },
    observation: {
      health: 'live', // 'live' | 'interrupted'
      stoppedReceiving: false,
      gapMessage: '',
      gapSub: ''
    },
    turn: {
      status: 'idle', // 'idle' | 'active' | 'ended' | 'canceled'
      endedSeq: null
    },
    records: [],
    calls: new Map(), // callNo -> { callNo, requestSeq, resultSeq, status }
    invalidatedCalls: new Map(), // callNo -> reason (证据修正高于固定)
    teacherView: {
      mode: 'follow', // 'follow' | 'pinned'
      selectedSeq: null,
      detailOpen: false,
      unreadCount: 0,
      latestHintNote: ''
    },
    simQueue: {
      pipelineId: null,
      items: [],
      cursor: 0
    },
    lastAuthorizedSessionSnapshot: null
  };

  function logReviewer(msg) {
    if (!el.revLog) return;
    const stamp = new Date().toTimeString().slice(0, 8);
    el.revLog.textContent = `[${stamp}] ${msg}\n` + el.revLog.textContent;
  }

  /* ------------------------------------------------------------------------
     安全会话启动与彻底清空（优先级最高）
     ------------------------------------------------------------------------ */
  function startAuthorizedSession(alias, pipelineId, opts) {
    const options = opts || {};
    if (!options.keepAutoDemo) {
      stopAutoDemo(true);
    }
    clearPendingTimers();
    cancelActiveMotion();

    if (state.auth.sessionId) {
      state.auth.revokedSessions.add(state.auth.sessionId);
    }
    sessionCounter += 1;
    state.auth.epoch += 1;
    state.auth.status = 'authorized';
    state.auth.sessionId = `sim-session-${sessionCounter}`;
    state.auth.alias = alias || `教学会话 · ${String(sessionCounter).padStart(2, '0')}`;
    state.auth.scope = SAFE_SCOPE_LABEL;
    state.auth.clearTitle = '';
    state.auth.clearBody = '';
    state.auth.clearMeta = '';

    state.observation = {
      health: 'live',
      stoppedReceiving: false,
      gapMessage: '',
      gapSub: ''
    };
    state.turn = { status: 'idle', endedSeq: null };
    state.records = [];
    state.calls = new Map();
    state.invalidatedCalls = new Map();
    state.teacherView = {
      mode: 'follow',
      selectedSeq: null,
      detailOpen: false,
      unreadCount: 0,
      latestHintNote: ''
    };

    lastAnimatedStepKey = '';
    lastRenderedRecordCount = 0;
    lastRenderedUnread = 0;
    lastRenderedDetailOpen = false;
    lastRenderedFocalKey = '';

    if (pipelineId && PRESET_PIPELINES[pipelineId]) {
      const pipe = PRESET_PIPELINES[pipelineId];
      state.simQueue = {
        pipelineId,
        items: pipe.events.map((ev) => ({ ...ev })),
        cursor: 0
      };
    } else {
      state.simQueue = { pipelineId: null, items: [], cursor: 0 };
    }

    renderAll();
  }

  function stopAndClear(reasonType) {
    // 最高优先级：立即中断一切动效、演示队列、待播定时与旧画面，零拖影清场
    stopAutoDemo(true);
    clearPendingTimers();
    cancelActiveMotion();

    const prevSession = state.auth.sessionId;
    const prevEpoch = state.auth.epoch;
    if (prevSession) {
      state.auth.revokedSessions.add(prevSession);
      state.lastAuthorizedSessionSnapshot = { sessionId: prevSession, epoch: prevEpoch };
    }
    state.auth.epoch += 1;
    state.auth.sessionId = null;

    if (reasonType === 'revoked') {
      state.auth.status = 'revoked';
      state.auth.clearTitle = '授权已失效 · 画面已安全清空';
      state.auth.clearBody = '当前教学会话的展示授权已失效或身份无法核实。已立即清空旧内容、展开依据、选中状态与待播队列，迟到事件不会恢复旧画面。';
      state.auth.clearMeta = '受控提示：请重新确认教学会话授权后再开始展示（不影响 DSH 原任务）。';
    } else {
      state.auth.status = 'cleared';
      state.auth.clearTitle = '已停止展示并清空画面';
      state.auth.clearBody = '已立即清除旧会话内容、详情面板、选中标记与待播队列。停止展示不会取消、暂停或修改 DSH 原任务。';
      state.auth.clearMeta = '等待教师重新选定专用教学会话并确认展示范围。';
    }

    state.observation = {
      health: 'live',
      stoppedReceiving: false,
      gapMessage: '',
      gapSub: ''
    };
    state.turn = { status: 'idle', endedSeq: null };
    state.records = [];
    state.calls = new Map();
    state.invalidatedCalls = new Map();
    state.teacherView = {
      mode: 'follow',
      selectedSeq: null,
      detailOpen: false,
      unreadCount: 0,
      latestHintNote: ''
    };
    state.simQueue = { pipelineId: null, items: [], cursor: 0 };

    lastAnimatedStepKey = '';
    lastRenderedRecordCount = 0;
    lastRenderedUnread = 0;
    lastRenderedDetailOpen = false;
    lastRenderedFocalKey = '';

    renderAll();
  }

  /* ------------------------------------------------------------------------
     事件注入与安全门禁（幂等去重、归属校验、撤权拦截）
     ------------------------------------------------------------------------ */
  function ingestEvent(rawEvent, opts) {
    const options = opts || {};
    const targetSessionId = options.sessionId !== undefined ? options.sessionId : state.auth.sessionId;
    const targetEpoch = options.epoch !== undefined ? options.epoch : state.auth.epoch;

    // 1. 授权与撤权门禁
    if (
      state.auth.status !== 'authorized' ||
      !targetSessionId ||
      targetSessionId !== state.auth.sessionId ||
      targetEpoch !== state.auth.epoch ||
      state.auth.revokedSessions.has(targetSessionId)
    ) {
      logReviewer(`安全拦截：已丢弃无效/已撤权会话的迟到事件 (seq=${rawEvent.seq})，画面零闪回。`);
      return { accepted: false, reason: 'auth_blocked' };
    }

    // 2. 停止接收门禁
    if (state.observation.stoppedReceiving) {
      logReviewer(`观测已停止接收：忽略事件 (seq=${rawEvent.seq})，保留中断前可信记录。`);
      return { accepted: false, reason: 'stopped_receiving' };
    }

    // 3. 幂等去重
    if (state.records.some((r) => r.seq === rawEvent.seq)) {
      logReviewer(`幂等去重：忽略重复事件 (seq=${rawEvent.seq})，记录数保持 ${state.records.length} 条。`);
      return { accepted: false, reason: 'duplicate' };
    }

    // 4. 调用归属校验
    const record = {
      ...rawEvent,
      sessionId: targetSessionId,
      epoch: targetEpoch
    };

    if (record.type === 'tool_request' && record.callNo != null) {
      if (!state.calls.has(record.callNo)) {
        state.calls.set(record.callNo, {
          callNo: record.callNo,
          requestSeq: record.seq,
          resultSeq: null,
          status: 'requested'
        });
      }
    } else if (
      (record.type === 'tool_result_success' || record.type === 'tool_result_failure') &&
      record.callNo != null
    ) {
      const existingCall = state.calls.get(record.callNo);
      if (!existingCall) {
        record.type = 'orphan_result';
        record.from = null;
        record.to = null;
        record.text = '';
        record.changes = null;
        record.actionTitle = '记录不完整 · 收到无法归属的返回';
        record.shortLabel = '记录不完整';
        record.summary = '配对不明 · 不连线、不展示正文';
        record.detailHeadline = '记录不完整 · 无法确认调用归属';
        record.detailSubline = '未见对应请求 · 已拦截正文展示';
        record.detailNote = '收到一条无法归属到已知请求的返回记录。按安全规则不连线、不展示正文。';
      } else {
        existingCall.resultSeq = record.seq;
        existingCall.status = record.type === 'tool_result_success' ? 'success' : 'failure';
      }
    }

    // 5. 更新轮次状态
    if (record.type === 'prompt_received') {
      state.turn.status = 'active';
    } else if (record.type === 'turn_ended') {
      state.turn.status = 'ended';
      state.turn.endedSeq = record.seq;
    } else if (record.type === 'turn_canceled') {
      state.turn.status = 'canceled';
      state.turn.endedSeq = record.seq;
    }

    state.records.push(record);

    // 6. 教师节奏控制
    if (state.teacherView.mode === 'pinned' || state.teacherView.detailOpen) {
      state.teacherView.mode = 'pinned';
      state.teacherView.unreadCount += 1;
      if (state.teacherView.selectedSeq == null) {
        state.teacherView.selectedSeq = record.seq;
      }
    } else {
      state.teacherView.selectedSeq = record.seq;
      state.teacherView.unreadCount = 0;
    }

    if (!options.silentRender) {
      renderAll();
    }
    return { accepted: true, record };
  }

  /* ------------------------------------------------------------------------
     核心纯函数：按当前选中的 seq 推导“当时已知事实快照”
     ------------------------------------------------------------------------ */
  function deriveSnapshotAt(targetSeq) {
    if (state.auth.status !== 'authorized' || state.records.length === 0 || targetSeq == null) {
      return {
        current: null,
        visibleRecords: [],
        toolTouched: false,
        sessionItems: [],
        isInvalidated: false,
        invalidationReason: ''
      };
    }

    const idx = state.records.findIndex((r) => r.seq === targetSeq);
    const safeIdx = idx >= 0 ? idx : state.records.length - 1;
    const visibleRecords = state.records.slice(0, safeIdx + 1);
    const current = visibleRecords[visibleRecords.length - 1];

    const isInvalidated =
      current.callNo != null && state.invalidatedCalls.has(current.callNo);
    const invalidationReason = isInvalidated
      ? state.invalidatedCalls.get(current.callNo)
      : '';

    let toolTouched = false;
    const sessionItems = [];

    visibleRecords.forEach((rec) => {
      const recInvalid = rec.callNo != null && state.invalidatedCalls.has(rec.callNo);

      if (rec.type === 'tool_result_success' || rec.type === 'tool_result_failure') {
        if (!recInvalid) {
          toolTouched = true;
        }
      }

      if (rec.type === 'prompt_received') {
        sessionItems.push({
          seq: rec.seq,
          tone: 'neutral',
          label: '本轮课堂问题已进入应用',
          tag: '已记录'
        });
      } else if (rec.type === 'tool_request') {
        if (recInvalid) {
          sessionItems.push({
            seq: rec.seq,
            tone: 'error',
            label: `第 ${rec.callNo} 次读取 · 归属已失效`,
            tag: '已撤下'
          });
        } else {
          sessionItems.push({
            seq: rec.seq,
            tone: 'pending',
            label: `第 ${rec.callNo} 次读取请求（${rec.targetLabel || '文件'}）`,
            tag: '待返回'
          });
        }
      } else if (rec.type === 'tool_result_success') {
        if (recInvalid) {
          sessionItems.push({
            seq: rec.seq,
            tone: 'error',
            label: `第 ${rec.callNo} 次读取 · 证据修正已撤下`,
            tag: '失效'
          });
        } else if (rec.visibility === 'approved' && rec.text) {
          sessionItems.push({
            seq: rec.seq,
            tone: 'added',
            clickable: true,
            label: `新增第 ${rec.callNo} 次读取结果（获准课表片段）`,
            tag: '查看依据'
          });
        } else {
          sessionItems.push({
            seq: rec.seq,
            tone: 'neutral',
            clickable: true,
            label: `第 ${rec.callNo} 次读取成功（${rec.visibilityLabel || '无片段'}）`,
            tag: '已返回'
          });
        }
      } else if (rec.type === 'tool_result_failure') {
        if (!recInvalid) {
          sessionItems.push({
            seq: rec.seq,
            tone: 'error',
            clickable: true,
            label: `第 ${rec.callNo} 次读取失败（${rec.errorCategory || '受控错误'}）`,
            tag: '无课表'
          });
        }
      } else if (rec.type === 'model_reply') {
        sessionItems.push({
          seq: rec.seq,
          tone: 'neutral',
          label: '模型回复记录已到达',
          tag: '不含正文'
        });
      }
    });

    return {
      current,
      visibleRecords,
      toolTouched,
      sessionItems,
      isInvalidated,
      invalidationReason
    };
  }

  function getVisualState(record, isInvalidated) {
    if (!record) return 'idle';
    if (isInvalidated) return 'warning';
    switch (record.type) {
      case 'tool_request':
        return 'request';
      case 'tool_result_success':
        return 'success';
      case 'tool_result_failure':
        return 'failure';
      case 'orphan_result':
      case 'turn_canceled':
        return 'warning';
      case 'turn_ended':
        return record.missingPendingResult ? 'warning' : 'neutral';
      default:
        return 'neutral';
    }
  }

  /* ------------------------------------------------------------------------
     端口定位与活跃端点映射
     ------------------------------------------------------------------------ */
  function getActiveEndpoints(isAuthorized, current, snapshot) {
    if (
      !isAuthorized ||
      !current ||
      snapshot.isInvalidated ||
      current.type === 'orphan_result' ||
      !current.from ||
      !current.to ||
      current.from === current.to
    ) {
      return null;
    }

    if (current.from === 'questioner' && current.to === 'app') {
      return {
        fromKey: 'questionerRight',
        toKey: 'appLeft',
        badgeText: '发出提问'
      };
    }
    if (current.from === 'model' && current.to === 'app') {
      return {
        fromKey: 'modelLeft',
        toKey: 'appTopRight',
        badgeText:
          current.type === 'tool_request'
            ? `○ 第${current.callNo}次请求读取`
            : '模型回复到达'
      };
    }
    if (current.from === 'tool' && current.to === 'app') {
      return {
        fromKey: 'toolLeft',
        toKey: 'appBottomRight',
        badgeText:
          current.type === 'tool_result_success'
            ? `✓ 第${current.callNo}次读取成功`
            : `✕ 第${current.callNo}次读取失败`
      };
    }
    return null;
  }

  /* ------------------------------------------------------------------------
     主渲染函数（纯 textContent 渲染，杜绝 HTML 注入与活动链接）
     ------------------------------------------------------------------------ */
  function renderAll(renderOpts) {
    const opts = renderOpts || {};
    const isAuthorized = state.auth.status === 'authorized';
    const hasRecords = isAuthorized && state.records.length > 0;
    const isPinned = isAuthorized && state.teacherView.mode === 'pinned' && hasRecords;
    const isInterrupted = isAuthorized && state.observation.health === 'interrupted';

    const snapshot = deriveSnapshotAt(state.teacherView.selectedSeq);
    const current = snapshot.current;
    const vState = getVisualState(current, snapshot.isInvalidated);
    const endpoints = getActiveEndpoints(isAuthorized, current, snapshot);

    const stepKey = isAuthorized && current
      ? `${state.auth.epoch}:${current.seq}:${snapshot.isInvalidated ? 'inv' : 'ok'}:${replayNonce}`
      : '';
    const shouldAnimateHandoff = Boolean(stepKey) && (opts.forceReplay || stepKey !== lastAnimatedStepKey);
    if (stepKey) {
      lastAnimatedStepKey = stepKey;
    }

    // 1. 顶层容器状态
    el.projectionShell.classList.toggle('is-pinned', isPinned);
    el.projectionShell.classList.toggle('is-cleared', !isAuthorized);
    el.cutawayStage.classList.toggle('is-pinned', isPinned);

    // 2. 顶部身份与模式胶囊
    if (isAuthorized) {
      el.sessionAlias.textContent = state.auth.alias;
      el.sessionScope.textContent = state.auth.scope;
    } else {
      el.sessionAlias.textContent = '未选定会话';
      el.sessionScope.textContent = '当前无获准展示内容';
    }

    el.modeIconWrap.innerHTML = '';
    if (!isAuthorized) {
      el.modePill.dataset.mode = 'cleared';
      el.modeLabel.textContent = state.auth.status === 'revoked' ? '授权已失效' : '已停止展示';
    } else if (isPinned) {
      el.modePill.dataset.mode = 'pinned';
      el.modeIconWrap.appendChild(createIconSvg('pin'));
      el.modeLabel.textContent = '正在讲解 · 已固定';
    } else if (isInterrupted) {
      el.modePill.dataset.mode = 'interrupted';
      el.modeIconWrap.appendChild(createIconSvg('warning'));
      el.modeLabel.textContent = '观测中断 · 停在可信记录';
    } else {
      el.modePill.dataset.mode = 'follow';
      el.modeIconWrap.appendChild(createIconSvg('live'));
      el.modeLabel.textContent = hasRecords ? '跟随最新' : '待展示';
    }

    const visibleEnded = snapshot.visibleRecords.some((r) => r.type === 'turn_ended');
    const visibleCanceled = snapshot.visibleRecords.some((r) => r.type === 'turn_canceled');
    if (isAuthorized && visibleCanceled) {
      el.turnBadge.hidden = false;
      el.turnBadge.dataset.turn = 'canceled';
      el.turnLabel.textContent = '本轮已取消';
    } else if (isAuthorized && visibleEnded) {
      el.turnBadge.hidden = false;
      el.turnBadge.dataset.turn = 'ended';
      el.turnLabel.textContent = '本轮已结束';
    } else {
      el.turnBadge.hidden = true;
      el.turnLabel.textContent = '';
    }

    // 3. 教师控制按钮状态 + 可核实依据牵引提示
    el.btnToggleDetail.disabled = !hasRecords;
    el.btnToggleDetail.setAttribute('aria-expanded', String(state.teacherView.detailOpen));
    el.btnToggleDetail.classList.toggle('is-active', state.teacherView.detailOpen);
    el.btnToggleDetailText.textContent = state.teacherView.detailOpen ? '收起依据' : '展开依据';

    const hasEvidenceReady =
      hasRecords &&
      !state.teacherView.detailOpen &&
      current &&
      !snapshot.isInvalidated &&
      current.type === 'tool_result_success' &&
      current.visibility === 'approved' &&
      Boolean(current.text);
    el.btnToggleDetail.classList.toggle('has-evidence-cue', Boolean(hasEvidenceReady));

    const latestRecord = hasRecords ? state.records[state.records.length - 1] : null;
    const canReturnLatest =
      hasRecords && (isPinned || (latestRecord && state.teacherView.selectedSeq !== latestRecord.seq));
    el.btnReturnLatest.disabled = !canReturnLatest;
    el.btnReturnLatest.classList.toggle('has-unread', state.teacherView.unreadCount > 0);

    if (state.teacherView.unreadCount > 0) {
      el.unreadPill.hidden = false;
      el.unreadPill.textContent = `有新进展 +${state.teacherView.unreadCount}`;
      if (state.teacherView.unreadCount > lastRenderedUnread) {
        pulseCssClass(el.unreadPill, 'is-bumping', 360);
      }
    } else {
      el.unreadPill.hidden = true;
    }
    lastRenderedUnread = state.teacherView.unreadCount;

    // 4. 当前交接主视觉看板
    renderFocalBanner(isAuthorized, current, vState, isPinned, snapshot, stepKey);

    // 5. 观测中断/修正警告条
    renderStageAlert(isAuthorized, isInterrupted, snapshot);

    // 6. 空态安全遮罩
    if (!isAuthorized) {
      el.stageEmptyVeil.hidden = false;
      el.emptyCard.classList.toggle('is-revoked', state.auth.status === 'revoked');
      el.emptyCardTitle.textContent = state.auth.clearTitle;
      el.emptyCardBody.textContent = state.auth.clearBody;
      el.emptyCardMeta.textContent = state.auth.clearMeta;
    } else {
      el.stageEmptyVeil.hidden = true;
    }

    // 7. 五区节点状态、聚光引导、角标与端口状态
    renderNodes(isAuthorized, current, vState, snapshot, endpoints);

    // 8. 原位依据透视栏
    const detailToggled = lastRenderedDetailOpen !== (isAuthorized && state.teacherView.detailOpen && Boolean(current));
    renderEvidencePanel(isAuthorized, current, vState, snapshot, isInterrupted, shouldAnimateHandoff || detailToggled);
    lastRenderedDetailOpen = isAuthorized && state.teacherView.detailOpen && Boolean(current);

    // 9. 底缘横向时间轨短记录条
    renderRecordStrip(isAuthorized, isPinned);
    lastRenderedRecordCount = state.records.length;

    // 10. 更新评审器辅助信息
    updateReviewerMeta();
    updateDemoButtonsUI();

    // 11. 绘制/驱动 SVG 连线与教学叙事动效
    requestAnimationFrame(() => {
      drawHandoffPaths(isAuthorized, current, vState, snapshot, endpoints, shouldAnimateHandoff);
      if (detailToggled && !isMotionReduced()) {
        trackLayoutTransition(340, isAuthorized, current, vState, snapshot, endpoints);
      }
    });
  }

  /* ------------------------------------------------------------------------
     主视觉看板渲染（方向路径胶囊 + 主动作标题 + 状态标尺结论卡）
     ------------------------------------------------------------------------ */
  function renderFocalBanner(isAuthorized, current, vState, isPinned, snapshot, stepKey) {
    const tone = isAuthorized ? vState : 'idle';
    el.focalBanner.dataset.state = tone;
    el.focalRoutePill.dataset.state = tone;
    el.focalVerdictCard.dataset.state = tone;

    el.focalGlyph.innerHTML = '';
    el.focalGlyph.appendChild(createIconSvg(tone));
    el.pinBookmark.hidden = !isPinned;

    if (stepKey && stepKey !== lastRenderedFocalKey) {
      pulseCssClass(el.focalBanner, 'is-swapping', 300);
      lastRenderedFocalKey = stepKey;
    }

    if (!isAuthorized) {
      el.routeFrom.textContent = '画面已清空';
      el.routeArrowIcon.hidden = true;
      el.routeTo.hidden = true;
      el.focalKicker.textContent = '安全清空状态 · 无活跃会话';
      el.focalTitle.textContent = '未展示任何会话内容';
      el.focalVerdictEyebrow.textContent = '展示状态';
      el.focalVerdict.textContent = '等待教师重新授权';
      return;
    }

    if (!current) {
      el.routeFrom.textContent = '五区静态骨架';
      el.routeArrowIcon.hidden = true;
      el.routeTo.hidden = true;
      el.focalKicker.textContent = '待展示 · 静态职责关系';
      el.focalTitle.textContent = '静态职责剖面 · 等待本轮任务开始';
      el.focalVerdictEyebrow.textContent = '当前状态结论';
      el.focalVerdict.textContent = '仅见职责边界 · 尚无运行记录';
      return;
    }

    if (snapshot.isInvalidated) {
      el.routeFrom.textContent = '证据已修正';
      el.routeArrowIcon.hidden = true;
      el.routeTo.hidden = true;
      el.focalKicker.textContent = `完整性修正 · 第 ${current.callNo} 次读取`;
      el.focalTitle.textContent = '证据修正：原配对失效，已撤下不可信内容';
      el.focalVerdictEyebrow.textContent = '受控处理结果';
      el.focalVerdict.textContent = '记录归属冲突 · 不展示旧正文';
      return;
    }

    // 方向路径胶囊
    if (current.from && current.to && current.from !== current.to) {
      el.routeFrom.textContent = ROLE_NAMES[current.from] || current.from;
      el.routeArrowIcon.hidden = false;
      el.routeTo.hidden = false;
      el.routeTo.textContent = ROLE_NAMES[current.to] || current.to;
    } else if (current.type === 'orphan_result') {
      el.routeFrom.textContent = '归属不明';
      el.routeArrowIcon.hidden = true;
      el.routeTo.hidden = true;
    } else {
      el.routeFrom.textContent = '应用内部状态';
      el.routeArrowIcon.hidden = true;
      el.routeTo.hidden = true;
    }

    const posIndex = state.records.findIndex((r) => r.seq === current.seq) + 1;
    const prefix = isPinned ? `正在回看第 ${posIndex} 步` : `第 ${posIndex} 步`;
    const callTag = current.callNo != null ? ` · 第 ${current.callNo} 次读取` : '';
    el.focalKicker.textContent = `${prefix}${callTag}`;
    el.focalTitle.textContent = current.actionTitle;

    const eyebrowMap = {
      request: '等待状态 · 尚未返回',
      success: '已返回获准结论',
      failure: '受控失败结论',
      warning: '边界与完整度提示',
      neutral: '当前交接结论'
    };
    el.focalVerdictEyebrow.textContent = eyebrowMap[vState] || '当前状态结论';
    el.focalVerdict.textContent = current.summary;
  }

  function renderStageAlert(isAuthorized, isInterrupted, snapshot) {
    if (!isAuthorized) {
      el.stageAlertStrip.hidden = true;
      return;
    }
    if (snapshot.isInvalidated) {
      el.stageAlertStrip.hidden = false;
      el.stageAlertText.textContent = `证据修正优先：${snapshot.invalidationReason}`;
      el.stageAlertSub.textContent = '已自动撤下失效配对与不可信正文';
      return;
    }
    if (isInterrupted) {
      el.stageAlertStrip.hidden = false;
      el.stageAlertText.textContent = state.observation.gapMessage;
      el.stageAlertSub.textContent = state.teacherView.latestHintNote || state.observation.gapSub;
      return;
    }
    el.stageAlertStrip.hidden = true;
  }

  /* ------------------------------------------------------------------------
     五区节点、聚光引导、角标与端口状态渲染
     ------------------------------------------------------------------------ */
  function setNodeBadge(roleKey, text, tone) {
    const badge = el.badges[roleKey];
    if (!badge) return;
    if (!text) {
      badge.hidden = true;
      badge.textContent = '';
      delete badge.dataset.tone;
    } else {
      badge.hidden = false;
      badge.textContent = text;
      badge.dataset.tone = tone || 'neutral';
    }
  }

  function resetAllPorts() {
    Object.values(el.ports).forEach((p) => {
      if (!p) return;
      p.classList.remove(
        'is-port-sender',
        'is-port-receiver',
        'is-port-ripple',
        'is-port-request',
        'is-port-success',
        'is-port-failure',
        'is-port-neutral'
      );
    });
  }

  function renderNodes(isAuthorized, current, vState, snapshot, endpoints) {
    const roleMap = {
      questioner: el.nodeQuestioner,
      app: el.nodeApp,
      model: el.nodeModel,
      tool: el.nodeTool,
      workspace: el.nodeWorkspace
    };

    Object.values(roleMap).forEach((n) => {
      n.classList.remove(
        'is-quiet',
        'is-receded',
        'is-spotlight',
        'is-active-request',
        'is-active-success',
        'is-active-failure',
        'is-active-neutral'
      );
    });
    Object.keys(roleMap).forEach((k) => setNodeBadge(k, ''));
    el.toolWorkspaceFloor.classList.remove('is-quiet', 'is-receded');
    el.workspaceFileChip.classList.remove('is-missing', 'is-matched', 'is-impact');
    resetAllPorts();

    // 课堂问题备课参考卡
    if (isAuthorized && snapshot.visibleRecords.length > 0) {
      el.classroomTopicCard.hidden = false;
      el.classroomTopicText.textContent = CLASSROOM_TOPIC;
    } else {
      el.classroomTopicCard.hidden = true;
    }

    const toolActiveNow =
      current &&
      !snapshot.isInvalidated &&
      (current.type === 'tool_result_success' || current.type === 'tool_result_failure');

    if (!isAuthorized || !snapshot.toolTouched) {
      el.nodeTool.classList.add('is-quiet');
      el.nodeWorkspace.classList.add('is-quiet');
      el.toolWorkspaceFloor.classList.add('is-quiet');
      el.toolRoleTag.textContent = '未参与 · 保持安静';
    } else {
      el.toolRoleTag.textContent = '受应用调度 · 已返回';
    }

    // 工作空间文件芯片与折角状态印章
    if (!isAuthorized || !current || snapshot.isInvalidated) {
      el.workspaceFileLabel.textContent = '课程安排表';
      el.workspaceFileSeal.textContent = '待触达';
    } else if (current.type === 'tool_result_success') {
      el.workspaceFileLabel.textContent = current.targetLabel || '课程安排表';
      el.workspaceFileChip.classList.add('is-matched');
      el.workspaceFileSeal.textContent = '已读取返回';
    } else if (current.type === 'tool_result_failure') {
      el.workspaceFileLabel.textContent = current.targetLabel || '课程安排表';
      el.workspaceFileChip.classList.add('is-missing');
      el.workspaceFileSeal.textContent = '文件未找到';
    } else if (current.type === 'tool_request') {
      el.workspaceFileLabel.textContent = current.targetLabel || '课程安排表';
      el.workspaceFileSeal.textContent = '尚未证实触达';
    } else {
      el.workspaceFileLabel.textContent = '课程安排表';
      el.workspaceFileSeal.textContent = snapshot.toolTouched ? '此前已触达' : '待触达';
    }

    // 舞台聚光与背景退让（仅在活跃交接步骤启用；待展示与清空态全员均衡清晰）
    if (isAuthorized && current && !snapshot.isInvalidated && current.type !== 'orphan_result') {
      const activeRoles = new Set();
      const cls =
        vState === 'request'
          ? 'is-active-request'
          : vState === 'success'
            ? 'is-active-success'
            : vState === 'failure'
              ? 'is-active-failure'
              : 'is-active-neutral';

      if (current.from && roleMap[current.from]) {
        activeRoles.add(current.from);
        roleMap[current.from].classList.add('is-spotlight', cls);
      }
      if (current.to && roleMap[current.to]) {
        activeRoles.add(current.to);
        roleMap[current.to].classList.add('is-spotlight', cls);
      }

      // 挂载清晰的发件/收件语义角标
      if (current.from && current.to && current.from !== current.to) {
        if (current.type === 'tool_request') {
          setNodeBadge(current.from, '提出请求', 'request');
          setNodeBadge(current.to, '等待返回', 'request');
        } else if (current.type === 'tool_result_success') {
          setNodeBadge(current.from, '返回片段', 'success');
          setNodeBadge(current.to, '已收拢入槽', 'success');
          setNodeBadge('workspace', '已读取', 'success');
          activeRoles.add('workspace');
          el.nodeWorkspace.classList.add('is-spotlight');
        } else if (current.type === 'tool_result_failure') {
          setNodeBadge(current.from, '读取受阻', 'failure');
          setNodeBadge(current.to, '收到错误', 'failure');
          setNodeBadge('workspace', '未找到', 'failure');
          activeRoles.add('workspace');
          el.nodeWorkspace.classList.add('is-spotlight');
        } else {
          setNodeBadge(current.from, '发件方', 'neutral');
          setNodeBadge(current.to, '接收方', 'neutral');
        }
      } else if (current.from === 'app' && current.to === 'app') {
        setNodeBadge('app', current.type === 'turn_ended' ? '本轮结束' : '步骤推进', vState === 'warning' ? 'failure' : 'neutral');
      }

      if (toolActiveNow) {
        el.nodeTool.classList.remove('is-quiet');
        el.nodeWorkspace.classList.remove('is-quiet');
        el.toolWorkspaceFloor.classList.remove('is-quiet');
      }

      // 非参与节点柔和退让，突出当前唯一交接焦点
      Object.entries(roleMap).forEach(([roleKey, node]) => {
        if (!activeRoles.has(roleKey)) {
          node.classList.add('is-receded');
        }
      });

      if (!activeRoles.has('tool') && !activeRoles.has('workspace')) {
        el.toolWorkspaceFloor.classList.add('is-receded');
      }

      // 激活发件端口与收件靶点
      if (endpoints) {
        const portToneClass = `is-port-${vState}`;
        const pFrom = el.ports[endpoints.fromKey];
        const pTo = el.ports[endpoints.toKey];
        if (pFrom) pFrom.classList.add('is-port-sender', portToneClass);
        if (pTo) pTo.classList.add('is-port-receiver', portToneClass);
      }
    }

    // 渲染应用内部「可核实会话记录槽」
    el.contextShelfCount.textContent = `${snapshot.sessionItems.length} 项`;
    el.contextSlotList.innerHTML = '';
    if (!isAuthorized || snapshot.sessionItems.length === 0) {
      const li = document.createElement('li');
      li.className = 'context-slot-empty';
      li.textContent = isAuthorized
        ? '当前时刻暂无新增工具结果（不代表上下文整体为空）'
        : '无授权会话内容';
      el.contextSlotList.appendChild(li);
    } else {
      const recent = snapshot.sessionItems.slice(-4);
      recent.forEach((item, idx) => {
        const li = document.createElement('li');
        li.className = 'context-slot-item';
        li.dataset.seq = String(item.seq);
        if (item.tone === 'added') li.classList.add('is-new-result');
        if (item.tone === 'pending') li.classList.add('is-pending');
        if (item.tone === 'error') li.classList.add('is-error');
        if (item.clickable) {
          li.classList.add('is-clickable');
          li.title = '点击展开查看对应依据';
          li.addEventListener('click', () => {
            if (state.teacherView.selectedSeq !== item.seq) {
              selectRecord(item.seq);
            }
            if (!state.teacherView.detailOpen) {
              toggleDetail(true);
            }
          });
        }
        if (idx === recent.length - 1 && current && item.seq === current.seq) {
          li.dataset.isCurrentSlot = 'true';
        }

        const left = document.createElement('span');
        left.textContent = item.label;
        const right = document.createElement('span');
        right.className = 'context-slot-tag od-nowrap';
        right.textContent = item.tag;

        li.appendChild(left);
        li.appendChild(right);
        el.contextSlotList.appendChild(li);
      });
    }
  }

  /* ------------------------------------------------------------------------
     原位依据透视栏渲染（带错峰显现）
     ------------------------------------------------------------------------ */
  function renderEvidencePanel(isAuthorized, current, vState, snapshot, isInterrupted, triggerRefreshAnim) {
    const show = isAuthorized && state.teacherView.detailOpen && Boolean(current);
    el.workspaceBand.classList.toggle('is-detail-open', show);
    el.evidencePanel.hidden = !show;
    if (!show) return;

    const panelTone = snapshot.isInvalidated ? 'warning' : vState;
    el.evidencePanel.dataset.tone = panelTone;

    if (triggerRefreshAnim) {
      pulseCssClass(el.evidencePanel, 'is-refreshing', 420);
    }

    if (snapshot.isInvalidated) {
      el.evidenceCallTitle.textContent = `第 ${current.callNo} 次读取 · 归属已失效`;
      el.evidenceSubline.textContent = '证据修正高于已固定画面';
      el.evidenceQuoteBox.dataset.tone = 'warning';
      el.evidenceQuoteLabel.textContent = '已撤下不再可信的正文与配对';
      el.evidenceQuoteText.hidden = true;
      el.evidenceQuoteText.textContent = '';
      el.evidenceQuoteNote.textContent = snapshot.invalidationReason;
      el.evidenceDiffSection.hidden = true;
      el.evidenceBoundaryNote.hidden = false;
      el.evidenceBoundaryNote.textContent = '原配对已被上游标记为归属冲突，系统已自动撤下该条课表与变化对比。';
      return;
    }

    el.evidenceCallTitle.textContent = current.detailHeadline || current.actionTitle;
    el.evidenceSubline.textContent = current.detailSubline || '';

    el.evidenceQuoteBox.dataset.tone = vState;
    el.evidenceQuoteText.hidden = true;
    el.evidenceQuoteText.textContent = '';

    if (current.type === 'tool_result_success' && current.visibility === 'approved' && current.text) {
      el.evidenceQuoteLabel.textContent = '获准原文摘录（逐字保留 · 纯文本）';
      el.evidenceQuoteText.hidden = false;
      el.evidenceQuoteText.textContent = current.text;
      el.evidenceQuoteNote.textContent = `出处：工作空间 · 课程安排表（第 ${current.callNo} 次读取返回）。解释与原文分离，不混入引文。`;
    } else if (current.type === 'tool_result_success') {
      el.evidenceQuoteLabel.textContent = `已确认读取成功 · ${current.visibilityLabel || '无获准片段'}`;
      el.evidenceQuoteNote.textContent = current.detailNote || '已确认本次读取成功，但无获准可展示原文。';
    } else if (current.type === 'tool_result_failure') {
      el.evidenceQuoteLabel.textContent = '受控错误类别';
      el.evidenceQuoteText.hidden = false;
      el.evidenceQuoteText.textContent = `读取失败 · ${current.errorCategory || '文件未找到'}`;
      el.evidenceQuoteNote.textContent = current.detailNote || '';
    } else if (current.type === 'tool_request') {
      el.evidenceQuoteLabel.textContent = '请求状态 · 尚未见到返回';
      el.evidenceQuoteText.hidden = false;
      el.evidenceQuoteText.textContent = '尚未见到这次读取的返回结果';
      el.evidenceQuoteNote.textContent = current.detailNote || '是否已开始执行：未知。';
    } else {
      el.evidenceQuoteLabel.textContent = '可核实记录事实';
      el.evidenceQuoteNote.textContent = current.detailNote || current.summary;
    }

    const canShowDiff = Boolean(current.changes && current.changes.comparable) && !isInterrupted;
    if (canShowDiff) {
      el.evidenceDiffSection.hidden = false;
      el.diffBeforeVal.textContent = current.changes.before;
      el.diffAfterVal.textContent = current.changes.after;
      el.diffUnknownVal.textContent = current.changes.unknownText;
      el.evidenceBoundaryNote.hidden = true;
    } else {
      el.evidenceDiffSection.hidden = true;
      el.evidenceBoundaryNote.hidden = false;
      if (isInterrupted && current.changes && current.changes.comparable) {
        el.evidenceBoundaryNote.textContent = '当前观测存在缺口：仅保留中断前可核实的获准原文，不展示跨缺口的会话前后变化对比。';
      } else if (current.type === 'tool_result_failure') {
        el.evidenceBoundaryNote.textContent = '本次读取未成功获取文件，无课表内容、无旧成功标志、无会话新增对比。';
      } else if (current.type === 'tool_request') {
        el.evidenceBoundaryNote.textContent = '当前仅处于“提出请求”位置，尚无可比返回结果，不绘制空白对比框。';
      } else if (current.changes && current.changes.reason) {
        el.evidenceBoundaryNote.textContent = current.changes.reason;
      } else {
        el.evidenceBoundaryNote.textContent = '此记录为单点可核实事实；不把“尚无某条结果”解读为“整个上下文为空”，也不跨会话比较。';
      }
    }
  }

  /* ------------------------------------------------------------------------
     底缘横向时间轨短记录条渲染
     ------------------------------------------------------------------------ */
  function renderRecordStrip(isAuthorized, isPinned) {
    el.recordRail.innerHTML = '';

    if (!isAuthorized || state.records.length === 0) {
      const span = document.createElement('span');
      span.className = 'record-empty-hint';
      span.textContent = isAuthorized
        ? '当前会话暂无交接记录，等待新任务开始。'
        : '当前已清空展示，无可选交接记录。';
      el.recordRail.appendChild(span);
      return;
    }

    const selectedIdx = state.records.findIndex((r) => r.seq === state.teacherView.selectedSeq);
    const lastIdx = state.records.length - 1;
    const isNewArrivalBatch = state.records.length > lastRenderedRecordCount;

    state.records.forEach((rec, index) => {
      const isInvalid = rec.callNo != null && state.invalidatedCalls.has(rec.callNo);
      const kind = getVisualState(rec, isInvalid);
      const isSelected = rec.seq === state.teacherView.selectedSeq;
      const isAfterSelectedWhilePinned = isPinned && selectedIdx >= 0 && index > selectedIdx;

      if (index > 0) {
        const connector = document.createElement('span');
        connector.className = 'record-connector';
        connector.setAttribute('aria-hidden', 'true');
        if (isAfterSelectedWhilePinned) {
          connector.classList.add('is-unseen-link');
        }
        el.recordRail.appendChild(connector);
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'record-chip';
      btn.dataset.kind = isAfterSelectedWhilePinned ? 'neutral' : kind;
      btn.dataset.seq = String(rec.seq);
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', String(isSelected));
      btn.title = isSelected ? '再次点击可重播本步交接动效' : '点击固定讲解此交接位置';

      if (isSelected) {
        btn.classList.add(isPinned ? 'is-pinned' : 'is-selected');
      }
      if (isAfterSelectedWhilePinned) {
        btn.classList.add('is-unseen');
      }
      if (isNewArrivalBatch && index >= lastRenderedRecordCount) {
        btn.classList.add('is-entering');
      }

      const topRow = document.createElement('span');
      topRow.className = 'record-chip-top';

      const tagSpan = document.createElement('span');
      tagSpan.className = 'record-chip-tag';

      const dot = document.createElement('span');
      dot.className = 'step-dot';
      dot.textContent = String(index + 1);

      const stepLabel = document.createElement('span');
      stepLabel.textContent = isAfterSelectedWhilePinned
        ? '后续步骤'
        : rec.callNo != null
          ? `第${rec.callNo}次`
          : '步骤';

      tagSpan.appendChild(dot);
      tagSpan.appendChild(stepLabel);
      topRow.appendChild(tagSpan);

      if (isSelected && isPinned) {
        const b = document.createElement('span');
        b.className = 'record-chip-badge pin';
        b.textContent = '正在讲解';
        topRow.appendChild(b);
      } else if (index === lastIdx && !isAfterSelectedWhilePinned) {
        const b = document.createElement('span');
        b.className = 'record-chip-badge latest';
        b.textContent = state.observation.health === 'interrupted' ? '中断前最新' : '最新';
        topRow.appendChild(b);
      } else if (isAfterSelectedWhilePinned) {
        const b = document.createElement('span');
        b.className = 'record-chip-badge new-arrival';
        b.textContent = '新进展';
        topRow.appendChild(b);
      }

      const mainRow = document.createElement('span');
      mainRow.className = 'record-chip-main';
      if (isAfterSelectedWhilePinned) {
        mainRow.textContent = '后续新进展（点击查看）';
      } else if (isInvalid) {
        mainRow.textContent = `第${rec.callNo}次 · 归属失效`;
      } else {
        mainRow.textContent = rec.shortLabel;
      }

      btn.appendChild(topRow);
      btn.appendChild(mainRow);

      btn.addEventListener('click', () => {
        if (state.teacherView.selectedSeq === rec.seq) {
          replayCurrentMotion();
        } else {
          selectRecord(rec.seq);
        }
      });
      el.recordRail.appendChild(btn);
    });
  }

  /* ------------------------------------------------------------------------
     端口锚定 SVG 动态剖面连线 + 教学叙事信标动效引擎
     ------------------------------------------------------------------------ */
  function getPortPoint(portEl, stageRect) {
    if (!portEl) return null;
    const r = portEl.getBoundingClientRect();
    return {
      x: r.left + r.width / 2 - stageRect.left,
      y: r.top + r.height / 2 - stageRect.top
    };
  }

  function makeCurvePath(p1, p2) {
    const dx = Math.abs(p2.x - p1.x);
    const ctrl = Math.max(36, dx * 0.48);
    const dir = p2.x >= p1.x ? 1 : -1;
    return `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} C ${(p1.x + ctrl * dir).toFixed(1)} ${p1.y.toFixed(1)}, ${(p2.x - ctrl * dir).toFixed(1)} ${p2.y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  function triggerArrivalFeedback(toPortKey, vState) {
    const portEl = el.ports[toPortKey];
    if (portEl) {
      pulseCssClass(portEl, 'is-port-ripple', 560);
    }

    if (vState === 'success') {
      const currentSlot = el.contextSlotList.querySelector('[data-is-current-slot="true"]');
      if (currentSlot) {
        pulseCssClass(currentSlot, 'is-slot-landing', 580);
      }
      if (el.btnToggleDetail.classList.contains('has-evidence-cue')) {
        pulseCssClass(el.btnToggleDetail, 'is-cue-pulse', 520);
      }
    } else if (vState === 'failure') {
      pulseCssClass(el.workspaceFileChip, 'is-impact', 340);
    }
  }

  function createPacketNode(ns, vState) {
    const g = document.createElementNS(ns, 'g');
    g.setAttribute('class', 'svg-packet');

    if (vState === 'request') {
      // 空心等待信标环（模型 → 应用）
      const halo = document.createElementNS(ns, 'circle');
      halo.setAttribute('r', '13');
      halo.setAttribute('fill', '#DBEAFE');
      halo.setAttribute('opacity', '0.55');
      halo.setAttribute('class', 'svg-waiting-halo');

      const ring = document.createElementNS(ns, 'circle');
      ring.setAttribute('r', '8.5');
      ring.setAttribute('fill', '#FFFFFF');
      ring.setAttribute('stroke', '#1D4ED8');
      ring.setAttribute('stroke-width', '3');
      ring.setAttribute('stroke-dasharray', '5 3');

      const core = document.createElementNS(ns, 'circle');
      core.setAttribute('r', '2.5');
      core.setAttribute('fill', '#1D4ED8');

      g.appendChild(halo);
      g.appendChild(ring);
      g.appendChild(core);
      return g;
    }

    if (vState === 'success') {
      // 实心松柏绿凭据数据包（读取工具 → 应用）
      const rect = document.createElementNS(ns, 'rect');
      rect.setAttribute('x', '-11');
      rect.setAttribute('y', '-11');
      rect.setAttribute('width', '22');
      rect.setAttribute('height', '22');
      rect.setAttribute('rx', '6');
      rect.setAttribute('fill', '#047857');
      rect.setAttribute('stroke', '#FFFFFF');
      rect.setAttribute('stroke-width', '2.2');

      const check = document.createElementNS(ns, 'path');
      check.setAttribute('d', 'M -4.5 0.5 L -1.2 3.8 L 5 -3.2');
      check.setAttribute('fill', 'none');
      check.setAttribute('stroke', '#FFFFFF');
      check.setAttribute('stroke-width', '2.4');
      check.setAttribute('stroke-linecap', 'round');
      check.setAttribute('stroke-linejoin', 'round');

      g.appendChild(rect);
      g.appendChild(check);
      return g;
    }

    if (vState === 'failure') {
      // 砖红受阻信标（读取工具 → 断点）
      const poly = document.createElementNS(ns, 'polygon');
      poly.setAttribute('points', '-5,-11 5,-11 11,-5 11,5 5,11 -5,11 -11,5 -11,-5');
      poly.setAttribute('fill', '#B91C1C');
      poly.setAttribute('stroke', '#FFFFFF');
      poly.setAttribute('stroke-width', '2');

      const l1 = document.createElementNS(ns, 'line');
      l1.setAttribute('x1', '-4');
      l1.setAttribute('y1', '-4');
      l1.setAttribute('x2', '4');
      l1.setAttribute('y2', '4');
      l1.setAttribute('stroke', '#FFFFFF');
      l1.setAttribute('stroke-width', '2.2');
      l1.setAttribute('stroke-linecap', 'round');

      const l2 = document.createElementNS(ns, 'line');
      l2.setAttribute('x1', '4');
      l2.setAttribute('y1', '-4');
      l2.setAttribute('x2', '-4');
      l2.setAttribute('y2', '4');
      l2.setAttribute('stroke', '#FFFFFF');
      l2.setAttribute('stroke-width', '2.2');
      l2.setAttribute('stroke-linecap', 'round');

      g.appendChild(poly);
      g.appendChild(l1);
      g.appendChild(l2);
      return g;
    }

    // 普通交接（深墨实心信标）
    const circle = document.createElementNS(ns, 'circle');
    circle.setAttribute('r', '7.5');
    circle.setAttribute('fill', '#0F172A');
    circle.setAttribute('stroke', '#FFFFFF');
    circle.setAttribute('stroke-width', '2.2');
    g.appendChild(circle);
    return g;
  }

  function appendTrackBadge(svg, ns, midX, midY, badgeText, vState) {
    if (!badgeText) return;
    const g = document.createElementNS(ns, 'g');
    g.setAttribute('class', 'track-badge-group');

    const padX = 12;
    const boxH = 28;
    const estW = Math.max(114, badgeText.length * 14 + padX * 2);
    const bx = midX - estW / 2;
    const by = midY - boxH - 14;

    const palette = {
      request: { fill: '#EFF6FF', stroke: '#2563EB', text: '#1D4ED8', dash: '5 3' },
      success: { fill: '#ECFDF5', stroke: '#059669', text: '#047857', dash: '' },
      failure: { fill: '#FEF2F2', stroke: '#DC2626', text: '#B91C1C', dash: '' },
      neutral: { fill: '#FFFFFF', stroke: '#1E293B', text: '#0F172A', dash: '' }
    }[vState] || { fill: '#FFFFFF', stroke: '#1E293B', text: '#0F172A', dash: '' };

    const rect = document.createElementNS(ns, 'rect');
    rect.setAttribute('x', bx.toFixed(1));
    rect.setAttribute('y', by.toFixed(1));
    rect.setAttribute('width', estW.toFixed(1));
    rect.setAttribute('height', String(boxH));
    rect.setAttribute('rx', '7');
    rect.setAttribute('fill', palette.fill);
    rect.setAttribute('stroke', palette.stroke);
    rect.setAttribute('stroke-width', '2');
    if (palette.dash) rect.setAttribute('stroke-dasharray', palette.dash);

    const text = document.createElementNS(ns, 'text');
    text.setAttribute('x', midX.toFixed(1));
    text.setAttribute('y', (by + 19).toFixed(1));
    text.setAttribute('text-anchor', 'middle');
    text.setAttribute('fill', palette.text);
    text.textContent = badgeText;

    g.appendChild(rect);
    g.appendChild(text);
    svg.appendChild(g);
  }

  function drawHandoffPaths(isAuthorized, current, vState, snapshot, endpoints, animate) {
    if (motionRafId != null) {
      cancelAnimationFrame(motionRafId);
      motionRafId = null;
    }

    const svg = el.handoffSvg;
    if (!svg) return;
    const stageRect = el.cutawayStage.getBoundingClientRect();
    if (stageRect.width < 100 || stageRect.height < 100) return;

    const ns = 'http://www.w3.org/2000/svg';
    svg.setAttribute('viewBox', `0 0 ${stageRect.width} ${stageRect.height}`);
    svg.innerHTML = '';

    const pts = {
      questionerRight: getPortPoint(el.ports.questionerRight, stageRect),
      appLeft: getPortPoint(el.ports.appLeft, stageRect),
      appTopRight: getPortPoint(el.ports.appTopRight, stageRect),
      appBottomRight: getPortPoint(el.ports.appBottomRight, stageRect),
      modelLeft: getPortPoint(el.ports.modelLeft, stageRect),
      toolLeft: getPortPoint(el.ports.toolLeft, stageRect),
      toolRight: getPortPoint(el.ports.toolRight, stageRect),
      workspaceLeft: getPortPoint(el.ports.workspaceLeft, stageRect)
    };
    if (!pts.questionerRight || !pts.appLeft || !pts.modelLeft || !pts.toolLeft) return;

    // 1. 定义不同几何形态的箭头
    const defs = document.createElementNS(ns, 'defs');

    function addMarker(id, fill, stroke, hollow) {
      const m = document.createElementNS(ns, 'marker');
      m.setAttribute('id', id);
      m.setAttribute('viewBox', '0 0 14 14');
      m.setAttribute('refX', '11');
      m.setAttribute('refY', '7');
      m.setAttribute('markerWidth', '11');
      m.setAttribute('markerHeight', '11');
      m.setAttribute('orient', 'auto-start-reverse');
      const p = document.createElementNS(ns, 'path');
      if (hollow) {
        p.setAttribute('d', 'M 2 2 L 12 7 L 2 12 L 5 7 Z');
        p.setAttribute('fill', '#FFFFFF');
        p.setAttribute('stroke', stroke);
        p.setAttribute('stroke-width', '2');
      } else {
        p.setAttribute('d', 'M 1 2 L 12 7 L 1 12 Z');
        p.setAttribute('fill', fill);
      }
      m.appendChild(p);
      defs.appendChild(m);
    }

    addMarker('arrow-req', '#FFFFFF', '#2563EB', true);
    addMarker('arrow-ok', '#059669', '#059669', false);
    addMarker('arrow-fail', '#DC2626', '#DC2626', false);
    addMarker('arrow-neutral', '#1E293B', '#1E293B', false);
    svg.appendChild(defs);

    // 2. 常驻静态职责骨架
    const hasActive = Boolean(endpoints);
    const baseSegments = [
      [pts.questionerRight, pts.appLeft],
      [pts.appTopRight, pts.modelLeft],
      [pts.appBottomRight, pts.toolLeft],
      [pts.toolRight, pts.workspaceLeft]
    ];
    baseSegments.forEach(([p1, p2]) => {
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('class', hasActive ? 'track-base is-receded' : 'track-base');
      path.setAttribute('d', makeCurvePath(p1, p2));
      svg.appendChild(path);
    });

    if (!endpoints) return;

    const start = pts[endpoints.fromKey];
    const end = pts[endpoints.toKey];
    if (!start || !end) return;

    const midX = (start.x + end.x) / 2;
    const midY = (start.y + end.y) / 2;
    const runAnim = Boolean(animate) && !isMotionReduced();

    // 3. 按状态绘制活跃轨与叙事动效
    if (vState === 'failure') {
      const gap = 17;
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;

      const midA = { x: midX - ux * gap, y: midY - uy * gap };
      const midB = { x: midX + ux * gap, y: midY + uy * gap };

      const d1 = `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} L ${midA.x.toFixed(1)} ${midA.y.toFixed(1)}`;
      const d2 = `M ${midB.x.toFixed(1)} ${midB.y.toFixed(1)} L ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;

      const glow1 = document.createElementNS(ns, 'path');
      glow1.setAttribute('class', 'track-glow state-failure');
      glow1.setAttribute('d', d1);
      svg.appendChild(glow1);

      const seg1 = document.createElementNS(ns, 'path');
      seg1.setAttribute('class', 'track-active state-failure');
      seg1.setAttribute('d', d1);
      svg.appendChild(seg1);

      const seg2 = document.createElementNS(ns, 'path');
      seg2.setAttribute('class', 'track-active state-failure');
      seg2.setAttribute('d', d2);
      seg2.setAttribute('marker-end', 'url(#arrow-fail)');
      svg.appendChild(seg2);

      // 中段断裂斜杠 //
      const fractureGroup = document.createElementNS(ns, 'g');
      fractureGroup.setAttribute('class', 'svg-fracture-group');
      [-5, 5].forEach((offset) => {
        const slash = document.createElementNS(ns, 'line');
        slash.setAttribute('x1', (midX + offset - 6).toFixed(1));
        slash.setAttribute('y1', (midY + 12).toFixed(1));
        slash.setAttribute('x2', (midX + offset + 6).toFixed(1));
        slash.setAttribute('y2', (midY - 12).toFixed(1));
        slash.setAttribute('stroke', '#B91C1C');
        slash.setAttribute('stroke-width', '3.8');
        slash.setAttribute('stroke-linecap', 'round');
        fractureGroup.appendChild(slash);
      });
      svg.appendChild(fractureGroup);

      appendTrackBadge(svg, ns, midX, midY, endpoints.badgeText, vState);

      if (runAnim) {
        const seg1Len = seg1.getTotalLength();
        seg2.setAttribute('opacity', '0');
        fractureGroup.setAttribute('opacity', '0');

        const packet = createPacketNode(ns, 'failure');
        packet.setAttribute('transform', `translate(${start.x.toFixed(1)}, ${start.y.toFixed(1)})`);
        svg.appendChild(packet);

        const travelDur = 360;
        const startTs = performance.now();
        let impacted = false;

        function tickFailure(now) {
          const p = Math.min(1, (now - startTs) / travelDur);
          const eased = easeOutCubic(p);
          const pt = seg1.getPointAtLength(eased * seg1Len);
          packet.setAttribute('transform', `translate(${pt.x.toFixed(1)}, ${pt.y.toFixed(1)})`);

          if (p < 1) {
            motionRafId = requestAnimationFrame(tickFailure);
          } else if (!impacted) {
            impacted = true;
            motionRafId = null;
            seg2.setAttribute('opacity', '1');
            fractureGroup.setAttribute('opacity', '1');
            fractureGroup.classList.add('is-impact');
            packet.setAttribute('opacity', '0');
            triggerArrivalFeedback(endpoints.toKey, 'failure');
          }
        }
        motionRafId = requestAnimationFrame(tickFailure);
      }
      return;
    }

    // 非失败路径：平滑 Bézier 曲线 + 柔光底衬 + 沿轨抽线 + 语义信标穿行
    const curveD = makeCurvePath(start, end);

    const glowPath = document.createElementNS(ns, 'path');
    glowPath.setAttribute('class', `track-glow state-${vState}`);
    glowPath.setAttribute('d', curveD);
    svg.appendChild(glowPath);

    const activePath = document.createElementNS(ns, 'path');
    activePath.setAttribute('class', `track-active state-${vState}`);
    activePath.setAttribute('d', curveD);
    const markerMap = {
      request: 'url(#arrow-req)',
      success: 'url(#arrow-ok)',
      neutral: 'url(#arrow-neutral)'
    };
    activePath.setAttribute('marker-end', markerMap[vState] || 'url(#arrow-neutral)');

    // 针对虚线 request 轨道使用 SVG mask 实现无冲突抽线生长
    let maskPath = null;
    if (runAnim && vState === 'request') {
      const maskId = `draw-mask-${Date.now()}`;
      const mask = document.createElementNS(ns, 'mask');
      mask.setAttribute('id', maskId);
      maskPath = document.createElementNS(ns, 'path');
      maskPath.setAttribute('d', curveD);
      maskPath.setAttribute('fill', 'none');
      maskPath.setAttribute('stroke', '#FFFFFF');
      maskPath.setAttribute('stroke-width', '28');
      maskPath.setAttribute('stroke-linecap', 'round');
      mask.appendChild(maskPath);
      defs.appendChild(mask);
      activePath.setAttribute('mask', `url(#${maskId})`);
    }

    svg.appendChild(activePath);
    appendTrackBadge(svg, ns, midX, midY, endpoints.badgeText, vState);

    const totalLen = activePath.getTotalLength();

    // 静态态或关闭动效：直接呈现清晰静态信标（仅 request 保留终点等待环）
    if (!runAnim) {
      if (vState === 'request') {
        const pt = activePath.getPointAtLength(totalLen * 0.84);
        const staticWait = createPacketNode(ns, 'request');
        staticWait.setAttribute('transform', `translate(${pt.x.toFixed(1)}, ${pt.y.toFixed(1)})`);
        svg.appendChild(staticWait);
      }
      return;
    }

    // 抽线生长初始化
    if (vState === 'request' && maskPath) {
      maskPath.setAttribute('stroke-dasharray', `${totalLen.toFixed(1)}`);
      maskPath.setAttribute('stroke-dashoffset', `${totalLen.toFixed(1)}`);
    } else {
      activePath.setAttribute('stroke-dasharray', `${totalLen.toFixed(1)}`);
      activePath.setAttribute('stroke-dashoffset', `${totalLen.toFixed(1)}`);
    }

    const packet = createPacketNode(ns, vState);
    packet.setAttribute('transform', `translate(${start.x.toFixed(1)}, ${start.y.toFixed(1)})`);
    svg.appendChild(packet);

    const drawDur = 320;
    const travelDur = vState === 'request' ? 620 : vState === 'success' ? 520 : 440;
    const targetRatio = vState === 'request' ? 0.84 : 0.98;
    const startTs = performance.now();

    function tickHandoff(now) {
      const elapsed = now - startTs;

      // 1. 抽线生长
      const drawP = Math.min(1, elapsed / drawDur);
      const drawEased = easeOutCubic(drawP);
      const offsetVal = ((1 - drawEased) * totalLen).toFixed(1);
      if (vState === 'request' && maskPath) {
        maskPath.setAttribute('stroke-dashoffset', offsetVal);
      } else {
        activePath.setAttribute('stroke-dashoffset', offsetVal);
        if (drawP >= 1) {
          activePath.removeAttribute('stroke-dasharray');
          activePath.removeAttribute('stroke-dashoffset');
        }
      }

      // 2. 信标沿曲线穿行
      const travelP = Math.min(1, elapsed / travelDur);
      const travelEased = easeOutCubic(travelP);
      const pt = activePath.getPointAtLength(travelEased * totalLen * targetRatio);
      packet.setAttribute('transform', `translate(${pt.x.toFixed(1)}, ${pt.y.toFixed(1)})`);

      if (travelP < 1 || drawP < 1) {
        motionRafId = requestAnimationFrame(tickHandoff);
      } else {
        motionRafId = null;
        if (vState === 'request') {
          // 请求读取：空心环停留在接收口柔和脉动，传达“等待返回”
          triggerArrivalFeedback(endpoints.toKey, 'request');
        } else {
          // 读取成功 / 普通交接：信标落入端口并触发确认涟漪 + 会话槽落槽联动
          packet.setAttribute('opacity', '0');
          triggerArrivalFeedback(endpoints.toKey, vState);
        }
      }
    }

    motionRafId = requestAnimationFrame(tickHandoff);
  }

  /* 展开/收起依据栏期间，逐帧紧贴端口重绘静态轨，杜绝连线脱节 */
  function trackLayoutTransition(durationMs, isAuthorized, current, vState, snapshot, endpoints) {
    if (layoutTrackRafId != null) {
      cancelAnimationFrame(layoutTrackRafId);
    }
    const startTs = performance.now();
    function step(now) {
      drawHandoffPaths(isAuthorized, current, vState, snapshot, endpoints, false);
      if (now - startTs < durationMs) {
        layoutTrackRafId = requestAnimationFrame(step);
      } else {
        layoutTrackRafId = null;
      }
    }
    layoutTrackRafId = requestAnimationFrame(step);
  }

  /* ------------------------------------------------------------------------
     教师交互动作（固定、展开、收起、返回最新、单步重播、停止清空）
     ------------------------------------------------------------------------ */
  function selectRecord(seq) {
    if (state.auth.status !== 'authorized') return;
    stopAutoDemo(true);
    const latest = state.records[state.records.length - 1];
    state.teacherView.selectedSeq = seq;
    if (latest && seq === latest.seq && state.teacherView.mode !== 'pinned') {
      state.teacherView.unreadCount = 0;
    } else {
      state.teacherView.mode = 'pinned';
    }
    state.teacherView.latestHintNote = '';
    renderAll();
  }

  function replayCurrentMotion() {
    if (state.auth.status !== 'authorized' || state.records.length === 0) return;
    replayNonce += 1;
    renderAll({ forceReplay: true });
    logReviewer('已重播当前步骤的交接路径与信标动效。');
  }

  function toggleDetail(forceValue) {
    if (state.auth.status !== 'authorized' || state.records.length === 0) return;
    const next = typeof forceValue === 'boolean' ? forceValue : !state.teacherView.detailOpen;
    state.teacherView.detailOpen = next;
    renderAll();
  }

  function returnToLatest() {
    if (state.auth.status !== 'authorized' || state.records.length === 0) return;
    stopAutoDemo(true);
    const latest = state.records[state.records.length - 1];
    state.teacherView.selectedSeq = latest.seq;
    state.teacherView.unreadCount = 0;

    if (state.observation.health === 'interrupted') {
      state.teacherView.mode = 'follow';
      state.teacherView.latestHintNote = '仅停留在中断前最后一条可信记录（未追上现场）';
      logReviewer('教师点击返回最新：当前观测已中断，停留在中断前最后一条可信记录，未宣称追上现场。');
    } else {
      state.teacherView.mode = 'follow';
      state.teacherView.latestHintNote = '';
      logReviewer('教师点击返回最新：已回到当前最新可信位置并恢复跟随。');
    }
    renderAll();
  }

  /* ------------------------------------------------------------------------
     投影外慢速连续演示（一次性观赏全套视觉引导与教学叙事动效）
     ------------------------------------------------------------------------ */
  function runAutoDemo(pipelineId) {
    const pipe = PRESET_PIPELINES[pipelineId];
    if (!pipe) return;
    stopAutoDemo(true);
    setReviewerOpen(false);

    autoDemoActiveName = pipelineId === 'groupA' ? '样例 A（成功全流程）' : '样例 B（两次失败全流程）';
    startAuthorizedSession(pipe.alias, pipelineId, { keepAutoDemo: true });
    updateDemoButtonsUI();
    logReviewer(`开始慢速连续演示：${autoDemoActiveName}（期间点击任意记录或停止按钮将立即交还教师控制）。`);

    const events = pipe.events;
    let delay = 450;

    events.forEach((ev, idx) => {
      const t = setTimeout(() => {
        if (!autoDemoActiveName) return;
        state.simQueue.cursor = idx + 1;
        ingestEvent(ev);

        // 在样例 A 读取成功(#10)或样例 B 第 2 次失败(#15)时短暂展开依据栏展示完整联动
        if (pipelineId === 'groupA' && ev.seq === 10) {
          const openT = setTimeout(() => {
            if (!autoDemoActiveName || state.auth.status !== 'authorized') return;
            state.teacherView.detailOpen = true;
            renderAll();
          }, 950);
          const closeT = setTimeout(() => {
            if (!autoDemoActiveName || state.auth.status !== 'authorized') return;
            state.teacherView.detailOpen = false;
            state.teacherView.mode = 'follow';
            renderAll();
          }, 3600);
          autoDemoTimers.push(openT, closeT);
        }
      }, delay);
      autoDemoTimers.push(t);

      // 给成功展开依据留出充足阅读节奏
      if (pipelineId === 'groupA' && ev.seq === 10) {
        delay += 4300;
      } else {
        delay += 1850;
      }
    });

    const endT = setTimeout(() => {
      const finishedName = autoDemoActiveName;
      autoDemoTimers = [];
      autoDemoActiveName = '';
      updateDemoButtonsUI();
      if (finishedName) {
        logReviewer(`慢速连续演示已完成（${finishedName}），现在可自由点击底部记录回看或按 R 重播任意一步动效。`);
      }
    }, delay + 300);
    autoDemoTimers.push(endT);
  }

  /* ------------------------------------------------------------------------
     评审模拟推进器动作（全部在投影外执行）
     ------------------------------------------------------------------------ */
  function updateReviewerMeta() {
    if (el.revViewportInfo) {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const tier = w <= 1440 || h <= 820 ? '紧凑投影校验模式（≤1280×720 策略）' : '主稿大屏投影模式（1920×1080 策略）';
      el.revViewportInfo.textContent = `当前视口：${w} × ${h} · ${tier}`;
    }
    if (el.revQueueStatus) {
      if (!state.simQueue.pipelineId) {
        el.revQueueStatus.textContent = '当前队列：待装载';
      } else {
        const rem = state.simQueue.items.length - state.simQueue.cursor;
        el.revQueueStatus.textContent = rem > 0 ? `剩余 ${rem} 条可注入` : '当前样例已全部注入';
      }
    }
  }

  function stepNextFromQueue() {
    stopAutoDemo(true);
    if (!state.simQueue.pipelineId) {
      startAuthorizedSession(PRESET_PIPELINES.groupA.alias, 'groupA');
    }
    if (state.simQueue.cursor >= state.simQueue.items.length) {
      logReviewer('当前样例队列已全部注入完毕。');
      return;
    }
    const ev = state.simQueue.items[state.simQueue.cursor];
    state.simQueue.cursor += 1;
    const res = ingestEvent(ev);
    if (res.accepted) {
      logReviewer(`已注入：${ev.shortLabel} (seq=${ev.seq})`);
    }
  }

  function runBurstGroupA() {
    stopAutoDemo(true);
    startAuthorizedSession(PRESET_PIPELINES.groupA.alias, 'groupA');
    const evs = PRESET_PIPELINES.groupA.events;
    ingestEvent(evs[0], { silentRender: true });
    ingestEvent(evs[1]);
    state.simQueue.cursor = 2;

    const t1 = setTimeout(() => {
      ingestEvent(evs[2]);
      state.simQueue.cursor = 3;
    }, 3);
    const t2 = setTimeout(() => {
      ingestEvent(evs[3], { silentRender: true });
      ingestEvent(evs[4], { silentRender: true });
      ingestEvent(evs[5]);
      state.simQueue.cursor = 6;
      logReviewer('A 组 3ms 连发已完成：#9 与 #10 均保留为独立可选位置，可随时点回 #9。');
    }, 60);
    pendingTimers.push(t1, t2);
  }

  function injectRemainingGroupB() {
    stopAutoDemo(true);
    if (state.simQueue.pipelineId !== 'groupB') {
      startAuthorizedSession(PRESET_PIPELINES.groupB.alias, 'groupB');
      const evs = PRESET_PIPELINES.groupB.events;
      ingestEvent(evs[0], { silentRender: true });
      ingestEvent(evs[1]);
      state.simQueue.cursor = 2;
      state.teacherView.mode = 'pinned';
      state.teacherView.selectedSeq = 9;
      renderAll();
    }
    let injected = 0;
    while (state.simQueue.cursor < state.simQueue.items.length) {
      const ev = state.simQueue.items[state.simQueue.cursor];
      state.simQueue.cursor += 1;
      const res = ingestEvent(ev, { silentRender: true });
      if (res.accepted) injected += 1;
    }
    renderAll();
    logReviewer(`已后台注入 B 组后续 ${injected} 条记录（含两次失败与本轮结束）。当前讲解位置保持纹丝不动，且不剧透成败。`);
  }

  function getNextSeq() {
    if (state.records.length === 0) return 1;
    return Math.max(...state.records.map((r) => r.seq)) + 1;
  }

  function getNextCallNo() {
    if (state.calls.size === 0) return 1;
    return Math.max(...Array.from(state.calls.keys())) + 1;
  }

  function ensureAuthorizedForInjection() {
    stopAutoDemo(true);
    if (state.auth.status !== 'authorized') {
      startAuthorizedSession('教学会话 · 04', null);
    }
  }

  /* ------------------------------------------------------------------------
     六种关键画面快捷直达（规格书第 9 节）
     ------------------------------------------------------------------------ */
  function loadKeyScreen(presetName) {
    stopAutoDemo(true);
    if (presetName === 'screen_default') {
      startAuthorizedSession('教学会话 · 01', null);
      logReviewer('已切换关键画面 ①：默认待展示（静态职责关系，无历史记录）。');
      return;
    }

    if (presetName === 'screen_pinned_req') {
      startAuthorizedSession(PRESET_PIPELINES.groupA.alias, 'groupA');
      PRESET_PIPELINES.groupA.events.forEach((ev) => ingestEvent(ev, { silentRender: true }));
      state.simQueue.cursor = PRESET_PIPELINES.groupA.events.length;
      state.teacherView.mode = 'pinned';
      state.teacherView.selectedSeq = 9;
      state.teacherView.detailOpen = false;
      state.teacherView.unreadCount = 0;
      renderAll({ forceReplay: true });
      logReviewer('已切换关键画面 ②：固定请求瞬间（A 组已结束后点回 #9，画面不泄题）。');
      return;
    }

    if (presetName === 'screen_success_open') {
      startAuthorizedSession(PRESET_PIPELINES.groupA.alias, 'groupA');
      PRESET_PIPELINES.groupA.events.slice(0, 3).forEach((ev) => ingestEvent(ev, { silentRender: true }));
      state.simQueue.cursor = 3;
      state.teacherView.mode = 'follow';
      state.teacherView.selectedSeq = 10;
      state.teacherView.detailOpen = true;
      renderAll({ forceReplay: true });
      logReviewer('已切换关键画面 ③：成功并展开依据（A #10 原文逐字呈现 + 三段会话变化，五区主图不被遮挡）。');
      return;
    }

    if (presetName === 'screen_second_fail') {
      startAuthorizedSession(PRESET_PIPELINES.groupB.alias, 'groupB');
      PRESET_PIPELINES.groupB.events.forEach((ev) => ingestEvent(ev, { silentRender: true }));
      state.simQueue.cursor = PRESET_PIPELINES.groupB.events.length;
      state.teacherView.mode = 'pinned';
      state.teacherView.selectedSeq = 15;
      state.teacherView.detailOpen = true;
      renderAll({ forceReplay: true });
      logReviewer('已切换关键画面 ④：B 组第二次失败与结束（两次失败均可独立选取，无课表、无会话新增对比）。');
      return;
    }

    if (presetName === 'screen_interrupted') {
      startAuthorizedSession(PRESET_PIPELINES.groupA.alias, 'groupA');
      PRESET_PIPELINES.groupA.events.slice(0, 3).forEach((ev) => ingestEvent(ev, { silentRender: true }));
      state.simQueue.cursor = 3;
      state.observation.health = 'interrupted';
      state.observation.stoppedReceiving = true;
      state.observation.gapMessage = '观测已中断 · 存在记录缺口（已停止接收）';
      state.observation.gapSub = '保留中断前可核实片段 · 不自动补历史、不展示跨缺口差异';
      state.teacherView.selectedSeq = 10;
      state.teacherView.detailOpen = true;
      renderAll({ forceReplay: true });
      logReviewer('已切换关键画面 ⑤：观测中断缺口（已停止接收，返回最新不宣称追上现场）。');
      return;
    }

    if (presetName === 'screen_cleared') {
      stopAndClear('cleared');
      logReviewer('已切换关键画面 ⑥：停止展示 / 安全清空（全部旧画面、详情、选中与缓存已归零）。');
    }
  }

  /* ------------------------------------------------------------------------
     事件绑定（教师控件 + 投影外评审器 + 全键盘可达）
     ------------------------------------------------------------------------ */
  el.btnToggleDetail.addEventListener('click', () => toggleDetail());
  el.btnCloseEvidence.addEventListener('click', () => {
    toggleDetail(false);
    el.btnToggleDetail.focus();
  });
  el.btnReturnLatest.addEventListener('click', () => returnToLatest());
  el.btnStopClear.addEventListener('click', () => {
    stopAndClear('cleared');
    logReviewer('教师触发「停止展示 / 清空」：已瞬间清空全部画面、动效与缓存，不影响 DSH 原任务。');
  });

  function setReviewerOpen(open) {
    el.reviewerDrawer.hidden = !open;
    el.btnOpenReviewer.setAttribute('aria-expanded', String(open));
    if (open) {
      updateReviewerMeta();
      updateDemoButtonsUI();
      el.btnCloseReviewer.focus();
    } else {
      el.btnOpenReviewer.focus();
    }
  }

  el.btnOpenReviewer.addEventListener('click', () => setReviewerOpen(true));
  el.btnCloseReviewer.addEventListener('click', () => setReviewerOpen(false));

  // 动效与慢速连续演示按钮
  el.revAutoDemoA.addEventListener('click', () => runAutoDemo('groupA'));
  el.revAutoDemoB.addEventListener('click', () => runAutoDemo('groupB'));
  el.revReplayMotion.addEventListener('click', () => {
    setReviewerOpen(false);
    replayCurrentMotion();
  });
  el.revStopDemo.addEventListener('click', () => stopAutoDemo(false));

  // 六种关键画面按钮
  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => loadKeyScreen(btn.dataset.preset));
  });

  // 样例装载与推进
  el.revLoadNoTool.addEventListener('click', () => {
    startAuthorizedSession(PRESET_PIPELINES.noTool.alias, 'noTool');
    logReviewer('已装载「② 无工具对照」（中性别名），请点击“单步注入下一事件”逐步演练。');
  });

  el.revLoadGroupA.addEventListener('click', () => {
    startAuthorizedSession(PRESET_PIPELINES.groupA.alias, 'groupA');
    logReviewer('已装载「样例 A」（中性别名，不泄题），请单步注入或使用 3ms 连发。');
  });

  el.revLoadGroupB.addEventListener('click', () => {
    startAuthorizedSession(PRESET_PIPELINES.groupB.alias, 'groupB');
    logReviewer('已装载「样例 B」（中性别名，不泄题），请单步注入至 #9 后固定测试。');
  });

  el.revStepNext.addEventListener('click', () => stepNextFromQueue());
  el.revBurstA.addEventListener('click', () => runBurstGroupA());
  el.revInjectBFails.addEventListener('click', () => injectRemainingGroupB());

  // 异常与边界注入按钮
  el.revEndNoResult.addEventListener('click', () => {
    ensureAuthorizedForInjection();
    if (!state.records.some((r) => r.type === 'tool_request')) {
      ingestEvent(PRESET_PIPELINES.groupA.events[0], { silentRender: true });
      ingestEvent(PRESET_PIPELINES.groupA.events[1], { silentRender: true });
    }
    const ev = ANOMALY_FACTORIES.endWithoutResult(getNextSeq());
    ingestEvent(ev);
    logReviewer('已注入「本轮已结束，未见返回」：保留先前请求，不补造结果。');
  });

  el.revOrphan.addEventListener('click', () => {
    ensureAuthorizedForInjection();
    const ev = ANOMALY_FACTORIES.orphanResult(getNextSeq());
    ingestEvent(ev);
    logReviewer('已注入「乱序/孤立返回」：无法归属，主图不连线、不展示正文。');
  });

  el.revDuplicate.addEventListener('click', () => {
    ensureAuthorizedForInjection();
    if (state.records.length === 0) {
      ingestEvent(PRESET_PIPELINES.groupA.events[0], { silentRender: true });
      ingestEvent(PRESET_PIPELINES.groupA.events[1]);
    }
    const last = state.records[state.records.length - 1];
    ingestEvent({ ...last });
  });

  el.revParallel.addEventListener('click', () => {
    startAuthorizedSession('教学会话 · 05', null);
    ingestEvent(PRESET_PIPELINES.groupA.events[0], { silentRender: true });
    const batch = ANOMALY_FACTORIES.parallelBatch(getNextSeq(), getNextCallNo());
    batch.forEach((ev) => ingestEvent(ev, { silentRender: true }));
    state.teacherView.selectedSeq = batch[batch.length - 1].seq;
    renderAll({ forceReplay: true });
    logReviewer('已注入「并行两次读取（反序返回）」：第 2 次先返回失败，第 1 次后返回成功，按调用编号精确配对不串线。');
  });

  el.revConflict.addEventListener('click', () => {
    stopAutoDemo(true);
    if (state.auth.status !== 'authorized' || state.calls.size === 0) {
      loadKeyScreen('screen_success_open');
    }
    const targetRec = state.records.find((r) => r.seq === state.teacherView.selectedSeq);
    const callNo = (targetRec && targetRec.callNo) || Array.from(state.calls.keys())[0];
    if (callNo == null) return;
    state.invalidatedCalls.set(
      callNo,
      `上游完整性变更：第 ${callNo} 次读取归属冲突，已撤下原配对与不可信正文。`
    );
    renderAll();
    logReviewer(`已注入归属冲突修正（第 ${callNo} 次读取）：即使教师正固定展开该条，旧配对与正文也已立即撤下。`);
  });

  el.revCancelTurn.addEventListener('click', () => {
    ensureAuthorizedForInjection();
    const ev = ANOMALY_FACTORIES.turnCanceled(getNextSeq());
    ingestEvent(ev);
    logReviewer('已注入「本轮已取消」：仅展示确证取消事实，不编造审批或失败原因。');
  });

  el.revDisconnect.addEventListener('click', () => {
    ensureAuthorizedForInjection();
    if (state.records.length === 0) {
      ingestEvent(PRESET_PIPELINES.groupA.events[0], { silentRender: true });
      ingestEvent(PRESET_PIPELINES.groupA.events[1], { silentRender: true });
      ingestEvent(PRESET_PIPELINES.groupA.events[2], { silentRender: true });
    }
    state.observation.health = 'interrupted';
    state.observation.stoppedReceiving = true;
    state.observation.gapMessage = '观测断联 · 存在记录缺口（已停止接收）';
    state.observation.gapSub = '仅保留中断前可核实片段 · 观测中断不等于任务停止';
    renderAll();
    logReviewer('已注入「观测断联/缺口」：停止接收新事件，关闭跨缺口对比，返回最新将明确提示未追上现场。');
  });

  el.revRevokeLate.addEventListener('click', () => {
    loadKeyScreen('screen_success_open');
    const oldSessionId = state.auth.sessionId;
    const oldEpoch = state.auth.epoch;

    stopAndClear('revoked');

    const t1 = setTimeout(() => {
      startAuthorizedSession(PRESET_PIPELINES.groupB.alias, 'groupB');
      ingestEvent(PRESET_PIPELINES.groupB.events[0], { silentRender: true });
      ingestEvent(PRESET_PIPELINES.groupB.events[1]);
      state.simQueue.cursor = 2;

      const lateOldAEvent = {
        ...PRESET_PIPELINES.groupA.events[2],
        seq: 99
      };
      ingestEvent(lateOldAEvent, { sessionId: oldSessionId, epoch: oldEpoch });
      logReviewer('T05/T06 演练完成：A 原文展开时撤权清空 -> 切换至新会话 -> 注入旧 A 迟到结果已被彻底拦截，全程零闪回。');
    }, 350);
    pendingTimers.push(t1);
  });

  document.querySelectorAll('[data-vis]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const vis = btn.dataset.vis;
      ensureAuthorizedForInjection();
      const callNo = getNextCallNo();
      const reqSeq = getNextSeq();
      ingestEvent(
        {
          ...PRESET_PIPELINES.groupA.events[1],
          seq: reqSeq,
          callNo,
          shortLabel: `第${callNo}次请求读取`
        },
        { silentRender: true }
      );
      const resEv = ANOMALY_FACTORIES.successNoSnippet(reqSeq + 1, callNo, vis);
      ingestEvent(resEv, { silentRender: true });
      state.teacherView.mode = 'follow';
      state.teacherView.selectedSeq = resEv.seq;
      state.teacherView.detailOpen = true;
      renderAll({ forceReplay: true });
      logReviewer(`已注入「成功但无获准片段（${resEv.visibilityLabel}）」：保留读取成功，绝不补写课程。`);
    });
  });

  // T05 去色 & 关动效开关
  el.revToggleGray.addEventListener('click', () => {
    const active = document.body.classList.toggle('is-grayscale');
    el.revToggleGray.setAttribute('aria-pressed', String(active));
    el.revToggleGray.classList.toggle('is-active', active);
    logReviewer(active ? '已开启灰度去色预览（T05 无色差检查）。' : '已恢复标准色彩显示。');
  });

  el.revToggleMotion.addEventListener('click', () => {
    const active = document.body.classList.toggle('is-reduced-motion');
    el.revToggleMotion.setAttribute('aria-pressed', String(active));
    el.revToggleMotion.classList.toggle('is-active', active);
    if (active) {
      cancelActiveMotion();
    }
    renderAll();
    logReviewer(active ? '已关闭全部界面动效（T05 静态检查）。' : '已恢复教学叙事动效。');
  });

  // 全键盘可达快捷键（含 R 重播当前动效）
  document.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;

    if (e.key === 'Escape') {
      if (!el.reviewerDrawer.hidden) {
        setReviewerOpen(false);
        return;
      }
      if (state.teacherView.detailOpen) {
        toggleDetail(false);
        el.btnToggleDetail.focus();
      }
      return;
    }

    if (e.key === 'e' || e.key === 'E') {
      if (!el.btnToggleDetail.disabled) {
        e.preventDefault();
        toggleDetail();
      }
      return;
    }

    if (e.key === 'l' || e.key === 'L') {
      if (!el.btnReturnLatest.disabled) {
        e.preventDefault();
        returnToLatest();
      }
      return;
    }

    if (e.key === 'r' || e.key === 'R') {
      if (state.auth.status === 'authorized' && state.records.length > 0) {
        e.preventDefault();
        replayCurrentMotion();
      }
      return;
    }

    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (state.auth.status !== 'authorized' || state.records.length === 0) return;
      const idx = state.records.findIndex((r) => r.seq === state.teacherView.selectedSeq);
      const nextIdx =
        e.key === 'ArrowLeft'
          ? Math.max(0, (idx < 0 ? state.records.length - 1 : idx) - 1)
          : Math.min(state.records.length - 1, (idx < 0 ? 0 : idx) + 1);
      if (state.records[nextIdx]) {
        e.preventDefault();
        selectRecord(state.records[nextIdx].seq);
      }
    }
  });

  // 响应式尺寸变化时重绘静态对齐连线，不打断已稳定状态
  const resizeObserver = new ResizeObserver(() => {
    const isAuthorized = state.auth.status === 'authorized';
    const snapshot = deriveSnapshotAt(state.teacherView.selectedSeq);
    const vState = getVisualState(snapshot.current, snapshot.isInvalidated);
    const endpoints = getActiveEndpoints(isAuthorized, snapshot.current, snapshot);
    drawHandoffPaths(isAuthorized, snapshot.current, vState, snapshot, endpoints, false);
    updateReviewerMeta();
  });
  resizeObserver.observe(el.cutawayStage);
  window.addEventListener('resize', updateReviewerMeta);

  // 初始化默认画面：① 待展示（静态职责关系）
  renderAll();
})();
