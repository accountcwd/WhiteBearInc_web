const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Rules = require("./rules-data.js");
const Core = require("./rules-core.js");

function roster(count = 18) {
  return Rules.roles.slice(0, count).map((role, index) => ({
    id: `p${index + 1}`,
    name: `玩家${index + 1}`,
    roleId: role.id
  }));
}

function state(count = 18) {
  return Core.createInitialState(roster(count), { debug: count < 18 });
}

test("正式局支持非18人人数变体，规则角色唯一，额外玩家可用无专属角色", () => {
  const small = Core.createInitialState(roster(17));
  assert.equal(small.players.length, 17);
  const largeRoster = roster(18).concat({ id: "p19", name: "玩家19", roleId: "extra_staff" });
  const large = Core.createInitialState(largeRoster);
  assert.equal(large.players.length, 19);
  assert.equal(large.players[18].roomId, "lobby");
  assert.throws(() => Core.createInitialState([
    { id: "p1", name: "甲", roleId: "chairman" },
    { id: "p2", name: "乙", roleId: "chairman" }
  ]), /规则角色不能重复/);
  const duplicateDebug = Core.createInitialState([
    { id: "p1", name: "甲", roleId: "chairman" },
    { id: "p2", name: "乙", roleId: "chairman" }
  ], { debug: true });
  assert.equal(duplicateDebug.players.length, 2);
  const game = state();
  assert.equal(game.players.length, 18);
  assert.equal(game.meta.phase, "day");
});

test("解析规定格式、全角括号、电梯与缺交", () => {
  const game = state(3);
  const parsed = Core.parseActionText("【玩家1 上楼】\n玩家2：使用电梯前往 9层\n【玩家3  停留】", game.players);
  assert.equal(parsed.filter((item) => item.valid).length, 3);
  assert.equal(parsed.find((item) => item.playerId === "p2").action.targetFloor, 9);
  const missing = Core.parseActionText("玩家1 上楼", game.players);
  assert.equal(missing.filter((item) => item.missing).length, 2);
  assert.equal(missing.filter((item) => item.defaulted && item.valid && item.action.kind === "stay").length, 2);
  const preview = Core.previewMovements(game, missing);
  assert.equal(preview.filter((item) => ["p2", "p3"].includes(item.playerId) && item.ok && item.fromFloor === item.toFloor).length, 2);
});

test("重复提交不会静默覆盖", () => {
  const game = state(2);
  const parsed = Core.parseActionText("玩家1 上楼\n玩家1 下楼\n玩家2 停留", game.players);
  assert.equal(parsed.filter((item) => item.playerId === "p1" && !item.valid).length, 2);
});

test("电梯消耗体力并设置下回合自动返巢", () => {
  const game = state(2);
  const cleaner = game.players.find((player) => player.roleId === "cleaner");
  const chairman = game.players.find((player) => player.roleId === "chairman");
  // debug两人没有清洁工，手工把第二人改为普通角色即可验证普通消耗
  assert.equal(cleaner, undefined);
  chairman.visitedRooms.push("secretary");
  const submissions = Core.parseActionText("玩家1 使用电梯前往 9层\n玩家2 停留", game.players);
  const preview = Core.previewMovements(game, submissions);
  const item = preview.find((entry) => entry.playerId === chairman.id);
  assert.equal(item.cost, 1);
  Core.applyMovementPreview(game, preview);
  assert.equal(chairman.autoReturn, true);
  assert.equal(chairman.stats.sta, chairman.base.sta - 1);
});

test("CEO办公室要求访问秘书室", () => {
  const game = state(3);
  const player = game.players[2];
  player.roomId = "monitor";
  const submissions = [{
    playerId: player.id,
    valid: true,
    action: { kind: "elevator", targetFloor: 18 }
  }];
  const preview = Core.previewMovements(game, submissions);
  assert.match(preview.find((item) => item.playerId === player.id).reason, /秘书室/);
});

test("秘书室奇数限制只统计楼内存活者", () => {
  const game = state(3);
  const doctor = game.players.find((player) => player.roleId === "doctor");
  doctor.roomId = "lab";
  let preview = Core.previewMovements(game, [{ playerId: doctor.id, valid: true, action: { kind: "elevator", targetFloor: 17 } }]);
  assert.match(preview.find((item) => item.playerId === doctor.id).reason, /单数/);
  game.players[0].status = "escaped";
  preview = Core.previewMovements(game, [{ playerId: doctor.id, valid: true, action: { kind: "elevator", targetFloor: 17 } }]);
  assert.equal(preview.find((item) => item.playerId === doctor.id).ok, true);
});

