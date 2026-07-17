const test = require("node:test");
const assert = require("node:assert/strict");
const Rules = require("./rules-data.js");
const Core = require("./rules-core.js");
const Workflow = require("./workflow-guide.js");

function game(count = 3) {
  const roster = Rules.roles.slice(0, count).map((role, index) => ({
    id: `p${index + 1}`,
    name: `玩家${index + 1}`,
    roleId: role.id
  }));
  return Core.createInitialState(roster);
}

function guide(state, context) {
  return Workflow.buildDirectorModel(state, Object.assign({ timerRemaining: 300 }, context));
}

test("导演台在开局设置中只保留一个主操作", () => {
  const blocked = guide(null, { setupReady: false, setupRosterCount: 0 });
  assert.equal(blocked.primary.action, "open-setup");
  assert.equal(blocked.remaining, 3);

  const ready = guide(null, { setupReady: true, setupRosterCount: 17 });
  assert.equal(ready.primary.action, "create-game");
  assert.match(ready.primary.label, /17 人/);
  assert.equal(ready.remaining, 1);
});

test("每日技能阶段的唯一主操作是确认后推进", () => {
  const state = game();
  const model = guide(state);
  assert.equal(state.meta.stage, "daily");
  assert.equal(model.primary.action, "advance-phase");
  assert.match(model.primary.label, /第1天夜晚/);
  assert.equal(model.tasks.find((item) => item.id === "day-one-system").status, "done");
  assert.match(model.summary, /第1天白天行动已按规则/);
});

test("导演台明确区分白天结束进入夜晚与夜晚结束执行日末", () => {
  const state = game();
  state.meta.initialSetupPending = false;
  state.meta.day = 2;
  state.meta.phase = "day";
  state.meta.stage = "resolution";
  state.meta.dayCycle = { dayAction: "active", nightAction: "pending" };
  let model = guide(state);
  assert.match(model.primary.label, /白天行动已完成，进入夜晚行动/);

  state.meta.phase = "night";
  state.meta.dayCycle = { dayAction: "completed", nightAction: "active" };
  model = guide(state);
  assert.match(model.primary.label, /夜晚行动已完成，执行日末检查/);
});

test("移动阶段按录入、解析、预览、确认逐步给出主操作", () => {
  const state = game();
  Core.advancePhase(state);
  let model = guide(state, { actionInputHasText: false });
  assert.equal(model.primary.action, "focus-actions");

  model = guide(state, { actionInputHasText: true });
  assert.equal(model.primary.action, "parse-actions");

  state.round.submissions = Core.parseActionText("玩家1 停留\n玩家2 停留\n玩家3 停留", state.players);
  model = guide(state);
  assert.equal(model.primary.action, "preview-movement");
  assert.equal(model.remaining, 2);

  state.round.movementPreview = Core.previewMovements(state);
  model = guide(state);
  assert.equal(model.primary.action, "apply-movement");
  assert.equal(model.remaining, 1);
});

test("未提交行动默认挂机并提示，但不阻断移动预览", () => {
  const state = game();
  Core.advancePhase(state);
  state.round.submissions = Core.parseActionText("玩家1 停留", state.players);
  const model = guide(state);
  assert.equal(model.primary.action, "preview-movement");
  assert.equal(model.tone, "warning");
  assert.equal(model.tasks[0].status, "done");
  assert.match(model.summary, /2名未提交者按停留处理/);
  assert.match(model.alerts[0].text, /默认停留/);
});

test("重复或非法格式仍会阻断正式流程", () => {
  const state = game();
  Core.advancePhase(state);
  state.round.submissions = Core.parseActionText("玩家1 停留\n玩家1 上楼\n玩家2 停留\n玩家3 停留", state.players);
  const model = guide(state);
  assert.equal(model.primary.action, "focus-actions");
  assert.equal(model.tasks[0].status, "blocked");
});

test("楼层交互必须由裁判显式确认完成后才进入结算", () => {
  const state = game();
  state.meta.stage = "interaction";
  state.round.movementApplied = true;
  Core.queueEvent(state, { kind: "note", text: "测试裁定" });
  const model = guide(state);
  assert.equal(model.primary.action, "enter-resolution");
  assert.match(model.primary.label, /结算 1 项事件/);
});

test("任何阶段一旦出现未确认死亡都会抢占当前主操作", () => {
  const state = game();
  state.meta.stage = "interaction";
  state.round.movementApplied = true;
  state.pendingDeaths.push({ id: "death-urgent", playerId: "p1", rewardResolved: false });
  const model = guide(state);
  assert.equal(model.primary.action, "open-death-review");
  assert.equal(model.tone, "danger");
});

