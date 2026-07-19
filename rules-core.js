(function (root, factory) {
  const rules = root.WhiteBearRules || (typeof require === "function" ? require("./rules-data.js") : null);
  const api = factory(rules);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.WhiteBearCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (Rules) {
  "use strict";

  if (!Rules) throw new Error("WhiteBearRules is required");

  const now = () => new Date().toISOString();
  const uid = (prefix) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const roundIndex = (state) => (state.meta.day - 1) * 2 + (state.meta.phase === "night" ? 1 : 0);
  const getRole = (player) => Rules.roleById[player && player.roleId];
  const getRoom = (state, roomId) => state.rooms.find((room) => room.id === roomId);
  const roomAtFloor = (state, floor) => state.rooms.find((room) => Number(room.currentFloor) === Number(floor));
  const getPlayer = (state, id) => state.players.find((player) => player.id === id);
  const isActive = (player) => player && player.status === "alive";
  const activeInBuilding = (state) => state.players.filter((player) => player.status === "alive");
  const hasRoleSkill = (player, roleId) => !!player && ((!player.skills.nativeMuted && player.roleId === roleId) || player.skills.stolenRoleId === roleId);
  const effectiveFloor = (state, player) => {
    const room = getRoom(state, player.roomId);
    return room ? room.currentFloor : null;
  };

  function makeEvent(type, text, extra) {
    return Object.assign({
      id: uid("evt"),
      at: now(),
      type,
      text,
      visibility: "private",
      debug: false
    }, extra || {});
  }

  function createPlayer(entry, index, roomState) {
    const role = Rules.roleById[entry.roleId];
    if (!role) throw new Error(`未知角色：${entry.roleId}`);
    const habitat = Rules.rooms.find((room) => room.habitatRole === role.id);
    const fallbackRoom = roomState.find((room) => room.id === "lobby") || roomState[0];
    const roomId = habitat ? habitat.id : fallbackRoom.id;
    return {
      id: entry.id || `p${index + 1}`,
      name: String(entry.name || `玩家${index + 1}`).trim(),
      roleId: role.id,
      originalFloor: role.floor,
      status: "alive",
      base: { hp: role.hp, str: role.str, int: role.int, sta: role.sta },
      stats: { hp: role.hp, maxHp: role.hp, str: role.str, int: role.int, sta: role.sta, maxSta: role.sta },
      modifiers: [],
      roomId,
      habitats: [roomId],
      visitedRooms: [roomId],
      visitedHabitatDay: true,
      autoReturn: false,
      invisible: false,
      death: null,
      escape: null,
      items: {
        chemicals: 0,
        toxins: 0,
        keyA: false,
        keyB: false,
        keyReady: false,
        keyUsed: false,
        rescue: 0,
        bubbleExpires: null,
        armorAvailable: role.id === "bodyguard"
      },
      skills: {
        nativeMuted: false,
        stolenRoleId: null,
        dodgeAvailable: role.id === "larry",
        ministerShiftUses: role.id === "minister" ? 1 : 0,
        dailyUsedDay: null,
        lastChairmanTarget: null,
        usedLimitedRooms: [],
        damageFreeDays: 0
      },
      statuses: [],
      attackedFeng: [],
      kills: 0
    };
  }

  function createInitialState(roster, options) {
    const opts = options || {};
    if (!Array.isArray(roster) || roster.length === 0) throw new Error("至少需要一名玩家");
    const names = roster.map((entry) => String(entry.name || "").trim());
    const roleIds = roster.map((entry) => entry.roleId);
    if (names.some((name) => !name)) throw new Error("玩家名不能为空");
    if (new Set(names).size !== names.length) throw new Error("玩家名不能重复");
    const unknownRole = roleIds.find((roleId) => !Rules.roleById[roleId]);
    if (unknownRole) throw new Error(`未知角色：${unknownRole}`);
    const uniqueRoleIds = roleIds.filter((roleId) => !(Rules.roleById[roleId] && Rules.roleById[roleId].allowDuplicate));
    if (!opts.debug && new Set(uniqueRoleIds).size !== uniqueRoleIds.length) throw new Error("规则角色不能重复；多人变体请使用“临时员工（无专属角色）”或开启Debug");

    const rooms = Rules.rooms.map((room) => ({
      id: room.id,
      originalFloor: room.floor,
      currentFloor: room.floor,
      closed: false,
      corpses: [],
      disabled: null
    }));
    const state = {
      schema: "white-bear-save",
      saveVersion: Rules.SAVE_VERSION,
      meta: {
        id: uid("game"),
        title: opts.title || "白熊公司",
        ruleVersion: Rules.RULE_VERSION,
        createdAt: now(),
        updatedAt: now(),
        day: 1,
        phase: "day",
        stage: "daily",
        status: "running",
        debug: !!opts.debug,
        initialSetupPending: true,
        dayCycle: { dayAction: "system", nightAction: "pending" },
        matchStartedAt: now()
      },
      settings: {
        provisional: Object.fromEntries(Rules.provisionalRulings.map((item) => [item.id, item.value])),
        actionTimerMinutes: 5
      },
      rooms,
      players: [],
      round: emptyRound(),
      events: [],
      publicQueue: [],
      published: [],
      dice: [],
      ranking: [],
      timer: { running: false, duration: 300, remaining: 300, endsAt: null },
      pendingDeaths: []
    };
    state.players = roster.map((entry, index) => createPlayer(entry, index, rooms));
    const variantNote = state.players.length === 18 ? "" : "（人数变体局）";
    state.events.push(makeEvent("game-start", `游戏建立：${state.players.length}名玩家${variantNote}。每天包含白天、夜晚两个完整行动回合，夜晚结束后才执行日末检查。`));
    state.events.push(makeEvent("system-round", "第1天白天行动回合（系统）：全员在各自栖息地停留，已计入本日栖息地访问。"));
    return state;
  }

  function actionRoundStatus(state) {
    if (state && state.meta && state.meta.dayCycle) return clone(state.meta.dayCycle);
    if (!state || !state.meta) return { dayAction: "pending", nightAction: "pending" };
    if (state.meta.initialSetupPending) return { dayAction: "system", nightAction: "pending" };
    if (state.meta.phase === "night") return { dayAction: "completed", nightAction: "active" };
    return { dayAction: state.meta.stage === "daily" ? "pending" : "active", nightAction: "pending" };
  }

  function ensureDayCycle(state) {
    if (!state.meta.dayCycle) state.meta.dayCycle = actionRoundStatus(state);
    return state.meta.dayCycle;
  }

  function emptyRound() {
    return {
      submissions: [],
      movementPreview: [],
      movementApplied: false,
      interactionComplete: false,
      usedFloorEffects: {},
      elevatorBlockedBy: null,
      destinationSwaps: [],
      eventQueue: [],
      privateNotices: [],
      notes: []
    };
  }

  function parseActionText(text, players) {
    const results = [];
    const byName = new Map(players.map((player) => [player.name, player]));
    const seen = new Map();
    const lines = String(text || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    for (const original of lines) {
      const line = original.replace(/^【|】$/g, "").trim();
      let action = null;
      let name = "";
      let match = line.match(/^(.+?)\s*(?:：|:)?\s*(使用电梯前往)\s*(-?\d+)\s*(?:（数字）)?层?$/);
      if (match) {
        name = match[1].trim();
        action = { kind: "elevator", targetFloor: Number(match[3]) };
      } else {
        match = line.match(/^(.+?)\s*(?:：|:)?\s*(上楼|下楼|停留)$/);
        if (match) {
          name = match[1].trim();
          action = { kind: match[2] === "上楼" ? "up" : match[2] === "下楼" ? "down" : "stay" };
        }
      }
      const player = byName.get(name);
      const item = {
        id: uid("sub"),
        raw: original,
        playerId: player ? player.id : null,
        playerName: name,
        action,
        valid: !!player && !!action,
        issues: []
      };
      if (!action) item.issues.push("无法识别行动格式");
      if (!player) item.issues.push(`未找到玩家“${name || original}”`);
      if (player) {
        if (seen.has(player.id)) {
          item.valid = false;
          item.issues.push("重复提交，需裁判选择");
          seen.get(player.id).valid = false;
          seen.get(player.id).issues.push("重复提交，需裁判选择");
        } else {
          seen.set(player.id, item);
        }
      }
      results.push(item);
    }

    for (const player of players.filter(isActive)) {
      if (player.autoReturn) {
        results.push({
          id: uid("sub"),
          raw: "系统：电梯后自动返巢",
          playerId: player.id,
          playerName: player.name,
          action: { kind: "autoReturn" },
          valid: true,
          system: true,
          issues: []
        });
      } else if (!seen.has(player.id)) {
        results.push({
          id: uid("sub"),
          raw: "系统：未提交，默认挂机停留",
          playerId: player.id,
          playerName: player.name,
          action: { kind: "stay" },
          valid: true,
          missing: true,
          defaulted: true,
          system: true,
          issues: ["未提交行动，系统默认挂机停留"]
        });
      }
    }
    return results;
  }

  function adjacentFloor(state, current, direction) {
    const floors = state.rooms.map((room) => room.currentFloor).sort((a, b) => a - b);
    const index = floors.indexOf(current);
    const next = direction === "up" ? index + 1 : index - 1;
    return next >= 0 && next < floors.length ? floors[next] : null;
  }

  function canEnterRoom(state, player, room, actionKind) {
    if (!room) return { ok: false, reason: "目标楼层不存在" };
    if (room.id === "basement" && room.closed) {
      const alreadyInside = player.roomId === "basement";
      if (alreadyInside && actionKind !== "stay") return { ok: true };
      return { ok: false, reason: "地下室已经关闭" };
    }
    if (room.id === "secretary" && activeInBuilding(state).length % 2 === 1 && !hasRoleSkill(player, "bodyguard")) {
      return { ok: false, reason: "楼内存活人数为单数，秘书室无法进入" };
    }
    if (room.id === "ceo" && player.roleId !== "chairman" && !player.visitedRooms.includes("secretary")) {
      return { ok: false, reason: "尚未去过秘书室，不能进入CEO办公室" };
    }
    if (room.id === "museum" && state.meta.phase === "night" && player.roleId !== "larry") {
      return { ok: false, reason: "夜晚只有Larry Daley可以进入奇妙博物馆" };
    }
    return { ok: true };
  }

  function isRoomDisabled(state, room) {
    const dismissal = state.settings && state.settings.dismissal;
    if (!dismissal || dismissal.day !== state.meta.day || !room) return false;
    return dismissal.mode === "floor" ? Number(room.currentFloor) === Number(dismissal.floor) : room.id === dismissal.roomId;
  }

  function previewMovements(state, submissions) {
    const preview = [];
    const subByPlayer = new Map((submissions || state.round.submissions).filter((item) => item.valid).map((item) => [item.playerId, item]));
    for (const player of state.players.filter(isActive)) {
      const submission = subByPlayer.get(player.id);
      const fromRoom = getRoom(state, player.roomId);
      const fromFloor = fromRoom ? fromRoom.currentFloor : null;
      if (!submission || !submission.action) {
        preview.push({ playerId: player.id, fromRoomId: player.roomId, toRoomId: player.roomId, ok: false, reason: "缺少有效行动", cost: 0 });
        continue;
      }
      const action = submission.action;
      let targetFloor = fromFloor;
      let targetRoom = fromRoom;
      let cost = 0;
      let forced = false;
      if (action.kind === "up" || action.kind === "down") {
        targetFloor = adjacentFloor(state, fromFloor, action.kind);
        targetRoom = roomAtFloor(state, targetFloor);
      } else if (action.kind === "elevator") {
        targetFloor = action.targetFloor;
        targetRoom = roomAtFloor(state, targetFloor);
        cost = hasRoleSkill(player, "cleaner") ? 0 : 1;
      } else if (action.kind === "autoReturn") {
        targetRoom = getRoom(state, player.habitats[0]);
        targetFloor = targetRoom ? targetRoom.currentFloor : null;
        forced = true;
      }

      let result = { ok: true };
      if (action.kind === "elevator" && state.round.elevatorBlockedBy && state.round.elevatorBlockedBy !== player.id) {
        result = { ok: false, reason: "程序员已停止其他人使用电梯" };
      } else if (action.kind === "elevator" && cost > 0 && player.stats.sta <= 0) {
        result = { ok: false, reason: "体力为0，不能使用电梯" };
        cost = 0;
      } else if (!targetRoom) {
        result = { ok: false, reason: "目标楼层不存在" };
      } else {
        result = canEnterRoom(state, player, targetRoom, action.kind);
      }

      preview.push({
        playerId: player.id,
        action: clone(action),
        fromRoomId: player.roomId,
        fromFloor,
        toRoomId: result.ok ? targetRoom.id : player.roomId,
        toFloor: result.ok ? targetFloor : fromFloor,
        ok: result.ok,
        reason: result.ok ? (forced ? "电梯后自动返巢" : "成功") : result.reason,
        cost,
        forced,
        usedElevator: action.kind === "elevator"
      });
    }

    for (const swap of state.round.destinationSwaps || []) {
      const a = preview.find((item) => item.playerId === swap.a);
      const b = preview.find((item) => item.playerId === swap.b);
      if (!a || !b) continue;
      [a.toRoomId, b.toRoomId] = [b.toRoomId, a.toRoomId];
      [a.toFloor, b.toFloor] = [b.toFloor, a.toFloor];
      a.reason += "；目的地被空间魔术交换";
      b.reason += "；目的地被空间魔术交换";
      for (const item of [a, b]) {
        const player = getPlayer(state, item.playerId);
        const targetRoom = getRoom(state, item.toRoomId);
        if (!item.ok || !player || !targetRoom) continue;
        const recheck = canEnterRoom(state, player, targetRoom, item.action ? item.action.kind : "magicSwap");
        if (!recheck.ok) {
          item.ok = false;
          item.reason += `；交换后不可进入：${recheck.reason}`;
          item.cost = 0;
        }
      }
      if (state.meta.phase === "night") {
        a.magicHabitatExempt = true;
        b.magicHabitatExempt = true;
      }
    }
    return preview;
  }

  function applyMovementPreview(state, preview) {
    const applied = [];
    for (const item of preview) {
      const player = getPlayer(state, item.playerId);
      if (!player || !isActive(player)) continue;
      if (item.ok && item.cost > 0) player.stats.sta = Math.max(0, player.stats.sta - item.cost);
      if (item.ok) player.roomId = item.toRoomId;
      player.autoReturn = !!(item.ok && item.usedElevator);
      if (item.forced) player.autoReturn = false;
      player.invisible = false;
      if (!player.visitedRooms.includes(player.roomId)) player.visitedRooms.push(player.roomId);
      if (player.habitats.includes(player.roomId)) player.visitedHabitatDay = true;
      if (item.magicHabitatExempt) player.visitedHabitatDay = true;
      const room = getRoom(state, player.roomId);
      if (hasRoleSkill(player, "collector") && room && room.corpses.length && !player.habitats.includes(room.id)) {
        player.habitats.push(room.id);
      }
      const text = `${player.name}：${item.reason}，${item.fromFloor}层 → ${effectiveFloor(state, player)}层${item.cost ? `，体力-${item.cost}` : ""}`;
      state.events.push(makeEvent("movement", text, { playerId: player.id }));
      applied.push(text);
    }
    const libraryArrivals = preview
      .filter((item) => item.ok && item.fromRoomId !== "library" && item.toRoomId === "library")
      .map((item) => getPlayer(state, item.playerId))
      .filter((player) => isActive(player) && !player.invisible);
    const librariansAway = state.players.filter((player) => isActive(player) && hasRoleSkill(player, "librarian") && player.roomId !== "library");
    state.round.privateNotices = Array.isArray(state.round.privateNotices) ? state.round.privateNotices : [];
    for (const librarian of librariansAway) {
      if (!libraryArrivals.length) continue;
      const names = libraryArrivals.map((player) => player.name).join("、");
      const notice = {
        id: uid("private"),
        recipientId: librarian.id,
        type: "librarian-entry",
        text: `私密转告${librarian.name}：本回合进入图书休息区的角色为${names}。`,
        ruleRef: "角色-图书管理员",
        createdAt: now()
      };
      state.round.privateNotices.push(notice);
      state.events.push(makeEvent("private-intel", notice.text, {
        recipientId: librarian.id,
        ruleRef: notice.ruleRef
      }));
    }
    state.round.movementPreview = clone(preview);
    state.round.movementApplied = true;
    state.meta.stage = "interaction";
    state.meta.updatedAt = now();
    return applied;
  }

  function discussionGroups(state, includeSolo) {
    const groups = [];
    for (const room of state.rooms.slice().sort((a, b) => b.currentFloor - a.currentFloor)) {
      const members = state.players.filter((player) => isActive(player) && player.roomId === room.id && !player.invisible);
      if (members.length >= (includeSolo ? 1 : 2)) groups.push({ room: clone(room), members: clone(members) });
    }
    return groups;
  }

  function roleUsesIntelligence(player) {
    if (!player) return false;
    const native = !player.skills.nativeMuted && Rules.roleById[player.roleId];
    const stolen = player.skills.stolenRoleId && Rules.roleById[player.skills.stolenRoleId];
    return !!((native && native.usesIntelligence) || (stolen && stolen.usesIntelligence));
  }

  function protectionOptions(player, lethalTag, wouldDie) {
    const options = [];
    if (lethalTag && player.items.armorAvailable) options.push("armor");
    if (wouldDie && player.items.bubbleExpires !== null) options.push("bubble");
    return options;
  }

  function markDead(state, player, cause, sourceId, bypassProtection) {
    player.status = "dead";
    player.stats.hp = 0;
    player.death = { at: now(), day: state.meta.day, phase: state.meta.phase, cause, sourceId: sourceId || null, killerId: null };
    const room = getRoom(state, player.roomId);
    if (room && !room.corpses.includes(player.id)) room.corpses.push(player.id);
    const pending = {
      id: uid("death"),
      playerId: player.id,
      sourceId: sourceId || null,
      cause,
      killerId: null,
      rewardResolved: false,
      bypassProtection: !!bypassProtection
    };
    state.pendingDeaths.push(pending);
    state.publicQueue.push({
      id: uid("pub"),
      type: "death",
      text: `${player.name}死亡`,
      createdAt: now(),
      published: false
    });
    state.events.push(makeEvent("death", `${player.name}死亡：${cause}`, { playerId: player.id, sourceId: sourceId || null }));
    const awakeningRoles = ["clown", "cleaner", "librarian", "coach", "trickster", "collector"];
    const temp = state.players.find((item) => item.roleId === "temp" && isActive(item));
    if (temp && !temp.statuses.some((status) => status.type === "bottom-hope") && awakeningRoles.every((roleId) => state.players.some((item) => item.roleId === roleId && item.status === "dead"))) {
      temp.stats.maxHp += 3;
      temp.stats.hp = temp.stats.maxHp;
      temp.statuses.push({ id: uid("status"), type: "bottom-hope", source: "底层的希望" });
      state.events.push(makeEvent("awakening", `${temp.name}觉醒“底层的希望”，血量上限+3并恢复全部血量。`, { playerId: temp.id }));
    }
    return pending;
  }

  function applyDamage(state, targetId, spec) {
    const options = spec || {};
    const player = getPlayer(state, targetId);
    if (!player || !isActive(player)) return { ok: false, reason: "目标已不在场" };
    if (options.bypassProtection) {
      markDead(state, player, options.cause || "精神崩溃", options.sourceId, true);
      return { ok: true, died: true, bypassProtection: true };
    }
    const room = getRoom(state, player.roomId);
    if (state.meta.phase === "night" && hasRoleSkill(player, "tourist") && room && room.id === "garden" && !options.bypassImmunity) {
      return { ok: true, prevented: "游客夜晚在中央花园免疫伤害" };
    }
    const amount = Number(options.amount == null ? 1 : options.amount);
    const nextHp = options.lethalTag ? 0 : Math.max(0, player.stats.hp - amount);
    const wouldDie = nextHp <= 0;
    const protections = protectionOptions(player, !!options.lethalTag, wouldDie);
    if (protections.length > 1 && !options.protection) {
      return { ok: false, needsProtectionChoice: true, protections };
    }
    const chosen = options.protection || protections[0] || null;
    if (chosen === "armor" && protections.includes("armor")) {
      player.items.armorAvailable = false;
      state.events.push(makeEvent("protection", `${player.name}消耗防弹衣，抵挡致死性伤害。`, { playerId: player.id }));
      return { ok: true, prevented: "armor" };
    }
    if (chosen === "bubble" && protections.includes("bubble")) {
      player.items.bubbleExpires = null;
      state.events.push(makeEvent("protection", `${player.name}消耗泡泡，抵挡致命一击。`, { playerId: player.id }));
      return { ok: true, prevented: "bubble" };
    }
    player.stats.hp = nextHp;
    state.events.push(makeEvent("damage", `${player.name}${options.lethalTag ? "受到致死性伤害" : `受到${amount}点伤害`}：${options.cause || "未注明原因"}`, {
      playerId: player.id,
      sourceId: options.sourceId || null
    }));
    if (options.sourceId && hasRoleSkill(player, "feng") && !player.attackedFeng.includes(options.sourceId)) player.attackedFeng.push(options.sourceId);
    const source = options.sourceId && getPlayer(state, options.sourceId);
    if (source && hasRoleSkill(source, "doctor")) source.skills.damageFreeDays = 0;
    if (wouldDie) {
      markDead(state, player, options.cause || "伤害", options.sourceId, false);
      return { ok: true, died: true };
    }
    return { ok: true, hp: player.stats.hp };
  }

  function resolveCombat(state, attackerId, defenderId, options) {
    const spec = options || {};
    const attacker = getPlayer(state, attackerId);
    const defender = getPlayer(state, defenderId);
    if (!isActive(attacker) || !isActive(defender)) return { ok: false, reason: "任意一方已死亡或逃出" };
    if (attacker.roomId !== defender.roomId || attacker.invisible || defender.invisible) return { ok: false, reason: "双方不在同一可结算空间" };
    if (attacker.roleId === "bodyguard" && hasRoleSkill(defender, "chairman")) return { ok: false, reason: "保镖不能主动攻击董事长" };
    if (hasRoleSkill(defender, "feng") && defender.attackedFeng.includes(attacker.id)) return { ok: false, reason: "该角色曾伤害冯秉昊，不能再主动攻击他" };
    if (spec.dodge && defender.skills.dodgeAvailable) {
      defender.skills.dodgeAvailable = false;
      state.events.push(makeEvent("dodge", `${defender.name}发动限定技“闪避”，躲避${attacker.name}的攻击。`, { attackerId, defenderId }));
      return { ok: true, dodged: true };
    }
    const useInt = spec.attribute === "int" || (!spec.attribute && (roleUsesIntelligence(attacker) || roleUsesIntelligence(defender)));
    const stat = useInt ? "int" : "str";
    const av = attacker.stats[stat];
    const dv = defender.stats[stat];
    if (av === dv) {
      state.events.push(makeEvent("combat", `${attacker.name}与${defender.name}比较${useInt ? "智力" : "武力"} ${av}:${dv}，平局无伤。`, { attackerId, defenderId }));
      return { ok: true, tie: true, stat, av, dv };
    }
    const winner = av > dv ? attacker : defender;
    const loser = av > dv ? defender : attacker;
    const damage = applyDamage(state, loser.id, {
      amount: 1,
      sourceId: winner.id,
      cause: `${attacker.name}与${defender.name}的${useInt ? "智力" : "武力"}战斗`,
      protection: spec.protection
    });
    state.events.push(makeEvent("combat", `${winner.name}以${useInt ? "智力" : "武力"}${winner.stats[stat]}胜过${loser.name}，造成1点伤害。`, {
      attackerId,
      defenderId,
      winnerId: winner.id,
      loserId: loser.id
    }));
    return { ok: true, stat, av, dv, winnerId: winner.id, loserId: loser.id, damage };
  }

  function resolveVote(state, roomId, votes, options) {
    if (roomId !== "un") return { ok: false, reason: "只有联合国会议室使用强制投票" };
    const eligible = state.players.filter((player) => isActive(player) && player.roomId === roomId && !player.invisible);
    if (eligible.length < 2) return { ok: true, skipped: true, reason: "独处免投" };
    const eligibleIds = new Set(eligible.map((player) => player.id));
    const ballot = (votes || []).filter((vote) => eligibleIds.has(vote.voterId) && eligibleIds.has(vote.targetId) && vote.voterId !== vote.targetId);
    if (ballot.length !== eligible.length) return { ok: false, reason: "每名可计数玩家都必须投给另一名本层玩家" };
    const counts = {};
    for (const vote of ballot) counts[vote.targetId] = (counts[vote.targetId] || 0) + 1;
    const high = Math.max(...Object.values(counts));
    const leaders = Object.keys(counts).filter((id) => counts[id] === high);
    if (leaders.length > 1) {
      const hurt = [...new Set(ballot.filter((vote) => leaders.includes(vote.targetId)).map((vote) => vote.voterId))];
      const results = hurt.map((id) => ({ playerId: id, result: applyDamage(state, id, { amount: 1, cause: "联合国会议室平票惩罚" }) }));
      state.events.push(makeEvent("vote", `联合国会议室投票平票；投给并列玩家的${hurt.length}人各失去1点血量。`, { ballot: clone(ballot) }));
      return { ok: true, tie: true, leaders, results };
    }
    const targetId = leaders[0];
    const voters = ballot
      .filter((vote) => vote.targetId === targetId)
      .map((vote) => getPlayer(state, vote.voterId))
      .sort((a, b) => b.originalFloor - a.originalFloor);
    const attacker = voters[0];
    const target = getPlayer(state, targetId);
    const result = resolveCombat(state, attacker.id, target.id, options || {});
    state.events.push(makeEvent("vote", `${target.name}得票最高，视为由投票者中地位最高的${attacker.name}对其发动一次攻击。`, { ballot: clone(ballot), attackerId: attacker.id, targetId }));
    return { ok: true, tie: false, attackerId: attacker.id, targetId, combat: result };
  }

  function addModifier(player, stat, amount, source, duration) {
    const modifier = { id: uid("mod"), stat, amount, source, createdAt: now(), expiresRound: duration == null ? null : duration };
    player.modifiers.push(modifier);
    player.stats[stat] += amount;
    return modifier;
  }

  function applyFloorEffect(state, playerId, payload) {
    const player = getPlayer(state, playerId);
    if (!isActive(player)) return { ok: false, reason: "玩家不在场" };
    const roomDef = Rules.roomById[player.roomId];
    const roomState = getRoom(state, player.roomId);
    if (!roomDef || !roomState) return { ok: false, reason: "未知房间" };
    const key = `${state.meta.day}-${state.meta.phase}-${player.id}-${roomDef.id}`;
    if (state.round.usedFloorEffects[key]) return { ok: false, reason: "本回合已经发动过该楼层主动效果" };
    if (isRoomDisabled(state, roomState)) return { ok: false, reason: "该楼层效果已被董事长禁用" };
    const occupants = state.players.filter((item) => isActive(item) && item.roomId === roomDef.id && !item.invisible);
    if (roomDef.tags.includes("solo") && occupants.length !== 1) return { ok: false, reason: "“仅”效果要求楼层只有一名可计数玩家" };
    const data = payload || {};
    let text = "";
    let result = { ok: true };
    if (roomDef.id === "ceo") {
      if (!["hp", "str", "int"].includes(data.stat)) return { ok: false, reason: "请选择支付血量、武力或智力" };
      player.stats[data.stat] -= 1;
      player.stats.sta += 1;
      text = `${player.name}在CEO办公室支付1点${data.stat === "hp" ? "血量" : data.stat === "str" ? "武力" : "智力"}，体力+1。`;
      if (data.stat === "hp" && player.stats.hp <= 0) markDead(state, player, "在CEO办公室支付血量", null, false);
    } else if (roomDef.id === "monitor") {
      text = `${player.name}发动监控之眼：${data.note || "裁判待填写查询结果"}`;
    } else if (roomDef.id === "suite") {
      if (state.meta.phase !== "night") return { ok: false, reason: "总统套房只在夜晚恢复体力" };
      const before = player.stats.sta;
      player.stats.sta = Math.min(player.stats.maxSta, player.stats.sta + 2);
      text = `${player.name}在总统套房恢复${player.stats.sta - before}点体力。`;
    } else if (roomDef.id === "sky") {
      const clearIds = Array.isArray(data.clearModifierIds) ? data.clearModifierIds : [];
      const removing = player.modifiers.filter((mod) => clearIds.includes(mod.id) && ["str", "int"].includes(mod.stat));
      for (const mod of removing) player.stats[mod.stat] -= mod.amount;
      player.modifiers = player.modifiers.filter((mod) => !clearIds.includes(mod.id));
      if (data.resetStr) player.stats.str = player.base.str;
      if (data.resetInt) player.stats.int = player.base.int;
      text = `${player.name}发动悬浮的空间，裁判清除了${removing.length}个属性来源。`;
    } else if (roomDef.id === "un") {
      player.stats.maxSta += 1;
      player.stats.sta += 1;
      text = `${player.name}饮用会议室的水，体力及上限+1。`;
    } else if (roomDef.id === "vaccine") {
      if (player.stats.hp >= player.stats.maxHp) return { ok: false, reason: "玩家未受伤" };
      player.stats.hp += 1;
      text = `${player.name}使用血清，血量+1。`;
    } else if (roomDef.id === "broadcast") {
      if (data.mode === "rescue") {
        const roll = Number(data.roll);
        if (!(roll >= 1 && roll <= 6)) return { ok: false, reason: "外援骰点必须为1至6" };
        state.dice.push({ id: uid("die"), at: now(), playerId, roomId: roomDef.id, roll, source: data.source || "builtin", purpose: "申请外援" });
        if (roll === 6) player.items.rescue += 1;
        text = `${player.name}申请外援，骰点${roll}${roll === 6 ? `，累计成功${player.items.rescue}次` : "，未成功"}。`;
        if (player.items.rescue >= 3) escapePlayer(state, player.id, "累计三次外援成功");
      } else {
        const message = String(data.message || "").slice(0, 200);
        text = `${player.name}使用广播：${message || "未填写内容"}`;
      }
    } else if (roomDef.id === "chemical") {
      player.items.chemicals += 1;
      const threshold = activeInBuilding(state).length < 9 ? 2 : 3;
      if (data.craft && player.items.chemicals >= threshold) {
        player.items.chemicals -= threshold;
        player.items.toxins += 1;
      }
      text = `${player.name}获得1个化学物${data.craft ? "并尝试合成剧毒物" : ""}；现有化学物${player.items.chemicals}、剧毒物${player.items.toxins}。`;
    } else if (roomDef.id === "logistics") {
      const roll = Number(data.roll);
      if (!(roll >= 1 && roll <= 6)) return { ok: false, reason: "武器骰点必须为1至6" };
      const old = player.modifiers.filter((mod) => mod.source === "寻找武器");
      for (const mod of old) player.stats.str -= mod.amount;
      player.modifiers = player.modifiers.filter((mod) => mod.source !== "寻找武器");
      addModifier(player, "str", roll, "寻找武器", hasRoleSkill(player, "temp") ? null : roundIndex(state) + 1);
      state.dice.push({ id: uid("die"), at: now(), playerId, roomId: roomDef.id, roll, source: data.source || "builtin", purpose: "寻找武器" });
      text = `${player.name}寻找武器骰出${roll}，武力增益刷新为+${roll}${hasRoleSkill(player, "temp") ? "（永久）" : "（本回合及下回合）"}。`;
    } else if (roomDef.id === "entertainment") {
      if (data.choice === "bubble") {
        player.items.bubbleExpires = roundIndex(state) + 1;
        text = `${player.name}获得泡泡，持续本回合及下回合。`;
      } else if (data.choice === "swapSelf") {
        [player.stats.str, player.stats.int] = [player.stats.int, player.stats.str];
        player.statuses.push({ id: uid("status"), type: "permanent-stat-swap", source: "奇妙泡泡" });
        text = `${player.name}永久交换自身武力与智力。`;
      } else if (data.choice === "swapTarget") {
        const target = getPlayer(state, data.targetId);
        if (!target || player.stats.sta <= 0) return { ok: false, reason: "目标无效或体力不足" };
        player.stats.sta -= 1;
        [target.stats.str, target.stats.int] = [target.stats.int, target.stats.str];
        target.statuses.push({ id: uid("status"), type: "temporary-stat-swap", source: player.id, expiresRound: roundIndex(state) + 2 });
        text = `${player.name}支付1体力，交换${target.name}当前武力与智力，持续3回合。`;
      } else return { ok: false, reason: "请选择泡泡效果" };
    } else if (roomDef.id === "library") {
      addModifier(player, "int", 1, "知识海洋", null);
      text = `${player.name}发动知识海洋，智力+1。`;
    } else if (roomDef.id === "gym") {
      addModifier(player, "str", 1, "强身健体", null);
      text = `${player.name}发动强身健体，武力+1。`;
    } else if (roomDef.id === "cinema") {
      player.items.keyA = true;
      player.items.keyReady = player.items.keyA && player.items.keyB && !player.items.keyUsed;
      text = `${player.name}获得钥匙碎片A${player.items.keyReady ? "，已可设置第二栖息地" : ""}。`;
    } else if (roomDef.id === "lobby") {
      player.stats.sta += 1;
      text = `${player.name}享用水果拼盘，体力+1（可超过上限）。`;
    } else if (roomDef.id === "garden") {
      player.items.keyB = true;
      player.items.keyReady = player.items.keyA && player.items.keyB && !player.items.keyUsed;
      text = `${player.name}获得钥匙碎片B${player.items.keyReady ? "，已可设置第二栖息地" : ""}。`;
    } else {
      return { ok: false, reason: "该房间没有可直接发动的主动效果" };
    }

    state.round.usedFloorEffects[key] = true;
    if (hasRoleSkill(player, "lu") && roomDef.tags.includes("solo") && !player.skills.usedLimitedRooms.includes(roomDef.id)) {
      player.skills.usedLimitedRooms.push(roomDef.id);
      player.stats.sta += 1;
      addModifier(player, "int", 1, "机智过人", null);
      text += " 吕华侨首次发动该限定楼层效果，体力和智力+1。";
    }
    state.events.push(makeEvent("floor-effect", text, { playerId, roomId: roomDef.id }));
    return Object.assign(result, { text });
  }

  function useSkill(state, playerId, skill, payload) {
    const player = getPlayer(state, playerId);
    const data = payload || {};
    if (!isActive(player)) return { ok: false, reason: "玩家不在场" };
    let text = "";
    if (skill === "chairman-dismiss") {
      if (!hasRoleSkill(player, "chairman")) return { ok: false, reason: "该角色没有董事长技能" };
      if (player.skills.dailyUsedDay === state.meta.day) return { ok: false, reason: "本日已经发动过每日技能" };
      if (state.meta.stage !== "daily" && !state.meta.debug) return { ok: false, reason: "解雇必须在每日技能阶段声明" };
      const target = data.mode === "floor" ? roomAtFloor(state, Number(data.floor)) : getRoom(state, data.roomId);
      if (!target || target.id === "basement") return { ok: false, reason: "目标无效或地下室免疫解雇" };
      const token = `${data.mode || "room"}:${data.mode === "floor" ? Number(data.floor) : target.id}`;
      if (player.skills.lastChairmanTarget === token) return { ok: false, reason: "不能连续两天指定同一目标" };
      state.settings.dismissal = data.mode === "floor"
        ? { day: state.meta.day, mode: "floor", floor: Number(data.floor), token }
        : { day: state.meta.day, mode: "room", roomId: target.id, token };
      player.skills.lastChairmanTarget = token;
      player.skills.dailyUsedDay = state.meta.day;
      text = `${player.name}解雇${data.mode === "floor" ? `${data.floor}层位置` : Rules.roomById[target.id].name}，当天效果失效。`;
    } else if (skill === "programmer-stop") {
      if (!hasRoleSkill(player, "programmer")) return { ok: false, reason: "该角色没有程序员技能" };
      if (player.stats.sta <= 0) return { ok: false, reason: "体力不足" };
      player.stats.sta -= 1;
      state.round.elevatorBlockedBy = player.id;
      text = `${player.name}支付1体力，本回合停止其他人使用电梯。`;
    } else if (skill === "magician-swap") {
      if (!hasRoleSkill(player, "magician")) return { ok: false, reason: "该角色没有魔术师技能" };
      if (player.stats.sta <= 0 || !data.a || !data.b || data.a === data.b) return { ok: false, reason: "体力不足或目标无效" };
      player.stats.sta -= 1;
      state.round.destinationSwaps.push({ a: data.a, b: data.b, source: player.id });
      text = `${player.name}支付1体力，交换两名角色的下回合移动目的地。`;
    } else if (skill === "ghost-hide") {
      if (!hasRoleSkill(player, "ghost")) return { ok: false, reason: "该角色没有鬼魂技能" };
      if (player.stats.sta <= 0) return { ok: false, reason: "体力不足" };
      player.stats.sta -= 1;
      player.invisible = true;
      text = `${player.name}支付1体力，在当前房间隐身。`;
    } else if (skill === "minister-shift") {
      if (!hasRoleSkill(player, "minister")) return { ok: false, reason: "该角色没有孙部长技能" };
      if (player.skills.ministerShiftUses <= 0 || !data.roomId) return { ok: false, reason: "换岗次数不足或目标无效" };
      player.skills.ministerShiftUses -= 1;
      player.habitats[0] = data.roomId;
      text = `${player.name}将主栖息地换为${Rules.roomById[data.roomId].name}。`;
    } else if (skill === "clown-copy") {
      if (!hasRoleSkill(player, "clown")) return { ok: false, reason: "该角色没有小丑技能" };
      if (player.skills.dailyUsedDay === state.meta.day) return { ok: false, reason: "本日已经发动过每日技能" };
      if (state.meta.stage !== "daily" && !state.meta.debug) return { ok: false, reason: "变身必须在每日技能阶段声明" };
      const target = getPlayer(state, data.targetId);
      if (!target || !["str", "int"].includes(data.stat)) return { ok: false, reason: "复制目标或属性无效" };
      const stat = data.stat;
      player.statuses = player.statuses.filter((status) => status.type !== "clown-copy");
      player.statuses.push({ id: uid("status"), type: "clown-copy", stat, original: player.stats[stat], expiresDay: state.meta.day, source: target.id });
      player.stats[stat] = target.stats[stat];
      player.skills.dailyUsedDay = state.meta.day;
      text = `${player.name}复制${target.name}的${stat === "str" ? "武力" : "智力"}${target.stats[stat]}，维持当天。`;
    } else if (skill === "trickster-swap") {
      if (!hasRoleSkill(player, "trickster")) return { ok: false, reason: "该角色没有捣蛋鬼技能" };
      if (player.skills.dailyUsedDay === state.meta.day) return { ok: false, reason: "本日已经发动过捣蛋" };
      const a = getRoom(state, data.roomA);
      const b = getRoom(state, data.roomB);
      if (!a || !b || a.id === b.id) return { ok: false, reason: "楼层目标无效" };
      [a.currentFloor, b.currentFloor] = [b.currentFloor, a.currentFloor];
      player.skills.dailyUsedDay = state.meta.day;
      text = `${player.name}交换${Rules.roomById[a.id].name}与${Rules.roomById[b.id].name}的位置。`;
    } else if (skill === "set-second-habitat") {
      if (!player.items.keyReady || !data.roomId) return { ok: false, reason: "尚未集齐钥匙或目标无效" };
      if (!player.habitats.includes(data.roomId)) player.habitats.push(data.roomId);
      player.items.keyReady = false;
      player.items.keyUsed = true;
      text = `${player.name}使用钥匙，将${Rules.roomById[data.roomId].name}设为第二栖息地。`;
    } else {
      return { ok: false, reason: "未知技能动作" };
    }
    state.events.push(makeEvent("skill", text, { playerId, skill }));
    return { ok: true, text };
  }

  function useToxin(state, actorId, targetIds, options) {
    const actor = getPlayer(state, actorId);
    if (!isActive(actor) || actor.items.toxins <= 0) return { ok: false, reason: "没有可用剧毒物" };
    const targets = (targetIds || []).map((id) => getPlayer(state, id)).filter((target) => isActive(target) && target.roomId === actor.roomId);
    if (!targets.length) return { ok: false, reason: "同一空间没有有效目标" };
    const choices = options || {};
    const ambiguous = targets.find((target) => protectionOptions(target, true, true).length > 1 && !choices[target.id]);
    if (ambiguous) return { ok: false, needsProtectionChoice: true, targetId: ambiguous.id, protections: protectionOptions(ambiguous, true, true) };
    actor.items.toxins -= 1;
    const results = targets.map((target) => ({
      targetId: target.id,
      result: applyDamage(state, target.id, {
        lethalTag: true,
        sourceId: actor.id,
        cause: "剧毒物",
        protection: choices[target.id]
      })
    }));
    state.events.push(makeEvent("toxin", `${actor.name}使用剧毒物，目标：${targets.map((target) => target.name).join("、")}。`, { actorId }));
    return { ok: true, results };
  }

  function resolveKillReward(state, deathId, killerId, reward) {
    const pending = state.pendingDeaths.find((item) => item.id === deathId);
    const killer = getPlayer(state, killerId);
    const victim = pending && getPlayer(state, pending.playerId);
    if (!pending || pending.rewardResolved) return { ok: false, reason: "死亡记录无效或已经处理" };
    pending.killerId = killer ? killer.id : null;
    if (victim && victim.death) victim.death.killerId = killer ? killer.id : null;
    if (!killer) {
      pending.rewardResolved = true;
      state.events.push(makeEvent("kill-credit", `${victim ? victim.name : "该死亡"}裁定为无凶手。`));
      return { ok: true };
    }
    killer.kills += 1;
    if (hasRoleSkill(killer, "minister")) killer.skills.ministerShiftUses += 1;
    if (reward === "str") addModifier(killer, "str", 1, "击杀奖励", null);
    else if (reward === "int") addModifier(killer, "int", 1, "击杀奖励", null);
    else if (reward === "sta") killer.stats.sta += 3;
    else if (reward === "skill") {
      killer.skills.nativeMuted = true;
      killer.skills.stolenRoleId = victim ? victim.roleId : null;
      killer.items.armorAvailable = victim && victim.roleId === "bodyguard";
      killer.skills.dodgeAvailable = !!(victim && victim.roleId === "larry");
      killer.skills.ministerShiftUses = victim && victim.roleId === "minister" ? 1 : 0;
    }
    pending.rewardResolved = true;
    if (victim && victim.roomId === "lab") {
      queueEvent(state, { kind: "note", text: `${killer.name}在人体实验室完成击杀，可立即选择任意楼层释放一次毒气。`, payload: { trigger: "lab-gas", actorId: killer.id } });
    }
    state.events.push(makeEvent("kill-reward", `${killer.name}被裁定为${victim ? victim.name : "目标"}的凶手，获得${reward || "未选择"}奖励。`, {
      killerId: killer.id,
      victimId: victim ? victim.id : null
    }));
    return { ok: true };
  }

  function escapePlayer(state, playerId, cause) {
    const player = getPlayer(state, playerId);
    if (!isActive(player)) return { ok: false, reason: "玩家不在楼内" };
    player.status = "escaped";
    player.escape = { at: now(), day: state.meta.day, phase: state.meta.phase, cause: cause || "裁判指定" };
    state.publicQueue.push({ id: uid("pub"), type: "escape", text: `${player.name}逃出大楼`, createdAt: now(), published: false });
    state.events.push(makeEvent("escape", `${player.name}逃出大楼：${cause || "裁判指定"}`, { playerId }));
    return { ok: true };
  }

  function expireStatuses(state) {
    const current = roundIndex(state);
    for (const player of state.players) {
      const expired = player.modifiers.filter((mod) => mod.expiresRound !== null && mod.expiresRound < current);
      for (const mod of expired) player.stats[mod.stat] -= mod.amount;
      player.modifiers = player.modifiers.filter((mod) => !(mod.expiresRound !== null && mod.expiresRound < current));
      if (player.items.bubbleExpires !== null && player.items.bubbleExpires < current) player.items.bubbleExpires = null;
      const swaps = player.statuses.filter((status) => status.type === "temporary-stat-swap" && status.expiresRound < current);
      for (const status of swaps) [player.stats.str, player.stats.int] = [player.stats.int, player.stats.str];
      player.statuses = player.statuses.filter((status) => !(status.type === "temporary-stat-swap" && status.expiresRound < current));
    }
  }

  function endDay(state) {
    if (!state || state.meta.phase !== "night" || state.meta.stage !== "resolution") {
      throw new Error("只有夜晚行动回合完成事件结算后才能执行日末检查");
    }
    const summary = [];
    for (const player of state.players.filter(isActive)) {
      if (!player.visitedHabitatDay) {
        applyDamage(state, player.id, { bypassProtection: true, cause: "未返回任一栖息地，精神崩溃" });
        summary.push(`${player.name}未返巢，精神崩溃死亡`);
        continue;
      }
      if (player.stats.sta === 0) {
        const result = applyDamage(state, player.id, { amount: 1, cause: "日末体力耗尽" });
        summary.push(`${player.name}体力已为0，血量-1${result.died ? "并死亡" : ""}`);
      } else {
        player.stats.sta -= 1;
        summary.push(`${player.name}日末体力-1`);
      }
      if (hasRoleSkill(player, "doctor") && isActive(player)) {
        player.skills.damageFreeDays += 1;
        if (player.skills.damageFreeDays >= 2) {
          applyDamage(state, player.id, { amount: 1, cause: "嗜血：连续两天未造成伤害" });
          player.skills.damageFreeDays = 0;
        }
      }
    }
    if (state.meta.day >= 5) {
      const basement = getRoom(state, "basement");
      if (basement) basement.closed = true;
    }
    for (const player of state.players) {
      const copies = player.statuses.filter((status) => status.type === "clown-copy" && status.expiresDay <= state.meta.day);
      for (const status of copies) player.stats[status.stat] = status.original;
      player.statuses = player.statuses.filter((status) => !(status.type === "clown-copy" && status.expiresDay <= state.meta.day));
      player.visitedHabitatDay = false;
    }
    if (state.meta.day % 2 === 0) {
      state.publicQueue.push({ id: uid("pub"), type: "chat", text: "现在进入5分钟公开私信与公屏聊天时间", createdAt: now(), published: false });
      state.timer = { running: false, duration: 300, remaining: 300, endsAt: null };
    }
    state.events.push(makeEvent("day-end", `第${state.meta.day}天结束：${summary.join("；")}`));
    state.meta.day += 1;
    state.settings.dismissal = null;
    state.meta.phase = "day";
    state.meta.stage = "daily";
    state.meta.dayCycle = { dayAction: "pending", nightAction: "pending" };
    state.round = emptyRound();
    expireStatuses(state);
    return summary;
  }

  function advancePhase(state) {
    const cycle = ensureDayCycle(state);
    if (state.meta.stage === "daily") {
      if (state.meta.initialSetupPending) {
        state.meta.initialSetupPending = false;
        state.meta.phase = "night";
        state.meta.stage = "movement";
        cycle.dayAction = "system";
        cycle.nightAction = "active";
        state.round = emptyRound();
        expireStatuses(state);
        state.events.push(makeEvent("phase", "第1天白天系统行动已完成；每日技能阶段结束，进入第1天夜晚行动回合。"));
        return { endedDay: false, initialSetup: true };
      }
      state.meta.stage = "movement";
      cycle.dayAction = "active";
      cycle.nightAction = "pending";
      state.round = emptyRound();
      state.events.push(makeEvent("phase", `进入第${state.meta.day}天白天行动回合。`));
      return { endedDay: false, dailyCompleted: true };
    }
    if (state.meta.stage !== "resolution") {
      throw new Error(`第${state.meta.day}天${state.meta.phase === "day" ? "白天" : "夜晚"}行动回合尚未完成事件结算，不能推进`);
    }
    if (state.meta.phase === "day") {
      cycle.dayAction = "completed";
      cycle.nightAction = "active";
      state.meta.phase = "night";
      state.meta.stage = "movement";
      state.round = emptyRound();
      expireStatuses(state);
      state.events.push(makeEvent("phase", `第${state.meta.day}天白天行动回合已完成；进入夜晚行动回合。`));
      return { endedDay: false, completedRound: "day", nextRound: "night" };
    }
    cycle.nightAction = "completed";
    state.events.push(makeEvent("phase", `第${state.meta.day}天夜晚行动回合已完成；开始日末返巢与体力检查。`));
    const summary = endDay(state);
    return { endedDay: true, completedRound: "night", summary };
  }

  function queueEvent(state, event) {
    const item = Object.assign({
      id: uid("queue"),
      order: state.round.eventQueue.length,
      kind: "note",
      text: "",
      skipped: false,
      applied: false,
      payload: {},
      rulingNote: ""
    }, clone(event || {}));
    state.round.eventQueue.push(item);
    return item;
  }

  function applyQueuedEvent(state, eventId) {
    const item = state.round.eventQueue.find((event) => event.id === eventId);
    if (!item || item.applied || item.skipped) return { ok: false, reason: "事件无效、已应用或已跳过" };
    let result = { ok: true };
    if (item.kind === "combat") result = resolveCombat(state, item.payload.attackerId, item.payload.defenderId, item.payload);
    else if (item.kind === "damage") result = applyDamage(state, item.payload.targetId, item.payload);
    else if (item.kind === "toxin") result = useToxin(state, item.payload.actorId, item.payload.targetIds, item.payload.protections || {});
    else if (item.kind === "floor") result = applyFloorEffect(state, item.payload.playerId, item.payload);
    else if (item.kind === "escape") result = escapePlayer(state, item.payload.playerId, item.payload.cause);
    else state.events.push(makeEvent("ruling", item.text || "裁判手工事件", { rulingNote: item.rulingNote }));
    if (result.ok) item.applied = true;
    return result;
  }

  function publishAnnouncement(state, announcementId) {
    const item = state.publicQueue.find((entry) => entry.id === announcementId);
    if (!item || item.published) return { ok: false, reason: "公告无效或已经发布" };
    item.published = true;
    item.publishedAt = now();
    state.published.push(clone(item));
    state.events.push(makeEvent("publish", `发布公告：${item.text}`));
    return { ok: true };
  }

  function publicProjection(state) {
    return {
      schema: "white-bear-public",
      version: 1,
      generatedAt: now(),
      title: state.meta.title,
      day: state.meta.day,
      phase: state.meta.phase,
      stage: state.meta.stage,
      status: state.meta.status,
      timer: clone(state.timer),
      players: state.players.map((player) => ({ id: player.id, name: player.name, status: player.status })),
      announcements: state.published.map((item) => ({ id: item.id, type: item.type, text: item.text, publishedAt: item.publishedAt }))
    };
  }

  function validatePublicProjection(projection) {
    const forbidden = [];
    const allowed = {
      root: ["schema", "version", "generatedAt", "title", "day", "phase", "stage", "status", "timer", "players", "announcements"],
      timer: ["running", "duration", "remaining", "endsAt"],
      player: ["id", "name", "status"],
      announcement: ["id", "type", "text", "publishedAt"]
    };
    const collectExtraKeys = (object, keys, path) => {
      if (!object || typeof object !== "object" || Array.isArray(object)) {
        forbidden.push(path);
        return;
      }
      for (const key of Object.keys(object)) {
        if (!keys.includes(key)) forbidden.push(`${path}.${key}`);
      }
    };
    collectExtraKeys(projection, allowed.root, "projection");
    if (projection && projection.timer != null) collectExtraKeys(projection.timer, allowed.timer, "projection.timer");
    if (!Array.isArray(projection && projection.players)) forbidden.push("projection.players");
    else projection.players.forEach((player, index) => collectExtraKeys(player, allowed.player, `projection.players[${index}]`));
    if (!Array.isArray(projection && projection.announcements)) forbidden.push("projection.announcements");
    else projection.announcements.forEach((item, index) => collectExtraKeys(item, allowed.announcement, `projection.announcements[${index}]`));
    return { ok: forbidden.length === 0, forbidden };
  }

  function validateSave(save) {
    const state = save && save.state ? save.state : save;
    const fail = (reason) => ({ ok: false, reason });
    const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
    const isString = (value) => typeof value === "string" && value.trim().length > 0;
    const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);
    if (!state || state.schema !== "white-bear-save") return fail("不是白熊公司存档");
    if (state.saveVersion !== Rules.SAVE_VERSION) return fail(`存档版本${state.saveVersion}与当前版本${Rules.SAVE_VERSION}不兼容`);
    if (!isObject(state.meta)) return fail("存档缺少meta状态");
    if (state.meta.ruleVersion !== Rules.RULE_VERSION) return fail(`规则版本${state.meta.ruleVersion}与当前${Rules.RULE_VERSION}不一致`);
    if (!Number.isInteger(state.meta.day) || state.meta.day < 1) return fail("存档天数无效");
    if (!['day', 'night'].includes(state.meta.phase)) return fail("存档昼夜阶段无效");
    if (!["daily", "movement", "interaction", "resolution", "final"].includes(state.meta.stage)) return fail("存档流程节点无效");
    if (!Array.isArray(state.players) || !state.players.length) return fail("存档缺少玩家列表");
    if (!Array.isArray(state.rooms) || !state.rooms.length) return fail("存档缺少楼层列表");

    const roomIds = new Set();
    const floors = new Set();
    for (const room of state.rooms) {
      if (!isObject(room) || !isString(room.id) || !Rules.roomById[room.id]) return fail("存档包含无效楼层");
      if (roomIds.has(room.id)) return fail(`楼层ID重复：${room.id}`);
      if (!isFiniteNumber(room.currentFloor) || floors.has(room.currentFloor)) return fail(`楼层数字无效或重复：${room.currentFloor}`);
      if (!Array.isArray(room.corpses)) return fail(`楼层尸体列表无效：${room.id}`);
      roomIds.add(room.id);
      floors.add(room.currentFloor);
    }
    if (Rules.rooms.some((room) => !roomIds.has(room.id))) return fail("存档楼层定义不完整");

    const playerIds = new Set();
    const playerNames = new Set();
    const numericStats = ["hp", "maxHp", "str", "int", "sta", "maxSta"];
    for (const player of state.players) {
      if (!isObject(player) || !isString(player.id) || !isString(player.name)) return fail("存档包含无效玩家");
      if (playerIds.has(player.id) || playerNames.has(player.name)) return fail(`玩家ID或名称重复：${player.name}`);
      if (!Rules.roleById[player.roleId]) return fail(`玩家角色无效：${player.name}`);
      if (!["alive", "dead", "escaped"].includes(player.status)) return fail(`玩家状态无效：${player.name}`);
      if (!isObject(player.base) || !isObject(player.stats) || numericStats.some((key) => !isFiniteNumber(player.stats[key]))) return fail(`玩家属性无效：${player.name}`);
      if (!roomIds.has(player.roomId)) return fail(`玩家位置不存在：${player.name}`);
      if (!Array.isArray(player.habitats) || !player.habitats.length || player.habitats.some((id) => !roomIds.has(id))) return fail(`玩家栖息地无效：${player.name}`);
      if (!Array.isArray(player.visitedRooms) || player.visitedRooms.some((id) => !roomIds.has(id))) return fail(`玩家访问记录无效：${player.name}`);
      if (!isObject(player.items) || !isObject(player.skills) || !Array.isArray(player.modifiers) || !Array.isArray(player.statuses) || !Array.isArray(player.attackedFeng)) return fail(`玩家资源或技能结构无效：${player.name}`);
      playerIds.add(player.id);
      playerNames.add(player.name);
    }
    for (const room of state.rooms) {
      if (room.corpses.some((id) => !playerIds.has(id))) return fail(`楼层尸体引用无效：${room.id}`);
    }

    if (!isObject(state.round)) return fail("存档缺少回合状态");
    for (const key of ["submissions", "movementPreview", "destinationSwaps", "eventQueue", "notes"]) {
      if (!Array.isArray(state.round[key])) return fail(`回合字段无效：${key}`);
    }
    if (state.round.privateNotices != null && !Array.isArray(state.round.privateNotices)) return fail("回合私密提示无效");
    if (!isObject(state.round.usedFloorEffects)) return fail("楼层效果使用记录无效");
    for (const key of ["events", "publicQueue", "published", "dice", "ranking", "pendingDeaths"]) {
      if (!Array.isArray(state[key])) return fail(`存档字段无效：${key}`);
    }
    if (state.ranking.some((id) => !playerIds.has(id)) || state.pendingDeaths.some((item) => !isObject(item) || !playerIds.has(item.playerId))) return fail("存档包含无效玩家引用");
    if (!isObject(state.timer) || !isFiniteNumber(state.timer.duration) || !isFiniteNumber(state.timer.remaining)) return fail("计时器状态无效");
    if (!isObject(state.settings)) return fail("存档缺少规则设置");
    return { ok: true, state };
  }

  function sortCombatPairs(state, pairs) {
    return clone(pairs || []).sort((a, b) => {
      const pa = getPlayer(state, a.attackerId);
      const pb = getPlayer(state, b.attackerId);
      return (pb ? pb.originalFloor : -99) - (pa ? pa.originalFloor : -99);
    });
  }

  return {
    clone,
    createInitialState,
    emptyRound,
    parseActionText,
    previewMovements,
    applyMovementPreview,
    discussionGroups,
    resolveCombat,
    resolveVote,
    applyDamage,
    applyFloorEffect,
    useSkill,
    useToxin,
    resolveKillReward,
    escapePlayer,
    endDay,
    advancePhase,
    queueEvent,
    applyQueuedEvent,
    publishAnnouncement,
    publicProjection,
    validatePublicProjection,
    validateSave,
    sortCombatPairs,
    getPlayer,
    getRoom,
    roomAtFloor,
    effectiveFloor,
    activeInBuilding,
    actionRoundStatus,
    isRoomDisabled,
    makeEvent,
    roundIndex
  };
});