test("战斗按任一智者参与时比较智力，平局无伤", () => {
  const game = state(6);
  const larry = game.players.find((player) => player.roleId === "larry");
  const cleaner = game.players.find((player) => player.roleId === "cleaner");
  cleaner.roomId = larry.roomId;
  cleaner.stats.int = larry.stats.int;
  const hp = cleaner.stats.hp;
  const result = Core.resolveCombat(game, larry.id, cleaner.id);
  assert.equal(result.tie, true);
  assert.equal(result.stat, "int");
  assert.equal(cleaner.stats.hp, hp);
});

test("防弹衣只挡致死性标签，泡泡可挡普通致命一击", () => {
  const game = state(2);
  const bodyguard = game.players.find((player) => player.roleId === "bodyguard");
  bodyguard.stats.hp = 1;
  let result = Core.applyDamage(game, bodyguard.id, { amount: 1, cause: "普通攻击" });
  assert.equal(result.died, true);
  assert.equal(bodyguard.items.armorAvailable, true);

  const game2 = state(2);
  const target = game2.players[0];
  target.stats.hp = 1;
  target.items.bubbleExpires = 99;
  result = Core.applyDamage(game2, target.id, { amount: 1, cause: "普通攻击" });
  assert.equal(result.prevented, "bubble");
  assert.equal(target.status, "alive");
});

test("防弹衣和泡泡同时适用时要求裁判选择", () => {
  const game = state(2);
  const bodyguard = game.players.find((player) => player.roleId === "bodyguard");
  bodyguard.items.bubbleExpires = 99;
  const result = Core.applyDamage(game, bodyguard.id, { lethalTag: true, cause: "剧毒物" });
  assert.equal(result.needsProtectionChoice, true);
  assert.deepEqual(result.protections.sort(), ["armor", "bubble"]);
});

test("仅效果要求独处且每回合只能使用一次", () => {
  const game = state(15);
  const librarian = game.players.find((player) => player.roleId === "librarian");
  const cleaner = game.players.find((player) => player.roleId === "cleaner");
  cleaner.roomId = librarian.roomId;
  let result = Core.applyFloorEffect(game, librarian.id, {});
  assert.match(result.reason, /一名/);
  cleaner.roomId = "suite";
  result = Core.applyFloorEffect(game, librarian.id, {});
  assert.equal(result.ok, true);
  const second = Core.applyFloorEffect(game, librarian.id, {});
  assert.match(second.reason, /已经发动/);
});

test("武器增益以最新骰点替换而非叠加", () => {
  const game = state(12);
  const temp = game.players.find((player) => player.roleId === "temp");
  Core.applyFloorEffect(game, temp.id, { roll: 6, source: "manual" });
  const afterSix = temp.stats.str;
  game.round.usedFloorEffects = {};
  Core.applyFloorEffect(game, temp.id, { roll: 2, source: "builtin" });
  assert.equal(temp.stats.str, afterSix - 4);
  assert.equal(temp.modifiers.filter((mod) => mod.source === "寻找武器").length, 1);
});

test("剧毒物先产生致死性伤害且消耗库存", () => {
  const game = state(3);
  const actor = game.players[0];
  const target = game.players[2];
  target.roomId = actor.roomId;
  actor.items.toxins = 1;
  const result = Core.useToxin(game, actor.id, [target.id], {});
  assert.equal(result.ok, true);
  assert.equal(actor.items.toxins, 0);
  assert.equal(target.status, "dead");
});

test("多栖息地访问任一处即可通过日末检查", () => {
  const game = state(2);
  const player = game.players[0];
  player.habitats.push("broadcast");
  player.roomId = "broadcast";
  player.visitedHabitatDay = true;
  const hp = player.stats.hp;
  game.meta.phase = "night";
  game.meta.stage = "resolution";
  Core.endDay(game);
  assert.equal(player.status, "alive");
  assert.equal(player.stats.hp, hp);
});

