const test = require("node:test");
const assert = require("node:assert/strict");
const Rules = require("./rules-data.js");
const Core = require("./rules-core.js");
const History = require("./history-store.js");

function gameState() {
  return Core.createInitialState(Rules.roles.map((role, index) => ({
    id: `p${index + 1}`,
    name: `玩家${index + 1}`,
    roleId: role.id
  })));
}

test("差量历史可以无损撤销和重做对象及数组变化", () => {
  const before = gameState();
  const after = History.clone(before);
  after.players[0].stats.hp -= 1;
  after.events.push(Core.makeEvent("test", "测试事件"));
  after.round.notes.push("裁判备注");
  const entry = History.createEntry("测试修改", before, after);
  assert.deepEqual(History.undoState(after, entry), before);
  assert.deepEqual(History.redoState(before, entry), after);
});

test("连续撤销后保留分支恢复到真正末端", () => {
  let current = gameState();
  const past = [];
  for (let index = 1; index <= 3; index += 1) {
    const before = History.clone(current);
    current.meta.day = index + 1;
    const entry = History.createEntry(`推进${index}`, before, current);
    past.push(entry);
  }
  const future = [];
  for (let index = 0; index < 2; index += 1) {
    const entry = past.pop();
    current = History.undoState(current, entry);
    future.push(entry);
  }
  assert.equal(current.meta.day, 2);
  const branch = History.branchFromFuture(current, future, "新操作前");
  assert.equal(History.branchEndpoint(branch).meta.day, 4);
});

test("任意历史节点恢复使用差量逆序重建", () => {
  let current = gameState();
  const past = [];
  for (let index = 0; index < 4; index += 1) {
    const before = History.clone(current);
    current.players[0].stats.sta -= 1;
    past.push(History.createEntry(`体力-${index + 1}`, before, current));
  }
  const restored = History.restoreBefore(current, past, 1);
  assert.equal(restored.players[0].stats.sta, gameState().players[0].stats.sta - 1);
});

test("旧版全量历史可以迁移为差量格式", () => {
  const first = gameState();
  const second = History.clone(first);
  second.meta.day = 2;
  const current = History.clone(second);
  current.meta.day = 3;
  const data = History.normalizeAppData({
    state: current,
    past: [
      { label: "第一步", at: new Date().toISOString(), state: first },
      { label: "第二步", at: new Date().toISOString(), state: second }
    ],
    future: [],
    branches: []
  });
  assert.equal(data.historyVersion, 2);
  assert.equal(data.past.every((entry) => !entry.state && Array.isArray(entry.undoPatch)), true);
  assert.equal(History.undoState(data.state, data.past.at(-1)).meta.day, 2);
});

test("160次长局历史使用差量后保持在安全容量内", () => {
  let current = gameState();
  const past = [];
  for (let index = 0; index < 160; index += 1) {
    const before = History.clone(current);
    current.events.push(Core.makeEvent("audit", `模拟裁判操作${index}：移动、技能、楼层、战斗和公告`));
    current.players[index % current.players.length].stats.sta = Math.max(0, current.players[index % current.players.length].stats.sta - 1);
    past.push(History.createEntry(`节点${index}`, before, current));
  }
  const data = { state: current, past, future: [], branches: [], historyVersion: 2 };
  assert.ok(History.serializedBytes(data) < 1000000);
  assert.equal(History.pruneToBudget(data, 3600000).withinBudget, true);
});
