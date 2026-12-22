/**
 * Reads a role's `setupMeta` (random dealing and the storyteller's setup alerts) out of its ability
 * text: who must not be dealt their own token, and what the `[ ]` / `【】` part does to the number of
 * characters of each type. `scripts/sync-setup-meta.js` compares the result with the YAML.
 */

const TYPE_BY_LABEL = { 镇民: "townsfolk", 外来者: "outsider", 爪牙: "minion", 恶魔: "demon" };
const LABEL_BY_TYPE = Object.fromEntries(Object.entries(TYPE_BY_LABEL).map(([label, type]) => [type, label]));
// "Any number": wider than any game has seats.
const ANY = 15;

const TYPE = "(外来者|爪牙|恶魔)(?:角色|玩家)?(?:在场)?";
const DELTA = new RegExp(`^(?:你可以选择)?([+±-])(\\d+)(?:(或者?|[~/-])([+-]?)(\\d+))?[个名]?${TYPE}$`);
const ANY_NUMBER = /^(?:初始)?((?:[+-]或[+-])|[±+-])?任意(?:数量)?的?(外来者?|爪牙)(?:在场)?$/;
const FIXED_NUMBER = new RegExp(`^(?:场上)?(固定|有且仅有|只有|至少有?)(\\d+)[个名]?${TYPE}$`);
const NONE_IN_PLAY = /^(?:初始)?无(其他)?(外来者|恶魔爪牙|爪牙|恶魔|邪恶)(?:角色|玩家)?(?:在场)?$/;
const TYPE_FILLED_BY = /^(?:所有|你的)(外来者|爪牙)(?:都|均)是(.+)$/;
// "且拥有该角色的能力": the player really has the ability of the role they believe in.
const KEEPS_ABILITY = /(?<!可能)拥有(?:该|那个|这个|此|他|其|认知)[^，。,；;]{0,8}能力/;
// 卡扎力, 堤丰之首: the minions are made on the first night out of players who drew a good token.
const MINIONS_NOT_DEALT = /玩家变成邪恶的?爪牙/;
const CONDITION = /^如果|时$|^你可以选择/;

function inferSetupMeta(role, type) {
  const ability = String(role.ability || "");
  const identityOverlay = inferIdentityOverlay(role, type);
  const absent = isAbsentAtSetup(ability, role.name);
  const { adjustments, notes } = inferConfiguration(ability);
  const typeFilledBy = inferTypeFilledBy(ability, role.name);
  const minionsMadeAtNight = MINIONS_NOT_DEALT.test(role.firstNightReminder || "") &&
    !adjustments.some(({ type: rule }) => rule === "minion_total");
  const setupNotes = [
    ...(identityOverlay.enabled ? [identityOverlay.note] : []),
    ...(absent ? ["初始配置不在场：不要将该角色加入初始随机直发池。"] : []),
    ...(typeFilledBy ? [`开局配置：${LABEL_BY_TYPE[typeFilledBy.type]}都是${typeFilledBy.roleName}，请核对标记。`] : []),
    ...(minionsMadeAtNight ? ["开局配置：爪牙标记不放进袋子，换成善良角色标记；首个夜晚再指定谁是什么爪牙。"] : []),
    ...adjustments.map((adjustment) => adjustment.note),
    ...notes,
  ];

  return {
    randomAssignable: !identityOverlay.enabled && !absent,
    tokenRequired: true,
    setupAlertLevel: setupNotes.length ? "danger" : "none",
    identityOverlay,
    configurationAdjustments: adjustments,
    ...(typeFilledBy && { typeFilledBy }),
    setupNotes,
  };
}

/** The role only enters play later, or its own bracket says nobody starts as it (佞舌: [无佞舌在场]). */
function isAbsentAtSetup(ability, name) {
  return (
    /初始配置不在场|^非角色牌|仅可通过[^，。\]】]*入场|只能因[^，。\]】]*(?:添加|加入|出场)/.test(ability) ||
    (Boolean(name) && bracketClauses(ability).some((clauses) => clauses.some(({ text }) => text === `无${name}在场`)))
  );
}