test("第5天结束后地下室关闭", () => {
  const game = state(2);
  game.meta.day = 5;
  game.players.forEach((player) => { player.visitedHabitatDay = true; });
  game.meta.phase = "night";
  game.meta.stage = "resolution";
  Core.endDay(game);
  assert.equal(Core.getRoom(game, "basement").closed, true);
});

test("公屏投影不含角色、位置、属性、凶手和私密事件", () => {
  const game = state(3);
  game.publicQueue.push({ id: "a", type: "notice", text: "公开测试，文本里即使出现 \"roleId\" 也不应误报", published: false });
  Core.publishAnnouncement(game, "a");
  const projection = Core.publicProjection(game);
  const check = Core.validatePublicProjection(projection);
  assert.equal(check.ok, true);
  assert.match(JSON.stringify(projection), /公开测试/);
  const leaked = Core.clone(projection);
  leaked.players[0].roleId = "chairman";
  const leakedCheck = Core.validatePublicProjection(leaked);
  assert.equal(leakedCheck.ok, false);
  assert.deepEqual(leakedCheck.forbidden, ["projection.players[0].roleId"]);
});

test("存档版本与规则版本校验", () => {
  const game = state(2);
  assert.equal(Core.validateSave({ state: JSON.parse(JSON.stringify(game)) }).ok, true);
  game.saveVersion = 999;
  assert.equal(Core.validateSave(game).ok, false);
});

test("存档结构校验拒绝缺字段和无效引用", () => {
  const minimal = { schema: "white-bear-save", saveVersion: Rules.SAVE_VERSION, meta: { ruleVersion: Rules.RULE_VERSION } };
  assert.equal(Core.validateSave(minimal).ok, false);

  const game = state(2);
  game.players[0].roomId = "missing-room";
  const result = Core.validateSave(game);
  assert.equal(result.ok, false);
  assert.match(result.reason, /位置不存在/);
});

test("图书管理员离馆时获得进入图书馆角色的私密提示", () => {
  const game = state(18);
  const librarian = game.players.find((player) => player.roleId === "librarian");
  const visitor = game.players.find((player) => player.roleId === "coach");
  librarian.roomId = "gym";
  visitor.roomId = "gym";
  const preview = [
    { playerId: librarian.id, fromRoomId: "gym", fromFloor: 4, toRoomId: "gym", toFloor: 4, ok: true, reason: "停留", cost: 0, action: { kind: "stay" } },
    { playerId: visitor.id, fromRoomId: "gym", fromFloor: 4, toRoomId: "library", toFloor: 5, ok: true, reason: "上楼", cost: 0, action: { kind: "up" } }
  ];
  Core.applyMovementPreview(game, preview);
  assert.equal(game.round.privateNotices.length, 1);
  assert.equal(game.round.privateNotices[0].recipientId, librarian.id);
  assert.match(game.round.privateNotices[0].text, new RegExp(visitor.name));
  assert.equal(game.events.at(-1).type, "private-intel");
  assert.equal(Core.publicProjection(game).announcements.length, 0);
});

test("混战队列按角色原始楼层降序", () => {
  const game = state(3);
  const pairs = [
    { attackerId: game.players[2].id },
    { attackerId: game.players[0].id },
    { attackerId: game.players[1].id }
  ];
  const sorted = Core.sortCombatPairs(game, pairs);
  assert.deepEqual(sorted.map((pair) => pair.attackerId), [game.players[0].id, game.players[1].id, game.players[2].id]);
});

test("规则数据完整包含18角色与规则原文中的19个房间且标识唯一", () => {
  assert.equal(Rules.roles.length, 18);
  assert.equal(Rules.rooms.length, 19);
  assert.equal(new Set(Rules.roles.map((item) => item.id)).size, 18);
  assert.equal(new Set(Rules.rooms.map((item) => item.id)).size, 19);
  assert.deepEqual(Rules.rooms.map((item) => item.floor).sort((a, b) => a - b), [-1, ...Array.from({ length: 18 }, (_, index) => index + 1)]);
});

