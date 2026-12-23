// 夜里的能力会让谁死、让谁中毒或醉酒：读角色数据得出，供夜间向导把结果落到魔典。这里只读角色，不碰对局。
//
// Deaths are read from the ability text, for no data says more than "somebody dies". Where the text reads wrong the
// target field says it itself: `dies: tonight | maybe | never` (backend/data/library/TEMPLATES.md).
// Poisonings come from the `malfunction_source` world effect alone, which also says how long they last.

export const isSeatField = (field) => ["seat", "player"].includes(field?.type);

// A death that is not tonight's: 「如果他明天白天发起提名，他死亡」「他在下个夜晚死亡」.
const LATER = /明天|白天|下个|下次|下一|第三|处决|提名|直到/;
// One that depends: 「如果他是爪牙，他死亡」「其中一名玩家死亡」.
const DOUBTFUL = /如果|若|否则|可能|其中|他们中|之一|秘密|首个/;
const THEM = "(?:他们|她们|他|她|该玩家|这些玩家)";
const VICTIM = new RegExp(
  `${THEM}(?:会|将|都|全部|立刻|立即|便|则|当晚|今晚|在当晚)*(?:死亡|死去)|将${THEM}杀[害死]|(?:其中|他们中)一名玩家死亡|则都死亡|你们两个可能同时死亡`);
const ACTOR = /你(?:会|将|也|立刻|当晚)*死亡|你们两个可能同时死亡/;

const flatten = (text) => String(text || "")
  .replace(/\s+/g, "")
  .replace(/:/g, "：")
  .replace(/,/g, "，")
  .replace(/;/g, "；")
  .replace(/\(/g, "（")
  .replace(/\)/g, "）");
/** Without what it says of the setup: 「[+1外来者]」. */
const clean = (text) => flatten(text).replace(/[[【［][^\]】］]*[\]】］]/g, "");

/** Whether whoever `pattern` stands for dies of the choice: "tonight", "maybe" (the text gives a condition) or "". */
function readDeath(ability, pattern) {
  const sentences = clean(ability).split(/[。；]/);
  const found = sentences.flatMap((sentence, index) => {
    const choice = sentence.match(/选择[^：，。]*玩家/);
    if (!choice) return [];
    // 月之子: 「…选择一名存活的玩家。如果他是善良的，在当晚他会死亡」: the condition may be a sentence of its own.
    return [sentence.slice(choice.index + choice[0].length), sentences[index + 1] || ""].flatMap((text, isNext) => {
      const death = text.match(pattern);
      const before = death ? text.slice(0, death.index) : "";
      // 「如果他今晚死亡，…」 is what something else depends on.
      if (!death || /(?:如果|若|当)$/.test(before) || LATER.test(before + death[0])) return [];
      const depends = DOUBTFUL.test(before + death[0]);
      return isNext && !depends ? [] : [depends ? "maybe" : "tonight"];
    });
  });
  return found.includes("tonight") ? "tonight" : found[0] || "";
}

const KILLS = /攻击|击杀|刺杀|杀|死亡/;
const KILLS_NOT = /下毒|中毒|醉酒|宿主|疯狂|交换|查验|保护|守护|加入|选中|得知|能力|复活/;

/**
 * The target fields whose player dies tonight: { [field key]: "tonight" | "maybe" }. For "maybe" there is a button,
 * but leaving it alone is an answer too.
 */
export function getDeathFields(role) {
  const seats = (role?.abilityData?.interactionSchema?.target?.fields || []).filter(isSeatField);
  const read = readDeath(role?.ability, VICTIM);
  const isNamed = seats.some((field) => KILLS.test(field.label));
  return Object.fromEntries(seats.flatMap((field) => {
    const isHit = isNamed ? KILLS.test(field.label) : !KILLS_NOT.test(field.label);
    // 军团: the storyteller, not the ability, picks who dies, and writes them down under that very name.
    const dies = field.dies || (field.label === "当晚死亡" ? "tonight" : isHit ? read : "");
    return dies && dies !== "never" ? [[field.key, dies]] : [];
  }));
}

/** Whether whoever acts may die of the choice (赌徒, 流莺). */
export const mayDieOfChoice = (role) => Boolean(readDeath(role?.ability, ACTOR));

/** Whether the ability kills without anybody noticing (画皮): 「他死亡但会被当作存活」. */
export const isHiddenDeath = (role) => /死亡，?但会?被当作(?:仍然)?存活/.test(clean(role?.ability));

