// null in Node: the server draws detail pages with the same modules (backend/pages.js).
export const app = globalThis.document ? document.querySelector("#app") : null;

export const typeLabels = {
  townsfolk: "镇民",
  outsider: "外来者",
  minion: "爪牙",
  demon: "恶魔",
  traveller: "旅行者",
  traveler: "旅行者",
  fabled: "传奇角色",
  token: "\u6807\u8bb0",
};

export const typeDescriptions = {
  townsfolk: "善良阵营的主要信息与功能角色",
  outsider: "善良阵营，但能力常带来负担或干扰",
  minion: "邪恶阵营，负责保护恶魔并制造混乱",
  demon: "邪恶阵营核心，通常决定夜晚死亡",
  traveller: "游戏开始后可加入的特殊玩家角色，由玩家控制",
  traveler: "游戏开始后可加入的特殊玩家角色，由玩家控制",
  fabled: "由说书人使用的特殊规则或配置工具",
  token: "\u53ea\u5728\u7279\u5b9a\u5267\u672c\u4e2d\u4f7f\u7528\u7684\u73a9\u5bb6\u6807\u8bb0\u6216\u4fe1\u606f\u7247",
};

export const notesStorageKey = "botc-game-notes-v3:guest";
export const notesAuthStorageKey = "botc-notes-cloud-session-v3";
// View preferences live apart from the game data, so the backup / import format stays unchanged.
export const notesUiPrefsStorageKey = "botc-notes-ui-prefs-v1";
export const notePlayerViewOptions = [
  { value: "list", label: "列表" },
  { value: "table", label: "圆桌" },
];

export const noteAlignmentOptions = [
  { value: "unknown", label: "未知" },
  { value: "good", label: "好" },
  { value: "evil", label: "坏" },
  { value: "suspect", label: "疑" },
];

export const noteStatusOptions = [
  { value: "alive", label: "存" },
  { value: "night-dead", label: "夜" },
  { value: "executed", label: "处" },
  { value: "unclear", label: "?" },
];

export const noteConditionOptions = [
  { value: "unknown", label: "?" },
  { value: "sober", label: "清" },
  { value: "poisoned", label: "毒" },
  { value: "drunk", label: "醉" },
];

export const noteModeOptions = [
  { value: "player", label: "玩家" },
  { value: "storyteller", label: "说书人" },
];

// Stored values (script / free / custom) are part of saved games and backups: never rename them.
export const scriptModeOptions = [
  { value: "script", label: "按剧本", description: "只能选这个剧本里的角色" },
  { value: "free", label: "全部角色", description: "不限剧本，任何角色都能选" },
  { value: "custom", label: "自选角色", description: "自己挑一批角色，适合自制剧本" },
];

export const FREE_ROLE_SOURCE_NAME = "全部角色";
export const CUSTOM_ROLE_SOURCE_NAME = "自选角色";
// Default names older versions stored on free / custom games; loading maps them to the names above.
export const LEGACY_FREE_ROLE_SOURCE_NAME = "自由模式";
export const LEGACY_CUSTOM_ROLE_SOURCE_NAME = "自定义角色池";

export const noteTabOptions = [
  { value: "players", label: "玩家" },
  { value: "timeline", label: "时间线" },
  { value: "deduction", label: "推理" },
];

export const phaseTypeOptions = [
  { value: "day", label: "白天" },
  { value: "night", label: "夜晚" },
];

export const timelineTypeOptions = [
  { value: "info", label: "信息" },
  { value: "claim", label: "身份声明" },
  { value: "nomination", label: "提名" },
  { value: "vote", label: "投票" },
  { value: "death", label: "死亡" },
];

// Types a new free entry can take. 提名 / 投票 are kept above so older entries of those types still
// load and show their label, but new ones go through the day's structured nomination panel.
export const newTimelineTypeOptions = timelineTypeOptions.filter(
  (option) => !["nomination", "vote"].includes(option.value),
);

// Quick tags for things the other player fields cannot hold. `short` is the badge on the phone
// roundtable seat. Stored values are kept as they are (saves and backups depend on them); the retired
// trusted / suspicious / info / confirmed-dead tags are migrated in notes-state.js (normalizePlayer).
export const noteTagOptions = [
  { value: "demon", label: "恶魔?", short: "魔?" },
  { value: "minion", label: "爪牙?", short: "爪?" },
  { value: "outsider", label: "外来?", short: "外?" },
  { value: "conflict", label: "冲突", short: "冲" },
  { value: "reclaimed", label: "改口", short: "改" },
];

export const oneInOneOutRoleOrder = [
  "steward",
  "knight",
  "high-priestess",
  "village-idiot",
  "snake-charmer",
  "fortune-teller",
  "oracle",
  "fisherman",
  "seamstress",
  "monk",
  "amnesiac",
  "farmer",
  "cannibal",
  "ogre",
  "goon",
  "recluse",
  "drunk",
  "poisoner",
  "harpy",
  "spy",
  "mezepheles",
  "kazali",
  "imp",
  "ojo",
  "fang-gu",
  "spirit-of-ivory",
];

export const roleTypeOrder = ["townsfolk", "outsider", "minion", "demon", "traveller", "fabled", "token"];

export const state = {
  activeFilter: "all",
  roleScope: "published",
  catalog: {
    bootstrapLoaded: false,
    fullLoaded: false,
    homeLoaded: false,
    counts: {
      scripts: 0,
      roles: 0,
      jinxes: 0,
      terms: 0,
    },
  },
  currentPath: "",
  scriptLevelFilter: "all",
  scriptQuery: "",
  roleQuery: "",
  scriptSort: "default",
  scriptStatusFilter: "published",
  notes: {
    activeGameId: "",
    games: [],
    loaded: false,
    ui: {
      screen: "home",
      activeTab: "players",
      selectedPlayerId: "",
      creatingGame: false,
      setupDraft: null,
    },
  },
  rules: [],
  scripts: [],
  roles: [],
  jinxes: [],
  terms: [],
};

export const importantAbilityPhrases = [
  "善良方失败",
  "善良方获胜",
  "邪恶方失败",
  "邪恶方获胜",
  "不会死亡",
  "不能死亡",
  "立刻被处决",
  "立即被处决",
  "失去能力",
  "必定为假",
  "不生效",
  "交换角色与阵营",
  "变成恶魔",
  "变成邪恶",
];