test("第1天每日技能后进入夜晚，后续日先进入白天行动", () => {
  const game = state(2);
  assert.deepEqual(Core.actionRoundStatus(game), { dayAction: "system", nightAction: "pending" });
  let result = Core.advancePhase(game);
  assert.equal(result.initialSetup, true);
  assert.equal(game.meta.phase, "night");
  assert.equal(game.meta.stage, "movement");
  assert.deepEqual(Core.actionRoundStatus(game), { dayAction: "system", nightAction: "active" });
  assert.throws(() => Core.advancePhase(game), /夜晚行动回合尚未完成事件结算/);
  game.players.forEach((player) => { player.visitedHabitatDay = true; });
  game.meta.stage = "resolution";
  Core.advancePhase(game);
  assert.equal(game.meta.day, 2);
  assert.equal(game.meta.phase, "day");
  assert.equal(game.meta.stage, "daily");
  assert.deepEqual(Core.actionRoundStatus(game), { dayAction: "pending", nightAction: "pending" });
  result = Core.advancePhase(game);
  assert.equal(result.dailyCompleted, true);
  assert.equal(game.meta.phase, "day");
  assert.equal(game.meta.stage, "movement");
  assert.deepEqual(Core.actionRoundStatus(game), { dayAction: "active", nightAction: "pending" });
});

test("白天完整结算后只进入夜晚，返巢与日末消耗仅在夜晚结束后检查", () => {
  const game = state(2);
  assert.throws(() => Core.endDay(game), /只有夜晚行动回合完成事件结算后/);
  Core.advancePhase(game);
  game.meta.stage = "resolution";
  Core.advancePhase(game);
  Core.advancePhase(game);
  const [safe, doomed] = game.players;
  safe.visitedHabitatDay = false;
  doomed.visitedHabitatDay = false;
  const hpBefore = doomed.stats.hp;

  game.meta.stage = "resolution";
  let result = Core.advancePhase(game);
  assert.equal(result.completedRound, "day");
  assert.equal(result.nextRound, "night");
  assert.equal(game.meta.day, 2);
  assert.equal(game.meta.phase, "night");
  assert.equal(doomed.status, "alive");
  assert.equal(doomed.stats.hp, hpBefore);
  assert.deepEqual(Core.actionRoundStatus(game), { dayAction: "completed", nightAction: "active" });

  safe.visitedHabitatDay = true;
  game.meta.stage = "resolution";
  result = Core.advancePhase(game);
  assert.equal(result.endedDay, true);
  assert.equal(result.completedRound, "night");
  assert.equal(game.meta.day, 3);
  assert.equal(safe.status, "alive");
  assert.equal(doomed.status, "dead");
  assert.match(doomed.death.cause, /精神崩溃/);
});

test("玩家可以在白天和夜晚两个回合都停留在栖息地", () => {
  const game = state(1);
  Core.advancePhase(game);
  game.meta.stage = "resolution";
  Core.advancePhase(game);
  Core.advancePhase(game);
  const player = game.players[0];

  for (const phase of ["day", "night"]) {
    const parsed = Core.parseActionText(`${player.name} 停留`, game.players);
    const preview = Core.previewMovements(game, parsed);
    Core.applyMovementPreview(game, preview);
    assert.equal(player.visitedHabitatDay, true);
    game.meta.stage = "resolution";
    Core.advancePhase(game);
    if (phase === "day") assert.equal(game.meta.phase, "night");
  }
  assert.equal(player.status, "alive");
  assert.equal(game.meta.day, 3);
});

test("11层投票禁止自投并按最高地位投票者发动攻击", () => {
  const game = state(3);
  game.players.forEach((player) => { player.roomId = "un"; });
  const [chairman, bodyguard, doctor] = game.players;
  const result = Core.resolveVote(game, "un", [
    { voterId: chairman.id, targetId: doctor.id },
    { voterId: bodyguard.id, targetId: doctor.id },
    { voterId: doctor.id, targetId: chairman.id }
  ]);
  assert.equal(result.ok, true);
  assert.equal(result.attackerId, chairman.id);
  assert.equal(result.targetId, doctor.id);
});

test("捣蛋鬼交换房间卡后玩家随房间改变数字楼层", () => {
  const game = state(18);
  const trickster = game.players.find((player) => player.roleId === "trickster");
  const skyPlayer = game.players.find((player) => player.roleId === "magician");
  game.meta.debug = true;
  const before = Core.effectiveFloor(game, skyPlayer);
  const result = Core.useSkill(game, trickster.id, "trickster-swap", { roomA: "sky", roomB: "secretary" });
  assert.equal(result.ok, true);
  assert.equal(before, 12);
  assert.equal(Core.effectiveFloor(game, skyPlayer), 17);
  assert.equal(skyPlayer.roomId, "sky");
});