/**
 * Whether with this role in play somebody may be alive who is marked as dead, or the other way round (画皮), or count so
 * for who has won: 「你仍存活，但会被当作死亡」「统计胜利条件时被当作死亡」.
 */
export const isMistakenDeath = (role) => /(?:当[作做]|视[为作])(?:仍然?|已经?)?(?:死亡|存活)/.test(clean(role?.ability));

// What is taken from 「没有恶魔存活，善良获胜」 or 「恶魔存活、只剩两名玩家，邪恶获胜」. Not a further way to win or lose that
// leaves the two as they are (镇长, 圣徒, 落难少女, 涡流), nor what is won by one player alone (政客).
const ENDING_CHANGES = [
  // 异端分子: 「对调胜负结果」.
  /(?:对调|反转|调转)[^。；]{0,8}胜负|胜负[^。；]{0,8}(?:对调|反转|调转)/,
  // 镜像双子: 「善良阵营无法获胜」.
  /(?:无法|不能|不会)(?:获胜|胜利|落败)/,
  // 乩童: 「所有邪恶玩家死亡善良阵营才能获胜」.
  /才(?:能|会|可以?)(?:获得)?(?:获胜|胜利)|(?:当且仅当|有且仅有|只能通过|(?:^|[，：。；])只有)[^。；]*(?:获胜|胜利|落败)/,
  // 绝密档案: 「不计入邪恶阵营获胜条件」; 大将: 「邪恶的获胜条件便+1存活玩家」; 云顶之役: 「原双方获胜条件删除」.
  /不计入[^。；]*(?:获胜|胜利|胜负)|(?:获胜|胜利)条件[^。；]{0,6}(?:改|删|增|减|提前|从|为|\+|-)/,
  // 主谋: 「因此导致游戏结束时，再额外进行一个夜晚和一个白天」.
  /导致游戏[^。；]{0,4}结束|游戏(?:就|并)?不会[^。；]{0,4}结束|游戏(?:仍然?|会)?继续|再[^。；]{0,4}进行一个(?:夜晚|白天)/,
  // 谜题魔: 「邪恶阵营落败时，所有玩家要同时猜测…」.
  /阵营(?:首次)?即将(?:获胜|落败)|阵营(?:获胜|落败)[时時]|游戏(?:在夜晚)?(?:即将)?结束[时時][^。；]*阵营(?:获胜|落败)/,
  // 殉道者: 「下一个死亡的玩家是恶魔，你的阵营落败」; 醉面客: 「下一名被处决的玩家还是邪恶的，你的阵营获胜」.
  /(?:死亡|处决)的(?:玩家)?还?是(?:恶魔|邪恶)[^。；]*(?:获胜|落败)/,
  // 竖琴手: 「存活玩家不多于三名，善良阵营获胜」; 不可思议: 「死亡的邪恶玩家数量等于初始配置时，善良阵营获胜」. Not with 「没有人被处决」.
  /(?:存活|死亡)(?:(?!处决)[^。；])*(?:善良阵营获胜|邪恶阵营落败)/,
  // 蠹金客: whether it holds is only known once the game is over.
  /最后一个白天[^。；]*阵营获胜/,
];
const DEMON_ENDING_CHANGES = [
  // 恶之花: 「如果你以这种方式死亡，邪恶阵营获胜」.
  /你(?:因此|以[这此]种?方式)?(?:死亡|死于处决|被处决|自杀)[^。；]*(?:(?:邪恶|你的)阵营获胜|他的阵营落败)/,
  // 妄想乐园, one of several: 「任何一名妄想乐园死于处决，邪恶阵营落败」.
  /(?:死于处决|被处决|死亡时?)，(?:邪恶阵营落败|有存活[^。；]*阵营获胜)/,
];

/**
 * Whether with this role in play the side that seems to have won by the demon's death, or with two players left, may not
 * have. Read from the text, brackets included (乩童). Whether the ability works (drunk, dead) is not judged here.
 */
export function mayChangeEnding(role) {
  const text = flatten(role?.ability);
  return ENDING_CHANGES.some((pattern) => pattern.test(text)) ||
    (role?.type === "demon" && DEMON_ENDING_CHANGES.some((pattern) => pattern.test(text))) ||
    // 幸存少女: 「如果你是唯一且存活的善良玩家，你的阵营获胜」. The demon's own (树妖) is a further way to win.
    (["townsfolk", "outsider"].includes(role?.type) && /存活(?:(?!处决)[^。；])*你的阵营获胜/.test(text));
}

