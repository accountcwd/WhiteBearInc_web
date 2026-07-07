(function (root, factory) {
  const data = factory();
  if (typeof module === "object" && module.exports) module.exports = data;
  root.WhiteBearRules = data;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const RULE_VERSION = "0.2";
  const SAVE_VERSION = 1;

  const rooms = [
    { id: "ceo", floor: 18, name: "CEO办公室", habitatRole: "chairman", tags: ["active", "restricted"], effect: "最后的繁华：未去过秘书室者不能进入。有吃有喝（仅）：支付1点血量、武力或智力，获得1点体力。", ruleRef: "楼层-18" },
    { id: "secretary", floor: 17, name: "秘书室", habitatRole: "bodyguard", tags: ["passive"], effect: "楼内存活人数为单数时无法进入；保镖无视此限制。", ruleRef: "楼层-17" },
    { id: "lab", floor: 16, name: "人体实验室", habitatRole: "doctor", tags: ["trigger"], effect: "角色在此被杀时，凶手可向任意楼层释放毒气，造成一次致死性伤害。", ruleRef: "楼层-16" },
    { id: "monitor", floor: 15, name: "监控室", habitatRole: "programmer", tags: ["active", "solo"], effect: "监控之眼（仅）：查看角色位置、楼层成员、玩家死因或玩家当前属性。", ruleRef: "楼层-15" },
    { id: "museum", floor: 14, name: "奇妙博物馆", habitatRole: "larry", tags: ["passive"], effect: "夜晚除Larry Daley外，其他角色不可进入。", ruleRef: "楼层-14" },
    { id: "suite", floor: 13, name: "总统套房", habitatRole: "cleaner", tags: ["active", "solo"], effect: "好好睡一觉（仅）：夜晚恢复2点体力，不超过上限。", ruleRef: "楼层-13" },
    { id: "sky", floor: 12, name: "空中世界", habitatRole: "magician", tags: ["active", "solo"], effect: "悬浮的空间（仅）：裁判选择清除目标武力/智力的变化来源。", ruleRef: "楼层-12" },
    { id: "un", floor: 11, name: "联合国会议室", habitatRole: "ghost", tags: ["active", "vote"], effect: "会议室的水（仅）：体力及上限+1。多人时禁止攻击并强制投票；不可自投，独处免投。", ruleRef: "楼层-11" },
    { id: "vaccine", floor: 10, name: "疫苗研究小组", habitatRole: "lu", tags: ["active", "solo"], effect: "血清（仅）：若已受伤，强制恢复1点血量。", ruleRef: "楼层-10" },
    { id: "broadcast", floor: 9, name: "广播站", habitatRole: "feng", tags: ["active"], effect: "传播200字以内消息；申请外援（仅），骰中6记一次成功，累计3次逃出。", ruleRef: "楼层-9" },
    { id: "chemical", floor: 8, name: "化工物车间", habitatRole: "minister", tags: ["active", "solo"], effect: "获得化学物；楼内不足9人时2个、否则3个可合成剧毒物。剧毒先于攻击。", ruleRef: "楼层-8" },
    { id: "logistics", floor: 7, name: "后勤间", habitatRole: "temp", tags: ["active", "solo", "dice"], effect: "寻找武器（仅）：骰点增加武力，本回合及下回合有效；再次获得以最新结果替换。", ruleRef: "楼层-7" },
    { id: "entertainment", floor: 6, name: "娱乐室", habitatRole: "clown", tags: ["active", "solo"], effect: "奇妙泡泡（仅）：获得泡泡、永久交换自身武智，或支付1体力交换目标武智3回合。", ruleRef: "楼层-6" },
    { id: "library", floor: 5, name: "图书休息区", habitatRole: "librarian", tags: ["active", "solo"], effect: "知识海洋（仅）：智力+1，可超过初始值。", ruleRef: "楼层-5" },
    { id: "gym", floor: 4, name: "员工健身房", habitatRole: "coach", tags: ["active", "solo"], effect: "强身健体（仅）：武力+1，可超过初始值。", ruleRef: "楼层-4" },
    { id: "cinema", floor: 3, name: "影院", habitatRole: "trickster", tags: ["active", "solo"], effect: "首映式奖品（仅）：获得钥匙碎片A；A+B可换取第二栖息地钥匙。", ruleRef: "楼层-3" },
    { id: "lobby", floor: 2, name: "招待大厅", habitatRole: null, tags: ["active"], effect: "水果拼盘：体力+1，可超过上限。", ruleRef: "楼层-2" },
    { id: "garden", floor: 1, name: "中央花园", habitatRole: "tourist", tags: ["active", "solo"], effect: "花园宝藏（仅）：获得钥匙碎片B；游客夜晚在此免疫伤害。", ruleRef: "楼层-1" },
    { id: "basement", floor: -1, name: "地下室", habitatRole: "collector", tags: ["passive", "provisional"], effect: "第5天夜晚后关闭。暂定：禁止新进入，内部人员可离开但不能停留或返回。", ruleRef: "楼层--1" }
  ];

  const roles = [
    { id: "chairman", name: "董事长", floor: 18, hp: 3, str: 4, int: 5, sta: 5, skill: "解雇：每日指定一个楼层效果无效，不能连续两天同目标。保镖不能主动攻击董事长。", ruleRef: "角色-董事长" },
    { id: "bodyguard", name: "保镖", floor: 17, hp: 3, str: 7, int: 3, sta: 5, skill: "防弹衣抵挡第一次致死性标签伤害；无视秘书室奇数限制。", ruleRef: "角色-保镖" },
    { id: "doctor", name: "疯狂博士", floor: 16, hp: 3, str: 9, int: 0, sta: 8, skill: "嗜血：暂按每满两个未造成伤害日扣1血并重置计数。", ruleRef: "角色-疯狂博士" },
    { id: "programmer", name: "程序员", floor: 15, hp: 3, str: 5, int: 7, sta: 9, skill: "支付1体力，本回合除自己外无人可使用电梯。", ruleRef: "角色-程序员" },
    { id: "larry", name: "Larry Daley", floor: 14, hp: 3, str: 2, int: 5, sta: 6, usesIntelligence: true, skill: "参与攻击时双方比较智力；限定一次闪避。", ruleRef: "角色-Larry" },
    { id: "cleaner", name: "清洁工", floor: 13, hp: 3, str: 5, int: 4, sta: 5, skill: "使用电梯不消耗体力。", ruleRef: "角色-清洁工" },
    { id: "magician", name: "魔术师", floor: 12, hp: 2, str: 5, int: 4, sta: 8, skill: "支付1体力，交换两个角色下回合移动目的地。夜晚可无视返巢设定。", ruleRef: "角色-魔术师" },
    { id: "ghost", name: "鬼魂", floor: 11, hp: 4, str: 3, int: 0, sta: 8, skill: "支付1体力在当前楼层隐身，不参与结算、人数或楼层效果。", ruleRef: "角色-鬼魂" },
    { id: "lu", name: "吕华侨", floor: 10, hp: 2, str: 6, int: 3, sta: 7, skill: "每当发动新的楼层限定效果，体力和智力+1。", ruleRef: "角色-吕华侨" },
    { id: "feng", name: "冯秉昊", floor: 9, hp: 3, str: 4, int: 8, sta: 7, skill: "对其造成过伤害的角色不能主动向其发起攻击。", ruleRef: "角色-冯秉昊" },
    { id: "minister", name: "孙部长", floor: 8, hp: 3, str: 4, int: 4, sta: 11, skill: "限定换岗；每次击杀后可再次使用。", ruleRef: "角色-孙部长" },
    { id: "temp", name: "临时工", floor: 7, hp: 3, str: 2, int: 2, sta: 8, skill: "寻找武器增益永久且以最新结果替换；六名指定角色全死后觉醒。", ruleRef: "角色-临时工" },
    { id: "clown", name: "小丑", floor: 6, hp: 3, str: 3, int: 3, sta: 6, skill: "每日复制一名角色的武力或智力，维持当天。", ruleRef: "角色-小丑" },
    { id: "librarian", name: "图书管理员", floor: 5, hp: 3, str: 2, int: 4, sta: 9, usesIntelligence: true, skill: "参与攻击时双方比较智力；离开图书馆时得知进入者（隐身鬼魂除外）。", ruleRef: "角色-图书管理员" },
    { id: "coach", name: "武术教练", floor: 4, hp: 4, str: 7, int: 3, sta: 7, skill: "无主动技能。", ruleRef: "角色-武术教练" },
    { id: "trickster", name: "捣蛋鬼", floor: 3, hp: 3, str: 4, int: 5, sta: 5, skill: "每日一次交换两张房间卡；暂定房间效果、玩家、尸体和目的地均随房间移动。", ruleRef: "角色-捣蛋鬼" },
    { id: "tourist", name: "游客", floor: 1, hp: 3, str: 4, int: 5, sta: 9, skill: "夜晚在中央花园免疫伤害。", ruleRef: "角色-游客" },
    { id: "collector", name: "捡尸人", floor: -1, hp: 3, str: 4, int: 2, sta: 9, skill: "到达存在尸体的房间后，该房间自动成为额外栖息地。", ruleRef: "角色-捡尸人" }
  ];

  const extraRoles = [
    { id: "extra_staff", name: "临时员工（无专属角色）", floor: 2, hp: 3, str: 4, int: 4, sta: 6, allowDuplicate: true, skill: "人数变体占位角色：无专属技能、无专属栖息地；默认栖息地为招待大厅，裁判可在后台或Debug中调整。", ruleRef: "人数变体-裁判补充" }
  ];

  const provisionalRulings = [
    { id: "basement", title: "地下室关闭", value: "第5天夜晚后禁止新进入；内部人员可离开，不可停留或返回。" },
    { id: "roomSwap", title: "捣蛋鬼楼层交换", value: "整张房间卡移动，包括效果、栖息地、玩家、尸体和已锁定目的地。" },
    { id: "dailySkills", title: "每日技能声明", value: "董事长与小丑在每天白天开始前声明，覆盖当日昼夜。" },
    { id: "bloodlust", title: "疯狂博士嗜血", value: "每满两个未造成伤害日扣1血，并重置计数。" }
  ];

  return {
    RULE_VERSION,
    SAVE_VERSION,
    rooms,
    roles,
    extraRoles,
    rosterRoles: roles.concat(extraRoles),
    provisionalRulings,
    roleById: Object.fromEntries(roles.concat(extraRoles).map((role) => [role.id, role])),
    roomById: Object.fromEntries(rooms.map((room) => [room.id, room]))
  };
});