test("夺取技能会替换旧技能并初始化被动资源", () => {
  const game = state(2);
  const killer = game.players[0];
  const victim = game.players[1];
  victim.status = "dead";
  victim.death = { killerId: null };
  game.pendingDeaths.push({ id: "d1", playerId: victim.id, rewardResolved: false });
  const result = Core.resolveKillReward(game, "d1", killer.id, "skill");
  assert.equal(result.ok, true);
  assert.equal(killer.skills.nativeMuted, true);
  assert.equal(killer.skills.stolenRoleId, "bodyguard");
  assert.equal(killer.items.armorAvailable, true);
});

test("自动返巢由系统补行动，应用后清除返巢标记", () => {
  const game = state(2);
  const player = game.players[0];
  player.roomId = "broadcast";
  player.autoReturn = true;
  player.visitedHabitatDay = false;
  const parsed = Core.parseActionText("", game.players);
  const auto = parsed.find((item) => item.playerId === player.id && item.system);
  assert.equal(auto.valid, true);
  assert.equal(auto.action.kind, "autoReturn");
  const preview = Core.previewMovements(game, parsed);
  Core.applyMovementPreview(game, preview);
  assert.equal(player.roomId, player.habitats[0]);
  assert.equal(player.autoReturn, false);
  assert.equal(player.visitedHabitatDay, true);
});

test("清洁工电梯免耗，程序员停止电梯只允许自己继续使用", () => {
  const game = state(18);
  const cleaner = game.players.find((player) => player.roleId === "cleaner");
  const programmer = game.players.find((player) => player.roleId === "programmer");
  const chairman = game.players.find((player) => player.roleId === "chairman");
  let preview = Core.previewMovements(game, [{ playerId: cleaner.id, valid: true, action: { kind: "elevator", targetFloor: 9 } }]);
  let item = preview.find((entry) => entry.playerId === cleaner.id);
  assert.equal(item.ok, true);
  assert.equal(item.cost, 0);

  const beforeSta = programmer.stats.sta;
  const stop = Core.useSkill(game, programmer.id, "programmer-stop", {});
  assert.equal(stop.ok, true);
  assert.equal(programmer.stats.sta, beforeSta - 1);

  preview = Core.previewMovements(game, [
    { playerId: chairman.id, valid: true, action: { kind: "elevator", targetFloor: 9 } },
    { playerId: programmer.id, valid: true, action: { kind: "elevator", targetFloor: 9 } }
  ]);
  assert.match(preview.find((entry) => entry.playerId === chairman.id).reason, /程序员/);
  item = preview.find((entry) => entry.playerId === programmer.id);
  assert.equal(item.ok, true);
  assert.equal(item.cost, 1);
});

test("魔术师交换夜晚移动目的地并豁免当回合返巢检查", () => {
  const game = state(18);
  game.meta.phase = "night";
  const magician = game.players.find((player) => player.roleId === "magician");
  const chairman = game.players.find((player) => player.roleId === "chairman");
  const bodyguard = game.players.find((player) => player.roleId === "bodyguard");
  chairman.visitedHabitatDay = false;
  bodyguard.visitedHabitatDay = false;
  const swap = Core.useSkill(game, magician.id, "magician-swap", { a: chairman.id, b: bodyguard.id });
  assert.equal(swap.ok, true);
  const preview = Core.previewMovements(game, [
    { playerId: chairman.id, valid: true, action: { kind: "down" } },
    { playerId: bodyguard.id, valid: true, action: { kind: "down" } }
  ]);
  const chairmanPreview = preview.find((item) => item.playerId === chairman.id);
  const bodyguardPreview = preview.find((item) => item.playerId === bodyguard.id);
  assert.equal(chairmanPreview.toRoomId, "lab");
  assert.equal(bodyguardPreview.toRoomId, "secretary");
  assert.equal(chairmanPreview.magicHabitatExempt, true);
  Core.applyMovementPreview(game, preview);
  assert.equal(chairman.visitedHabitatDay, true);
  assert.equal(bodyguard.visitedHabitatDay, true);
});