test("非结算阶段的待发布公告会先抢占主操作，发布后恢复原流程", () => {
  const state = game();
  state.publicQueue.push({ id: "pub-attention", text: "计时结束", published: false });
  let model = guide(state);
  assert.equal(model.primary.action, "open-public-queue");
  state.publicQueue[0].published = true;
  model = guide(state);
  assert.equal(model.primary.action, "advance-phase");
});

test("事件结算优先级为死亡暂停、队列、公告、阶段推进", () => {
  const state = game();
  state.meta.stage = "resolution";
  const queued = Core.queueEvent(state, { kind: "note", text: "测试事件" });
  let model = guide(state);
  assert.equal(model.primary.action, "apply-next-event");

  state.pendingDeaths.push({ id: "death-1", playerId: "p1", rewardResolved: false });
  model = guide(state);
  assert.equal(model.primary.action, "open-death-review");
  assert.equal(model.tone, "danger");

  state.pendingDeaths[0].rewardResolved = true;
  queued.applied = true;
  state.publicQueue.push({ id: "pub-1", text: "测试公告", published: false });
  model = guide(state);
  assert.equal(model.primary.action, "open-public-queue");

  state.publicQueue[0].published = true;
  model = guide(state);
  assert.equal(model.primary.action, "advance-phase");
});

test("终局导演台先生成排名，再引导导出", () => {
  const state = game();
  state.meta.stage = "final";
  let model = guide(state);
  assert.equal(model.primary.action, "prepare-ranking");
  state.ranking = state.players.map((player) => player.id);
  model = guide(state);
  assert.equal(model.primary.action, "open-reports");
});

test("公屏阶段提示只根据公开阶段生成", () => {
  assert.equal(Workflow.publicInstruction("movement", "day"), "请按裁判要求提交白天行动回合安排");
  assert.equal(Workflow.publicInstruction("resolution", "night"), "裁判正在结算夜晚行动回合，请保持当前状态");
});

test("玩家公屏流程只由公开阶段、昼夜和日期生成", () => {
  const flow = Workflow.publicFlow("movement", "night", 2);
  assert.match(flow.name, /夜晚行动/);
  assert.match(flow.detail, /提交/);
  assert.match(flow.next, /确认移动/);
  assert.equal(flow.steps.length, 5);
  assert.equal(flow.steps[0].status, "done");
  assert.equal(flow.steps[1].status, "active");
  assert.equal(flow.steps[2].status, "pending");
});

test("战略快照突出存活人数、体力、返巢、外援和剧毒门槛", () => {
  const state = game();
  state.players[0].stats.hp = 1;
  state.players[0].stats.sta = 0;
  state.players[0].visitedHabitatDay = false;
  state.players[1].items.rescue = 2;
  state.players[2].items.toxins = 1;
  const snapshot = Workflow.buildStrategicSnapshot(state);
  assert.equal(snapshot.thresholds.secretaryLocked, true);
  assert.equal(snapshot.thresholds.toxinCraft, 2);
  assert.equal(snapshot.metrics.find((item) => item.id === "alive").value, "3/3");
  assert.equal(snapshot.metrics.find((item) => item.id === "sta").value, "1");
  assert.ok(snapshot.alerts.some((item) => /未访问栖息地/.test(item.title)));
  assert.ok(snapshot.alerts.some((item) => /外援逃生/.test(item.title)));
  assert.ok(snapshot.alerts.some((item) => /剧毒物/.test(item.title)));
});

test("白天未返巢只警告，进入夜晚后升级为日末危险", () => {
  const state = game();
  state.meta.initialSetupPending = false;
  state.players[0].visitedHabitatDay = false;
  state.meta.phase = "day";
  let snapshot = Workflow.buildStrategicSnapshot(state);
  assert.equal(snapshot.alerts.find((item) => /尚未访问栖息地/.test(item.title)).tone, "warning");
  assert.match(snapshot.metrics.find((item) => item.id === "habitat").detail, /夜晚仍可补返巢/);

  state.meta.phase = "night";
  snapshot = Workflow.buildStrategicSnapshot(state);
  assert.equal(snapshot.alerts.find((item) => /尚未访问栖息地/.test(item.title)).tone, "danger");
  assert.match(snapshot.metrics.find((item) => item.id === "habitat").detail, /夜晚结束后崩溃/);
});