/**
 * "你以为你是…": the player holds the token of what they believe they are, so the role's own token is
 * never dealt. Only the player's own belief counts, not what others believe ("恶魔会以为你是爪牙").
 */
function inferIdentityOverlay(role, type) {
  const belief = String(role.ability || "").match(
    /(?:^|[，。,；;!！\s\[【])你(?:丧失理智且)?会?(?:以为|认为)(?:你|自己)是([^，。,；;\]】]+)/,
  )?.[1];

  if (!belief) {
    return {
      enabled: false,
      shownToken: "self",
      actualRoleType: type,
      shownRoleTypes: [],
      note: "",
    };
  }

  const types = Array.from(belief.matchAll(/(镇民|外来者|爪牙|恶魔)(?=角色|身份|或|、|且|并|$)/g), (match) => TYPE_BY_LABEL[match[1]]);
  const [, counted, phrase] = belief
    .trim()
    .split(/并且|[且并]/)[0]
    .match(/^(一个|一名|一位|个|名|位)?(.*)$/);
  const token = phrase.replace(/(镇民|外来者|爪牙|恶魔)(?:角色|身份)$/, "$1");

  return {
    enabled: true,
    shownToken: "other_role",
    actualRoleType: type,
    // A character named outright, or just "善良": anything a good player may hold.
    shownRoleTypes: types.length ? [...new Set(types)] : ["townsfolk", "outsider"],
    ...(KEEPS_ABILITY.test(role.ability) && !/错误(?:的)?信息/.test(role.ability) && { keepsAbility: true }),
    note: `身份覆盖：不要把${role.name}标记直接加入随机直发池；玩家应拿到${counted ? "一个" : ""}${token}标记，${role.name}本体由说书人记录。`,
  };
}

/** The clauses of every `[ ]` / `【】` / `［］` part and of a bare `（+1外来者）`, as written and normalised. */
function bracketClauses(ability) {
  return Array.from(ability.matchAll(/[\[【［]([^\]】］]+)[\]】］]|[（(]([+-]\d+外来者)[)）]/g), (match) =>
    (match[1] || match[2])
      .split(/[，,。；;]/)
      .map((raw) => ({ raw: raw.trim(), text: normalizeClause(raw) }))
      .filter(({ text }) => text),
  );
}

/** "[你的爪牙都是凶星]": while this role is in play, everyone of that type is that one character. */
function inferTypeFilledBy(ability, ownName) {
  const [, label, roleName] = bracketClauses(ability).flat().map(({ raw }) => raw.match(TYPE_FILLED_BY)).find(Boolean) || [];
  // A source's own sign after a name ("合并 ¶") is left out in the text.
  const isSelf = String(ownName || "").replace(/\s*¶$/, "") === roleName;
  return label && { type: TYPE_BY_LABEL[label], roleName: isSelf ? ownName : roleName };
}

function normalizeClause(raw) {
  return raw
    .replace(/\s+/g, "")
    .replace(/＋/g, "+")
    .replace(/[－−]/g, "-")
    .replace(/～/g, "~")
    .replace(/[两二](?=[个名])/g, "2")
    .replace(/一(?=[个名])/g, "1");
}