test("魔术师交换目的地后会重新校验目标房间限制", () => {
  const game = state(18);
  const magician = game.players.find((player) => player.roleId === "magician");
  const doctor = game.players.find((player) => player.roleId === "doctor");
  const bodyguard = game.players.find((player) => player.roleId === "bodyguard");
  const swap = Core.useSkill(game, magician.id, "magician-swap", { a: doctor.id, b: bodyguard.id });
  assert.equal(swap.ok, true);
  const preview = Core.previewMovements(game, [
    { playerId: doctor.id, valid: true, action: { kind: "up" } },
    { playerId: bodyguard.id, valid: true, action: { kind: "up" } }
  ]);
  const doctorPreview = preview.find((item) => item.playerId === doctor.id);
  assert.equal(doctorPreview.ok, false);
  assert.match(doctorPreview.reason, /交换后不可进入/);
  assert.match(doctorPreview.reason, /CEO办公室/);
});

test("Debug强制应用无效电梯预览不会扣除体力", () => {
  const game = state(2);
  const chairman = game.players.find((player) => player.roleId === "chairman");
  const beforeSta = chairman.stats.sta;
  const preview = Core.previewMovements(game, [{ playerId: chairman.id, valid: true, action: { kind: "elevator", targetFloor: 99 } }]);
  const item = preview.find((entry) => entry.playerId === chairman.id);
  assert.equal(item.ok, false);
  assert.equal(item.cost, 1);
  Core.applyMovementPreview(game, preview);
  assert.equal(chairman.stats.sta, beforeSta);
  assert.equal(chairman.roomId, "ceo");
});

test("保镖不能攻击董事长，伤害过冯秉昊者不能再主动攻击他", () => {
  const game = state(10);
  const chairman = game.players.find((player) => player.roleId === "chairman");
  const bodyguard = game.players.find((player) => player.roleId === "bodyguard");
  const feng = game.players.find((player) => player.roleId === "feng");
  bodyguard.roomId = chairman.roomId;
  let result = Core.resolveCombat(game, bodyguard.id, chairman.id);
  assert.equal(result.ok, false);
  assert.match(result.reason, /保镖/);

  feng.roomId = chairman.roomId;
  result = Core.applyDamage(game, feng.id, { amount: 1, sourceId: chairman.id, cause: "测试伤害" });
  assert.equal(result.ok, true);
  assert.deepEqual(feng.attackedFeng, [chairman.id]);
  result = Core.resolveCombat(game, chairman.id, feng.id);
  assert.equal(result.ok, false);
  assert.match(result.reason, /冯秉昊/);
});

test("游客夜晚中央花园免疫普通伤害，但精神崩溃仍可绕过保护", () => {
  const game = state(17);
  const tourist = game.players.find((player) => player.roleId === "tourist");
  game.meta.phase = "night";
  tourist.roomId = "garden";
  tourist.stats.hp = 1;
  let result = Core.applyDamage(game, tourist.id, { amount: 99, cause: "夜晚测试伤害" });
  assert.equal(result.prevented, "游客夜晚在中央花园免疫伤害");
  assert.equal(tourist.status, "alive");
  assert.equal(tourist.stats.hp, 1);
  result = Core.applyDamage(game, tourist.id, { bypassProtection: true, cause: "未返回任一栖息地，精神崩溃" });
  assert.equal(result.died, true);
  assert.equal(tourist.status, "dead");
});

test("击杀奖励立即加属性，实验室死亡会追加毒气提示事件", () => {
  const game = state(3);
  const killer = game.players.find((player) => player.roleId === "chairman");
  const victim = game.players.find((player) => player.roleId === "doctor");
  victim.roomId = "lab";
  const beforeStr = killer.stats.str;
  const damage = Core.applyDamage(game, victim.id, { amount: 99, sourceId: killer.id, cause: "测试击杀" });
  assert.equal(damage.died, true);
  const pending = game.pendingDeaths.find((item) => item.playerId === victim.id);
  const reward = Core.resolveKillReward(game, pending.id, killer.id, "str");
  assert.equal(reward.ok, true);
  assert.equal(killer.kills, 1);
  assert.equal(killer.stats.str, beforeStr + 1);
  assert.equal(game.round.eventQueue.some((item) => item.payload && item.payload.trigger === "lab-gas"), true);
});

