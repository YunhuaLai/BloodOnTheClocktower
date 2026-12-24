// 每日推理用到的角色：暗流涌动全部 22 个。题目要在资料加载之前就能显示，所以名字和类型写在这里，
// tests/puzzle-solver.test.mjs 会和角色资料（YAML）核对。能力原文不抄，页面从资料里取。
//
// code 是题库里的一个字母（见 puzzle-format.js），id 是角色页的地址。

const role = (code, id, name, type) => ({ code, id, name, type });

export const ROLES = {
  washerwoman: role("W", "r001", "洗衣妇", "townsfolk"),
  librarian: role("L", "r002", "图书管理员", "townsfolk"),
  investigator: role("I", "r003", "调查员", "townsfolk"),
  chef: role("C", "r004", "厨师", "townsfolk"),
  empath: role("E", "r005", "共情者", "townsfolk"),
  "fortune-teller": role("F", "r006", "占卜师", "townsfolk"),
  undertaker: role("U", "r007", "送葬者", "townsfolk"),
  monk: role("M", "r008", "僧侣", "townsfolk"),
  ravenkeeper: role("R", "r009", "守鸦人", "townsfolk"),
  virgin: role("V", "r010", "贞洁者", "townsfolk"),
  slayer: role("S", "r022", "猎手", "townsfolk"),
  soldier: role("K", "r011", "士兵", "townsfolk"),
  mayor: role("Y", "r012", "镇长", "townsfolk"),

  butler: role("b", "r013", "管家", "outsider"),
  drunk: role("d", "r015", "酒鬼", "outsider"),
  recluse: role("r", "r016", "陌客", "outsider"),
  saint: role("t", "r014", "圣徒", "outsider"),

  poisoner: role("p", "r017", "投毒者", "minion"),
  spy: role("s", "r018", "间谍", "minion"),
  "scarlet-woman": role("w", "r020", "红唇女郎", "minion"),
  baron: role("n", "r019", "男爵", "minion"),

  imp: role("x", "r021", "小恶魔", "demon"),
};

const ofType = (type) => Object.keys(ROLES).filter((key) => ROLES[key].type === type);

export const TOWNSFOLK = ofType("townsfolk");
export const OUTSIDERS = ofType("outsider");
export const MINIONS = ofType("minion");

/** 一局里镇民和外来者的人数（爪牙、恶魔各一名）。男爵在场时外来者多两名、镇民少两名。 */
export const SETUP = {
  7: { townsfolk: 5, outsider: 0 },
  8: { townsfolk: 5, outsider: 1 },
  9: { townsfolk: 5, outsider: 2 },
};

export const roleName = (key) => ROLES[key].name;
export const isEvilRole = (key) => ROLES[key].type === "minion" || ROLES[key].type === "demon";
