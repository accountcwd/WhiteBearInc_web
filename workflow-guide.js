(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.WhiteBearWorkflow = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function makeTask(id, status, title, detail, action, actionLabel) {
    return { id, status, title, detail, action: action || "", actionLabel: actionLabel || "查看" };
  }

  function publicInstruction(stage, phase, day) {
    const round = phase === "night" ? "夜晚行动回合" : "白天行动回合";
    return ({
      daily: Number(day) === 1 ? "第1天白天已在栖息地，等待裁判确认后开始夜晚行动" : "等待裁判确认每日技能，随后开始白天行动回合",
      movement: `请按裁判要求提交${round}安排`,
      interaction: `${round}移动完成，请进入裁判指定的讨论组`,
      resolution: `裁判正在结算${round}，请保持当前状态`,
      final: "对局进入终局，请等待最终排名"
    })[stage] || "等待裁判指示";
  }

  // 只使用公屏投影中已有的 day / phase / stage 生成现场提示，避免把裁判私密状态带入公屏。
  function publicFlow(stage, phase, day) {
    const round = phase === "night" ? "夜晚行动回合" : "白天行动回合";
    const currentIndex = Math.max(0, ["daily", "movement", "interaction", "resolution", "final"].indexOf(stage));
    const content = {
      daily: {
        name: "每日声明与准备",
        detail: Number(day) === 1
          ? "第1天白天已按规则完成栖息地停留；请等待裁判确认每日声明后进入夜晚行动。"
          : "每天先由裁判确认每日声明技能，随后开始白天行动回合。",
        next: Number(day) === 1 ? "准备第1天夜晚行动" : "准备白天行动提交"
      },
      movement: {
        name: `${round} · 行动提交`,
        detail: `请按裁判要求提交${round}安排。提交格式以裁判提供的模板为准。`,
        next: "等待裁判确认移动结果"
      },
      interaction: {
        name: `${round} · 楼层交互`,
        detail: "移动已确认，请进入裁判指定的讨论组，并按主持人的安排完成本楼层交互。",
        next: "等待裁判开始事件结算"
      },
      resolution: {
        name: `${round} · 裁判结算`,
        detail: "裁判正在按顺序结算本回合事件。请保持当前状态，等待已确认的公开公告。",
        next: phase === "night" ? "等待日末检查或下一天指示" : "等待夜晚行动回合开始"
      },
      final: {
        name: "终局公布",
        detail: "对局已进入终局。请等待裁判确认最终排名和公开战报。",
        next: "等待最终排名公布"
      }
    };
    const current = content[stage] || { name: "等待裁判指引", detail: "裁判正在准备下一流程。", next: "等待裁判开启流程" };
    const steps = [
      { id: "daily", title: "每日声明", detail: "确认当日公开准备" },
      { id: "movement", title: `${phase === "night" ? "夜晚" : "白天"}行动`, detail: "提交移动或停留安排" },
      { id: "interaction", title: "楼层交互", detail: "进入指定讨论组" },
      { id: "resolution", title: "裁判结算", detail: "等待公开结论" },
      { id: "final", title: "终局公布", detail: "确认最终排名" }
    ].map((item, index) => ({
      ...item,
      status: index < currentIndex ? "done" : index === currentIndex ? "active" : "pending"
    }));
    return { ...current, round, steps };
  }

  function stageName(state) {
    if (!state) return "SETUP · 开局准备";
    return ({
      daily: "01 · 每日技能",
      movement: "02 · 行动与移动",
      interaction: "03 · 讨论与交互",
      resolution: "04 · 事件结算",
      final: "05 · 终局"
    })[state.meta.stage] || String(state.meta.stage || "未知阶段");
  }

  function finish(model, state, context) {
    const tasks = model.tasks || [];
    model.total = tasks.length;
    model.completed = tasks.filter((item) => item.status === "done").length;
    model.remaining = tasks.filter((item) => item.status !== "done").length;
    model.progress = model.total ? Math.round(model.completed / model.total * 100) : 0;
    model.kicker = stageName(state);
    model.alerts = model.alerts || [];
    if (state && state.meta.debug) {
      model.alerts.unshift({ tone: "danger", text: "Debug 已开启：强制操作允许继续，但会在审计日志中标记。" });
      if (model.tone === "active") model.tone = "warning";
    }
    if (state && context.timerRemaining === 0) {
      model.alerts.push({ tone: "warning", text: "本阶段计时已归零，请先口头收束玩家行动。" });
    }
    return model;
  }

  function setupModel(context) {
    const ready = !!context.setupReady;
    const count = Number(context.setupRosterCount || 0);
    return {
      tone: ready ? "active" : "neutral",
      title: ready ? `${count} 人名单已通过检查` : "先完成开局设置",
      summary: ready
        ? "默认参数已经可用。确认局名、计时与 Debug 状态后即可锁定对局。"
        : "修正玩家名或角色分配后，导演台会接管整场推进。",
      tasks: ready ? [
        makeTask("setup-roster", "done", "玩家与角色检查通过", `${count} 名玩家已录入，可使用人数变体。`, "open-setup"),
        makeTask("setup-options", "done", "局名与计时已有默认值", "如需训练或强制裁定，请在创建前开启 Debug。", "open-setup"),
        makeTask("setup-create", "current", "锁定并创建游戏", "创建后先处理第1天每日技能声明。", "create-game", "立即创建")
      ] : [
        makeTask("setup-roster", "current", "核对玩家与唯一角色", "空名、重名和正式局角色重复会阻止开局。", "open-setup", "去修正"),
        makeTask("setup-options", "pending", "确认计时和 Debug 模式", "正式对局建议关闭 Debug。", "open-setup"),
        makeTask("setup-create", "pending", "锁定并创建游戏", "检查通过后才能继续。", "create-game")
      ],
      primary: ready
        ? { action: "create-game", label: `锁定并创建 ${count} 人对局` }
        : { action: "open-setup", label: "前往开局设置" },
      secondary: { action: "open-demo", label: "第一次使用？打开演示" },
      alerts: []
    };
  }

  function dailyModel(state) {
    const initial = !!state.meta.initialSetupPending;
    return {
      tone: "active",
      title: initial ? "先确认开局前技能声明" : `确认第${state.meta.day}天每日技能`,
      summary: initial
        ? "第1天白天行动已按规则记为全员在栖息地停留；确认每日技能后进入夜晚行动回合。"
        : "每天先确认每日技能，再依次完成白天和夜晚两个完整行动回合。",
      tasks: initial ? [
        makeTask("daily-skills", "current", "确认董事长、小丑等每日声明", "技能需在夜晚行动收集前完成。", "open-skills", "打开技能区"),
        makeTask("day-one-system", "done", "第1天白天行动已由系统完成", "全员在各自栖息地停留，已满足本日返巢要求。", "open-players"),
        makeTask("daily-night", "pending", "开始第1天夜晚行动回合", "仍需完整完成移动、楼层交互和事件结算。", "focus-actions")
      ] : [
        makeTask("daily-skills", "current", "确认董事长、小丑等每日声明", "技能需在白天行动收集前完成。", "open-skills", "打开技能区"),
        makeTask("daily-day", "pending", "完成白天行动回合", "移动 → 楼层交互 → 事件结算。", "focus-actions"),
        makeTask("daily-night", "pending", "完成夜晚行动回合", "白天完整结算后，再重复一次行动流程。", "focus-actions")
      ],
      primary: {
        action: "advance-phase",
        label: initial ? "每日技能已确认，进入第1天夜晚行动" : "每日技能已确认，进入白天行动回合"
      },
      secondary: { action: "open-players", label: "核对玩家状态" },
      alerts: []
    };
  }

  function movementModel(state, context) {
    const round = state.round || {};
    const submissions = round.submissions || [];
    const preview = round.movementPreview || [];
    const blockers = submissions.filter((item) => !item.valid);
    const defaulted = submissions.filter((item) => item.defaulted).length;
    const invalidPreview = preview.filter((item) => !item.ok).length;
    const alive = state.players.filter((player) => player.status === "alive").length;

    if (!submissions.length) {
      return {
        tone: "active",
        title: `等待 ${alive} 名玩家提交${state.meta.phase === "day" ? "白天" : "夜晚"}行动`,
        summary: context.actionInputHasText
          ? "行动文本已经录入，下一步只需解析。"
          : "复制统一模板、收齐提交并粘贴到行动录入框。",
        tasks: [
          makeTask("movement-collect", "current", "收齐并粘贴行动文本", "括号、空格和常见中英文标点均可识别。", "focus-actions", "去录入"),
          makeTask("movement-parse", "pending", "解析默认挂机、重复与格式异常", "未提交者默认停留；重复和非法格式仍会阻断。", "parse-actions"),
          makeTask("movement-review", "pending", "预览并确认最终移动", "体力消耗与限制会在确认前展示。", "preview-movement")
        ],
        primary: context.actionInputHasText
          ? { action: "parse-actions", label: "解析已录入行动" }
          : { action: "focus-actions", label: "录入本阶段行动" },
        secondary: { action: "copy-template", label: "复制玩家提交模板" },
        alerts: []
      };
    }

    if (blockers.length && !(state.meta.debug && preview.length)) {
      return {
        tone: "warning",
        title: `有 ${blockers.length} 条提交需要裁判处理`,
        summary: "存在重复提交、未知玩家或无法识别的格式。请修正原始行动文本并重新解析。",
        tasks: [
          makeTask("movement-collect", "blocked", "行动提交尚未通过", `${blockers.length} 条重复、未知玩家或格式异常。`, "focus-actions", "去修正"),
          makeTask("movement-parse", "pending", "重新解析行动", "修正后重新解析会替换当前预览。", "parse-actions"),
          makeTask("movement-review", "pending", "预览并确认最终移动", "异常清零后再继续。", "preview-movement")
        ],
        primary: { action: "focus-actions", label: `修正 ${blockers.length} 条异常提交` },
        secondary: { action: "open-review", label: "查看判定表" },
        alerts: [{ tone: "warning", text: "存在未处理提交，正式模式下不能确认移动。" }]
      };
    }

    if (!preview.length) {
      return {
        tone: defaulted ? "warning" : "active",
        title: defaulted ? `行动解析完成，${defaulted}人默认挂机` : "行动解析通过，等待移动预览",
        summary: `${submissions.filter((item) => item.valid && !item.defaulted).length} 条行动已识别${defaulted ? `；${defaulted}名未提交者按停留处理` : ""}。下一步计算楼层限制、电梯消耗与强制返巢。`,
        tasks: [
          makeTask("movement-collect", "done", "行动已解析", defaulted ? `${defaulted}人未提交，已默认挂机且不阻断流程。` : "没有阻断性提交异常。", "open-review"),
          makeTask("movement-preview", "current", "生成移动判定预览", "预览不会直接修改玩家位置或体力。", "preview-movement", "生成预览"),
          makeTask("movement-confirm", "pending", "裁判确认最终移动", "确认后才会生成私密讨论组。", "apply-movement")
        ],
        primary: { action: "preview-movement", label: "生成移动判定预览" },
        secondary: { action: "open-review", label: "查看行动表" },
        alerts: defaulted ? [{ tone: "warning", text: `${defaulted}人未提交行动，系统已默认停留并写入裁判日志。` }] : []
      };
    }

    const debugForce = blockers.length && state.meta.debug;
    return {
      tone: debugForce || invalidPreview ? "warning" : "active",
      title: invalidPreview ? `${state.meta.phase === "day" ? "白天" : "夜晚"}移动预览完成，${invalidPreview}人被规则拦截` : `${state.meta.phase === "day" ? "白天" : "夜晚"}行动回合移动预览已完成`,
      summary: invalidPreview
        ? "被拦截者会保持原位；请核对判定依据后再确认。"
        : "最终楼层与体力消耗已经计算完毕，等待裁判确认写入。",
      tasks: [
        makeTask("movement-collect", blockers.length ? "blocked" : "done", "行动已解析", blockers.length ? `${blockers.length} 条异常由 Debug 强制保留。` : "提交完整且格式有效。", "open-review"),
        makeTask("movement-preview", "done", "移动判定预览完成", invalidPreview ? `${invalidPreview} 人无法按提交移动。` : "所有移动均可执行。", "open-review"),
        makeTask("movement-confirm", "current", "裁判确认最终移动", "确认操作可撤销；确认后进入楼层交互。", "apply-movement", "确认移动")
      ],
      primary: { action: "apply-movement", label: debugForce ? "Debug 强制确认移动" : invalidPreview ? `确认移动（${invalidPreview} 人保持原位）` : "确认移动并生成讨论组" },
      secondary: { action: "open-review", label: "展开完整判定" },
      alerts: [
        ...(defaulted ? [{ tone: "warning", text: `${defaulted}人未提交行动，系统已默认停留并写入裁判日志。` }] : []),
        ...(invalidPreview ? [{ tone: "warning", text: `${invalidPreview} 条移动因规则限制未执行，确认前请核对。` }] : [])
      ]
    };
  }

  function interactionModel(state) {
    const queueCount = (state.round.eventQueue || []).filter((item) => !item.skipped).length;
    const roomCounts = new Map();
    state.players.filter((player) => player.status === "alive" && !player.invisible).forEach((player) => {
      roomCounts.set(player.roomId, (roomCounts.get(player.roomId) || 0) + 1);
    });
    const groupCount = Array.from(roomCounts.values()).filter((count) => count >= 2).length;
    return {
      tone: "active",
      title: `${state.meta.phase === "day" ? "白天" : "夜晚"}移动已确认，现场分为${groupCount}个讨论组`,
      summary: queueCount
        ? `已经录入 ${queueCount} 项待结算事件。继续补齐楼层效果、投票、攻击和道具后再进入结算。`
        : "按楼层主持私密讨论并录入所有交互；若本阶段没有事件，也要明确确认完成。",
      tasks: [
        makeTask("interaction-groups", "done", "移动与私密分组已生成", `${groupCount} 个多人讨论组可复制给现场工作人员。`, "open-interactions"),
        makeTask("interaction-input", "current", "录入楼层效果、投票、攻击与道具", queueCount ? `当前事件队列已有 ${queueCount} 项。` : "当前尚未加入事件。", "open-interactions", "打开交互区"),
        makeTask("interaction-finish", "pending", "确认所有交互均已录完", "确认后锁定本阶段录入并开始按队列结算。", "enter-resolution")
      ],
      primary: { action: "enter-resolution", label: queueCount ? `交互已录完，结算 ${queueCount} 项事件` : "本阶段无其他交互，进入结算" },
      secondary: { action: "open-interactions", label: "查看讨论组与交互" },
      alerts: []
    };
  }

  function resolutionModel(state) {
    const queue = state.round.eventQueue || [];
    const unresolved = queue.filter((item) => !item.applied && !item.skipped);
    const deaths = (state.pendingDeaths || []).filter((item) => !item.rewardResolved);
    const publicQueue = (state.publicQueue || []).filter((item) => !item.published);
    const tasks = [];
    const hasPriority = deaths.length || unresolved.length;

    if (deaths.length) {
      tasks.push(makeTask("resolution-death", "current", `暂停：确认 ${deaths.length} 个死亡`, "逐次指定凶手、防护消耗和即时击杀奖励。", "open-death-review", "处理死亡"));
    }
    if (unresolved.length) {
      tasks.push(makeTask("resolution-events", deaths.length ? "pending" : "current", `按顺序结算 ${unresolved.length} 项事件`, `下一项：${unresolved[0].text || unresolved[0].kind}。`, "apply-next-event", "结算下一项"));
    }
    if (publicQueue.length) {
      tasks.push(makeTask("resolution-public", hasPriority ? "pending" : "current", `审核 ${publicQueue.length} 条待发布公告`, "公开后如需改判，只能追加更正公告。", "open-public-queue", "审核公告"));
    } else if (tasks.length < 3) {
      tasks.push(makeTask("resolution-finish", hasPriority ? "pending" : "current", `完成${state.meta.phase === "day" ? "白天" : "夜晚"}行动回合`, state.meta.phase === "day" ? "白天完整结算后进入本日夜晚行动回合。" : "夜晚完整结算后执行本日返巢与体力检查。", "advance-phase"));
    }

    let primary;
    let title;
    let tone = "active";
    if (deaths.length) {
      primary = { action: "open-death-review", label: `暂停队列，处理 ${deaths.length} 个死亡` };
      title = "出现死亡，结算已暂停";
      tone = "danger";
    } else if (unresolved.length) {
      primary = { action: "apply-next-event", label: `结算下一项（剩余 ${unresolved.length}）` };
      title = `事件队列剩余 ${unresolved.length} 项`;
    } else if (publicQueue.length) {
      primary = { action: "open-public-queue", label: `审核并发布 ${publicQueue.length} 条公告` };
      title = "私密结算完成，等待公开确认";
    } else {
      primary = { action: "advance-phase", label: state.meta.phase === "day" ? "白天行动已完成，进入夜晚行动" : "夜晚行动已完成，执行日末检查" };
      title = `${state.meta.phase === "day" ? "白天" : "夜晚"}行动回合已全部结清`;
    }

    return {
      tone,
      title,
      summary: `${queue.filter((item) => item.applied || item.skipped).length} 项事件已处理；${deaths.length} 个死亡待确认；${publicQueue.length} 条公告待发布。`,
      tasks,
      primary,
      secondary: { action: "open-events", label: "打开完整事件台" },
      alerts: deaths.length ? [{ tone: "danger", text: "死亡确认完成前，不应继续应用后续事件或推进阶段。" }] : []
    };
  }

  function finalModel(state) {
    const rankingReady = Array.isArray(state.ranking) && state.ranking.length > 0;
    return {
      tone: "active",
      title: rankingReady ? "最终排名草案已生成" : "进入终局排名与赛后导出",
      summary: "裁判拖拽确认最终顺序后，再生成公开战报和完整裁判复盘。",
      tasks: [
        makeTask("final-ranking", rankingReady ? "done" : "current", "生成并确认最终排名", "以裁判最终拖拽顺序为准计算奖励。", "prepare-ranking"),
        makeTask("final-awards", rankingReady ? "current" : "pending", "复核终局奖励", "确认名次与奖励展示无误。", "open-reports"),
        makeTask("final-export", "pending", "导出存档、日志和战报", "公开版不包含任何角色与私密状态。", "open-reports")
      ],
      primary: rankingReady
        ? { action: "open-reports", label: "核对排名并导出战报" }
        : { action: "prepare-ranking", label: "生成最终排名草案" },
      secondary: { action: "open-players", label: "最后核对玩家状态" },
      alerts: []
    };
  }

  function publicAttentionModel(state) {
    const pending = (state.publicQueue || []).filter((item) => !item.published);
    return {
      tone: "warning",
      title: `${pending.length} 条公开信息等待裁判确认`,
      summary: "公屏只接收已经确认发布的内容。审核完成后，导演台会自动返回当前流程。",
      tasks: [
        makeTask("public-attention", "current", `审核并发布 ${pending.length} 条公告`, pending[0] ? `第一条：${pending[0].text}` : "打开公告队列。", "open-public-queue", "立即审核"),
        makeTask("public-resume", "pending", "返回当前现场流程", `发布后继续 ${stageName(state)}。`, "open-events")
      ],
      primary: { action: "open-public-queue", label: `审核 ${pending.length} 条待发布公告` },
      secondary: { action: "open-public", label: "查看玩家公屏" },
      alerts: [{ tone: "warning", text: "未确认内容不会显示在玩家公屏。" }]
    };
  }

  function compactNames(players) {
    const names = players.map((player) => player.name);
    return names.length > 4 ? `${names.slice(0, 4).join("、")}等${names.length}人` : names.join("、");
  }

  function buildStrategicSnapshot(state) {
    if (!state) {
      return {
        metrics: [
          { id: "alive", label: "楼内存活", value: "—", detail: "等待开局", tone: "neutral" },
          { id: "hp", label: "濒危血量", value: "—", detail: "血量≤1", tone: "neutral" },
          { id: "sta", label: "体力归零", value: "—", detail: "日末会掉血", tone: "neutral" },
          { id: "habitat", label: "两回合未返巢", value: "—", detail: "夜晚结束后检查", tone: "neutral" },
          { id: "rescue", label: "最高外援", value: "—", detail: "累计3次逃出", tone: "neutral" },
          { id: "combat", label: "属性峰值", value: "—", detail: "武力 / 智力", tone: "neutral" },
          { id: "toxin", label: "现有剧毒", value: "—", detail: "优先于攻击", tone: "neutral" }
        ],
        alerts: [],
        thresholds: { toxinCraft: 3, secretaryLocked: false }
      };
    }

    const alive = state.players.filter((player) => player.status === "alive");
    const critical = alive.filter((player) => player.stats.hp <= 1);
    const injured = alive.filter((player) => player.stats.hp < player.stats.maxHp);
    const exhausted = alive.filter((player) => player.stats.sta <= 0);
    const lowStamina = alive.filter((player) => player.stats.sta <= 1);
    const endDayLethal = alive.filter((player) => player.visitedHabitatDay && player.stats.hp <= 1 && player.stats.sta <= 0);
    const habitatMissing = alive.filter((player) => !player.visitedHabitatDay);
    const habitatDeadline = state.meta.phase === "night";
    const rescueMax = alive.reduce((max, player) => Math.max(max, Number(player.items.rescue || 0)), 0);
    const rescueLeaders = alive.filter((player) => Number(player.items.rescue || 0) === rescueMax && rescueMax > 0);
    const maxStr = alive.reduce((max, player) => Math.max(max, Number(player.stats.str || 0)), 0);
    const maxInt = alive.reduce((max, player) => Math.max(max, Number(player.stats.int || 0)), 0);
    const strLeaders = alive.filter((player) => Number(player.stats.str || 0) === maxStr);
    const intLeaders = alive.filter((player) => Number(player.stats.int || 0) === maxInt);
    const toxinTotal = alive.reduce((sum, player) => sum + Number(player.items.toxins || 0), 0);
    const chemicalsTotal = alive.reduce((sum, player) => sum + Number(player.items.chemicals || 0), 0);
    const toxinCraft = alive.length < 9 ? 2 : 3;
    const secretaryLocked = alive.length % 2 === 1;
    const pendingDeaths = (state.pendingDeaths || []).filter((item) => !item.rewardResolved);
    const alerts = [];

    if (pendingDeaths.length) alerts.push({ tone: "danger", title: `${pendingDeaths.length}个死亡尚未确认`, detail: "必须先确认凶手、防护与即时奖励。" });
    if (endDayLethal.length) alerts.push({ tone: "danger", title: `${endDayLethal.length}人面临日末致命掉血`, detail: `${compactNames(endDayLethal)}血量≤1且体力为0；泡泡可能抵挡，防弹衣不能。` });
    if (habitatMissing.length) alerts.push({ tone: habitatDeadline ? "danger" : "warning", title: `${habitatMissing.length}人尚未访问栖息地`, detail: habitatDeadline ? `${compactNames(habitatMissing)}；夜晚行动结束后将无视防护精神崩溃。` : `${compactNames(habitatMissing)}；仍可在夜晚行动回合完成返巢。` });
    if (critical.length) alerts.push({ tone: "danger", title: `${critical.length}人仅剩1点血量`, detail: compactNames(critical) });
    if (exhausted.length) alerts.push({ tone: "warning", title: `${exhausted.length}人体力为0`, detail: `${compactNames(exhausted)}；日末血量-1，除免耗角色外不能使用电梯或付费技能。` });
    if (rescueMax >= 2) alerts.push({ tone: "warning", title: "有人距离外援逃生只差1次成功", detail: `${compactNames(rescueLeaders)}：${rescueMax}/3。` });
    if (toxinTotal) alerts.push({ tone: "warning", title: `场上持有${toxinTotal}个剧毒物`, detail: "剧毒造成致死性伤害，并且先于攻击结算。" });
    if (secretaryLocked) alerts.push({ tone: "info", title: "楼内存活人数为单数", detail: "17层秘书室当前禁止非保镖进入。" });
    if (alive.length <= 3 && alive.length > 1) alerts.push({ tone: "warning", title: `终局临近：楼内仅剩${alive.length}人`, detail: "楼内只剩1人时游戏结束。" });
    if (state.meta.day >= 5) alerts.push({ tone: "warning", title: "地下室关闭规则已经生效", detail: "禁止新进入；内部人员只可离开。" });

    return {
      metrics: [
        { id: "alive", label: "楼内存活", value: `${alive.length}/${state.players.length}`, detail: secretaryLocked ? "单数 · 17层受限" : "双数 · 17层开放", tone: alive.length <= 3 ? "warning" : secretaryLocked ? "info" : "good" },
        { id: "hp", label: "濒危血量", value: String(critical.length), detail: `${injured.length}人已受伤`, tone: critical.length ? "danger" : injured.length ? "warning" : "good" },
        { id: "sta", label: "体力归零", value: String(exhausted.length), detail: `${lowStamina.length}人体力≤1`, tone: exhausted.length ? "danger" : lowStamina.length ? "warning" : "good" },
        { id: "habitat", label: "两回合未返巢", value: String(habitatMissing.length), detail: habitatMissing.length ? habitatDeadline ? "夜晚结束后崩溃" : "夜晚仍可补返巢" : "本日已满足要求", tone: habitatMissing.length ? habitatDeadline ? "danger" : "warning" : "good" },
        { id: "rescue", label: "最高外援", value: `${rescueMax}/3`, detail: rescueLeaders.length ? compactNames(rescueLeaders) : "尚无成功记录", tone: rescueMax >= 2 ? "warning" : "neutral" },
        { id: "combat", label: "属性峰值", value: `武${maxStr} · 智${maxInt}`, detail: `武：${compactNames(strLeaders)} / 智：${compactNames(intLeaders)}`, tone: "neutral" },
        { id: "toxin", label: "现有剧毒", value: String(toxinTotal), detail: `合成门槛${toxinCraft} · 化学物${chemicalsTotal}`, tone: toxinTotal ? "danger" : chemicalsTotal ? "warning" : "neutral" }
      ],
      alerts,
      thresholds: { toxinCraft, secretaryLocked }
    };
  }

  function buildDirectorModel(state, context) {
    const safeContext = Object.assign({
      setupReady: false,
      setupRosterCount: 0,
      actionInputHasText: false,
      timerRemaining: null
    }, context || {});
    if (!state) return finish(setupModel(safeContext), null, safeContext);
    if ((state.pendingDeaths || []).some((item) => !item.rewardResolved)) {
      return finish(resolutionModel(state, safeContext), state, safeContext);
    }
    if (state.meta.stage !== "resolution" && (state.publicQueue || []).some((item) => !item.published)) {
      return finish(publicAttentionModel(state), state, safeContext);
    }
    const model = ({
      daily: dailyModel,
      movement: movementModel,
      interaction: interactionModel,
      resolution: resolutionModel,
      final: finalModel
    })[state.meta.stage];
    if (!model) {
      return finish({
        tone: "warning",
        title: "无法识别当前流程节点",
        summary: "请在 Debug 台检查阶段字段，或撤销最近一次状态修改。",
        tasks: [makeTask("unknown", "blocked", "恢复到有效流程节点", String(state.meta.stage || "空阶段"), "open-debug")],
        primary: { action: "open-debug", label: "打开 Debug 台检查" },
        secondary: { action: "open-history", label: "查看历史恢复" },
        alerts: [{ tone: "danger", text: "未知阶段已阻断自动推进。" }]
      }, state, safeContext);
    }
    return finish(model(state, safeContext), state, safeContext);
  }

  return { buildDirectorModel, buildStrategicSnapshot, publicInstruction, publicFlow };
});