test("公告只能发布一次，公屏投影只包含已发布公告", () => {
  const game = state(2);
  game.publicQueue.push(
    { id: "pub-a", type: "notice", text: "已发布公告", published: false },
    { id: "pub-b", type: "notice", text: "待发布公告", published: false }
  );
  let result = Core.publishAnnouncement(game, "pub-a");
  assert.equal(result.ok, true);
  result = Core.publishAnnouncement(game, "pub-a");
  assert.equal(result.ok, false);
  const projectionText = JSON.stringify(Core.publicProjection(game));
  assert.match(projectionText, /已发布公告/);
  assert.doesNotMatch(projectionText, /待发布公告/);
});

test("事件队列应用后不可重复应用，伤害事件会写入目标状态", () => {
  const game = state(2);
  const target = game.players[1];
  const beforeHp = target.stats.hp;
  const queued = Core.queueEvent(game, {
    kind: "damage",
    text: "测试队列伤害",
    payload: { targetId: target.id, amount: 1, cause: "测试队列伤害" }
  });
  let result = Core.applyQueuedEvent(game, queued.id);
  assert.equal(result.ok, true);
  assert.equal(queued.applied, true);
  assert.equal(target.stats.hp, beforeHp - 1);
  result = Core.applyQueuedEvent(game, queued.id);
  assert.equal(result.ok, false);
});

test("董事长解雇不能选择地下室，也不能连续两天指定同一目标", () => {
  let game = state(18);
  const chairman = game.players.find((player) => player.roleId === "chairman");
  let result = Core.useSkill(game, chairman.id, "chairman-dismiss", { mode: "room", roomId: "basement" });
  assert.equal(result.ok, false);
  assert.match(result.reason, /地下室/);

  game = state(18);
  const chairman2 = game.players.find((player) => player.roleId === "chairman");
  result = Core.useSkill(game, chairman2.id, "chairman-dismiss", { mode: "floor", floor: 7 });
  assert.equal(result.ok, true);
  game.meta.day = 2;
  chairman2.skills.dailyUsedDay = null;
  result = Core.useSkill(game, chairman2.id, "chairman-dismiss", { mode: "floor", floor: 7 });
  assert.equal(result.ok, false);
  assert.match(result.reason, /连续两天/);
});

test("裁判界面脚本引用的固定ID全部存在于HTML", () => {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
  const referenced = [...app.matchAll(/\$\("#([A-Za-z0-9_-]+)"\)/g)].map((match) => match[1]);
  const missing = [...new Set(referenced)].filter((id) => !ids.has(id));
  assert.deepEqual(missing, []);
});

test("首次使用指引包含功能、标准流程、演示教程和注意事项", () => {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");
  for (const id of ["tab-guide", "guide-enter-tool", "guide-open-demo", "guide-enter-once", "guide-demo-cta"]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  for (const text of ["这个工具能做什么", "一局游戏怎么操作", "测试演示模式怎么用", "重要注意事项", "默认挂机", "一天有两个独立行动回合", "公告发布后不可伪装撤回"]) {
    assert.ok(html.includes(text), `指引缺少：${text}`);
  }
  assert.match(app, /whitebear-guide-seen-v1/);
  assert.match(app, /activeTab = guideSeen \? defaultWorkspaceTab : "guide"/);
});

test("高频裁判录入使用页面内弹窗且不再调用原生prompt", () => {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");
  for (const id of ["decision-modal", "decision-form", "decision-title", "decision-fields", "decision-confirm"]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.doesNotMatch(app, /\bprompt\s*\(/);
  assert.match(app, /async function floorPayload/);
  assert.match(app, /目标范围已经限定为同一空间/);
});

test("历史模块在主程序前加载且计时结束进入可撤销提交", () => {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");
  assert.ok(html.indexOf("history-store.js") < html.indexOf("app.js"));
  const timerBlock = app.slice(app.indexOf("function tickTimer"), app.indexOf("function bindEvents"));
  assert.match(timerBlock, /commit\("阶段计时结束"/);
});

test("交付脚本只复制明确运行文件并包含历史模块", () => {
  const script = fs.readFileSync(path.join(__dirname, "build-delivery.ps1"), "utf8");
  assert.match(script, /\$runtimeFiles\s*=\s*@\(/);
  assert.match(script, /"history-store\.js"/);
  assert.doesNotMatch(script, /Copy-Item[^\r\n]+\$repoRoot[^\r\n]+-Recurse/);
});