/**
 * How a demon who dies hands himself on: 「外来者变成邪恶的方古且你代替他死亡」「如果你以这种方式自杀，一名爪牙会变成小恶魔」, as
 * { status: the death it takes (海德拉 is executed), type: who takes over ("" for no certain type), isOnce }, or null.
 */
export function getHandover(role) {
  if (role?.type !== "demon" || !role.name) return null;
  const text = clean(role.ability);
  const sentence = text.split(/[。；]/).find((item) =>
    item.split(role.name).slice(0, -1).some((before) => /(?:变成|变为|成为)(?:新的)?(?:邪恶的?)?[“”"「]?$/.test(before)));
  // 哈米吉多顿 comes in when another demon dies: 「若你不在场」.
  if (!sentence || !/死|杀/.test(sentence) || /你不在场/.test(sentence)) return null;
  return {
    status: /处决/.test(sentence) ? "executed" : "night-dead",
    type: { 爪牙: "minion", 外来者: "outsider" }[sentence.match(/(?:^|[^非])(爪牙|外来者)[^，]{0,4}(?:变成|变为|成为)/)?.[1]] || "",
    isOnce: /仅能成功转化一次/.test(text),
  };
}

/**
 * Whether somebody of this type (外来者…) does not simply die of the ability: 「被该能力杀死的外来者变成邪恶的方古且你代替他死亡」.
 */
export const diesByProxy = (role, typeLabel) => Boolean(typeLabel) &&
  new RegExp(`杀死的${typeLabel}[^。]*代替他死亡`).test(clean(role?.ability));

/** The role's poisonings, as its data has them (../deduction/effects.js: WORLD_EFFECT_SPEC). */
export function getMalfunctions(role) {
  return (role?.abilityData?.deduction?.worldEffects || []).filter((effect) => effect?.type === "malfunction_source");
}

// Where the text only speaks of the poisoned and the drunk: 「即使你已醉酒或中毒」「如果他醉酒或中毒」「不会中毒」「醉酒玩家」.
const NOT_CAUSED = [
  /(?:即使|如果|若|当(?![晚天夜日])|不受|免受|不会)[^，。：；]*(?:中毒|醉酒)/g,
  /(?:中毒|醉酒)(?:[或和、](?:中毒|醉酒))?的?玩家/g,
  /（[^）]*）/g,
];

/** Whether the role poisons or intoxicates somebody without its data saying whom and for how long. */
export const hasUnknownMalfunction = (role) => !getMalfunctions(role).length &&
  /中毒|醉酒/.test(NOT_CAUSED.reduce((text, pattern) => text.replace(pattern, ""), flatten(role?.ability)));

// A field named for the poisoned (「中毒的镇民」), not a guess at who it is (解谜大师: 「猜测醉酒者」).
const isGuess = ({ field }) => /猜/.test(field.label);
const isNamedVictim = (cell) => /毒|醉/.test(cell.field.label) && !isGuess(cell);

/**
 * The cells of a step's record, { section, field, value }, that say whom `effect` of the role's data hits: the players
 * chosen, but for those who die of it (痢蛭: the host, not whom he attacks) and those only guessed at (解谜大师), or, where
 * there is no player to choose, whoever is written down as what came of it; and a chosen character. For `recorded` whoever
 * the fields named for it say, or any field of the step that says who.
 */
export function getVictimCells(role, effect, cells) {
  const deaths = getDeathFields(role);
  const isRecorded = effect.victims === "recorded";
  const open = cells.filter((cell) => !isGuess(cell) && (isSeatField(cell.field)
    ? cell.section === "result" || !deaths[cell.field.key]
    : cell.field.type === "role" && (isRecorded || cell.section === "target")));
  if (isRecorded) {
    const named = open.filter(isNamedVictim);
    return named.length ? named : open;
  }
  const isChosen = (role.abilityData?.interactionSchema?.target?.fields || []).some(isSeatField);
  return open.filter((cell) => !isSeatField(cell.field) || cell.section === (isChosen ? "target" : "result"));
}

/** What somebody with this role may be taken for (陌客), as alignments and types. */
export const getRegistrations = (role) => (role?.abilityData?.deduction?.worldEffects || [])
  .flatMap((effect) => (effect?.type === "misregistration" ? effect.registersAs || [] : []));

/**
 * Whether the choice of somebody with this character and alignment is what `when` of an effect asks for: "yes", "no", or
 * "maybe" for one who may be taken for something else (陌客, 间谍) or whose character is not known.
 */
export function judgeChoice(when, role, alignment) {
  const registers = getRegistrations(role);
  const judge = (is, others) => (registers.some((item) => others.includes(item)) ? "maybe" : is ? "yes" : "no");
  if (when === "chosen_evil") {
    return ["good", "evil"].includes(alignment) ? judge(alignment === "evil", [alignment === "evil" ? "good" : "evil"]) : "maybe";
  }
  if (!role) return "maybe";
  if (when === "chosen_demon") return role.type === "demon" ? "yes" : judge(false, ["demon"]);
  if (when === "chosen_not_townsfolk") {
    return role.type === "townsfolk" ? judge(false, ["outsider", "minion", "demon"]) : judge(true, ["townsfolk"]);
  }
  return "yes";
}

/** Whether whoever acts and whoever they choose change characters: 「你和他交换角色和阵营」. */
export const swapsCharacters = (role) => /你和他交换角色/.test(clean(role?.ability));

/** Whether the storyteller has to mark by hand whom the role poisons: no data, or no field that says who it is (解谜大师). */
export const isMarkedByHand = (role) => hasUnknownMalfunction(role) || getMalfunctions(role).some((effect) =>
  !effect.trigger && ["anyone", "recorded"].includes(effect.victims || "anyone") &&
  !getVictimCells(role, effect, ["target", "result"].flatMap((section) =>
    (role.abilityData.interactionSchema?.[section]?.fields || []).map((field) => ({ section, field })))).length);

// 「然后你醉酒」「你每隔一晚醉酒一天」「你死亡并醉酒」「选择自己是否醉酒」, not 「被你醉酒」.
const POISONS_SELF = /(?:^|[^被因])你(?:会|将|可能|也|便|则|就|立刻|当晚|死亡[并且])*(?:每[^，]*)?(?:中毒|醉酒)|选择自己是否(?:中毒|醉酒)/;
// 「他顺时针方向上最近的镇民中毒」「他两侧的镇民醉酒」「恶魔醉酒」; as a sentence of its own, 「一名玩家醉酒」.
const POISONS_OTHERS = /(?:最近|邻近|相邻|两侧)的[^，]*(?:中毒|醉酒)|^(?:则|改为)?恶魔(?:会|也会)?(?:中毒|醉酒)/;
const POISONS_ANYBODY = /^一名玩家(?:中毒|醉酒)/;
// 「得知他是否中毒」「你免疫中毒」「解除醉酒状态」.
const POISONS_NOBODY = /(?:是否|无法|免疫|解除)[^，]*(?:中毒|醉酒)/;

/**
 * Whom the text poisons: some of "self", "others" (whoever was chosen shows the way to them at most), "somebody" (from the
 * start on, whoever is chosen later) and "chosen".
 */
function readUnknownVictims(role) {
  const sentences = NOT_CAUSED.reduce((text, pattern) => text.replace(pattern, ""), clean(role?.ability)).split(/[。；]/);
  return new Set(sentences.flatMap((sentence) => sentence.split(/[，：]/).flatMap((clause, index) => {
    if (!/中毒|醉酒/.test(clause)) return [];
    if (POISONS_SELF.test(clause)) return ["self"];
    if (POISONS_NOBODY.test(clause)) return [];
    if (POISONS_OTHERS.test(clause)) return ["others"];
    return [index === 0 && POISONS_ANYBODY.test(clause) ? "somebody" : "chosen"];
  })));
}

/**
 * The seats and roles such an ability may have hit, out of the cells of its record: those named for it (「中毒的镇民」),
 * else whom it chose without killing; none when the text poisons nobody it chooses (狸猫: himself). Null when it may be
 * anybody: nothing is recorded of whom (天龙教: a neighbour of the chosen).
 */
export function getUnknownVictimCells(role, cells) {
  const deaths = getDeathFields(role);
  const chosen = cells.filter(({ field, section }) =>
    isSeatField(field) ? !deaths[field.key] : section === "target" && field.type === "role");
  const named = chosen.filter(isNamedVictim);
  if (named.length) return named;
  const targets = chosen.filter(({ section }) => section === "target");
  const victims = readUnknownVictims(role);
  if (victims.has("chosen")) return targets.length ? targets : null;
  if (victims.has("others")) return null;
  return targets.length || (victims.has("self") && victims.size === 1) ? [] : null;
}

/** Whether whom the role chooses is kept safe for the night, not from an execution: worth knowing before they are marked. */
export const isProtector = (role) => !/处决/.test(role?.ability || "") &&
  (role?.abilityData?.interactionSchema?.target?.fields || []).some((field) => isSeatField(field) && /保护|守护/.test(field.label));

// What a player's own ability may have against being killed at night, or against what a demon does to them.
const DEFENCES = {
  // 士兵 「恶魔的负面能力对你无效」, 树翁 「你不会受到恶魔技能效果的影响」. A demon is an evil character as well (咒狐).
  demon: /(?:恶魔|邪恶(?:角色|玩家)|(?:所有|其他)角色)的(?:负面)?(?:能力|技能)[^，]*对你无效|你(?:不会受到?恶魔|不会被恶魔|免疫恶魔)/,
  // 水手 「你不会死亡」, 司机 「今晚你不会死亡」, 马车邮差 「你不会因除自身能力以外的原因而死亡」; not 「他不会死亡」 of somebody else.
  death: /(?:^|[，：）])(?:本局游戏|今晚|当晚|从此)?你(?:今晚|当晚|在?夜晚)?不会(?:在夜晚)?(?:因[^，]*以外的原因而?)?死亡/,
  // 镇长 「可能会有一名其他玩家代替你死亡」.
  proxy: /代替你死亡/,
};
// 刺客: 「他死亡，即使因为任何原因让他不会死亡」, of this very night's death (not 阎罗: 「如果他明天白天…」).
const spares = (role) => !clean(role?.ability).split(/[。；]/).some((sentence) =>
  /即使[^，]*不会死亡/.test(sentence) && !LATER.test(sentence));

/**
 * The sentences of `role`, held by whoever is chosen, that may keep them from what `actor` does to them tonight: from
 * dying (`isDeath`) or from being poisoned, which only an ability against demons does. Only the text is read: whether its
 * condition is met is for the storyteller to judge.
 */
export function getDefences(role, actor, isDeath) {
  if (isDeath && !spares(actor)) return [];
  const patterns = [...(actor?.type === "demon" ? [DEFENCES.demon] : []), ...(isDeath ? [DEFENCES.death, DEFENCES.proxy] : [])];
  return clean(role?.ability).replace(/（[^）]*）/g, "").split(/[。；]/)
    // 邪教徒 「将要被恶魔杀死时」: not by anybody else.
    .filter((sentence) => !/处决|白天/.test(sentence) && (actor?.type === "demon" || !/被恶魔/.test(sentence)) && patterns.some((pattern) => pattern.test(sentence)));
}

/** Whether a minion the role kills keeps the ability (亡骨魔), and so whatever it is doing to others. */
export const keepsMinionAbility = (role) => /爪牙[^。]{0,8}保留[^。]{0,3}能力/.test(clean(role?.ability));

export const actsWhenDead = (role) => /即使你?已(?:经)?死亡/.test(clean(role?.ability));

// How many nights after its own an effect of a chosen night still lasts. The others go by their source (until_next_night:
// by its next choice, or by the end of the night after at the latest: it does not reach into that day, unless the source
// could do nothing that night; until_changed: by the next one it picks, whenever that is).
const NIGHTS_AFTER = { until_dusk: 0, until_next_night: 1, until_tomorrow_dusk: 1, three_nights: 2 };

/** Whether the effect has a time of its own to end, whatever becomes of its source and of whom that chooses next. */
export const hasEnd = (effect) => effect?.lasts !== "until_next_night" && (effect?.lasts || "until_dusk") in NIGHTS_AFTER;

/** Whether the effect goes on whatever becomes of its source (舞蛇人, who is somebody else by then). */
export const isPermanent = (effect) => effect?.lasts === "permanent";

/** Whether an effect that began on night `from` has worn off once the game has got to `phase`: { type, number }. */
export function hasWornOff(effect, from, phase) {
  const nights = NIGHTS_AFTER[effect?.lasts || "until_dusk"];
  const isOverByDay = effect?.lasts === "until_next_night" && phase.type === "day";
  return nights !== undefined && phase.number > from + nights - (isOverByDay ? 1 : 0);
}

/** Whether the effect goes on after its source has died: 店小二 「即使你已死亡」, and 心上人, whose effect begins there. */
export const outlivesSource = (effect) => effect?.lasts === "rest_of_game" || effect?.trigger === "source_death";

/** Whether what the role does goes on even without the ability (戏子（改）). All the others need it, dead or alive. */
export const outlastsAbility = (role) => /即使你?(?:已经?)?失去能力/.test(clean(role?.ability));

/** Whether the ability is used once a game: 「失去能力」 next to such a role says that it has been, not that it is gone. */
export const isUsedOnce = (role) => /限[一1]次/.test(clean(role?.ability));
