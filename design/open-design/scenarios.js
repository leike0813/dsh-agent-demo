/**
 * 教学模拟数据集与合规事件工厂（离线原型专用）
 * 严格遵守课堂安全约束：不出现中国以外的模型厂商与 Harness 名称，
 * 不展示用户与模型私有正文，原文逐字保真。
 */
(function (global) {
  'use strict';

  const APPROVED_SCHEDULE_EXCERPT = '周一 12月21日：晨星拓印、溪桥测绘';

  const CLASSROOM_TOPIC = '课堂问题：核查 2026 年 12 月 21 日（周一）课程安排表，读不到时如实说明情况';

  const SAFE_SCOPE_LABEL = '获准范围：仅展示受控交接状态、获准课表摘录与受控错误';

  /**
   * 构造标准化事件记录（用于按序或单步注入）
   * 所有会话使用中性安全别名（如 教学会话 · 01），绝不提前暴露 A/B 成败。
   */
  const PRESET_PIPELINES = {
    // 画面 ②：无工具对照
    noTool: {
      id: 'noTool',
      label: '② 无工具对照',
      alias: '教学会话 · 01',
      events: [
        {
          seq: 1,
          type: 'prompt_received',
          turn: 1,
          step: 1,
          from: 'questioner',
          to: 'app',
          actionTitle: '提问者 → 应用：发出课堂问题',
          shortLabel: '发出提问',
          summary: '应用已接收本轮任务，工具路径安静',
          detailHeadline: '本轮已开始 · 提问者 → 应用',
          detailSubline: '任务入口 · 不展示原始输入正文',
          detailNote: '当前仅确认提问已进入应用调度，尚未触发任何文件读取。'
        },
        {
          seq: 2,
          type: 'model_reply',
          turn: 1,
          step: 2,
          from: 'model',
          to: 'app',
          actionTitle: '模型 → 应用：返回回复记录',
          shortLabel: '回复到达',
          summary: '直接生成回复记录 · 未调用读取工具',
          detailHeadline: '模型回复记录已到达 · 模型 → 应用',
          detailSubline: '无工具对照 · 不补造读取过程，不展示回复正文',
          detailNote: '模型直接返回了回复记录，整个过程中读取工具与工作空间保持安静。回复到达与本轮结束是两个独立事实。'
        },
        {
          seq: 3,
          type: 'turn_ended',
          turn: 1,
          step: 3,
          from: 'app',
          to: 'app',
          actionTitle: '应用：本轮正常结束',
          shortLabel: '本轮结束',
          summary: '本轮已结束 · 全程未调用工具',
          detailHeadline: '本轮正常结束 · 应用',
          detailSubline: '无工具对照 · 已确认本轮结束',
          detailNote: '本轮任务已结束。读取工具未参与，不应补造读取步骤。'
        }
      ]
    },

    // 画面 ③–⑤：A 组（成功读取课表与后续）
    groupA: {
      id: 'groupA',
      label: '④–⑤ 样例 A（读取成功与后续）',
      alias: '教学会话 · 02',
      events: [
        {
          seq: 1,
          type: 'prompt_received',
          turn: 1,
          step: 1,
          from: 'questioner',
          to: 'app',
          actionTitle: '提问者 → 应用：发出课堂问题',
          shortLabel: '发出提问',
          summary: '应用已接收本轮任务',
          detailHeadline: '本轮已开始 · 提问者 → 应用',
          detailSubline: '任务入口 · 不展示原始输入正文',
          detailNote: '课堂问题已由提问者交由应用组织。'
        },
        {
          seq: 9,
          type: 'tool_request',
          turn: 1,
          step: 2,
          callNo: 1,
          isSchedule: true,
          targetLabel: '课程安排表',
          from: 'model',
          to: 'app',
          actionTitle: '模型 → 应用：请求读取 · 课程安排表',
          shortLabel: '第1次请求读取',
          summary: '已请求 · 尚未见到返回',
          detailHeadline: '第 1 次读取 · 已请求',
          detailSubline: '模型 → 应用 · 请求对象：课程安排表',
          detailNote: '此时仅有模型向应用发出的读取请求记录，还没有对应的工具返回结果。是否已开始执行：未知。'
        },
        {
          seq: 10,
          type: 'tool_result_success',
          turn: 1,
          step: 3,
          callNo: 1,
          isSchedule: true,
          targetLabel: '课程安排表',
          visibility: 'approved',
          text: APPROVED_SCHEDULE_EXCERPT,
          from: 'tool',
          to: 'app',
          actionTitle: '读取工具 → 应用：读取成功 · 返回课表片段',
          shortLabel: '第1次读取成功',
          summary: APPROVED_SCHEDULE_EXCERPT,
          detailHeadline: '第 1 次读取 · 读取工具 → 应用',
          detailSubline: '课程安排表 · 工具返回 · 仅展示获准片段',
          changes: {
            comparable: true,
            before: '尚未见到这次读取的返回。',
            after: '会话新增了这条读取结果（见上方获准原文，不重复抄录）。',
            requestInclusion: 'unknown',
            unknownText: '下一次模型请求是否包含这条结果：未知。'
          }
        },
        {
          seq: 12,
          type: 'next_step',
          turn: 1,
          step: 4,
          from: 'app',
          to: 'app',
          actionTitle: '应用：进入下一步骤',
          shortLabel: '下一步骤',
          summary: '继续本轮流程 · 课表是否送入模型未知',
          detailHeadline: '进入下一步骤 · 应用',
          detailSubline: '仅记录步骤推进 · 非课表已送入模型的证据',
          detailNote: '应用进入了下一步骤。依据现有观测，无法确认下一次模型请求是否携带了第 1 次读取结果，因此不画“课表送入模型”的连线。'
        },
        {
          seq: 13,
          type: 'model_reply',
          turn: 1,
          step: 5,
          from: 'model',
          to: 'app',
          actionTitle: '模型 → 应用：返回回复记录',
          shortLabel: '回复到达',
          summary: '已记录模型回复 · 不做正确性判定',
          detailHeadline: '模型回复记录已到达 · 模型 → 应用',
          detailSubline: '仅记录回复到达 · 不展示正文，不打“正确”标记',
          detailNote: '已收到模型回复记录。您仍可随时点回“第 1 次请求读取”或“第 1 次读取成功”对照依据。'
        },
        {
          seq: 15,
          type: 'turn_ended',
          turn: 1,
          step: 6,
          from: 'app',
          to: 'app',
          actionTitle: '应用：本轮正常结束',
          shortLabel: '本轮结束',
          summary: '本轮已结束 · 第 1 次读取结果可回查',
          detailHeadline: '本轮正常结束 · 应用',
          detailSubline: '可随时选中任意早先交接进行讲解',
          detailNote: '本轮运行已结束。如需讲解“先请求、后返回”，可直接点击底部的第 1 次请求或第 1 次返回。'
        }
      ]
    },

    // 画面 ③、⑥、⑦：B 组（两次读取失败与正常结束）
    groupB: {
      id: 'groupB',
      label: '⑥–⑦ 样例 B（两次失败与结束）',
      alias: '教学会话 · 03',
      events: [
        {
          seq: 1,
          type: 'prompt_received',
          turn: 1,
          step: 1,
          from: 'questioner',
          to: 'app',
          actionTitle: '提问者 → 应用：发出课堂问题',
          shortLabel: '发出提问',
          summary: '应用已接收本轮任务',
          detailHeadline: '本轮已开始 · 提问者 → 应用',
          detailSubline: '任务入口 · 不展示原始输入正文',
          detailNote: '课堂问题已由提问者交由应用组织。'
        },
        {
          seq: 9,
          type: 'tool_request',
          turn: 1,
          step: 2,
          callNo: 1,
          isSchedule: true,
          targetLabel: '课程安排表',
          from: 'model',
          to: 'app',
          actionTitle: '模型 → 应用：请求读取 · 课程安排表',
          shortLabel: '第1次请求读取',
          summary: '已请求 · 尚未见到返回',
          detailHeadline: '第 1 次读取 · 已请求',
          detailSubline: '模型 → 应用 · 请求对象：课程安排表',
          detailNote: '此时仅有模型向应用发出的读取请求记录，还没有对应的工具返回结果。是否已开始执行：未知。'
        },
        {
          seq: 10,
          type: 'tool_result_failure',
          turn: 1,
          step: 3,
          callNo: 1,
          isSchedule: true,
          targetLabel: '课程安排表',
          errorCategory: '文件未找到',
          from: 'tool',
          to: 'app',
          actionTitle: '读取工具 → 应用：读取失败 · 文件未找到',
          shortLabel: '第1次读取失败',
          summary: '受控原因：文件未找到',
          detailHeadline: '第 1 次读取 · 读取失败',
          detailSubline: '读取工具 → 应用 · 对象：课程安排表',
          detailNote: '工作空间中未找到目标文件。无课程内容、无会话新增对比，缺少证明周一课程的依据。'
        },
        {
          seq: 14,
          type: 'tool_request',
          turn: 1,
          step: 4,
          callNo: 2,
          isSchedule: true,
          targetLabel: '课程安排表',
          from: 'model',
          to: 'app',
          actionTitle: '模型 → 应用：第 2 次请求读取 · 课程安排表',
          shortLabel: '第2次请求读取',
          summary: '第 2 次已请求 · 尚未见到返回',
          detailHeadline: '第 2 次读取 · 已请求',
          detailSubline: '模型 → 应用 · 同名文件的新一次独立调用',
          detailNote: '这是一次新的独立读取请求（第 2 次读取），与第 1 次读取分开编号配对；不写成模型服务重试。是否已开始执行：未知。'
        },
        {
          seq: 15,
          type: 'tool_result_failure',
          turn: 1,
          step: 5,
          callNo: 2,
          isSchedule: true,
          targetLabel: '课程安排表',
          errorCategory: '文件未找到',
          from: 'tool',
          to: 'app',
          actionTitle: '读取工具 → 应用：第 2 次读取失败 · 文件未找到',
          shortLabel: '第2次读取失败',
          summary: '受控原因：文件未找到',
          detailHeadline: '第 2 次读取 · 读取失败',
          detailSubline: '读取工具 → 应用 · 对象：课程安排表',
          detailNote: '第 2 次读取同样因“文件未找到”失败。两次失败可分别点击核对，均无课程内容与会话新增对比。'
        },
        {
          seq: 20,
          type: 'turn_ended',
          turn: 1,
          step: 6,
          from: 'app',
          to: 'app',
          actionTitle: '应用：本轮正常结束',
          shortLabel: '本轮结束',
          summary: '本轮已结束 · 期间存在 2 次读取失败',
          detailHeadline: '本轮正常结束 · 应用',
          detailSubline: '本轮已结束与两次读取失败同时成立',
          detailNote: '本轮运行已正常结束。期间发生的第 1 次和第 2 次读取失败记录依然保留，可独立选取查验。'
        }
      ]
    }
  };

  /**
   * 异常与边界事件构造器（覆盖规格书第 6 节与 T04–T06）
   */
  const ANOMALY_FACTORIES = {
    // 1. 仅请求后本轮明确结束仍缺返回
    endWithoutResult(nextSeq) {
      return {
        seq: nextSeq,
        type: 'turn_ended',
        turn: 1,
        step: nextSeq,
        missingPendingResult: true,
        from: 'app',
        to: 'app',
        actionTitle: '应用：本轮已结束，未见返回',
        shortLabel: '结束·未见返回',
        summary: '本轮已结束 · 仍缺工具返回',
        detailHeadline: '本轮已结束，未见返回',
        detailSubline: '保留先前请求事实 · 不补造结果',
        detailNote: '本轮已明确结束，但始终未见到先前读取请求的返回结果。不自行推断其为执行中或失败。'
      };
    },

    // 2. 成功但无获准片段（4 种可见性严格区分）
    successNoSnippet(nextSeq, callNo, visibility) {
      const map = {
        hidden: {
          tag: '内容已隐藏',
          summary: '读取成功 · 内容已隐藏（未获准展示）',
          note: '已确认读取成功，但返回内容处于受控隐藏策略，此处不补写或猜测课程。'
        },
        truncated: {
          tag: '内容截断',
          summary: '读取成功 · 内容截断（无可展示片段）',
          note: '已确认读取成功，但记录在获准边界处截断，无可展示的课程原文，此处不补写课程。'
        },
        unknown: {
          tag: '可见性未知',
          summary: '读取成功 · 片段内容未知',
          note: '已确认读取成功，但内容可见性未知，不宣称为空，也不补写课程。'
        },
        empty: {
          tag: '确证为空',
          summary: '读取成功 · 返回内容确证为空',
          note: '已确证该次读取返回内容为空（0 字节/无有效行），与隐藏、截断和未知严格区分。'
        }
      };
      const cfg = map[visibility] || map.unknown;
      return {
        seq: nextSeq,
        type: 'tool_result_success',
        turn: 1,
        step: nextSeq,
        callNo: callNo,
        isSchedule: true,
        targetLabel: '课程安排表',
        visibility: visibility,
        visibilityLabel: cfg.tag,
        text: '',
        from: 'tool',
        to: 'app',
        actionTitle: `读取工具 → 应用：读取成功 · ${cfg.tag}`,
        shortLabel: `第${callNo}次成功(${cfg.tag})`,
        summary: cfg.summary,
        detailHeadline: `第 ${callNo} 次读取 · 读取工具 → 应用`,
        detailSubline: `课程安排表 · 已确认成功 · ${cfg.tag}`,
        detailNote: cfg.note,
        changes: {
          comparable: false,
          reason: `本次返回为“${cfg.tag}”，无获准原文片段，不绘制会话新增对比。`
        }
      };
    },

    // 3. 乱序 / 孤立返回（无对应请求，不能归属）
    orphanResult(nextSeq) {
      return {
        seq: nextSeq,
        type: 'orphan_result',
        turn: 1,
        step: nextSeq,
        callNo: null,
        from: null,
        to: null,
        actionTitle: '记录不完整 · 收到无法归属的返回',
        shortLabel: '记录不完整',
        summary: '配对不明 · 不连线、不展示正文',
        detailHeadline: '记录不完整 · 无法确认调用归属',
        detailSubline: '先到结果或缺少配对编号 · 已拦截正文展示',
        detailNote: '收到一条缺少对应请求或配对不明的返回记录。为防止误导，主图不绘制连线，也不展示未经归属的正文内容。'
      };
    },

    // 4. 并行调用事件组（先发 2 次请求，再反序先回第 2 次、后回第 1 次）
    parallelBatch(startSeq, startCallNo) {
      const c1 = startCallNo;
      const c2 = startCallNo + 1;
      return [
        {
          seq: startSeq,
          type: 'tool_request',
          turn: 1,
          step: startSeq,
          callNo: c1,
          isSchedule: true,
          targetLabel: '课程安排表',
          from: 'model',
          to: 'app',
          actionTitle: `模型 → 应用：第 ${c1} 次请求读取 · 课程安排表`,
          shortLabel: `第${c1}次请求(并行)`,
          summary: `第 ${c1} 次已请求 · 尚未见到返回`,
          detailHeadline: `第 ${c1} 次读取 · 已请求（并行调用）`,
          detailSubline: '模型 → 应用 · 按调用编号独立配对',
          detailNote: `这是并行发出的第 ${c1} 次读取请求。系统按调用编号精确配对，不按先后顺序猜测。`
        },
        {
          seq: startSeq + 1,
          type: 'tool_request',
          turn: 1,
          step: startSeq + 1,
          callNo: c2,
          isSchedule: false,
          targetLabel: '教室使用表',
          from: 'model',
          to: 'app',
          actionTitle: `模型 → 应用：第 ${c2} 次请求读取 · 教室使用表`,
          shortLabel: `第${c2}次请求(并行)`,
          summary: `第 ${c2} 次已请求 · 尚未见到返回`,
          detailHeadline: `第 ${c2} 次读取 · 已请求（并行调用）`,
          detailSubline: '模型 → 应用 · 仅命中课程安排表时才称课程安排表',
          detailNote: `这是并行发出的第 ${c2} 次读取请求（对象不同，不混淆名称）。`
        },
        {
          seq: startSeq + 2,
          type: 'tool_result_failure',
          turn: 1,
          step: startSeq + 2,
          callNo: c2,
          isSchedule: false,
          targetLabel: '教室使用表',
          errorCategory: '文件未找到',
          from: 'tool',
          to: 'app',
          actionTitle: `读取工具 → 应用：第 ${c2} 次读取失败 · 文件未找到`,
          shortLabel: `第${c2}次先返(失败)`,
          summary: `第 ${c2} 次调用先返回：文件未找到`,
          detailHeadline: `第 ${c2} 次读取 · 读取失败（按编号归属）`,
          detailSubline: '读取工具 → 应用 · 并行反序返回，精准配对第 2 路',
          detailNote: `虽然第 ${c2} 次调用先于第 ${c1} 次返回，系统仍按调用编号精确配对给第 ${c2} 次请求，不会串线到第 ${c1} 次。`
        },
        {
          seq: startSeq + 3,
          type: 'tool_result_success',
          turn: 1,
          step: startSeq + 3,
          callNo: c1,
          isSchedule: true,
          targetLabel: '课程安排表',
          visibility: 'approved',
          text: APPROVED_SCHEDULE_EXCERPT,
          from: 'tool',
          to: 'app',
          actionTitle: `读取工具 → 应用：第 ${c1} 次读取成功 · 返回课表片段`,
          shortLabel: `第${c1}次后返(成功)`,
          summary: APPROVED_SCHEDULE_EXCERPT,
          detailHeadline: `第 ${c1} 次读取 · 读取工具 → 应用`,
          detailSubline: '课程安排表 · 工具返回 · 仅展示获准片段',
          changes: {
            comparable: true,
            before: '尚未见到这次读取的返回。',
            after: '会话新增了这条读取结果（见上方获准原文，不重复抄录）。',
            requestInclusion: 'unknown',
            unknownText: '下一次模型请求是否包含这条结果：未知。'
          }
        }
      ];
    },

    // 5. 本轮已取消
    turnCanceled(nextSeq) {
      return {
        seq: nextSeq,
        type: 'turn_canceled',
        turn: 1,
        step: nextSeq,
        from: 'app',
        to: 'app',
        actionTitle: '应用：本轮已取消',
        shortLabel: '本轮已取消',
        summary: '已确证取消 · 未说明额外原因',
        detailHeadline: '本轮已取消 · 应用',
        detailSubline: '仅呈现确证的取消事实',
        detailNote: '已收到确证的本轮取消记录。未提供额外原因时不编造审批或失败原因。'
      };
    }
  };

  global.DSH_SCENARIOS = {
    APPROVED_SCHEDULE_EXCERPT,
    CLASSROOM_TOPIC,
    SAFE_SCOPE_LABEL,
    PRESET_PIPELINES,
    ANOMALY_FACTORIES
  };
})(window);