function inferConfiguration(ability) {
  const adjustments = [];
  const notes = [];

  bracketClauses(ability).forEach((clauses) => {
    // "+1未知", "+瓦尔多夫": a named character joins, usually in place of the minion the same bracket
    // takes away. Which one leaves is the storyteller's to settle, so the counts stay as they are.
    const addsNamedRole = clauses.some(({ text }) => /^\+\d*[^\d+-]/.test(text) && !/任意|镇民|外来|爪牙$|恶魔$|玩家|座位/.test(text));
    let conditional = false;

    clauses.forEach(({ raw, text }) => {
      conditional = conditional || CONDITION.test(text);
      readClause(text).forEach((adjustment) => {
        if (addsNamedRole && /^(?:minion|demon)_count$/.test(adjustment.type)) return;
        if (conditional) {
          adjustment.min = Math.min(adjustment.min, 0);
          adjustment.max = Math.max(adjustment.max, 0);
        }
        adjustments.push({ ...adjustment, source: `[${raw}]`, note: describeAdjustment(adjustment) });
      });
    });

    if (addsNamedRole && clauses.some(({ text }) => /^-\d+(?:爪牙|恶魔)$/.test(text))) {
      notes.push(`开局配置：${clauses.map(({ raw }) => raw).join("，")}，请手动调整。`);
    }
  });

  if (/额外增加或减少.*外来者|增加或减少.*外来者/.test(ability)) {
    adjustments.push({
      type: "outsider_count",
      min: -1,
      max: 1,
      source: "ability_text",
      note: "配置调整：外来者数量可能 +1 或 -1。",
    });
  }

  return { adjustments, notes };
}

/** `*_count` changes the standard number of that type; `*_total` says what the number must be. */
function readClause(text) {
  const delta = text.match(DELTA);
  if (delta) {
    const [, sign, first, joiner, secondSign, second, label] = delta;
    const type = `${TYPE_BY_LABEL[label]}_count`;
    if (sign === "±") return [{ type, min: -first, max: Number(first) }];
    const from = signed(sign, first);
    // "-0~1" is minus nothing or one: the sign holds for both amounts.
    const to = second === undefined ? from : signed(secondSign || sign, second);
    const isRange = joiner === "~" || joiner === "-";
    return [{ type, min: isRange ? Math.min(from, to) : from, max: isRange ? Math.max(from, to) : to }];
  }

  const any = text === "外来者数量任意" ? [text, "", "外来者"] : text.match(ANY_NUMBER);
  if (any) {
    const type = `${any[2] === "爪牙" ? "minion" : "outsider"}_count`;
    return [{ type, min: any[1] === "+" ? 0 : -ANY, max: any[1] === "-" ? 0 : ANY }];
  }

  const fixed = text.match(FIXED_NUMBER);
  if (fixed) {
    const total = Number(fixed[2]);
    return [{ type: `${TYPE_BY_LABEL[fixed[3]]}_total`, min: total, max: fixed[1].startsWith("至少") ? ANY : total }];
  }

  const none = text.match(NONE_IN_PLAY);
  if (none) {
    const types = Object.entries(TYPE_BY_LABEL).filter(([label]) =>
      none[2] === "邪恶" ? ["爪牙", "恶魔"].includes(label) : none[2].includes(label));
    // "无其他外来者": the role itself is the one that may stay.
    return types.map(([, type]) => ({ type: `${type}_total`, min: 0, max: none[1] ? 1 : 0 }));
  }

  return [];
}

function signed(sign, amount) {
  return sign === "-" ? 0 - Number(amount) : Number(amount);
}

function describeAdjustment({ type, min, max }) {
  const [kind, rule] = type.split("_");
  const label = LABEL_BY_TYPE[kind];

  if (rule === "total") {
    if (max === 0) return `配置要求：无${label}在场。`;
    if (min === 0) return `配置要求：无其他${label}在场。`;
    return `配置要求：${label}${min === max ? "固定" : "至少"} ${min} 名。`;
  }

  if (min === -ANY || max === ANY) {
    return `配置调整：${label}数量${min === 0 ? "可增加任意名" : max === 0 ? "可减少任意名" : "任意"}。`;
  }

  return `配置调整：${label}数量 ${formatSignedRange(min, max)}。`;
}

function formatSignedRange(min, max) {
  const format = (value) => (value > 0 ? `+${value}` : String(value));
  return min === max ? format(min) : `${format(min)} 到 ${format(max)}`;
}

module.exports = { inferSetupMeta };
