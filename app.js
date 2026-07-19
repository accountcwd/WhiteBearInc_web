(function () {
  "use strict";

  const Rules = window.WhiteBearRules;
  const Core = window.WhiteBearCore;
  const Workflow = window.WhiteBearWorkflow;
  const History = window.WhiteBearHistory;
  const STORAGE_KEY = "whitebear-console-v1";
  const PUBLIC_KEY = "whitebear-public-v1";
  const NAMED_KEY = "whitebear-named-saves-v1";
  const GUIDE_KEY = "whitebear-guide-seen-v1";
  const DIRECTOR_COLLAPSE_KEY = "whitebear-director-collapsed-v1";
  const MAX_HISTORY = 160;
  const STORAGE_BUDGET = 3600000;
  const $ = (selector, root) => (root || document).querySelector(selector);
  const $$ = (selector, root) => Array.from((root || document).querySelectorAll(selector));
  const esc = (value) => String(value == null ? "" : value)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  const clone = Core.clone;
  const rosterRoleOptions = () => Rules.rosterRoles || Rules.roles;
  const channel = "BroadcastChannel" in window ? new BroadcastChannel("whitebear-public-channel") : null;
  let toastTimer = null;
  let setupRoster = [];
  let activeTab = "setup";
  let demoChecks = [];
  let directorCollapsed = false;
  let decisionResolver = null;
  let decisionFields = [];
  let appData = { state: null, past: [], future: [], branches: [] };

  function toast(message, error) {
    const el = $("#toast");
    if (!el) return;
    el.textContent = message;
    el.className = `toast show${error ? " error" : ""}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = "toast"; }, 2800);
  }

  function closeDecision(value) {
    const modal = $("#decision-modal");
    if (modal) modal.classList.add("hidden");
    const resolve = decisionResolver;
    decisionResolver = null;
    decisionFields = [];
    if (resolve) resolve(value);
  }

  function decisionOption(option) {
    return typeof option === "object" ? option : { value: option, label: option };
  }

  function renderDecisionField(field) {
    const dependency = field.showWhen ? ` data-show-name="${esc(field.showWhen.name)}" data-show-value="${esc(field.showWhen.value)}"` : "";
    const required = field.required ? " required" : "";
    const options = (field.options || []).map(decisionOption);
    let control = "";
    if (field.type === "select") {
      control = `<select name="${esc(field.name)}"${required}>${field.placeholder ? `<option value="">${esc(field.placeholder)}</option>` : ""}${options.map((option) => `<option value="${esc(option.value)}"${String(option.value) === String(field.value == null ? "" : field.value) ? " selected" : ""}>${esc(option.label)}</option>`).join("")}</select>`;
    } else if (field.type === "textarea") {
      control = `<textarea name="${esc(field.name)}" placeholder="${esc(field.placeholder || "")}"${required}>${esc(field.value || "")}</textarea>`;
    } else {
      control = `<input name="${esc(field.name)}" type="${esc(field.type || "text")}" value="${esc(field.value == null ? "" : field.value)}"${field.min != null ? ` min="${esc(field.min)}"` : ""}${field.max != null ? ` max="${esc(field.max)}"` : ""}${field.placeholder ? ` placeholder="${esc(field.placeholder)}"` : ""}${required}>`;
    }
    return `<label class="decision-field"${dependency}><span>${esc(field.label)}</span>${control}${field.helper ? `<small>${esc(field.helper)}</small>` : ""}</label>`;
  }

  function updateDecisionDependencies() {
    const form = $("#decision-form");
    if (!form) return;
    $$('[data-show-name]', form).forEach((field) => {
      const source = form.elements[field.dataset.showName];
      const visible = source && String(source.value) === field.dataset.showValue;
      field.classList.toggle("hidden", !visible);
      $$('input, select, textarea', field).forEach((control) => { control.disabled = !visible; });
    });
  }

  function askDecision(config) {
    if (decisionResolver) closeDecision(null);
    decisionFields = config.fields || [];
    $("#decision-kicker").textContent = config.kicker || "REFEREE DECISION";
    $("#decision-title").textContent = config.title || "裁判确认";
    $("#decision-summary").textContent = config.summary || "请核对本次结算参数。";
    $("#decision-confirm").textContent = config.confirmLabel || "确认";
    const rule = $("#decision-rule");
    rule.textContent = config.rule || "";
    rule.classList.toggle("hidden", !config.rule);
    $("#decision-fields").innerHTML = decisionFields.map(renderDecisionField).join("");
    const modal = $("#decision-modal");
    modal.classList.remove("hidden");
    updateDecisionDependencies();
    $("#decision-form").onchange = updateDecisionDependencies;
    $("#decision-form").onsubmit = (event) => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(event.currentTarget).entries());
      for (const field of decisionFields) if (field.type === "number" && data[field.name] !== undefined) data[field.name] = Number(data[field.name]);
      closeDecision(data);
    };
    $("#decision-cancel").onclick = () => closeDecision(null);
    $("#decision-close").onclick = () => closeDecision(null);
    modal.onclick = (event) => { if (event.target === modal) closeDecision(null); };
    requestAnimationFrame(() => {
      const first = $('input:not(:disabled), select:not(:disabled), textarea:not(:disabled)', $("#decision-form"));
      if (first) first.focus();
    });
    return new Promise((resolve) => { decisionResolver = resolve; });
  }

  function setDirectorCollapsed(collapsed, remember = true) {
    directorCollapsed = !!collapsed;
    const root = $("#director-console");
    const button = $("#director-collapse");
    if (!root || !button) return;
    root.classList.toggle("is-collapsed", directorCollapsed);
    button.textContent = directorCollapsed ? "展开导演台" : "收起导演台";
    button.setAttribute("aria-expanded", String(!directorCollapsed));
    button.title = directorCollapsed ? "展开现场导演台" : "收起现场导演台";
    if (remember) {
      try { localStorage.setItem(DIRECTOR_COLLAPSE_KEY, directorCollapsed ? "1" : "0"); } catch (_) {}
    }
  }

  function restoreDirectorCollapse() {
    try { directorCollapsed = localStorage.getItem(DIRECTOR_COLLAPSE_KEY) === "1"; } catch (_) {}
    setDirectorCollapsed(directorCollapsed, false);
  }

  function formatTime(seconds) {
    const safe = Math.max(0, Number(seconds) || 0);
    return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(Math.floor(safe % 60)).padStart(2, "0")}`;
  }

  function phaseLabel(phase) {
    return phase === "day" ? "白天" : "夜晚";
  }

  function actionRoundLabel(phase) {
    return phase === "day" ? "白天行动回合" : "夜晚行动回合";
  }

  function stageLabel(stage) {
    return ({ daily: "每日技能", movement: "移动录入", interaction: "楼层交互", resolution: "事件结算", final: "终局" })[stage] || stage || "SETUP";
  }

  function statusLabel(status) {
    return ({ alive: "楼内存活", dead: "死亡", escaped: "已逃出" })[status] || status;
  }

  function calculatedTimer(timer) {
    if (!timer) return 0;
    if (!timer.running || !timer.endsAt) return timer.remaining;
    return Math.max(0, Math.ceil((new Date(timer.endsAt).getTime() - Date.now()) / 1000));
  }

  function initPublic() {
    $("#judge-app").classList.add("hidden");
    $("#public-app").classList.remove("hidden");
    let projection = null;
    try { projection = JSON.parse(localStorage.getItem(PUBLIC_KEY) || "null"); } catch (_) {}
    const receive = (data) => {
      if (data && data.schema === "white-bear-public") {
        projection = data;
        renderPublic(projection);
      }
    };
    if (channel) channel.addEventListener("message", (event) => receive(event.data));
    window.addEventListener("message", (event) => receive(event.data));
    window.addEventListener("storage", (event) => {
      if (event.key === PUBLIC_KEY && event.newValue) {
        try { receive(JSON.parse(event.newValue)); } catch (_) {}
      }
    });
    renderPublic(projection);
    setInterval(() => renderPublic(projection), 500);
  }

  function renderPublic(projection) {
    if (!projection) {
      $("#public-phase").textContent = "等待裁判后台连接";
      $("#public-stage-name").textContent = "现场指引";
      $("#public-instruction").textContent = "等待裁判指示";
      $("#public-stage-detail").textContent = "裁判连接后会在此显示本阶段的公开说明。";
      $("#public-next-step").textContent = "等待裁判开启流程";
      $("#public-timer-caption").textContent = "本阶段剩余";
      $("#public-flow-caption").textContent = "所有公开提示都会在这里同步更新。";
      $("#public-flow").innerHTML = `<li class="active"><span>1</span><div><strong>等待裁判开启</strong><small>请留意现场指示</small></div></li>`;
      return;
    }
    const flow = Workflow.publicFlow(projection.stage, projection.phase, projection.day);
    $("#public-title").textContent = projection.title || "白熊公司";
    $("#public-phase").textContent = `第${projection.day}天 · ${actionRoundLabel(projection.phase)} · ${stageLabel(projection.stage)}`;
    $("#public-stage-name").textContent = flow.name;
    $("#public-instruction").textContent = Workflow.publicInstruction(projection.stage, projection.phase, projection.day);
    $("#public-stage-detail").textContent = flow.detail;
    $("#public-next-step").textContent = flow.next;
    $("#public-flow-caption").textContent = `当前：${flow.name}。${flow.detail}`;
    $("#public-timer").textContent = formatTime(calculatedTimer(projection.timer));
    $("#public-timer-caption").textContent = projection.timer && projection.timer.running ? "本阶段剩余" : "计时等待裁判开始";
    $("#public-flow").innerHTML = flow.steps.map((item, index) => `
      <li class="${esc(item.status)}"><span>${index + 1}</span><div><strong>${esc(item.title)}</strong><small>${esc(item.detail)}</small></div></li>`).join("");
    const alive = projection.players.filter((player) => player.status === "alive");
    const dead = projection.players.filter((player) => player.status === "dead");
    const escaped = projection.players.filter((player) => player.status === "escaped");
    $("#public-alive-count").textContent = alive.length;
    $("#public-dead-count").textContent = dead.length;
    $("#public-escaped-count").textContent = escaped.length;
    $("#public-roster").innerHTML = projection.players.map((player) => `
      <div class="public-player ${esc(player.status)}">
        <strong>${esc(player.name)}</strong><span>${esc(statusLabel(player.status))}</span>
      </div>`).join("");
    const notices = projection.announcements.slice().reverse();
    $("#public-feed").innerHTML = notices.length ? notices.map((item) => `
      <article class="public-notice ${esc(item.type)}">
        <strong>${esc(item.text)}</strong>
        <time>${esc(item.publishedAt ? new Date(item.publishedAt).toLocaleString("zh-CN") : "")}</time>
      </article>`).join("") : `<p class="empty">等待裁判发布公告</p>`;
  }

  function loadAppData() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.state && Core.validateSave(parsed.state).ok) appData = History.normalizeAppData(parsed);
      }
    } catch (error) {
      console.warn(error);
      toast("自动存档读取失败，已使用空白状态", true);
    }
    appData.past = Array.isArray(appData.past) ? appData.past : [];
    appData.future = Array.isArray(appData.future) ? appData.future : [];
    appData.branches = Array.isArray(appData.branches) ? appData.branches : [];
    appData = History.normalizeAppData(appData);
  }

  function persist() {
    if (appData.state) appData.state.meta.updatedAt = new Date().toISOString();
    try {
      const compacted = History.pruneToBudget(appData, STORAGE_BUDGET, 24);
      if (!compacted.withinBudget) throw new Error("自动存档超过安全容量");
      localStorage.setItem(STORAGE_KEY, JSON.stringify(appData));
      const prunedCount = compacted.past + compacted.future + compacted.branches;
      $("#save-status").textContent = appData.state ? `已自动保存 · ${new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}${prunedCount ? " · 历史已压缩" : ""}` : "等待开局";
      if (prunedCount) console.warn("为保证自动保存容量，已清理较旧历史", compacted);
    } catch (error) {
      toast("浏览器自动保存空间不足，请立即导出JSON", true);
      console.error(error);
    }
    broadcastPublic();
  }

  function broadcastPublic() {
    if (!appData.state) return;
    const projection = Core.publicProjection(appData.state);
    const validation = Core.validatePublicProjection(projection);
    if (!validation.ok) {
      toast(`公屏投影包含私密字段：${validation.forbidden.join("、")}`, true);
      return;
    }
    try { localStorage.setItem(PUBLIC_KEY, JSON.stringify(projection)); } catch (_) {}
    if (channel) channel.postMessage(projection);
  }

  function commit(label, mutator, debug) {
    if (!appData.state) return toast("请先创建游戏", true);
    const before = clone(appData.state);
    try {
      mutator(appData.state);
      appData.state.events.push(Core.makeEvent(debug ? "debug" : "audit", label, { debug: !!debug }));
    } catch (error) {
      appData.state = before;
      toast(error.message || String(error), true);
      return false;
    }
    if (appData.future.length) {
      appData.branches.push(History.branchFromFuture(before, appData.future, label));
      appData.branches = appData.branches.slice(-6);
    }
    appData.past.push(History.createEntry(label, before, appData.state));
    appData.past = appData.past.slice(-MAX_HISTORY);
    appData.future = [];
    persist();
    renderAll();
    toast(label);
    return true;
  }

  function undo() {
    const item = appData.past.pop();
    if (!item || !appData.state) return toast("没有可撤销操作", true);
    appData.future.push(item);
    appData.state = History.undoState(appData.state, item);
    persist();
    renderAll();
    toast(`已撤销：${item.label}`);
  }

  function redo() {
    const item = appData.future.pop();
    if (!item || !appData.state) return toast("没有可重做操作", true);
    appData.state = History.redoState(appData.state, item);
    appData.past.push(item);
    persist();
    renderAll();
    toast(item.label);
  }

  function defaultRoster() {
    setupRoster = Rules.roles.map((role, index) => ({ name: `玩家${index + 1}`, roleId: role.id }));
    renderSetupRoster();
  }

  function addRosterPlayer() {
    syncSetupRoster();
    const used = new Set(setupRoster.map((item) => item.roleId));
    const nextRole = Rules.roles.find((role) => !used.has(role.id)) || (Rules.extraRoles && Rules.extraRoles[0]) || Rules.roles[0];
    setupRoster.push({ name: `玩家${setupRoster.length + 1}`, roleId: nextRole.id });
    renderSetupRoster();
  }

  function removeRosterPlayer(index) {
    syncSetupRoster();
    setupRoster.splice(index, 1);
    renderSetupRoster();
  }

  function renderSetupRoster() {
    const body = $("#setup-roster-body");
    body.innerHTML = setupRoster.map((entry, index) => {
      const role = Rules.roleById[entry.roleId] || Rules.roles[index % Rules.roles.length];
      return `<tr data-index="${index}">
        <td>${index + 1}</td>
        <td><input class="roster-name" value="${esc(entry.name)}" aria-label="玩家${index + 1}名称"></td>
        <td><select class="roster-role">${rosterRoleOptions().map((item) => `<option value="${item.id}"${item.id === entry.roleId ? " selected" : ""}>${esc(item.name)}</option>`).join("")}</select></td>
        <td class="roster-floor">${role.floor}层</td>
        <td class="roster-stats">血${role.hp} / 武${role.str} / 智${role.int} / 体${role.sta}</td>
        <td><button class="remove-roster small" data-index="${index}" type="button">移除</button></td>
      </tr>`;
    }).join("");
    checkRoster();
    if ($("#director-console")) renderDirector();
  }

  function syncSetupRoster() {
    setupRoster = $$("#setup-roster-body tr").map((row) => ({
      name: $(".roster-name", row).value.trim(),
      roleId: $(".roster-role", row).value
    }));
  }

  function checkRoster() {
    syncSetupRoster();
    const names = setupRoster.map((item) => item.name);
    const roles = setupRoster.map((item) => item.roleId);
    const debug = $("#setup-debug").checked;
    const issues = [];
    const warnings = [];
    if (setupRoster.length === 0) issues.push("至少1名玩家");
    if (!debug && setupRoster.length !== 18) warnings.push(`非18人变体：${setupRoster.length}人`);
    if (names.some((name) => !name)) issues.push("存在空名");
    if (new Set(names).size !== names.length) issues.push("玩家重名");
    const uniqueRoles = roles.filter((roleId) => !(Rules.roleById[roleId] && Rules.roleById[roleId].allowDuplicate));
    if (!debug && new Set(uniqueRoles).size !== uniqueRoles.length) issues.push("规则角色重复");
    if (debug && new Set(uniqueRoles).size !== uniqueRoles.length) warnings.push("Debug允许规则角色重复");
    const extraCount = roles.filter((roleId) => Rules.roleById[roleId] && Rules.roleById[roleId].allowDuplicate).length;
    if (extraCount) warnings.push(`含${extraCount}名无专属角色`);
    const badge = $("#roster-check");
    badge.textContent = issues.length ? issues.join(" · ") : [`${setupRoster.length}人 · 检查通过`, ...warnings].join(" · ");
    badge.className = `badge ${issues.length ? "danger" : warnings.length ? "warning" : "success"}`;
    return !issues.length;
  }

  function isSetupRosterReady() {
    const names = setupRoster.map((item) => String(item.name || "").trim());
    const roles = setupRoster.map((item) => item.roleId);
    const debug = $("#setup-debug").checked;
    if (!setupRoster.length || names.some((name) => !name) || new Set(names).size !== names.length) return false;
    const uniqueRoles = roles.filter((roleId) => !(Rules.roleById[roleId] && Rules.roleById[roleId].allowDuplicate));
    return debug || new Set(uniqueRoles).size === uniqueRoles.length;
  }

  function createGame() {
    syncSetupRoster();
    if (!checkRoster()) return toast("请先修正玩家与角色映射", true);
    if (appData.state && !window.confirm("当前已有对局。创建新游戏会保留在历史分支之外，建议先导出存档。继续吗？")) return;
    try {
      const state = Core.createInitialState(setupRoster.map((item, index) => ({ id: `p${index + 1}`, ...item })), {
        debug: $("#setup-debug").checked,
        title: $("#game-title").value.trim() || "白熊公司"
      });
      const minutes = Math.max(1, Number($("#timer-minutes").value) || 5);
      state.settings.actionTimerMinutes = minutes;
      state.timer = { running: false, duration: minutes * 60, remaining: minutes * 60, endsAt: null };
      appData = { state, past: [], future: [], branches: [] };
      activeTab = "round";
      $("#action-input").value = "";
      persist();
      renderAll();
      toast("游戏已创建：第1天白天已系统停留；确认每日技能后进入夜晚行动回合");
    } catch (error) {
      toast(error.message, true);
    }
  }

  function renderHeader() {
    const state = appData.state;
    $("#session-phase").textContent = state ? `第${state.meta.day}天 · ${actionRoundLabel(state.meta.phase)}` : "尚未开局";
    $("#session-stage").textContent = state ? stageLabel(state.meta.stage) : "SETUP";
    $("#judge-timer").textContent = formatTime(state ? calculatedTimer(state.timer) : 300);
    $("#undo-button").disabled = !appData.past.length;
    $("#redo-button").disabled = !appData.future.length;
    $("#timer-toggle").disabled = !state;
    $("#timer-reset").disabled = !state;
    $("#timer-toggle").textContent = state && state.timer.running ? "暂停计时" : "开始计时";
  }

  function renderGuide() {
    const state = appData.state;
    const enter = $("#guide-enter-tool");
    const once = $("#guide-enter-once");
    if (state) {
      $("#guide-current-state").textContent = `当前已有对局：${state.meta.title} · 第${state.meta.day}天${actionRoundLabel(state.meta.phase)} · ${stageLabel(state.meta.stage)}。`;
      enter.textContent = "已了解，继续当前对局";
      once.textContent = "暂时返回对局，下次仍显示";
    } else {
      $("#guide-current-state").textContent = "当前尚未创建对局；开始使用后会进入开局设置。";
      enter.textContent = "已了解，进入开局设置";
      once.textContent = "暂时进入，下次仍显示";
    }
  }

  function enterToolFromGuide(remember) {
    try {
      if (remember) localStorage.setItem(GUIDE_KEY, "1");
      else localStorage.removeItem(GUIDE_KEY);
    } catch (_) {}
    navigateTo(appData.state ? "round" : "setup", appData.state ? "#tab-round" : "#tab-setup");
  }

  function openDemoFromGuide() {
    navigateTo("demo", "#tab-demo");
    toast("建议先一键跑完整演示，再创建演示局手动练习");
  }

  function renderDirector() {
    const state = appData.state;
    const model = Workflow.buildDirectorModel(state, {
      setupReady: isSetupRosterReady(),
      setupRosterCount: setupRoster.length,
      actionInputHasText: !!($("#action-input").value || "").trim(),
      timerRemaining: state ? calculatedTimer(state.timer) : null
    });
    const strategic = Workflow.buildStrategicSnapshot(state);
    const root = $("#director-console");
    root.dataset.tone = model.tone || "active";
    $("#director-kicker").textContent = model.kicker;
    $("#director-stage-badge").textContent = state ? stageLabel(state.meta.stage) : "SETUP";
    $("#director-stage-badge").className = `badge ${model.tone === "danger" ? "danger" : model.tone === "warning" ? "warning" : model.tone === "active" ? "success" : "neutral"}`;
    $("#director-title").textContent = model.title;
    $("#director-compact-kicker").textContent = `${model.kicker} · ${state ? phaseLabel(state.meta.phase) : "开局准备"}`;
    $("#director-compact-title").textContent = model.title;
    $("#director-summary").textContent = model.summary;
    $("#director-remaining").textContent = model.remaining;
    $("#director-progress-text").textContent = `${model.completed} / ${model.total}`;
    $("#director-progress-bar").style.width = `${model.progress}%`;
    const hasPendingDeath = !!(state && state.pendingDeaths.some((item) => !item.rewardResolved));
    const strategicAlerts = strategic.alerts.filter((item) => !(hasPendingDeath && item.title.includes("死亡"))).slice(0, 2);
    const directorAlerts = model.alerts.concat(strategicAlerts.map((item) => ({ tone: item.tone, text: `${item.title}：${item.detail}` })));
    $("#director-alerts").innerHTML = directorAlerts.length ? directorAlerts.map((item) => `
      <div class="director-alert ${esc(item.tone)}"><span>${item.tone === "danger" ? "!" : "i"}</span><strong>${esc(item.text)}</strong></div>`).join("") : "";
    $("#director-task-list").innerHTML = model.tasks.map((item, index) => `
      <li class="director-task ${esc(item.status)}">
        <span class="director-task-marker">${item.status === "done" ? "✓" : item.status === "blocked" ? "!" : index + 1}</span>
        <div><strong>${esc(item.title)}</strong><p>${esc(item.detail)}</p></div>
        ${item.action && item.status !== "pending" ? `<button class="director-task-action" data-director-action="${esc(item.action)}" type="button">${esc(item.actionLabel)}</button>` : ""}
      </li>`).join("");
    const primary = $("#director-primary");
    primary.textContent = model.primary.label;
    primary.dataset.directorAction = model.primary.action;
    const secondary = $("#director-secondary");
    if (model.secondary) {
      secondary.classList.remove("hidden");
      secondary.textContent = model.secondary.label;
      secondary.dataset.directorAction = model.secondary.action;
    } else {
      secondary.classList.add("hidden");
      secondary.dataset.directorAction = "";
    }
    $("#director-vitals").innerHTML = strategic.metrics.map((item) => `
      <article class="director-vital ${esc(item.tone)}">
        <span>${esc(item.label)}</span><strong>${esc(item.value)}</strong><small>${esc(item.detail)}</small>
      </article>`).join("");
  }

  function navigateTo(tab, selector, focus) {
    switchTab(tab);
    requestAnimationFrame(() => {
      const target = selector ? $(selector) : $(`#tab-${tab}`);
      if (!target) return;
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      if (focus && typeof target.focus === "function") target.focus();
    });
  }

  function enterResolution() {
    if (!appData.state) return toast("请先创建游戏", true);
    const count = (appData.state.round.eventQueue || []).filter((item) => !item.skipped).length;
    const promptText = count
      ? `确认所有楼层交互均已录入，并开始结算 ${count} 项事件？该操作可撤销。`
      : "确认本阶段没有其他楼层交互，并进入空队列结算？该操作可撤销。";
    if (!confirm(promptText)) return;
    activeTab = "events";
    commit("确认交互录入完成，进入事件结算", (state) => {
      state.round.interactionComplete = true;
      state.meta.stage = "resolution";
    });
  }

  function runDirectorAction(action) {
    if (!action) return;
    const actions = {
      "open-setup": () => navigateTo("setup", "#tab-setup"),
      "open-demo": () => navigateTo("demo", "#tab-demo"),
      "open-skills": () => navigateTo("round", "#skill-panel"),
      "focus-actions": () => navigateTo("round", "#action-input", true),
      "open-review": () => navigateTo("round", "#movement-review-panel"),
      "open-interactions": () => navigateTo("round", "#interaction-panel"),
      "open-players": () => navigateTo("players", "#tab-players"),
      "open-public": () => $("#open-public").click(),
      "open-events": () => navigateTo("events", "#tab-events"),
      "open-death-review": () => navigateTo("events", "#death-review-panel"),
      "open-public-queue": () => navigateTo("events", "#public-queue-panel"),
      "open-debug": () => navigateTo("debug", "#tab-debug"),
      "open-history": () => navigateTo("history", "#tab-history"),
      "open-reports": () => navigateTo("reports", "#tab-reports"),
      "copy-template": actionTemplate,
      "create-game": createGame,
      "parse-actions": parseActions,
      "preview-movement": previewMovement,
      "apply-movement": applyMovement,
      "enter-resolution": enterResolution,
      "advance-phase": advancePhase,
      "apply-next-event": () => {
        if (!appData.state) return toast("请先创建游戏", true);
        const death = appData.state.pendingDeaths.find((item) => !item.rewardResolved);
        if (death) return navigateTo("events", "#death-review-panel");
        const next = appData.state.round.eventQueue.find((item) => !item.applied && !item.skipped);
        if (!next) return toast("事件队列已经结清", true);
        applyQueueEvent(next.id);
      },
      "prepare-ranking": () => {
        navigateTo("reports", "#ranking-list");
        if (appData.state && !appData.state.ranking.length) initRanking();
      }
    };
    const handler = actions[action];
    if (handler) handler();
    else toast(`未知导演台操作：${action}`, true);
  }

  function optionPlayers(state, selected, includeNone) {
    if (!state) return "";
    return `${includeNone ? `<option value="">无 / 请选择</option>` : ""}${state.players.map((player) => `<option value="${player.id}"${player.id === selected ? " selected" : ""}>${esc(player.name)} · ${esc(Rules.roleById[player.roleId].name)}</option>`).join("")}`;
  }

  function optionRooms(state, selected, prefix) {
    if (!state) return "";
    return state.rooms.slice().sort((a, b) => b.currentFloor - a.currentFloor).map((room) => `<option value="${prefix || ""}${room.id}"${`${prefix || ""}${room.id}` === selected ? " selected" : ""}>${room.currentFloor}层 · ${esc(Rules.roomById[room.id].name)}</option>`).join("");
  }

  const skillDefs = [
    { value: "chairman-dismiss", label: "董事长 · 解雇", roleId: "chairman", targetA: "none", targetB: "room", placeholder: "可填 floor:7 按数字楼层；留空则按目标房间", helper: "目标B限定为房间；参数可填 floor:7 来按当前数字楼层解雇。" },
    { value: "programmer-stop", label: "程序员 · 停止使用", roleId: "programmer", targetA: "none", targetB: "none", placeholder: "无需参数", helper: "无需目标：支付1体力，本回合停止其他人使用电梯。" },
    { value: "magician-swap", label: "魔术师 · 交换目的地", roleId: "magician", targetA: "playerOther", targetB: "playerOther", placeholder: "无需参数", helper: "目标A与目标B限定为两名不同玩家，交换他们下回合移动目的地。" },
    { value: "ghost-hide", label: "鬼魂 · 隐身", roleId: "ghost", targetA: "none", targetB: "none", placeholder: "无需参数", helper: "无需目标：支付1体力，在当前房间隐身。" },
    { value: "minister-shift", label: "孙部长 · 换岗", roleId: "minister", targetA: "none", targetB: "room", placeholder: "无需参数", helper: "目标B限定为房间：将主栖息地换到该房间。" },
    { value: "clown-copy", label: "小丑 · 复制属性", roleId: "clown", targetA: "playerOther", targetB: "none", placeholder: "str 或 int", helper: "目标A限定为玩家；参数填 str 复制武力，填 int 复制智力。" },
    { value: "trickster-swap", label: "捣蛋鬼 · 交换房间", roleId: "trickster", targetA: "room", targetB: "room", placeholder: "无需参数", helper: "目标A与目标B限定为两个不同房间，整张房间卡交换位置。" },
    { value: "set-second-habitat", label: "钥匙 · 设置第二栖息地", targetA: "none", targetB: "room", placeholder: "无需参数", helper: "仅在发动者集齐钥匙后可用；目标B限定为房间。" }
  ];

  function actorHasRoleSkill(player, roleId) {
    return !!player && ((!player.skills.nativeMuted && player.roleId === roleId) || player.skills.stolenRoleId === roleId);
  }

  function availableSkillDefs(state, actorId) {
    const actor = state && Core.getPlayer(state, actorId);
    return skillDefs.filter((def) => {
      if (!actor) return true;
      if (def.value === "set-second-habitat") return actor.items.keyReady;
      return def.roleId && actorHasRoleSkill(actor, def.roleId);
    });
  }

  function targetOptions(state, type, selected, actorId, prefix) {
    if (!state || type === "none") return `<option value="">无需选择</option>`;
    if (type === "room") return `<option value="">选择房间</option>${optionRooms(state, selected, prefix || "r:")}`;
    const exclude = new Set([actorId]);
    const targetA = $("#skill-target-a");
    if (prefix === "p:" && targetA && targetA.value) exclude.add(targetA.value.replace(/^p:/, ""));
    const players = state.players.filter((player) => player.status === "alive" && (type !== "playerOther" || !exclude.has(player.id)));
    return `<option value="">选择玩家</option>${players.map((player) => {
      const value = `${prefix || ""}${player.id}`;
      return `<option value="${value}"${value === selected ? " selected" : ""}>${esc(player.name)} · ${esc(Rules.roleById[player.roleId].name)}</option>`;
    }).join("")}`;
  }

  function renderSkillControls() {
    const state = appData.state;
    const actorEl = $("#skill-actor");
    const skillEl = $("#skill-kind");
    const targetAEl = $("#skill-target-a");
    const targetBEl = $("#skill-target-b");
    const valueEl = $("#skill-value");
    if (!actorEl || !skillEl || !targetAEl || !targetBEl || !valueEl) return;
    if (!state) {
      actorEl.innerHTML = "";
      skillEl.innerHTML = "";
      targetAEl.innerHTML = "";
      targetBEl.innerHTML = "";
      valueEl.placeholder = "楼层、属性或模式";
      valueEl.disabled = true;
      $("#skill-helper").textContent = "创建对局后可使用技能动作。";
      return;
    }
    const actorSelected = actorEl.value || "";
    actorEl.innerHTML = optionPlayers(state, actorSelected, true);
    const actorId = actorEl.value;
    const defs = availableSkillDefs(state, actorId);
    const previousSkill = skillEl.value;
    skillEl.innerHTML = defs.length
      ? defs.map((def) => `<option value="${def.value}"${def.value === previousSkill ? " selected" : ""}>${esc(def.label)}</option>`).join("")
      : `<option value="">该角色当前无可用技能</option>`;
    if (defs.length && !defs.some((def) => def.value === skillEl.value)) skillEl.value = defs[0].value;
    const def = defs.find((item) => item.value === skillEl.value);
    targetAEl.innerHTML = targetOptions(state, def ? def.targetA : "none", targetAEl.value, actorId, def && def.targetA === "room" ? "r:" : "");
    targetBEl.innerHTML = targetOptions(state, def ? def.targetB : "none", targetBEl.value, actorId, def && def.targetB === "playerOther" ? "p:" : "r:");
    targetAEl.disabled = !def || def.targetA === "none";
    targetBEl.disabled = !def || def.targetB === "none";
    valueEl.disabled = !def || ["programmer-stop", "magician-swap", "ghost-hide", "minister-shift", "trickster-swap", "set-second-habitat"].includes(def.value);
    valueEl.placeholder = def ? def.placeholder : "无可用技能";
    if (!def || valueEl.disabled) valueEl.value = "";
    else if (def.value === "clown-copy" && !["str", "int"].includes(valueEl.value.trim())) valueEl.value = "str";
    else if (def.value === "chairman-dismiss" && valueEl.value && !valueEl.value.trim().startsWith("floor:")) valueEl.value = "";
    $("#skill-helper").textContent = def ? def.helper : "该角色当前没有可直接发动的技能；若需改判可使用裁判事件或Debug。";
  }

  function populateCommonSelects() {
    const state = appData.state;
    const playerOptions = optionPlayers(state, "", true);
    ["#manual-event-target", "#manual-event-source"].forEach((selector) => {
      const el = $(selector);
      if (el) el.innerHTML = playerOptions;
    });
    renderSkillControls();
    const a = $("#swap-room-a");
    const c = $("#swap-room-b");
    if (a && c && state) {
      a.innerHTML = optionRooms(state);
      c.innerHTML = optionRooms(state, state.rooms[1] && state.rooms[1].id);
    }
  }

  function renderStepper() {
    const state = appData.state;
    const steps = [
      ["movement", "A", "行动解析与移动"],
      ["interaction", "B", "讨论与楼层交互"],
      ["resolution", "C", "事件、死亡与公告"]
    ];
    $("#round-stepper").innerHTML = steps.map(([id, no, name]) => `<div class="step${state && state.meta.stage === id ? " active" : ""}"><span>${no}</span><strong>${name}</strong></div>`).join("");
  }

  function renderDayCycle() {
    const root = $("#day-cycle");
    const state = appData.state;
    if (!state) {
      root.innerHTML = `<p class="empty">创建游戏后显示“白天行动 → 夜晚行动 → 日末检查”周期。</p>`;
      return;
    }
    const cycle = Core.actionRoundStatus(state);
    const skillStatus = state.meta.stage === "daily" ? "current" : "done";
    const unresolvedEvents = (state.round.eventQueue || []).some((item) => !item.applied && !item.skipped);
    const unresolvedDeaths = (state.pendingDeaths || []).some((item) => !item.rewardResolved);
    const unpublished = (state.publicQueue || []).some((item) => !item.published);
    const nightSettled = state.meta.phase === "night" && state.meta.stage === "resolution" && !unresolvedEvents && !unresolvedDeaths && !unpublished;
    const endStatus = nightSettled ? "current" : "pending";
    const cards = [
      { no: "0", status: skillStatus, title: "每日技能准备", detail: skillStatus === "done" ? "本日声明已确认" : "先处理每日声明技能" },
      { no: "1", status: cycle.dayAction, title: "白天行动回合", detail: cycle.dayAction === "system" ? "第1天系统停留栖息地" : cycle.dayAction === "completed" ? "移动、交互、结算均完成" : cycle.dayAction === "active" ? `正在进行：${stageLabel(state.meta.stage)}` : "等待每日技能确认" },
      { no: "2", status: cycle.nightAction, title: "夜晚行动回合", detail: cycle.nightAction === "completed" ? "移动、交互、结算均完成" : cycle.nightAction === "active" ? `正在进行：${stageLabel(state.meta.stage)}` : "白天完整结算后开始" },
      { no: "3", status: endStatus, title: "日末检查", detail: endStatus === "current" ? "夜晚结清后检查返巢与体力" : "只在夜晚行动结束后执行" }
    ];
    root.innerHTML = `<div class="day-cycle-heading"><span>第${state.meta.day}天 · 两个行动回合</span><strong>每天必须在任一栖息地停留至少一次</strong></div><div class="day-cycle-track">${cards.map((card) => `
      <article class="day-cycle-card ${esc(card.status)}"><span>${card.status === "done" || card.status === "completed" || card.status === "system" ? "✓" : card.no}</span><div><strong>${esc(card.title)}</strong><small>${esc(card.detail)}</small></div></article>`).join("")}</div>`;
  }

  function renderRound() {
    const state = appData.state;
    renderDayCycle();
    renderStepper();
    $("#round-subtitle").textContent = state ? `第${state.meta.day}天 · 当前${actionRoundLabel(state.meta.phase)} · ${stageLabel(state.meta.stage)}。白天和夜晚都要分别完成移动、交互与事件结算。` : "创建对局后开始。";
    if (!state) {
      $("#movement-review-body").innerHTML = "";
      $("#discussion-groups").innerHTML = `<p class="empty">创建游戏后开始。</p>`;
      return;
    }
    const previewByPlayer = new Map((state.round.movementPreview || []).map((item) => [item.playerId, item]));
    const submissions = state.round.submissions || [];
    $("#movement-review-body").innerHTML = submissions.map((item) => {
      const player = Core.getPlayer(state, item.playerId);
      const preview = previewByPlayer.get(item.playerId);
      const action = item.action ? item.action.kind === "elevator" ? `电梯→${item.action.targetFloor}层` : ({ up: "上楼", down: "下楼", stay: "停留", autoReturn: "自动返巢" })[item.action.kind] : "未识别";
      const from = preview ? `${preview.fromFloor}层` : "—";
      const to = preview ? `${preview.toFloor}层` : "—";
      const issues = [...(item.issues || []), preview && !preview.ok ? preview.reason : ""].filter(Boolean);
      const rulingClass = item.defaulted ? "status-warn" : issues.length ? "status-bad" : "status-good";
      return `<tr>
        <td>${esc(player ? player.name : item.playerName || "未知")}</td>
        <td>${esc(item.raw || "—")}</td><td>${esc(action || "—")}</td><td>${from}</td><td>${to}</td>
        <td>${preview ? preview.cost : 0}</td>
        <td class="${rulingClass}">${esc(issues.join("；") || (preview ? preview.reason : "待预览"))}</td>
      </tr>`;
    }).join("");
    const valid = submissions.filter((item) => item.valid && !item.system).length;
    const defaulted = submissions.filter((item) => item.defaulted).length;
    const autoReturn = submissions.filter((item) => item.system && !item.defaulted).length;
    const invalid = submissions.filter((item) => !item.valid && !item.missing).length;
    $("#submission-summary").innerHTML = `<span class="badge success">有效提交 ${valid}</span><span class="badge ${defaulted ? "warning" : "neutral"}">默认挂机 ${defaulted}</span><span class="badge neutral">自动返巢 ${autoReturn}</span><span class="badge ${invalid ? "danger" : "neutral"}">阻断异常 ${invalid}</span>`;
    renderGroups();
  }

  function renderGroups() {
    const state = appData.state;
    const root = $("#discussion-groups");
    if (!state || !state.round.movementApplied) {
      root.innerHTML = `<p class="empty">确认移动后生成私密分组。</p>`;
      return;
    }
    const groups = Core.discussionGroups(state, true);
    const privateNotices = Array.isArray(state.round.privateNotices) ? state.round.privateNotices : [];
    const noticeHtml = privateNotices.length ? `<section class="private-intel-panel">
      <div class="panel-title"><div><span class="eyebrow">PRIVATE INTELLIGENCE</span><h3>本回合私密转告</h3></div><span class="badge warning">仅裁判可见</span></div>
      ${privateNotices.map((notice) => `<article class="private-intel"><strong>${esc(notice.text)}</strong><small>${esc(notice.ruleRef || "私密规则提示")}</small></article>`).join("")}
    </section>` : "";
    root.innerHTML = noticeHtml + groups.map((group) => {
      const roomDef = Rules.roomById[group.room.id];
      const isVote = group.room.id === "un" && group.members.length > 1;
      const members = group.members.map((member) => {
        const targets = group.members.filter((item) => item.id !== member.id);
        return `<div class="group-member" data-player="${member.id}">
          <strong>${esc(member.name)}</strong>
          <select class="${isVote ? "vote-target" : "attack-target"}"><option value="">${isVote ? "选择投票对象" : "不攻击"}</option>${targets.map((target) => `<option value="${target.id}">${esc(target.name)}</option>`).join("")}</select>
          <div class="item-actions">
            ${isVote ? "" : `<button class="queue-attack small" data-attacker="${member.id}" type="button">加入攻击</button>`}
            <button class="queue-floor small" data-player="${member.id}" type="button">楼层效果</button>
            ${member.items.toxins > 0 ? `<button class="queue-toxin small" data-actor="${member.id}" type="button">剧毒物</button>` : ""}
          </div>
        </div>`;
      }).join("");
      return `<article class="group-card" data-room="${group.room.id}">
        <header><div><span class="eyebrow">${group.room.currentFloor}F · ${esc(roomDef.ruleRef)}</span><h4>${esc(roomDef.name)} · ${group.members.length}人</h4></div></header>
        ${members}
        ${isVote ? `<button class="resolve-vote full" data-room="${group.room.id}" type="button">将本组投票加入结算</button>` : ""}
      </article>`;
    }).join("");
  }

  function builtinDie() {
    const values = new Uint32Array(1);
    crypto.getRandomValues(values);
    return (values[0] % 6) + 1;
  }

  async function floorPayload(roomId, player) {
    const room = Rules.roomById[roomId];
    const common = {
      kicker: `${room.ruleRef} · ${player.name}`,
      title: `录入${room.name}效果`,
      summary: "系统会先把本次选择加入事件队列，正式应用时仍可撤销。",
      rule: room.effect,
      confirmLabel: "加入结算队列"
    };
    if (roomId === "ceo") {
      const values = await askDecision({ ...common, fields: [{ name: "stat", label: "支付哪项属性", type: "select", value: "str", required: true, options: [{ value: "hp", label: `血量（当前${player.stats.hp}）` }, { value: "str", label: `武力（当前${player.stats.str}）` }, { value: "int", label: `智力（当前${player.stats.int}）` }] }] });
      return values;
    }
    if (roomId === "monitor") return askDecision({ ...common, fields: [{ name: "note", label: "监控查询与裁判私密结果", type: "textarea", required: true, placeholder: "例如：查询玩家A位置；私密告知裁判结果……" }] });
    if (roomId === "sky") {
      const values = await askDecision({ ...common, fields: [{ name: "mode", label: "需要清除的属性来源", type: "select", value: "both", required: true, options: [{ value: "str", label: "恢复武力" }, { value: "int", label: "恢复智力" }, { value: "both", label: "同时恢复武力和智力" }, { value: "modifiers", label: `清除全部属性变化来源（${player.modifiers.length}项）` }] }] });
      if (!values) return null;
      return { resetStr: values.mode === "str" || values.mode === "both", resetInt: values.mode === "int" || values.mode === "both", clearModifierIds: values.mode === "modifiers" ? player.modifiers.map((mod) => mod.id) : [] };
    }
    if (roomId === "broadcast") {
      const values = await askDecision({ ...common, fields: [
        { name: "mode", label: "本次用途", type: "select", value: "rescue", required: true, options: [{ value: "rescue", label: `申请外援（当前成功${player.items.rescue}/3）` }, { value: "broadcast", label: "发布广播消息" }] },
        { name: "message", label: "广播内容", type: "textarea", required: true, showWhen: { name: "mode", value: "broadcast" }, placeholder: "200字以内" },
        { name: "source", label: "骰点来源", type: "select", value: "builtin", required: true, showWhen: { name: "mode", value: "rescue" }, options: [{ value: "builtin", label: "系统掷骰" }, { value: "manual", label: "录入实体骰" }] },
        { name: "roll", label: "实体骰点", type: "number", value: 6, min: 1, max: 6, required: true, helper: "选择系统掷骰时忽略此数值。", showWhen: { name: "mode", value: "rescue" } }
      ] });
      if (!values) return null;
      return values.mode === "rescue" ? { mode: "rescue", source: values.source, roll: values.source === "builtin" ? builtinDie() : values.roll } : { mode: "broadcast", message: values.message.slice(0, 200) };
    }
    if (roomId === "chemical") {
      const values = await askDecision({ ...common, fields: [{ name: "craft", label: "材料足够时是否立即合成剧毒物", type: "select", value: "yes", required: true, options: [{ value: "yes", label: "是，立即合成" }, { value: "no", label: "否，保留化学物" }] }] });
      return values ? { craft: values.craft === "yes" } : null;
    }
    if (roomId === "logistics") {
      const values = await askDecision({ ...common, fields: [
        { name: "source", label: "骰点来源", type: "select", value: "builtin", required: true, options: [{ value: "builtin", label: "系统掷骰" }, { value: "manual", label: "录入实体骰" }] },
        { name: "roll", label: "实体骰点", type: "number", value: 6, min: 1, max: 6, required: true, helper: "选择系统掷骰时忽略此数值。" }
      ] });
      return values ? { source: values.source, roll: values.source === "builtin" ? builtinDie() : values.roll } : null;
    }
    if (roomId === "entertainment") {
      const targets = appData.state.players.filter((item) => item.status === "alive" && item.id !== player.id).map((item) => ({ value: item.id, label: `${item.name} · 血${item.stats.hp} 武${item.stats.str} 智${item.stats.int}` }));
      const values = await askDecision({ ...common, fields: [
        { name: "choice", label: "选择娱乐室奖励", type: "select", value: "bubble", required: true, options: [{ value: "bubble", label: "获得奇妙泡泡" }, { value: "swapSelf", label: "永久交换自身武力与智力" }, { value: "swapTarget", label: "支付1体力，交换另一角色武力与智力" }] },
        { name: "targetId", label: "目标角色", type: "select", required: true, placeholder: "请选择目标", options: targets, showWhen: { name: "choice", value: "swapTarget" } }
      ] });
      return values ? { choice: values.choice, targetId: values.choice === "swapTarget" ? values.targetId : null } : null;
    }
    return askDecision({ ...common, fields: [] });
  }

  function renderPlayers() {
    const state = appData.state;
    const body = $("#players-body");
    const snapshot = Workflow.buildStrategicSnapshot(state);
    if (!state) {
      body.innerHTML = "";
      $("#strategy-alert-list").innerHTML = `<p class="empty">创建游戏后显示战略风险。</p>`;
      $("#strategy-rule-flags").innerHTML = `<p class="empty">创建游戏后显示动态门槛。</p>`;
      return;
    }
    $("#strategy-alert-list").innerHTML = snapshot.alerts.length ? snapshot.alerts.map((item) => `
      <article class="strategy-alert ${esc(item.tone)}"><span>${item.tone === "danger" ? "!" : "i"}</span><div><strong>${esc(item.title)}</strong><p>${esc(item.detail)}</p></div></article>`).join("") : `<div class="strategy-clear"><strong>当前没有高优先级风险</strong><span>仍需继续关注行动提交与楼层交互。</span></div>`;
    const aliveCount = state.players.filter((player) => player.status === "alive").length;
    const missingHabitat = state.players.filter((player) => player.status === "alive" && !player.visitedHabitatDay).length;
    const habitatDeadline = state.meta.phase === "night";
    $("#strategy-rule-flags").innerHTML = `
      <div class="threshold-card ${snapshot.thresholds.secretaryLocked ? "warning" : "good"}"><span>17层秘书室</span><strong>${snapshot.thresholds.secretaryLocked ? "单数封锁" : "双数开放"}</strong><small>楼内存活 ${aliveCount} 人</small></div>
      <div class="threshold-card info"><span>剧毒合成</span><strong>${snapshot.thresholds.toxinCraft} 个化学物</strong><small>不足9人时门槛降为2</small></div>
      <div class="threshold-card ${missingHabitat ? habitatDeadline ? "danger" : "warning" : "good"}"><span>两回合返巢要求</span><strong>${missingHabitat ? `${missingHabitat} 人未完成` : "全员已完成"}</strong><small>${missingHabitat && !habitatDeadline ? "仍可在夜晚行动回合完成" : "夜晚结束后检查，未完成者直接死亡"}</small></div>
      <div class="threshold-card ${state.meta.day >= 5 ? "warning" : "neutral"}"><span>地下室</span><strong>${state.meta.day >= 5 ? "关闭规则生效" : `第${state.meta.day}天开放`}</strong><small>第5天夜晚结束后关闭</small></div>`;
    body.innerHTML = state.players.map((player) => {
      const role = Rules.roleById[player.roleId];
      const room = Core.getRoom(state, player.roomId);
      const stolenRole = player.skills.stolenRoleId && Rules.roleById[player.skills.stolenRoleId];
      const usesIntelligence = (!player.skills.nativeMuted && role.usesIntelligence) || (stolenRole && stolenRole.usesIntelligence);
      const hpTone = player.status !== "alive" ? "neutral" : player.stats.hp <= 1 ? "danger" : player.stats.hp < player.stats.maxHp ? "warning" : "good";
      const staTone = player.status !== "alive" ? "neutral" : player.stats.sta <= 0 ? "danger" : player.stats.sta <= 1 ? "warning" : "good";
      const hpLabel = player.status !== "alive" ? "离场" : hpTone === "danger" ? "濒危" : hpTone === "warning" ? "受伤" : "健康";
      const staLabel = player.status !== "alive" ? "离场" : staTone === "danger" ? "日末掉血" : staTone === "warning" ? "低体力" : "可行动";
      const resourceChips = [
        `<span class="resource-chip ${player.items.rescue >= 2 ? "warning" : "neutral"}">外援 ${player.items.rescue}/3</span>`,
        player.items.chemicals > 0 ? `<span class="resource-chip warning">化学 ${player.items.chemicals}/${snapshot.thresholds.toxinCraft}</span>` : "",
        player.items.toxins > 0 ? `<span class="resource-chip danger">剧毒 ${player.items.toxins}</span>` : "",
        player.items.armorAvailable ? `<span class="resource-chip protection">防弹衣</span>` : "",
        player.items.bubbleExpires !== null ? `<span class="resource-chip protection">泡泡</span>` : "",
        player.items.keyReady ? `<span class="resource-chip info">钥匙待设置</span>` : player.items.keyUsed ? `<span class="resource-chip neutral">钥匙已用</span>` : player.items.keyA || player.items.keyB ? `<span class="resource-chip neutral">碎片 ${player.items.keyA ? "A" : ""}${player.items.keyB ? "B" : ""}</span>` : "",
        player.habitats.length > 1 ? `<span class="resource-chip info">栖息地 ${player.habitats.length}</span>` : "",
        player.autoReturn ? `<span class="resource-chip info">下回合自动返巢</span>` : "",
        player.invisible ? `<span class="resource-chip neutral">隐身</span>` : "",
        actorHasRoleSkill(player, "doctor") ? `<span class="resource-chip ${player.skills.damageFreeDays >= 1 ? "warning" : "neutral"}">嗜血 ${player.skills.damageFreeDays}/2无伤日</span>` : "",
        actorHasRoleSkill(player, "larry") && player.skills.dodgeAvailable ? `<span class="resource-chip protection">闪避可用</span>` : "",
        actorHasRoleSkill(player, "minister") ? `<span class="resource-chip neutral">换岗 ${player.skills.ministerShiftUses}次</span>` : "",
        player.kills > 0 ? `<span class="resource-chip warning">击杀 ${player.kills}</span>` : "",
        stolenRole ? `<span class="resource-chip info">夺取：${esc(stolenRole.name)}</span>` : "",
        player.status === "alive" ? `<span class="resource-chip ${player.visitedHabitatDay ? "good" : habitatDeadline ? "danger" : "warning"}">${player.visitedHabitatDay ? "两回合内已返巢" : habitatDeadline ? "夜晚结束前须返巢" : "今日待返巢"}</span>` : ""
      ].filter(Boolean).join("");
      const rowTone = player.status !== "alive" ? "inactive" : player.stats.hp <= 1 || (!player.visitedHabitatDay && habitatDeadline) ? "danger" : player.stats.sta <= 1 || !player.visitedHabitatDay ? "warning" : "normal";
      return `<tr data-player="${player.id}" class="player-row ${rowTone}">
        <td><strong>${esc(player.name)}</strong><br><small>${esc(player.id)}</small></td>
        <td>${esc(role.name)}<br><small>${player.originalFloor}层地位 · <b class="combat-mode ${usesIntelligence ? "int" : "str"}">${usesIntelligence ? "智力战斗" : "武力战斗"}</b></small></td>
        <td><select data-field="status"><option value="alive"${player.status === "alive" ? " selected" : ""}>楼内存活</option><option value="dead"${player.status === "dead" ? " selected" : ""}>死亡</option><option value="escaped"${player.status === "escaped" ? " selected" : ""}>已逃出</option></select></td>
        <td><select data-field="roomId">${optionRooms(state, player.roomId)}</select></td>
        <td><div class="stat-editor ${hpTone}"><div><input data-field="hp" type="number" value="${player.stats.hp}" min="0"><i>/</i><input data-field="maxHp" type="number" value="${player.stats.maxHp}" min="1"></div><span>${hpLabel}</span></div></td>
        <td><input data-field="str" type="number" value="${player.stats.str}"></td>
        <td><input data-field="int" type="number" value="${player.stats.int}"></td>
        <td><div class="stat-editor ${staTone}"><div><input data-field="sta" type="number" value="${player.stats.sta}" min="0"><i>/</i><input data-field="maxSta" type="number" value="${player.stats.maxSta}" min="0"></div><span>${staLabel}</span></div></td>
        <td class="resource-text"><div class="resource-chips">${resourceChips}</div></td>
        <td><button class="save-player small" data-player="${player.id}" type="button">保存</button></td>
      </tr>`;
    }).join("");
  }

  function renderBuilding() {
    const state = appData.state;
    const root = $("#building-grid");
    if (!state) return root.innerHTML = `<p class="empty">尚未开局</p>`;
    const snapshot = Workflow.buildStrategicSnapshot(state);
    const renderRoom = (room) => {
      const def = Rules.roomById[room.id];
      const occupants = state.players.filter((player) => player.roomId === room.id && player.status === "alive");
      const corpses = room.corpses.map((id) => Core.getPlayer(state, id)).filter(Boolean);
      const habitatRole = def.habitatRole && Rules.roleById[def.habitatRole];
      const tags = [];
      if (def.tags.includes("solo")) tags.push({ tone: occupants.length === 1 ? "good" : occupants.length > 1 ? "warning" : "neutral", text: occupants.length === 1 ? "仅效果可用" : occupants.length > 1 ? "仅效果失效" : "需独处" });
      if (def.tags.includes("vote") && occupants.length > 1) tags.push({ tone: "warning", text: "强制投票" });
      if (room.id === "secretary" && snapshot.thresholds.secretaryLocked) tags.push({ tone: "danger", text: "单数封锁" });
      if (room.id === "chemical") tags.push({ tone: "info", text: `${snapshot.thresholds.toxinCraft}化学物合成` });
      if (room.id === "museum" && state.meta.phase === "night") tags.push({ tone: "warning", text: "夜间限Larry" });
      if (Core.isRoomDisabled(state, room)) tags.push({ tone: "danger", text: "当天解雇" });
      if (room.closed) tags.push({ tone: "danger", text: "已关闭" });
      return `<article class="floor-card${room.closed ? " closed" : ""}" tabindex="0">
        <div class="floor-number">${room.currentFloor}</div>
        <div class="floor-main"><div class="floor-title"><h3>${esc(def.name)}</h3><div class="floor-tags">${tags.map((tag) => `<span class="floor-tag ${tag.tone}">${esc(tag.text)}</span>`).join("")}</div></div><p>${habitatRole ? `栖息地：${esc(habitatRole.name)}` : "公共楼层"}${room.currentFloor !== room.originalFloor ? ` · 原${room.originalFloor}层` : ""}</p><div class="occupants">${occupants.map((player) => `<span class="occupant${player.stats.hp <= 1 || player.stats.sta <= 0 ? " risk" : ""}">${esc(player.name)} · 血${player.stats.hp} 体${player.stats.sta}${player.invisible ? " · 隐身" : ""}</span>`).join("")}${corpses.map((player) => `<span class="occupant dead">尸体：${esc(player.name)}</span>`).join("") || `<span class="occupant empty-room">空</span>`}</div></div>
        <div class="floor-effect" title="${esc(def.effect)}">${esc(def.effect)}</div>
      </article>`;
    };
    const rooms = state.rooms.slice().sort((a, b) => b.currentFloor - a.currentFloor);
    const split = Math.ceil(rooms.length / 2);
    root.innerHTML = `<div class="floor-column">${rooms.slice(0, split).map(renderRoom).join("")}</div><div class="floor-column">${rooms.slice(split).map(renderRoom).join("")}</div>`;
  }

  function renderEvents() {
    const state = appData.state;
    if (!state) {
      ["#event-queue", "#death-review", "#public-queue", "#audit-log"].forEach((selector) => $(selector).innerHTML = `<p class="empty">尚未开局</p>`);
      return;
    }
    const queue = state.round.eventQueue || [];
    $("#event-queue").innerHTML = queue.length ? queue.map((item, index) => `
      <article class="stack-item${item.skipped ? " skipped" : ""}">
        <header><h4>${index + 1}. ${esc(item.kind)}${item.applied ? " · 已应用" : item.skipped ? " · 已跳过" : ""}</h4><span class="badge ${item.applied ? "success" : item.skipped ? "warning" : "neutral"}">${item.applied ? "DONE" : item.skipped ? "SKIP" : "WAIT"}</span></header>
        <p>${esc(item.text || JSON.stringify(item.payload))}</p>
        <div class="item-actions"><button class="queue-up" data-id="${item.id}" type="button">↑</button><button class="queue-down" data-id="${item.id}" type="button">↓</button><button class="apply-event" data-id="${item.id}" type="button">应用</button><button class="skip-event" data-id="${item.id}" type="button">跳过</button></div>
      </article>`).join("") : `<p class="empty">暂无待结算事件</p>`;

    const deaths = state.pendingDeaths.filter((item) => !item.rewardResolved);
    $("#death-review").innerHTML = deaths.length ? deaths.map((item) => {
      const victim = Core.getPlayer(state, item.playerId);
      return `<article class="stack-item" data-death="${item.id}">
        <header><h4>${esc(victim ? victim.name : item.playerId)}死亡</h4><span class="badge danger">暂停确认</span></header>
        <p>${esc(item.cause)}</p>
        <div class="form-grid"><label>凶手<select class="death-killer">${optionPlayers(state, item.sourceId, true)}</select></label><label>奖励<select class="death-reward"><option value="">无</option><option value="str">武力+1</option><option value="int">智力+1</option><option value="sta">体力+3</option><option value="skill">沉默原技能并夺取技能</option></select></label></div>
        <button class="resolve-death full" data-id="${item.id}" type="button">确认凶手与即时奖励</button>
      </article>`;
    }).join("") : `<p class="empty">没有待确认死亡</p>`;

    const pending = state.publicQueue.filter((item) => !item.published);
    $("#public-queue").innerHTML = pending.length ? pending.map((item) => `
      <article class="stack-item"><header><h4>${esc(item.type)}</h4><span class="badge warning">未公开</span></header><p>${esc(item.text)}</p><div class="item-actions"><button class="publish-announcement" data-id="${item.id}" type="button">确认发布</button><button class="edit-announcement" data-id="${item.id}" type="button">编辑文案</button></div></article>`).join("") : `<p class="empty">暂无待发布公告</p>`;

    $("#audit-log").innerHTML = state.events.slice(-160).reverse().map((event) => `
      <div class="audit-row"><time>${esc(new Date(event.at).toLocaleString("zh-CN"))}</time><span>${esc(event.type)}${event.debug ? " · DBG" : ""}</span><div>${esc(event.text)}</div></div>`).join("");
  }

  function renderHistory() {
    $("#history-list").innerHTML = appData.past.length ? appData.past.slice().reverse().map((item, reverseIndex) => {
      const index = appData.past.length - 1 - reverseIndex;
      return `<article class="stack-item"><header><h4>${esc(item.label)}</h4><span>${esc(new Date(item.at).toLocaleString("zh-CN"))}</span></header><button class="restore-history small" data-index="${index}" type="button">恢复到此操作之前</button></article>`;
    }).join("") : `<p class="empty">暂无操作历史</p>`;
    renderNamedSaves();
    $("#branch-list").innerHTML = appData.branches.length ? `<div class="panel-title"><h3>保留分支</h3></div>${appData.branches.slice().reverse().map((branch) => `<article class="stack-item"><header><h4>${esc(branch.from)}</h4><span class="badge neutral">${Number(branch.steps || 1)}节点</span></header><p>${esc(new Date(branch.createdAt).toLocaleString("zh-CN"))}</p><button class="restore-branch small" data-id="${branch.id}" type="button">恢复分支末端</button></article>`).join("")}` : "";
  }

  function getNamedSaves() {
    try { return JSON.parse(localStorage.getItem(NAMED_KEY) || "[]"); } catch (_) { return []; }
  }

  function renderNamedSaves() {
    const saves = getNamedSaves();
    $("#named-saves").innerHTML = saves.length ? saves.slice().reverse().map((save) => `
      <article class="stack-item"><header><h4>${esc(save.name)}</h4><span>${esc(new Date(save.at).toLocaleString("zh-CN"))}</span></header><p>第${save.state.meta.day}天 ${phaseLabel(save.state.meta.phase)} · ${save.state.players.length}人</p><div class="item-actions"><button class="load-named" data-id="${save.id}" type="button">读取</button><button class="delete-named" data-id="${save.id}" type="button">删除</button></div></article>`).join("") : `<p class="empty">没有命名存档</p>`;
  }

  function rankingAwards(state, playerId, index) {
    const escaped = state.players.filter((player) => player.status === "escaped").map((player) => player.id);
    const alive = state.players.filter((player) => player.status === "alive");
    const winners = [...escaped, ...(alive.length === 1 ? [alive[0].id] : [])];
    const life = winners.length > 5 ? winners.includes(playerId) : index < 5;
    const garnet = index < 5 ? 5 - index : 0;
    return `${life ? "生命标志" : ""}${life && garnet ? " · " : ""}${garnet ? `${garnet}石榴石` : ""}` || "—";
  }

  function renderReports() {
    const state = appData.state;
    const root = $("#ranking-list");
    if (!state) return root.innerHTML = `<p class="empty">尚未开局</p>`;
    if (!state.ranking.length) return root.innerHTML = `<p class="empty">点击“按当前状态生成”，再由裁判手工调整。</p>`;
    root.innerHTML = state.ranking.map((id, index) => {
      const player = Core.getPlayer(state, id);
      return `<div class="ranking-row"><span class="rank-number">${index + 1}</span><strong>${esc(player.name)} · ${esc(statusLabel(player.status))}</strong><span class="rank-award">${esc(rankingAwards(state, id, index))}</span><div><button class="rank-up small" data-index="${index}" type="button">↑</button><button class="rank-down small" data-index="${index}" type="button">↓</button></div></div>`;
    }).join("");
  }

  function renderDebug() {
    const state = appData.state;
    const enabled = !!(state && state.meta.debug);
    $("#debug-enabled").checked = enabled;
    $("#debug-lock").classList.toggle("hidden", enabled);
    $("#debug-content").classList.toggle("hidden", !enabled);
    $("#provisional-rulings").innerHTML = Rules.provisionalRulings.map((item) => `<article class="ruling-card"><strong>${esc(item.title)}</strong><p>${esc(item.value)}</p></article>`).join("");
    if (state && enabled) {
      $("#debug-day").value = state.meta.day;
      $("#debug-phase").value = state.meta.phase;
      $("#debug-stage").value = state.meta.stage;
    }
  }

  function renderRules() {
    const query = ($("#rule-search").value || "").trim().toLowerCase();
    const roleCards = Rules.roles.map((role) => ({
      search: `${role.name} ${role.skill} ${role.floor}`,
      html: `<article class="rule-card"><header><div><span class="eyebrow">${esc(role.ruleRef)} · ${role.floor}F</span><h3>${esc(role.name)}</h3></div><div class="stat-chips"><span>血${role.hp}</span><span>武${role.str}</span><span>智${role.int}</span><span>体${role.sta}</span></div></header><p>${esc(role.skill)}</p></article>`
    }));
    const roomCards = Rules.rooms.map((room) => ({
      search: `${room.name} ${room.effect} ${room.floor}`,
      html: `<article class="rule-card"><header><div><span class="eyebrow">${esc(room.ruleRef)} · ${room.floor}F</span><h3>${esc(room.name)}</h3></div></header><p>${esc(room.effect)}</p></article>`
    }));
    $("#rule-cards").innerHTML = [...roomCards, ...roleCards].filter((card) => !query || card.search.toLowerCase().includes(query)).map((card) => card.html).join("");
  }

  function demoRoster() {
    return [
      ["演示-董事长", "chairman"],
      ["演示-程序员", "programmer"],
      ["演示-清洁工", "cleaner"],
      ["演示-魔术师", "magician"],
      ["演示-保镖", "bodyguard"],
      ["演示-游客", "tourist"],
      ["演示-冯秉昊", "feng"],
      ["演示-疯狂博士", "doctor"],
      ["演示-图书管理员", "librarian"],
      ["演示-额外员工", "extra_staff"]
    ].map(([name, roleId], index) => ({ id: `demo${index + 1}`, name, roleId }));
  }

  function demoActionText() {
    return [
      "【演示-董事长 使用电梯前往 9层】",
      "【演示-程序员 停留】",
      "【演示-清洁工 使用电梯前往 7层】",
      "【演示-魔术师 下楼】",
      "【演示-保镖 下楼】",
      "【演示-游客 停留】",
      "【演示-冯秉昊 上楼】",
      "【演示-疯狂博士 停留】",
      "【演示-图书管理员 停留】",
      "【演示-额外员工 上楼】"
    ].join("\n");
  }

  function isDemoState(state) {
    return !!(state && state.meta && state.meta.demo && state.meta.demo.enabled);
  }

  function markDemo(state, step) {
    state.meta.demo = Object.assign({
      enabled: true,
      startedAt: new Date().toISOString(),
      purpose: "裁判新手演示与回归测试"
    }, state.meta.demo || {}, { step, updatedAt: new Date().toISOString() });
  }

  function renderDemo() {
    const state = appData.state;
    const status = $("#demo-status");
    if (status) {
      const step = isDemoState(state) ? state.meta.demo.step : null;
      status.textContent = step ? `演示：${step}` : "未开始";
      status.className = `badge ${step ? "success" : "neutral"}`;
    }
    const script = $("#demo-script");
    if (script) script.textContent = demoActionText();
    const results = $("#demo-check-results");
    if (results) {
      results.innerHTML = demoChecks.length ? demoChecks.map((item) => `
        <div class="check-row ${item.ok ? "pass" : "fail"}"><strong>${item.ok ? "PASS" : "FAIL"}</strong><span>${esc(item.text)}</span></div>
      `).join("") : `<p class="empty">尚未运行自检。</p>`;
    }
  }

  function createDemoGame(force) {
    try {
      if (appData.state && !force && !confirm("创建演示局会替换当前界面状态。建议先保存或导出当前局面。继续吗？")) return;
      const previousBranches = appData.branches || [];
      const branch = appData.state ? History.stateBranch(appData.state, "进入测试演示模式前", "演示前状态") : null;
      const state = Core.createInitialState(demoRoster(), { debug: true, title: "白熊公司 · 测试演示局" });
      markDemo(state, "已创建沙盒局");
      state.publicQueue.push({ id: `demo-pub-${Date.now()}`, type: "notice", text: "演示公告：发布后才会出现在玩家公屏。", createdAt: new Date().toISOString(), published: false });
      state.events.push(Core.makeEvent("demo", "测试演示模式已创建10人沙盒局。", { debug: true }));
      appData = { state, past: [], future: [], branches: branch ? [...previousBranches, branch].slice(-6) : previousBranches };
      setupRoster = state.players.map((player) => ({ name: player.name, roleId: player.roleId }));
      activeTab = "demo";
      demoChecks = [];
      persist();
      renderAll();
      toast("演示局已创建，可继续载入行动");
    } catch (error) {
      console.error(error);
      toast(`演示局创建失败：${error.message || error}`, true);
    }
  }

  function ensureDemoGame() {
    if (!isDemoState(appData.state)) createDemoGame(true);
    return appData.state;
  }

  function loadDemoActions() {
    const state = ensureDemoGame();
    $("#action-input").value = demoActionText();
    commit("演示：载入行动文本", (game) => {
      if (game.meta.stage === "daily") Core.advancePhase(game);
      game.meta.stage = "movement";
      markDemo(game, "已载入行动文本");
    }, true);
    activeTab = "round";
    renderAll();
  }

  function runDemoMovement() {
    const state = ensureDemoGame();
    if (!$("#action-input").value.trim()) $("#action-input").value = demoActionText();
    const parsed = Core.parseActionText($("#action-input").value, state.players);
    commit("演示：解析、预览并确认移动", (game) => {
      if (game.meta.stage === "daily") Core.advancePhase(game);
      game.round.submissions = parsed;
      game.round.movementPreview = Core.previewMovements(game, parsed);
      const blockers = game.round.movementPreview.filter((item) => !item.ok);
      if (blockers.length) throw new Error(`演示行动存在无效移动：${blockers.map((item) => item.reason).join("；")}`);
      Core.applyMovementPreview(game, game.round.movementPreview);
      markDemo(game, "已完成移动与分组");
    }, true);
    activeTab = "round";
  }

  function injectDemoEvents() {
    ensureDemoGame();
    commit("演示：注入事件队列与公告", (game) => {
      const doctor = game.players.find((player) => player.roleId === "doctor");
      const tourist = game.players.find((player) => player.roleId === "tourist");
      Core.queueEvent(game, { kind: "note", text: "演示备注：裁判可以重排、跳过或填写改判原因。", payload: { demo: true } });
      if (doctor) Core.queueEvent(game, { kind: "damage", text: "演示伤害：疯狂博士受到1点测试伤害", payload: { targetId: doctor.id, amount: 1, cause: "演示测试伤害" } });
      if (tourist) Core.queueEvent(game, { kind: "escape", text: "演示逃生：游客完成测试逃生", payload: { playerId: tourist.id, cause: "演示外援成功" } });
      game.publicQueue.push({ id: `demo-pub-${Date.now()}-2`, type: "notice", text: "演示更正公告：若裁判改判，只追加更正，不伪装撤回。", createdAt: new Date().toISOString(), published: false });
      game.round.interactionComplete = true;
      game.meta.stage = "resolution";
      markDemo(game, "已注入事件队列");
    }, true);
    activeTab = "events";
  }

  function publishDemoAnnouncement() {
    ensureDemoGame();
    commit("演示：发布第一条待公开公告", (game) => {
      const next = game.publicQueue.find((item) => !item.published);
      if (!next) throw new Error("没有待发布公告");
      const result = Core.publishAnnouncement(game, next.id);
      if (!result.ok) throw new Error(result.reason);
      markDemo(game, "已发布公告");
    }, true);
    activeTab = "events";
  }

  function runDemoChecks() {
    const state = appData.state;
    const checks = [];
    const add = (ok, text) => checks.push({ ok: !!ok, text });
    add(!!state, "存在当前对局状态");
    if (state) {
      add(isDemoState(state), "当前对局标记为测试演示模式");
      add(Core.validateSave(state).ok, "存档版本和规则版本可通过校验");
      const projectionCheck = Core.validatePublicProjection(Core.publicProjection(state));
      add(projectionCheck.ok, projectionCheck.ok ? "公屏投影不含私密字段" : `公屏投影泄漏：${projectionCheck.forbidden.join("、")}`);
      add(new Set(state.players.map((player) => player.name)).size === state.players.length, "玩家名唯一");
      add(state.players.every((player) => !!Core.getRoom(state, player.roomId)), "所有玩家都位于有效房间");
      add(state.players.every((player) => player.habitats.every((roomId) => !!Core.getRoom(state, roomId))), "所有栖息地均为有效房间");
      add(new Set(state.round.eventQueue.map((item) => item.id)).size === state.round.eventQueue.length, "事件队列ID唯一");
      add(appData.past.length > 0 || state.events.some((event) => event.type === "demo"), "演示操作已进入历史或审计日志");
    }
    demoChecks = checks;
    renderDemo();
    toast(checks.every((item) => item.ok) ? "演示自检通过" : "演示自检发现异常", !checks.every((item) => item.ok));
    return checks.every((item) => item.ok);
  }

  function runFullDemo() {
    createDemoGame(true);
    $("#action-input").value = demoActionText();
    runDemoMovement();
    injectDemoEvents();
    publishDemoAnnouncement();
    runDemoChecks();
    activeTab = "demo";
    renderAll();
  }

  function renderAll() {
    renderHeader();
    renderGuide();
    renderDirector();
    populateCommonSelects();
    renderRound();
    renderPlayers();
    renderBuilding();
    renderEvents();
    renderHistory();
    renderReports();
    renderDemo();
    renderDebug();
    renderRules();
    switchTab(activeTab);
  }

  function switchTab(tab) {
    activeTab = tab;
    $("#judge-app").classList.toggle("guide-focus", tab === "guide");
    $("#judge-app").classList.toggle("building-focus", tab === "building");
    $$(".tab-panel").forEach((panel) => panel.classList.toggle("active", panel.id === `tab-${tab}`));
    $$(".nav-item").forEach((button) => button.classList.toggle("active", button.dataset.tab === tab));
  }

  function parseActions() {
    if (!appData.state) return toast("请先创建游戏", true);
    if (appData.state.meta.stage === "daily" && !appData.state.meta.debug) return toast("请先完成每日技能阶段并推进到行动录入", true);
    const parsed = Core.parseActionText($("#action-input").value, appData.state.players);
    commit("解析本回合行动", (state) => {
      state.round.submissions = parsed;
      state.round.movementPreview = [];
      state.round.movementApplied = false;
      state.meta.stage = "movement";
      const defaulted = parsed.filter((item) => item.defaulted);
      if (defaulted.length) {
        state.events.push(Core.makeEvent("default-action", `${defaulted.map((item) => item.playerName).join("、")}未提交行动，系统默认挂机停留。`, { playerIds: defaulted.map((item) => item.playerId) }));
      }
    });
  }

  function previewMovement() {
    if (!appData.state) return toast("请先创建游戏", true);
    if (!appData.state.round.submissions.length) return toast("请先解析行动", true);
    commit("生成移动预览", (state) => {
      state.round.movementPreview = Core.previewMovements(state);
    });
  }

  function applyMovement() {
    if (!appData.state || !appData.state.round.movementPreview.length) return toast("请先生成移动预览", true);
    const blockers = appData.state.round.submissions.filter((item) => !item.valid);
    if (blockers.length && !appData.state.meta.debug) return toast("存在缺交、重复或无效提交；修正后再确认，或启用Debug强制处理", true);
    commit("确认并应用移动", (state) => Core.applyMovementPreview(state, state.round.movementPreview));
  }

  function copyText(text, okMessage) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => toast(okMessage || "已复制")).catch(() => fallbackCopy(text, okMessage));
    } else fallbackCopy(text, okMessage);
  }

  function fallbackCopy(text, okMessage) {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
    toast(okMessage || "已复制");
  }

  function actionTemplate() {
    const state = appData.state;
    if (!state) return toast("请先创建游戏", true);
    const header = `第${state.meta.day}天${actionRoundLabel(state.meta.phase)}\n格式：【玩家名 上楼】/【玩家名 下楼】/【玩家名 停留】/【玩家名 使用电梯前往 X层】`;
    const lines = state.players.filter((player) => player.status === "alive" && !player.autoReturn).map((player) => `【${player.name} 】`);
    copyText(`${header}\n\n${lines.join("\n")}`, "行动模板已复制");
  }

  function applySkillUi() {
    const state = appData.state;
    if (!state) return toast("请先创建游戏", true);
    const actor = $("#skill-actor").value;
    const skill = $("#skill-kind").value;
    const targetA = $("#skill-target-a").value;
    const rawB = $("#skill-target-b").value;
    const value = $("#skill-value").value.trim();
    const payload = {};
    if (skill === "chairman-dismiss") {
      if (value.startsWith("floor:")) { payload.mode = "floor"; payload.floor = Number(value.split(":")[1]); }
      else { payload.mode = "room"; payload.roomId = rawB.replace(/^r:/, ""); }
    } else if (skill === "magician-swap") {
      payload.a = targetA; payload.b = rawB.replace(/^p:/, "");
    } else if (skill === "minister-shift" || skill === "set-second-habitat") {
      payload.roomId = rawB.replace(/^r:/, "");
    } else if (skill === "clown-copy") {
      payload.targetId = targetA; payload.stat = value === "int" ? "int" : "str";
    } else if (skill === "trickster-swap") {
      payload.roomA = targetA.replace(/^r:/, ""); payload.roomB = rawB.replace(/^r:/, "");
    }
    commit(`执行技能：${skill}`, (game) => {
      const result = Core.useSkill(game, actor, skill, payload);
      if (!result.ok) throw new Error(result.reason);
    });
  }

  function queueManualEvent() {
    const kind = $("#manual-event-kind").value;
    const targetId = $("#manual-event-target").value;
    const sourceId = $("#manual-event-source").value;
    const note = $("#manual-event-note").value.trim() || "裁判手工事件";
    commit(`加入裁判事件：${note}`, (state) => {
      const payload = { targetId, sourceId, cause: note };
      let queueKind = kind;
      if (kind === "lethal") { queueKind = "damage"; payload.lethalTag = true; }
      if (kind === "damage") payload.amount = 1;
      if (kind === "escape") payload.playerId = targetId;
      Core.queueEvent(state, { kind: queueKind, text: note, payload });
    });
  }

  async function applyQueueEvent(id) {
    if (appData.state && appData.state.meta.stage !== "resolution" && !appData.state.meta.debug) {
      return toast("请先在导演台确认交互录入完成，再开始应用事件队列", true);
    }
    const current = appData.state && appData.state.round.eventQueue.find((item) => item.id === id);
    let dodge = false;
    let protection = null;
    if (current && current.kind === "combat") {
      const defender = Core.getPlayer(appData.state, current.payload.defenderId);
      if (defender && defender.skills.dodgeAvailable && (defender.roleId === "larry" || defender.skills.stolenRoleId === "larry")) {
        const values = await askDecision({
          kicker: "限定技能 · 闪避",
          title: `是否让${defender.name}发动闪避？`,
          summary: "这是一次性技能，确认使用后会立即消耗。",
          rule: "被确定攻击后，可以躲避一次攻击；整局限定一次。",
          fields: [{ name: "use", label: "本次裁定", type: "select", value: "no", required: true, options: [{ value: "no", label: "不使用，继续战斗" }, { value: "yes", label: "使用闪避并消耗次数" }] }],
          confirmLabel: "确认裁定"
        });
        if (!values) return;
        dodge = values.use === "yes";
      }
    }
    if (current && current.kind === "damage") {
      const target = Core.getPlayer(appData.state, current.payload.targetId);
      const wouldDie = target && (current.payload.lethalTag || target.stats.hp - Number(current.payload.amount || 1) <= 0);
      if (target && wouldDie && current.payload.lethalTag && target.items.armorAvailable && target.items.bubbleExpires !== null) {
        const values = await askDecision({
          kicker: "致死伤害 · 防护选择",
          title: `选择${target.name}消耗的防护`,
          summary: `当前血量${target.stats.hp}；本次为致死性标签伤害，两种防护均可使用。`,
          rule: "防弹衣只抵挡致死性标签；泡泡抵挡任何致命一击。多防护并存时由裁判选择。",
          fields: [{ name: "protection", label: "消耗哪一项", type: "select", value: "bubble", required: true, options: [{ value: "bubble", label: "泡泡（适用范围更广）" }, { value: "armor", label: "防弹衣（仅抵挡致死性标签）" }] }],
          confirmLabel: "确认防护消耗"
        });
        if (!values) return;
        protection = values.protection;
      }
    }
    commit("应用事件队列项目", (state) => {
      const item = state.round.eventQueue.find((entry) => entry.id === id);
      if (item && dodge) item.payload.dodge = true;
      if (item && protection) item.payload.protection = protection;
      const result = Core.applyQueuedEvent(state, id);
      if (!result.ok) throw new Error(result.needsProtectionChoice ? "该伤害有多个防护可用，请选择消耗项" : result.reason);
    });
  }

  function moveQueue(id, direction) {
    commit("调整事件结算顺序", (state) => {
      const list = state.round.eventQueue;
      const index = list.findIndex((item) => item.id === id);
      const next = index + direction;
      if (index < 0 || next < 0 || next >= list.length) return;
      [list[index], list[next]] = [list[next], list[index]];
    });
  }

  function resolveDeathCard(button) {
    const card = button.closest("[data-death]");
    const killerId = $(".death-killer", card).value;
    const reward = $(".death-reward", card).value;
    commit("确认死亡凶手与即时奖励", (state) => {
      const result = Core.resolveKillReward(state, button.dataset.id, killerId || null, killerId ? reward : null);
      if (!result.ok) throw new Error(result.reason);
    });
  }

  function advancePhase() {
    if (!appData.state) return toast("请先创建游戏", true);
    const unresolved = (appData.state.round.eventQueue || []).some((item) => !item.applied && !item.skipped);
    const unpublished = (appData.state.publicQueue || []).some((item) => !item.published);
    if (appData.state.meta.stage === "interaction" && !appData.state.round.interactionComplete && !appData.state.meta.debug) return toast("请先在导演台确认楼层交互已全部录入", true);
    if (appData.state.meta.stage === "resolution" && unresolved && !appData.state.meta.debug) return toast("仍有事件队列项目未结算", true);
    if (appData.state.pendingDeaths.some((item) => !item.rewardResolved) && !appData.state.meta.debug) return toast("仍有死亡未确认凶手与奖励", true);
    if (appData.state.meta.stage === "resolution" && unpublished && !appData.state.meta.debug) return toast("仍有玩家公告未审核发布", true);
    const next = appData.state.meta.stage === "daily"
      ? (appData.state.meta.initialSetupPending ? "第1天夜晚行动回合（白天已由系统完成）" : `第${appData.state.meta.day}天白天行动回合`)
      : appData.state.meta.phase === "day" ? `第${appData.state.meta.day}天夜晚行动回合` : `日末检查并进入第${appData.state.meta.day + 1}天每日技能准备`;
    const missingHabitat = appData.state.players.filter((player) => player.status === "alive" && !player.visitedHabitatDay);
    const habitatWarning = appData.state.meta.phase === "night" && appData.state.meta.stage !== "daily" && missingHabitat.length
      ? `\n\n警告：${missingHabitat.map((player) => player.name).join("、")}在白天和夜晚两个回合内都未访问栖息地，推进后将精神崩溃死亡。`
      : "";
    if (!confirm(`确认推进到${next}？${habitatWarning}\n该操作可撤销。`)) return;
    const advanced = commit(`推进阶段到${next}`, (state) => Core.advancePhase(state));
    if (advanced) {
      $("#action-input").value = "";
      renderDirector();
    }
  }

  function savePlayer(button) {
    const row = button.closest("tr");
    const id = button.dataset.player;
    const values = Object.fromEntries($$("[data-field]", row).map((input) => [input.dataset.field, input.value]));
    commit(`修改玩家状态：${Core.getPlayer(appData.state, id).name}`, (state) => {
      const player = Core.getPlayer(state, id);
      player.status = values.status;
      player.roomId = values.roomId;
      ["hp", "maxHp", "str", "int", "sta", "maxSta"].forEach((key) => { player.stats[key] = Number(values[key]); });
    }, appData.state.meta.debug);
  }

  async function namedSave() {
    if (!appData.state) return toast("尚未开局", true);
    const values = await askDecision({
      kicker: "LOCAL CHECKPOINT",
      title: "保存命名检查点",
      summary: "命名存档与自动历史分开保存，适合每天开始前或重大结算前手工留档。",
      fields: [{ name: "name", label: "存档名称", type: "text", required: true, value: `第${appData.state.meta.day}天-${phaseLabel(appData.state.meta.phase)}-${new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}` }],
      confirmLabel: "保存检查点"
    });
    if (!values) return;
    const saves = getNamedSaves();
    saves.push({ id: `save-${Date.now()}`, name: values.name.trim(), at: new Date().toISOString(), state: clone(appData.state) });
    try {
      const recent = saves.slice(-12);
      if (History.serializedBytes(recent) > 1200000) throw new Error("命名存档超过安全容量");
      localStorage.setItem(NAMED_KEY, JSON.stringify(recent));
      renderNamedSaves();
      toast("命名存档已保存");
    } catch (_) { toast("命名存档空间不足，请改用JSON导出", true); }
  }

  function restoreHistory(index) {
    if (!confirm("恢复到该历史节点？当前状态会保留为一个可恢复分支。")) return;
    const item = appData.past[index];
    if (!item) return;
    appData.branches.push(History.stateBranch(appData.state, "历史恢复前状态", "恢复前"));
    appData.state = History.restoreBefore(appData.state, appData.past, index);
    appData.past = appData.past.slice(0, index);
    appData.future = [];
    persist(); renderAll(); toast("历史节点已恢复");
  }

  function download(name, content, type) {
    const blob = new Blob([content], { type: type || "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = name; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportJson() {
    if (!appData.state) return toast("尚未开局", true);
    const envelope = { schema: "white-bear-envelope", exportedAt: new Date().toISOString(), ...clone(appData) };
    download(`白熊公司_${appData.state.meta.id}_第${appData.state.meta.day}天.json`, JSON.stringify(envelope, null, 2), "application/json;charset=utf-8");
  }

  function validateImportedData(parsed) {
    const source = parsed && parsed.state ? {
      state: parsed.state,
      past: Array.isArray(parsed.past) ? parsed.past : [],
      future: Array.isArray(parsed.future) ? parsed.future : [],
      branches: Array.isArray(parsed.branches) ? parsed.branches : []
    } : { state: parsed, past: [], future: [], branches: [] };
    const data = History.normalizeAppData(clone(source));
    const validateState = (state, label) => {
      const validation = Core.validateSave(state);
      if (!validation.ok) throw new Error(`${label}：${validation.reason}`);
    };
    validateState(data.state, "当前状态无效");
    let cursor = clone(data.state);
    for (let index = data.past.length - 1; index >= 0; index -= 1) {
      cursor = History.undoState(cursor, data.past[index]);
      validateState(cursor, `撤销历史${index + 1}无效`);
    }
    cursor = clone(data.state);
    for (let index = data.future.length - 1; index >= 0; index -= 1) {
      cursor = History.redoState(cursor, data.future[index]);
      validateState(cursor, `重做历史${index + 1}无效`);
    }
    for (const branch of data.branches) validateState(History.branchEndpoint(branch), "分支末端无效");
    return data;
  }

  function importJson(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        const candidateData = validateImportedData(parsed);
        if (appData.state && !confirm("读取存档将替换当前状态；当前状态仍可先导出。继续吗？")) return;
        if (appData.state) candidateData.branches.push(History.stateBranch(appData.state, "读取JSON存档前", "读取前"));
        candidateData.branches = candidateData.branches.slice(-6);
        appData = candidateData;
        persist(); renderAll(); toast("存档读取成功");
      } catch (error) { toast(`读取失败：${error.message}`, true); }
    };
    reader.readAsText(file, "utf-8");
  }

  function exportCsv() {
    if (!appData.state) return toast("尚未开局", true);
    const quote = (value) => `"${String(value == null ? "" : value).replace(/"/g, '""')}"`;
    const rows = [["时间", "类型", "内容", "Debug"], ...appData.state.events.map((event) => [event.at, event.type, event.text, event.debug ? "是" : "否"])];
    download(`白熊公司_事件日志_${appData.state.meta.id}.csv`, "\ufeff" + rows.map((row) => row.map(quote).join(",")).join("\r\n"), "text/csv;charset=utf-8");
  }

  function reportHtml(privateMode) {
    const state = appData.state;
    const title = privateMode ? "完整裁判复盘" : "公开战报";
    const playerRows = state.players.map((player, index) => {
      const role = Rules.roleById[player.roleId];
      const room = Core.getRoom(state, player.roomId);
      const rank = state.ranking.indexOf(player.id);
      return `<tr><td>${rank >= 0 ? rank + 1 : "—"}</td><td>${esc(player.name)}</td>${privateMode ? `<td>${esc(role.name)}</td><td>${room ? room.currentFloor : "—"}层 · ${esc(room ? Rules.roomById[room.id].name : "")}</td><td>${player.stats.hp}/${player.stats.maxHp} · ${player.stats.str} · ${player.stats.int} · ${player.stats.sta}/${player.stats.maxSta}</td>` : ""}<td>${esc(statusLabel(player.status))}</td><td>${esc(rank >= 0 ? rankingAwards(state, player.id, rank) : "—")}</td></tr>`;
    }).join("");
    const events = (privateMode ? state.events : state.published).map((event) => `<li><time>${esc(new Date(event.at || event.publishedAt).toLocaleString("zh-CN"))}</time> ${esc(event.text)}</li>`).join("");
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title><style>body{font-family:"Segoe UI","Microsoft YaHei",sans-serif;margin:36px;color:#172326}h1{margin-bottom:4px}p{color:#607277}table{width:100%;border-collapse:collapse;margin:24px 0}th,td{border:1px solid #cbd5d7;padding:8px;text-align:left;font-size:12px}th{background:#edf3f2}li{margin:7px 0;font-size:12px}time{color:#6d7f82;font-family:monospace}button{position:fixed;right:25px;top:25px;padding:10px 14px}@media print{button{display:none}}</style></head><body><button onclick="print()">打印 / 保存PDF</button><h1>白熊公司 · ${title}</h1><p>规则0.2 · 对局 ${esc(state.meta.id)} · 导出于 ${esc(new Date().toLocaleString("zh-CN"))}</p><h2>最终状态</h2><table><thead><tr><th>名次</th><th>玩家</th>${privateMode ? "<th>角色</th><th>最终位置</th><th>属性（血/武/智/体）</th>" : ""}<th>状态</th><th>奖励</th></tr></thead><tbody>${playerRows}</tbody></table><h2>${privateMode ? "完整裁判事件" : "公开公告"}</h2><ol>${events || "<li>暂无记录</li>"}</ol></body></html>`;
  }

  function openReport(privateMode) {
    if (!appData.state) return toast("尚未开局", true);
    const win = window.open("", "_blank");
    if (!win) return toast("浏览器阻止了报告窗口，请允许弹窗", true);
    win.document.open(); win.document.write(reportHtml(privateMode)); win.document.close();
  }

  function initRanking() {
    commit("生成终局手排列表", (state) => {
      const escaped = state.players.filter((player) => player.status === "escaped");
      const alive = state.players.filter((player) => player.status === "alive");
      const dead = state.players.filter((player) => player.status === "dead").slice().reverse();
      state.ranking = [...escaped, ...alive, ...dead].map((player) => player.id);
    });
  }

  function moveRank(index, delta) {
    commit("调整终局排名", (state) => {
      const next = index + delta;
      if (next < 0 || next >= state.ranking.length) return;
      [state.ranking[index], state.ranking[next]] = [state.ranking[next], state.ranking[index]];
    });
  }

  function renderDebugJson() {
    if (!appData.state) return;
    $("#debug-json").value = JSON.stringify(appData.state, null, 2);
  }

  function tickTimer() {
    const state = appData.state;
    if (!state) return;
    const remaining = calculatedTimer(state.timer);
    $("#judge-timer").textContent = formatTime(remaining);
    if (state.timer.running && remaining <= 0) {
      commit("阶段计时结束", (current) => {
        current.timer.running = false;
        current.timer.remaining = 0;
        current.timer.endsAt = null;
        current.publicQueue.push({ id: `pub-${Date.now()}`, type: "timer", text: "本阶段计时结束", createdAt: new Date().toISOString(), published: false });
        current.events.push(Core.makeEvent("timer", "本阶段计时结束，已生成待发布公告。"));
      });
    } else if (state.timer.running) {
      const projection = Core.publicProjection(state);
      projection.timer.remaining = remaining;
      if (channel) channel.postMessage(projection);
      try { localStorage.setItem(PUBLIC_KEY, JSON.stringify(projection)); } catch (_) {}
    }
  }

  function bindEvents() {
    $("#main-nav").addEventListener("click", (event) => {
      const button = event.target.closest("[data-tab]");
      if (button) {
        switchTab(button.dataset.tab);
        if (["guide", "building"].includes(button.dataset.tab)) requestAnimationFrame(() => $(`#tab-${button.dataset.tab}`).scrollIntoView({ behavior: "smooth", block: "start" }));
      }
    });
    $("#setup-roster-body").addEventListener("change", (event) => {
      if (event.target.matches(".roster-role")) {
        syncSetupRoster();
        const row = event.target.closest("tr");
        const role = Rules.roleById[event.target.value];
        $(".roster-floor", row).textContent = `${role.floor}层`;
        $(".roster-stats", row).textContent = `血${role.hp} / 武${role.str} / 智${role.int} / 体${role.sta}`;
      }
      checkRoster();
      renderDirector();
    });
    $("#setup-roster-body").addEventListener("click", (event) => {
      const button = event.target.closest(".remove-roster");
      if (button) removeRosterPlayer(Number(button.dataset.index));
    });
    $("#setup-roster-body").addEventListener("input", () => { checkRoster(); renderDirector(); });
    $("#setup-debug").addEventListener("change", () => { checkRoster(); renderDirector(); });
    $("#fill-default-roster").addEventListener("click", defaultRoster);
    $("#add-roster-player").addEventListener("click", addRosterPlayer);
    $("#create-game").addEventListener("click", createGame);
    $("#undo-button").addEventListener("click", undo);
    $("#redo-button").addEventListener("click", redo);
    $("#open-public").addEventListener("click", () => {
      const url = location.href.split("#")[0] + "#public";
      const win = window.open(url, "whitebear-public", "width=1280,height=800");
      setTimeout(() => { if (win && appData.state) win.postMessage(Core.publicProjection(appData.state), "*"); }, 500);
    });
    $("#timer-toggle").addEventListener("click", () => commit(appData.state.timer.running ? "暂停计时" : "开始计时", (state) => {
      if (state.timer.running) {
        state.timer.remaining = calculatedTimer(state.timer);
        state.timer.running = false; state.timer.endsAt = null;
      } else {
        state.timer.running = true;
        state.timer.endsAt = new Date(Date.now() + state.timer.remaining * 1000).toISOString();
      }
    }));
    $("#timer-reset").addEventListener("click", () => commit("重置阶段计时", (state) => {
      state.timer.running = false; state.timer.remaining = state.timer.duration; state.timer.endsAt = null;
    }));
    $("#copy-action-template").addEventListener("click", actionTemplate);
    $("#action-input").addEventListener("input", renderDirector);
    $("#parse-actions").addEventListener("click", parseActions);
    $("#preview-movement").addEventListener("click", previewMovement);
    $("#apply-movement").addEventListener("click", applyMovement);
    $("#skill-actor").addEventListener("change", renderSkillControls);
    $("#skill-kind").addEventListener("change", renderSkillControls);
    $("#skill-target-a").addEventListener("change", renderSkillControls);
    $("#apply-skill").addEventListener("click", applySkillUi);
    $("#director-console").addEventListener("click", (event) => {
      const button = event.target.closest("[data-director-action]");
      if (button) runDirectorAction(button.dataset.directorAction);
    });
    $("#director-collapse").addEventListener("click", () => setDirectorCollapsed(!directorCollapsed));
    document.addEventListener("keydown", (event) => {
      if (event.altKey && event.key === "Enter") {
        event.preventDefault();
        if (activeTab === "guide") return;
        runDirectorAction($("#director-primary").dataset.directorAction);
      }
    });
    $("#queue-manual-event").addEventListener("click", queueManualEvent);
    $("#copy-groups").addEventListener("click", () => {
      if (!appData.state || !appData.state.round.movementApplied) return toast("尚未生成讨论组", true);
      const text = Core.discussionGroups(appData.state, false).map((group) => `${group.room.currentFloor}层 ${Rules.roomById[group.room.id].name}：${group.members.map((member) => member.name).join("、")}`).join("\n");
      copyText(text || "本回合没有多人讨论组", "分组清单已复制");
    });
    $("#discussion-groups").addEventListener("click", async (event) => {
      const attack = event.target.closest(".queue-attack");
      const floor = event.target.closest(".queue-floor");
      const toxin = event.target.closest(".queue-toxin");
      const vote = event.target.closest(".resolve-vote");
      if (attack) {
        const member = attack.closest(".group-member");
        const defenderId = $(".attack-target", member).value;
        if (!defenderId) return toast("请选择攻击目标", true);
        commit("将攻击加入事件队列", (state) => {
          const reciprocal = state.round.eventQueue.find((item) => item.kind === "combat" && !item.applied && item.payload.attackerId === defenderId && item.payload.defenderId === attack.dataset.attacker);
          if (reciprocal) {
            reciprocal.payload.mutual = true;
            reciprocal.text = `${Core.getPlayer(state, attack.dataset.attacker).name}与${Core.getPlayer(state, defenderId).name}互相攻击（按一次攻击结算）`;
          } else {
            Core.queueEvent(state, { kind: "combat", text: `${Core.getPlayer(state, attack.dataset.attacker).name}攻击${Core.getPlayer(state, defenderId).name}`, payload: { attackerId: attack.dataset.attacker, defenderId } });
          }
          state.round.eventQueue.sort((left, right) => {
            if (left.kind === "toxin" && right.kind !== "toxin") return -1;
            if (right.kind === "toxin" && left.kind !== "toxin") return 1;
            if (left.kind !== "combat" || right.kind !== "combat") return 0;
            return Core.getPlayer(state, right.payload.attackerId).originalFloor - Core.getPlayer(state, left.payload.attackerId).originalFloor;
          });
        });
      } else if (floor) {
        const player = Core.getPlayer(appData.state, floor.dataset.player);
        const payload = await floorPayload(player.roomId, player);
        if (!payload) return;
        commit("将楼层效果加入事件队列", (state) => {
          Core.queueEvent(state, { kind: "floor", text: `${player.name}尝试发动${Rules.roomById[player.roomId].name}效果`, payload: { playerId: player.id, ...payload } });
        });
      } else if (toxin) {
        const card = toxin.closest(".group-card");
        const actor = Core.getPlayer(appData.state, toxin.dataset.actor);
        const group = Core.discussionGroups(appData.state, true).find((item) => item.room.id === card.dataset.room);
        const candidates = group ? group.members.filter((item) => item.id !== actor.id) : [];
        if (!candidates.length) return toast("同空间没有可选择的剧毒物目标", true);
        const targetChoice = await askDecision({
          kicker: "剧毒物 · 优先结算",
          title: `选择${actor.name}的剧毒物目标`,
          summary: "目标范围已经限定为同一空间内的其他存活角色。剧毒会自动排在攻击之前。",
          rule: Rules.roomById.chemical.effect,
          fields: [{ name: "targetId", label: "同空间目标", type: "select", required: true, value: candidates[0].id, options: candidates.map((item) => ({ value: item.id, label: `${item.name} · 血${item.stats.hp} · ${item.items.armorAvailable ? "防弹衣" : "无防弹衣"} · ${item.items.bubbleExpires !== null ? "有泡泡" : "无泡泡"}` })) }],
          confirmLabel: "选择目标"
        });
        if (!targetChoice) return;
        const target = candidates.find((item) => item.id === targetChoice.targetId);
        const protections = {};
        if (target.items.armorAvailable && target.items.bubbleExpires !== null) {
          const protectionChoice = await askDecision({
            kicker: "剧毒物 · 防护选择",
            title: `选择${target.name}消耗的防护`,
            summary: "本次剧毒带有致死性标签，防弹衣和泡泡均可抵挡。",
            rule: "多防护并存时由裁判选择；选择会随剧毒事件一起写入队列。",
            fields: [{ name: "protection", label: "消耗项", type: "select", value: "bubble", required: true, options: [{ value: "bubble", label: "泡泡" }, { value: "armor", label: "防弹衣" }] }],
            confirmLabel: "确认防护"
          });
          if (!protectionChoice) return;
          protections[target.id] = protectionChoice.protection;
        }
        commit("将剧毒物加入事件队列", (state) => {
          Core.queueEvent(state, { kind: "toxin", text: `${actor.name}对${target.name}使用剧毒物（优先于攻击）`, payload: { actorId: actor.id, targetIds: [target.id], protections } });
          state.round.eventQueue.sort((left, right) => left.kind === "toxin" && right.kind !== "toxin" ? -1 : right.kind === "toxin" && left.kind !== "toxin" ? 1 : 0);
        });
      } else if (vote) {
        const card = vote.closest(".group-card");
        const ballots = $$(".group-member", card).map((row) => ({ voterId: row.dataset.player, targetId: $(".vote-target", row).value }));
        if (ballots.some((item) => !item.targetId)) return toast("每名玩家都必须选择投票对象", true);
        commit("结算联合国会议室投票", (state) => {
          const result = Core.resolveVote(state, vote.dataset.room, ballots);
          if (!result.ok) throw new Error(result.reason);
        });
      }
    });
    $("#players-body").addEventListener("click", (event) => {
      const button = event.target.closest(".save-player");
      if (button) savePlayer(button);
    });
    $("#swap-rooms").addEventListener("click", () => {
      const a = $("#swap-room-a").value, b = $("#swap-room-b").value;
      if (!a || !b || a === b) return toast("请选择两个不同房间", true);
      commit("裁判交换两张房间卡", (state) => {
        const ra = Core.getRoom(state, a), rb = Core.getRoom(state, b);
        [ra.currentFloor, rb.currentFloor] = [rb.currentFloor, ra.currentFloor];
        state.events.push(Core.makeEvent("room-swap", `${Rules.roomById[a].name}与${Rules.roomById[b].name}交换位置。`));
      }, appData.state.meta.debug);
    });
    $("#event-queue").addEventListener("click", async (event) => {
      const apply = event.target.closest(".apply-event");
      const up = event.target.closest(".queue-up");
      const down = event.target.closest(".queue-down");
      const skip = event.target.closest(".skip-event");
      if (apply) await applyQueueEvent(apply.dataset.id);
      if (up) moveQueue(up.dataset.id, -1);
      if (down) moveQueue(down.dataset.id, 1);
      if (skip) {
        const values = await askDecision({
          kicker: "EVENT RULING",
          title: "跳过事件队列项目",
          summary: "跳过不会删除原事件，原因会进入裁判审计记录并可随历史撤销。",
          fields: [{ name: "reason", label: "改判或跳过原因", type: "textarea", required: true, value: "裁判改判" }],
          confirmLabel: "确认跳过"
        });
        if (values) commit("跳过事件队列项目", (state) => { const item = state.round.eventQueue.find((entry) => entry.id === skip.dataset.id); if (item) { item.skipped = true; item.rulingNote = values.reason.trim(); } });
      }
    });
    $("#death-review").addEventListener("click", (event) => {
      const button = event.target.closest(".resolve-death");
      if (button) resolveDeathCard(button);
    });
    $("#public-queue").addEventListener("click", async (event) => {
      const publish = event.target.closest(".publish-announcement");
      const edit = event.target.closest(".edit-announcement");
      if (publish) commit("发布玩家公告", (state) => { const result = Core.publishAnnouncement(state, publish.dataset.id); if (!result.ok) throw new Error(result.reason); });
      if (edit) {
        const item = appData.state.publicQueue.find((entry) => entry.id === edit.dataset.id);
        const values = await askDecision({
          kicker: "PUBLIC BULLETIN",
          title: "编辑待发布公告",
          summary: "只有确认发布后的内容才会进入玩家公屏。",
          fields: [{ name: "text", label: "公告文案", type: "textarea", required: true, value: item.text }],
          confirmLabel: "保存文案"
        });
        if (values) commit("编辑待发布公告", (state) => { state.publicQueue.find((entry) => entry.id === edit.dataset.id).text = values.text.trim(); });
      }
    });
    $("#named-save").addEventListener("click", namedSave);
    $("#refresh-named-saves").addEventListener("click", renderNamedSaves);
    $("#history-list").addEventListener("click", (event) => {
      const button = event.target.closest(".restore-history");
      if (button) restoreHistory(Number(button.dataset.index));
    });
    $("#named-saves").addEventListener("click", (event) => {
      const load = event.target.closest(".load-named");
      const del = event.target.closest(".delete-named");
      const saves = getNamedSaves();
      if (load) {
        const found = saves.find((save) => save.id === load.dataset.id);
        if (found && confirm(`读取存档“${found.name}”？`)) {
          const validation = Core.validateSave(found.state);
          if (!validation.ok) return toast(`命名存档损坏：${validation.reason}`, true);
          if (appData.state) appData.branches.push(History.stateBranch(appData.state, "读取命名存档前", "读取前"));
          appData.state = clone(found.state); appData.past = []; appData.future = []; persist(); renderAll();
        }
      }
      if (del) {
        localStorage.setItem(NAMED_KEY, JSON.stringify(saves.filter((save) => save.id !== del.dataset.id)));
        renderNamedSaves();
      }
    });
    $("#branch-list").addEventListener("click", (event) => {
      const button = event.target.closest(".restore-branch");
      if (!button) return;
      const branch = appData.branches.find((item) => item.id === button.dataset.id);
      const endpoint = History.branchEndpoint(branch);
      if (endpoint && confirm("恢复该分支末端？当前状态会保留为新分支。")) {
        const validation = Core.validateSave(endpoint);
        if (!validation.ok) return toast(`分支末端损坏：${validation.reason}`, true);
        appData.branches.push(History.stateBranch(appData.state, "分支切换前", "切换前"));
        appData.branches = appData.branches.slice(-6);
        appData.state = endpoint; appData.past = []; appData.future = []; persist(); renderAll();
      }
    });
    $("#init-ranking").addEventListener("click", initRanking);
    $("#ranking-list").addEventListener("click", (event) => {
      const up = event.target.closest(".rank-up"), down = event.target.closest(".rank-down");
      if (up) moveRank(Number(up.dataset.index), -1);
      if (down) moveRank(Number(down.dataset.index), 1);
    });
    $("#export-json").addEventListener("click", exportJson);
    $("#import-json").addEventListener("change", (event) => importJson(event.target.files[0]));
    $("#export-csv").addEventListener("click", exportCsv);
    $("#open-public-report").addEventListener("click", () => openReport(false));
    $("#open-private-report").addEventListener("click", () => openReport(true));
    $("#demo-create-game").addEventListener("click", () => createDemoGame(false));
    $("#demo-load-actions").addEventListener("click", loadDemoActions);
    $("#demo-run-movement").addEventListener("click", runDemoMovement);
    $("#demo-inject-events").addEventListener("click", injectDemoEvents);
    $("#demo-publish").addEventListener("click", publishDemoAnnouncement);
    $("#demo-self-check").addEventListener("click", runDemoChecks);
    $("#demo-run-all").addEventListener("click", runFullDemo);
    $("#demo-copy-actions").addEventListener("click", () => copyText(demoActionText(), "演示行动已复制"));
    $("#guide-enter-tool").addEventListener("click", () => enterToolFromGuide(true));
    $("#guide-enter-once").addEventListener("click", () => enterToolFromGuide(false));
    $("#guide-open-demo").addEventListener("click", openDemoFromGuide);
    $("#guide-demo-cta").addEventListener("click", openDemoFromGuide);
    $("#debug-enabled").addEventListener("change", (event) => {
      if (!appData.state) { event.target.checked = false; return toast("请先创建游戏", true); }
      if (event.target.checked && !confirm("Debug允许直接修改完整状态。所有操作会留痕，但正式对局可能被改变。继续吗？")) { event.target.checked = false; return; }
      commit(event.target.checked ? "启用Debug模式" : "关闭Debug模式", (state) => { state.meta.debug = event.target.checked; }, true);
    });
    $("#debug-refresh-json").addEventListener("click", renderDebugJson);
    $("#debug-apply-json").addEventListener("click", () => {
      try {
        const parsed = JSON.parse($("#debug-json").value);
        const validation = Core.validateSave(parsed);
        if (!validation.ok) throw new Error(validation.reason);
        commit("Debug应用完整状态JSON", (state) => {
          Object.keys(state).forEach((key) => delete state[key]);
          Object.assign(state, clone(parsed));
          state.meta.debug = true;
        }, true);
      } catch (error) { toast(error.message, true); }
    });
    $("#debug-jump").addEventListener("click", () => commit("Debug跳转天数与阶段", (state) => {
      state.meta.day = Math.max(1, Number($("#debug-day").value) || 1);
      state.meta.phase = $("#debug-phase").value;
      state.meta.stage = $("#debug-stage").value;
      state.meta.dayCycle = state.meta.phase === "night"
        ? { dayAction: "completed", nightAction: state.meta.stage === "daily" ? "pending" : "active" }
        : { dayAction: state.meta.stage === "daily" ? "pending" : "active", nightAction: "pending" };
    }, true));
    $("#debug-record-die").addEventListener("click", () => commit("Debug记录指定骰点", (state) => {
      state.dice.push({ id: `debug-die-${Date.now()}`, at: new Date().toISOString(), roll: Number($("#debug-die").value), source: "debug", purpose: "Debug指定" });
    }, true));
    $("#debug-step-event").addEventListener("click", () => {
      const next = appData.state && appData.state.round.eventQueue.find((item) => !item.applied && !item.skipped);
      if (!next) return toast("没有可单步应用的事件", true);
      applyQueueEvent(next.id);
    });
    $("#rule-search").addEventListener("input", renderRules);
  }

  if (location.hash === "#public") {
    initPublic();
    return;
  }

  loadAppData();
  defaultRoster();
  let defaultWorkspaceTab = "setup";
  if (appData.state) {
    setupRoster = appData.state.players.map((player) => ({ name: player.name, roleId: player.roleId }));
    renderSetupRoster();
    defaultWorkspaceTab = "round";
  }
  let guideSeen = false;
  try { guideSeen = localStorage.getItem(GUIDE_KEY) === "1"; } catch (_) {}
  activeTab = guideSeen ? defaultWorkspaceTab : "guide";
  bindEvents();
  restoreDirectorCollapse();
  renderAll();
  setInterval(tickTimer, 500);
})();
